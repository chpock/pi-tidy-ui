import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { childEnv, readInputs } from '../../../scripts/test/context.mjs';
import { snapshotIdentity, sourceIdentity, validateNeutralRunRoot } from '../../../scripts/test/prepare.mjs';
import { prepareNative, readNativeInputs } from '../../../scripts/test/native-build/prepare-native.mjs';
import { nativeFiles } from '../../../scripts/dev-occipital.mjs';
import { application, dumpPath, ignoredOutputs, recipePath } from '../native-harness/grammar-checkout.mjs';

const json = path => JSON.parse(fs.readFileSync(path, 'utf8'));
const save = (path, value) => fs.writeFileSync(path, JSON.stringify(value));
const suffix = process.platform === 'win32' ? '.exe' : '';

function fixture(t) {
  const parent = readInputs(), root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'native-preparation-')));
  const checkout = join(root, 'checkout'), output = join(root, 'prepared'), runParent = join(root, 'runs'), rust = join(root, 'rust');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const directory of [checkout, runParent, join(rust, 'bin')]) fs.mkdirSync(directory, { recursive: true });
  const files = {
    '.gitignore': 'node_modules/\n.test-artifacts/\n' + ignoredOutputs,
    'package.json': JSON.stringify({ type: 'module', engines: { node: '>=22.19.0' } }),
    ...application,
    'scripts/release/input.txt': 'unstamped source\n',
  };
  for (const [name, bytes] of Object.entries(files)) {
    fs.mkdirSync(dirname(join(checkout, name)), { recursive: true }); fs.writeFileSync(join(checkout, name), bytes);
  }
  const environment = childEnv(join(root, 'git-environment'), {}, parent);
  for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture']]) {
    childProcess.execFileSync(parent.tools.git, args, { cwd: checkout, env: environment });
  }
  const npmMarker = join(root, 'npm-invocations'), poisonNpm = join(root, 'poison-npm.mjs');
  fs.writeFileSync(poisonNpm, `import {appendFileSync} from 'node:fs'; appendFileSync(${JSON.stringify(npmMarker)}, 'install\\n'); process.exit(99);\n`);
  const toolsPath = join(root, 'tools.json');
  save(toolsPath, { git: parent.tools.git, tar: parent.tools.tar, npm: poisonNpm });
  const compilers = Object.fromEntries(['cargo', 'rustc'].map(name => [name, join(rust, 'bin', name + suffix)]));
  // These inert files are only unit-test identities. The observer below answers
  // --version; none of these cases claims an actual Rust build/toolchain check.
  for (const path of Object.values(compilers)) fs.writeFileSync(path, 'inert unit-only compiler', { mode: 0o755 });
  fs.mkdirSync(join(checkout, 'node_modules'), { recursive: true });
  fs.writeFileSync(join(checkout, 'node_modules/ambient-pi'), 'must never be copied');
  const options = { root: checkout, output, node: process.execPath, tools: toolsPath, 'rust-root': rust, 'run-root': runParent };
  return { root, checkout, output, runParent, rust, compilers, options, environment, tools: parent.tools, npmMarker, toolsPath };
}

function observe(t, f, { versions = {}, copy, version } = {}) {
  const execute = childProcess.execFileSync, copyFile = fs.cpSync, calls = [], copies = [];
  childProcess.execFileSync = (path, args, options) => {
    const name = Object.keys(f.compilers).find(name => f.compilers[name] === path);
    if (name) {
      calls.push({ name, args, options });
      assert.deepEqual(args, ['--version'], 'preparation must not fetch/build/stamp with Cargo');
      version?.(name, options);
      return `${name} ${versions[name] ?? '1.99.0'} (unit-only)\n`;
    }
    return execute(path, args, options);
  };
  fs.cpSync = (source, destination, options) => {
    copies.push({ source, destination });
    copy?.(source, destination);
    return copyFile(source, destination, options);
  };
  syncBuiltinESMExports();
  t.after(() => { childProcess.execFileSync = execute; fs.cpSync = copyFile; syncBuiltinESMExports(); });
  return { calls, copies };
}

function noDescriptor(f) {
  assert.equal(fs.existsSync(join(f.output, 'inputs.json')), false);
  assert.deepEqual(fs.readdirSync(f.runParent), []);
  assert.equal(fs.existsSync(f.npmMarker), false);
}

const rustSource = f => sourceIdentity(f.checkout, f.tools, f.environment, { rust: true });

for (const name of [dumpPath, recipePath]) {
  for (const kind of ['missing', 'nonregular', 'linked', 'redirected']) {
    // File symlinks can require elevated privileges on Windows. Directory
    // redirection still exercises the real Windows junction case there.
    const skip = kind === 'linked' && process.platform === 'win32';
    test(`native preparation rejects a ${kind} ${name} before copying sources`, { skip }, t => {
      const f = fixture(t), { copies } = observe(t, f);
      const file = join(f.checkout, name), external = join(f.root, 'outside');
      if (kind === 'redirected') {
        fs.renameSync(dirname(file), external);
        fs.symlinkSync(external, dirname(file), process.platform === 'win32' ? 'junction' : 'dir');
      } else {
        fs.renameSync(file, external);
        if (kind === 'nonregular') fs.mkdirSync(file);
        if (kind === 'linked') fs.symlinkSync(external, file, 'file');
      }
      const reason = kind === 'redirected' ? /link|regular|redirect/i : name === dumpPath ? /grammars\.dump/ : /recipe\.json/;
      assert.throws(() => prepareNative(f.options), reason);
      assert.equal(copies.some(({ source }) => source.startsWith(f.checkout)), false);
      noDescriptor(f);
      assert.throws(() => nativeFiles(f.checkout), reason, 'Git-free materialization must not follow the invalid input either');
    });
  }
}

test('native preparation materializes verified real Git source with zero npm installations or dependency/cache copies', t => {
  const f = fixture(t), { calls, copies } = observe(t, f);
  const cache = join(f.root, 'ambient-cargo'); fs.mkdirSync(join(cache, 'registry'), { recursive: true });
  fs.writeFileSync(join(cache, 'registry/poison'), 'not an input');
  const previous = process.env.CARGO_HOME; process.env.CARGO_HOME = cache;
  t.after(() => { if (previous === undefined) delete process.env.CARGO_HOME; else process.env.CARGO_HOME = previous; });
  const before = rustSource(f), inputs = prepareNative(f.options);
  assert.equal(inputs.schema, 1); assert.equal(inputs.kind, 'native-build');
  assert.deepEqual(Object.keys(inputs).sort(), ['kind', 'node', 'preparation', 'project', 'runRoot', 'rust', 'schema', 'source', 'tools', ...(process.platform === 'win32' ? ['systemRoot'] : [])].sort());
  assert.deepEqual(inputs.source, Object.fromEntries(Object.entries(before).filter(([key]) => key !== 'files')));
  assert.equal(inputs.project, join(inputs.runRoot, 'project'));
  assert.match(inputs.runRoot.slice(f.runParent.length + 1), /^tt-/);
  validateNeutralRunRoot(inputs.runRoot);
  assert.deepEqual(snapshotIdentity(inputs.project, before.files), { tree: before.tree, nativeTree: before.nativeTree });
  assert.deepEqual(json(join(inputs.runRoot, 'source-files.json')), before.files);
  assert.deepEqual(fs.readFileSync(join(inputs.project, dumpPath)), application[dumpPath]);
  assert.equal(fs.readFileSync(join(inputs.project, recipePath), 'utf8'), application[recipePath]);
  assert.deepEqual(readNativeInputs(join(f.output, 'inputs.json')), inputs);
  assert.equal(inputs.node.version, process.version);
  assert.deepEqual(inputs.rust, { root: fs.realpathSync(f.rust), ...f.compilers, home: join(f.output, 'cargo-home'), target: join(f.output, 'cargo-target'), environment: {} });
  assert.deepEqual(calls.map(call => call.name), ['cargo', 'rustc']);
  for (const { options } of calls) {
    assert.equal(options.env.RUSTUP_AUTO_INSTALL, '0');
    assert.equal(options.env.CARGO_HOME, inputs.rust.home);
    assert.equal(options.env.CARGO_TARGET_DIR, inputs.rust.target);
    assert.equal(options.env.RUSTC, inputs.rust.rustc);
    assert.notEqual(options.env.HOME, process.env.HOME);
    assert.equal(options.cwd, f.runParent);
  }
  assert.equal(fs.existsSync(f.npmMarker), false, 'poison npm must observe zero invocations');
  assert.equal(fs.existsSync(join(inputs.project, 'node_modules')), false);
  assert.equal(fs.existsSync(join(inputs.rust.home, 'registry')), false);
  assert.equal(fs.existsSync(join(f.output, 'dependencies')), false);
  assert.equal(copies.some(({ source }) => source.includes('node_modules') || source.startsWith(cache)), false);
  assert.deepEqual(rustSource(f), before, 'original checkout remains unstamped and unchanged');
});

test('native preparation accepts modified and untracked sources only with their exact current identities', t => {
  const f = fixture(t); observe(t, f);
  const before = rustSource(f);
  fs.writeFileSync(join(f.checkout, 'crates/occipital/src/lib.rs'), 'pub fn modified() {}\n');
  fs.writeFileSync(join(f.checkout, 'crates/occipital/build.rs'), 'fn main() {}\n');
  fs.rmSync(join(f.checkout, 'scripts/release/input.txt'));
  const expected = rustSource(f), inputs = prepareNative(f.options);
  assert.equal(inputs.source.commit, before.commit);
  assert.notEqual(inputs.source.tree, before.tree); assert.notEqual(inputs.source.nativeTree, before.nativeTree);
  assert.equal(inputs.source.tree, expected.tree); assert.equal(inputs.source.nativeTree, expected.nativeTree);
  assert.equal(fs.readFileSync(join(inputs.project, 'crates/occipital/src/lib.rs'), 'utf8'), 'pub fn modified() {}\n');
  assert.equal(fs.readFileSync(join(inputs.project, 'crates/occipital/build.rs'), 'utf8'), 'fn main() {}\n');
  assert.equal(fs.existsSync(join(inputs.project, 'scripts/release/input.txt')), false);
});

for (const marker of ['.git', '.cargo/config', '.cargo/config.toml']) {
  test(`native preparation rejects runtime ancestor ${marker} before accepting source`, t => {
    const f = fixture(t); observe(t, f);
    const poison = join(f.root, 'poison'), parent = join(poison, 'nested');
    fs.mkdirSync(parent, { recursive: true }); fs.mkdirSync(dirname(join(poison, marker)), { recursive: true });
    fs.writeFileSync(join(poison, marker), 'poison ancestor');
    assert.throws(() => prepareNative({ ...f.options, 'run-root': parent }), /neutral ancestry/);
    assert.deepEqual(fs.readdirSync(parent), []); noDescriptor(f);
  });
}

for (const name of ['cargo', 'rustc']) {
  test(`native preparation rejects mismatched ${name} without publishing source`, t => {
    const f = fixture(t); observe(t, f, { versions: { [name]: '1.98.0' } });
    assert.throws(() => prepareNative(f.options), /Rust toolchain version mismatch/);
    noDescriptor(f);
  });
}

test('native preparation rejects unsupported options, invalid tools and non-pinned Rust before accepting source', t => {
  const f = fixture(t); observe(t, f);
  for (const values of [{ 'pi-version': '1.0.0' }, { 'cargo-cache': f.root }, { 'build-native': 'true' }, { 'rust-root': 'relative' }, { node: 'relative' }]) {
    assert.throws(() => prepareNative({ ...f.options, ...values }), /options|absolute/); noDescriptor(f);
  }
  save(f.toolsPath, { '../escape': f.tools.git });
  assert.throws(() => prepareNative(f.options), /declared native tools/); noDescriptor(f);
  save(f.toolsPath, { git: 'relative' });
  assert.throws(() => prepareNative(f.options), /absolute/); noDescriptor(f);
  save(f.toolsPath, { git: f.tools.git, tar: f.tools.tar, npm: join(f.root, 'poison-npm.mjs') });
  fs.writeFileSync(join(f.checkout, 'rust-toolchain.toml'), '[toolchain]\nchannel = "stable"\n');
  assert.throws(() => prepareNative(f.options), /exact repository Rust pin/); noDescriptor(f);
});

test('native preparation rejects Node below the repository minimum before copying sources', t => {
  const f = fixture(t), { copies } = observe(t, f);
  fs.writeFileSync(join(f.checkout, 'package.json'), JSON.stringify({ engines: { node: '>=999.0.0' } }));
  assert.throws(() => prepareNative(f.options), /Node runtime.*minimum/);
  assert.equal(copies.some(({ source }) => source.startsWith(f.checkout)), false); noDescriptor(f);
});

test('native preparation never copies a node_modules directory admitted by Git', t => {
  const f = fixture(t); observe(t, f);
  fs.writeFileSync(join(f.checkout, '.gitignore'), '.test-artifacts/\n' + ignoredOutputs);
  assert.throws(() => prepareNative(f.options), /must not contain node_modules/); noDescriptor(f);
});

test('native preparation removes only the newly allocated runtime after source-copy failure', t => {
  const f = fixture(t), prior = join(f.runParent, 'tt-prior'); fs.mkdirSync(prior);
  fs.writeFileSync(join(prior, 'keep'), 'earlier success');
  observe(t, f, { copy(source) { if (source.startsWith(f.checkout)) throw new Error('unit copy failure'); } });
  assert.throws(() => prepareNative(f.options), /unit copy failure/);
  assert.deepEqual(fs.readdirSync(f.runParent), ['tt-prior']);
  assert.equal(fs.readFileSync(join(prior, 'keep'), 'utf8'), 'earlier success');
  assert.equal(fs.existsSync(join(f.output, 'inputs.json')), false);
});

test('native preparation rejects a copy that differs from original source and cleans its runtime', t => {
  const f = fixture(t); let changed = false;
  observe(t, f, { copy(source) {
    if (!changed && source.startsWith(f.checkout)) { changed = true; fs.appendFileSync(source, '\nmodified during copy\n'); }
  } });
  assert.throws(() => prepareNative(f.options), /snapshot differs/); noDescriptor(f);
});

test('native and generic test descriptors cannot be substituted; admission preserves original identity after stamping', t => {
  const f = fixture(t); observe(t, f);
  const inputs = prepareNative(f.options), path = join(f.output, 'inputs.json');
  assert.throws(() => readInputs(path), /Invalid prepared test inputs/);
  const generic = join(f.root, 'generic.json'); save(generic, readInputs());
  assert.throws(() => readNativeInputs(generic), /Invalid prepared native-build inputs/);
  fs.appendFileSync(join(inputs.project, 'crates/occipital/Cargo.toml'), '\n# deliberately stamped later\n');
  assert.equal(readNativeInputs(path).source.nativeTree, inputs.source.nativeTree, 'reader does not relabel original source after stamping');
  save(path, { ...inputs, project: f.checkout });
  assert.throws(() => readNativeInputs(path), /owned neutral paths/);
  save(path, { ...inputs, pi: readInputs().pi });
  assert.throws(() => readNativeInputs(path), /Invalid prepared native-build inputs/);
  save(path, inputs);
  fs.mkdirSync(join(f.runParent, '.cargo')); fs.writeFileSync(join(f.runParent, '.cargo/config.toml'), 'new ancestor poison');
  assert.throws(() => readNativeInputs(path), /neutral ancestry/);
});

test('native preparation accepts only the explicit Windows build environment allowlist', t => {
  const f = fixture(t); observe(t, f);
  const path = join(f.root, 'build-environment.json'), options = { ...f.options, 'rust-environment': path };
  for (const value of [null, [], { HOME: 'poison' }, { PATH: 42 }, { LIB: 'nul\0poison' }]) {
    save(path, value); assert.throws(() => prepareNative(options), /Only explicit Windows/); noDescriptor(f);
  }
  save(path, { PATH: 'declared-msvc-path', INCLUDE: 'declared-include', LIB: 'declared-lib', LIBPATH: 'declared-libpath' });
  if (process.platform === 'win32') assert.deepEqual(prepareNative(options).rust.environment, json(path));
  else { assert.throws(() => prepareNative(options), /Only explicit Windows/); noDescriptor(f); }
});

test('native preparation CLI rejects Pi/install flags without invoking npm or accepting a source snapshot', t => {
  const f = fixture(t), script = fileURLToPath(new URL('../../../scripts/test/native-build/prepare-native.mjs', import.meta.url));
  const result = childProcess.spawnSync(process.execPath, [script, '--root', f.checkout, '--output', f.output,
    '--node', process.execPath, '--tools', f.toolsPath, '--rust-root', f.rust, '--run-root', f.runParent, '--pi-version', '1.0.0'],
  { env: childEnv(join(f.root, 'cli-environment'), {}, readInputs()), encoding: 'utf8' });
  assert.equal(result.status, 1); assert.match(result.stderr, /Unknown option '--pi-version'/); noDescriptor(f);
});

test('native preparation CLI writes a native-only descriptor using explicit source/tool/runtime arguments', t => {
  const f = fixture(t), script = fileURLToPath(new URL('../../../scripts/test/native-build/prepare-native.mjs', import.meta.url));
  const observer = join(f.root, 'unit-compiler-observer.mjs');
  fs.writeFileSync(observer, `
    import cp from 'node:child_process'; import {syncBuiltinESMExports} from 'node:module';
    const original = cp.execFileSync, compilers = ${JSON.stringify(f.compilers)};
    cp.execFileSync = (path, args, options) => {
      const name = Object.keys(compilers).find(name => compilers[name] === path);
      if (!name) return original(path, args, options);
      if (JSON.stringify(args) !== '["--version"]') throw new Error('unit observer prohibits compiler work');
      return name + ' 1.99.0 (unit-only)\\n';
    };
    syncBuiltinESMExports();
  `);
  const result = childProcess.spawnSync(process.execPath, ['--import', pathToFileURL(observer).href, script,
    ...Object.entries(f.options).flatMap(([name, value]) => ['--' + name, value])],
  { env: childEnv(join(f.root, 'cli-environment'), {}, readInputs()), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), join(f.output, 'inputs.json'));
  assert.equal(readNativeInputs(result.stdout.trim()).kind, 'native-build');
  assert.equal(fs.existsSync(f.npmMarker), false);
});

const rustTarget = 'x86_64-apple-darwin';
const scopes = [rustTarget, 'host'];
const profiles = ['debug', 'release'];
const cleanupSummary = /Native dependency cache summary:/;

function cacheCleanup(t) {
  const f = fixture(t); observe(t, f);
  const inputs = prepareNative(f.options), repo = join(import.meta.dirname, '../../..');
  const workflow = fs.readFileSync(join(repo, '.github/workflows/occipital.yml'), 'utf8');
  const smoke = workflow.indexOf('      - name: Version smoke, pinned-source notices');
  const start = workflow.indexOf('      - name: Keep reusable macOS dependencies');
  const end = workflow.indexOf('      - name: Verify original source identity');
  assert.ok(smoke >= 0 && start > smoke && end > start);
  const cleanup = workflow.slice(start, end);
  assert.match(cleanup, /runner\.os == 'macOS' && !inputs\.clean-build && steps\.native-cache\.outputs\.cache-hit != 'true'/);
  assert.match(workflow, /runner\.os == 'macOS' && 'v3-dependencies' \|\| 'v2'/);
  const scripts = [...cleanup.matchAll(/node --input-type=module <<'JS'\r?\n([\s\S]*?)\r?\n\s+JS/g)];
  assert.equal(scripts.length, 1);
  const home = join(f.root, 'hosted-cargo'), target = join(f.root, 'target'), log = join(f.root, 'clean.jsonl');
  fs.mkdirSync(join(f.root, 'native-build-inputs'));
  save(join(f.root, 'native-build-inputs/inputs.json'), inputs);
  const imports = scripts[0][1].replace(/^          /gm, '').replace(/from '(\.\/scripts\/test\/[^']+)'/g,
    (_all, name) => `from ${JSON.stringify(pathToFileURL(join(repo, name)).href)}`);
  // Cargo removes reported outputs, not host build-script incremental state.
  // Only remove fixture paths, never paths supplied by the workflow under test.
  const source = imports.replace("import {spawnSync} from 'node:child_process';", `import * as stub from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
// Inject a filesystem error only at the owned residue, independently of the Cargo stub.
if (process.env.FAIL_RESIDUE) {
  const remove = stub.rmSync;
  stub.default.rmSync = (path, options) => {
    if (path === process.env.FAIL_RESIDUE) throw new Error('fixture refused residue removal');
    return remove(path, options);
  };
  syncBuiltinESMExports();
}
let ordinal = 0;
const spawnSync = (command, args, { cwd, env }) => {
  const log = ${JSON.stringify(log)};
  stub.appendFileSync(log, JSON.stringify({ command, args, cwd, home: env.CARGO_HOME, target: env.CARGO_TARGET_DIR,
    toolchain: env.RUSTUP_TOOLCHAIN, offline: env.CARGO_NET_OFFLINE, ambient: env.AMBIENT_POISON }) + '\\n');
  if (Number(process.env.FAIL_CLEAN) === ++ordinal) return { status: 71 };
  const profile = args.includes('--release') ? 'release' : 'debug';
  const scope = args.includes('--target') ? ${JSON.stringify(rustTarget)} + '/' : '';
  if (cwd === ${JSON.stringify(join(inputs.project, 'crates/occipital'))} && args.includes('--workspace')) {
    stub.rmSync(${JSON.stringify(target)} + '/' + scope + profile + '/occipital', { force: true });
  }
  return { status: 0 };
};`);
  assert.notEqual(source, imports, 'Execute the workflow body through the subprocess seam');
  const env = childEnv(join(f.root, 'workflow-environment'), { RUNNER_TEMP: f.root, NATIVE_SOURCE: inputs.project,
    CARGO_HOME: home, CARGO_TARGET_DIR: target, RUST_TARGET: rustTarget, AMBIENT_POISON: 'must-not-reach-clean' }, readInputs());
  function run(failAt = 0, failResidue = '') {
    fs.writeFileSync(log, '');
    const result = childProcess.spawnSync(process.execPath, ['--input-type=module', '-e', source], {
      cwd: repo, env: { ...env, FAIL_CLEAN: String(failAt), FAIL_RESIDUE: failResidue }, encoding: 'utf8',
    });
    assert.ifError(result.error);
    const calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
    return { ...result, calls };
  }
  function seed(path, bytes) {
    fs.mkdirSync(dirname(path), { recursive: true });
    fs.writeFileSync(path, bytes);
  }
  return { root: f.root, inputs, home, target, run, seed };
}

test('macOS dependency cache cleans only the application in both scopes and profiles after staging', t => {
  const { inputs, home, target, run, seed } = cacheCleanup(t);
  const outputs = [], retained = [], expected = [];
  for (const scope of scopes) for (const profile of profiles) {
    const directory = join(target, scope === 'host' ? '' : scope, profile);
    const output = join(directory, 'occipital'), dependency = join(directory, 'deps/libdependency.rlib');
    seed(output, 'application'); seed(dependency, 'preserve');
    outputs.push(output); retained.push(dependency);
    const selection = scope === 'host' ? [] : ['--target', scope];
    expected.push(['clean', '--offline', '--workspace', ...selection, ...(profile === 'release' ? ['--release'] : [])]);
  }
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  for (const call of result.calls) {
    assert.equal(call.command, inputs.rust.cargo);
    assert.equal(call.cwd, join(inputs.project, 'crates/occipital'));
    assert.equal(call.toolchain, inputs.rust.root);
    assert.equal(call.offline, 'true');
    assert.equal(call.ambient, undefined);
    assert.equal(call.home, home);
    assert.equal(call.target, target);
  }
  assert.deepEqual(result.calls.map(call => call.args).sort(), expected.sort());
  for (const path of outputs) assert.equal(fs.existsSync(path), false, path);
  for (const path of retained) assert.equal(fs.readFileSync(path, 'utf8'), 'preserve');
  assert.match(result.stdout, cleanupSummary);
});

for (const position of [1, 2, 3, 4]) {
  test(`macOS dependency cache stops at failed clean ${position} without a success summary`, t => {
    const { target, run } = cacheCleanup(t);
    fs.mkdirSync(target);
    const control = run();
    assert.equal(control.status, 0, control.stderr);
    const failed = run(position);
    assert.equal(failed.status, 71, failed.stderr);
    assert.equal(failed.calls.length, position);
    assert.deepEqual(failed.calls, control.calls.slice(0, position));
    assert.doesNotMatch(failed.stdout, cleanupSummary);
  });
}

for (const residues of [true, false]) {
  test(`macOS dependency cache preserves dependencies and staging with ${residues ? 'current and stale' : 'no'} host build-script residues`, t => {
    const { root, target, home, seed, run } = cacheCleanup(t);
    const incremental = join(target, 'debug/incremental');
    const keep = [join(home, 'registry/input'), join(root, 'occipital-native-artifact/occipital'), join(root, 'outside/sentinel'),
      join(target, 'debug/deps/dependency.rlib'), join(target, rustTarget, 'release/deps/dependency.rlib'),
      join(target, rustTarget, 'debug/incremental/build_script_build-target/state'),
      join(target, 'release/incremental/build_script_build-release/state'), join(incremental, 'dependency-123/state'),
      join(incremental, 'other_build_script_build-stale/state'), join(incremental, 'build_script_build'),
      join(incremental, 'build_script_build-not-a-directory')];
    for (const path of keep) seed(path, path);
    const leftovers = ['build_script_build-current', 'build_script_build-stale'].map(name => join(incremental, name));
    if (residues) {
      for (const path of leftovers) seed(join(path, 'session/work-products.bin'), 'private build state');
      fs.symlinkSync(join(root, 'outside'), join(leftovers[0], 'external'), process.platform === 'win32' ? 'junction' : 'dir');
    }
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, cleanupSummary);
    for (const path of keep) assert.equal(fs.readFileSync(path, 'utf8'), path);
    assert.deepEqual(leftovers.filter(path => fs.existsSync(path)), []);
  });
}

test('macOS dependency cache fails without a summary when residual removal fails', t => {
  const { target, run, seed } = cacheCleanup(t);
  const residue = join(target, 'debug/incremental/build_script_build-stale');
  seed(join(residue, 'private'), 'residual state');
  const result = run(0, residue);
  assert.notEqual(result.status, null, result.stderr);
  assert.notEqual(result.status, 0, 'failed removal must prevent a successful save');
  assert.match(result.stderr, /fixture refused residue removal/);
  assert.doesNotMatch(result.stdout, cleanupSummary);
});

for (const ancestor of [
  'target', 'target/debug', 'target/debug/incremental', 'target/release',
  `target/${rustTarget}`, `target/${rustTarget}/debug`, `target/${rustTarget}/release`,
  'target/release/deps', 'target/debug/build', `target/${rustTarget}/release/.fingerprint`,
  `target/${rustTarget}/debug/examples`, `target/${rustTarget}/release/incremental`,
]) {
  test(`macOS dependency cache refuses redirected ${ancestor} before invoking Cargo`, t => {
    const { root, target, run, seed } = cacheCleanup(t);
    const link = join(root, ancestor), outside = join(root, 'outside');
    fs.mkdirSync(dirname(link), { recursive: true });
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    const sentinel = join(target, 'debug/incremental/build_script_build-stale/private');
    seed(sentinel, 'outside cache');
    seed(join(outside, 'sentinel'), 'outside link');
    // Even the first clean could follow this link. Never let the stub delete through it.
    const result = run(1);
    assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
    assert.equal(fs.readFileSync(sentinel, 'utf8'), 'outside cache');
    assert.equal(fs.readFileSync(join(outside, 'sentinel'), 'utf8'), 'outside link');
    assert.equal(result.calls.length, 0, 'reject before any Cargo clean');
    assert.notEqual(result.status, null, result.stderr);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stdout, cleanupSummary);
  });
}

test('native source identity binds shared protocol bytes even when Rust source is unchanged', t => {
  const f = fixture(t); observe(t, f);
  const relative = 'protocol/syntax-v4/vectors.json', path = join(f.checkout, relative);
  const before = rustSource(f), first = prepareNative(f.options);
  assert.equal(fs.readFileSync(join(first.project, relative), 'utf8'), '{"revision":1}\n');
  fs.writeFileSync(path, '{"revision":2}\n');
  const after = rustSource(f), second = prepareNative(f.options);
  assert.equal(after.commit, before.commit);
  assert.notEqual(after.nativeTree, before.nativeTree, 'a changed shared Rust test input invalidates native provenance');
  assert.equal(second.source.nativeTree, after.nativeTree);
  assert.equal(fs.readFileSync(join(second.project, relative), 'utf8'), '{"revision":2}\n');
  fs.rmSync(first.runRoot, { recursive: true, force: true }); fs.rmSync(second.runRoot, { recursive: true, force: true });
});
