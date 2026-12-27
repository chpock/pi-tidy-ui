import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { childEnv, readInputs } from '../../../../scripts/test/context.mjs';
import { definition, files, grammarCheckout, grammars } from '../grammar-checkout.mjs';

const workflow = readFileSync(new URL('../../../../.github/workflows/ci.yml', import.meta.url), 'utf8')
  .split('\n  compile-grammars:\n')[1]?.split(/\n  [\w-]+:\n/)[0];

// Exercise the checked-in producer, not a parallel invocation of a guessed cache CLI.
function producer(hit, temp, clean) {
  assert.ok(workflow, 'missing compile-grammars job');
  const steps = workflow.split(/^      - /m).slice(1);
  const producers = steps.filter(step => step.startsWith('name: Provision pinned grammar sources\n'));
  assert.equal(producers.length, 1);
  const [provision] = producers;
  const run = provision.match(/^        run: (.+)$/m)?.[1];
  assert.ok(run && !run.includes('${{') && run !== '|', 'expected an executable producer command');
  const env = { RUNNER_TEMP: temp };
  const candidates = steps.filter(step => step.includes('uses: actions/cache') && step.includes('recipe.json'));
  // Resolve only the producer's direct step output, never a made-up hit variable.
  const entries = provision.match(/^        env:\n((?:          .+\n)+)/m)?.[1];
  assert.ok(entries, 'missing cache result binding');
  const bindings = entries.trimEnd().split('\n').map(line => line.match(/^          (\w+): (.+)$/));
  assert.ok(bindings.every(Boolean));
  const outputs = bindings.filter(([, , value]) => value.includes('cache-hit'));
  assert.equal(outputs.length, 1);
  const output = outputs[0][2];
  const id = output.match(/^\$\{\{ steps\.([\w-]+)\.outputs\.cache-hit \}\}$/)?.[1];
  assert.ok(id, 'unresolved cache result');
  const actions = steps.filter(step => step.split('\n').some(line => line.trim() === `id: ${id}`));
  assert.equal(actions.length, 1);
  const [cache] = actions;
  assert.deepEqual(candidates, [cache]);
  assert.ok(steps.indexOf(cache) < steps.indexOf(provision));
  assert.match(cache, /^(?:        )?uses: actions\/cache@v6\.1\.0$/m);
  assert.match(cache, /^        if: \$\{\{ !inputs\.clean-native-build \}\}$/m);
  assert.doesNotMatch(cache, /restore-keys:/);
  assert.match(cache, /^          key: (?:[\w-]+-)?v\d+-\$\{\{ runner\.os \}\}-\$\{\{ hashFiles\('crates\/grammars\/recipe\.json'\) \}\}$/m);
  const path = cache.match(/^          path: \$\{\{ runner\.temp \}\}\/([\w-]+)$/m)?.[1];
  assert.equal(path, 'grammar-inputs');
  const bypass = '${{ inputs.clean-native-build || false }}';
  assert.equal(bindings.filter(([, , value]) => value === bypass).length, 1);
  for (const [, name, value] of bindings) {
    assert.ok(!(name in env));
    if (value === output) env[name] = clean ? '' : hit;
    else if (value === bypass) env[name] = String(clean);
    else assert.fail(`Unresolved producer input: ${value}`);
  }
  return { run, env, payload: join(temp, path) };
}

function runner(t, hit = 'true', clean = false) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'grammar producer '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = join(root, 'checkout'), inputs = readInputs(), env = childEnv(join(root, 'environment'), { GIT_ALLOW_PROTOCOL: '' }, inputs);
  mkdirSync(checkout);
  execFileSync(inputs.tools.git, ['init', '-q'], { cwd: checkout, env });
  const { git } = grammarCheckout({ checkout, env });
  writeFileSync(join(checkout, 'README.md'), 'original text\n');
  git('add', '.gitmodules', grammars, 'README.md');
  const temp = join(root, 'runner'), { run, env: step, payload } = producer(hit, temp, clean);
  mkdirSync(temp);
  if (hit === 'true') for (const [name, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(payload, name)), { recursive: true });
    writeFileSync(join(payload, name), bytes);
  }
  const log = join(root, 'calls');
  writeFileSync(log, '');
  // Intercept acquisition before Git can launch any transport. Use the real parent
  // index and .gitmodules for all registration queries, including on exact hits.
  writeFileSync(join(root, 'git'), `#!/bin/sh
printf '%s\\n' "$*" >> "$CALLS"
case " $* " in
  *" submodule update "*|*" clone "*|*" fetch "*) echo BLOCKED_ACQUISITION >&2; exit 73;;
  *) exec "$REAL_GIT" "$@";;
esac
`, { mode: 0o700 });
  const vendor = join(checkout, 'vendor/bat');
  const execute = (command = run) => {
    writeFileSync(log, '');
    const result = spawnSync(inputs.tools.bash, ['-eo', 'pipefail', '-c', command], {
      cwd: checkout, encoding: 'utf8', timeout: 15000,
      env: { ...env, ...step, GITHUB_WORKSPACE: checkout, PATH: `${root}:${env.PATH}`, REAL_GIT: inputs.tools.git, CALLS: log },
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    const calls = readFileSync(log, 'utf8').trim().split('\n');
    const registration = calls.some(line => /\b(config|ls-files)\b.*vendor\/bat/.test(line));
    const acquisitions = calls.filter(line => /\b(submodule update|clone|fetch)\b/.test(line));
    return { ...result, acquisitions, registration };
  };
  return { checkout, payload, vendor, git, execute, temp, step };
}

for (const [name, change] of [
  ['ambiguous output', ({ step }) => { step.GRAMMAR_CACHE_HIT = 'TRUE'; }],
  ['unsupported clean value', ({ step }) => { step.GRAMMAR_CLEAN = 'no'; }],
  ['clean with restore output', ({ step }) => { step.GRAMMAR_CLEAN = 'true'; step.GRAMMAR_CACHE_HIT = 'true'; }],
  ['redirected partial payload', ({ checkout, payload }) => symlinkSync(checkout, payload, 'dir')],
  ['overlapping temp', ({ step, checkout }) => { step.RUNNER_TEMP = join(checkout, 'vendor'); }],
  ['redirected temp', ({ step, temp }) => {
    step.RUNNER_TEMP = temp + '-alias';
    symlinkSync(temp, step.RUNNER_TEMP, 'dir');
  }],
]) {
  test(`grammar producer rejects ${name} before acquisition`, t => {
    const fixture = runner(t, '');
    change(fixture);
    const result = fixture.execute();
    assert.deepEqual(result.acquisitions, [], result.stderr);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /RUNNER_TEMP|GRAMMAR_CACHE_HIT|GRAMMAR_CLEAN|grammar-inputs/);
    assert.deepEqual(readdirSync(fixture.vendor), []);
  });
}

test('a miss rejects ambiguous recipe paths before starting Git acquisition', t => {
  const { checkout, execute } = runner(t, '');
  const file = join(checkout, grammars, 'recipe.json');
  const recipe = JSON.parse(readFileSync(file, 'utf8'));
  recipe.inputs.push(recipe.inputs[0]);
  writeFileSync(file, JSON.stringify(recipe));
  const result = execute();
  assert.deepEqual(result.acquisitions, [], result.stderr);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Duplicate grammar input/);
});

for (const [name, hit, clean] of [['empty runner', '', false], ['partial restore', 'false', false], ['clean build', '', true]]) {
  test(`grammar cache miss requests the pinned submodule on ${name}`, t => {
    const { execute, payload } = runner(t, hit, clean);
    if (clean) symlinkSync(join(payload, '..'), payload, 'dir');
    else if (name !== 'empty runner') {
      mkdirSync(payload);
      writeFileSync(join(payload, 'residue'), 'not verified');
    }
    const result = execute();
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.acquisitions.length, 1);
    assert.match(result.acquisitions[0], /submodule update .* -- vendor\/bat$/);
    assert.match(result.stderr, /BLOCKED_ACQUISITION/);
    if (clean) assert.ok(lstatSync(payload).isSymbolicLink());
  });
}

test('grammar cache hit restores only verified bytes without acquisition after an unrelated edit', t => {
  const { checkout, vendor, execute } = runner(t);
  assert.deepEqual(readdirSync(vendor), []);
  writeFileSync(join(checkout, 'README.md'), 'unrelated edit\n');
  const result = execute();
  assert.deepEqual(result.acquisitions, [], result.stderr);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.registration);
  const names = readdirSync(vendor, { recursive: true }).filter(name => !lstatSync(join(vendor, name)).isDirectory());
  assert.deepEqual(names.sort(), Object.keys(files).map(name => name.slice('vendor/bat/'.length)).sort());
  for (const [name, bytes] of Object.entries(files)) {
    const path = join(checkout, name);
    assert.ok(lstatSync(path).isFile());
    assert.deepEqual(readFileSync(path), Buffer.from(bytes));
  }
});

for (const [column, length] of [[1, 40], [2, 64]]) {
  test(`a restore independently requires the recipe's ${length}-digit digest`, t => {
    const { checkout, vendor, execute } = runner(t);
    const file = join(checkout, grammars, 'recipe.json');
    const recipe = JSON.parse(readFileSync(file, 'utf8'));
    recipe.inputs.find(([name]) => `vendor/${name}` === definition)[column] = '0'.repeat(length);
    writeFileSync(file, JSON.stringify(recipe));
    const result = execute();
    assert.deepEqual(result.acquisitions, [], result.stderr);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Demo\.sublime-syntax/);
    assert.deepEqual(readdirSync(vendor), []);
  });
}

const batURL = 'https://github.com/sharkdp/bat.git';
test('grammar cache hit accepts quoted canonical path and URL without acquisition', t => {
  const { checkout, execute } = runner(t);
  writeFileSync(join(checkout, '.gitmodules'), `[submodule "vendor/bat"]\npath = "vendor/bat"\nurl = "${batURL}"\n`);
  const result = execute();
  assert.deepEqual(result.acquisitions, [], result.stderr);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readFileSync(join(checkout, definition)), Buffer.from(files[definition]));
});

for (const [name, change, reason] of [
  ['changed staged gitlink', ({ git }) => git('update-index', '--cacheinfo', `160000,${'3'.repeat(40)},vendor/bat`), /gitlink/],
  ['changed registration', ({ git }) => git('config', '--file', '.gitmodules', 'submodule.vendor/bat.url', 'https://example.invalid/bat.git'), /\.gitmodules/],
  ['leading space in path', ({ git }) => git('config', '--file', '.gitmodules', 'submodule.vendor/bat.path', ' vendor/bat'), /\.gitmodules/],
  ['trailing space in path', ({ git }) => git('config', '--file', '.gitmodules', 'submodule.vendor/bat.path', 'vendor/bat '), /\.gitmodules/],
  ['trailing space in URL', ({ git }) => git('config', '--file', '.gitmodules', 'submodule.vendor/bat.url', `${batURL} `), /\.gitmodules/],
  ['terminal newline in URL', ({ git }) => git('config', '--file', '.gitmodules', 'submodule.vendor/bat.url', `${batURL}\n`), /\.gitmodules/],
  ['competing URL before the canonical URL', ({ git }) => {
    git('config', '--file', '.gitmodules', 'submodule.vendor/bat.url', 'https://example.invalid/other');
    git('config', '--file', '.gitmodules', '--add', 'submodule.vendor/bat.url', batURL);
  }, /\.gitmodules/],
  ['another submodule claiming the same path', ({ git }) => {
    git('config', '--file', '.gitmodules', 'submodule.alt.path', 'vendor/bat');
    git('config', '--file', '.gitmodules', 'submodule.alt.url', 'https://example.invalid/other');
  }, /\.gitmodules/],
  ['corrupt syntax', ({ payload }) => writeFileSync(join(payload, definition), 'name: Fake\r\n'), /Demo\.sublime-syntax/],
  ['redirected restore', ({ payload }) => {
    renameSync(payload, payload + '-old');
    symlinkSync(payload + '-old', payload, 'dir');
  }, /grammar-inputs/],
  ['hard-linked syntax', ({ payload }) => linkSync(join(payload, definition), join(payload, '..', 'alias')), /Demo\.sublime-syntax/],
  ['changed local bytes', ({ checkout }) => {
    const record = join(checkout, grammars, 'recipe.json');
    const recipe = JSON.parse(readFileSync(record, 'utf8'));
    const [, oid, digest] = recipe.inputs[0];
    recipe.inputs.push(['patches/Local.patch', oid, digest]);
    writeFileSync(record, JSON.stringify(recipe));
    mkdirSync(join(checkout, grammars, 'patches'));
    writeFileSync(join(checkout, grammars, 'patches/Local.patch'), 'changed');
  }, /Local\.patch/],
  ['absent input', ({ payload }) => rmSync(join(payload, definition)), /Missing grammar cache entry: .*Demo\.sublime-syntax/],
  ['extra metadata', ({ payload }) => writeFileSync(join(payload, 'vendor/bat/.git'), 'gitdir: elsewhere'), /\.git/],
  ['empty extra directory', ({ payload }) => mkdirSync(join(payload, 'extra')), /extra/],
  ['linked input', ({ payload }) => {
    const file = join(payload, definition);
    rmSync(file);
    symlinkSync(join(payload, 'vendor/bat/NOTICE'), file);
  }, /Demo\.sublime-syntax/],
  ['wrong case', ({ payload }) => renameSync(join(payload, definition), join(payload, definition.toLowerCase())), /sublime-syntax/i],
  ['unreviewed local patch', ({ checkout }) => {
    mkdirSync(join(checkout, grammars, 'patches'));
    writeFileSync(join(checkout, grammars, 'patches/Extra.patch'), 'unexpected');
  }, /Extra\.patch/],
]) {
  test(`grammar cache hit refuses ${name} without acquisition or staging`, t => {
    const fixture = runner(t);
    change(fixture);
    const result = fixture.execute();
    assert.deepEqual(result.acquisitions, [], result.stderr);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, reason);
    assert.deepEqual(readdirSync(fixture.vendor), []);
  });
}

test('a restore refuses a redirected vendor even when the target is empty', t => {
  const { vendor, execute, temp } = runner(t);
  const outside = join(temp, 'outside');
  mkdirSync(outside);
  rmSync(vendor, { recursive: true });
  symlinkSync(outside, vendor, 'dir');
  const result = execute();
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(result.acquisitions, []);
  assert.match(result.stderr, /vendor\/bat/);
  assert.deepEqual(readdirSync(outside), []);
});

test('a verified restore does not replace local checkout state', t => {
  const { vendor, execute } = runner(t);
  const keep = join(vendor, 'local');
  writeFileSync(keep, 'preserve');
  const result = execute();
  assert.deepEqual(result.acquisitions, [], result.stderr);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /vendor\/bat/);
  assert.deepEqual(readdirSync(vendor), ['local']);
  assert.equal(readFileSync(keep, 'utf8'), 'preserve');
});

test('a restored projection is not a developer Git checkout', t => {
  const { execute } = runner(t);
  const restored = execute();
  assert.equal(restored.status, 0, restored.stderr);
  const check = execute(`node ${grammars}/cli.mjs check`);
  assert.deepEqual(check.acquisitions, []);
  assert.equal(check.status, 1, check.stderr);
  assert.match(check.stderr, /vendor\/bat/);
});

test('original checkout verification catches index-only drift after snapshot selection', t => {
  const platform = readFileSync(new URL('../../../../.github/workflows/occipital.yml', import.meta.url), 'utf8');
  for (const [source, name] of [[workflow, 'Verify grammar registration before transfer'],
    [platform, 'Verify original source identity after neutral staging']]) {
    const { git, execute } = runner(t);
    const step = source.split(/^      - /m).find(block => block.startsWith(`name: ${name}\n`));
    const command = step?.match(/^        run: \|\n          (node .+ registration)$/m)?.[1];
    assert.ok(command, `missing original checkout registration check: ${name}`);
    const before = execute(command);
    assert.equal(before.status, 0, before.stderr);
    git('update-index', '--cacheinfo', `160000,${'3'.repeat(40)},vendor/bat`);
    const after = execute(command);
    assert.deepEqual(after.acquisitions, []);
    assert.equal(after.status, 1, after.stderr);
    assert.match(after.stderr, /gitlink/);
  }
});
