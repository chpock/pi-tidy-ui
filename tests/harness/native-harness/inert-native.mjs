import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { childEnv, digest, readInputs } from '../../../scripts/test/context.mjs';
import { sourceIdentity } from '../../../scripts/test/prepare.mjs';

// Orchestration tests admit inert bytes but never launch a helper. Bind them to
// a clean fixture commit, not the caller's possibly modified native sources.
export function inertNativeInputs(root) {
  const parent = readInputs(), checkout = join(root, 'checkout');
  const env = childEnv(join(root, 'git-environment'), {}, parent);
  mkdirSync(join(checkout, 'crates/occipital'), { recursive: true });
  for (const name of ['crates/occipital/Cargo.toml', 'crates/occipital/Cargo.lock', 'package.json']) {
    copyFileSync(join(parent.pi.root, name), join(checkout, name));
  }
  for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture']]) {
    execFileSync(parent.tools.git, args, { cwd: checkout, env });
  }
  const { files, ...source } = sourceIdentity(checkout, parent.tools, env);
  writeFileSync(join(root, 'source-files.json'), JSON.stringify(files));
  const path = join(root, 'inert-native'), bytes = Buffer.from('inert helper fixture');
  writeFileSync(path, bytes);
  return { ...parent, runRoot: root, source, rust: undefined, native: { path, bytes: bytes.length, sha256: digest(bytes),
    commit: source.commit, nativeTree: source.nativeTree, target: 'fixture', version: '0.0.0' } };
}
