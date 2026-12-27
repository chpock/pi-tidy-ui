import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const grammars = 'crates/grammars';
const bat = { name: 'bat', version: '979ba22628bc9d8171f2cffca2bd5c90c9fc0a9e' };
const twoFace = { name: 'two-face', version: '0.5.2+bat-0.26.1' };

function noticeInputs(recipe) {
  if (recipe?.schema !== 1 || recipe.bat !== bat.version || !Array.isArray(recipe.inputs)) {
    throw new Error('Invalid grammar notice recipe or bat revision');
  }
  const pairs = [];
  for (const row of recipe.inputs) {
    if (!Array.isArray(row) || row.length !== 3 || typeof row[0] !== 'string') throw new Error('Invalid grammar notice input');
    const [path, , digest] = row;
    if (/^(?:bat|compat)\/(?:LICENSE-APACHE|LICENSE-MIT|NOTICE)$/.test(path) ||
        (path.startsWith('bat/assets/syntaxes/') && /\/(?:license|notice)(?:\.[^/]+)?$/i.test(path))) {
      pairs.push([path, digest]);
    }
  }
  // The recipe and a file could disappear together. Independently pin the 3 bat,
  // 66 syntax and 2 compatibility notices as compact JSON [recipe path, SHA-256]
  // pairs in bytewise path order. Equal texts at different paths count separately.
  pairs.sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  if (sha256(JSON.stringify(pairs)) !== '8592d0a1686a0f26143063dcfbabe910aa91edeef635bb53676dc59ba5cfbb34') {
    throw new Error('Invalid grammar notice inventory; review the pinned paths and license texts');
  }
  return pairs;
}

async function grammarNotices(workspace, add) {
  // The application snapshot has neither the compiler modules nor a bat checkout.
  const { entry } = await import('../../crates/grammars/sources.mjs');
  const root = resolve(workspace, '../..');
  if (join(root, grammars) !== workspace) throw new Error(`Expected the ${grammars} project, got ${workspace}`);
  const file = 'scripts/release/notices/two-face-themes.json';
  async function bytes(path) {
    const info = entry(root, path, path === file);
    if (!info) throw new Error(`Missing ${path}; restore the reviewed project file from version control`);
    if (!info.isFile()) throw new Error(`Expected a regular grammar notice file: ${path}`);
    return readFile(join(root, path));
  }
  const inputs = noticeInputs(JSON.parse(await bytes(`${grammars}/recipe.json`)));
  // Pin the complete reviewed JSON so duplicate keys cannot disappear in parsing.
  const themes = await bytes(file);
  if (sha256(themes) !== 'c315498757b08cd05dcd39bad668c90ab8340a158244a64a9537faf1335eb609') {
    throw new Error(`Invalid grammar notice data: ${file}`);
  }
  for (const [path, digest] of inputs) {
    const local = path.startsWith('compat/');
    const physical = local ? `${grammars}/${path}` : `vendor/${path}`;
    const content = await bytes(physical);
    if (sha256(content) !== digest) throw new Error(`Grammar notice digest mismatch: ${physical}`);
    if (local) {
      const name = path.slice('compat/'.length);
      await add(twoFace, name, content, `two-face-${twoFace.version}/${name}`);
    } else {
      const source = path.slice('bat/'.length);
      await add(bat, source.replace(/^assets\//, ''), content, `bat-${bat.version}/${source}`);
    }
  }
  for (const [path, text] of Object.entries(JSON.parse(themes))) {
    await add(twoFace, path, Buffer.from(text), `two-face-${twoFace.version}/generated/acknowledgements_full.bin`);
  }
}

async function licenseFiles(root, relative = '') {
  const result = [];
  for (const entry of await readdir(join(root, relative), { withFileTypes: true })) {
    // Logical paths identify the same attribution on every platform.
    const path = posix.join(relative, entry.name);
    if (entry.isDirectory()) result.push(...await licenseFiles(root, path));
    else if (entry.isFile() && /^(?:licen[cs]e|copying|notice|unlicense)(?:$|[._-])/i.test(entry.name)) result.push(path);
  }
  return result.sort();
}

function noticeProject(metadata) {
  const { packages, workspace_root: workspace, resolve: graph, workspace_members: members } = metadata ?? {};
  // A registry dependency can have the same name as either local project.
  const projects = Array.isArray(packages) ? packages.filter(pkg => pkg?.source == null &&
    (pkg?.name === 'grammars' || pkg?.name === 'occipital')) : [];
  const [project] = projects;
  if (projects.length !== 1 || !project.version ||
      (graph !== undefined && (!graph?.root || graph.root !== project.id)) ||
      (members !== undefined && (!Array.isArray(members) || members.length !== 1 || members[0] !== project.id))) {
    throw new Error('Expected locked offline Cargo metadata for a standalone grammars or occipital project');
  }
  if (workspace !== undefined || project.name === 'grammars') {
    if (typeof workspace !== 'string' || !isAbsolute(workspace) || project.manifest_path !== join(workspace, 'Cargo.toml')) {
      throw new Error(`Expected the ${project.name} manifest at the Cargo project root`);
    }
  }
  return project;
}

/** Copies pinned-source texts, not a legal-compliance certification. The inventory
 * deliberately includes resolved build/target dependencies, even when not linked.
 * Missing source texts are explicit gaps; SPDX labels alone never invent notices.
 */
export async function prepareNotices({ metadata, output, supplements = [], grammarNotice }) {
  const project = noticeProject(metadata);
  const title = project.name === 'grammars' ? 'Grammar' : 'Occipital native';
  const inventory = [], gaps = [], sections = [Buffer.from(`${title} third-party source notices\n\nResolved Cargo inventory (including build/target dependencies); review against each final binary before publication.\n`)];
  // Keep the supplied document intact. Split only at framed headings and use
  // latin1 as a one-to-one byte representation: neither a prefix nor a change
  // in line endings is a duplicate. The source report still covers this graph.
  const shared = new Set(grammarNotice?.toString('latin1').split(/(?=\n===== \S+ \S+: [^\n]+ =====\n)/).slice(1));
  if (grammarNotice) sections.push(Buffer.from('\n'), grammarNotice);
  async function add(pkg, path, bytes, source) {
    if (!bytes.toString('utf8').trim()) throw new Error(`Empty notice: ${pkg.name}/${path}`);
    inventory.push({ name: pkg.name, version: pkg.version, path, source,
      sha256: sha256(bytes) });
    const section = Buffer.concat([Buffer.from(`\n===== ${pkg.name} ${pkg.version}: ${path} =====\n`), bytes, Buffer.from('\n')]);
    if (!shared.has(section.toString('latin1'))) sections.push(section);
  }
  const packages = [...metadata.packages].sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`, 'en'));
  for (const pkg of packages) {
    if (pkg === project) {
      if (pkg.name === 'grammars') {
        // Attribute compatibility licenses to two-face, not to the local crate.
        await grammarNotices(metadata.workspace_root, add);
      } else {
        await add(pkg, 'ported sRGB/Oklab MIT notice', await readFile(new URL('./notices/oklab-MIT.txt', import.meta.url)),
          '@earendil-works/pi-tui-1.0.0/dist/oklab.js');
      }
      continue;
    }
    const root = dirname(pkg.manifest_path);
    const files = await licenseFiles(root);
    // r-efi's README points to AUTHORS, which contains its licenses/copyrights.
    if (pkg.name === 'r-efi' && pkg.version === '5.3.0') files.push('AUTHORS');
    for (const file of files) await add(pkg, file, await readFile(join(root, file)), `${pkg.name}-${pkg.version}/${file}`);
    const supplied = supplements.filter(item => item.name === pkg.name && item.version === pkg.version);
    for (const item of supplied) {
      if (typeof item.source !== 'string' || !item.source.startsWith('https://')) throw new Error('Supplement requires an explicit upstream text URL');
      await add(pkg, item.label ?? 'upstream LICENSE', await readFile(item.file), item.source);
    }
    if (!files.length && !supplied.length) gaps.push(`${pkg.name} ${pkg.version}: no license/notice text in pinned crate (${pkg.manifest_path})`);
  }
  await mkdir(output);
  await writeFile(join(output, 'NOTICE'), Buffer.concat(sections));
  const report = { inventory, gaps };
  await writeFile(join(output, 'notice-sources.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [metadataPath, output, supplementsPath, ...extra] = process.argv.slice(2);
  if (!metadataPath || !output || extra.length) throw new Error('Usage: node scripts/release/native-notices.mjs CARGO-METADATA.json NEW-DIRECTORY [SUPPLEMENTS.json]');
  const report = await prepareNotices({ metadata: JSON.parse(await readFile(metadataPath, 'utf8')), output: resolve(output),
    supplements: supplementsPath ? JSON.parse(await readFile(supplementsPath, 'utf8')) : [] });
  if (report.gaps.length) { console.error(report.gaps.join('\n')); process.exitCode = 1; }
}
