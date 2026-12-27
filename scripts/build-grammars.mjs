import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { entry } from '../crates/grammars/sources.mjs';
import { grammarInputs } from './grammar-inputs.mjs';
import { prepareNotices } from './release/native-notices.mjs';
import { digest, rustLoaderEnvironment } from './test/context.mjs';
import { materializeSource, validateNeutralRunRoot } from './test/prepare.mjs';

const root = process.cwd();
const directory = 'build/grammars';
const dump = `${directory}/grammars.dump`, notice = `${directory}/NOTICE`, record = `${directory}/.inputs.sha256`;

function checkDump(bytes, expected) {
  if (bytes.length !== expected?.length || digest(bytes) !== expected.sha256) {
    throw new Error(`Grammar dump differs from crates/grammars/recipe.json; remove ${dump} and rerun make grammars`);
  }
}

function reusable({ tree, output }) {
  const files = [record, dump, notice].map(path => {
    const info = entry(root, path, true);
    if (info && !info.isFile()) throw new Error(`Expected a regular file: ${path}`);
    return info;
  });
  const [saved, compiled, attribution] = files;
  if (!saved || readFileSync(record, 'utf8') !== tree + '\n' || !compiled) return false;
  checkDump(readFileSync(dump), output);
  return Boolean(attribution?.size);
}

function publish(inputs, bytes, text) {
  checkDump(bytes, inputs.output);
  if (!text.length) throw new Error('Empty grammar NOTICE');
  if (grammarInputs(root).tree !== inputs.tree) throw new Error('Grammar inputs changed during build; rerun make grammars');
  // A failed or interrupted replacement must never certify a mixed pair. Unlink
  // old files rather than writing through an existing inode, then record success last.
  entry(root, directory, true);
  mkdirSync(directory, { recursive: true });
  rmSync(record, { force: true });
  for (const [path, data] of [[dump, bytes], [notice, text], [record, inputs.tree + '\n']]) {
    if (path !== record) rmSync(path, { force: true });
    writeFileSync(path, data, { flag: 'wx' });
  }
}

async function build(phase, cargo) {
  if (!['grammars', 'test-grammars'].includes(phase) || !cargo) throw new Error('Use make grammars or make test-grammars');
  const tests = phase === 'test-grammars';
  const inputs = grammarInputs(root, { tests });
  if (!tests && reusable(inputs)) {
    console.log(`Reusing ${dump} and ${notice}`);
    return;
  }

  // Cargo discovers ancestor configuration independently of CARGO_HOME. Run the
  // compiler on the host, with test and reproduction output outside its input tree.
  const work = realpathSync(mkdtempSync('/tmp/tt-grammars-'));
  try {
    validateNeutralRunRoot(work);
    const project = join(work, 'project'), temp = join(work, 'tmp'), home = join(work, 'home');
    if (materializeSource(root, project, inputs.files).tree !== inputs.tree) throw new Error('Grammar inputs changed during copy');
    mkdirSync(temp);
    mkdirSync(home);
    const env = { ...process.env, ...rustLoaderEnvironment(process.env.RUSTUP_TOOLCHAIN), HOME: home,
      CARGO_TARGET_DIR: resolve(process.env.CARGO_TARGET_DIR, 'grammars'), TIDY_TEST_ROOT: temp, TMPDIR: temp, TMP: temp, TEMP: temp };
    const cwd = join(project, 'crates/grammars');
    const run = args => execFileSync(cargo, args, { cwd, env, stdio: 'inherit' });
    const locked = ['--locked', '--offline'];
    if (tests) {
      run(['fmt', '--all', '--check']);
      run(['test', ...locked]);
      run(['clippy', '--all-targets', ...locked, '--', '-D', 'warnings']);
      return;
    }
    const out = join(work, 'compiled'), attribution = join(work, 'notices');
    run(['run', ...locked, '--bin', 'grammar-maintain', '--', 'reproduce', project, out]);
    const metadata = JSON.parse(execFileSync(cargo, ['metadata', ...locked, '--format-version=1'],
      { cwd, env, stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 16 * 1024 * 1024 }));
    const { gaps } = await prepareNotices({ metadata, output: attribution });
    if (gaps.length) throw new Error(`Missing grammar notices:\n${gaps.join('\n')}`);
    publish(inputs, readFileSync(join(out, 'grammars.dump')), readFileSync(join(attribution, 'NOTICE')));
    console.log(`Produced ${dump} and ${notice}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

try {
  await build(...process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
