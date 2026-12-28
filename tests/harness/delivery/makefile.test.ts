import "../../fixtures/test-guard.mjs";
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, open, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { digest } from '../../../scripts/test/context.mjs';
import { dump, fixture, nativeFixture, recipe, skip } from './make-fixture.ts';

test('Makefile defaults to help without executing preparation, build or tests', { skip }, async t => {
  const f = await fixture(t), result = f.run([]);
  assert.equal(result.status, 0, result.stderr);
  for (const name of ['build', 'dev-check', 'check', 'test', 'test-gc', 'test-focus', 'test-native', 'test-syntax', 'test-shared', 'test-terminal', 'test-release', 'test-installed']) assert.match(result.stdout, new RegExp('\\b'+name+'\\b'));
  assert.deepEqual(await f.entries(), []);
});

test('Makefile selected suites require explicit prepared inputs, never a colocated helper', { skip }, async t => {
  const f = await fixture(t);
  await writeFile(join(f.root, 'occipital'), 'stale same-version helper', { mode: 0o700 });
  for (const target of ['check', 'test', 'test-gc', 'test-native', 'test-syntax', 'test-shared', 'test-terminal', 'test-release', 'test-installed', 'native-smoke', 'test-rust', 'test-rust-harness', 'check-native']) {
    const result = f.run([target, 'INPUTS=']); assert.notEqual(result.status, 0); assert.match(result.stderr, /INPUTS/);
  }
  assert.deepEqual(await f.entries(), []);
  const result = f.run(['check', 'test', 'test-gc', 'test-native', 'test-syntax', 'test-shared', 'test-terminal', 'test-release', 'test-installed', 'test-rust', 'test-rust-harness', 'check-native']);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual((await f.entries()).map(e => e.args), ['check', 'unit', 'unit', 'native', 'syntax-terminal', 'shared', 'terminal', 'native-release', 'consumer', 'rust', 'rust-harness', 'rust-check'].map(suite => suite === 'rust-harness'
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

for (const target of ['grammars', 'test-grammars']) {
  test(`Make ${target} uses only the isolated grammar project`, { skip }, async t => {
    const f = await nativeFixture(t, 'cold'), { caller, compiler, edit } = f;
    const run = async (fail?: 'run' | 'notice') => {
      await f.set({ rejectRustNode: true, fail });
      const before = (await f.entries()).length;
      const result = f.run([target, 'INPUTS='], fail ? { NODE: process.execPath } : f.viaPath);
      const phases: string[] = [];
      for (const call of (await f.entries()).slice(before)) {
        assert.notEqual(call.tool, 'node', 'grammar driver resolved node again on the Rust PATH');
        if (call.tool === 'notice') phases.push('notice');
        if (call.tool !== 'cargo' || call.args[0] === '--version') continue;
        phases.push(call.args[0]);
        assert.equal(call.lock, '# grammar lock\n');
        assert.equal(call.application, false, 'Occipital must not enter the compiler snapshot');
        assert.equal(call.offline, 'true');
        assert.equal(call.path.split(':').includes(caller), false, 'Cargo must not inherit the caller PATH');
        assert.equal(call.project.startsWith(f.root), false);
        assert.equal(call.cwd.startsWith(f.root), false, 'Cargo must not discover checkout configuration');
        await assert.rejects(stat(dirname(call.tree)), { code: 'ENOENT' });
      }
      if (fail) assert.ok(phases.includes(fail), result.stderr);
      assert.equal(result.status, fail ? 2 : 0, result.stderr);
      return phases;
    };
    if (target === 'test-grammars') {
      assert.deepEqual(await run(), ['fmt', 'test', 'clippy']);
      const calls = (await f.entries()).filter(e => e.tool === 'cargo' && e.args[0] !== '--version');
      assert.deepEqual(calls.map(e => e.args), [
        ['fmt', '--all', '--check'],
        ['test', '--locked', '--offline'],
        ['clippy', '--all-targets', '--locked', '--offline', '--', '-D', 'warnings'],
      ]);
      return;
    }
    const output = join(f.root, 'build/grammars');
    const rebuild = async () => {
      const phases = await run();
      assert.ok(phases.includes('metadata'));
      assert.deepEqual(phases.filter(p => p === 'run' || p === 'notice').sort(), ['notice', 'run']);
      assert.deepEqual(await readFile(join(output, 'grammars.dump')), dump);
      assert.equal(await readFile(join(output, 'NOTICE'), 'utf8'), 'fixture attribution\n' + await readFile(compiler, 'utf8'));
    };
    await rebuild();
    assert.deepEqual((await run()).filter(phase => phase === 'run' || phase === 'notice'), []);
    await edit('B');
    await rebuild();
    for (const file of ['grammars.dump', 'NOTICE']) {
      await rm(join(output, file));
      await rebuild();
    }
    await edit('C');
    await run('run');
    await run('notice');
    await rebuild();
  });
}

test('Make grammars rejects a corrupt same-size dump instead of reusing or rebuilding it', { skip }, async t => {
  const f = await nativeFixture(t, 'local'), path = join(f.output, 'grammars.dump');
  const damaged = await readFile(path);
  assert.deepEqual(damaged, dump);
  damaged[0] ^= 1;
  await writeFile(path, damaged);

  const result = f.run(['grammars']);
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.match(result.stderr, /Grammar dump differs from .*recipe\.json/);
  assert.deepEqual(await readFile(path), damaged);
  assert.deepEqual((await f.entries()).filter(e => e.tool === 'notice' || (e.tool === 'cargo' && e.args[0] === 'run')), []);
});

function checkApplication(call: Record<string, unknown>) {
  assert.ok(typeof call.tree === 'string');
  assert.equal(call.project, join(call.tree, 'crates/occipital'), 'Cargo must select the application manifest');
  assert.equal(call.manifest, '[package]\nname = "occipital"\nversion = "0.0.0"\n');
  assert.equal(call.lock, '# application lock\n');
  assert.equal(call.main, 'fn main() {}\n');
  assert.equal(call.vocabulary, '// shared traversal\n');
  assert.equal(call.recipe, recipe);
  assert.equal(call.dump, dump.toString('hex'));
  assert.deepEqual(call.producer, [], 'neither producer sources nor packaging outputs enter the application snapshot');
}

for (const target of ['native-build', 'build']) {
  test(`Make ${target} generates the pair before a cold application build`, { skip }, async t => {
    const f = await nativeFixture(t, 'cold'), result = f.run([target]);
    const steps = (await f.entries()).filter(e => e.tool === 'notice' || (e.tool === 'cargo' && e.args[0] !== '--version'));
    assert.deepEqual(steps.map(e => e.tool === 'notice' ? 'notice' : e.args[0]), ['run', 'metadata', 'notice', 'build'], result.stderr);
    assert.equal(result.status, 0, result.stderr);
    checkApplication(steps.at(-1));
    assert.equal(await readFile(join(f.output, 'NOTICE'), 'utf8'), 'fixture attribution\n// A\n');
    if (target === 'build') assert.equal(f.run(['dev-check']).status, 0);
    else for (const file of [f.helper, f.record]) await assert.rejects(stat(file), { code: 'ENOENT' });
  });

  test(`Make ${target} stops before application Cargo when grammar generation fails`, { skip }, async t => {
    const f = await nativeFixture(t, 'local');
    const fail = target === 'build' ? 'notice' : 'run';
    await f.edit('B');
    await f.set({ fail });
    const result = f.run([target]);
    const steps = (await f.entries()).filter(e => e.tool === 'notice' || (e.tool === 'cargo' && e.args[0] !== '--version'));
    assert.deepEqual(steps.map(e => e.tool === 'notice' ? 'notice' : e.args[0]), fail === 'notice' ? ['run', 'metadata', 'notice'] : ['run']);
    assert.notEqual(result.status, 0);
    for (const file of [f.helper, f.record]) await assert.rejects(stat(file), { code: 'ENOENT' });
  });
}

for (const target of ['native-build', '_gnu-native']) {
  test(`Make ${target} selects Node before sanitizing the Cargo PATH`, { skip }, async t => {
    const f = await nativeFixture(t, target === 'native-build' ? 'local' : 'ready');
    await f.set({ rejectRustNode: true });
    for (const env of [{ NODE: process.execPath }, f.viaPath]) {
      const before = (await f.entries()).length;
      const result = f.run([target, 'RUST_TARGET=x86_64-unknown-linux-gnu'], env);
      assert.equal(result.status, 0, result.stderr);
      const cargo = (await f.entries()).slice(before).filter(e => e.tool === 'cargo');
      assert.ok(cargo.some(e => e.args[0] === 'build'));
      for (const call of cargo) {
        assert.equal(call.path.split(':').includes(f.caller), false);
        assert.equal(call.ambient, undefined);
      }
    }
  });
}

test('Makefile offline build requires explicit owned stores and pinned compiler without auto-install', { skip }, async t => {
  const f = await nativeFixture(t, 'local');
  assert.notEqual(f.run(['build', 'RUST_ROOT=']).status, 0);
  await f.set({ rust: '1.98.0' }); assert.notEqual(f.run(['build']).status, 0);
  await f.set({ missing: true }); assert.notEqual(f.run(['build'], { RUSTUP_AUTO_INSTALL: '1' }).status, 0);
  await f.set({});
  const result = f.run(['build', 'RUST_TARGET=x86_64-unknown-linux-gnu']); assert.equal(result.status, 0, result.stderr);
  const build = (await f.entries()).find(e => e.tool === 'cargo' && e.args[0] === 'build');
  assert.deepEqual(build.args, ['build', '--release', '--locked', '--offline', '-p', 'occipital', '--target', 'x86_64-unknown-linux-gnu']);
  assert.equal(build.cwd.startsWith(f.root), false, 'Cargo cannot discover checkout ancestor config');
  assert.equal(build.repoConfig, await readFile(join(f.root,'.cargo/config.toml'),'utf8'), 'owned repo Cargo config survives snapshot materialization');
  await assert.rejects(stat(dirname(build.tree)), {code:'ENOENT'}, 'temporary native working tree is cleaned after build');
  assert.equal(build.offline, 'true'); assert.equal(build.autoInstall, '0'); assert.equal(build.toolchain, f.root); assert.equal(build.ambient, undefined); assert.ok(build.testRoot);
  assert.match(await readFile(join(f.root, 'occipital'), 'utf8'), /inert executable/);
  await writeFile(join(f.env.CARGO_HOME!, 'config.toml'), '[net]\noffline=false\n');
  assert.notEqual(f.run(['build']).status, 0, 'user Cargo configuration is not admitted');
  checkApplication(build);
});

test('development check distinguishes missing, unrecorded, modified and stale installs without running Cargo or the helper', { skip }, async t => {
  const f = await nativeFixture(t, 'local'), { helper } = f;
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

async function installedFixture(t: test.TestContext) {
  const f = await nativeFixture(t, 'local');
  const built = f.run(['build']);
  assert.equal(built.status, 0, built.stderr);
  assert.equal(f.run(['dev-check']).status, 0);
  const installed = () => Promise.all([readFile(f.helper), readFile(f.record)]);
  const original = await installed();
  await rm(join(f.root, 'commands.jsonl'));
  return { ...f, installed, original };
}

test('dev-check rejects application-only legacy provenance even with matching binary and application bytes', { skip }, async t => {
  const f = await installedFixture(t);
  // Recreate the old record independently of the current installation format.
  const tree = createHash('sha256');
  for (const file of ['.cargo/config.toml', 'build/grammars/grammars.dump', 'crates/grammars/recipe.json',
    'crates/occipital/Cargo.lock', 'crates/occipital/Cargo.toml', 'crates/occipital/src/main.rs',
    'crates/vocabulary_build.rs', 'rust-toolchain.toml']) {
    tree.update(file + '\0').update(await readFile(join(f.root, file))).update('\0');
  }
  await writeFile(f.record, JSON.stringify({ nativeTree: tree.digest('hex'), sha256: digest(f.original[0]) }) + '\n');
  assert.notEqual(f.run(['dev-check']).status, 0);
  assert.deepEqual(await f.entries(), []);
});

test('regenerating identical grammar bytes after a same-time compiler edit cannot refresh the installation', { skip }, async t => {
  const f = await installedFixture(t);
  await f.edit('B');
  const before = f.run(['dev-check']);
  assert.deepEqual(await f.entries(), []);
  const generated = f.run(['grammars']);
  assert.equal(generated.status, 0, generated.stderr);
  assert.equal(await readFile(join(f.output, 'NOTICE'), 'utf8'), 'fixture attribution\n// B\n');
  assert.deepEqual(await readFile(join(f.output, 'grammars.dump')), dump);
  const calls = await f.entries(), after = f.run(['dev-check']);
  assert.deepEqual(await f.entries(), calls);
  assert.deepEqual(await f.installed(), f.original);
  const rebuilt = f.run(['build']);
  assert.equal(rebuilt.status, 0, rebuilt.stderr);
  assert.equal(f.run(['dev-check']).status, 0);
  assert.deepEqual([before.status, after.status], [2, 2], 'both checks must remain stale until installation');
});

for (const missing of ['NOTICE', '.inputs.sha256']) {
  test(`missing ${missing} permits read-only dev-check but forces local regeneration`, { skip }, async t => {
    const f = await installedFixture(t), path = join(f.output, missing);
    await rm(path);
    const check = f.run(['dev-check']);
    assert.equal(check.status, 0, check.stderr);
    await assert.rejects(stat(path), { code: 'ENOENT' });
    assert.deepEqual(await f.entries(), []);
    const result = f.run(['native-build']);
    assert.equal(result.status, 0, result.stderr);
    const cargo = (await f.entries()).filter(e => e.tool === 'cargo' && e.args[0] !== '--version');
    assert.deepEqual(cargo.map(e => e.args[0]), ['run', 'metadata', 'build']);
    assert.ok((await stat(path)).size > 0);
    assert.deepEqual(await f.installed(), f.original);
  });
}

test('modified pinned grammar source blocks installation even with a reusable dump', { skip }, async t => {
  const f = await installedFixture(t);
  await writeFile(f.definition, 'name: Edit\n');
  const check = f.run(['dev-check']);
  await f.set({ marker: 'invalid source' });
  const result = f.run(['build']);
  assert.deepEqual([check.status, result.status], [2, 2]);
  assert.match(result.stderr, /Grammar input mismatch: .*Demo\.sublime-syntax/);
  assert.equal((await f.entries()).some(e => e.tool === 'cargo' && e.args[0] !== '--version'), false);
  assert.deepEqual(await f.installed(), f.original);
});

for (const during of [false, true]) {
  test(`a compiler edit ${during ? 'during application Cargo' : 'after grammars but before Cargo'} cannot certify an install`, { skip }, async t => {
    const f = await installedFixture(t);
    await f.set({ editCompiler: during, marker: 'must not install' });
    // A second sequential prerequisite makes the handoff observable without a timer.
    if (!during) await writeFile(join(f.root, 'edit.mk'),
      'build: edit\nedit: grammars\n\t@echo "// B" > crates/grammars/src/lib.rs\n');
    const result = f.run(during ? ['build'] : ['-f', 'Makefile', '-f', 'edit.mk', 'build']);
    assert.equal(await readFile(f.compiler, 'utf8'), '// B\n');
    const calls = (await f.entries()).filter(e => e.tool === 'cargo' && e.args[0] !== '--version');
    assert.deepEqual(calls.map(e => e.args[0]), during ? ['build'] : []);
    assert.notEqual(result.status, 0);
    assert.deepEqual(await f.installed(), f.original);
    await f.edit('A');
    assert.equal(f.run(['dev-check']).status, 0);
  });
}

test('only a validated development build replaces the executable, without rewriting the previous inode', { skip }, async t => {
  const f = await nativeFixture(t, 'local'), { helper } = f;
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
  const f = await nativeFixture(t, 'local'), { record } = f;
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
  const f = await nativeFixture(t), result = f.run(['-j4', '_gnu-native', 'RUST_TARGET=x86_64-unknown-linux-gnu']);
  assert.equal(result.status, 0, result.stderr);
  const entries = (await f.entries()).filter(e => e.args[0] !== '--version');
  await rm(join(f.root, 'commands.jsonl')); await f.set({ fail: 'clippy' });
  assert.notEqual(f.run(['-j4', '_gnu-native', 'RUST_TARGET=x86_64-unknown-linux-gnu']).status, 0);
  const stopped = await f.entries();
  assert.equal(stopped.at(-1).args[0], 'clippy');
  assert.equal(stopped.some(e => e.args[0] === 'build' || e.tool === 'readelf'), false);
  assert.deepEqual(entries.map(e => e.tool === 'cargo' ? e.args[0] : e.tool), ['fmt', 'test', 'test', 'clippy', 'build', 'readelf']);
  for (const e of entries.filter(e => e.tool === 'cargo')) { assert.equal(e.offline, 'true'); assert.equal(e.autoInstall, '0'); assert.equal(e.toolchain, f.root); assert.equal(e.ambient, undefined); if(e.args[0] !== 'fmt') { assert.ok(e.args.includes('--offline')); assert.ok(e.args.includes('--locked')); assert.ok(e.args.includes('x86_64-unknown-linux-gnu')); } }
  const target = ['--target', 'x86_64-unknown-linux-gnu'];
  for (const call of entries.slice(0, -1)) checkApplication(call);
  assert.deepEqual(entries.slice(0, -1).map(e => e.args), [
    ['fmt', '--all', '--check'],
    ['test', '--workspace', '--locked', '--offline', ...target],
    ['test', '--locked', '--offline', '-p', 'occipital', '--example', 'engine_probe', ...target, 'allocator_diagnostic_tracks_the_actual_glibc_api'],
    ['clippy', '--workspace', '--all-targets', '--locked', '--offline', ...target, '--', '-D', 'warnings'],
    ['build', '--release', '--locked', '--offline', '-p', 'occipital', ...target],
  ]);
});

const grammarChecks = ['fmt', 'test', 'clippy'];
for (const [index, phase] of grammarChecks.entries()) {
  test(`Make test-grammars stops on compiler ${phase} and cleans its snapshot`, { skip }, async t => {
    const f = await nativeFixture(t, 'cold');
    await f.set({ fail: phase });
    const result = f.run(['-j4', 'test-grammars', 'INPUTS=']);
    const calls = (await f.entries()).filter(e => e.args[0] !== '--version');
    assert.deepEqual(calls.map(e => e.args[0]), grammarChecks.slice(0, index + 1), result.stderr);
    assert.notEqual(result.status, 0, `compiler ${phase} failure must stop the gate`);
    for (const call of calls) {
      assert.equal(call.tool, 'cargo');
      assert.equal(call.lock, '# grammar lock\n');
      assert.equal(call.application, false);
      await assert.rejects(stat(dirname(call.tree)), { code: 'ENOENT' });
    }
  });
}

for (const [target, fail] of [['native-build', ''], ['_native-lint', 'clippy'], ['_gnu-native', '']] as const) {
  test(`neutral Make ${target} keeps temporary output outside its source and cleans up on ${fail ? 'failure' : 'success'}`, { skip }, async t => {
    const f = await nativeFixture(t, target === 'native-build' ? 'local' : 'ready'), config = join(f.root, '.cargo/config.toml');
    const original = await readFile(config, 'utf8');
    await f.set({ fail });
    const result = f.run([target, 'RUST_TARGET=x86_64-unknown-linux-gnu']);
    if (fail) assert.notEqual(result.status, 0);
    else assert.equal(result.status, 0, result.stderr);
    const calls = (await f.entries()).filter(e => e.tool === 'cargo' && e.args[0] !== '--version');
    assert.ok(calls.length > 0);
    if (fail) assert.equal(calls.at(-1).args[0], fail);
    const { cwd, tree, paths } = calls[0], [home, temp, ...aliases] = paths;
    assert.equal(cwd.startsWith(f.root), false);
    assert.equal(new Set([tree, home, temp]).size, 3);
    assert.deepEqual(aliases, [temp, temp, temp]);
    assert.equal(dirname(temp), dirname(tree), 'temporary files must be outside the source snapshot');
    assert.equal(dirname(home), dirname(tree));
    for (const call of calls) {
      assert.equal(call.cwd, cwd);
      assert.equal(call.tree, tree);
      assert.equal(call.repoConfig, original);
      assert.deepEqual(call.paths, paths);
    }
    await assert.rejects(stat(dirname(tree)), { code: 'ENOENT' });
    assert.equal(await readFile(config, 'utf8'), original);
  });
}

for (const target of ['native-build', '_native-lint']) {
  test(`neutral Make ${target} targets the application alone`, { skip }, async t => {
    const f = await nativeFixture(t, target === 'native-build' ? 'local' : 'ready');
    const result = f.run([target]);
    assert.equal(result.status, 0, result.stderr);
    const calls = (await f.entries()).filter(e => e.tool === 'cargo' && e.args[0] !== '--version');
    const expected = target === 'native-build' ? ['build', '--release', '--locked', '--offline', '-p', 'occipital']
      : ['clippy', '--workspace', '--all-targets', '--locked', '--offline', '--', '-D', 'warnings'];
    assert.deepEqual(calls.map(e => e.args), [expected]);
    for (const call of calls) checkApplication(call);
  });
}

test('all neutral Make native gates preserve shared protocol inputs and their current bytes', { skip }, async t => {
  const f = await nativeFixture(t, 'local'), directory = join(f.root, 'protocol/syntax-v4');
  await mkdir(directory, { recursive: true });
  for (const [index, target] of ['build', '_native-lint', '_gnu-native'].entries()) {
    const bytes = JSON.stringify({ vector: index }) + '\n';
    await writeFile(join(directory, 'vectors.json'), bytes);
    if (index === 1) {
      const check = f.run(['dev-check']);
      assert.notEqual(check.status, 0);
      assert.match(check.stderr, /native sources changed/i);
    }
    const before = (await f.entries()).length;
    const result = f.run([target, 'RUST_TARGET=x86_64-unknown-linux-gnu']);
    assert.equal(result.status, 0, result.stderr);
    const calls = (await f.entries()).slice(before).filter(e => e.tool === 'cargo' && e.args[0] !== '--version');
    assert.ok(calls.length > 0);
    for (const call of calls) {
      assert.equal(call.sharedProtocol, bytes, 'Cargo reads the latest shared vectors from its neutral snapshot');
      assert.equal(call.cwd.startsWith(f.root), false);
      await assert.rejects(readFile(join(call.tree, 'protocol/syntax-v4/vectors.json')), { code: 'ENOENT' });
    }
  }
});

test('GNU wrapper executes native architecture/glibc2.28 offline checks with explicit SDK mounts', { skip }, async t => {
  for (const [target, arch] of [['x86_64-unknown-linux-gnu', 'x86_64'], ['aarch64-unknown-linux-gnu', 'aarch64']]) {
    const f = await nativeFixture(t); await f.set({ arch }); const result = f.gnu(target);
    assert.equal(result.status, 0, result.stderr);
    const entries = await f.entries(), docker = entries.filter(e => e.tool === 'docker');
    assert.equal(docker.length, 3); assert.ok(docker[1].args.includes('--cache-from')); assert.ok(docker[2].args.includes('--network=none'));
    assert.ok(docker[2].args.includes(`${f.root}:${f.root}:ro`));
    assert.ok(docker[2].args.includes(`RUSTUP_TOOLCHAIN=${f.root}`), 'container selects the declared mounted Rust root before Make sanitizes again');
    for (const e of entries.filter(e => e.tool === 'cargo')) assert.equal(e.toolchain, f.root);
    const calls = entries.filter(e => e.tool === 'cargo' && e.args[0] !== '--version');
    assert.deepEqual(calls.map(e => e.args[0]), ['fmt', 'test', 'test', 'clippy', 'build']);
    for (const call of calls) checkApplication(call);
    assert.equal(entries.filter(e => e.tool === 'readelf').length, 1);
  }
});

test('GNU wrapper rejects invalid architecture/userspace and ABI failure cannot pass', { skip }, async t => {
  for (const [target, control] of [['invalid', {}], ['aarch64-unknown-linux-gnu', { arch: 'x86_64' }], ['x86_64-unknown-linux-gnu', { baseline: '2.34' }]] as [string, object][]) {
    const f = await fixture(t); await f.set(control); assert.notEqual(f.gnu(target).status, 0);
    assert.equal((await f.entries()).some(e => e.tool === 'cargo'), false);
  }
  const f = await nativeFixture(t); await f.set({ glibc: '2.34' });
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
  for (const target of ['test', 'test-gc', 'test-focus', 'test-feature', 'test-product', 'test-native', 'test-syntax', 'test-shared', 'test-terminal', 'test-release', 'native-smoke']) {
    const before = (await f.entries()).length;
    const result = f.run([target, 'JOBS=3', 'FEATURES=footer', 'TEST_FILES=one.test.ts']);
    assert.equal(result.status, 0, result.stderr);
    const calls = (await f.entries()).slice(before);
    assert.equal(calls.length, 1, 'Make must not allocate a second per-feature pool');
    const index = calls[0].args.indexOf('--jobs');
    assert.ok(index >= 0);
    assert.equal(calls[0].args[index + 1], '3');
  }
  for (const target of ['check', 'check-native', 'test-rust', 'test-grammars', 'test-rust-harness', 'test-installed', 'test-published']) {
    const before = (await f.entries()).length;
    const result = f.run([target, 'JOBS=3']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /JOBS controls ordinary test files/);
    assert.equal((await f.entries()).length, before, 'unsupported jobs fail before any fixed executor');
  }
});
