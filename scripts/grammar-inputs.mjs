import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { entry, verifiedSources } from '../crates/grammars/sources.mjs';
import { snapshotIdentity } from './test/prepare.mjs';

const crate = 'crates/grammars';
const production = [
  'Makefile', 'rust-toolchain.toml', '.cargo/config.toml', 'crates/vocabulary_build.rs',
  `${crate}/Cargo.toml`, `${crate}/Cargo.lock`, `${crate}/recipe.json`, `${crate}/sources.mjs`,
  'scripts/build-grammars.mjs', 'scripts/grammar-inputs.mjs', 'scripts/test/prepare.mjs', 'scripts/test/context.mjs',
  'scripts/release/native-notices.mjs', 'scripts/release/notices/two-face-themes.json',
];

// The same read-only selection serves production and installed-helper freshness.
// Start at src/, not the crate root: neither Cargo's target/ nor the acquisition
// tools are compiler inputs. The regression module is loaded only under cfg(test).
export function grammarInputs(root, { tests = false } = {}) {
  const { files, output } = verifiedSources(root);
  for (const path of production) {
    if (!entry(root, path, true)?.isFile()) throw new Error(`Missing or invalid grammar build input: ${path}`);
    files.push(path);
  }
  if (entry(root, `${crate}/build.rs`, true)?.isFile()) files.push(`${crate}/build.rs`);
  function collect(dir) {
    for (const item of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = `${dir}/${item.name}`;
      if (item.isDirectory()) collect(path);
      else if (!item.isFile()) throw new Error(`Expected a regular grammar source: ${path}`);
      else if (tests || (path.endsWith('.rs') && path !== `${crate}/src/regression.rs`)) files.push(path);
    }
  }
  collect(`${crate}/src`);
  if (tests && entry(root, `${crate}/tests`, true)) collect(`${crate}/tests`);
  files.sort();
  return { files, tree: snapshotIdentity(root, files).tree, output };
}
