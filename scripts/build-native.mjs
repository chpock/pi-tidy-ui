import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { executable, installDevelopmentOccipital, nativeFiles, preparedGrammarTree } from './dev-occipital.mjs';
import { verifyLinuxRuntime } from './release/native-ci.mjs';
import { rustLoaderEnvironment } from './test/context.mjs';
import { materializeSource, snapshotIdentity, validateNeutralRunRoot } from './test/prepare.mjs';

function commands(goal, target) {
  const targets = target ? ['--target', target] : [];
  const locked = ['--locked', '--offline'];
  const build = ['build', '--release', ...locked, '-p', 'occipital', ...targets];
  const lint = ['clippy', '--workspace', '--all-targets', ...locked, ...targets, '--', '-D', 'warnings'];
  if (goal === 'build' || goal === 'native-build') return [build];
  if (goal === '_native-lint') return [lint];
  if (goal === '_gnu-native') return [
    ['fmt', '--all', '--check'],
    ['test', '--workspace', ...locked, ...targets],
    ['test', ...locked, '-p', 'occipital', '--example', 'engine_probe', ...targets, 'allocator_diagnostic_tracks_the_actual_glibc_api'],
    lint, build,
  ];
  throw new Error('Expected a native Make target');
}

async function run(goal, target, cargo) {
  if (!cargo || !process.env.CARGO_TARGET_DIR) throw new Error('Use Make to supply the pinned Cargo and output directory');
  const phases = commands(goal, target), install = goal === 'build';
  const root = process.cwd(), output = resolve(process.env.CARGO_TARGET_DIR);
  const binary = join(output, target, 'release', executable);
  const files = nativeFiles(root);
  const grammarTree = install ? await preparedGrammarTree(root) : undefined;
  const { nativeTree } = snapshotIdentity(root, files);
  const temp = mkdtempSync('/tmp/tt-native-');
  try {
    // Cargo discovers ancestor configuration independently of CARGO_HOME.
    const work = realpathSync(temp);
    validateNeutralRunRoot(work);
    const project = join(work, 'project'), testRoot = join(work, 'test-root'), home = join(work, 'home');
    if (materializeSource(root, project, files).nativeTree !== nativeTree) throw new Error('Native sources changed during materialization');
    mkdirSync(testRoot);
    mkdirSync(home);
    const cwd = join(project, 'crates/occipital');
    const env = { ...process.env, ...rustLoaderEnvironment(process.env.RUSTUP_TOOLCHAIN), CARGO_TARGET_DIR: output,
      HOME: home, TIDY_TEST_ROOT: testRoot, TMPDIR: testRoot, TMP: testRoot, TEMP: testRoot };
    // A successful Cargo exit must not certify a leftover executable from another build.
    if (install) rmSync(binary, { force: true });
    for (const args of phases) {
      const result = spawnSync(cargo, args, { cwd, env, stdio: 'inherit' });
      if (result.error) throw result.error;
      if (result.status !== 0) return result.status ?? 1;
    }
    if (goal === '_gnu-native') await verifyLinuxRuntime(binary);
    if (install) await installDevelopmentOccipital(root, binary, nativeTree, grammarTree);
    return 0;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

try {
  process.exitCode = await run(...process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
