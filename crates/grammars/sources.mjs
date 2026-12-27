import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const grammars = 'crates/grammars';
const location = 'vendor/bat';
const repository = 'https://github.com/sharkdp/bat.git';
const compatibility = 'compat/Markdown.sublime-syntax.patch';
const noticesAtRoot = ['compat/LICENSE-MIT', 'compat/LICENSE-APACHE', 'bat/NOTICE', 'bat/LICENSE-APACHE', 'bat/LICENSE-MIT'];
const blob = data => createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');

// Recipe names describe provenance, not checkout locations. Match and return
// physical paths so a second copy under the crate cannot stand in for bat.
const sourcePath = name => name.startsWith('bat/') ? `vendor/${name}` : `${grammars}/${name}`;
const gitId = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const unsafePart = part => !part || /[. ]$|[\x00-\x1f\\:*?"<>|]/.test(part);

// Check the source records before any checkout can be initialized. Rust owns
// the separate patch schedule, image checks and recipe identity.
function validateRecords(recipe, key, width) {
  const rows = recipe[key];
  if (!Array.isArray(rows) || !rows.length) throw new Error(`Expected a nonempty grammar recipe ${key} array`);
  for (const [index, row] of rows.entries()) {
    const label = `Grammar recipe ${key}[${index}]`;
    if (!Array.isArray(row) || row.length !== width) throw new Error(`${label}: expected ${width} fields`);
    const [path, oid, digest] = row;
    if (typeof path !== 'string' || !path.trim()) throw new Error(`${label}: expected a nonempty path`);
    if (path.split('/').some(part => unsafePart(part) || part.toLowerCase() === '.git')) {
      throw new Error(`${label}: Unsafe grammar path: ${path}`);
    }
    if (!gitId(oid)) throw new Error(`${label}: invalid Git ID for ${path}`);
    if (width === 3 && (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest))) {
      throw new Error(`${label}: invalid SHA-256 for ${path}`);
    }
  }
}

function recipeAt(root) {
  if (!lstatSync(root).isDirectory()) throw new Error(`Expected a real project directory: ${root}`);
  const path = `${grammars}/recipe.json`;
  if (!entry(root, path).isFile()) throw new Error('Expected grammar recipe.json');
  const recipe = JSON.parse(readFileSync(join(root, path), 'utf8'));
  if (recipe?.schema !== 1) throw new Error('Expected grammar recipe schema 1');
  if (!gitId(recipe.bat)) throw new Error('Invalid grammar recipe bat Git ID');
  validateRecords(recipe, 'modules', 2);
  validateRecords(recipe, 'inputs', 3);
  return recipe;
}

// Use the same component ordering as Rust paths, not locale or directory order.
const order = (a, b) => Buffer.compare(Buffer.from(a.replaceAll('/', '\0')), Buffer.from(b.replaceAll('/', '\0')));

export function entry(root, relative, allowMissing = false) {
  let path = root, info;
  for (const part of relative.split('/')) {
    if (unsafePart(part)) throw new Error(`Unsafe grammar path: ${relative}`);
    path = join(path, part);
    info = lstatSync(path, { throwIfNoEntry: false });
    if (!info) {
      if (allowMissing) return undefined;
      if (relative.startsWith(`${grammars}/patches/`)) {
        throw new Error(`Missing ${relative}; restore the declared local patch or review its removal and generate a new draft`);
      }
      if (relative.startsWith(`${grammars}/`)) {
        throw new Error(`Missing ${relative}; restore the reviewed project file from version control`);
      }
      throw new Error(`Missing ${relative}; provision the pinned grammar sources`);
    }
    if (info.isSymbolicLink()) throw new Error(`Unexpected link: ${relative}`);
  }
  return info;
}

// Scan actual grammar and patch classes before projecting the snapshot. Copying
// only named files would turn an undeclared patch into a clean-looking build.
function discovered(root, dirs) {
  const paths = [];
  function walk(dir) {
    for (const item of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = `${dir}/${item.name}`;
      if (item.isSymbolicLink()) throw new Error(`Unexpected link: ${path}`);
      if (item.isDirectory()) {
        // Match the Rust inventory: nested target directories can still contain inputs.
        if (item.name !== '.git' && path !== `${grammars}/target`) walk(path);
      } else if (/\.(?:sublime-syntax|patch)$/i.test(path)) {
        if (dir === `${location}/assets/patches` && path.endsWith('.tmTheme.patch')) continue;
        if (!item.isFile()) throw new Error(`Not a regular grammar input: ${path}`);
        paths.push(path);
      }
    }
  }
  for (const dir of dirs) {
    if (!entry(root, dir).isDirectory()) throw new Error(`Expected directory: ${dir}`);
    walk(dir);
  }
  return paths;
}

const localPatch = path => /^patches\/[^/]+\.patch$/.test(path);

function selection(paths) {
  const seen = new Map();
  for (const path of paths) {
    const syntax = path.startsWith('bat/assets/syntaxes/') && (path.endsWith('.sublime-syntax') || /\/(?:license|notice)(?:\.[^/]+)?$/i.test(path));
    const patch = path === compatibility || localPatch(path) || /^bat\/assets\/patches\/[^/]+\.sublime-syntax\.patch$/.test(path);
    if (!patch && !noticesAtRoot.includes(path) && !syntax) {
      throw new Error(`Unexpected grammar input: ${path}`);
    }
    if (path.split('/').some(part => part.toLowerCase() === '.git')) throw new Error(`Unsafe grammar path: ${path}`);
    const file = sourcePath(path), folded = file.toLowerCase();
    if (seen.has(folded)) throw new Error(`Duplicate grammar input: ${path}`);
    seen.set(folded, file);
  }
  return seen;
}

function files(root, paths, upstream = root) {
  const seen = selection(paths);
  for (const file of seen.values()) {
    if (!entry(file.startsWith('vendor/') ? upstream : root, file).isFile()) throw new Error(`Not a regular input: ${file}`);
  }
  // A cache has its own exhaustive inventory check, including non-grammar files.
  const dirs = upstream === root ? [grammars, `${location}/assets/syntaxes`, `${location}/assets/patches`] : [grammars];
  for (const path of discovered(root, dirs)) {
    if (seen.get(path.toLowerCase()) !== path) throw new Error(`Unexpected grammar input: ${path}`);
  }
  return paths;
}

function git(cwd, ...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('GIT_')));
  // Git for Windows accepts /dev/null, but rejects Node's Windows device path for global config.
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: (process.env.GIT_ALLOW_PROTOCOL ?? 'https').split(':').includes('https') ? 'https' : '' });
  return execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.hooksPath=/dev/null',
    '-c', 'submodule.recurse=false', ...args], { cwd, env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

function tree(root, ...paths) {
  return git(root, 'ls-tree', '-rz', 'HEAD', '--', ...paths).split('\0').filter(Boolean).map(line => {
    const tab = line.indexOf('\t'), path = line.slice(tab + 1);
    const [mode, , oid] = line.slice(0, tab).split(' ');
    return { mode, path, oid };
  });
}

function checkout(parent, links, acquire) {
  const missing = [];
  for (const [path, revision] of links) {
    const info = entry(parent, path, true);
    if (!info || (info.isDirectory() && readdirSync(join(parent, path)).length === 0)) {
      missing.push(path);
    } else if (!info.isDirectory() || !entry(parent, `${path}/.git`, true) ||
               git(join(parent, path), 'rev-parse', 'HEAD').trim() !== revision) {
      throw new Error(`Expected ${path} at ${revision}; preserve local edits and restore the pinned checkout`);
    }
  }
  if (!missing.length) return;
  if (!acquire) throw new Error(`Missing ${missing[0]}; run node ${grammars}/cli.mjs provision`);
  // Never move an existing checkout, recurse into themes or invoke an upstream update command.
  git(parent, 'submodule', 'update', '--init', '--checkout', '--jobs', '1', '--depth', '1', '--', ...missing);
  checkout(parent, links, false);
}

function registeredPin(project, requiredPin) {
  if (!entry(project, '.gitmodules', true)?.isFile()) {
    throw new Error('Expected .gitmodules in the project root; restore it from version control or use a full project checkout');
  }
  // Git separates each key from its value with the first LF and terminates
  // the record with NUL. Quoted whitespace and further LFs belong to the value.
  const records = git(project, 'config', '--file', '.gitmodules', '--null', '--list');
  const module = `submodule.${location}`;
  const paths = [], urls = [];
  for (const record of records.split('\0')) {
    const separator = record.indexOf('\n');
    const key = separator < 0 ? record : record.slice(0, separator);
    const value = separator < 0 ? undefined : record.slice(separator + 1);
    if (key === `${module}.url`) urls.push(value);
    if (key === `${module}.path`) paths.push(value);
    else if (key.startsWith('submodule.') && key.endsWith('.path') && value === location) {
      throw new Error(`Check .gitmodules: ${key} also claims ${location}`);
    }
  }
  const link = git(project, 'ls-files', '--stage', '-z', '--', location);
  const pin = /^160000 ([a-f0-9]{40}) 0\t([^\0]+)\0$/.exec(link);
  if (urls.length !== 1 || urls[0] !== repository || paths.length !== 1 || paths[0] !== location || !pin || pin[2] !== location) {
    throw new Error(`Check .gitmodules and the pinned ${location} gitlink`);
  }
  if (requiredPin && pin[1] !== requiredPin) {
    throw new Error(`Grammar recipe bat ${requiredPin} differs from the ${location} gitlink ${pin[1]}`);
  }
  return pin[1];
}

export function verifyRegistration(project) {
  const recipe = invokedRecipe(project);
  registeredPin(project, recipe.bat);
  const selected = selection(recipe.inputs.map(([path]) => path));
  return { recipe, upstream: [...selected.values()].filter(file => file.startsWith('vendor/')) };
}

function inputRecord(path, data) {
  return [path, blob(data), createHash('sha256').update(data).digest('hex')];
}

// Hold the checked bytes until every input passes. Never copy an unchecked
// second read from the restore directory or accept stale project-local patches.
export function verifiedProjection(project, recipe, upstream) {
  const paths = recipe.inputs.map(([path]) => path);
  files(project, paths, upstream);
  const projection = new Map();
  for (const [path, oid, digest] of recipe.inputs) {
    const file = sourcePath(path), external = path.startsWith('bat/');
    const data = readFileSync(join(external ? upstream : project, file));
    const [, actual, sha256] = inputRecord(path, data);
    if (oid !== actual || digest !== sha256) throw new Error(`Grammar input mismatch: ${file}`);
    if (external) projection.set(file, data);
  }
  return projection;
}

// A Git-free local build needs the declared patches and compatibility files too.
// Reject changed bytes and undeclared inputs even when reusing a previous build.
export function verifiedSources(root) {
  const recipe = recipeAt(root);
  verifiedProjection(root, recipe, root);
  return { files: recipe.inputs.map(([path]) => sourcePath(path)), output: recipe.output };
}

// Derive pins and blobs from the actual superproject index and submodule trees.
// Nested URLs remain in bat's own .gitmodules. The recipe supplies the reviewed
// syntax notice paths and local patches; discovery can reject extras, not opt them in.
export function checkoutRecords(project, declared, acquire = false, requiredPin) {
  const bat = join(project, location), pin = registeredPin(project, requiredPin);
  checkout(project, [[location, pin]], acquire);
  const upstream = tree(bat, '.gitmodules', 'assets/syntaxes', 'assets/patches', 'LICENSE-MIT', 'LICENSE-APACHE', 'NOTICE');
  const modules = upstream.filter(file => file.mode === '160000').map(({ path, oid }) => [path, oid]);
  if (!modules.length || modules.some(([path]) => !path.startsWith('assets/syntaxes/'))) throw new Error('Expected bat syntax gitlinks');
  const config = upstream.find(file => file.path === '.gitmodules');
  if (!entry(bat, '.gitmodules', true)?.isFile() || blob(readFileSync(join(bat, '.gitmodules'))) !== config?.oid) {
    throw new Error('Restore bat/.gitmodules from the pinned revision before provisioning');
  }
  // `submodule update` reads gitlinks from the index, not from HEAD.
  if (git(bat, 'diff', '--cached', '--name-only', '--', '.gitmodules', 'assets/syntaxes')) {
    throw new Error('Staged bat syntax changes; preserve your work and use the pinned bat index');
  }
  checkout(bat, modules, acquire);
  const tracked = new Map(upstream.map(({ path, oid }) => [`bat/${path}`, oid]));
  for (const [dir] of modules) {
    for (const { path, oid } of tree(join(bat, dir))) tracked.set(`bat/${dir}/${path}`, oid);
  }
  const paths = [...tracked.keys()].filter(path => path.endsWith('.sublime-syntax') || path.endsWith('.sublime-syntax.patch'));
  paths.push(compatibility, ...noticesAtRoot, ...declared);
  const inputs = files(project, paths.sort(order)).map(path => {
    const record = inputRecord(path, readFileSync(join(project, sourcePath(path))));
    if (path.startsWith('bat/') && tracked.get(path) !== record[1]) throw new Error(`Changed ${path}; restore its original bytes`);
    return record;
  });
  return { bat: pin, modules, inputs };
}

// Check the invoked checkout, not the checkout Node may have reached by
// following an internal link while loading the command or this module.
function invokedRecipe(project) {
  for (const file of ['cli.mjs', 'sources.mjs']) {
    if (!entry(project, `${grammars}/${file}`).isFile()) throw new Error(`Expected a regular file: ${file}`);
  }
  return recipeAt(project);
}

// A checkout check follows the reviewed inputs. Authoring follows the ordered
// declarations instead, even when adding or retiring a local patch.
export function draftRecords(project) {
  const recipe = invokedRecipe(project);
  const notices = recipe.inputs.map(([name]) => name).filter(name =>
    name.startsWith('bat/assets/syntaxes/') && !name.endsWith('.sublime-syntax'));
  const patches = recipe.patches.map(([name]) => name).filter(localPatch);
  return checkoutRecords(project, [...notices, ...patches], false, recipe.bat);
}

export function verifyCheckout(project, acquire = false) {
  const recipe = invokedRecipe(project);
  const paths = recipe.inputs.map(([path]) => path);
  if (acquire) selection(paths);
  const declared = paths.filter(path =>
    localPatch(path) || (path.startsWith('bat/assets/syntaxes/') && !path.endsWith('.sublime-syntax')));
  const actual = checkoutRecords(project, declared, acquire, recipe.bat);
  for (const key of ['modules', 'inputs']) {
    const count = Math.max(recipe[key].length, actual[key].length);
    for (let i = 0; i < count; i++) {
      const expected = recipe[key][i], found = actual[key][i];
      if (expected && found && expected.every((value, j) => value === found[j])) continue;
      throw new Error(`Grammar ${key}[${i}] mismatch: recipe ${JSON.stringify(expected) ?? '<absent>'}, checkout ${JSON.stringify(found) ?? '<absent>'}; check the pinned recipe`);
    }
  }
  return actual;
}
