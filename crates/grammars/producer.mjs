import { lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { entry, verifiedProjection, verifyCheckout, verifyRegistration } from './sources.mjs';

function contains(parent, child) {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
}

function runnerPayload(project, temp) {
  if (!temp || !isAbsolute(temp) || temp.split(/[\\/]/).some(part => part === '.' || part === '..') ||
      !lstatSync(temp).isDirectory() || relative(realpathSync(temp), temp) !== '' ||
      contains(project, temp) || contains(temp, project)) {
    throw new Error('Expected RUNNER_TEMP to be a separate, real runner directory');
  }
  return join(temp, 'grammar-inputs');
}

// A restored archive is not a checkout. Even empty extra directories and
// files that the normal grammar discovery ignores are outside this payload.
function checkInventory(payload, paths) {
  const expected = new Set(paths), parents = new Set();
  for (const path of expected) {
    for (let dir = dirname(path); dir !== '.'; dir = dirname(dir)) parents.add(dir);
  }
  function visit(dir) {
    for (const name of readdirSync(join(payload, dir))) {
      const path = dir ? `${dir}/${name}` : name;
      const info = lstatSync(join(payload, path));
      if (info.isDirectory() && parents.has(path)) visit(path);
      else if (!expected.delete(path) || !info.isFile() || info.nlink !== 1) throw new Error(`Unexpected grammar cache entry: ${path}`);
    }
  }
  visit('');
  if (expected.size) throw new Error(`Missing grammar cache entry: ${expected.values().next().value}`);
}

function writeInputs(root, projection) {
  for (const [name, data] of projection) {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data, { flag: 'wx', mode: 0o644 });
  }
}

function restore(project, payload) {
  const { recipe, upstream } = verifyRegistration(project);
  const destination = entry(project, 'vendor/bat', true);
  if (destination && (!destination.isDirectory() || readdirSync(join(project, 'vendor/bat')).length)) {
    throw new Error('Expected an absent or empty vendor/bat; preserve the existing checkout');
  }
  if (!lstatSync(payload, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Missing or redirected grammar cache: ${payload}`);
  checkInventory(payload, upstream);
  const projection = verifiedProjection(project, recipe, payload);
  writeInputs(project, projection);
  console.log(`Grammar cache hit: restored ${projection.size} verified inputs`);
}

export function provisionRunner(project) {
  const { GRAMMAR_CLEAN: clean, GRAMMAR_CACHE_HIT: hit = '', RUNNER_TEMP: temp } = process.env;
  if (!['true', 'false'].includes(clean)) throw new Error('Invalid GRAMMAR_CLEAN');
  if (!['true', 'false', ''].includes(hit) || (clean === 'true' && hit)) throw new Error('Invalid GRAMMAR_CACHE_HIT');
  if (clean === 'true') {
    verifyCheckout(project, true);
    console.log('Grammar cache bypassed: pinned checkout verified');
    return;
  }
  const payload = runnerPayload(project, temp);
  if (hit === 'true') return restore(project, payload);

  const residue = lstatSync(payload, { throwIfNoEntry: false });
  if (residue && !residue.isDirectory()) throw new Error(`Unexpected grammar cache destination: ${payload}`);
  const acquired = verifyCheckout(project, true);
  const projection = verifiedProjection(project, acquired, project);
  // The action saves this fixed path after success. Move any incomplete restore
  // out of its scope without deleting caller data or mixing in unverified bytes.
  if (residue) renameSync(payload, join(mkdtempSync(join(temp, 'grammar-residue-')), 'partial'));
  mkdirSync(payload);
  writeInputs(payload, projection);
  console.log(`Grammar cache miss: prepared ${projection.size} verified inputs`);
}
