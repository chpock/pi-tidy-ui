import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { childEnv, validateNative, validateHost, readInputs } from '../../../scripts/test/context.mjs';
import { MINIMUM_PI } from '../../../scripts/test/ci-plan.mjs';
import { execute, isolatedCommand, selectSuite } from '../../../scripts/test/run.mjs';
import { discoverEntries, resolveSelection, testEntries } from '../../../scripts/test/catalog.mjs';
import { defaultInputsPath, dependencyIdentity, materializeSource, materializeTools, refreshInputs, snapshotIdentity, sourceIdentity, validateNeutralRunRoot } from '../../../scripts/test/prepare.mjs';
import { application, definition, dumpPath, grammarCheckout, ignoredOutputs, recipePath } from '../native-harness/grammar-checkout.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'tidy-harness-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const inputs = { schema: 1, node: { path: process.execPath, version: process.version },
    tools: { bin: join(root, 'bin') }, source: { commit: 'a'.repeat(40), nativeTree: 'b'.repeat(64) } };
  mkdirSync(inputs.tools.bin);
  return { root, inputs };
}

test('minimum input path follows the exact development Pi pin', t => {
  const { root } = fixture(t);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ devDependencies: { '@earendil-works/pi-coding-agent': MINIMUM_PI } }));
  assert.equal(defaultInputsPath(root), join(root, `.test-artifacts/harness/${MINIMUM_PI}/inputs.json`));
});

test('test environment excludes ambient Pi, credentials, proxies and Node startup controls', t => {
  const { root, inputs } = fixture(t);
  const poison = { HOME: '/wrong-home', PATH: '/wrong-bin', PI_CODING_AGENT_DIR: '/wrong-agent',
    API_KEY: 'secret', HTTPS_PROXY: 'http://wrong-proxy', NODE_OPTIONS: '--require=/wrong-code',
    NODE_PATH: '/wrong-modules', GIT_CONFIG_GLOBAL: '/wrong-git', npm_config_registry: 'https://wrong-registry' };
  const previous = Object.fromEntries(Object.keys(poison).map(key => [key, process.env[key]]));
  t.after(() => { for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  } });
  Object.assign(process.env, poison);
  const env = childEnv(root, {}, inputs);
  assert.equal(env.PATH, inputs.tools.bin);
  assert.equal(env.HOME, join(root, 'home'));
  assert.equal(env.PI_CODING_AGENT_DIR, join(root, 'agent'));
  for (const key of ['API_KEY', 'HTTPS_PROXY', 'NODE_OPTIONS', 'NODE_PATH']) assert.equal(env[key], undefined);
  assert.notEqual(env.GIT_CONFIG_GLOBAL, poison.GIT_CONFIG_GLOBAL);
  assert.notEqual(env.npm_config_registry, poison.npm_config_registry);
  assert.equal(env.GIT_CONFIG_NOSYSTEM, '1');
  assert.equal(env.TZ, 'UTC');
});

test('runtime roots never inherit the tested checkout repository ancestry', () => {
  const inputs = readInputs(), checkout = realpathSync(inputs.source.root), runtime = realpathSync(inputs.runRoot);
  assert.notEqual(runtime, checkout);
  assert.equal(runtime.startsWith(checkout + sep), false);
  assert.equal(realpathSync(inputs.pi.root).startsWith(runtime + sep), true);
  assert.equal(realpathSync(inputs.pi.root).startsWith(checkout + sep), false);
});

test('Linux network namespace preserves trusted filesystem ancestry and real local HTTP without public egress', { skip: process.platform !== 'linux' }, async t => {
  const { root } = fixture(t), inputs = readInputs();
  const progressPath = join(root, 'report.tests.jsonl'); writeFileSync(progressPath, '');
  const probe = `
    import { appendFileSync, statSync } from 'node:fs'; import { dirname } from 'node:path';
    import { createServer } from 'node:http'; import { createConnection } from 'node:net';
    let trusted = true, cursor = process.env.TIDY_TEST_ROOT;
    for (;;) { const uid = statSync(cursor).uid; trusted &&= uid === 0 || uid === process.geteuid(); const parent = dirname(cursor); if (parent === cursor) break; cursor = parent; }
    let requests = 0; const server = createServer((_, response) => { requests++; response.end('fixture'); });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const text = await (await fetch('http://127.0.0.1:' + server.address().port)).text();
    await new Promise(resolve => server.close(resolve));
    const publicError = await new Promise(resolve => {
      const socket = createConnection({ host: '1.1.1.1', port: 80 });
      socket.setTimeout(1000, () => { socket.destroy(); resolve('timeout'); });
      socket.once('connect', () => { socket.destroy(); resolve('connected'); });
      socket.once('error', error => resolve(error.code));
    });
    const destination = process.argv[1];
    if (!destination?.startsWith('--test-reporter-destination=')) throw new Error('missing reporter destination argument');
    appendFileSync(destination.slice('--test-reporter-destination='.length), 'visible');
    console.log(JSON.stringify({ trusted, requests, text, publicError }));
  `;
  const command = isolatedCommand(inputs.node.path, ['--input-type=module', '-e', probe, '--', '--test-reporter-destination=' + progressPath], inputs);
  const result = JSON.parse(execFileSync(command.command, command.args, { env: childEnv(root), encoding: 'utf8', timeout: 15000 }));
  assert.deepEqual(result, { trusted: true, requests: 1, text: 'fixture', publicError: 'ENETUNREACH' });
  assert.equal(readFileSync(progressPath, 'utf8'), 'visible', 'temporary reporter destination is mounted into the network-isolated child');
});

test('a fresh child sees only declared environment before evaluating its modules', t => {
  const { root, inputs } = fixture(t);
  const env = childEnv(root, { FIXTURE_INPUT: 'explicit' }, inputs);
  const out = execFileSync(process.execPath, ['--input-type=module', '-e',
    'console.log(JSON.stringify({home:process.env.HOME,fixture:process.env.FIXTURE_INPUT,node:process.version}))'], { env, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), { home: join(root, 'home'), fixture: 'explicit', node: process.version });
  assert.equal(readFileSync(env.npm_config_userconfig, 'utf8'), '');
});

test('native acceptance rejects a different source commit even when version and bytes match', t => {
  const { root, inputs } = fixture(t);
  const path = join(root, 'occipital'); writeFileSync(path, 'native fixture bytes');
  const bytes = readFileSync(path);
  inputs.native = { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    version: '0.1.5', commit: 'c'.repeat(40), nativeTree: inputs.source.nativeTree };
  assert.throws(() => validateNative(inputs), /source commit/);
  inputs.native.commit = inputs.source.commit;
  inputs.native.nativeTree = 'd'.repeat(64);
  assert.throws(() => validateNative(inputs), /source tree/);
  inputs.native.nativeTree = inputs.source.nativeTree;
  validateNative(inputs);
  writeFileSync(path, 'changed binary');
  assert.throws(() => validateNative(inputs), /bytes|hash/);
});

test('missing run context cannot fall back to a configured Pi installation', t => {
  const old = process.env.TIDY_TEST_INPUTS;
  delete process.env.TIDY_TEST_INPUTS;
  try { assert.throws(() => readInputs(), /prepared test inputs/); }
  finally { if (old !== undefined) process.env.TIDY_TEST_INPUTS = old; }
});


test('suite selection accounts for every test file without environment-gated omissions', () => {
  const inputs = readInputs();
  const all = discoverEntries(inputs.pi.root).filter(entry => entry.layer === 'node' || entry.layer === 'cli').map(entry => entry.file).sort();
  const plans = ['unit', 'native-release', 'terminal', 'syntax-terminal', 'shared', 'rust-harness'].map(suite => resolveSelection(inputs.pi.root, { suite }));
  const selected = new Set(plans.flatMap(plan => plan.files)), excluded = new Set(plans.flatMap(plan => plan.excluded.map(entry => entry.file)));
  assert.deepEqual([...new Set([...selected, ...excluded])].sort(), all);
  for (const file of excluded) assert.ok(!selected.has(file), 'explicitly out-of-platform controls are not executed');
  const release = new Set(selectSuite(inputs, 'native-release'));
  assert.deepEqual(selectSuite(inputs, 'unit').filter(file => release.has(file)), [], 'Pi-independent release/Make checks run only in their declared profile');
});

test('host acceptance rejects an external CLI and a changed SDK manifest', t => {
  const { root, inputs } = fixture(t), version = readInputs().pi.version;
  const codingRoot = join(root, 'node_modules/@earendil-works/pi-coding-agent');
  mkdirSync(codingRoot, { recursive: true });
  const manifest = join(codingRoot, 'package.json'), cli = join(codingRoot, 'cli.js');
  writeFileSync(manifest, JSON.stringify({ name: '@earendil-works/pi-coding-agent', version, bin: { pi: 'cli.js' } }));
  writeFileSync(cli, '');
  const lock = join(root, 'package-lock.json'); writeFileSync(lock, '{}');
  inputs.pi = { root, version, cli, lock, lockSha256: createHash('sha256').update(readFileSync(lock)).digest('hex'), packages: [{ name: '@earendil-works/pi-coding-agent', version, path: manifest,
    sha256: createHash('sha256').update(readFileSync(manifest)).digest('hex') }] };
  validateHost(inputs, false);
  const originalManifest = readFileSync(manifest);
  const external = join(root, 'other-cli.js'); writeFileSync(external, '');
  inputs.pi.cli = external;
  assert.throws(() => validateHost(inputs, false), /outside the selected/);
  inputs.pi.cli = cli;
  writeFileSync(manifest, JSON.stringify({ name: '@earendil-works/pi-coding-agent', version: '1.2.0', bin: { pi: 'cli.js' } }));
  assert.throws(() => validateHost(inputs, false), /version mismatch/);
  writeFileSync(manifest, originalManifest); writeFileSync(lock, '{"changed":true}');
  assert.throws(() => validateHost(inputs, false), /lock identity changed/);
});

test('setup failure writes a failed report and removes case configuration and temporary directories', async t => {
  const { root } = fixture(t);
  const inputs = { ...readInputs(), preparation: join(root, 'preparation') };
  inputs.source = { ...inputs.source, tree: '0'.repeat(64) };
  const path = join(root, 'inputs.json'), output = join(root, 'report.json');
  writeFileSync(path, JSON.stringify(inputs));
  await assert.rejects(execute({ inputs: path, suite: 'harness', output }), /sources changed/);
  assert.deepEqual(readdirSync(join(inputs.preparation, 'runs')), []);
  const report = JSON.parse(readFileSync(output));
  assert.equal(existsSync(report.runDirectory), false);
  assert.equal(report.status, 'setup-failed');
  assert.deepEqual(report.counts, {});
  assert.equal(JSON.stringify(report).includes('secret'), false);
});

test('public delivery cannot be selected by an ordinary or Occipital release ref', async t => {
  const { root } = fixture(t);
  const inputs = { ...readInputs(), preparation: join(root, 'preparation') };
  const path = join(root, 'inputs.json'); writeFileSync(path, JSON.stringify(inputs));
  for (const releaseRef of [undefined, 'refs/heads/main', 'refs/tags/occipital-v0.1.5']) {
    await assert.rejects(execute({ inputs: path, suite: 'published-consumer', 'release-ref': releaseRef, output: join(root, 'report.json') }), /explicit pi-tidy-ui release/);
  }
});


test('case configuration permissions do not inherit a permissive caller umask', t => {
  const { root, inputs } = fixture(t);
  const previous = process.umask(0);
  try {
    const env = childEnv(root, {}, inputs);
    if (process.platform !== 'win32') for (const path of [env.HOME, env.XDG_CONFIG_HOME, env.XDG_RUNTIME_DIR]) assert.equal(statSync(path).mode & 0o777, 0o700);
  } finally { process.umask(previous); }
});

function repository(t, files) {
  const { root } = fixture(t), checkout = join(root, 'checkout'), parent = readInputs();
  mkdirSync(checkout);
  for (const [name, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(checkout, name)), { recursive: true }); writeFileSync(join(checkout, name), bytes);
  }
  const env = childEnv(join(root, 'git-environment'), {}, parent);
  for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture']])
    execFileSync(parent.tools.git, args, { cwd: checkout, env });
  return { root, checkout, env, tools: parent.tools };
}

function admissionFixture(t, probe = 'import {test} from "node:test"; test("intentional assertion", () => { throw new Error("intentional product assertion"); });', runtimeName = 'runtime', additionalFiles = {}, { rust = false } = {}) {
  const value = repository(t, {
    '.gitignore': 'node_modules/\n' + ignoredOutputs, 'package.json': '{"type":"module"}', 'package-lock.json': '{}',
    ...(rust ? application : {}),
    'scripts/test/bootstrap.mjs': readFileSync(new URL('../../../scripts/test/bootstrap.mjs', import.meta.url)),
    'scripts/test/context.mjs': readFileSync(new URL('../../../scripts/test/context.mjs', import.meta.url)),
    'scripts/test/progress-reporter.mjs': readFileSync(new URL('../../../scripts/test/progress-reporter.mjs', import.meta.url)),
    'scripts/test/progress.mjs': readFileSync(new URL('../../../scripts/test/progress.mjs', import.meta.url)),
    'scripts/test/resources.mjs': readFileSync(new URL('../../../scripts/test/resources.mjs', import.meta.url)),
    'scripts/test/resource-worker.mjs': readFileSync(new URL('../../../scripts/test/resource-worker.mjs', import.meta.url)),
    ...Object.fromEntries(testEntries.map(({ file }) => ['tests/' + file, ''])),
    'tests/harness/test-fixtures.test.ts': probe,
    ...additionalFiles,
  });
  const { root, checkout, tools, env } = value, original = readInputs();
  const source = sourceIdentity(checkout, tools, env, { rust }), runRoot = join(root, runtimeName), tree = join(runRoot, 'project');
  materializeSource(checkout, tree, source.files);
  writeFileSync(join(runRoot, 'source-files.json'), JSON.stringify(source.files));
  const coding = join(tree, 'node_modules/@earendil-works/pi-coding-agent'), tui = join(tree, 'node_modules/@earendil-works/pi-tui');
  for (const directory of [coding, tui]) mkdirSync(directory, { recursive: true });
  const version = original.pi.version;
  writeFileSync(join(coding, 'package.json'), JSON.stringify({ name: '@earendil-works/pi-coding-agent', version, type: 'module', exports: './index.js', bin: { pi: 'cli.js' } }));
  writeFileSync(join(tui, 'package.json'), JSON.stringify({ name: '@earendil-works/pi-tui', version, type: 'module', exports: './index.js' }));
  writeFileSync(join(coding, 'index.js'), 'import {Editor} from "@earendil-works/pi-tui"; export class CustomEditor extends Editor {}');
  writeFileSync(join(coding, 'cli.js'), ''); writeFileSync(join(tui, 'index.js'), 'export class Editor {}');
  const packages = [coding, tui].map(directory => {
    const path = join(directory, 'package.json'), bytes = readFileSync(path), manifest = JSON.parse(bytes);
    return { name: manifest.name, version: manifest.version, path, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
  const lock = join(checkout, 'package-lock.json'), { files, ...identity } = source;
  // These fixtures own their source mode. A parent toolchain or helper cannot
  // attest this synthetic checkout; Rust controls install their own executors.
  const inputs = { ...original, native: undefined, rust: undefined, preparation: join(root, 'preparation'), runRoot, source: identity,
    pi: { root: tree, cli: join(coding, 'cli.js'), version, packages, lock, lockSha256: createHash('sha256').update(readFileSync(lock)).digest('hex') } };
  const path = join(root, 'inputs.json'), output = join(root, 'report.json');
  const save = () => writeFileSync(path, JSON.stringify(inputs)); save();
  return { ...value, inputs, path, output, coding, save, execute: (options = {}) => execute({ inputs: path, output, suite: 'harness', files: 'harness/test-fixtures.test.ts', ...options }) };
}
const observerFile = 'tests/fixtures/terminal/terminal-observer-plan.mjs';
const cliProbe = 'cli/editor/observer.cli.test.mjs';
function observerFixture(t, probe, ordinary = '', additionalFiles = {}) {
  const f = admissionFixture(t, ordinary, 'runtime # 100% observer', {
    [observerFile]: readFileSync(join(readInputs().pi.root, observerFile)),
    ['tests/' + cliProbe]: probe,
    'tests/cli/footer/observer.cli.test.mjs': probe,
    ...additionalFiles,
  });
  // Record actual source traversal and process exit, not just a TypeScript import.
  const compiler = join(f.inputs.pi.root, 'node_modules/typescript');
  mkdirSync(compiler);
  writeFileSync(join(compiler, 'index.js'), `
    const record = event => require('node:fs').appendFileSync('observer.log', event + ':' + process.pid + '\\n');
    const ts = require(${JSON.stringify(join(readInputs().pi.root, 'node_modules/typescript'))});
    module.exports = { ...ts, createSourceFile(...args) {
      record('parse'); process.once('exit', () => record('exit'));
      return ts.createSourceFile(...args);
    } };
  `);
  writeFileSync(f.inputs.pi.cli, `
    class Interactive {
      getUserInput() {} setupEditorSubmitHandler() {} mountInteractiveTui() {}
      handleCtrlC() { if (Date.now() - this.lastSigintTime < 731) return; }
    }
    class Editor { startAutocompleteRequest() {} cancelAutocompleteRequest() {} }
  `);
  return f;
}

test('CLI run finishes one private observer traversal before either file worker and removes the plan', async t => {
  const f = observerFixture(t, `
    import {appendFileSync, writeFileSync} from 'node:fs'; import {basename} from 'node:path';
    import test from 'node:test'; import {readInputs} from '../../../scripts/test/context.mjs';
    import {planTerminalObserver} from '../../fixtures/terminal/terminal-observer-plan.mjs';
    test('observe', () => {
      appendFileSync('observer.log', 'worker:' + process.pid + '\\n');
      const plan = planTerminalObserver(readInputs());
      writeFileSync(basename(import.meta.dirname) + '.json', JSON.stringify(plan));
    });
  `);
  const options = { suite: 'groups', files: cliProbe + ',cli/footer/observer.cli.test.mjs', jobs: '2' };
  const report = await f.execute(options);
  assert.equal(report.status, 'passed'); assert.equal(report.counts.pass, 2);
  assert.deepEqual(report.steps.map(step => step.name), ['terminal-observer', 'groups']);
  assert.equal(report.resources.files.length, 2);
  const events = readFileSync(join(f.inputs.pi.root, 'observer.log'), 'utf8').trim().split('\n');
  assert.deepEqual(events.map(line => line.split(':')[0]), ['parse', 'exit', 'worker', 'worker']);
  const pids = events.map(line => line.split(':')[1]);
  assert.equal(pids[0], pids[1]); assert.equal(new Set(pids).size, 3);
  const [one, two] = ['editor', 'footer'].map(name => JSON.parse(readFileSync(join(f.inputs.pi.root, name + '.json'))));
  assert.deepEqual(one, two); assert.equal(one.interruptWindow, 731);
  assert.equal(one.sha256, createHash('sha256').update(readFileSync(f.inputs.pi.cli)).digest('hex'));
  assert.equal(one.editor.sha256, one.sha256);
  assert.deepEqual(one.visited, [pathToFileURL(f.inputs.pi.cli).href]);
  assert.equal(existsSync(report.runDirectory), false);
  writeFileSync(f.inputs.pi.cli, readFileSync(f.inputs.pi.cli, 'utf8').replace('731', '732'));
  const repeat = await f.execute(options);
  assert.equal(repeat.status, 'passed'); assert.equal(repeat.counts.pass, 2);
  assert.notEqual(repeat.runDirectory, report.runDirectory);
  assert.equal(existsSync(repeat.runDirectory), false);
  assert.equal(readFileSync(join(f.inputs.pi.root, 'observer.log'), 'utf8').match(/^parse:/gm)?.length, 2);
  assert.equal(JSON.parse(readFileSync(join(f.inputs.pi.root, 'editor.json'))).interruptWindow, 732);
});

test('unsupported terminal discovery stops a CLI run before any test worker', async t => {
  const f = observerFixture(t, `import {writeFileSync} from 'node:fs'; writeFileSync('worker-started', 'yes');`);
  writeFileSync(f.inputs.pi.cli, '');
  const report = await f.execute({ files: cliProbe });
  assert.equal(existsSync(join(f.inputs.pi.root, 'worker-started')), false);
  assert.equal(report.status, 'harness-failed');
  assert.equal(report.steps.length, 1);
  assert.equal(report.steps[0].status, 'harness-failed');
  assert.equal(report.reason, 'terminal-observer');
  assert.deepEqual(report.counts, {});
  assert.equal(existsSync(report.runDirectory), false);
});

test('noninteger native Ctrl+C window fails observer admission before any CLI worker', async t => {
  const f = observerFixture(t, `import {writeFileSync} from 'node:fs'; writeFileSync('worker-started', 'yes');`);
  writeFileSync(f.inputs.pi.cli, readFileSync(f.inputs.pi.cli, 'utf8').replace('731', '731.5'));
  const report = await f.execute({ files: cliProbe });
  assert.equal(existsSync(join(f.inputs.pi.root, 'worker-started')), false);
  assert.equal(report.status, 'harness-failed'); assert.equal(report.reason, 'terminal-observer');
  assert.deepEqual(report.steps.map(step => step.status), ['harness-failed']);
  assert.deepEqual(report.counts, {});
  assert.equal(existsSync(report.runDirectory), false);
});

for (const fault of ['missing', 'malformed', 'other-cli']) test(`planner rejects ${fault} output before admitting a CLI worker`, async t => {
  const probe = `import {writeFileSync} from 'node:fs'; writeFileSync('worker-started', 'yes');`;
  // Return a matching receipt even for the wrong result. Integrity alone is not identity.
  const producer = `
    import {writeFileSync} from 'node:fs'; import {createHash} from 'node:crypto';
    const bytes = ${JSON.stringify(fault === 'malformed' ? '{' : JSON.stringify({schema:1, visited:['file:///other-cli.js']}))};
    if (${JSON.stringify(fault)} !== 'missing') writeFileSync(process.env.TIDY_TEST_OBSERVER_PLAN, bytes);
    process.stdout.write(createHash('sha256').update(bytes).digest('hex'));
  `;
  const f = observerFixture(t, probe, '', { [observerFile]: producer });
  const report = await f.execute({ files: cliProbe });
  assert.equal(existsSync(join(f.inputs.pi.root, 'worker-started')), false);
  assert.equal(report.status, 'harness-failed'); assert.equal(report.reason, 'terminal-observer');
  assert.deepEqual(report.steps.map(step => step.status), ['harness-failed']);
  assert.equal(existsSync(report.runDirectory), false);
});

test('CLI workers refuse a missing or substituted observer plan without a local reparse', async t => {
  const f = observerFixture(t, `
    import {readFileSync, rmSync, writeFileSync} from 'node:fs'; import {join} from 'node:path';
    import test from 'node:test'; import assert from 'node:assert/strict';
    import {readInputs} from '../../../scripts/test/context.mjs';
    import {planTerminalObserver} from '../../fixtures/terminal/terminal-observer-plan.mjs';
    test('required plan', () => {
      const file = join(process.env.TIDY_TEST_ROOT, 'terminal-observer.json');
      const plan = JSON.parse(readFileSync(file));
      assert.throws(() => planTerminalObserver({pi:{cli:'another-cli'}}), /selected CLI/i);
      rmSync(file);
      assert.throws(() => planTerminalObserver(readInputs()), /ENOENT/);
      writeFileSync(file, JSON.stringify({ ...plan, interruptWindow: 990 }));
      assert.throws(() => planTerminalObserver(readInputs()), /digest/i);
      writeFileSync(file, '{');
      assert.throws(() => planTerminalObserver(readInputs()), /digest/i);
      assert.equal(process.env.TIDY_TEST_OBSERVER_PLAN, file);
      delete process.env.TIDY_TEST_OBSERVER_PLAN;
      assert.throws(() => planTerminalObserver(readInputs()), /required/i);
    });
  `);
  const report = await f.execute({ files: cliProbe });
  assert.equal(report.status, 'passed'); assert.equal(report.counts.pass, 1);
  assert.equal(readFileSync(join(f.inputs.pi.root, 'observer.log'), 'utf8').match(/^parse:/gm)?.length, 1);
  assert.equal(existsSync(report.runDirectory), false);
});

// Import the prepared harness with its real terminal dependencies, not a stub reader.
const terminalHarness = new URL('../../fixtures/terminal/terminal-harness.mjs', import.meta.url).href;

test('failed terminal profile in a Node-only run never traverses the CLI', async t => {
  const f = observerFixture(t, '', `
    import test from 'node:test'; import assert from 'node:assert/strict';
    import {PiTerminal} from ${JSON.stringify(terminalHarness)};
    test('profile rejected', () => {
      const failure = Error('missing profile');
      assert.throws(() => new PiTerminal('bad-profile', { profileFactory() { throw failure; } }), error => error === failure);
    });
  `);
  const report = await f.execute({ files: 'harness/test-fixtures.test.ts' });
  assert.equal(report.status, 'passed'); assert.equal(report.counts.pass, 1);
  assert.equal(existsSync(join(f.inputs.pi.root, 'observer.log')), false);
});

test('performance layout uses the admitted traversal without reopening the observer plan', async t => {
  const layout = new URL('../../fixtures/performance/performance-layout-plan.mjs', import.meta.url).href;
  const f = observerFixture(t, `
    import {rmSync} from 'node:fs'; import test from 'node:test'; import assert from 'node:assert/strict';
    import {readInputs} from '../../../scripts/test/context.mjs';
    import {planTerminalObserver} from '../../fixtures/terminal/terminal-observer-plan.mjs';
    import {planPerformanceLayout} from ${JSON.stringify(layout)};
    test('already admitted modules', () => {
      const inputs = readInputs(), observer = planTerminalObserver(inputs);
      rmSync(process.env.TIDY_TEST_OBSERVER_PLAN);
      assert.equal(planPerformanceLayout(inputs, observer.visited).module, observer.module);
    });
  `);
  writeFileSync(f.inputs.pi.cli, 'function renderLayoutFrame() {}', { flag: 'a' });
  const report = await f.execute({ files: cliProbe });
  assert.equal(report.status, 'passed'); assert.equal(report.counts.pass, 1);
});

for (const measuring of [false, true]) test(`uncaught missing observer at terminal startup is a harness failure (measuring=${measuring})`, async t => {
  const f = observerFixture(t, `
    import {rmSync} from 'node:fs'; import test from 'node:test';
    import {PiTerminal} from ${JSON.stringify(terminalHarness)};
    test('late plan removal', () => {
      const removePlan = () => rmSync(process.env.TIDY_TEST_OBSERVER_PLAN);
      if (!${measuring}) removePlan();
      new PiTerminal('missing-plan', { seedFixtures: false,
        extraEnv: ${measuring} ? { TIDY_UI_TEST_PERFORMANCE: '1' } : {},
        profileFactory: ${measuring} ? removePlan : undefined });
    });
  `);
  const report = await f.execute({ files: cliProbe });
  assert.equal(report.counts.fail, 1);
  assert.equal(report.status, 'harness-failed'); assert.equal(report.reason, 'terminal-observer');
  assert.deepEqual(report.steps.map(step => step.status), ['passed', 'harness-failed']);
  assert.equal(report.steps[1].reason, 'terminal-observer');
  assert.equal(existsSync(report.runDirectory), false);
});

test('CLI planning preserves bootstrap failures and does not turn test assertions into harness errors', async t => {
  const f = observerFixture(t, `import test from 'node:test'; test('product', () => { throw Error('product control'); });`);
  f.inputs.node = { ...f.inputs.node, version: 'v0.0.0' }; f.save();
  const setup = await f.execute({ files: cliProbe });
  assert.equal(setup.status, 'setup-failed'); assert.equal(setup.reason, 'bootstrap-runtime');
  assert.equal(setup.steps.length, 1); assert.equal(existsSync(setup.runDirectory), false);
  f.inputs.node.version = process.version; f.save();
  const product = await f.execute({ files: cliProbe });
  assert.equal(product.status, 'failed'); assert.equal(product.reason, 'test-failure');
  assert.deepEqual(product.steps.map(step => step.status), ['passed', 'failed']);
  assert.equal(product.counts.fail, 1); assert.equal(existsSync(product.runDirectory), false);
});

test('observer planning follows resolved layers, including a mixed run but not its Node-only subset', async t => {
  const f = observerFixture(t, `import {writeFileSync} from 'node:fs'; writeFileSync('worker-started', 'yes');`);
  const options = { files: 'harness/test-fixtures.test.ts,' + cliProbe };
  const node = await f.execute({ ...options, layer: 'node' });
  assert.equal(node.status, 'passed'); assert.equal(node.steps.length, 1);
  assert.equal(existsSync(join(f.inputs.pi.root, 'observer.log')), false);
  const mixed = await f.execute(options);
  assert.equal(mixed.status, 'passed'); assert.equal(mixed.steps.length, 2);
  assert.equal(readFileSync(join(f.inputs.pi.root, 'observer.log'), 'utf8').match(/^parse:/gm)?.length, 1);
});

for (const signal of ['SIGINT', 'SIGTERM']) test(`observer planning interruption by ${signal} reaps the producer before cleanup`,
  { skip: process.platform === 'win32', timeout: 30000 }, async t => {
    const f = observerFixture(t, `import {writeFileSync} from 'node:fs'; writeFileSync('worker-started', 'yes');`);
    const ready = join(f.inputs.pi.root, 'producer-ready');
    writeFileSync(join(f.inputs.pi.root, 'node_modules/typescript/index.js'), `
      require('node:fs').writeFileSync('producer-ready', String(process.pid));
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000);
    `);
    const { runner, closed } = startControlCLI({ ...f, selected: [cliProbe] }, 1);
    try {
      await controlWait(() => existsSync(ready) || runner.exitCode !== null, 'planning must reach the held parser');
      assert.equal(existsSync(ready), true);
      const producer = Number(readFileSync(ready, 'utf8'));
      assert.equal(processAlive(producer), true);
      runner.kill(signal);
      assert.deepEqual(await closed, { code: 1, signal: null });
      assert.equal(processAlive(producer), false);
      const report = JSON.parse(readFileSync(f.output));
      assert.equal(report.reason, 'interrupted'); assert.equal(report.interruption, signal);
      assert.deepEqual(report.steps.map(step => [step.name, step.status]), [['terminal-observer', 'failed']]);
      assert.equal(existsSync(join(f.inputs.pi.root, 'worker-started')), false);
      assert.equal(existsSync(report.runDirectory), false);
    } finally {
      if (runner.exitCode === null && !runner.signalCode) runner.kill('SIGTERM');
      await closed;
    }
  });


test('repeated materialization removes tracked deletions and removed untracked native build inputs', t => {
  const { root, checkout, tools, env } = repository(t, { 'tests/deleted.test.mjs': 'old test', 'crates/occipital/src/lib.rs': 'pub fn current() {}' });
  writeFileSync(join(checkout, 'crates/occipital/build.rs'), 'fn main() { panic!("stale build script"); }');
  const tree = join(root, 'project'), native = join(root, 'native-source'), first = sourceIdentity(checkout, tools, env);
  materializeSource(checkout, tree, first.files); materializeSource(checkout, native, first.files.filter(name => name.startsWith('crates/')));
  assert.ok(existsSync(join(tree, 'tests/deleted.test.mjs'))); assert.ok(existsSync(join(native, 'crates/occipital/build.rs')));
  rmSync(join(checkout, 'tests/deleted.test.mjs')); rmSync(join(checkout, 'crates/occipital/build.rs'));
  const second = sourceIdentity(checkout, tools, env);
  assert.notEqual(second.tree, first.tree);
  assert.deepEqual(materializeSource(checkout, tree, second.files), snapshotIdentity(checkout, second.files));
  materializeSource(checkout, native, second.files.filter(name => name.startsWith('crates/')));
  assert.equal(existsSync(join(tree, 'tests/deleted.test.mjs')), false);
  assert.equal(existsSync(join(tree, 'crates/occipital/build.rs')), false);
  assert.equal(existsSync(join(native, 'crates/occipital/build.rs')), false);
});

test('bootstrap loads the owned project from paths containing URL-reserved characters', async t => {
  const f = admissionFixture(t, 'import {test} from "node:test"; import {writeFileSync} from "node:fs"; test("owned project loaded", () => { writeFileSync("probe-counter", "hit"); });', 'runtime # 100% bootstrap');
  const report = await f.execute();
  assert.equal(report.status, 'passed'); assert.equal(report.counts.pass, 1);
  assert.equal(readFileSync(join(f.inputs.pi.root, 'probe-counter'), 'utf8'), 'hit');
  assert.equal(existsSync(report.runDirectory), false);
});

test('host admission failure still writes an explicit safe setup report', async t => {
  const f = admissionFixture(t); writeFileSync(join(f.coding, 'package.json'), '{}');
  await assert.rejects(f.execute(), /version mismatch/);
  const report = JSON.parse(readFileSync(f.output));
  assert.equal(report.status, 'setup-failed'); assert.equal(report.reason, 'host-inputs');
  assert.equal(report.runDirectory, undefined); assert.deepEqual(report.counts, {});
});

test('missing runtime root still writes an explicit setup report', async t => {
  const f = admissionFixture(t); f.inputs.runRoot = join(f.root, 'missing-runtime'); f.save();
  await assert.rejects(f.execute(), /existing runtime root/);
  const report = JSON.parse(readFileSync(f.output));
  assert.equal(report.status, 'setup-failed'); assert.equal(report.reason, 'runtime-root');
});

test('staged source corruption cannot execute under an unchanged original source identity', async t => {
  const f = admissionFixture(t); writeFileSync(join(f.inputs.pi.root, 'tests/harness/test-fixtures.test.ts'), 'throw new Error("stale source");');
  await assert.rejects(f.execute(), /source snapshot differs/);
  const report = JSON.parse(readFileSync(f.output));
  assert.equal(report.reason, 'source-snapshot'); assert.equal(existsSync(report.runDirectory), false);
});

test('bootstrap runtime mismatch is a setup failure, not a product assertion', async t => {
  const f = admissionFixture(t); f.inputs.node = { ...f.inputs.node, version: 'v0.0.0' }; f.save();
  const report = await f.execute();
  assert.equal(report.status, 'setup-failed'); assert.equal(report.reason, 'bootstrap-runtime');
  assert.equal(existsSync(report.runDirectory), false);
});

test('native bootstrap class identity mismatch is reported as a harness failure', async t => {
  const f = admissionFixture(t); writeFileSync(join(f.coding, 'index.js'), 'export class CustomEditor {}');
  const report = await f.execute();
  assert.equal(report.status, 'harness-failed'); assert.equal(report.reason, 'bootstrap-class-identity');
  assert.equal(existsSync(report.runDirectory), false);
});

test('intentional product assertion remains distinct from setup and harness failures', async t => {
  const f = admissionFixture(t), report = await f.execute();
  assert.equal(report.status, 'failed'); assert.equal(report.reason, 'test-failure'); assert.equal(report.counts.fail, 1);
  assert.equal(existsSync(report.runDirectory), false);
});

function controlEvents(f) {
  const path = join(f.control, 'events.jsonl');
  return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
}

async function controlWait(predicate, message) {
  const deadline = Date.now() + 10000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, message);
    await delay(10);
  }
}

function processAlive(pid) {
  assert.ok(Number.isSafeInteger(pid) && pid > 1, 'only recorded positive process IDs may be probed');
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

function runnerControlFixture(t, modes) {
  const files = Object.entries(modes).map(([id, mode]) => [`tests/harness/control-${id}.test.mjs`, `
    import {test} from 'node:test';
    import {appendFileSync, existsSync} from 'node:fs';
    import {spawn} from 'node:child_process';
    import {once} from 'node:events';
    import {setTimeout as delay} from 'node:timers/promises';
    const id = ${JSON.stringify(id)}, mode = ${JSON.stringify(mode)};
    const record = event => appendFileSync('runner-control/events.jsonl', JSON.stringify({id, pid:process.pid, ...event}) + '\\n');
    const wait = async name => {
      const deadline = Date.now() + 15000;
      while (!existsSync('runner-control/' + name)) {
        if (Date.now() >= deadline) throw new Error('fixture gate expired: ' + name);
        await delay(10);
      }
    };
    if (mode === 'startup') {
      record({event:'startup'});
      await wait('release-' + id);
      process.kill(process.pid, 'SIGKILL');
    }
    test('controlled ' + id, async t => {
      const allocation = Buffer.alloc(mode === 'memory' ? 32 * 1024 * 1024 : 1024, 0x61);
      let checksum = 0;
      for (let index = 0; index < 100000; index++) checksum = (checksum + index) | 0;
      let child, closed, stopping = false;
      if (mode === 'descendant') {
        child = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 20000); console.log("READY");'], {stdio:['ignore','pipe','ignore']});
        closed = once(child, 'close');
        await once(child.stdout, 'data');
        const stop = async () => {
          if (stopping) return;
          stopping = true;
          child.kill('SIGTERM');
          await closed;
          record({event:'reaped', descendant:child.pid});
          process.exit(0);
        };
        process.on('SIGINT', stop); process.on('SIGTERM', stop);
        t.after(async () => { child.kill('SIGTERM'); await closed; });
      }
      record({event:'start', descendant:child?.pid, root:process.env.TIDY_TEST_ROOT, bytes:allocation.length, checksum});
      try {
        await wait('release-' + id);
        if (mode === 'reject') throw new Error('controlled rejection ' + id);
        if (mode === 'cancel') {
          const controller = new AbortController();
          await t.test('cancelled child', {signal:controller.signal}, () => {
            return new Promise(() => setImmediate(() => {
              record({event:'cancellation-requested'});
              controller.abort(new Error('controlled cancellation'));
            }));
          });
        }
      } finally {
        const usage = process.resourceUsage();
        record({event:'finish', bytes:allocation[0], memoryPeakBytes:usage.maxRSS * 1024, userCpuMs:usage.userCPUTime / 1000, systemCpuMs:usage.systemCPUTime / 1000});
      }
    });
  `]);
  const f = admissionFixture(t, '', 'runtime', Object.fromEntries(files));
  f.control = join(f.inputs.pi.root, 'runner-control'); mkdirSync(f.control);
  f.selected = files.map(([file]) => file.slice('tests/'.length)).sort();
  f.release = id => writeFileSync(join(f.control, 'release-' + id), 'release');
  f.releaseAll = () => { for (const id of Object.keys(modes)) f.release(id); };
  return f;
}

function assertWorkerReports(f, report, { complete = true } = {}) {
  assert.deepEqual(report.selected, f.selected);
  assert.equal(report.resources.collection.descendantsIncluded, false);
  assert.equal(report.resources.collection.mode, 'worker-lifetime-high-water');
  assert.deepEqual(report.resources.files.map(item => item.file), f.selected);
  for (const item of report.resources.files) {
    assert.equal(item.scope, 'worker-process-lifetime-excluding-descendants');
    const id = /control-(.+)\.test\.mjs$/.exec(item.file)[1];
    const start = controlEvents(f).find(event => event.id === id && ['start', 'startup', 'bootstrap'].includes(event.event));
    if (!complete && item.unavailableReason === 'worker-not-observed') {
      assert.equal(start, undefined, 'a started worker must retain its initial resource observation');
      assert.equal(item.complete, false);
      for (const key of ['memoryPeakBytes', 'userCpuMs', 'systemCpuMs']) assert.equal(item[key], null);
      continue;
    }
    assert.equal(typeof item.complete, 'boolean');
    if (!item.complete) {
      assert.equal(item.finishedAt, null);
      assert.equal(item.unavailableReason, 'worker-exit-record-unavailable');
    }
    assert.equal(item.pid, start.pid, 'resource PID must belong to this file, not its peer or descendant');
    assert.equal(item.memoryMethod, 'node-resourceUsage-maxRSS');
    assert.equal(item.cpuMethod, 'node-resourceUsage-microseconds-converted-to-ms');
    assert.ok(Number.isFinite(item.elapsedMs) && item.elapsedMs > 0);
    for (const key of ['userCpuMs', 'systemCpuMs']) assert.ok(Number.isFinite(item[key]) && item[key] >= 0);
    assert.ok(item.userCpuMs + item.systemCpuMs > 0);
    if (item.memoryPeakBytes === null) assert.ok(item.unavailable.includes('memoryPeakBytes'));
    else assert.ok(item.memoryPeakBytes > 0);
    const finish = controlEvents(f).find(event => event.id === id && event.event === 'finish');
    if (finish) for (const key of ['memoryPeakBytes', 'userCpuMs', 'systemCpuMs']) {
      if (item[key] !== null) assert.ok(item[key] >= finish[key], key + ' must include the same worker body, using the declared units');
    }
    if (complete) {
      assert.equal(item.complete, true);
      assert.ok(Number.isFinite(Date.parse(item.finishedAt)));
    }
    const raw = JSON.parse(readFileSync(join(dirname(f.output), report.resources.observations, item.pid + '.json')));
    for (const key of ['file', 'pid', 'complete', 'elapsedMs', 'memoryPeakBytes', 'userCpuMs', 'systemCpuMs']) assert.equal(item[key], raw[key], 'final report must preserve attributed worker observation: ' + key);
    assert.deepEqual(item.rerun, [f.inputs.node.path, 'scripts/test/run.mjs', '--inputs', f.path, '--suite', 'groups', '--files', item.file, '--jobs', '1']);
  }
  for (const aggregate of [report.resources.aggregateBefore, report.resources.aggregateAfter]) {
    assert.equal(typeof aggregate.available, 'boolean');
    if (aggregate.available) assert.equal(aggregate.scope, 'containment-scope-lifetime-not-exclusive-to-this-run-or-stage');
    else assert.equal(typeof aggregate.reason, 'string');
  }
  assert.equal(existsSync(report.runDirectory), false);
  assert.ok(Number.isFinite(report.elapsedMs) && report.elapsedMs > 0);
  assert.ok(report.steps.every(step => Number.isFinite(step.elapsedMs) && step.elapsedMs > 0));
}

function assertWorkerBound(f, expectedMaximum) {
  const active = new Set(), starts = [], finishes = [];
  let maximum = 0;
  for (const event of controlEvents(f)) {
    if (event.event === 'start') {
      assert.equal(active.has(event.id), false); active.add(event.id); starts.push(event.id);
      maximum = Math.max(maximum, active.size);
    } else if (event.event === 'finish') {
      assert.equal(active.delete(event.id), true); finishes.push(event.id);
    }
  }
  assert.equal(maximum, expectedMaximum, 'barrier-held workers prove actual overlap and the configured bound');
  assert.equal(active.size, 0);
  assert.deepEqual(starts.sort(), ['a', 'b', 'c', 'd']);
  assert.deepEqual(finishes.sort(), starts);
}

function startControlCLI(f, jobs) {
  const runner = spawn(f.inputs.node.path, [fileURLToPath(new URL('../../../scripts/test/run.mjs', import.meta.url)),
    '--inputs', f.path, '--suite', 'harness', '--files', f.selected.join(','), '--jobs', String(jobs), '--output', f.output],
    { env:childEnv(join(f.root, 'outer'), {}, f.inputs), stdio:'ignore' });
  const closed = new Promise((resolve, reject) => { runner.once('error', reject); runner.once('close', (code, signal) => resolve({code, signal})); });
  return { runner, closed };
}

for (const entry of ['execute', 'CLI']) for (const jobs of [1, 2]) test(`actual ${entry} jobs=${jobs} bounds held file workers and attributes final resources`, { timeout: 45000 }, async t => {
  const f = runnerControlFixture(t, { a:'memory', b:'plain', c:'plain', d:'plain' });
  const cli = entry === 'CLI' ? startControlCLI(f, jobs) : null;
  const running = cli ? cli.closed.then(result => {
    assert.equal(result.code, 0); assert.equal(result.signal, null);
    return JSON.parse(readFileSync(f.output));
  }) : f.execute({ files:f.selected.join(','), jobs:String(jobs) });
  try {
    const released = new Set();
    if (jobs === 2) {
      await controlWait(() => controlEvents(f).filter(event => event.event === 'start').length >= 2, 'two workers must reach the held barrier');
      assert.equal(controlEvents(f).filter(event => event.event === 'start').length, 2);
      for (const id of ['b', 'c', 'd']) {
        await controlWait(() => controlEvents(f).some(event => event.id === id && event.event === 'start'), 'a held peer must not prevent the next free-slot worker');
        f.release(id);
        await controlWait(() => controlEvents(f).some(event => event.id === id && event.event === 'finish'), 'the peer must finish while the controlled slow case remains held');
      }
      assert.equal(controlEvents(f).some(event => event.id === 'a' && event.event === 'finish'), false);
      f.release('a');
    } else while (released.size < f.selected.length) {
      await controlWait(() => controlEvents(f).some(event => event.event === 'start' && !released.has(event.id)), 'the next serial worker must reach its held barrier');
      const batch = controlEvents(f).filter(event => event.event === 'start' && !released.has(event.id));
      assert.equal(batch.length, 1);
      for (const event of batch) { released.add(event.id); f.release(event.id); }
    }
    const report = await running;
    assert.equal(report.status, 'passed'); assert.equal(report.jobs, jobs); assert.equal(report.counts.pass, 4);
    assertWorkerBound(f, jobs); assertWorkerReports(f, report);
    assert.equal(report.resources.intervalsComplete, true);
    assert.equal(report.resources.maxObservedFileWorkers, jobs);
    for (const id of ['a', 'b', 'c', 'd']) {
      const item = report.cases.find(item => item.name === 'controlled ' + id);
      assert.equal(item.file, 'tests/harness/control-' + id + '.test.mjs'); assert.equal(item.status, 'passed');
      assert.ok(Number.isFinite(item.durationMs) && item.durationMs >= 0);
      assert.ok(report.slowestTests.some(item => item.name === 'controlled ' + id));
      assert.ok(report.resources.slowestFiles.some(item => item.file === 'harness/control-' + id + '.test.mjs'));
    }
    if (jobs === 2) {
      assert.equal(report.slowestTests[0].name, 'controlled a', 'barrier-held slow case must be identifiable without a duration threshold');
      assert.equal(report.resources.slowestFiles[0].file, 'harness/control-a.test.mjs');
    }
    const memory = report.resources.files.find(item => item.file === 'harness/control-a.test.mjs');
    assert.equal(controlEvents(f).find(event => event.id === 'a' && event.event === 'start').bytes, 32 * 1024 * 1024);
    if (memory.memoryPeakBytes !== null) assert.ok(report.resources.largestWorkers.some(item => item.file === memory.file && item.pid === memory.pid));
  } finally { f.releaseAll(); await running; }
});

for (const mode of ['reject', 'cancel', 'startup', 'bootstrap']) test(`actual parallel execute preserves peer evidence on ${mode} failure`, { skip:mode === 'startup' && process.platform === 'win32', timeout:45000 }, async t => {
  const f = runnerControlFixture(t, { a:'plain', b:mode });
  if (mode === 'bootstrap') writeFileSync(join(f.coding, 'index.js'), `
    import {Editor} from '@earendil-works/pi-tui';
    import {appendFileSync, existsSync} from 'node:fs';
    import {setTimeout as delay} from 'node:timers/promises';
    export class CustomEditor extends Editor {}
    if (process.argv[1]?.endsWith('control-b.test.mjs')) {
      appendFileSync('runner-control/events.jsonl', JSON.stringify({event:'bootstrap', id:'b', pid:process.pid}) + '\\n');
      const deadline = Date.now() + 15000;
      while (!existsSync('runner-control/release-b')) {
        if (Date.now() >= deadline) throw new Error('bootstrap fixture gate expired');
        await delay(10);
      }
      throw new Error('controlled SDK bootstrap import failure');
    }
  `);
  const running = f.execute({ files:f.selected.join(','), jobs:'2' });
  try {
    await controlWait(() => new Set(controlEvents(f).map(event => event.id)).size === 2, 'peer and failing worker must both start');
    f.releaseAll();
    const report = await running;
    assert.equal(report.status, mode === 'bootstrap' ? 'harness-failed' : 'failed');
    assert.equal(report.reason, mode === 'bootstrap' ? 'bootstrap-sdk-import' : 'test-failure');
    assert.equal(report.jobs, 2);
    assert.ok(report.cases.some(item => item.name === 'controlled a' && item.status === 'passed'));
    assert.ok(report.counts.fail > 0 || report.counts.cancelled > 0);
    assert.ok(report.cases.some(item => item.file === 'tests/harness/control-b.test.mjs' && item.status === 'failed'), 'failure evidence must remain attributed to the failing file');
    assert.equal(report.cases.some(item => item.name === 'controlled a' && item.status === 'failed'), false);
    if (mode === 'reject') assert.ok(report.cases.some(item => item.name === 'controlled b' && item.status === 'failed'));
    if (mode === 'cancel') {
      assert.ok(report.counts.cancelled > 0);
      assert.equal(controlEvents(f).filter(event => event.id === 'b' && event.event === 'cancellation-requested').length, 1);
    }
    assertWorkerReports(f, report, { complete:mode !== 'startup' });
    const failed = report.resources.files.find(item => item.file === 'harness/control-b.test.mjs');
    if (mode === 'startup') {
      assert.equal(failed.complete, false);
      assert.equal(failed.unavailableReason, 'worker-exit-record-unavailable');
      assert.equal(report.resources.intervalsComplete, false);
    }
    if (mode === 'bootstrap') assert.equal(controlEvents(f).some(event => event.id === 'b' && event.event === 'start'), false, 'bootstrap failure must precede the test body');
  } finally { f.releaseAll(); await running; }
});

for (const signal of ['SIGINT', 'SIGTERM']) test(`actual run CLI ${signal} reaps two active workers' descendants and reports cleanup`, { skip:process.platform === 'win32', timeout:45000 }, async t => {
  const f = runnerControlFixture(t, { a:'descendant', b:'descendant', c:'plain' });
  const { runner, closed } = startControlCLI(f, 2);
  const lifetime = setTimeout(() => runner.kill('SIGTERM'), 25000);
  try {
    await controlWait(() => controlEvents(f).filter(event => event.event === 'start' && event.descendant).length === 2, 'two real worker/descendant pairs must reach the live barrier');
    const started = controlEvents(f).filter(event => event.event === 'start');
    assert.equal(started.length, 2);
    for (const event of started) {
      assert.equal(processAlive(event.pid), true); assert.equal(processAlive(event.descendant), true);
      assert.equal(existsSync(event.root), true);
    }
    runner.kill(signal);
    await controlWait(() => runner.exitCode !== null || runner.signalCode !== null, 'runner must finish external interruption');
    const result = await closed;
    assert.equal(result.code, 1); assert.equal(result.signal, null);
    await controlWait(() => started.every(event => !processAlive(event.pid) && !processAlive(event.descendant)), 'every active worker and actual descendant must be reaped');
    const report = JSON.parse(readFileSync(f.output));
    assert.equal(report.status, 'failed'); assert.equal(report.reason, 'interrupted'); assert.equal(report.interruption, signal);
    assert.equal(report.jobs, 2); assertWorkerReports(f, report, {complete:false});
    for (const event of started) {
      const resource = report.resources.files.find(item => item.pid === event.pid);
      assert.ok(resource, 'active worker resources remain attributed after interruption');
      assert.equal(report.resources.files.some(item => item.pid === event.descendant), false, 'worker RSS must not be presented as descendant RSS');
    }
    for (const event of started) assert.equal(existsSync(event.root), false);
    const unstarted = report.resources.files.find(item => item.file === 'harness/control-c.test.mjs');
    assert.equal(unstarted.complete, false); assert.equal(unstarted.unavailableReason, 'worker-not-observed');
    assert.equal(unstarted.memoryPeakBytes, null);
    const progress = readFileSync(join(f.root, 'report.progress.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(progress.at(-1).event, 'run-complete'); assert.equal(progress.at(-1).status, 'failed');
    assert.ok(readFileSync(join(f.root, 'report.tests.jsonl'), 'utf8').length > 0, 'interrupted worker events remain inspectable');
  } finally {
    clearTimeout(lifetime); f.releaseAll();
    for (const event of controlEvents(f)) for (const pid of [event.descendant, event.pid]) {
      if (pid && processAlive(pid)) process.kill(pid, 'SIGKILL');
    }
    if (runner.exitCode === null && runner.signalCode === null) runner.kill('SIGTERM');
    await closed;
  }
});

test('Rust runner rejects a PATH delimiter in the pinned Rust directory before launching Cargo', async t => {
  const f = admissionFixture(t, '', 'runtime', cargoCommands(['test'], `record({});`), { rust: true });
  for (const separator of [delimiter, delimiter.repeat(2)]) {
    const root = join(f.root, `rust${separator}pinned`);
    mkdirSync(join(root, 'bin'), { recursive: true });
    f.inputs.rust = { root, home: root, cargo: process.execPath };
    f.save();
    await assert.rejects(f.execute({ suite: 'rust', files: undefined }), /Rust root.*PATH delimiter/);
    assert.equal(existsSync(join(root, 'calls.jsonl')), false);
  }
});

// Node stands in for Cargo: its script name is the subcommand, even on Windows.
// Accept either a project working directory or a manifest option. Both locations
// have the same recorder, so an obsolete launch still leaves evidence.
function cargoCommands(names, body) {
  const child = `
    import { appendFileSync } from 'node:fs';
    import { basename, join, resolve } from 'node:path';
    const command = basename(process.argv[1]), args = process.argv.slice(2);
    const index = args.findIndex(arg => arg === '--manifest-path' || arg.startsWith('--manifest-path='));
    const manifest = index < 0 ? 'Cargo.toml' : args[index] === '--manifest-path'
      ? args.splice(index, 2)[1] : args.splice(index, 1)[0].slice('--manifest-path='.length);
    const record = data => appendFileSync(join(process.env.CARGO_HOME, 'calls.jsonl'),
      JSON.stringify({ manifest: resolve(manifest), ...data }) + '\\n');
    ${body}
  `;
  return Object.fromEntries(names.flatMap(name => [[name, child], ['crates/occipital/' + name, child]]));
}

function readCargoCalls(inputs) {
  return readFileSync(join(inputs.rust.home, 'calls.jsonl'), 'utf8').trim().split('\n').map(line => {
    const { manifest, ...call } = JSON.parse(line);
    assert.equal(manifest, join(inputs.pi.root, 'crates/occipital/Cargo.toml'));
    return call;
  });
}

function rustGate(t, fail) {
  const commands = cargoCommands(['test', 'fmt', 'clippy'], `
    record({ args: [command, ...args] });
    const failed = command === ${JSON.stringify(fail)};
    if (command === 'test') {
      console.log('test ' + command + ' ... ' + (failed ? 'FAILED' : 'ok'));
      console.log('test result: ' + (failed ? 'FAILED. 0 passed; 1 failed' : 'ok. 1 passed; 0 failed') + '; 0 ignored; 0 measured; 0 filtered out;');
    }
    if (failed) process.exitCode = 17;
  `);
  const f = admissionFixture(t, '', 'runtime', commands, { rust: true });
  const root = join(f.root, 'rust');
  mkdirSync(join(root, 'bin'), { recursive: true });
  f.inputs.rust = { root, home: root, cargo: process.execPath };
  f.save();
  return async (suite, targets = []) => {
    const report = await f.execute({ suite, files: undefined, 'rust-test': targets });
    const calls = readCargoCalls(f.inputs).map(call => call.args);
    return { report, calls };
  };
}

const locked = ['--locked', '--offline'];
const strict = ['--', '-D', 'warnings'];
for (const { suite, commands, failures } of [
  { suite: 'rust', commands: [['test', '--workspace', ...locked]], failures: ['test'] },
  { suite: 'rust-check', commands: [['fmt', '--all', '--', '--check'],
    ['clippy', '--workspace', '--all-targets', ...locked, ...strict]], failures: ['fmt', 'clippy'] },
]) {
  for (const fail of [null, ...failures]) {
    test(`Rust gate ${suite} ${fail ? 'stops on ' + fail : 'selects only the application'}`, async t => {
      const { report, calls } = await rustGate(t, fail)(suite);
      const count = fail ? failures.indexOf(fail) + 1 : commands.length;
      assert.deepEqual(calls, commands.slice(0, count));
      assert.equal(report.status, fail ? 'failed' : 'passed');
      assert.equal(report.exitCode, fail ? 17 : 0);
      const statuses = calls.map((_, i) => fail && i === count - 1 ? 'failed' : 'passed');
      assert.deepEqual(report.steps.map(step => step.status), statuses);
      assert.deepEqual(report.steps.map(step => step.exitCode), statuses.map(status => status === 'failed' ? 17 : 0));
      if (suite === 'rust') {
        assert.deepEqual(report.cases.map(row => [row.name, row.status]), statuses.map((status, i) => [failures[i], status]));
        assert.equal(report.counts.tests, count);
        assert.equal(report.counts.pass, fail ? count - 1 : count);
        assert.equal(report.counts.fail, fail ? 1 : 0);
      }
    });
  }
}

test('Rust gate keeps explicit integration targets and allocator-only runs narrow', async t => {
  const targets = ['semantic_engine', 'vocabulary'];
  const focused = await rustGate(t, null)('rust', targets);
  assert.equal(focused.report.status, 'passed');
  assert.deepEqual(focused.report.selection.rustTests, targets);
  assert.deepEqual(focused.calls, [['test', '--workspace', ...locked, '--test', 'semantic_engine', '--test', 'vocabulary']]);
  const allocator = await rustGate(t, null)('rust-allocator');
  assert.equal(allocator.report.status, 'passed');
  assert.deepEqual(allocator.calls, [['test', ...locked, '-p', 'occipital', '--example', 'engine_probe', 'allocator_diagnostic_tracks_the_actual_glibc_api']]);
});

for (const targets of [['reproduce'], ['vocabulary', 'reproduce']]) {
  test(`Rust gate propagates Cargo refusal of ${targets.join(' + ')} without widening the selection`, async t => {
    // Cargo owns target admission. Simulate its refusal here, not target discovery.
    const { report, calls } = await rustGate(t, 'test')('rust', targets);
    assert.deepEqual(calls, [['test', '--workspace', ...locked, ...targets.flatMap(name => ['--test', name])]]);
    assert.equal(report.status, 'failed');
    assert.equal(report.exitCode, 17);
  });
}

for (const explicit of [false, true]) {
  test(`Rust runner keeps prepared Git ${explicit ? 'after the compiler PATH' : 'without a compiler PATH'}`, async t => {
    // With Node standing in for Cargo, the first argument of `cargo test` runs
    // this fixture in the actual child environment, without a Rust installation.
    const commands = cargoCommands(['test'], `
      import { spawnSync } from 'node:child_process';
      const git = spawnSync('git', ['--version']);
      record({ args, git: git.error?.code ?? git.status, path: process.env.PATH });
    `);
    const f = admissionFixture(t, '', 'runtime', commands, { rust: true });
    const root = join(f.root, 'pinned Rust'), bin = join(root, 'bin'), compilerDir = join(f.root, 'compiler tools');
    mkdirSync(bin, { recursive: true }); mkdirSync(compilerDir);
    f.inputs.rust = { root, home: root, cargo: process.execPath, environment: explicit ? { PATH: compilerDir } : {} };
    f.save();
    const report = await f.execute({ suite: 'rust', files: undefined });
    assert.equal(report.status, 'passed');
    const observed = readCargoCalls(f.inputs);
    const prepared = f.inputs.tools.path ?? f.inputs.tools.bin;
    const path = [bin, ...(explicit ? [compilerDir] : []), prepared].join(delimiter);
    assert.deepEqual(observed, [{ args: ['--workspace', ...locked], git: 0, path }]);
  });
}

test('repeated tool preparation removes tools no longer declared without inheriting a search path', t => {
  const { root } = fixture(t), original = readInputs(), directory = join(root, 'sentinel-tools'); mkdirSync(directory);
  const sentinel = join(directory, process.platform === 'win32' ? 'sentinel.exe' : 'sentinel'); writeFileSync(sentinel, 'fixture');
  const base = { git: original.tools.git, npm: original.tools.npm };
  const first = materializeTools(root, original.node.path, { ...base, sentinel });
  if (process.platform === 'win32') assert.ok(first.path.split(delimiter).includes(directory));
  else assert.equal(existsSync(join(first.bin, 'sentinel')), true);
  const second = materializeTools(root, original.node.path, base);
  assert.equal(existsSync(join(second.bin, 'sentinel')), false);
  assert.equal(second.path.split(delimiter).includes(directory), false);
  assert.equal(second.path.includes('wrong-bin'), false);
});

test('importing preparation and runner APIs never executes CLI parsing for caller positional arguments', t => {
  const { root, inputs } = fixture(t);
  const modules = ['../../../scripts/test/prepare.mjs', '../../../scripts/test/run.mjs'].map(path => new URL(path, import.meta.url).href);
  const result = execFileSync(process.execPath, ['--input-type=module', '-e',
    `for (const url of ${JSON.stringify(modules)}) await import(url); console.log('import-only');`, 'build'],
    { cwd: root, env: childEnv(root, {}, inputs), encoding: 'utf8' });
  assert.equal(result.trim(), 'import-only');
});

test('clean and poisoned callers execute the same coverage without loading ambient startup hooks in tests', async t => {
  const f = admissionFixture(t, `
    import {test} from 'node:test'; import assert from 'node:assert/strict';
    test('isolated import boundary', () => {
      for (const key of ['NODE_OPTIONS', 'NODE_PATH', 'HTTPS_PROXY', 'OPENAI_API_KEY', 'SUBC_CONNECTION_FILE', 'TIDY_AMBIENT_SENTINEL']) assert.equal(process.env[key], undefined, key);
      assert.equal(process.env.LC_ALL, 'C.UTF-8'); assert.equal(process.env.TZ, 'UTC');
      assert.equal(process.env.PI_OFFLINE, '1'); assert.ok(process.env.PI_CODING_AGENT_DIR.endsWith('agent'));
    });
  `);
  const pollution = join(f.root, 'polluted'); mkdirSync(pollution);
  const marker = join(pollution, 'startup.jsonl'), hook = join(pollution, 'startup.cjs');
  writeFileSync(hook, `require('node:fs').appendFileSync(${JSON.stringify(marker)}, JSON.stringify({entry:process.argv[1]})+'\\n');`);
  const npmrc = join(pollution, '.npmrc'); writeFileSync(npmrc, 'registry=http://127.0.0.1:1/\n');
  const before = readFileSync(npmrc), base = childEnv(join(f.root, 'caller'), {}, f.inputs);
  const runner = fileURLToPath(new URL('../../../scripts/test/run.mjs', import.meta.url));
  const run = async (name, env) => {
    const output = join(f.root, name + '.json');
    const child = spawn(f.inputs.node.path, [runner, '--inputs', f.path, '--suite', 'harness', '--files', 'harness/test-fixtures.test.ts', '--output', output], { env, stdio: 'ignore' });
    const code = await new Promise((yes, no) => { child.once('error', no); child.once('close', yes); });
    assert.equal(code, 0, name);
    return JSON.parse(readFileSync(output));
  };
  const clean = await run('clean', base);
  const dirty = await run('dirty', { ...base, HOME: pollution, USERPROFILE: pollution, PI_CODING_AGENT_DIR: pollution,
    NODE_OPTIONS: '--require ' + JSON.stringify(hook), NODE_PATH: pollution,
    HTTPS_PROXY: 'http://127.0.0.1:1', OPENAI_API_KEY: 'fixture-not-a-key', SUBC_CONNECTION_FILE: join(pollution, 'service.json'),
    npm_config_userconfig: npmrc, npm_config_registry: 'http://127.0.0.1:1/',
    TZ: 'Pacific/Honolulu', LC_ALL: 'fixture-invalid', TIDY_AMBIENT_SENTINEL: 'poison' });
  assert.deepEqual(dirty.selected, clean.selected); assert.deepEqual(dirty.counts, clean.counts);
  assert.equal(dirty.pi, clean.pi); assert.equal(dirty.status, 'passed');
  const hooks = readFileSync(marker, 'utf8').trim().split('\n').map(row => JSON.parse(row));
  assert.deepEqual(hooks, [{ entry: runner }], 'only the explicitly out-of-bound caller starts with NODE_OPTIONS, never test parents/workers');
  assert.deepEqual(readFileSync(npmrc), before);
});

test('owned npm setup rejects an unsupported selected Node engine instead of producing warning-only inputs', t => {
  const { root } = fixture(t), inputs = readInputs();
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'engine-admission-fixture', version: '0.0.0', private: true, engines: { node: '>=999.0.0' } }));
  const result = spawnSync(inputs.node.path, [inputs.tools.npm, 'install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'],
    { cwd: root, env: childEnv(join(root, 'environment'), {}, inputs), encoding: 'utf8', timeout: 15000 });
  assert.equal(result.error, undefined); assert.notEqual(result.status, 0);
  assert.equal(result.stderr.includes('EBADENGINE'), true, 'npm must reject the incompatible declared engine');
});

test('every Node test entry rejects direct execution without bootstrap even when inputs are supplied', t => {
  const directory = fileURLToPath(new URL('../../', import.meta.url));
  for (const { file } of discoverEntries(readInputs().pi.root).filter(entry => entry.layer !== 'script' && entry.category !== 'native-build')) {
    const contents = readFileSync(join(directory, file), 'utf8');
    for (const source of [contents, '// Comment header\r\n' + contents.replace(/\r?\n/g, '\r\n')]) {
      const firstImport = source.match(/^import[^\r\n]*/m)?.[0] ?? '';
      const guard = firstImport.match(/^import\s+(['"])([^'"\r\n]+)\1;?$/)?.[2];
      assert.ok(guard, file);
      assert.equal(fileURLToPath(new URL(guard, pathToFileURL(join(directory, file)))), join(directory, 'fixtures/test-guard.mjs'), file);
    }
  }
  const { root } = fixture(t), inputs = readInputs();
  const result = spawnSync(inputs.node.path, ['--test', '--test-name-pattern=^no-tests-selected$', join(directory, 'harness/terminal/terminal-harness.test.mjs')],
    { cwd: inputs.pi.root, env: childEnv(join(root, 'direct'), { TIDY_TEST_CONTEXT_READY: undefined }, inputs), encoding: 'utf8', timeout: 15000 });
  assert.notEqual(result.status, 0);
  assert.equal((result.stdout + result.stderr).includes('Tests require a fresh isolated process'), true);
});

function preparationFixture(t, files = {}) {
  const f = repository(t, {
    '.gitignore': 'node_modules/\n' + ignoredOutputs,
    'package.json': JSON.stringify({ type: 'module', devDependencies: { '@earendil-works/pi-coding-agent': '1.0.1', '@earendil-works/pi-tui': '1.0.1' } }),
    'package-lock.json': '{"packages":{}}',
    '.cargo/config.toml': '[build]\njobs = 1\n',
    ...files,
  });
  const original = readInputs(), marker = join(f.root, 'npm-started'), compileMarker = join(f.root, 'compile-started');
  const npm = join(f.root, 'npm.mjs');
  writeFileSync(npm, `
    import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
    writeFileSync(${JSON.stringify(marker)}, 'started');
    const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
    if (!existsSync('package-lock.json')) writeFileSync('package-lock.json', '{"packages":{}}');
    for (const name of ['pi-coding-agent', 'pi-tui', 'pi-ai', 'pi-agent-core']) {
      const id = '@earendil-works/' + name, version = manifest.dependencies?.[id] ?? '1.0.1';
      const root = 'node_modules/' + id; mkdirSync(root, {recursive:true});
      writeFileSync(root + '/package.json', JSON.stringify({name:id, version, bin:{pi:'cli.js'}}));
      writeFileSync(root + '/cli.js', '');
    }
  `);
  const rustRoot = join(f.root, 'rust'); mkdirSync(join(rustRoot, 'bin'), { recursive: true });
  for (const name of ['cargo', 'rustc']) writeFileSync(join(rustRoot, 'bin', name), `#!/bin/sh\nprintf started > '${compileMarker}'\nexit 1\n`, { mode: 0o755 });
  const tools = join(f.root, 'tools.json'); writeFileSync(tools, JSON.stringify({ npm }));
  const output = join(f.root, 'prepared'), runParent = join(f.root, 'runtime'); mkdirSync(runParent);
  const invoke = (args = [], preload) => spawnSync(original.node.path, [
    ...(preload ? ['--import', pathToFileURL(preload).href] : []), fileURLToPath(new URL('../../../scripts/test/prepare.mjs', import.meta.url)),
    '--root', f.checkout, '--output', output, '--run-root', runParent, '--tools', tools, ...(preload ? [] : ['--offline']), ...args],
    { cwd: f.root, env: childEnv(join(f.root, 'caller'), {}, original), encoding: 'utf8', timeout: 15000 });
  return { ...f, output, runParent, marker, compileMarker, rustRoot, invoke };
}

test('Pi-only preparation keeps the recipe without requiring or copying a grammar checkout', t => {
  const f = preparationFixture(t), { populate } = grammarCheckout(f);
  const prepare = () => {
    const result = f.invoke();
    assert.equal(result.status, 0, result.stderr);
    const inputs = readInputs(join(f.output, 'inputs.json'));
    assert.ok(existsSync(join(inputs.pi.root, recipePath)));
    assert.equal(existsSync(join(inputs.pi.root, 'build/grammars')), false);
    assert.equal(existsSync(join(inputs.pi.root, 'vendor/bat')), false);
    return inputs.source;
  };
  const empty = prepare();
  populate();
  mkdirSync(join(f.checkout, 'build/grammars'), { recursive: true });
  writeFileSync(join(f.checkout, dumpPath), application[dumpPath]);
  assert.deepEqual(prepare(), empty);
});

function stageNativeArtifact(f) {
  const commit = execFileSync(f.tools.git, ['rev-parse', 'HEAD'], { cwd: f.checkout, env: f.env, encoding: 'utf8' }).trim();
  const artifact = join(f.root, 'artifact'), target = 'fixture', version = '0.0.0';
  mkdirSync(join(artifact, 'packages', target), { recursive: true });
  const bytes = Buffer.from('#!/bin/sh\necho occipital 0.0.0\n');
  writeFileSync(join(artifact, 'packages', target, 'occipital'), bytes, { mode: 0o700 });
  writeFileSync(join(artifact, 'build-info.json'), JSON.stringify({ commit, version, target }));
  writeFileSync(join(artifact, 'native-release.staged.json'), JSON.stringify({ version, artifacts: [
    { target, maxBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') },
  ] }));
  return artifact;
}

test('commit-only artifact accepts an empty grammar checkout but not a changed gitlink', { skip: process.platform === 'win32' }, t => {
  const f = preparationFixture(t), { git } = grammarCheckout(f);
  git('add', '.gitmodules', 'crates');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'grammar gitlink');
  const artifact = stageNativeArtifact(f);
  const path = join(f.output, 'inputs.json');
  const admit = () => f.invoke(['--native-artifact', artifact]);
  const reuse = () => f.invoke(['--native-inputs', path]);
  const refresh = () => f.invoke(['--refresh-inputs', path]);
  const accepted = result => {
    assert.equal(result.status, 0, result.stderr);
    const inputs = readInputs(path);
    assert.equal(inputs.rust, undefined);
    assert.equal(existsSync(join(inputs.pi.root, 'build/grammars')), false);
    assert.equal(existsSync(join(inputs.pi.root, 'vendor/bat')), false);
    validateNative(inputs);
    return inputs.source;
  };
  const source = accepted(admit());
  mkdirSync(join(f.checkout, 'build/grammars'), { recursive: true });
  writeFileSync(join(f.checkout, dumpPath), application[dumpPath]);
  assert.deepEqual(accepted(reuse()), source);
  assert.deepEqual(accepted(refresh()), source);

  const rejectChanges = () => {
    const stale = [refresh(), reuse(), admit()];
    assert.deepEqual(stale.map(result => result.status), [1, 1, 1]);
    for (const result of stale) assert.match(result.stderr, /commit-only CI artifact/);
  };
  // No file in the neutral Pi snapshot changes when only the registered revision changes.
  git('update-index', '--cacheinfo', `160000,${'3'.repeat(40)},vendor/bat`);
  rejectChanges();
  git('restore', '--staged', 'vendor/bat');
  const manifest = 'crates/occipital/Cargo.toml';
  fs.appendFileSync(join(f.checkout, manifest), '# modified locally\n');
  rejectChanges();
  git('restore', manifest);
  assert.deepEqual(accepted(refresh()), source);
  assert.deepEqual(accepted(reuse()), source);
  assert.deepEqual(accepted(admit()), source);
});

function rustPreparation(t, extra = {}) {
  const f = preparationFixture(t, { ...application, ...extra });
  for (const name of ['cargo', 'rustc']) {
    writeFileSync(join(f.rustRoot, 'bin', name), `#!/bin/sh\n[ "$1" = --version ] || exit 1\necho '${name} 1.99.0 (inert)'\n`);
  }
  return f;
}

test('commit-only artifact with Rust requires a local dump matching the tracked recipe', { skip: process.platform === 'win32' }, t => {
  const f = rustPreparation(t), artifact = stageNativeArtifact(f), path = join(f.output, 'inputs.json');
  const dump = join(f.checkout, dumpPath), matching = application[dumpPath], damaged = Buffer.from(matching);
  damaged[0] ^= 1;
  const admit = (...args) => f.invoke(['--native-artifact', artifact, ...args]);

  // Without Rust the ignored local dump is unrelated to the staged helper.
  writeFileSync(dump, damaged);
  const standalone = admit();
  assert.equal(standalone.status, 0, standalone.stderr);
  const pi = readInputs(path);
  validateNative(pi);
  assert.equal(existsSync(join(pi.pi.root, dumpPath)), false);

  writeFileSync(dump, matching);
  const withRust = () => admit('--rust-root', f.rustRoot);
  const accepted = withRust();
  assert.equal(accepted.status, 0, accepted.stderr);
  const mixed = readInputs(path);
  assert.equal(mixed.rust.root, realpathSync(f.rustRoot));
  assert.equal(validateNative(mixed).sha256, pi.native.sha256);
  assert.deepEqual(readFileSync(join(mixed.pi.root, dumpPath)), matching);

  // Each invocation admits the same artifact afresh, not via --native-inputs.
  const attempts = [damaged, matching.subarray(1)].map(bytes => {
    writeFileSync(dump, bytes);
    const previous = readFileSync(path);
    const { status, stderr } = withRust();
    return { status, stderr, replaced: !previous.equals(readFileSync(path)) };
  });
  assert.deepEqual(attempts.map(({ status, replaced }) => ({ status, replaced })), [
    { status: 1, replaced: false }, { status: 1, replaced: false },
  ]);
  for (const attempt of attempts) assert.match(attempt.stderr, /dump/i);
});

test('mixed Pi and Rust snapshots keep the ready dump across native reuse and source refresh', { skip: process.platform === 'win32' }, t => {
  const f = rustPreparation(t), path = join(f.output, 'inputs.json');
  // A populated submodule must not become an additional application input.
  grammarCheckout(f).populate();
  writeFileSync(join(f.checkout, recipePath), application[recipePath]);
  const prepare = args => {
    const result = f.invoke(args);
    assert.equal(result.status, 0, result.stderr);
    const inputs = readInputs(path);
    const files = JSON.parse(readFileSync(join(inputs.runRoot, 'source-files.json')));
    assert.equal(files.some(name => name.startsWith('vendor/')), false);
    assert.equal(existsSync(join(inputs.pi.root, 'vendor/bat')), false);
    for (const name of [recipePath, dumpPath]) {
      assert.equal(files.filter(file => file === name).length, 1, name);
      assert.deepEqual(readFileSync(join(inputs.pi.root, name)), readFileSync(join(f.checkout, name)));
    }
    assert.equal(existsSync(join(inputs.pi.root, 'build/grammars/NOTICE')), false);
    return inputs;
  };
  const first = prepare(['--rust-root', f.rustRoot]);
  fs.appendFileSync(join(f.checkout, definition), ' ');
  writeFileSync(join(f.checkout, 'build/grammars/NOTICE'), 'packaging only');
  // Reuse an inert artifact with the actual source identity, not a second --rust-root.
  const previous = join(f.root, 'native.json'), bytes = readFileSync(f.marker);
  writeFileSync(previous, JSON.stringify({ rust: first.rust, native: { path: f.marker, bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'), commit: first.source.commit, nativeTree: first.source.nativeTree } }));
  const next = prepare(['--native-inputs', previous]);
  assert.deepEqual(next.rust, first.rust);
  assert.deepEqual(next.source, first.source);
  assert.equal(refreshInputs(path).preparationStats.sourceCopies, 0);
  const changed = Buffer.from(application[dumpPath]);
  changed[0] ^= 1;
  writeFileSync(join(f.checkout, dumpPath), changed);
  const rejected = f.invoke(['--native-inputs', previous]);
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.match(rejected.stderr, /source tree differs/);
  const refreshed = refreshInputs(path);
  assert.notEqual(refreshed.source.nativeTree, first.source.nativeTree);
  assert.deepEqual(readFileSync(join(refreshed.pi.root, dumpPath)), changed);
  assert.throws(() => validateNative(refreshed), /source tree differs/);
});

for (const name of [dumpPath, recipePath]) {
  test(`--build-native rejects a linked ${name} before npm or compilation`, { skip: process.platform === 'win32' }, t => {
    const f = preparationFixture(t, application), file = join(f.checkout, name), outside = join(f.root, 'outside');
    fs.renameSync(file, outside);
    symlinkSync(outside, file);
    const result = f.invoke(['--rust-root', f.rustRoot, '--build-native']);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, name === dumpPath ? /grammars\.dump/ : /recipe\.json/);
    assert.equal(existsSync(f.marker), false);
    assert.equal(existsSync(f.compileMarker), false);
    assert.deepEqual(readdirSync(f.runParent), []);
    assert.equal(existsSync(join(f.output, 'inputs.json')), false);
  });
}

test('--build-native runs offline Cargo on the stamped application copy without bat or compiler inputs', { skip: process.platform === 'win32' }, t => {
  const f = rustPreparation(t, {
    'crates/grammars/Cargo.toml': '[package]\nname = "grammars"\nversion = "0.0.0"\n',
    'crates/grammars/Cargo.lock': '# compiler lock\n',
    'crates/grammars/src/compiler.rs': '// compiler only\n',
    'crates/occipital/target/debug/stale': 'old build',
    'build/grammars/NOTICE': 'packaging only',
  });
  execFileSync('git', ['tag', 'occipital-v0.1.5'], { cwd: f.checkout, env: f.env });
  writeFileSync(join(f.rustRoot, 'bin/cargo'), `#!${process.execPath}
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
if (args[0] === '--version') console.log('cargo 1.99.0 (inert)');
else {
  appendFileSync(${JSON.stringify(f.compileMarker)}, JSON.stringify({ cwd: process.cwd(), args }) + '\\n');
  if (args[0] === 'build') {
    const release = join(process.env.CARGO_TARGET_DIR, 'release');
    mkdirSync(release, { recursive: true });
    writeFileSync(join(release, 'occipital'), '#!/bin/sh\\necho occipital 0.1.5\\n', { mode: 0o700 });
  }
}
`);
  const result = f.invoke(['--rust-root', f.rustRoot, '--build-native']);
  assert.equal(result.status, 0, result.stderr);
  const inputs = readInputs(join(f.output, 'inputs.json'));
  assert.equal(validateNative(inputs).version, '0.1.5');
  const calls = readFileSync(f.compileMarker, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(calls.map(call => call.args[0]), ['fetch', 'build']);
  const manifests = calls.map(({ cwd, args }) => {
    assert.ok(args.includes('--locked') && args.includes('--offline'));
    const flag = args.indexOf('--manifest-path');
    const inline = args.find(arg => arg.startsWith('--manifest-path='));
    return resolve(cwd, flag >= 0 ? args[flag + 1] : inline?.slice('--manifest-path='.length) ?? 'Cargo.toml');
  });
  const snapshot = resolve(manifests[0], '../../..');
  assert.ok(snapshot.startsWith(inputs.runRoot + sep));
  assert.notEqual(snapshot, inputs.pi.root);
  for (const manifest of manifests) assert.equal(manifest, join(snapshot, 'crates/occipital/Cargo.toml'));
  const files = readdirSync(snapshot, { recursive: true, withFileTypes: true })
    .filter(file => file.isFile()).map(file => relative(snapshot, join(file.parentPath, file.name)));
  assert.deepEqual(files.sort(), Object.keys(application).sort());
  for (const [name, bytes] of Object.entries(application)) {
    const stamped = /^crates\/occipital\/Cargo\.(toml|lock)$/.test(name) ? bytes.replace('0.0.0', '0.1.5') : bytes;
    assert.deepEqual(readFileSync(join(snapshot, name)), Buffer.from(stamped), name);
    for (const root of [f.checkout, inputs.pi.root]) assert.deepEqual(readFileSync(join(root, name)), Buffer.from(bytes), name);
  }
});

test('preparation rejects poisoned Cargo ancestry before npm or compilation and resolves runtime aliases', { skip: process.platform === 'win32' }, t => {
  for (const name of ['config.toml', 'config']) {
    const f = preparationFixture(t);
    mkdirSync(join(f.root, '.cargo')); writeFileSync(join(f.root, '.cargo', name), '[build]\nrustc-wrapper = "unowned-wrapper"\n');
    const alias = join(f.root, 'runtime-alias'); symlinkSync(f.runParent, alias);
    const result = f.invoke(['--run-root', alias, '--rust-root', f.rustRoot, '--build-native']);
    assert.equal(result.error, undefined); assert.notEqual(result.status, 0);
    assert.match(result.stderr, /neutral ancestry/);
    assert.equal(existsSync(f.marker), false); assert.equal(existsSync(f.compileMarker), false);
    assert.deepEqual(readdirSync(f.runParent), []); assert.equal(existsSync(join(f.output, 'inputs.json')), false);
  }
});

test('preparation rejects Git ancestry before npm starts', t => {
  const f = preparationFixture(t); writeFileSync(join(f.root, '.git'), 'gitdir: fixture-unowned\n');
  const result = f.invoke();
  assert.equal(result.error, undefined); assert.notEqual(result.status, 0); assert.match(result.stderr, /neutral ancestry/);
  assert.equal(existsSync(f.marker), false); assert.deepEqual(readdirSync(f.runParent), []);
});

test('neutral runtime accepts owned project Cargo configuration and retains successful receipt on failed retry', t => {
  const f = preparationFixture(t), success = f.invoke();
  assert.equal(success.error, undefined); assert.equal(success.status, 0, success.stderr);
  const receiptPath = join(f.output, 'inputs.json'), receipt = readFileSync(receiptPath), inputs = JSON.parse(receipt);
  validateNeutralRunRoot(inputs.runRoot);
  assert.equal(readFileSync(join(inputs.pi.root, '.cargo/config.toml'), 'utf8'), '[build]\njobs = 1\n');
  const runtimeFiles = readdirSync(f.runParent), before = readFileSync(join(inputs.pi.root, 'package.json'));
  const failure = f.invoke(['--pi-version', '1.2.0']);
  assert.equal(failure.error, undefined); assert.notEqual(failure.status, 0); assert.match(failure.stderr, /previously resolved/);
  assert.deepEqual(readFileSync(receiptPath), receipt); assert.deepEqual(readdirSync(f.runParent), runtimeFiles);
  assert.deepEqual(readFileSync(join(inputs.pi.root, 'package.json')), before);
  assert.ok(existsSync(join(f.output, 'dependencies/node_modules'))); assert.ok(existsSync(join(f.output, 'environment/cache')));
});

test('online alternate-host preparation retries only the selected version and rejects invalid metadata before npm', t => {
  for (const [statuses, version, error] of [
    [[429, 200], '1.2.0', undefined],
    [[404], '1.2.0', /HTTP status 404/],
    [[200], '1.3.0', /lacks coherent TUI dependency metadata/],
  ]) {
    const f = preparationFixture(t), preload = join(f.root, 'registry.mjs'), trace = join(f.root, 'requests');
    const url = 'https://registry.npmjs.org/@earendil-works%2fpi-coding-agent/1.2.0';
    writeFileSync(preload, `import {appendFileSync} from 'node:fs';
      const statuses = ${JSON.stringify(statuses)}; globalThis.fetch = async url => {
        if (url !== ${JSON.stringify(url)} || !statuses.length) throw new Error('Unexpected registry request');
        appendFileSync(${JSON.stringify(trace)}, url + '\\n');
        return Response.json({version:${JSON.stringify(version)}, dependencies:{'@earendil-works/pi-tui':'1.2.1'}},
          {status:statuses.shift(), headers:{'Retry-After':'0'}});
      };`);
    const result = f.invoke(['--pi-version', '1.2.0'], preload);
    assert.equal(result.error, undefined);
    assert.equal(readFileSync(trace, 'utf8'), (url + '\n').repeat(statuses.length));
    assert.equal(existsSync(f.marker), !error);
    if (error) {
      assert.notEqual(result.status, 0); assert.match(result.stderr, error);
      assert.equal(existsSync(join(f.output, 'inputs.json')), false);
    } else {
      assert.equal(result.status, 0, result.stderr);
      const { pi } = JSON.parse(readFileSync(join(f.output, 'inputs.json')));
      assert.equal(pi.version, '1.2.0');
      assert.equal(pi.packages.find(entry => entry.name === '@earendil-works/pi-tui').version, '1.2.1');
    }
  }
});

test('first offline alternate-host preparation removes only its new runtime root on missing lock', t => {
  const f = preparationFixture(t), cargoCache = join(f.root, 'cargo-cache'); mkdirSync(cargoCache);
  const cacheFile = join(cargoCache, 'owned-cache'); writeFileSync(cacheFile, 'retain');
  const result = f.invoke(['--pi-version', '1.2.0', '--cargo-cache', cargoCache]);
  assert.equal(result.error, undefined); assert.notEqual(result.status, 0); assert.match(result.stderr, /previously resolved/);
  assert.deepEqual(readdirSync(f.runParent), []); assert.equal(existsSync(join(f.output, 'inputs.json')), false);
  assert.equal(existsSync(f.marker), false); assert.equal(readFileSync(cacheFile, 'utf8'), 'retain');
  assert.ok(existsSync(join(f.output, 'environment/cache')));
});

test('runner rejects newly introduced ancestor Cargo or Git configuration as setup failure without starting a child', async t => {
  for (const name of ['.cargo/config.toml', '.cargo/config', '.git']) {
    const f = admissionFixture(t, "import {writeFileSync} from 'node:fs'; writeFileSync('child-started', 'started');");
    const marker = join(f.inputs.pi.root, 'child-started'), retained = readdirSync(f.inputs.runRoot);
    mkdirSync(dirname(join(f.root, name)), { recursive: true }); writeFileSync(join(f.root, name), 'fixture poison');
    await assert.rejects(f.execute(), /neutral ancestry/);
    const report = JSON.parse(readFileSync(f.output));
    assert.equal(report.status, 'setup-failed'); assert.equal(report.reason, 'runtime-root-neutrality');
    assert.equal(report.runDirectory, undefined); assert.equal(report.steps, undefined); assert.deepEqual(report.counts, {});
    assert.equal(existsSync(marker), false); assert.deepEqual(readdirSync(f.inputs.runRoot), retained);
  }
});


test('preparation records canonical runtime and dependency paths when the requested parent is a symlink', { skip: process.platform === 'win32' }, t => {
  const f = preparationFixture(t), alias = join(f.root, 'runtime-alias');
  symlinkSync(f.runParent, alias);
  const result = f.invoke(['--run-root', alias]);
  assert.equal(result.error, undefined); assert.equal(result.status, 0, result.stderr);
  const inputs = JSON.parse(readFileSync(join(f.output, 'inputs.json'), 'utf8'));
  assert.equal(inputs.runRoot, realpathSync(inputs.runRoot), 'npm must see one physical root, not separate alias/real locations');
  assert.equal(dirname(inputs.runRoot), realpathSync(f.runParent), 'canonicalization must not relocate the requested runtime parent');
  assert.equal(inputs.pi.root, realpathSync(inputs.pi.root));
});

test('archive preparation reads real root manifests from LF and CRLF tar listings without accepting nested manifests', { skip: process.platform === 'win32' }, t => {
  const original = readInputs();
  for (const format of ['lf', 'crlf', 'nested-crlf']) {
    const f = preparationFixture(t), staging = join(f.root, 'staging');
    const member = format === 'nested-crlf' ? 'package/nested' : 'package';
    mkdirSync(join(staging, member), { recursive: true });
    const manifest = { name: 'tidy-archive-fixture', version: '1.0.0' };
    writeFileSync(join(staging, member, 'package.json'), JSON.stringify(manifest));
    const archive = join(f.root, 'fixture.tgz'), environment = childEnv(join(f.root, 'packing'), {}, original);
    execFileSync(original.tools.tar, ['-czf', archive, '-C', staging, 'package'], { env: environment });
    const bytes = readFileSync(archive), integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
    const resolved = 'https://registry.npmjs.org/tidy-archive-fixture/-/tidy-archive-fixture-1.0.0.tgz';
    writeFileSync(join(f.checkout, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/tidy-archive-fixture': { resolved, integrity } } }));
    const archiveDirectory = join(f.output, 'archives'); mkdirSync(archiveDirectory, { recursive: true });
    writeFileSync(join(archiveDirectory, createHash('sha256').update(resolved + '\0' + integrity).digest('hex') + '.tgz'), bytes);
    const tar = join(f.root, 'tar-wrapper'), script = tar + '.mjs';
    writeFileSync(script, `import {execFileSync} from 'node:child_process';\nconst args = process.argv.slice(2), bytes = execFileSync(${JSON.stringify(original.tools.tar)}, args);\nprocess.stdout.write(args[0] === '-tzf' && ${JSON.stringify(format)} !== 'lf' ? bytes.toString().replace(/\\r?\\n/g, '\\r\\n') : bytes);\n`);
    const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
    writeFileSync(tar, `#!/bin/sh\nexec ${quote(original.node.path)} ${quote(script)} "$@"\n`, { mode: 0o755 });
    const toolsPath = join(f.root, 'tools.json'), tools = JSON.parse(readFileSync(toolsPath));
    writeFileSync(toolsPath, JSON.stringify({ ...tools, tar }));
    const result = f.invoke(['--archives']);
    if (format === 'nested-crlf') {
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Prepared npm archive lacks a root package\.json/);
    } else {
      assert.equal(result.status, 0, format + '\n' + result.stderr);
      const registry = JSON.parse(readFileSync(join(f.output, 'registry.json')));
      assert.equal(registry.packages.length, 1);
      assert.deepEqual(registry.packages[0].manifest, manifest);
    }
  }
});

test('failed replacement preparation cannot hide a deleted source from the surviving runtime refresh',t=>{
  const f=preparationFixture(t);mkdirSync(join(f.checkout,'src'));writeFileSync(join(f.checkout,'src/removed.ts'),'export const removed = true;\n');
  const success=f.invoke();assert.equal(success.status,0,success.stderr);
  const path=join(f.output,'inputs.json'),before=JSON.parse(readFileSync(path,'utf8')),stale=join(before.pi.root,'src/removed.ts');
  assert.equal(existsSync(stale),true);rmSync(join(f.checkout,'src/removed.ts'));
  const failure=f.invoke(['--pi-version','1.2.0']);assert.notEqual(failure.status,0);assert.match(failure.stderr,/previously resolved/);
  assert.equal(existsSync(stale),true,'failed replacement leaves the previous successful runtime intact');
  const refreshed=refreshInputs(path);assert.equal(refreshed.pi.root,before.pi.root);
  assert.equal(existsSync(stale),false,'refresh must remove the deleted module rather than accept an unlisted stale import');
});

test('runner refuses an interrupted-refresh inventory before any child, then accepts successful recovery', async t => {
  const probe = 'import {test} from "node:test"; import {writeFileSync,readFileSync} from "node:fs"; import {join} from "node:path"; writeFileSync(join(JSON.parse(readFileSync(process.env.TIDY_TEST_INPUTS)).runRoot,"child-started"),"started"); test("recovered source",()=>{});';
  const f = admissionFixture(t, probe), tree = f.inputs.pi.root, hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
  f.inputs.install = { platform: process.platform, arch: process.arch, manifest: hash(join(f.checkout, 'package.json')), lock: hash(join(f.checkout, 'package-lock.json')), modules: dependencyIdentity(join(tree, 'node_modules')) };
  f.save(); writeFileSync(join(f.inputs.runRoot, 'source-files.json'), JSON.stringify(sourceIdentity(f.checkout, f.tools, f.env).files));
  mkdirSync(join(f.checkout, 'src')); const addition = join(f.checkout, 'src/card-extension-extra.ts'), last = join(f.checkout, 'z-added.ts');
  writeFileSync(addition, 'export const abandoned: string = 123;'); writeFileSync(last, 'last addition');
  const copy = fs.cpSync;
  fs.cpSync = (source, ...args) => { if (source === last) throw new Error('controlled final-copy interruption'); return copy(source, ...args); }; syncBuiltinESMExports();
  try { assert.throws(() => refreshInputs(f.path), /controlled final-copy interruption/); } finally { fs.cpSync = copy; syncBuiltinESMExports(); }
  rmSync(addition); rmSync(last);
  assert.equal(existsSync(join(tree, 'src/card-extension-extra.ts')), true);
  await assert.rejects(f.execute(), /Prepared source refresh is incomplete/);
  const rejected = JSON.parse(readFileSync(f.output, 'utf8')); assert.equal(rejected.status, 'setup-failed'); assert.equal(rejected.reason, 'source-snapshot');
  assert.equal(existsSync(join(f.inputs.runRoot, 'child-started')), false, 'stale additional source must never be launched');
  refreshInputs(f.path); assert.equal(existsSync(join(tree, 'src/card-extension-extra.ts')), false);
  const recovered = await f.execute(); assert.equal(recovered.status, 'passed'); assert.equal(recovered.counts.pass, 1);
  assert.equal(existsSync(join(f.inputs.runRoot, 'child-started')), true);
});

test('legacy unsealed descriptors keep byte-checked execution but cannot enter source refresh', async t => {
  const f = admissionFixture(t, 'import {test} from "node:test"; test("legacy descriptor",()=>{});');
  delete f.inputs.install; f.save(); rmSync(join(f.inputs.runRoot, 'source-files.json'));
  assert.throws(() => refreshInputs(f.path), /sealed owned host graph/);
  const report = await f.execute(); assert.equal(report.status, 'passed'); assert.equal(report.counts.pass, 1);
});

test('strict compiler old-space allowance reaches only the check child', { timeout: 20000 }, async t => {
  const startup = 'JSON.stringify({ execArgv: process.execArgv, nodeOptions: process.env.NODE_OPTIONS ?? null })';
  const cliFile = 'cli/lifecycle/smoke/launch-arguments.cli.test.mjs';
  const f = observerFixture(t, '', `
    import {test} from 'node:test'; import {writeFileSync} from 'node:fs';
    test('ordinary worker startup', () => writeFileSync('node-startup.json', ${startup}));
  `, { ['tests/' + cliFile]: `
    import {test} from 'node:test'; import assert from 'node:assert/strict';
    import {writeFileSync} from 'node:fs'; import {spawnSync} from 'node:child_process';
    import {readInputs} from '../../../../scripts/test/context.mjs';
    test('CLI worker and application startup', () => {
      writeFileSync('cli-worker-startup.json', ${startup});
      const inputs = readInputs();
      const result = spawnSync(inputs.node.path, [inputs.pi.cli], { env: process.env, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
    });
  ` });
  const compiler = join(f.inputs.pi.root, 'node_modules/typescript/bin/tsc');
  mkdirSync(dirname(compiler), { recursive: true });
  writeFileSync(compiler, `require('node:fs').writeFileSync('check-startup.json', ${startup});`);
  writeFileSync(f.inputs.pi.cli, readFileSync(f.inputs.pi.cli, 'utf8') + `import {writeFileSync} from 'node:fs'; writeFileSync('cli-startup.json', ${startup});`);
  const parentArguments = [...process.execArgv];
  const check = await f.execute({ suite: 'check', files: undefined });
  assert.equal(check.status, 'passed');
  const ordinary = await f.execute();
  assert.equal(ordinary.status, 'passed'); assert.equal(ordinary.counts.pass, 1);
  const cli = await f.execute({ suite: 'groups', files: cliFile, layer: 'cli' });
  assert.equal(cli.status, 'passed'); assert.equal(cli.counts.pass, 1);
  const observations = Object.fromEntries(['check', 'node', 'cli-worker', 'cli'].map(name =>
    [name, JSON.parse(readFileSync(join(f.inputs.pi.root, name + '-startup.json'), 'utf8'))]));
  for (const [name, value] of Object.entries(observations)) {
    assert.equal(value.nodeOptions, null, name + ' has no global Node startup options');
    const allowances = value.execArgv.filter(argument => argument.startsWith('--max-old-space-size'));
    if (name !== 'check') assert.deepEqual(allowances, [], name + ' retains its ordinary heap policy');
  }
  assert.deepEqual(process.execArgv, parentArguments, 'the runner caller retains its startup arguments');
  assert.deepEqual(observations.check.execArgv.filter(argument => argument.startsWith('--max-old-space-size')),
    ['--max-old-space-size=1024'], 'the actual TypeScript entry receives the fixed compiler-only allowance');
});


test('prepared hosts directly declare and execute the fixture transformer', async () => {
  const inputs = readInputs();
  const manifest = JSON.parse(readFileSync(join(inputs.preparation, 'dependencies/package.json'), 'utf8'));
  const declaration = manifest.devDependencies?.esbuild ?? manifest.dependencies?.esbuild;
  assert.equal(typeof declaration, 'string', 'esbuild must be an explicit fixture input, not an incidental Pi dependency');
  const transformer = await import('esbuild');
  try {
    const result = await transformer.transform('export const answer: number = 6 * 7;', { loader: 'ts', format: 'esm' });
    const compiled = await import(`data:text/javascript;base64,${Buffer.from(result.code).toString('base64')}`);
    assert.equal(compiled.answer, 42);
  } finally {
    transformer.stop();
  }
});
