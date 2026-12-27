import { execFileSync } from 'node:child_process';
import { accessSync, chmodSync, constants, copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from './test/context.mjs';
import { cargoOutput, grammarFiles, nativeRoots, snapshotIdentity } from './test/prepare.mjs';

export const executable = process.platform === 'win32' ? 'occipital.exe' : 'occipital';
const record = '.occipital-build.json';

export function nativeFiles(root) {
  const files = grammarFiles(root);
  function collect(path) {
    if (cargoOutput(path)) return;
    const absolute = join(root, path), info = statSync(absolute);
    if (info.isDirectory()) {
      for (const name of readdirSync(absolute)) collect(`${path}/${name}`);
    } else if (info.isFile()) files.push(path);
  }
  for (const path of nativeRoots) if (existsSync(join(root, path))) collect(path);
  return files.sort();
}

// Platform builds import nativeFiles without a grammar compiler checkout.
async function currentGrammarTree(root) {
  const { grammarInputs } = await import('./grammar-inputs.mjs');
  return grammarInputs(root).tree;
}

export async function preparedGrammarTree(root) {
  // Bind the installation to the successful Make prerequisite, not to a newer
  // compiler source that happened to be present when the application started.
  const tree = await currentGrammarTree(root), path = join(root, 'build/grammars/.inputs.sha256');
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile() || readFileSync(path, 'utf8') !== tree + '\n') {
    throw new Error('Grammar inputs no longer match the prepared set; rerun make build');
  }
  return tree;
}

async function checkSources(root, { nativeTree, grammarTree }, when) {
  if (snapshotIdentity(root, nativeFiles(root)).nativeTree !== nativeTree) throw new Error(`Native sources changed ${when}`);
  if (await currentGrammarTree(root) !== grammarTree) throw new Error(`Grammar inputs changed ${when}`);
}

export async function installDevelopmentOccipital(root, binary, nativeTree, grammarTree) {
  if (!existsSync(binary)) throw new Error(`Cargo did not produce the expected executable: ${binary}`);
  const stage = mkdtempSync(join(root, '.occipital-build-'));
  try {
    const staged = join(stage, executable);
    copyFileSync(binary, staged);
    chmodSync(staged, 0o755);
    const version = execFileSync(staged, ['--version'], { encoding: 'utf8', timeout: 5000, maxBuffer: 4096 }).trim();
    if (version !== 'occipital 0.0.0') throw new Error(`Expected occipital 0.0.0; found ${JSON.stringify(version)}`);
    const installed = { nativeTree, grammarTree, sha256: digest(readFileSync(staged)) };
    writeFileSync(join(stage, record), JSON.stringify(installed) + '\n');
    await checkSources(root, installed, 'during build; rerun make build');
    // Existing processes may still be using the old executable inode.
    renameSync(staged, join(root, executable));
    renameSync(join(stage, record), join(root, record));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

async function check(root) {
  const binary = join(root, executable), path = join(root, record);
  if (!existsSync(binary)) throw new Error(`Missing ${executable}`);
  if (!lstatSync(binary).isFile()) throw new Error(`${executable} is not a regular file`);
  accessSync(binary, constants.X_OK);
  if (!existsSync(path)) throw new Error('No installation record');
  if (!lstatSync(path).isFile()) throw new Error('Invalid installation record');
  let installed;
  try { installed = JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error('Invalid installation record');
  }
  const sha256 = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  if (!sha256(installed?.nativeTree) || !sha256(installed?.grammarTree) || !sha256(installed?.sha256)) throw new Error('Invalid installation record');
  if (digest(readFileSync(binary)) !== installed.sha256) throw new Error('Installed binary differs from its build record');
  await checkSources(root, installed, 'since installation');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await check(process.cwd());
    console.log(`Installed ${executable} matches the current native sources`);
  } catch (error) {
    console.error(`${error.message}. Run make build to install the development helper.`);
    process.exitCode = 1;
  }
}
