import "../../fixtures/test-guard.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { candidateTargets, daemonVersion, stageRelease } from "../../../scripts/release/native-release.mjs";
import { prepareNotices } from '../../../scripts/release/native-notices.mjs';
import { enabledTargets } from "../../../scripts/release/platforms.mjs";
import { assembleRelease, artifactName, assetName } from "../../../scripts/release/native-ci.mjs";

const root = resolve(import.meta.dirname, "../../..");
const run = promisify(execFile);
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'occipital-release-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const notice = join(directory, 'NOTICE');
  await writeFile(notice, 'Fixture-only third-party notice, not release evidence.\n');
  const binary = join(directory, 'tiny');
  await writeFile(binary, 'tiny inert executable fixture\n');
  return { directory, notice, binary };
}
const inputFor = f => ({ notice: f.notice, artifacts: [{ target: 'linux-x64-gnu', path: f.binary,
  url: 'https://example.invalid/proposed/occipital-v0.0.0-linux-x64-gnu' }] });

test('daemon version comes only from Cargo, not the extension version', async () => {
  assert.equal(await daemonVersion(root), '0.0.0');
});

test('six candidate templates have exact npm OS/CPU/ABI metadata, without musl or JS installers', async () => {
  assert.deepEqual(Object.keys(candidateTargets), ['linux-x64-gnu', 'linux-arm64-gnu', 'darwin-x64', 'darwin-arm64', 'windows-x64-msvc', 'windows-arm64-msvc']);
  for (const [target, expected] of Object.entries(candidateTargets)) {
    const manifest = JSON.parse(await readFile(join(root, 'packages/native', target, 'package.json.template'), 'utf8'));
    assert.equal(manifest.name, `@kchpock/occipital-${target}`);
    assert.equal(manifest.version, '__OCCIPITAL_VERSION__');
    assert.deepEqual(manifest.os, [expected.os]);
    assert.deepEqual(manifest.cpu, [expected.cpu]);
    assert.deepEqual(manifest.libc, expected.libc ? [expected.libc] : undefined);
    assert.deepEqual(manifest.exports, { './package.json': './package.json' });
    assert.deepEqual(manifest.files, [expected.executable, 'LICENSE', 'NOTICE']);
    for (const key of ['scripts', 'dependencies', 'optionalDependencies', 'bin', 'main']) assert.equal(manifest[key], undefined);
  }
});

test('staging hashes executable bytes, publishes raw download input, and preserves independent exact version', async t => {
  const f = await fixture(t), output = join(f.directory, 'stage');
  const metadata = await stageRelease({ root, targets: ['linux-x64-gnu'], input: inputFor(f), output });
  const bytes = await readFile(f.binary), hash = createHash('sha256').update(bytes).digest('hex');
  assert.deepEqual(metadata, { version: '0.0.0', artifacts: [{ target: 'linux-x64-gnu', sha256: hash,
    url: inputFor(f).artifacts[0].url, maxBytes: bytes.length }] });
  assert.deepEqual(JSON.parse(await readFile(join(output, 'native-release.staged.json'))), metadata);
  const directory = join(output, 'packages/linux-x64-gnu');
  const manifest = JSON.parse(await readFile(join(directory, 'package.json')));
  assert.equal(manifest.version, '0.0.0');
  assert.deepEqual(await readFile(join(directory, 'occipital')), bytes);
  assert.deepEqual(await readFile(join(output, 'assets/occipital-v0.0.0-linux-x64-gnu')), bytes);
  assert.deepEqual(await readFile(join(directory, 'LICENSE')), await readFile(join(root, 'LICENSE')));
  assert.deepEqual(await readFile(join(directory, 'NOTICE')), await readFile(f.notice));
  assert.deepEqual(await readFile(join(output, 'assets', 'NOTICE')), await readFile(f.notice));
  assert.deepEqual(await readFile(join(output, 'assets', 'LICENSE')), await readFile(join(root, 'LICENSE')));
  if (process.platform !== 'win32') assert.equal((await stat(join(directory, 'occipital'))).mode & 0o777, 0o755);
  const require = createRequire(join(f.directory, 'consumer.cjs'));
  const scope = join(f.directory, 'node_modules/@kchpock');
  await mkdir(scope, { recursive: true });
  const { cp } = await import('node:fs/promises');
  await cp(directory, join(scope, manifest.name.split('/')[1]), { recursive: true });
  const installedManifest = require.resolve(`${manifest.name}/package.json`);
  assert.equal(installedManifest, join(scope, manifest.name.split('/')[1], 'package.json'));
  const { acquireNative } = await import("../../../src/occipital/native.ts");
  let downloads = 0;
  const acquired = await acquireNative({ cacheDir: join(f.directory, 'cache'),
    installedPath: join(scope, manifest.name.split('/')[1], 'occipital'),
    release: { version: metadata.version, ...metadata.artifacts[0] },
    fetcher: async () => { downloads++; throw new Error('Installed payload must not download'); } });
  assert.equal(acquired.downloaded, false); assert.equal(downloads, 0);
  assert.deepEqual(await readFile(acquired.path), bytes);
  await writeFile(join(directory, 'unrelated-build-output'), 'must not be packed');
  const pack = await run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: directory, env: { ...process.env, npm_config_cache: join(f.directory, 'npm-cache') } });
  assert.deepEqual(Object.values(JSON.parse(pack.stdout))[0].files.map(file => file.path).sort(), ['LICENSE', 'NOTICE', 'occipital', 'package.json']);
});

test('Windows payload uses .exe and stages only supplied targets, never the full candidate matrix', async t => {
  const f = await fixture(t), input = inputFor(f);
  input.artifacts[0].target = 'windows-arm64-msvc';
  const output = join(f.directory, 'windows');
  await stageRelease({ root, targets: ['windows-arm64-msvc'], input, output });
  assert.deepEqual(await readdir(join(output, 'packages')), ['windows-arm64-msvc']);
  assert.deepEqual((await readdir(join(output, 'packages/windows-arm64-msvc'))).sort(), ['LICENSE', 'NOTICE', 'occipital.exe', 'package.json']);
});

test('invalid/duplicate/musl targets, unsafe URL, missing/empty notices, empty and oversized payloads fail before staging', async t => {
  const f = await fixture(t);
  const changes = [
    input => { input.artifacts[0].target = 'linux-x64-musl'; },
    input => { input.artifacts[0].target = '../target'; },
    input => { input.artifacts.push({ ...input.artifacts[0] }); },
    input => { input.artifacts[0].url = 'http://example.invalid/file'; },
    input => { input.artifacts[0].url = 'https://user:secret@example.invalid/file'; },
    input => { input.artifacts[0].url += '#fragment'; },
    input => { input.notice = join(f.directory, 'absent'); },
    input => { input.artifacts = []; },
  ];
  for (const [i, change] of changes.entries()) {
    const input = inputFor(f), output = join(f.directory, `invalid-${i}`);
    change(input);
    await assert.rejects(stageRelease({ root, targets: ['linux-x64-gnu'], input, output }));
    await assert.rejects(stat(output), { code: 'ENOENT' });
  }
  await writeFile(f.notice, '');
  await assert.rejects(stageRelease({ root, targets: ['linux-x64-gnu'], input: inputFor(f), output: join(f.directory, 'empty-notice') }));
  await writeFile(f.notice, 'fixture');
  await writeFile(f.binary, '');
  await assert.rejects(stageRelease({ root, targets: ['linux-x64-gnu'], input: inputFor(f), output: join(f.directory, 'empty') }));
  const { open } = await import('node:fs/promises');
  const file = await open(f.binary, 'w');
  await file.truncate(64 * 1024 * 1024 + 1); await file.close();
  await assert.rejects(stageRelease({ root, targets: ['linux-x64-gnu'], input: inputFor(f), output: join(f.directory, 'oversized') }));
});

test('existing staging directory is not overwritten', async t => {
  const f = await fixture(t), output = join(f.directory, 'occupied');
  await mkdir(output); await writeFile(join(output, 'keep'), 'keep');
  await assert.rejects(stageRelease({ root, targets: ['linux-x64-gnu'], input: inputFor(f), output }));
  assert.equal(await readFile(join(output, 'keep'), 'utf8'), 'keep');
});

// The checked-in recipe and historical texts are available even to package-only
// jobs. Reject altered associations before asking for the first vendored file.
async function grammarFixture(t) {
  const { directory } = await fixture(t), grammars = 'crates/occipital/grammars';
  const recipe = JSON.parse(await readFile(join(root, grammars, 'recipe.json')));
  const metadata = { workspace_root: directory, packages: [
    { name: 'occipital', version: '0.0.0' },
    { name: 'occipital-grammars', version: '0.0.0', manifest_path: join(directory, grammars, 'Cargo.toml') },
  ] };
  await mkdir(join(directory, grammars), { recursive: true });
  const themes = 'scripts/release/notices/two-face-themes.json';
  await mkdir(join(directory, 'scripts/release/notices'), { recursive: true });
  await writeFile(join(directory, themes), await readFile(join(root, themes)));
  return { directory, recipe, themes, async reject(expected) {
    await writeFile(join(directory, grammars, 'recipe.json'), JSON.stringify(recipe));
    const output = join(directory, 'notices');
    await assert.rejects(prepareNotices({ metadata, output }), expected);
    await assert.rejects(stat(output), { code: 'ENOENT' });
  } };
}

test('grammar notices direct a missing historical theme file back to version control', async t => {
  const f = await grammarFixture(t);
  await rm(join(f.directory, f.themes));
  await f.reject(error => {
    assert.ok(error.message.includes(f.themes));
    assert.match(error.message, /restore .*from version control/i);
    assert.doesNotMatch(error.message, /provision/i);
    return true;
  });
});

test('grammar notices require the declared physical file and its original bytes', async t => {
  const f = await grammarFixture(t);
  await f.reject(/missing vendor\/bat\/LICENSE-APACHE.*provision the pinned grammar sources/i);
  await mkdir(join(f.directory, 'vendor/bat'), { recursive: true });
  await writeFile(join(f.directory, 'vendor/bat/LICENSE-APACHE'), 'Substituted license\n');
  await f.reject(/(?:digest|checksum|sha-256).*vendor\/bat\/LICENSE-APACHE/i);
});

for (const [damage, change] of [
  ['missing input list', recipe => { delete recipe.inputs; }],
  ['malformed record', recipe => { recipe.inputs[0].pop(); }],
  ['omitted file and declaration', recipe => { recipe.inputs = recipe.inputs.filter(([p]) => p !== 'bat/NOTICE'); }],
  ['substituted syntax digest', recipe => {
    const licenses = recipe.inputs.filter(([p]) => p.startsWith('bat/assets/syntaxes/') && p.endsWith('/LICENSE'));
    [licenses[0][2], licenses[1][2]] = [licenses[1][2], licenses[0][2]];
  }],
  ['equal-text alias', recipe => {
    const license = recipe.inputs.find(([p]) => p.endsWith('/Lean/LICENSE'));
    license[0] = license[0].replace('/Lean/', '/Renamed/');
  }],
  ['extra notice', recipe => { recipe.inputs.push(['bat/assets/syntaxes/extra/LICENSE', ...recipe.inputs[0].slice(1)]); }],
  ['different bat revision', recipe => { recipe.bat = '0'.repeat(40); }],
]) test(`grammar notices reject a recipe with ${damage}`, async t => {
  const f = await grammarFixture(t);
  change(f.recipe);
  await f.reject(/invalid grammar notice|unexpected grammar notice|incomplete grammar notice/i);
});

test('grammar notices reject malformed, incomplete, extended and altered theme data', async t => {
  const f = await grammarFixture(t), path = join(f.directory, f.themes);
  const original = await readFile(path, 'utf8'), entries = Object.entries(JSON.parse(original));
  for (const bytes of ['{', original + 'extra', JSON.stringify(Object.fromEntries(entries.slice(1))),
    JSON.stringify({ ...Object.fromEntries(entries), 'themes/extra/LICENSE': entries[0][1] }),
    original.replace('Copyright', 'CoPyright')]) {
    await writeFile(path, bytes);
    await f.reject(/invalid.*two-face-themes\.json/i);
  }
});

test('historical theme notices preserve all 12 upstream paths and exact license texts', async () => {
  // The themes vector in two-face 0.5.2+bat-0.26.1, generated/acknowledgements_full.bin.
  // Hash the original path/text associations, not just the set of license texts.
  const bytes = await readFile(join(root, 'scripts/release/notices/two-face-themes.json'));
  const notices = JSON.parse(bytes);
  assert.ok(bytes.equals(Buffer.from(`${JSON.stringify(notices, null, 2)}\n`)), 'expected ordered UTF-8 JSON with a final LF');
  const entries = Object.entries(notices);
  assert.equal(entries.length, 12);
  const pairs = entries.map(([path, text]) => [path, createHash('sha256').update(text).digest('hex')]);
  assert.equal(createHash('sha256').update(JSON.stringify(pairs)).digest('hex'),
    'c725c88b196ffada04a46b38dd9ba636de4fc5ab592cd698090a6d269c7522e9');
});

test('extension-only version changes reuse an unchanged daemon release; daemon changes do not derive from extension version', async t => {
  const f = await fixture(t), sourceRoot = join(f.directory, 'source');
  await mkdir(join(sourceRoot, 'crates/occipital'), { recursive: true });
  const { cp } = await import('node:fs/promises');
  await cp(join(root, 'packages'), join(sourceRoot, 'packages'), { recursive: true });
  await cp(join(root, 'LICENSE'), join(sourceRoot, 'LICENSE'));
  const cargo = join(sourceRoot, 'crates/occipital/Cargo.toml');
  await writeFile(cargo, '[package]\nname = "occipital"\nversion = "0.1.0"\n\n[dependencies]\n');
  await writeFile(join(sourceRoot, 'package.json'), '{"name":"pi-tidy-ui","version":"99.0.0"}');
  const first = await stageRelease({ root: sourceRoot, targets: ['linux-x64-gnu'], input: inputFor(f), output: join(f.directory, 'independent-1') });
  await writeFile(join(sourceRoot, 'package.json'), '{"name":"pi-tidy-ui","version":"100.0.0"}');
  const second = await stageRelease({ root: sourceRoot, targets: ['linux-x64-gnu'], input: inputFor(f), output: join(f.directory, 'independent-2') });
  assert.deepEqual(first, second);
  await writeFile(cargo, '[package]\nname = "occipital"\nversion = "0.2.0"\n');
  const input = inputFor(f); input.artifacts[0].url = 'https://example.invalid/proposed/occipital-v0.2.0-linux-x64-gnu';
  const changed = await stageRelease({ root: sourceRoot, targets: ['linux-x64-gnu'], input, output: join(f.directory, 'independent-3') });
  assert.equal(changed.version, '0.2.0');
  assert.equal(JSON.parse(await readFile(join(f.directory, 'independent-3/packages/linux-x64-gnu/package.json'))).version, '0.2.0');
  assert.equal(JSON.parse(await readFile(join(sourceRoot, 'package.json'))).version, '100.0.0');
});

test('notice preparation copies source texts exactly and reports unsourced dependency notices without inventing copyright', async t => {
  const f = await fixture(t), pkg = join(f.directory, 'dependency'), missing = join(f.directory, 'missing');
  await mkdir(pkg); await mkdir(missing);
  await writeFile(join(pkg, 'LICENSE'), 'Fixture copyright and license\n');
  const metadata = { packages: [
    { name: 'occipital', version: '0.1.0' },
    { name: 'fixture', version: '1.0.0', manifest_path: join(pkg, 'Cargo.toml') },
    { name: 'unsourced', version: '2.0.0', license: 'MIT', manifest_path: join(missing, 'Cargo.toml') },
  ] };
  const output = join(f.directory, 'notices');
  const report = await prepareNotices({ metadata, output });
  assert.equal(report.inventory.length, 2);
  const port = report.inventory.find(item => item.name === 'occipital');
  const portText = await readFile(join(root, 'scripts/release/notices/oklab-MIT.txt'));
  assert.equal(port.version, '0.1.0', 'ported source attribution follows the stamped product version');
  assert.equal(port.sha256, createHash('sha256').update(portText).digest('hex'));
  assert.equal(port.source, '@earendil-works/pi-tui-1.0.0/dist/oklab.js');
  assert.ok((await readFile(join(output, 'NOTICE'), 'utf8')).includes(portText.toString('utf8')), 'copy the full supplied notice text');
  assert.equal(report.gaps.length, 1); assert.match(report.gaps[0], /unsourced 2.0.0/);
  assert.match(await readFile(join(output, 'NOTICE'), 'utf8'), /Fixture copyright and license\n/);
  assert.match(await readFile(join(output, 'NOTICE'), 'utf8'), /Copyright \(c\) 2021 Björn Ottosson/,
    'ported native palette code needs its non-Cargo copyright in the distributable NOTICE');
  assert.match(await readFile(join(output, 'NOTICE'), 'utf8'), /The above copyright notice and this permission notice shall be included/);
  assert.doesNotMatch(await readFile(join(output, 'NOTICE'), 'utf8'), /Copyright.*unsourced/);
  const supplemented = await prepareNotices({ metadata, output: join(f.directory, 'supplemented'), supplements: [{
    name: 'unsourced', version: '2.0.0', file: f.notice, source: 'https://example.invalid/pinned-commit/LICENSE',
  }] });
  assert.deepEqual(supplemented.gaps, []); assert.equal(supplemented.inventory.length, 3);
  assert.equal(supplemented.inventory.find(item => item.name === 'unsourced').source, 'https://example.invalid/pinned-commit/LICENSE');
});

test('notice preparation cannot credit upstream compatibility licenses to occipital-grammars', async t => {
  const f = await fixture(t), workspace = join(f.directory, 'workspace');
  const daemon = join(workspace, 'crates/occipital'), grammars = join(daemon, 'grammars');
  await mkdir(join(grammars, 'compat'), { recursive: true });
  await writeFile(join(workspace, 'Cargo.toml'), '[workspace]\nmembers = ["crates/occipital", "crates/occipital/grammars"]\n');
  const packages = [
    { name: 'occipital', version: '0.0.0', manifest_path: join(daemon, 'Cargo.toml') },
    { name: 'occipital-grammars', version: '0.0.0', manifest_path: join(grammars, 'Cargo.toml') },
  ];
  for (const pkg of packages) await writeFile(pkg.manifest_path, `[package]\nname = "${pkg.name}"\nversion = "${pkg.version}"\n`);
  await writeFile(join(grammars, 'compat/LICENSE-APACHE'), 'Upstream Apache fixture\n');
  await writeFile(join(grammars, 'compat/LICENSE-MIT'), 'Upstream MIT fixture\n');

  // The two license files alone cannot supply the required grammar notices.
  const missingInput = /(?:missing|required|not found|no such file|unavailable|incomplete)/i;
  const grammarSource = /\b(?:bat|two-face|syntaxes|themes|grammar notices?)\b|recipe\.json/i;
  let report;
  try {
    report = await prepareNotices({ metadata: { workspace_root: workspace, packages }, output: join(f.directory, 'notices') });
  } catch (error) {
    assert.match(error.message, missingInput);
    assert.match(error.message, grammarSource);
    return;
  }
  const misattributed = report.inventory.filter(item => item.name === 'occipital-grammars').map(item => item.path);
  assert.deepEqual(misattributed, [], `upstream licenses do not belong to the internal grammar package (${report.gaps.length} gaps)`);
  assert.ok(report.gaps.some(gap => missingInput.test(gap) && grammarSource.test(gap)),
    `expected a gap identifying the missing grammar notice input, got ${JSON.stringify(report.gaps)}`);
});

for (const windowsArm64 of [false, true]) {
  test(`native assembly requires exactly selected same-build bytes (Windows ARM64 ${windowsArm64 ? 'on' : 'off'})`, async t => {
    const f = await fixture(t), targets = enabledTargets({ windowsArm64 }), directory = join(f.directory, 'artifacts');
    const repository = 'chpock/pi-tidy-ui', commit = 'a'.repeat(40), version = await daemonVersion(root), tag = `occipital-v${version}`;
    await mkdir(directory);
    const input = { notice: f.notice, artifacts: targets.map(target => ({ target, path: f.binary,
      url: `https://github.com/${repository}/releases/download/${tag}/${assetName(version, target)}` })) };
    const staged = join(f.directory, 'all-staged');
    const metadata = await stageRelease({ root, input, output: staged, ...(windowsArm64 ? { targets } : {}) });
    assert.deepEqual(metadata.artifacts.map(record => record.target), targets);
    assert.equal(targets.length, windowsArm64 ? 6 : 5);
    for (const target of targets) {
      const output = join(directory, artifactName(version, target));
      await stageRelease({ root, output, targets: [target], input: { notice: f.notice, artifacts: input.artifacts.filter(record => record.target === target) } });
      await writeFile(join(output, 'build-info.json'), JSON.stringify({ target, version, commit }));
      await mkdir(join(output, 'notices'));
      await writeFile(join(output, 'notices/notice-sources.json'), '{"gaps":[],"inventory":[{"name":"fixture"}]}');
    }
    const output = join(f.directory, 'assembled');
    const assembled = await assembleRelease({ directory, tag, repository, commit, output, ...(windowsArm64 ? { targets } : {}) });
    assert.deepEqual(assembled, metadata);
    for (const target of targets) assert.deepEqual(await readFile(join(output, assetName(version, target))), await readFile(f.binary));
    const last = targets.at(-1), artifactRoot = join(directory, artifactName(version, last));
    for (const change of ['commit', 'version', 'notice', 'hash', 'missing']) {
      const infoPath = join(artifactRoot, 'build-info.json'), noticePath = join(artifactRoot, 'notices/notice-sources.json');
      const binaryPath = join(artifactRoot, 'assets', assetName(version, last));
      const before = await Promise.all([infoPath, noticePath, binaryPath].map(path => readFile(path)));
      if (change === 'commit' || change === 'version') await writeFile(infoPath, JSON.stringify({ target: last, version, commit, [change]: change === 'commit' ? 'b'.repeat(40) : '9.9.9' }));
      if (change === 'notice') await writeFile(noticePath, '{"gaps":["missing"],"inventory":[{}]}');
      if (change === 'hash') await writeFile(binaryPath, 'changed source bytes');
      if (change === 'missing') await rm(infoPath);
      await assert.rejects(assembleRelease({ directory, tag, repository, commit, targets, output: join(f.directory, `reject-${change}`) }));
      for (const [i, path] of [infoPath, noticePath, binaryPath].entries()) await writeFile(path, before[i]);
    }
  });
}

test('native staging rejects unknown, duplicate, empty and unselected target inputs before output', async t => {
  const f = await fixture(t);
  for (const [i, targets] of [[], ['unknown'], ['linux-x64-gnu', 'linux-x64-gnu'], ['windows-x64-msvc']].entries()) {
    const output = join(f.directory, `targets-${i}`);
    await assert.rejects(stageRelease({ root, input: inputFor(f), targets, output }));
    if (i < 3) await assert.rejects(assembleRelease({ directory: f.directory, tag: 'occipital-v0.0.0', repository: 'chpock/pi-tidy-ui', commit: 'a'.repeat(40), targets, output }));
    await assert.rejects(stat(output), { code: 'ENOENT' });
  }
});
