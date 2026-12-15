import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {closeSync, createReadStream, createWriteStream, mkdirSync, openSync, realpathSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {AFT_ADAPTER, AFT_ENGINE, AFT_NODE, AftInputError, isNpmVersion, loadAftBaseline, readJSON, requireAdapterRecord, validateAftSelection} from './aft-inputs.mjs';
import {loadCatalogue as loadRead} from '../fixtures/tool-adapters/aft/read/catalogue.ts';
import {loadCatalogue as loadEdit} from '../fixtures/tool-adapters/aft/edit/catalogue.ts';
import {childEnv, validateHost} from '../../scripts/test/context.mjs';
import {readNpmMetadata} from '../../scripts/test/npm-metadata.mjs';
import {dependencyIdentity, prepare, snapshotIdentity, sourceIdentity} from '../../scripts/test/prepare.mjs';

const registry = 'https://registry.npmjs.org/';
const catalogues = {read:loadRead, edit:loadEdit};
const archiveLimit = 256 * 1024 * 1024;
async function digestFile(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}
const inputsFile = output => join(output, 'pi/inputs.json');
const selectionFile = output => join(output, 'selection.json');

class AcquisitionError extends AftInputError {}

async function acquireInputs(name, version, output) {
  try {
    return await acquireAftArchive(name, version, output);
  } catch (error) {
    throw new AcquisitionError(error instanceof AftInputError ? error.message : `Couldn't acquire exact package: ${name}`);
  }
}

function jobSelection(plan) {
  const {mode, pi, aft, node} = plan?.aftContracts ?? {};
  const baseline = loadAftBaseline();
  const supported = ['ordinary','nightly','extension-release'].includes(plan?.kind);
  if (process.platform !== 'linux' || process.arch !== 'x64' || process.getuid() === 0 || process.version !== `v${AFT_NODE}` ||
      !supported || typeof plan.sourceRef !== 'string' || !/^[a-f0-9]{40}$/.test(plan.sourceRef) || /^0+$/.test(plan.sourceRef) ||
      plan.requiredBranches?.aftContracts !== true ||
      node !== AFT_NODE || !isNpmVersion(pi) || !isNpmVersion(aft) ||
      (plan.kind === 'nightly' ? mode !== 'compatibility' || pi !== plan.piSelection?.latest : mode !== 'baseline' || pi !== baseline.pi || aft !== baseline.aft)) {
    throw new AftInputError('Invalid AFT contracts job plan or Linux x64 / Node reference runtime');
  }
  return {mode, pi, aft};
}

export async function acquireAftArchive(name, version, output, fetcher = fetch) {
  if (![AFT_ADAPTER,AFT_ENGINE].includes(name) || !isNpmVersion(version)) throw new AftInputError('Expected an exact AFT package identity');
  const record = await readNpmMetadata(`${registry}${name.replace('/', '%2F')}/${version}`, `${name} exact metadata`, {fetcher, redirect:'error'});
  const basename = name.split('/')[1];
  const url = `${registry}${name}/-/${basename}-${version}.tgz`;
  const integrity = record?.dist?.integrity;
  if (record?.name !== name || record.version !== version || record.dist?.tarball !== url ||
      typeof integrity !== 'string' || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity)) {
    throw new AftInputError(`Invalid exact npm archive declaration: ${name}`);
  }
  if (name === AFT_ADAPTER) requireAdapterRecord(record, version, 'Exact AFT archive metadata');
  else requireEngineRecord(record, version);
  const response = await fetcher(url, {redirect:'error', signal:AbortSignal.timeout(120_000)});
  if (!response.ok || !response.body) throw new AftInputError(`AFT archive transfer failed: ${name}, HTTP ${response.status}`);
  const archive = join(output, `${basename}.tgz`), hash = createHash('sha512');
  let size = 0;
  await pipeline(response.body, new Transform({transform(bytes, _, done) {
    size += bytes.length;
    if (size > archiveLimit) return done(new AftInputError('AFT archive exceeds the input limit'));
    hash.update(bytes);
    done(null, bytes);
  }}), createWriteStream(archive, {flags:'wx'}));
  if (`sha512-${hash.digest('base64')}` !== integrity) throw new AftInputError(`AFT archive integrity mismatch: ${name}`);
  return {archive, integrity};
}

function requireEngineRecord(record, version) {
  if (record?.name !== AFT_ENGINE || record.version !== version || record.bin?.aft !== 'bin/aft' ||
      !isDeepStrictEqual(record.os, ['linux']) || !isDeepStrictEqual(record.cpu, ['x64'])) {
    throw new AftInputError('Unexpected AFT Linux x64 package identity or binary declaration');
  }
}

function extractMember(inputs, env, archive, member, target, mode) {
  // Extract bytes, not archive paths, symlinks or permissions, into fixed destinations.
  const file = openSync(target, 'wx', mode);
  try {
    const child = spawnSync(inputs.tools.tar, ['-xOzf', archive, `package/${member}`], {
      env, stdio:['ignore',file,'pipe'], timeout:30_000, maxBuffer:4096,
    });
    if (child.status !== 0) throw new AftInputError(`AFT archive extraction failed: ${member}`);
  } finally {
    closeSync(file);
  }
}

async function prepareContracts(plan, output, chosen) {
  mkdirSync(output, {mode:0o700});
  const inputs = await prepare({output:join(output, 'pi'), 'pi-version':chosen.pi});
  if (inputs.source.commit !== plan.sourceRef) throw new AftInputError('AFT preparation source differs from the planned checkout');
  const env = childEnv(join(inputs.preparation, 'environment'), {}, inputs);
  const adapter = await acquireInputs(AFT_ADAPTER, chosen.aft, output);
  const engine = await acquireInputs(AFT_ENGINE, chosen.aft, output);
  const pkg = join(output, 'adapter'), executable = join(output, 'aft');
  mkdirSync(join(pkg, 'dist'), {recursive:true});
  extractMember(inputs, env, adapter.archive, 'package.json', join(pkg, 'package.json'), 0o600);
  requireAdapterRecord(readJSON(join(pkg, 'package.json')), chosen.aft, 'AFT archive manifest');
  extractMember(inputs, env, engine.archive, 'package.json', join(output, 'engine.json'), 0o600);
  requireEngineRecord(readJSON(join(output, 'engine.json')), chosen.aft);
  const bundle = join(pkg, 'dist/index.js');
  extractMember(inputs, env, adapter.archive, 'dist/index.js', bundle, 0o600);
  extractMember(inputs, env, engine.archive, 'bin/aft', executable, 0o700);
  const identity = {engine:await digestFile(executable), adapter:await digestFile(bundle)};
  const selection = validateAftSelection({...chosen, identity});
  const packages = {[AFT_ADAPTER]:adapter.integrity, [AFT_ENGINE]:engine.integrity};
  writeFileSync(selectionFile(output), JSON.stringify(selection) + '\n', {mode:0o600, flags:'wx'});
  console.log(JSON.stringify({phase:'prepared', source:inputs.source.commit, tree:inputs.source.tree,
    node:inputs.node.version, ...selection, piLock:inputs.pi.lockSha256, piModules:inputs.install.modules, packages}));
}

export function assessAftRun(tool, summary, selection, status) {
  const {mode, pi, aft, identity} = selection;
  const expected = catalogues[tool]().contracts;
  const ids = summary?.executedIds;
  const complete = summary?.tool === tool && summary.mode === mode && isDeepStrictEqual(summary.actual, {pi, aft, identity}) &&
    summary.executed === expected.size && Array.isArray(ids) && ids.length === expected.size &&
    new Set(ids).size === expected.size && ids.every(id => expected.has(id));
  return {complete, passed:complete && summary.failed === 0 && summary.firstFailure === undefined && status === 0};
}

function completedSummary(child, tool) {
  try {
    const output = JSON.parse(child.stdout.trimEnd().split('\n').at(-1));
    return output?.tool === tool ? output : undefined;
  } catch {
    // Missing or malformed output is a failed runner, even with an exit of zero.
    return undefined;
  }
}

function failedPhase(child, summary, complete) {
  if (child.stderr?.startsWith('bwrap:')) return 'isolation';
  if (summary?.firstFailure?.phase === 'input') return 'input';
  if (complete && summary.failed > 0 && summary.firstFailure?.phase !== 'runner') return 'contracts';
  return 'runner';
}

function executeContracts(plan, output, chosen) {
  const selection = validateAftSelection(readJSON(selectionFile(output)));
  if (selection.mode !== chosen.mode || selection.pi !== chosen.pi || selection.aft !== chosen.aft) throw new AftInputError('AFT prepared selection differs from CI plan');
  const inputs = readJSON(inputsFile(output));
  validateHost(inputs);
  const env = childEnv(join(inputs.preparation, 'environment'), {PATH:'/usr/bin:/bin'}, inputs);
  const source = sourceIdentity(inputs.source.root, inputs.tools, env);
  if (source.commit !== plan.sourceRef || source.tree !== inputs.source.tree || snapshotIdentity(inputs.pi.root, source.files).tree !== source.tree) {
    throw new AftInputError('AFT prepared sources differ from the selected checkout');
  }
  const modules = join(inputs.pi.root, 'node_modules');
  if (inputs.pi.version !== chosen.pi || dependencyIdentity(modules) !== inputs.install.modules) throw new AftInputError('AFT prepared Pi dependency graph changed');
  let ok = true;
  for (const tool of Object.keys(catalogues)) {
    const isolated = join(inputs.pi.root, `tests/integration/aft-${tool}/isolated.sh`);
    const run = (args, timeout) => spawnSync(inputs.tools.bash, [isolated, ...args], {
      env, encoding:'utf8', timeout, maxBuffer:256 * 1024, stdio:['ignore','pipe','pipe'], cwd:inputs.pi.root,
    });
    const checks = run(['--checks', inputs.node.path], 10_000);
    console.log(JSON.stringify({tool, phase:checks.status === 0 ? 'checks' : failedPhase(checks), checks:checks.status === 0}));
    const producer = run([inputs.node.path, join(output, 'aft'), join(output, 'adapter'), modules, JSON.stringify(selection)], 120_000);
    const summary = completedSummary(producer, tool);
    const {complete, passed} = assessAftRun(tool, summary, selection, producer.status);
    console.log(JSON.stringify({tool, mode:summary?.mode, phase:passed ? 'contracts' : failedPhase(producer, summary, complete),
      complete, passed, status:producer.status, actual:summary?.actual, executed:summary?.executed,
      executedIds:summary?.executedIds, failed:summary?.failed, firstFailure:summary?.firstFailure}));
    if (!passed || checks.status !== 0) ok = false;
  }
  if (!ok) process.exitCode = 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, directory, ...rest] = process.argv.slice(2);
  if (!['prepare','run'].includes(command) || !directory || rest.length) throw new Error('Expected prepare or run, an AFT input directory, and CI_PLAN');
  const plan = JSON.parse(process.env.CI_PLAN ?? 'null'), output = resolve(directory);
  try {
    const chosen = jobSelection(plan);
    if (command === 'prepare') await prepareContracts(plan, output, chosen);
    else executeContracts(plan, output, chosen);
  } catch (error) {
    const phase = error instanceof AcquisitionError ? 'acquisition' : command === 'prepare' ? 'preparation' : 'setup';
    const reason = error instanceof AftInputError ? error.message : 'Could not prepare or validate AFT contract inputs';
    console.error(JSON.stringify({phase, reason}));
    process.exitCode = 1;
  }
}
