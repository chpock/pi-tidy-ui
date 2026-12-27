import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const grammars = 'crates/grammars';
export const definition = 'vendor/bat/assets/syntaxes/demo/Demo.sublime-syntax';
export const unrelated = 'vendor/bat/assets/themes.bin';
export const files = {
  'vendor/bat/NOTICE': 'fixture notice\n',
  'vendor/bat/assets/patches/Demo.sublime-syntax.patch': 'fixture patch\n',
  [definition]: 'name: Demo\r\n',
};
export const selected = Object.keys(files);
const bat = '1'.repeat(40);
const inputs = Object.entries(files).map(([name, bytes]) => [name.slice('vendor/'.length),
  createHash('sha1').update(`blob ${Buffer.byteLength(bytes)}\0${bytes}`).digest('hex'),
  createHash('sha256').update(bytes).digest('hex')]);
const recipe = { schema: 1, bat, modules: [['assets/syntaxes/demo', '2'.repeat(40)]], inputs };

// Inert application inputs for source selection and stamping, not a Syntect dump.
// Keep generated files out of git ls-files, just like a real checkout.
export const dumpPath = 'build/grammars/grammars.dump';
export const recipePath = `${grammars}/recipe.json`;
export const ignoredOutputs = '/build/grammars/\n/crates/*/target/\n';
const dump = Buffer.from([0, 255, 13, 10]);
export const application = {
  '.cargo/config.toml': '[build]\njobs = 1\n',
  'rust-toolchain.toml': '[toolchain]\nchannel = "1.99.0"\n',
  'crates/occipital/Cargo.toml': '[package]\nname = "occipital"\nversion = "0.0.0"\n',
  'crates/occipital/Cargo.lock': 'version = 4\n\n[[package]]\nname = "occipital"\nversion = "0.0.0"\n',
  'crates/occipital/src/lib.rs': 'pub fn original() {}\n',
  'crates/vocabulary_build.rs': '// shared vocabulary\n',
  'protocol/syntax-v4/vectors.json': '{"revision":1}\n',
  [recipePath]: JSON.stringify({ ...recipe, output: { length: dump.length, sha256: createHash('sha256').update(dump).digest('hex') } }),
  [dumpPath]: dump,
};

// A real gitlink keeps the parent index from enumerating the fixture files.
// The snapshot and producer controls use these known bytes without fetching or compiling.
export function grammarCheckout({ checkout, env }) {
  const git = (...args) => execFileSync('git', args, { cwd: checkout, env, encoding: 'utf8' }).trim();
  const put = (name, bytes) => {
    mkdirSync(dirname(join(checkout, name)), { recursive: true });
    writeFileSync(join(checkout, name), bytes);
  };
  put(recipePath, JSON.stringify(recipe));
  for (const file of ['cli.mjs', 'sources.mjs', 'producer.mjs']) put(`${grammars}/${file}`, readFileSync(new URL(`../../../${grammars}/${file}`, import.meta.url)));
  put('crates/occipital/Cargo.toml', application['crates/occipital/Cargo.toml']);
  put('.gitmodules', '[submodule "vendor/bat"]\npath = vendor/bat\nurl = https://github.com/sharkdp/bat.git\n');
  mkdirSync(join(checkout, 'vendor/bat'), { recursive: true });
  git('update-index', '--add', '--cacheinfo', `160000,${bat},vendor/bat`);
  const populate = () => {
    for (const [name, bytes] of Object.entries(files)) put(name, bytes);
    put(unrelated, 'not a grammar');
  };
  return { git, populate };
}
