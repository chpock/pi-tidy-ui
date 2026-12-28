import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { toolPath } from '../../../scripts/test/context.mjs';

const ordinaryPath = fileURLToPath(new URL('../../../scripts/test/safe-run.py', import.meta.url));
const benchmarkPath = fileURLToPath(new URL('../../../scripts/test/performance/scope.py', import.meta.url));
function python(body) {
  const child = spawnSync(toolPath('python3'), ['-I', '-S', '-c', `
import importlib.util, json, os, pathlib, sys, tempfile, types
sys.dont_write_bytecode = True

def load(path):
    spec = importlib.util.spec_from_file_location('entry', path)
    entry = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(entry)
    return entry
ordinary = load(${JSON.stringify(ordinaryPath)})
benchmark = load(${JSON.stringify(benchmarkPath)})
${body}
`], { encoding: 'utf8', timeout: 15000, maxBuffer: 128 * 1024 });
  assert.ifError(child.error);
  assert.equal(child.signal, null);
  assert.equal(child.status, 0, child.stderr);
  return child.stdout.trim();
}

test('safe-run: isolated entry policies keep ordinary and benchmark deadlines and affinity separate', () => {
  python(`
for entry, maximum, pinned, exposed in [(ordinary, 600, False, True), (benchmark, 300, True, False)]:
    calls = []
    entry.scope.outside = lambda args, command, **policy: calls.append((args, command, policy)) or 0
    sys.argv = ['entry', '--label', 'control', '--receipt', '/receipt', '--', sys.executable]
    assert entry.main() == 0
    args, command, policy = calls.pop()
    assert args.limit_seconds == 300 and command == [sys.executable]
    assert policy['max_seconds'] == maximum
    assert policy['pin_cpus'] is pinned and policy['expose_receipt'] is exposed
    entry.scope.validate_request('control', maximum, command, max_seconds=maximum)
    try: entry.scope.validate_request('control', maximum + 1, command, max_seconds=maximum)
    except ValueError: pass
    else: raise AssertionError('deadline cap widened')
`);
});

test('safe-run: trusted entry loading ignores caller module paths and startup customizers', () => {
  python(`
import subprocess
with tempfile.TemporaryDirectory() as directory:
    root = pathlib.Path(directory)
    marker = root / 'polluted'
    for name in ['scope_core.py', 'sitecustomize.py', 'usercustomize.py']:
        (root / name).write_text('open(' + repr(str(marker)) + ', "w").write("polluted")')
    for path in [${JSON.stringify(ordinaryPath)}, ${JSON.stringify(benchmarkPath)}]:
        child = subprocess.run([sys.executable, '-I', '-S', path, '--help'], cwd=root,
                               env={'PYTHONPATH': directory, 'PYTHONSTARTUP': str(root / 'sitecustomize.py')},
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=3)
        assert child.returncode == 0
        assert b'--limit-seconds' in child.stdout
        assert not marker.exists()
`);
});

test('safe-run: ordinary inner keeps the inherited CPU set and launches only the explicit environment', () => {
  python(`
scope = ordinary.scope
class Finished(BaseException): pass
with tempfile.TemporaryDirectory() as directory:
    state = pathlib.Path(directory)
    (state / 'go').touch()
    environment = {'TIDY_TEST_SCOPE_RECEIPT': '/verified-receipt.json'}
    scope.write_json(state / 'env.json', environment)
    scope.require_linux = lambda: None
    scope.read_group = lambda unit: ('0::/user.slice/owned.scope', state, dict(scope.LIMITS))
    scope.os.sched_getaffinity = lambda pid: {2, 4, 6, 8}
    def reject_pin(*args): raise AssertionError('ordinary affinity changed')
    scope.os.sched_setaffinity = reject_pin
    os.environ['DBUS_SESSION_BUS_ADDRESS'] = 'outer-only'
    os.environ['NODE_OPTIONS'] = '--invalid-option'
    launches = []
    scope.subprocess.Popen = lambda command, **options: launches.append(options) or types.SimpleNamespace(wait=lambda: 0)
    scope.forward_output = lambda process: {'bytes': 0, 'forwardedBytes': 0, 'truncated': False}
    def finish(seconds): raise Finished()
    scope.time.sleep = finish
    try: scope.inside(types.SimpleNamespace(state=directory, unit='owned.scope'), [sys.executable], pin_cpus=False)
    except Finished: pass
    assert len(launches) == 1 and launches[0]['env'] == environment
    assert json.loads((state / 'ready.json').read_text())['cpus'] == [2, 4, 6, 8]
`);
});

test('safe-run: both entries preserve literal argv and verify affinity and receipts before target release', () => {
  python(`
import itertools, subprocess
target = [sys.executable, '', '   ', 'two words', '$NAME', '\${NAME}', '$$',
          'const dir = \`\${path}/sub\`', 'echo "\${f%.tar.xz}"', '--help']
for pinned, (mismatch, explicit) in itertools.product([False, True], [(False, False), (False, True), (True, True)]):
    entry = benchmark if pinned else ordinary
    scope = entry.scope
    with tempfile.TemporaryDirectory() as directory:
        root = pathlib.Path(directory)
        receipt = root / 'receipt.json'
        env_file = root / 'explicit.json'
        scope.write_json(env_file, {'SAFE': 'explicit', 'TIDY_TEST_SCOPE_RECEIPT': 'untrusted'})
        maximum = 300 if pinned else 600
        cpus = [2, 4] if pinned else [2, 4, 6, 8]
        entry_path = ${JSON.stringify(benchmarkPath)} if pinned else ${JSON.stringify(ordinaryPath)}
        sys.argv = [entry_path, '--receipt', str(receipt), '--label', 'control', '--limit-seconds', '1', '--limit-seconds', str(maximum)]
        if explicit: sys.argv.extend(['--env-file', str(env_file)])
        sys.argv.extend(['--', *target])
        expected_environment = {'SAFE': 'explicit', 'TIDY_TEST_SCOPE_RECEIPT': 'untrusted'} if explicit else {}
        if not pinned:
            expected_environment['TIDY_TEST_SCOPE_RECEIPT'] = str(receipt)
        scope.require_linux = lambda: None
        scope.shutil.which = lambda name: '/' + name
        # Model an old literal client, a backport and the modern expanding default.
        version = 262 if mismatch else 253
        supports_flag = explicit
        probes = []
        def probe(argv, **options):
            probes.append(argv)
            assert argv in [['/systemd-run', '--expand-environment=no', '--version'], ['/systemd-run', '--version']]
            assert 0 < options['timeout'] <= 3 and options['env']['LC_ALL'] == 'C'
            if not supports_flag and '--expand-environment=no' in argv:
                tool = '/systemd-run' if pinned else 'systemd-run'
                error = f"{tool}: unrecognized option '--expand-environment=no'".encode()
                return subprocess.CompletedProcess(argv, 1, b'', error)
            return subprocess.CompletedProcess(argv, 0, f'systemd {version} (fixture)'.encode(), b'')
        scope.subprocess.run = probe
        scope.os.sched_getaffinity = lambda pid: {2, 4, 6, 8} if pid == 0 else set(cpus)
        scope.open_counters = lambda group: {'fake': 1}
        sample = {'memoryPeakBytes': 1234, 'memoryEvents': {'oom_kill': 0}, 'pidsPeak': 3, 'pidsEvents': {'max': 0}, 'unavailable': []}
        scope.sample_counters = lambda handles: dict(sample)
        scope.close_counters = lambda handles: None
        scope.scope_result = lambda *args: 'success'
        stops = []
        scope.stop_scope = lambda tool, unit: stops.append(unit) or {'stopped': True, 'explicitKill': False, 'scopeResult': 'success'}
        calls = []
        class Launcher:
            returncode = None
            def poll(self): return None
            def wait(self, timeout): self.returncode = -15
        def launch(command, **options):
            calls.append(command)
            state = pathlib.Path(command[command.index('--state') + 1])
            unit = next(arg[7:] for arg in command if arg.startswith('--unit='))
            membership = '0::/user.slice/' + unit
            scope.read_group = lambda requested, pid: (membership, state, dict(scope.LIMITS))
            scope.write_json(state / 'ready.json', {'pid': 123, 'cgroup': membership, 'limits': dict(scope.LIMITS), 'cpus': [2] if mismatch else cpus})
            return Launcher()
        scope.subprocess.Popen = launch
        original_touch = pathlib.Path.touch
        released = []
        def touch(path, *a, **kw):
            if path.name == 'go':
                running = json.loads(receipt.read_text())
                assert running['outcome'] == 'running' and running['limits'] == scope.LIMITS
                assert running['cpus'] == cpus and running['cgroup'].endswith('.scope')
                assert json.loads((path.parent / 'env.json').read_text()) == expected_environment
                released.append(True)
                scope.write_json(path.parent / 'result.json', {'exitCode': 0, 'signal': None, 'elapsedSeconds': 0.01, 'output': {}})
            return original_touch(path, *a, **kw)
        pathlib.Path.touch = touch
        try:
            code = entry.main()
        finally: pathlib.Path.touch = original_touch
        result = json.loads(receipt.read_text())
        assert len(calls) == 1 and len(stops) == 1
        assert 1 <= len(probes) <= 2
        call = calls[0]
        assert call[call.index('--') + 1:] == target
        assert ('--expand-environment=no' in call[:call.index(sys.executable)]) is supports_flag
        assert bool(released) is not mismatch
        assert code == (1 if mismatch else 0)
        assert result['outcome'] == ('failed' if mismatch else 'passed')
        assert 'command' not in result and 'env' not in result
        if not mismatch:
            assert result['preCleanup'] == sample and result['finalLifetime'] == sample
            assert result['cleanupStopped'] is True and result['limitSeconds'] == maximum
            assert call[call.index(sys.executable) + 1:call.index(sys.executable) + 3] == ['-I', '-S']
            assert entry_path in call
`);
});

test('safe-run: rejected fields are identified without disclosing values in any receipt or launching a process', () => {
  python(`
with tempfile.TemporaryDirectory() as directory:
    root = pathlib.Path(directory)
    env = root / 'private-file'
    ordinary.scope.write_json(env, {'TOKEN': 91827364})
    snapshots, calls = [], []
    write = ordinary.scope.write_json
    def capture(path, value):
        snapshots.append(json.dumps(value))
        write(path, value)
    for entry, maximum in [(ordinary, 600), (benchmark, 300)]:
        scope = entry.scope
        scope.require_linux = lambda: None
        scope.write_json = capture
        scope.subprocess.Popen = lambda *a, **kw: calls.append(True)
        for field, options, executable, private in [
            ('label', ['--label', 'private.1'], sys.executable, 'private.1'),
            ('limit', ['--limit-seconds', str(maximum + 1)], sys.executable, '"limitSeconds": ' + str(maximum + 1)),
            ('limit', ['--limit-seconds', 'private-limit'], sys.executable, 'private-limit'),
            ('limit', ['--limit-seconds', 'private-limit', '--limit-seconds', '3'], sys.executable, 'private-limit'),
            ('command', [], 'private-relative', 'private-relative'),
            ('env-file', ['--env-file', str(env)], sys.executable, '91827364'),
        ]:
            snapshots.clear()
            receipt = root / (field + '.json')
            sys.argv = ['entry', '--receipt', str(receipt), '--label', 'control', *options, '--', executable, 'private-arg']
            assert entry.main() == 1
            result = json.loads(receipt.read_text())
            assert not calls and result['outcome'] == 'failed'
            assert result['failure'] == 'invalid-' + field, result.get('failure')
            assert snapshots and all(private not in row and 'private-arg' not in row and 'private-file' not in row for row in snapshots)
            receipt.unlink()
`);
});

test('safe-run: a signal during the blocked client probe reaps its child and closes the receipt without a scope', { skip: process.platform === 'win32' }, () => {
  python(`
import itertools, signal, subprocess
with tempfile.TemporaryDirectory() as directory:
    failures = []
    for entry, sig in itertools.product([ordinary, benchmark], [signal.SIGTERM, signal.SIGINT]):
        scope = entry.scope
        scope.require_linux = lambda: None
        scope.shutil.which = lambda name: '/' + name
        receipt = pathlib.Path(directory) / 'receipt.json'
        sys.argv = ['entry', '--receipt', str(receipt), '--label', 'control', '--', sys.executable]
        children = []
        class Probe(subprocess.Popen):
            def __init__(self, argv, **options):
                assert argv[-1] == '--version'
                # Signal the waiting parent from the child, not before communicate():
                # the selector can swallow InterruptedError while polling the pipes.
                script = f'import os, time; time.sleep(0.05); os.kill({os.getpid()}, {int(sig)}); time.sleep(5)'
                super().__init__([sys.executable, '-I', '-S', '-c', script], **options)
                children.append(self)
        previous = signal.signal(sig, signal.SIG_IGN)
        original = subprocess.Popen
        try:
            subprocess.Popen = Probe
            assert entry.main() == 1
            assert signal.getsignal(sig) == signal.SIG_IGN
            assert len(children) == 1 and children[0].returncode is not None
            result = json.loads(receipt.read_text())
            assert result['outcome'] == 'failed'
            failures.append(result.get('failure'))
            assert result['launcherExitCode'] is None
        finally:
            subprocess.Popen = original
            signal.signal(sig, previous)
            receipt.unlink()
    assert failures == ['interrupted'] * 4, failures
`);
});

test('safe-run: unknown systemd capabilities fail before any scope or command launch', () => {
  python(`
import subprocess
scope = ordinary.scope
scope.require_linux = lambda: None
scope.shutil.which = lambda name: '/' + name
with tempfile.TemporaryDirectory() as directory:
    unknown = b"systemd-run: unrecognized option '--expand-environment=no'"
    for error in [b'private-diagnostic', b'', None, unknown]:
        receipt = pathlib.Path(directory) / 'receipt.json'
        sys.argv = ['entry', '--receipt', str(receipt), '--label', 'control', '--', sys.executable, 'private-arg']
        probes, launches = [], []
        def probe(argv, **options):
            probes.append(argv)
            if error is None: raise subprocess.TimeoutExpired(argv, 1)
            if error == unknown and len(probes) == 2:
                return subprocess.CompletedProcess(argv, 0, b'systemd 254', b'')
            return subprocess.CompletedProcess(argv, int(bool(error)), b'', error)
        scope.subprocess.run = probe
        scope.subprocess.Popen = lambda *a, **kw: launches.append(True)
        assert ordinary.main() == 1
        assert probes and not launches and all('private-arg' not in probe for probe in probes)
        assert json.loads(receipt.read_text())['failure'] == 'scope-argv-unsupported'
        assert 'private' not in receipt.read_text()
        receipt.unlink()
`);
});

test('safe-run: cold shared-guard loading never adds bytecode to prepared source snapshots', () => {
  python(`
import shutil, subprocess
with tempfile.TemporaryDirectory() as directory:
    root = pathlib.Path(directory)
    (root / 'performance').mkdir()
    shutil.copy2(${JSON.stringify(ordinaryPath)}, root / 'safe-run.py')
    shutil.copy2(${JSON.stringify(benchmarkPath)}, root / 'performance' / 'scope.py')
    shutil.copy2(pathlib.Path(${JSON.stringify(ordinaryPath)}).parent / 'scope_core.py', root / 'scope_core.py')
    for entry in [root / 'safe-run.py', root / 'performance' / 'scope.py']:
        child = subprocess.run([sys.executable, '-I', '-S', str(entry), '--help'],
                               env={}, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=3)
        assert child.returncode == 0
        assert not list(root.rglob('__pycache__')), 'guard loading modified the source snapshot'
`);
});
