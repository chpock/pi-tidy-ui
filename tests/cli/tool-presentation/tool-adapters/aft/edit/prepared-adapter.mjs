import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { AftInputError, readJSON, sha256 } from '../../../../../integration/aft-inputs.mjs';

function requireDiff(entry, modules) {
  let resolved, record;
  try {
    resolved = realpathSync(createRequire(entry).resolve('diff'));
    record = readJSON(join(modules, 'diff/package.json'));
  } catch {
    throw new AftInputError('Prepared Pi graph is missing the AFT adapter dependency diff');
  }
  const dependency = realpathSync(join(modules, 'diff'));
  if (!dependency.startsWith(modules + '/') || !resolved.startsWith(dependency + '/')) {
    throw new AftInputError('AFT adapter diff resolved outside the prepared Pi graph');
  }
  // Match the dependency range checked against the admitted manifest below; exclude pre-releases.
  const version = /^8\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.exec(record.version);
  if (record.name !== 'diff' || !version || (version[1] === '0' && Number(version[2]) < 4)) {
    throw new AftInputError('Prepared Pi graph has incompatible diff; the AFT adapter requires ^8.0.4');
  }
  return record.version;
}

export function stagePreparedAdapter(runs, { manifest, bundle, modules, actual }) {
  const root = mkdtempSync(join(runs, 'aft-edit-adapter-'));
  try {
    const dist = join(root, 'dist'), entry = join(dist, 'index.js');
    if (JSON.parse(manifest).dependencies?.diff !== '^8.0.4') throw new AftInputError('The admitted AFT adapter diff requirement changed');
    mkdirSync(dist);
    writeFileSync(join(root, 'package.json'), manifest, { flag: 'wx' });
    writeFileSync(entry, bundle, { flag: 'wx' });
    symlinkSync(modules, join(root, 'node_modules'), 'dir');
    if (sha256(readFileSync(entry)) !== actual.identity.adapter) throw new AftInputError('Staged AFT adapter bytes differ from the admitted bundle');
    return { root, entry, diff: requireDiff(entry, modules) };
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}
