import "../../fixtures/test-guard.mjs";
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, open, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { childEnv, readInputs, toolPath } from "../../../scripts/test/context.mjs";

const inputs = readInputs(), repo = resolve(import.meta.dirname, "../../..");
const skip = process.platform === 'win32';
const make = skip ? '' : toolPath('make', inputs), bash = skip ? '' : toolPath('bash', inputs);
if (!skip) assert.match(spawnSync(make, ['--version'], { env: childEnv(join(process.env.TIDY_TEST_ROOT!, 'make-prerequisite')), encoding: 'utf8' }).stdout, /GNU Make/);

async function fixture(t: test.TestContext) {
  const root = await mkdtemp(join(process.env.TIDY_TEST_ROOT!, 'tidy-make space-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const file of ['Makefile', 'rust-toolchain.toml', 'scripts', 'crates/occipital/grammars/sources.mjs', 'src/occipital/version.ts']) {
    await mkdir(resolve(root, file, '..'), { recursive: true });
    await cp(join(repo, file), join(root, file), { recursive: true });
  }
  const bin = join(root, 'bin'), log = join(root, 'commands.jsonl'), control = join(root, 'control.json');
  // The parent-owned API prints its safe projection; the wrapper must never copy reports.
  await writeFile(join(root, 'scripts/test/consumer-diagnostics.mjs'), `
import {appendFileSync} from 'node:fs';
export function printConsumerDiagnostics(preparation) {
  appendFileSync(${JSON.stringify(log)}, JSON.stringify({tool:'consumer-diagnostics',preparation})+'\\n');
  console.log(JSON.stringify({phaseDurationsMs:{lock:17},archiveRecords:2}));
}
`);
  await mkdir(bin); await mkdir(join(root, 'cargo-home')); await writeFile(join(root, 'inputs.json'), '{}');
  await writeFile(control, '{}');
  await mkdir(join(root, '.cargo')); await writeFile(join(root, '.cargo/config.toml'), '[build]\nincremental = false\n');
  // Real Make/Bash execute the recipes. Inert tools observe order and fail-closed routing.
  const stub = `#!${process.execPath}
import {appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {basename, join} from 'node:path';
import {spawnSync} from 'node:child_process';
const root=${JSON.stringify(root)}, tool=basename(process.argv[1]), args=process.argv.slice(2), control=JSON.parse(readFileSync(${JSON.stringify(control)}));
if(tool==='node' && args[0]==='-e') {
 if(!control.realNodeProbe) process.exit(0);
 const result=spawnSync(${JSON.stringify(inputs.node.path)},args,{env:process.env,stdio:'inherit'});
 if(result.error) console.error(result.error.message);
 process.exit(result.status??72);
}
if(tool==='uname') {console.log(control.arch ?? 'x86_64');process.exit(0);}
if(tool==='getconf') {console.log('glibc '+(control.baseline ?? '2.28'));process.exit(0);}
if(tool==='node' && (args.includes('--input-type=module') || args[0]==='scripts/dev-occipital.mjs')) {
 const r=spawnSync(${JSON.stringify(process.execPath)},args,{env:process.env,stdio:'inherit'});process.exit(r.status??1);
}
// Resolve live directories before Make's finally block removes the snapshot.
const paths = control.observeRoots && tool === 'cargo' && args[0] !== '--version' ?
  [process.env.HOME, process.env.TIDY_TEST_ROOT, process.env.TMPDIR, process.env.TMP, process.env.TEMP].map(path => realpathSync(path)) : undefined;
appendFileSync(${JSON.stringify(log)},JSON.stringify({tool,args,paths,offline:process.env.CARGO_NET_OFFLINE,home:process.env.CARGO_HOME,testRoot:process.env.TIDY_TEST_ROOT,autoInstall:process.env.RUSTUP_AUTO_INSTALL,toolchain:process.env.RUSTUP_TOOLCHAIN,ambient:process.env.AMBIENT_POISON,cwd:process.cwd(),repoConfig:tool==='cargo' && args[0]!=='--version' ? readFileSync(join(process.cwd(),'.cargo/config.toml'),'utf8'):undefined,sharedProtocol:tool==='cargo' && args[0]!=='--version' && control.requireProtocol ? readFileSync(join(process.cwd(),'protocol/syntax-v4/vectors.json'),'utf8'):undefined})+'\\n');
if(args[0]==='--version') {
 if(control.missing) {console.error('pinned toolchain is not installed');process.exit(69);}
 console.log(tool+' '+(control.rust??'1.99.0')+' (fixture)');process.exit(0);
}
if((args[0]===control.fail || args.includes(control.fail)) && (!control.phase || control.phase===args[0])) process.exit(71);
if(tool==='docker') {
 if(args[0]!=='run') process.exit(0);
 const env={PATH:${JSON.stringify(bin)}+':/usr/bin:/bin'};
 for(let i=0;i<args.length;i++) if(args[i]==='--env') {const pair=args[++i], n=pair.indexOf('=');if(n>=0)env[pair.slice(0,n)]=pair.slice(n+1);}
 env.HOME=join(root,'docker-home');
 const result=spawnSync(${JSON.stringify(bash)},args.slice(args.indexOf('bash')+1),{env,stdio:'inherit'});process.exit(result.status??1);
}
if(tool==='readelf') {console.log('  0x0010:   Name: GLIBC_'+(control.glibc??'2.28')+'  Flags: none  Version: 2');process.exit(0);}
if(tool==='cargo' && args[0]==='build') {
  const i=args.indexOf('--target'), target=control.alternateTarget ?? (i<0?'':args[i+1]), path=join(process.env.CARGO_TARGET_DIR,target,'release');mkdirSync(path,{recursive:true});
  if(control.editDuringBuild) writeFileSync(join(root,'.cargo/config.toml'),'[build]\\nincremental = true\\n');
  writeFileSync(join(path,'occipital'),'#!/bin/sh\\n[ "$1" = --version ] || exit 1\\nprintf "%s\\\\n" "occipital '+(control.version ?? '0.0.0')+'"\\n# '+(control.marker ?? 'inert executable')+'\\n',{mode:0o700});
}
`;
  for (const name of ['node', 'npm', 'cargo', 'rustc', 'readelf', 'docker', 'uname', 'getconf']) {
    await writeFile(join(bin, name), stub); await chmod(join(bin, name), 0o700);
  }
  const env = childEnv(join(root, 'environment'), { PATH: bin + ':' + inputs.tools.bin,
    NODE: join(bin, 'node'), NPM: join(bin, 'npm'), RUST_ROOT: root, CARGO_HOME: join(root, 'cargo-home'), CARGO_TARGET_DIR: join(root, 'custom target'), INPUTS: join(root, 'inputs.json'), EXPECTED_NODE: '22.19.0', RUSTUP_TOOLCHAIN: 'ambient-toolchain-must-not-win', AMBIENT_POISON: 'must-not-reach-rust' });
  const run = (args: string[], extra: NodeJS.ProcessEnv = {}) => spawnSync(make, ['--no-print-directory', ...args], { cwd: root, encoding: 'utf8', env: { ...env, ...extra } });
  const entries = async () => { try { return (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line)); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; } };
  const set = (value: object) => writeFile(control, JSON.stringify(value));
  const gnu = (target: string) => spawnSync(bash, ['scripts/release/linux-gnu.sh', target], { cwd: root, env, encoding: 'utf8' });
  const installed = (suite: string, ref = '', target = 'x86_64-unknown-linux-gnu') => spawnSync(bash, ['scripts/release/installed-linux-gnu.sh', target, suite, root, join(root, 'artifact'), ref], { cwd: root, env, encoding: 'utf8' });
  return { root, env, run, entries, set, gnu, installed };
}

test('Makefile defaults to help without executing preparation, build or tests', { skip }, async t => {
  const f = await fixture(t), result = f.run([]);
  assert.equal(result.status, 0, result.stderr);
  for (const name of ['build', 'dev-check', 'check', 'test', 'test-gc', 'test-focus', 'test-native', 'test-syntax', 'test-terminal', 'test-release', 'test-installed']) assert.match(result.stdout, new RegExp('\\b'+name+'\\b'));
  assert.deepEqual(await f.entries(), []);
});

test('Makefile selected suites require explicit prepared inputs, never a colocated helper', { skip }, async t => {
  const f = await fixture(t);
  await writeFile(join(f.root, 'occipital'), 'stale same-version helper', { mode: 0o700 });
  for (const target of ['check', 'test', 'test-gc', 'test-native', 'test-syntax', 'test-terminal', 'test-release', 'test-installed', 'native-smoke', 'test-rust', 'test-rust-harness', 'check-native']) {
    const result = f.run([target, 'INPUTS=']); assert.notEqual(result.status, 0); assert.match(result.stderr, /INPUTS/);
  }
  assert.deepEqual(await f.entries(), []);
  const result = f.run(['check', 'test', 'test-gc', 'test-native', 'test-syntax', 'test-terminal', 'test-release', 'test-installed', 'test-rust', 'test-rust-harness', 'check-native']);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual((await f.entries()).map(e => e.args), ['check', 'unit', 'unit', 'native', 'syntax-terminal', 'terminal', 'native-release', 'consumer', 'rust', 'rust-harness', 'rust-check'].map(suite => suite === 'rust-harness'
    ? ['scripts/test/native-build/native-harness.mjs', '--inputs', f.env.INPUTS]
    : ['scripts/test/run.mjs', '--inputs', f.env.INPUTS, '--suite', suite]));
});

test('Makefile focused routing preserves exact filenames/pattern and runner failures', { skip }, async t => {
  const f = await fixture(t); assert.notEqual(f.run(['test-focus']).status, 0); assert.deepEqual(await f.entries(), []);
  const pattern = "^bash 'quoted'|color \\\"cell\\\"$";
  const result = f.run(['test-focus', 'TEST_FILES=one.test.ts,two.test.ts', `TEST_PATTERN=${pattern}`]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual((await f.entries())[0].args, ['scripts/test/run.mjs', '--inputs', f.env.INPUTS, '--suite', 'unit', '--files', 'one.test.ts,two.test.ts', '--pattern', pattern]);
  await f.set({ fail: 'scripts/test/run.mjs' }); assert.notEqual(f.run(['test-native']).status, 0);
});

test('Makefile offline build requires explicit owned stores and pinned compiler without auto-install', { skip }, async t => {
  const f = await fixture(t);
  assert.notEqual(f.run(['build', 'RUST_ROOT=']).status, 0);
  await f.set({ rust: '1.98.0' }); assert.notEqual(f.run(['build']).status, 0);
  await f.set({ missing: true }); assert.notEqual(f.run(['build'], { RUSTUP_AUTO_INSTALL: '1' }).status, 0);
  await f.set({});
  const result = f.run(['build', 'RUST_TARGET=x86_64-unknown-linux-gnu']); assert.equal(result.status, 0, result.stderr);
  const build = (await f.entries()).find(e => e.args[0] === 'build');
  assert.deepEqual(build.args, ['build', '--release', '--locked', '--offline', '-p', 'occipital', '--target', 'x86_64-unknown-linux-gnu']);
  assert.equal(build.cwd.startsWith(f.root), false, 'Cargo cannot discover checkout ancestor config');
  assert.equal(build.repoConfig, await readFile(join(f.root,'.cargo/config.toml'),'utf8'), 'owned repo Cargo config survives snapshot materialization');
  await assert.rejects(readFile(join(build.cwd, '.cargo/config.toml')), {code:'ENOENT'}, 'temporary native working tree is cleaned after build');
  assert.equal(build.offline, 'true'); assert.equal(build.autoInstall, '0'); assert.equal(build.toolchain, f.root); assert.equal(build.ambient, undefined); assert.ok(build.testRoot);
  assert.match(await readFile(join(f.root, 'occipital'), 'utf8'), /inert executable/);
  await writeFile(join(f.env.CARGO_HOME!, 'config.toml'), '[net]\noffline=false\n');
  assert.notEqual(f.run(['build']).status, 0, 'user Cargo configuration is not admitted');
});

test('development check distinguishes missing, unrecorded, modified and stale installs without running Cargo or the helper', { skip }, async t => {
  const f = await fixture(t), helper = join(f.root, 'occipital');
  const check = (error?: RegExp) => {
    const result = f.run(['dev-check', 'RUST_ROOT=', 'CARGO_HOME=']);
    if (error) { assert.notEqual(result.status, 0); assert.match(result.stderr, error); }
    else assert.equal(result.status, 0, result.stderr);
  };
  check(/missing.*occipital/i);
  await writeFile(helper, 'not a build', { mode: 0o700 });
  check(/no installation record/i);
  assert.deepEqual(await f.entries(), []);
  const built = f.run(['build']); assert.equal(built.status, 0, built.stderr);
  const bytes = await readFile(helper), calls = await f.entries();
  check();
  const record = join(f.root, '.occipital-build.json'), validRecord = await readFile(record);
  await writeFile(record, '{}');
  check(/invalid installation record/i);
  await writeFile(record, validRecord);
  await writeFile(join(f.root, 'src/occipital/version.ts'), '// TypeScript-only edit\n');
  check();
  const config = join(f.root, '.cargo/config.toml'), original = await readFile(config);
  await writeFile(config, '[build]\nincremental = true\n');
  check(/native sources changed/i);
  await writeFile(config, original);
  check();
  await writeFile(helper, '#!/bin/sh\ntouch ran-during-dev-check\nexit 0\n');
  check(/binary differs/i);
  await assert.rejects(readFile(join(f.root, 'ran-during-dev-check')), { code: 'ENOENT' });
  await writeFile(helper, bytes);
  check();
  assert.deepEqual(await f.entries(), calls);
});

test('only a validated development build replaces the executable, without rewriting the previous inode', { skip }, async t => {
  const f = await fixture(t), helper = join(f.root, 'occipital');
  const built = f.run(['build']); assert.equal(built.status, 0, built.stderr);
  const old = await readFile(helper, 'utf8'), fd = await open(helper);
  t.after(() => fd.close());
  for (const [target, settings, error] of [
    ['native-build', { marker: 'compile only' }, undefined],
    ['build', { alternateTarget: 'alternate' }, /Cargo did not produce the expected executable/],
    ['build', { fail: 'build' }, /Error 71/],
    ['build', { version: '0.4.0' }, /expected occipital 0\.0\.0/i],
    ['build', { editDuringBuild: true }, /native sources changed/i],
  ] as const) {
    await f.set(settings);
    const result = f.run([target]);
    if (error) { assert.notEqual(result.status, 0); assert.match(result.stderr, error); }
    else assert.equal(result.status, 0, result.stderr);
    assert.equal(await readFile(helper, 'utf8'), old);
    if ('editDuringBuild' in settings) await writeFile(join(f.root, '.cargo/config.toml'), '[build]\nincremental = false\n');
    assert.equal(f.run(['dev-check']).status, 0);
  }
  await f.set({ marker: 'new build' });
  const replaced = f.run(['build']); assert.equal(replaced.status, 0, replaced.stderr);
  assert.match(await readFile(helper, 'utf8'), /new build/);
  assert.equal(await fd.readFile('utf8'), old);
  assert.equal(f.run(['dev-check']).status, 0);
});

test('failed installation-record publication cannot certify the replaced executable', { skip }, async t => {
  const f = await fixture(t), record = join(f.root, '.occipital-build.json');
  const built = f.run(['build']); assert.equal(built.status, 0, built.stderr);
  const originalRecord = await readFile(record);
  await rm(record);
  await mkdir(record);
  await f.set({ marker: 'replacement before record failure' });
  const failed = f.run(['build']);
  assert.notEqual(failed.status, 0);
  assert.match(await readFile(join(f.root, 'occipital'), 'utf8'), /replacement before record failure/);
  const blocked = f.run(['dev-check']);
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /invalid installation record/i);
  await rm(record, { recursive: true });
  await writeFile(record, originalRecord);
  const stale = f.run(['dev-check']);
  assert.notEqual(stale.status, 0);
  assert.match(stale.stderr, /binary differs/i);
  const retried = f.run(['build']); assert.equal(retried.status, 0, retried.stderr);
  assert.equal(f.run(['dev-check']).status, 0);
});

test('GNU native gate orders offline fmt/tests/allocator/lint/build/ABI and stops before later phases on failure', { skip }, async t => {
  const f = await fixture(t), result = f.run(['-j4', '_gnu-native', 'RUST_TARGET=x86_64-unknown-linux-gnu']);
  assert.equal(result.status, 0, result.stderr);
  const entries = (await f.entries()).filter(e => e.args[0] !== '--version');
  assert.deepEqual(entries.map(e => e.tool === 'cargo' ? e.args[0] : 'abi'), ['fmt', 'test', 'test', 'test', 'clippy', 'clippy', 'build', 'abi']);
  for (const e of entries.filter(e => e.tool === 'cargo')) { assert.equal(e.offline, 'true'); assert.equal(e.autoInstall, '0'); assert.equal(e.toolchain, f.root); assert.equal(e.ambient, undefined); if(e.args[0] !== 'fmt') { assert.ok(e.args.includes('--offline')); assert.ok(e.args.includes('--locked')); assert.ok(e.args.includes('x86_64-unknown-linux-gnu')); } }
  const target = ['--target', 'x86_64-unknown-linux-gnu'];
  const compiler = ['-p', 'occipital-grammars', '--features', 'compiler'];
  assert.deepEqual(entries.slice(0, -1).map(e => e.args), [
    ['fmt', '--all', '--check'],
    ['test', '--workspace', '--locked', '--offline', ...target],
    ['test', ...compiler, '--locked', '--offline', ...target],
    ['test', '--locked', '--offline', '-p', 'occipital', '--example', 'engine_probe', ...target, 'allocator_diagnostic_tracks_the_actual_glibc_api'],
    ['clippy', '--workspace', '--all-targets', '--locked', '--offline', ...target, '--', '-D', 'warnings'],
    ['clippy', ...compiler, '--all-targets', '--locked', '--offline', ...target, '--', '-D', 'warnings'],
    ['build', '--release', '--locked', '--offline', '-p', 'occipital', ...target],
  ]);
  await rm(join(f.root, 'commands.jsonl')); await f.set({ fail: 'clippy' });
  assert.notEqual(f.run(['-j4', '_gnu-native', 'RUST_TARGET=x86_64-unknown-linux-gnu']).status, 0);
  assert.equal((await f.entries()).some(e => e.args[0] === 'build' || e.tool === 'readelf'), false);
});

for (const phase of ['test', 'clippy']) {
  test(`GNU native gate stops on compiler ${phase} and cleans its snapshot`, { skip }, async t => {
    const f = await fixture(t);
    await f.set({ fail: 'compiler', phase, observeRoots: true });
    const result = f.run(['-j4', '_gnu-native', 'RUST_TARGET=x86_64-unknown-linux-gnu']);
    const calls = (await f.entries()).filter(e => e.args[0] !== '--version');
    assert.ok(calls.some(e => e.tool === 'cargo' && e.args[0] === phase && e.args.includes('compiler')),
      `missing compiler ${phase}; observed ${JSON.stringify(calls.map(e => e.args))}`);
    assert.notEqual(result.status, 0, `compiler ${phase} failure must stop the gate`);
    assert.equal(calls.at(-1).args[0], phase);
    assert.ok(calls.at(-1).args.includes('compiler'));
    assert.equal(calls.some(e => e.args[0] === 'build' || e.tool === 'readelf'), false);
    await assert.rejects(stat(dirname(calls[0].cwd)), { code: 'ENOENT' });
  });
}

for (const [target, fail] of [['native-build', ''], ['_native-lint', 'clippy'], ['_gnu-native', '']] as const) {
  test(`neutral Make ${target} keeps temporary output outside its source and cleans up on ${fail ? 'failure' : 'success'}`, { skip }, async t => {
    const f = await fixture(t), config = join(f.root, '.cargo/config.toml');
    const original = await readFile(config, 'utf8');
    await f.set({ fail, observeRoots: true });
    const result = f.run([target, 'RUST_TARGET=x86_64-unknown-linux-gnu']);
    if (fail) assert.notEqual(result.status, 0);
    else assert.equal(result.status, 0, result.stderr);
    const calls = (await f.entries()).filter(e => e.tool === 'cargo' && e.args[0] !== '--version');
    assert.ok(calls.length > 0);
    if (fail) assert.equal(calls.at(-1).args[0], fail);
    const { cwd, paths } = calls[0], [home, temp, ...aliases] = paths;
    assert.equal(cwd.startsWith(f.root), false);
    assert.equal(new Set([cwd, home, temp]).size, 3);
    assert.deepEqual(aliases, [temp, temp, temp]);
    assert.equal(dirname(temp), dirname(cwd), `grammar maintenance rejects output inside the input tree: ${temp} vs ${cwd}`);
    assert.equal(dirname(home), dirname(cwd));
    for (const call of calls) {
      assert.equal(call.cwd, cwd);
      assert.equal(call.repoConfig, original);
      assert.deepEqual(call.paths, paths);
    }
    await assert.rejects(stat(dirname(cwd)), { code: 'ENOENT' });
    assert.equal(await readFile(config, 'utf8'), original);
  });
}

test('neutral Make lint checks the compiler separately without changing the ordinary build', { skip }, async t => {
  const f = await fixture(t);
  for (const target of ['native-build', '_native-lint']) {
    const before = (await f.entries()).length, result = f.run([target]);
    assert.equal(result.status, 0, result.stderr);
    const calls = (await f.entries()).slice(before).filter(e => e.tool === 'cargo' && e.args[0] !== '--version');
    assert.deepEqual(calls.map(e => e.args), target === 'native-build' ? [['build', '--release', '--locked', '--offline', '-p', 'occipital']] : [
      ['clippy', '--workspace', '--all-targets', '--locked', '--offline', '--', '-D', 'warnings'],
      ['clippy', '-p', 'occipital-grammars', '--features', 'compiler', '--all-targets', '--locked', '--offline', '--', '-D', 'warnings'],
    ]);
  }
});

test('all neutral Make native gates preserve shared protocol inputs and their current bytes', { skip }, async t => {
  const f = await fixture(t), directory = join(f.root, 'protocol/syntax-v4');
  await mkdir(directory, { recursive: true }); await f.set({ requireProtocol: true });
  for (const [index, target] of ['build', '_native-lint', '_gnu-native'].entries()) {
    const bytes = JSON.stringify({ vector: index }) + '\n';
    await writeFile(join(directory, 'vectors.json'), bytes);
    const before = (await f.entries()).length;
    const result = f.run([target, 'RUST_TARGET=x86_64-unknown-linux-gnu']);
    assert.equal(result.status, 0, result.stderr);
    const calls = (await f.entries()).slice(before).filter(e => e.tool === 'cargo' && e.args[0] !== '--version');
    assert.ok(calls.length > 0);
    for (const call of calls) {
      assert.equal(call.sharedProtocol, bytes, 'Cargo reads the latest shared vectors from its neutral snapshot');
      assert.equal(call.cwd.startsWith(f.root), false);
      await assert.rejects(readFile(join(call.cwd, 'protocol/syntax-v4/vectors.json')), { code: 'ENOENT' });
    }
  }
});

test('GNU wrapper executes native architecture/glibc2.28 offline checks with explicit SDK mounts', { skip }, async t => {
  for (const [target, arch] of [['x86_64-unknown-linux-gnu', 'x86_64'], ['aarch64-unknown-linux-gnu', 'aarch64']]) {
    const f = await fixture(t); await f.set({ arch }); const result = f.gnu(target);
    assert.equal(result.status, 0, result.stderr);
    const entries = await f.entries(), docker = entries.filter(e => e.tool === 'docker');
    assert.equal(docker.length, 3); assert.ok(docker[1].args.includes('--cache-from')); assert.ok(docker[2].args.includes('--network=none'));
    assert.ok(docker[2].args.includes(`${f.root}:${f.root}:ro`));
    assert.ok(docker[2].args.includes(`RUSTUP_TOOLCHAIN=${f.root}`), 'container selects the declared mounted Rust root before Make sanitizes again');
    for (const e of entries.filter(e => e.tool === 'cargo')) assert.equal(e.toolchain, f.root);
    assert.deepEqual(entries.filter(e => e.tool === 'cargo' && e.args[0] !== '--version').map(e => e.args[0]), ['fmt', 'test', 'test', 'test', 'clippy', 'clippy', 'build']);
    assert.equal(entries.filter(e => e.tool === 'readelf').length, 1);
  }
});

test('GNU wrapper rejects invalid architecture/userspace and ABI failure cannot pass', { skip }, async t => {
  for (const [target, control] of [['invalid', {}], ['aarch64-unknown-linux-gnu', { arch: 'x86_64' }], ['x86_64-unknown-linux-gnu', { baseline: '2.34' }]] as [string, object][]) {
    const f = await fixture(t); await f.set(control); assert.notEqual(f.gnu(target).status, 0);
    assert.equal((await f.entries()).some(e => e.tool === 'cargo'), false);
  }
  const f = await fixture(t); await f.set({ glibc: '2.34' });
  const result = f.run(['_gnu-native', 'RUST_TARGET=x86_64-unknown-linux-gnu']);
  assert.notEqual(result.status, 0); assert.match(result.stderr, /exceeds glibc 2\.28/);
});

test('GNU native smoke and consumer use offline container-local preparation, not public fallback', { skip }, async t => {
  for (const suite of ['native', 'consumer']) {
    const f = await fixture(t), result = f.installed(suite); assert.equal(result.status, 0, result.stderr);
    const entries = await f.entries(), container = entries.find(e => e.tool === 'docker' && e.args[0] === 'run');
    assert.ok(container.args.includes('--network=none'));
    const calls = entries.filter(e => e.tool === 'node'); assert.equal(calls.length, 2);
    assert.ok(calls[0].args.includes('--offline')); assert.ok(calls[0].args.includes('--archives')); assert.ok(calls[0].args.includes('--native-artifact')); assert.ok(calls[0].args.includes('--npm-cache'));
    assert.equal(calls[0].args[calls[0].args.indexOf('--registry-inputs')+1], join(f.root,'inputs.json'), 'frozen registry metadata/locks, not cache alone, must survive offline replay');
    assert.deepEqual(calls[1].args.slice(0, 5), ['scripts/test/run.mjs', '--inputs', join(f.root, 'gnu/inputs.json'), '--suite', suite]);
    await rm(join(f.root, 'commands.jsonl')); await f.set({ fail: 'scripts/test/prepare.mjs' });
    assert.notEqual(f.installed(suite).status, 0); assert.equal((await f.entries()).some(e => e.tool === 'node' && e.args[0] === 'scripts/test/run.mjs'), false);
  }
});

test('GNU native-consumer routes both architectures offline and checks version mismatch on Node 22.19.0 and 26.7.0', { skip }, async t => {
  const version = process.versions.node;
  const other = version === '22.19.0' ? '26.7.0' : version === '26.7.0' ? '22.19.0' : undefined;
  // Other harness runtimes still check routing without claiming GNU Node admission.
  const realNodeProbe = other !== undefined;
  if (other !== undefined) {
    const f = await fixture(t); f.env.EXPECTED_NODE = other; await f.set({ realNodeProbe });
    const result = f.installed('native-consumer');
    assert.equal(result.error?.message, undefined);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /^Error: GNU gate requires the expected supported official Node distribution$/m);
    assert.deepEqual(await f.entries(), []);
  }
  const preparations = new Set<string>();
  for (const [target, arch, platform] of [['x86_64-unknown-linux-gnu', 'x86_64', 'linux/amd64'], ['aarch64-unknown-linux-gnu', 'aarch64', 'linux/arm64']]) {
    const f = await fixture(t);
    if (realNodeProbe) f.env.EXPECTED_NODE = version;
    await f.set({ arch, realNodeProbe });
    const result = f.installed('native-consumer', '', target); assert.equal(result.status, 0, result.stderr);
    const entries = await f.entries(), containers = entries.filter(e => e.tool === 'docker' && e.args[0] === 'run');
    assert.equal(containers.length, 1);
    const container = containers[0]; assert.ok(container.args.includes('--network=none'));
    assert.equal(container.args[container.args.indexOf('--platform')+1], platform);
    for (const mount of [`${f.root}:${f.root}`, `${f.root}:${f.root}:ro`, `${join(f.root,'artifact')}:${join(f.root,'artifact')}:ro`]) assert.ok(container.args.includes(mount));
    const preparation = join(f.root, 'gnu'), calls = entries.filter(e => e.tool === 'node');
    assert.equal(preparations.has(preparation), false, 'architecture lanes must not reuse prepared state'); preparations.add(preparation);
    assert.deepEqual(calls.map(e => e.args), [
      ['scripts/test/prepare.mjs', '--pi-version', '1.0.1', '--offline', '--archives',
        '--registry-inputs', join(f.root,'inputs.json'), '--npm-cache', join(f.root,'environment/cache/npm'),
        '--native-artifact', join(f.root,'artifact'), '--output', preparation],
      ['scripts/test/run.mjs', '--inputs', join(preparation,'inputs.json'), '--suite', 'native', '--files', 'occipital-native.test.ts',
        '--pattern', '^actual owned helper preserves compact UTF8 highlighting and incremental work counters$'],
      ['scripts/test/run.mjs', '--inputs', join(preparation,'inputs.json'), '--suite', 'consumer'],
    ]);
    assert.deepEqual(entries.at(-1), { tool: 'consumer-diagnostics', preparation });
  }
});

test('GNU native-consumer stops at failed preparation or native runner before consumer execution', { skip }, async t => {
  for (const [fail, suites] of [['scripts/test/prepare.mjs', []], ['native', ['native']], ['consumer', ['native', 'consumer']]] as [string, string[]][]) {
    const f = await fixture(t); await f.set({ fail }); const result = f.installed('native-consumer');
    assert.equal(result.status, 71, result.stderr);
    const entries = await f.entries(), calls = entries.filter(e => e.tool === 'node');
    assert.equal(calls.filter(e => e.args[0] === 'scripts/test/prepare.mjs').length, 1);
    assert.deepEqual(calls.filter(e => e.args[0] === 'scripts/test/run.mjs').map(e => e.args[e.args.indexOf('--suite')+1]), suites);
    assert.deepEqual(entries.at(-1), { tool: 'consumer-diagnostics', preparation: join(f.root,'gnu') });
  }
});

test('GNU native-consumer rejects unsupported suite, nonnative architecture and wrong userspace', { skip }, async t => {
  for (const [suite, control] of [['native,consumer', {}], ['native-consumer', {arch:'aarch64'}], ['native-consumer', {baseline:'2.34'}]] as [string, object][]) {
    const f = await fixture(t); await f.set(control); assert.notEqual(f.installed(suite).status, 0);
    assert.equal((await f.entries()).some(e => e.tool === 'node'), false);
  }
});

test('GNU published consumer is an explicit extension-release-only networked runner', { skip }, async t => {
  const f = await fixture(t);
  for (const ref of ['', 'refs/heads/main', 'refs/pull/1/merge', 'refs/tags/occipital-v0.1.5']) assert.notEqual(f.installed('published-consumer', ref).status, 0);
  assert.deepEqual(await f.entries(), []);
  const ref = 'refs/tags/pi-tidy-ui-v0.2.0', result = f.installed('published-consumer', ref); assert.equal(result.status, 0, result.stderr);
  const entries = await f.entries(); assert.equal(entries.find(e => e.tool === 'docker' && e.args[0] === 'run').args.includes('--network=none'), false);
  const calls = entries.filter(e => e.tool === 'node'); assert.equal(calls.length, 2); assert.equal(calls[0].args[0], 'scripts/test/prepare.mjs'); assert.equal(calls[0].args.includes('--native-artifact'), false);
  assert.deepEqual(calls[1].args, ['scripts/test/run.mjs', '--inputs', join(f.root,'gnu/inputs.json'), '--suite', 'published-consumer', '--release-ref', ref]);
});

test('GNU wrapper prints the safe diagnostics API on success and error without copying artifacts', { skip }, async t => {
  for (const fail of [undefined, 'scripts/test/prepare.mjs', 'native', 'consumer']) {
    const f = await fixture(t), source = join(f.root,'neutral-source'), reports = join(source,'.test-artifacts/installed-preparation-safe');
    await mkdir(reports,{recursive:true}); await mkdir(join(f.root,'gnu'));
    if (fail !== 'scripts/test/prepare.mjs') await writeFile(join(f.root,'gnu/inputs.json'),JSON.stringify({pi:{root:join(f.root,'sdk')},source:{root:source}}));
    const unsafe = 'opaque-secret https://private.invalid/package HOME=/operator/home';
    for (const file of ['fixture.json','npm.json','raw-debug-0.log','inputs.json']) await writeFile(join(reports,file),JSON.stringify({error:unsafe}));
    await f.set({ fail }); const result = f.installed('native-consumer');
    assert.equal(result.status, fail ? 71 : 0, result.stderr);
    assert.match(result.stdout, /\{"phaseDurationsMs":\{"lock":17\},"archiveRecords":2\}/);
    assert.equal((result.stdout + result.stderr).includes(unsafe), false);
    assert.deepEqual((await f.entries()).at(-1), { tool: 'consumer-diagnostics', preparation: join(f.root,'gnu') });
    assert.deepEqual(await readdir(join(f.root,'gnu')), fail === 'scripts/test/prepare.mjs' ? [] : ['inputs.json'], 'no diagnostic artifact is retained');
    assert.deepEqual((await readdir(reports)).sort(), ['fixture.json','inputs.json','npm.json','raw-debug-0.log']);
  }
});

test('GNU consumer retains linked-worktree source metadata through an explicit read-only mount', { skip }, async t => {
  const f = await fixture(t), common = await mkdtemp(join(process.env.TIDY_TEST_ROOT!, 'external git '));
  t.after(() => rm(common, { recursive: true, force: true }));
  const gitDir = join(common, 'worktrees', 'fixture'); await mkdir(gitDir, { recursive: true });
  await writeFile(join(f.root, '.git'), `gitdir: ${gitDir}\n`);
  await writeFile(join(gitDir, 'commondir'), '../..\n');
  f.env.GIT_DIR = '/ambient-must-not-select-source-metadata';
  const canonical = await realpath(common);
  for (const suite of ['consumer', 'native-consumer']) {
    const result = f.installed(suite); assert.equal(result.status, 0, result.stderr);
    const docker = (await f.entries()).find(entry => entry.tool === 'docker' && entry.args[0] === 'run');
    assert.ok(docker);
    assert.equal(docker.args.includes(`${canonical}:${canonical}:ro`), true);
    assert.equal(docker.args.includes('--network=none'), true);
    assert.equal(await readFile(join(f.root, '.git'), 'utf8'), `gitdir: ${gitDir}\n`);
    await rm(join(f.root, 'commands.jsonl'));
  }
});

test('Make forwards one ordinary file bound and rejects JOBS for fixed entries before execution', { skip }, async t => {
  const f = await fixture(t);
  for (const target of ['test', 'test-gc', 'test-focus', 'test-feature', 'test-product', 'test-native', 'test-syntax', 'test-terminal', 'test-release', 'native-smoke']) {
    const before = (await f.entries()).length;
    const result = f.run([target, 'JOBS=3', 'FEATURES=footer', 'TEST_FILES=one.test.ts']);
    assert.equal(result.status, 0, result.stderr);
    const calls = (await f.entries()).slice(before);
    assert.equal(calls.length, 1, 'Make must not allocate a second per-feature pool');
    const index = calls[0].args.indexOf('--jobs');
    assert.ok(index >= 0);
    assert.equal(calls[0].args[index + 1], '3');
  }
  for (const target of ['check', 'check-native', 'test-rust', 'test-rust-harness', 'test-installed', 'test-published']) {
    const before = (await f.entries()).length;
    const result = f.run([target, 'JOBS=3']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /JOBS controls ordinary test files/);
    assert.equal((await f.entries()).length, before, 'unsupported jobs fail before any fixed executor');
  }
});
