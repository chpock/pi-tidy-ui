import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { copyFile, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { candidateTargets, daemonVersion, executableDigest, stageRelease } from './native-release.mjs';
import { prepareNotices } from './native-notices.mjs';
import { releaseRef, npmReleaseTag } from './version.mjs';
import { enabledTargets, validateTargets } from './platforms.mjs';
import { publishGitHubRelease as publishProductRelease } from './github-release.mjs';

const run = promisify(execFile);
export function assetName(version, target) {
  if (!Object.hasOwn(candidateTargets, target)) throw new Error('Unknown native target');
  return `occipital-v${version}-${target}${candidateTargets[target].os === 'win32' ? '.exe' : ''}`;
}
export const artifactName = (version, target) => `occipital-v${version}-${target}`;
const json = async path => JSON.parse(await readFile(path, 'utf8'));
function identity(repository, commit) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) || !/^[a-f0-9]{40}$/.test(commit)) throw new Error('Expected repository and exact commit SHA');
}
function url(repository, tag, version, target) {
  return `https://github.com/${repository}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(assetName(version, target))}`;
}

export function windowsRuntimeImports(output) {
  const imports = [...output.matchAll(/^\s+Name:\s+([^\r\n]+\.dll)\s*$/gim)].map(match => match[1].trim());
  if (!imports.length) throw new Error('Windows executable inspection returned no DLL imports');
  const runtime = imports.filter(name => /^(?:(?:vcruntime|msvcp|msvcr|concrt)\d[^.]*|ucrtbase|api-ms-win-crt-[^.]+)\.dll$/i.test(name));
  if (runtime.length) throw new Error(`Windows executable depends on runtime DLL: ${runtime.join(', ')}`);
  return imports;
}

export async function verifyWindowsRuntime(binary, execute = run) {
  const options = { timeout: 30000 };
  const { stdout: sysroot } = await execute('rustc', ['--print', 'sysroot'], options);
  const { stdout: version } = await execute('rustc', ['-vV'], options);
  const host = version.match(/^host: (\S+)$/m)?.[1];
  if (!host) throw new Error('Cannot determine Rust host for Windows executable inspection');
  const tool = join(sysroot.trim(), 'lib', 'rustlib', host, 'bin', `llvm-readobj${process.platform === 'win32' ? '.exe' : ''}`);
  const { stdout } = await execute(tool, ['--coff-imports', binary], options);
  const imports = windowsRuntimeImports(stdout);
  console.log(`Windows static-runtime check passed: ${imports.join(', ')}`);
}

export function linuxRuntimeVersions(output) {
  const required = [];
  for (const match of output.matchAll(/^\s+0x[\da-f]+:\s+Name:\s+(GLIBC_\S+)\s+Flags:\s+(\S+)\s+Version:\s+\d+\s*$/gim)) {
    if (match[2] === 'WEAK') continue;
    const version = /^GLIBC_(\d+)\.(\d+)(?:\.(\d+))?$/.exec(match[1]);
    if (match[2] !== 'none' || !version) throw new Error(`Unsupported glibc requirement for the 2.28 baseline: ${match[1]}`);
    const major = Number(version[1]), minor = Number(version[2]), patch = Number(version[3] ?? 0);
    if (major > 2 || (major === 2 && (minor > 28 || (minor === 28 && patch > 0)))) {
      throw new Error(`Executable exceeds glibc 2.28: ${match[1]}`);
    }
    required.push(match[1].slice('GLIBC_'.length));
  }
  if (!required.length) throw new Error('Linux executable inspection returned no required glibc version requirements');
  return required;
}

export async function verifyLinuxRuntime(binary, execute = run) {
  const { stdout } = await execute('readelf', ['--wide', '--version-info', binary], { timeout: 30000, maxBuffer: 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } });
  const versions = linuxRuntimeVersions(stdout);
  console.log(`GNU glibc 2.28 check passed: ${[...new Set(versions)].join(', ')}`);
}

/** Runs only after the native job builds/tests its stamped version. */
export async function stageCI({ root, target, binary, repository, commit, output, targets = enabledTargets(),
  grammarNotice = join(root, 'build/grammars/NOTICE') }) {
  targets = validateTargets(targets);
  identity(repository, commit);
  if (!targets.includes(target)) throw new Error('Unknown native target');
  if (candidateTargets[target].os === 'win32') await verifyWindowsRuntime(binary);
  if (candidateTargets[target].os === 'linux') await verifyLinuxRuntime(binary);
  const version = await daemonVersion(root);
  const result = await run(binary, ['--version'], { timeout: 30000 });
  if (result.stdout.trim() !== `occipital ${version}`) throw new Error('Executable version differs from stamped Cargo version');
  // The downloaded NOTICE stays outside the stamped application snapshot.
  const supplied = await readFile(grammarNotice).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    throw new Error(`Missing ${grammarNotice}; supply build/grammars/NOTICE from make grammars or rerun the full workflow`);
  });
  if (!supplied.length) throw new Error(`Empty grammar NOTICE: ${grammarNotice}`);
  const { stdout } = await run('cargo', ['metadata', '--locked', '--offline', '--format-version', '1'],
    { cwd: join(root, 'crates/occipital'), maxBuffer: 8 * 1024 * 1024 });
  const supplements = (await json(join(root, 'scripts/release/notices/supplements.json'))).map(item => ({ ...item, file: join(root, 'scripts/release/notices', item.file) }));
  const notices = join(dirname(output), `native-notices-${target}`);
  const report = await prepareNotices({ metadata: JSON.parse(stdout), output: notices, supplements, grammarNotice: supplied });
  if (report.gaps.length) throw new Error(report.gaps.join('\n'));
  await stageRelease({ root, output, targets: [target], input: { notice: join(notices, 'NOTICE'), artifacts: [{ target, path: binary,
    url: url(repository, 'occipital-v' + version, version, target) }] } });
  await rename(notices, join(output, 'notices'));
  await writeFile(join(output, 'build-info.json'), JSON.stringify({ commit, version, target }, null, 2) + '\n');
}

/** No remote APIs: every selected target must have exact-tag, exact-commit CI outputs. */
export async function assembleRelease({ directory, tag, repository, commit, output, targets = enabledTargets() }) {
  targets = validateTargets(targets);
  identity(repository, commit);
  const release = releaseRef('refs/tags/' + tag);
  if (release.product !== 'occipital') throw new Error('Only occipital tags create a native release');
  const prepared = [], noticeGroups = [], metadata = { version: release.version, artifacts: [] };
  let license;
  for (const target of targets) {
    const root = join(directory, artifactName(release.version, target)), info = await json(join(root, 'build-info.json'));
    if (info.commit !== commit || info.version !== release.version || info.target !== target) throw new Error('CI artifact commit/version/target differs');
    const notices = await json(join(root, 'notices/notice-sources.json'));
    if (!Array.isArray(notices.gaps) || notices.gaps.length || !Array.isArray(notices.inventory) || !notices.inventory.length) throw new Error('Unresolved native notice inventory');
    const staged = await json(join(root, 'native-release.staged.json')), record = staged.artifacts?.[0];
    if (staged.version !== release.version || staged.artifacts?.length !== 1 || record?.target !== target || record.url !== url(repository, tag, release.version, target)) throw new Error('Unexpected staged release metadata');
    const name = assetName(release.version, target), path = join(root, 'assets', name), digest = await executableDigest(path);
    if (digest.sha256 !== record.sha256 || digest.maxBytes !== record.maxBytes) throw new Error('CI executable differs from its checksum/size');
    const notice = await readFile(join(root, 'assets/NOTICE')), own = await readFile(join(root, 'assets/LICENSE'));
    if (!notice.toString('utf8').trim() || !own.toString('utf8').trim() || (license && !license.equals(own))) throw new Error('Missing or inconsistent release notices');
    license = own;
    const group = noticeGroups.find(item => item.bytes.equals(notice));
    if (group) group.targets.push(target);
    else noticeGroups.push({ bytes: notice, targets: [target] });
    prepared.push({ name, path }); metadata.artifacts.push(record);
  }
  // Refuse an existing output instead of mixing this run with partial older files.
  await mkdir(output);
  for (const artifact of prepared) await copyFile(artifact.path, join(output, artifact.name));
  const notices = [Buffer.from('Occipital third-party notices for all release platforms.\nIdentical platform inventories are included once; every distinct inventory is preserved below.\n')];
  for (const group of noticeGroups) notices.push(Buffer.from(`\n===== Targets: ${group.targets.join(', ')} =====\n\n`), group.bytes, Buffer.from('\n'));
  await writeFile(join(output, 'NOTICE'), Buffer.concat(notices));
  await writeFile(join(output, 'LICENSE'), license);
  await writeFile(join(output, 'native-release.json'), JSON.stringify(metadata, null, 2) + '\n');
  const sums = [];
  for (const name of (await readdir(output)).sort()) sums.push(`${createHash('sha256').update(await readFile(join(output, name))).digest('hex')}  ${name}\n`);
  await writeFile(join(output, 'SHA256SUMS'), sums.join(''));
  return metadata;
}

/** Publish only the native product; the common publisher verifies authored notes and immutable assets. */
export async function publishGitHubRelease(options) {
  if (npmReleaseTag(options.tag).product !== 'occipital') throw new Error('Expected an Occipital release tag');
  return publishProductRelease(options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, ...args] = process.argv.slice(2), root = resolve(import.meta.dirname, '../..');
  const targets = args[3] === undefined ? undefined : JSON.parse(args[3]);
  if (mode === 'stage' && (args.length === 3 || args.length === 4)) await stageCI({ root, target: args[0], binary: resolve(args[1]), output: resolve(args[2]), repository: process.env.GITHUB_REPOSITORY, commit: process.env.SOURCE_COMMIT, targets });
  else if (mode === 'assemble' && (args.length === 3 || args.length === 4)) await assembleRelease({ directory: resolve(args[0]), tag: args[1], output: resolve(args[2]), repository: process.env.GITHUB_REPOSITORY, commit: process.env.SOURCE_COMMIT, targets });
  else if(mode==='publish'&&args.length===2) console.log(JSON.stringify(await publishGitHubRelease({root,directory:resolve(args[1]),tag:args[0],repository:process.env.GITHUB_REPOSITORY,commit:process.env.GITHUB_SHA})));
  else throw new Error('Usage: native-ci.mjs publish TAG ADMITTED-DIR | stage TARGET BINARY NEW-DIR [TARGETS-JSON] | assemble ARTIFACTS TAG NEW-DIR [TARGETS-JSON] (GITHUB_REPOSITORY, SOURCE_COMMIT required)');
}
