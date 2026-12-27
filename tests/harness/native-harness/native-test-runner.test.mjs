import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { childEnv, readInputs } from '../../../scripts/test/context.mjs';
import { discoverNativeTests, executeNative } from '../../../scripts/test/native-build/native-harness.mjs';
import { prepareNative } from '../../../scripts/test/native-build/prepare-native.mjs';
import { admitNativeTests } from '../../../scripts/test/native-build/native-bootstrap.mjs';
import { materializeSource, snapshotIdentity } from '../../../scripts/test/prepare.mjs';
import { nativeFiles } from '../../../scripts/dev-occipital.mjs';
import { grammarInputs } from '../../../scripts/grammar-inputs.mjs';
import { verifiedSources } from '../../../crates/grammars/sources.mjs';
import { application, definition, dumpPath, grammarCheckout, grammars, ignoredOutputs, recipePath, selected, unrelated } from './grammar-checkout.mjs';

const posix = { skip: process.platform === 'win32' };
const guard = "import '../../scripts/test/native-build/native-guard.mjs';\n";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'native-runner-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = join(root, 'checkout'), original = readInputs();
  const put = (name, bytes) => { const path = join(checkout, name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, bytes); };
  for (const name of ['context', 'prepare', 'npm-metadata', 'native-build/prepare-native', 'native-build/native-harness', 'native-build/native-bootstrap', 'native-build/native-guard', 'run', 'catalog', 'progress', 'progress-reporter', 'resources', 'resource-worker']) {
    put(`scripts/test/${name}.mjs`, readFileSync(new URL(`../../../scripts/test/${name}.mjs`, import.meta.url)));
  }
  put(`${grammars}/sources.mjs`, readFileSync(new URL(`../../../${grammars}/sources.mjs`, import.meta.url)));
  put('tests/native-build/rust-harness.test.mjs', readFileSync(new URL('../../native-build/rust-harness.test.mjs', import.meta.url)));
  put('package.json', '{"type":"module","engines":{"node":">=22.19.0"}}');
  put('.gitignore', ignoredOutputs);
  for (const [name, bytes] of Object.entries(application)) put(name, bytes);
  const env = childEnv(join(root, 'git-environment'), {}, original);
  for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture']]) {
    execFileSync(original.tools.git, args, { cwd: checkout, env });
  }
  const tools = join(root, 'tools.json');
  writeFileSync(tools, JSON.stringify(Object.fromEntries(Object.entries(original.tools).filter(([name]) => !['bin', 'path'].includes(name)))));
  const rust = join(root, 'inert-rust'), calls = join(root, 'cargo-check-calls');
  mkdirSync(join(rust, 'bin'), { recursive: true });
  // This executor exercises process boundaries and the real ancestry-control function,
  // not Rust compilation. Actual pinned Cargo acceptance belongs to the producer.
  writeFileSync(join(rust, 'bin/cargo'), `#!${process.execPath}\n
import {appendFileSync, existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {spawnSync} from 'node:child_process';
if(process.argv[2] === '--version') console.log('cargo 1.99.0 (inert-fixture)');
else {
  appendFileSync(${JSON.stringify(calls)}, 'check\\n');
  const config = join(dirname(process.cwd()), '.cargo/config.toml');
  if(existsSync(config)) {
    const wrapper = JSON.parse(readFileSync(config, 'utf8').match(/rustc-wrapper = (.*)/)[1]);
    const result = spawnSync(wrapper, [], {env:process.env});
    process.exitCode = result.status ?? 1;
  }
}
`, { mode: 0o755 });
  writeFileSync(join(rust, 'bin/rustc'), `#!${process.execPath}\nconsole.log('rustc 1.99.0 (inert-fixture)');\n`, { mode: 0o755 });
  let generation = 0;
  const prepare = () => {
    const output = join(root, 'prepared-' + generation++);
    const inputs = prepareNative({ root: checkout, output, node: process.execPath, tools, 'rust-root': rust, 'run-root': root });
    t.after(() => rmSync(inputs.runRoot, { recursive: true, force: true }));
    return { inputs, path: join(output, 'inputs.json'), output: join(output, 'report.json') };
  };
  return { root, checkout, env, calls, put, prepare };
}

function grammarCommand(t) {
  const f = fixture(t), trace = join(f.root, 'git-calls');
  grammarCheckout(f);
  // Permit only the read-only Git calls needed to diagnose the absent gitlink checkout.
  writeFileSync(join(f.root, 'git'), `#!/bin/sh
echo called >> "$TRACE"
case " $* " in *" config "*|*" ls-files "*) exec "$REAL_GIT" "$@";; *) exit 71;; esac
`, { mode: 0o700 });
  const env = { ...f.env, PATH: f.root, TRACE: trace, REAL_GIT: readInputs().tools.git, GIT_ALLOW_PROTOCOL: '' };
  const run = (...args) => {
    rmSync(trace, { force: true });
    const { status, stdout, stderr } = spawnSync(process.execPath, args, { cwd: f.root, env, encoding: 'utf8', timeout: 10000 });
    return { status, stdout, stderr, git: existsSync(trace) };
  };
  const cli = (root, operation) => run(join(root, grammars, 'cli.mjs'), operation);
  const direct = cli(f.checkout, 'check');
  assert.equal(direct.status, 1);
  assert.match(direct.stderr, /Missing vendor\/bat;.*cli\.mjs provision/);
  assert.equal(direct.git, true, 'the observer must see the real checkout check');
  return { f, run, cli, direct };
}

test('grammar checkout checks a root alias but rejects internal links and invalid records before Git', posix, t => {
  const { f, cli, direct } = grammarCommand(t), alias = join(f.root, 'alias');
  symlinkSync(f.checkout, alias, 'dir');
  assert.deepEqual(cli(alias, 'check'), direct);
  const reject = (root, error) => {
    const result = cli(root, 'provision');
    assert.equal(result.git, false, result.stderr);
    assert.equal(result.status, 1);
    assert.match(result.stderr, error);
  };
  const other = join(f.root, 'other'); mkdirSync(other);
  symlinkSync(join(f.checkout, 'crates'), join(other, 'crates'), 'dir');
  reject(other, /Unexpected link/);
  const recipe = JSON.parse(readFileSync(join(f.checkout, grammars, 'recipe.json')));
  for (const [field, value] of [['modules', undefined], ['inputs', [[...recipe.inputs[0].slice(0, 2), 'bad']]]]) {
    f.put(`${grammars}/recipe.json`, JSON.stringify({ ...recipe, [field]: value }));
    reject(alias, new RegExp(`recipe ${field}`));
  }
});

test('grammar selector never dispatches a matching argv path as a provision command', posix, t => {
  const { f, run } = grammarCommand(t), library = join(f.checkout, grammars, 'sources.mjs');
  const silent = { status: 0, stdout: '', stderr: '', git: false };
  // A direct launch also catches accidental dispatch on Node versions where
  // a matching argv[1] alone cannot make an imported module the main program.
  assert.deepEqual(run(library, 'provision'), silent);
  assert.deepEqual(run('--input-type=module', '-e', 'await import(process.argv[1])', library, 'provision'), silent);
});

test('grammar producer materializes only recipe-selected upstream files from the gitlink', t => {
  const f = fixture(t), target = join(f.root, 'make');
  grammarCheckout(f).populate();
  f.put(recipePath, application[recipePath]);
  for (const name of ['Makefile', `${grammars}/Cargo.toml`, `${grammars}/Cargo.lock`, `${grammars}/src/lib.rs`,
    'scripts/build-grammars.mjs', 'scripts/grammar-inputs.mjs', 'scripts/release/native-notices.mjs', 'scripts/release/notices/two-face-themes.json']) {
    f.put(name, readFileSync(new URL(`../../../${name}`, import.meta.url)));
  }
  f.put(`${grammars}/target/debug/generated.patch`, 'not a source patch');
  f.put(`${grammars}/patches/target/unlisted.patch`, 'not a generated file');
  assert.throws(() => grammarInputs(f.checkout), /Unexpected grammar input: .*patches\/target\/unlisted\.patch/);
  rmSync(join(f.checkout, grammars, 'patches/target'), { recursive: true });
  // Copy the complete production selection, not a new list built from the recipe.
  const { files, tree } = grammarInputs(f.checkout);
  assert.equal(materializeSource(f.checkout, target, files).tree, tree);
  assert.deepEqual(files.filter(name => name.startsWith('vendor/')), selected);
  assert.deepEqual(verifiedSources(target).files, selected);
  assert.equal(existsSync(join(target, grammars, 'target')), false);
  for (const name of selected) assert.deepEqual(readFileSync(join(target, name)), readFileSync(join(f.checkout, name)));
  assert.equal(existsSync(join(target, unrelated)), false);
});

test('grammar producer binds the selected bytes even with an unchanged recipe', t => {
  const f = fixture(t);
  grammarCheckout(f).populate();
  const before = verifiedSources(f.checkout).files;
  assert.deepEqual(before, selected);
  const original = snapshotIdentity(f.checkout, before).tree;
  appendFileSync(join(f.checkout, definition), ' ');
  assert.notEqual(snapshotIdentity(f.checkout, before).tree, original);
  assert.throws(() => verifiedSources(f.checkout), /Grammar input mismatch: .*Demo\.sublime-syntax/);
});

test('application snapshot selects only the ready dump, recipe, shared and application inputs without Git', t => {
  const f = fixture(t), target = join(f.root, 'application');
  grammarCheckout(f).populate();
  f.put(recipePath, application[recipePath]);
  for (const file of ['crates/occipital/target/debug/lib', 'crates/grammars/target/debug/other',
    'crates/grammars/src/compiler.rs', 'crates/grammars/Cargo.lock', 'crates/grammars/Cargo.toml', 'build/grammars/NOTICE']) {
    f.put(file, 'not an application input');
  }
  const files = nativeFiles(f.checkout);
  assert.deepEqual(files, Object.keys(application).sort());
  materializeSource(f.checkout, target, files);
  assert.deepEqual(nativeFiles(target), files);
  for (const name of files) assert.deepEqual(readFileSync(join(target, name)), Buffer.from(application[name]), name);
});

test('application fingerprint binds the ready bytes, not compiler sources, raw grammars or packaging notices', t => {
  const f = fixture(t);
  grammarCheckout(f).populate();
  f.put(recipePath, application[recipePath]);
  const excluded = [definition, 'crates/grammars/src/compiler.rs', 'crates/grammars/Cargo.toml',
    'crates/grammars/Cargo.lock', 'build/grammars/NOTICE'];
  for (const file of excluded.slice(1)) f.put(file, 'original');
  const files = [...Object.keys(application), ...excluded].sort();
  const before = snapshotIdentity(f.checkout, files), bound = [];
  for (const file of files) {
    const bytes = readFileSync(join(f.checkout, file)), changed = Buffer.from(bytes);
    changed[0] ^= 1;
    f.put(file, changed);
    const after = snapshotIdentity(f.checkout, files);
    assert.notEqual(after.tree, before.tree, file);
    if (after.nativeTree !== before.nativeTree) bound.push(file);
    f.put(file, bytes);
  }
  assert.deepEqual(bound, Object.keys(application).sort());
});

test('native pre-stamp admission binds the ready dump and recipe without a grammar checkout', posix, t => {
  const f = fixture(t);
  const { path, inputs } = f.prepare(), admit = () => admitNativeTests(path, join(f.root, 'admission'));
  const { files } = admit();
  assert.equal(files.some(name => name.startsWith('vendor/')), false);
  for (const name of [dumpPath, recipePath]) {
    const copy = join(inputs.project, name), source = join(f.checkout, name);
    assert.equal(files.filter(file => file === name).length, 1, name);
    assert.deepEqual(readFileSync(copy), readFileSync(source));
    appendFileSync(copy, ' ');
    assert.throws(admit, /snapshot differs/);
    cpSync(source, copy);
    admit();
    appendFileSync(source, ' ');
    assert.throws(admit, /sources changed/);
    cpSync(copy, source);
    admit();
  }
});

function assertClean(report) {
  assert.equal(existsSync(report.runDirectory), false, 'disposable run environment was removed');
}

test('native runner autoexecutes added nested mjs and ts tests with no registry edit (inert Rust, not compiler acceptance)', posix, async t => {
  const f = fixture(t), initial = f.prepare();
  const first = await executeNative({ inputs: initial.path, output: initial.output });
  assert.equal(first.status, 'passed');
  assert.deepEqual(first.selected, ['native-build/rust-harness.test.mjs']);
  assert.equal(first.resources.collection.descendantsIncluded, false);
  assert.equal(first.resources.maxObservedFileWorkers, 1);
  assert.equal(first.resources.intervalsComplete, true);
  assert.equal(first.resources.files.length, 1);
  const resource = first.resources.files[0];
  assert.equal(resource.file, 'native-build/rust-harness.test.mjs');
  assert.equal(resource.scope, 'worker-process-lifetime-excluding-descendants');
  assert.equal(resource.complete, true);
  assert.ok(Number.isFinite(resource.elapsedMs) && resource.elapsedMs > 0);
  for (const key of ['userCpuMs', 'systemCpuMs']) assert.ok(Number.isFinite(resource[key]) && resource[key] >= 0);
  if (resource.memoryPeakBytes === null) assert.ok(resource.unavailable.includes('memoryPeakBytes'));
  else assert.ok(resource.memoryPeakBytes > 0);
  assert.equal(readFileSync(f.calls, 'utf8'), 'check\ncheck\n', 'one ancestry control executes poisoned and neutral Cargo exactly once each');
  assertClean(first);
  writeFileSync(f.calls, '');
  const marker = join(f.root, 'additional-tests');
  for (const extension of ['mjs', 'ts']) {
    f.put(`tests/native-build/nested/additional.test.${extension}`, "import '../../../scripts/test/native-build/native-guard.mjs';\n" + `
import assert from 'node:assert/strict';
import {appendFileSync} from 'node:fs';
import {test} from 'node:test';
import {readNativeInputs} from '../../../scripts/test/native-build/prepare-native.mjs';
test('new ${extension} test automatically executes', () => {
  const inputs = readNativeInputs(process.env.TIDY_NATIVE_TEST_INPUTS);
  assert.equal(inputs.kind, 'native-build');
  assert.equal(inputs.pi, undefined);
  assert.equal(process.env.TIDY_TEST_INPUTS, undefined);
  assert.equal(process.env.NODE_OPTIONS, undefined);
  assert.equal(process.env.NODE_PATH, undefined);
  assert.equal(process.env.API_KEY, undefined);
  assert.equal(process.env.PATH, inputs.tools.path);
  assert.equal(process.execPath, inputs.node.path);
  appendFileSync(${JSON.stringify(marker)}, '${extension}\\n');
});\n`);
  }
  const next = f.prepare(), previous = { NODE_OPTIONS: process.env.NODE_OPTIONS, NODE_PATH: process.env.NODE_PATH, API_KEY: process.env.API_KEY };
  Object.assign(process.env, { NODE_OPTIONS: '--require=/must-not-load.cjs', NODE_PATH: '/must-not-load', API_KEY: 'secret' });
  let report;
  try { report = await executeNative({ inputs: next.path, output: next.output }); }
  finally { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
  assert.equal(report.status, 'passed');
  assert.deepEqual(report.selected, ['native-build/nested/additional.test.mjs', 'native-build/nested/additional.test.ts', 'native-build/rust-harness.test.mjs']);
  assert.deepEqual(readFileSync(marker, 'utf8').trim().split('\n').sort(), ['mjs', 'ts']);
  assert.equal(readFileSync(f.calls, 'utf8'), 'check\ncheck\n', 'discovery must not duplicate the existing ancestry control');
  assert.equal(report.counts.tests, 3);
  assert.equal(report.cases.filter(item => item.kind === 'test').length, 3);
  assert.ok(report.slowestTests.some(item => item.name === 'new mjs test automatically executes' && item.durationMs >= 0));
  assert.equal(report.steps.length, 1);
  assert.ok(report.steps[0].elapsedMs > 0);
  assertClean(report);
});

test('native assertion failure fails runner CLI and prevents a following producer stamp (inert Rust)', posix, t => {
  const f = fixture(t), marker = join(f.root, 'producer-stamp');
  f.put('tests/native-build/failure.test.mjs', guard + "import {test} from 'node:test'; test('deliberate native failure', () => { throw new Error('deliberate failure'); });\n");
  const prepared = f.prepare();
  const result = spawnSync(prepared.inputs.node.path, [join(prepared.inputs.project, 'scripts/test/native-build/native-harness.mjs'), '--inputs', prepared.path, '--output', prepared.output], {
    env: childEnv(join(f.root, 'producer-environment'), {}, prepared.inputs), encoding: 'utf8', timeout: 60000,
  });
  if (result.status === 0) writeFileSync(marker, 'stamped');
  assert.equal(result.status, 1, result.stderr);
  assert.equal(existsSync(marker), false);
  const report = JSON.parse(readFileSync(prepared.output));
  assert.equal(report.status, 'failed');
  assert.equal(report.reason, 'test-failure');
  assert.equal(report.counts.fail, 1);
  assert.ok(report.cases.some(item => item.name === 'deliberate native failure' && item.status === 'failed'));
  assert.equal(readFileSync(f.calls, 'utf8'), 'check\ncheck\n');
  assertClean(report);
});

test('native admission rejects descriptor, runtime, source, snapshot and ancestor poisoning before tests (inert Rust)', posix, async t => {
  const f = fixture(t), marker = join(f.root, 'test-executed');
  f.put('tests/native-build/probe.test.mjs', guard + `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'executed');\n`);
  const prepared = f.prepare(), { inputs, path, output } = prepared;
  const save = value => writeFileSync(path, JSON.stringify(value));
  for (const [name, invalid, expected] of [
    ['kind', { ...inputs, kind: 'pi-host' }, /native-build/],
    ['runtime', { ...inputs, node: { ...inputs.node, version: 'v22.0.0' } }, /Node runtime changed/],
    ['source', { ...inputs, source: { ...inputs.source, tree: '0'.repeat(64) } }, /sources changed/],
    ['tools', { ...inputs, tools: { ...inputs.tools, git: join(f.root, 'missing-git') } }, /ENOENT/],
  ]) {
    save(invalid);
    await assert.rejects(executeNative({ inputs: path, output }), expected, name);
    const report = JSON.parse(readFileSync(output));
    assert.equal(report.status, 'setup-failed');
    if (report.runDirectory) assertClean(report);
    assert.equal(existsSync(marker), false);
  }
  save(inputs);
  const changed = join(inputs.project, 'tests/native-build/probe.test.mjs');
  appendFileSync(changed, '// changed snapshot\n');
  await assert.rejects(executeNative({ inputs: path, output }), /snapshot differs/);
  assertClean(JSON.parse(readFileSync(output)));
  writeFileSync(changed, readFileSync(join(f.checkout, 'tests/native-build/probe.test.mjs')));
  mkdirSync(join(inputs.runRoot, '.cargo'));
  writeFileSync(join(inputs.runRoot, '.cargo/config.toml'), '[build]\n');
  await assert.rejects(executeNative({ inputs: path, output }), /neutral ancestry/);
  assert.equal(existsSync(marker), false);
  assert.equal(existsSync(f.calls), false, 'no ancestry test ran after invalid admission');
  assert.equal(readdirSync(inputs.runRoot).some(name => name.startsWith('native-build-')), false);
});

test('native-build test guard rejects direct execution without native bootstrap', t => {
  const original = readInputs(), root = mkdtempSync(join(tmpdir(), 'native-guard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../../../scripts/test/native-build/native-guard.mjs', import.meta.url))], {
    env: childEnv(root, {}, original), encoding: 'utf8', timeout: 10000,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /fresh isolated Node context/);
});


test('native runner rejects byte-identical external trees at the native root and its tests ancestor before execution', posix, async t => {
  for (const replacement of ['tests/native-build', 'tests']) await t.test(replacement, async t => {
    const f = fixture(t), marker = join(f.root, 'escaped-test-marker');
    f.put('tests/native-build/escape.test.mjs', guard + `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'escaped');\n`);
    const prepared = f.prepare(), project = prepared.inputs.project;
    const external = join(f.root, 'external');
    cpSync(join(project, 'tests'), join(external, 'tests'), { recursive: true });
    cpSync(join(project, 'scripts'), join(external, 'scripts'), { recursive: true });
    const inventory = JSON.parse(readFileSync(join(prepared.inputs.runRoot, 'source-files.json')));
    const admitted = snapshotIdentity(project, inventory);
    rmSync(join(project, replacement), { recursive: true });
    symlinkSync(join(external, replacement), join(project, replacement), 'dir');
    assert.deepEqual(snapshotIdentity(project, inventory), admitted, 'byte checks alone cannot detect the external replacement');
    await assert.rejects(executeNative({ inputs: prepared.path, output: prepared.output }), /owned regular.*symbolic links/);
    const report = JSON.parse(readFileSync(prepared.output));
    assert.equal(report.status, 'setup-failed');
    assert.deepEqual(report.selected, []);
    assert.equal(existsSync(marker), false, 'external byte-identical test must never execute');
    assert.equal(existsSync(f.calls), false);
    assertClean(report);
  });
});

function outputMarker(child, marker) {
  return new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => finish(new Error('Child did not publish readiness')), 15000);
    const data = bytes => { text += bytes; if (text.includes(marker)) finish(); };
    const close = () => finish(new Error('Child exited before readiness'));
    const finish = error => {
      clearTimeout(timer); child.stdout.off('data', data); child.off('close', close);
      if (error) reject(error); else resolve();
    };
    child.stdout.on('data', data); child.once('close', close);
  });
}

for(const duplicateSignal of [false,true])test(duplicateSignal?'native runner interruption fixture survives a pending second SIGTERM while recording shutdown':'native runner interruption waits for real POSIX suite shutdown before cleanup and failure report', { ...posix, timeout: 30000 }, async t => {
  const f = fixture(t), stopped = join(f.root, 'native-worker-stopped');
  f.put('tests/native-build/interrupt.test.mjs', guard + `
import {writeFileSync,openSync,writeSync,closeSync} from 'node:fs';
import {test} from 'node:test';
test('interruptible real Node worker', async () => new Promise(() => {
  // Group cleanup may deliver another SIGTERM after the test coordinator closes.
  process.on('SIGTERM', () => {
    ${duplicateSignal?`const fd=openSync(${JSON.stringify(stopped)},'w');process.kill(process.pid,'SIGTERM');writeSync(fd,'SIGTERM');closeSync(fd);`:`writeFileSync(${JSON.stringify(stopped)},'SIGTERM');`}
    process.exit(0);
  });
  setInterval(() => {}, 1000);
  console.log('NATIVE_INTERRUPT_READY');
}));\n`);
  const prepared = f.prepare(), runner = spawn(prepared.inputs.node.path, [join(prepared.inputs.project, 'scripts/test/native-build/native-harness.mjs'), '--inputs', prepared.path, '--output', prepared.output], {
    env: childEnv(join(f.root, 'producer-environment'), {}, prepared.inputs), detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(runner, 'close');
  runner.stderr.resume();
  try {
    await outputMarker(runner, 'NATIVE_INTERRUPT_READY');
    runner.stdout.resume();
    runner.kill('SIGTERM');
    const [code, signal] = await closed;
    assert.equal(code, 1); assert.equal(signal, null);
    const report = JSON.parse(readFileSync(prepared.output));
    assert.equal(readFileSync(stopped, 'utf8'), 'SIGTERM', 'the actual native test worker received tree termination: '+JSON.stringify({exitCode:report.exitCode,signal:report.signal,interruption:report.interruption}));
    assert.equal(report.status, 'failed'); assert.equal(report.reason, 'interrupted');
    assert.equal(report.interruption, 'SIGTERM');
    assertClean(report);
  } finally {
    if (runner.exitCode === null && runner.signalCode === null) { runner.kill('SIGTERM'); await closed; }
  }
});

test('native Windows termination-command failure stays contained and cannot finish cleanup before child exit', { ...posix, timeout: 15000 }, async t => {
  const { waitForNativeChild } = await import('../../../scripts/test/native-build/native-harness.mjs');
  assert.equal(typeof waitForNativeChild, 'function', 'native lifecycle must expose its controlled termination seam');
  const root = mkdtempSync(join(tmpdir(), 'native-termination-'));
  const original = readInputs(), signals = new EventEmitter(), attempts = [];
  const child = spawn(process.execPath, ['-e', "console.log('TERMINATION_CONTROL_READY'); setInterval(() => {}, 1000)"], {
    env: childEnv(root, {}, original), detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(child, 'close');
  child.stderr.resume();
  const owned = join(root, 'owned-workspace'); mkdirSync(owned);
  let finished = false;
  const waited = waitForNativeChild(child, { signalSource: signals, windowsTaskkill: '/declared/taskkill.exe', env: {},
    runTaskkill(command, args) { attempts.push({ command, args }); throw new Error('controlled taskkill failure'); },
  }).finally(() => { finished = true; rmSync(owned, { recursive: true }); });
  try {
    await outputMarker(child, 'TERMINATION_CONTROL_READY');
    assert.doesNotThrow(() => signals.emit('SIGTERM'), 'termination errors must not escape a signal callback');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(finished, false);
    assert.equal(existsSync(owned), true, 'failure cannot dispose a running child workspace');
    assert.equal(child.exitCode, null); assert.equal(child.signalCode, null);
    assert.deepEqual(attempts, [{ command: '/declared/taskkill.exe', args: ['/PID', String(child.pid), '/T', '/F'] }]);
    child.kill('SIGTERM');
    const report = await waited;
    assert.equal(report.status, 'harness-failed'); assert.equal(report.reason, 'termination');
    assert.equal(report.terminationFailed, true); assert.equal(report.interruption, 'SIGTERM');
    assert.equal(existsSync(owned), false);
    assert.equal(signals.listenerCount('SIGTERM'), 0); assert.equal(signals.listenerCount('SIGINT'), 0);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await closed; await waited; rmSync(root, { recursive: true, force: true });
  }
});

test('native termination tolerates a target only after its actual exit is confirmed', posix, async t => {
  const { waitForNativeChild } = await import('../../../scripts/test/native-build/native-harness.mjs');
  assert.equal(typeof waitForNativeChild, 'function', 'native lifecycle must expose its controlled termination seam');
  const root = mkdtempSync(join(tmpdir(), 'native-exited-'));
  const original = readInputs(), signals = new EventEmitter();
  const child = spawn(process.execPath, ['-e', 'process.exit(0)'], { env: childEnv(root, {}, original), stdio: 'ignore' });
  let attempts = 0;
  const waited = waitForNativeChild(child, { signalSource: signals, windowsTaskkill: '/declared/taskkill.exe', env: {},
    runTaskkill() { attempts++; throw new Error('must not terminate a confirmed exited target'); },
  });
  child.once('exit', () => signals.emit('SIGTERM'));
  try {
    const report = await waited;
    assert.equal(attempts, 0);
    assert.equal(report.terminationFailed, undefined);
    assert.equal(report.exitCode, 0);
    assert.equal(report.reason, 'interrupted');
  } finally { rmSync(root, { recursive: true, force: true }); }
});


test('native discovery canonicalizes a runtime ancestor alias without permitting links inside the project', posix, t => {
  const root = mkdtempSync(join(tmpdir(), 'native-alias-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'actual/project');
  mkdirSync(join(project, 'tests/native-build'), { recursive: true });
  writeFileSync(join(project, 'tests/native-build/alias.test.mjs'), 'not executed');
  symlinkSync(join(root, 'actual'), join(root, 'runtime-alias'), 'dir');
  assert.deepEqual(discoverNativeTests(join(root, 'runtime-alias/project')), ['native-build/alias.test.mjs']);
});

test('native child spawn failure waits for close before releasing the owned lifecycle', { ...posix, timeout: 10000 }, async t => {
  const { waitForNativeChild } = await import('../../../scripts/test/native-build/native-harness.mjs');
  assert.equal(typeof waitForNativeChild, 'function');
  const root = mkdtempSync(join(tmpdir(), 'native-spawn-failure-')), signals = new EventEmitter();
  let closed = false;
  const child = spawn(join(root, 'missing-node'), [], { env: {}, stdio: 'ignore' });
  child.once('close', () => { closed = true; });
  try {
    await assert.rejects(waitForNativeChild(child, { signalSource: signals }), { code: 'ENOENT' });
    assert.equal(closed, true);
    assert.equal(signals.listenerCount('SIGTERM'), 0); assert.equal(signals.listenerCount('SIGINT'), 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
