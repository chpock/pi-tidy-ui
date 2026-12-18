import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync, realpathSync} from 'node:fs';
import {resolve} from 'node:path';
import {parseVersion} from '../../src/occipital/version.ts';

export const AFT_ADAPTER = '@cortexkit/aft-pi';
export const AFT_ENGINE = '@cortexkit/aft-linux-x64';
export const AFT_NODE = '22.19.0';
const PI_PACKAGES = ['@earendil-works/pi-coding-agent', '@earendil-works/pi-ai'];
export const readJSON = path => JSON.parse(readFileSync(path, 'utf8'));
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const isNpmVersion = value => Boolean(parseVersion(value)) && !value.includes('+');
const index = (tool, root) => readJSON(new URL(`tool-adapters/aft/${tool}/index.json`, root));
const isIdentity = identity => [identity?.engine, identity?.adapter].every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash));

export class AftInputError extends Error {}

export function loadAftBaseline(root = new URL('../fixtures/', import.meta.url)) {
  const {baseline: read, identity} = index('read', root);
  const {baseline: edit} = index('edit', root);
  if (!isNpmVersion(read?.pi) || !isNpmVersion(read?.aft) || edit?.pi !== read.pi || edit?.aft !== read.aft || !isIdentity(identity)) {
    throw new AftInputError('AFT Read/Edit catalogue baselines or baseline digests disagree or are invalid');
  }
  return {pi:read.pi, aft:read.aft, identity};
}

export function requireAdapterRecord(record, version, label) {
  if (!isNpmVersion(version) || record?.name !== AFT_ADAPTER || record.version !== version || record.optionalDependencies?.[AFT_ENGINE] !== version) {
    throw new AftInputError(`${label}: expected the exact AFT adapter and matching Linux x64 dependency`);
  }
}

export function validateAftSelection(selection) {
  const {mode, pi, aft, identity} = selection ?? {};
  if (!['baseline','compatibility'].includes(mode) || !isNpmVersion(pi) || !isNpmVersion(aft) || !isIdentity(identity)) {
    throw new AftInputError('Invalid AFT input selection');
  }
  if (mode === 'baseline') {
    const baseline = loadAftBaseline();
    if (pi !== baseline.pi || aft !== baseline.aft || identity.engine !== baseline.identity.engine || identity.adapter !== baseline.identity.adapter) {
      throw new AftInputError('AFT input selection differs from the reviewed baseline');
    }
  }
  return {mode, pi, aft, identity};
}

export function admitAftInputs(args, selected) {
  if (process.platform !== 'linux' || process.arch !== 'x64' || process.getuid() === 0) throw new AftInputError('Use an unprivileged isolated Linux x64 account');
  if (args.length !== 3) throw new AftInputError('Expected AFT executable, adapter package and prepared Pi node_modules');
  const selection = validateAftSelection(selected === undefined ? {mode:'baseline', ...loadAftBaseline()} : JSON.parse(selected));
  if (selected !== undefined && process.version !== `v${AFT_NODE}`) throw new AftInputError('Unexpected AFT contract Node runtime');
  const [executable, pkg, modules] = args.map(path => realpathSync(path));
  const aft = readJSON(resolve(pkg, 'package.json'));
  requireAdapterRecord(aft, selection.aft, 'AFT input version or package');
  for (const name of PI_PACKAGES) {
    const manifest = readJSON(resolve(modules, name, 'package.json'));
    if (manifest.name !== name || manifest.version !== selection.pi) throw new AftInputError(`Selected Pi package identity differs: ${name}`);
  }
  const bundle = readFileSync(resolve(pkg, 'dist/index.js'));
  const identity = {engine:sha256(readFileSync(executable)), adapter:sha256(bundle)};
  if (identity.engine !== selection.identity.engine || identity.adapter !== selection.identity.adapter) throw new AftInputError('AFT binary or adapter digest differs from expected input');
  let version;
  try {
    version = execFileSync(executable, ['--version'], {encoding:'utf8', timeout:10_000, maxBuffer:4096, stdio:['ignore','pipe','pipe']}).trim();
  } catch {
    throw new AftInputError('AFT binary version probe failed');
  }
  if (version !== `aft ${selection.aft}`) throw new AftInputError('AFT binary version differs from the selected adapter');
  return {mode:selection.mode, actual:{pi:selection.pi, aft:aft.version, identity}, executable, modules, bundle};
}

export async function runAftTool(tool, run) {
  let phase = 'input', admitted;
  try {
    admitted = admitAftInputs(process.argv.slice(2), process.env.TIDY_AFT_SELECTION);
    phase = 'runner';
    const {expected, executedIds, failures} = await run(admitted);
    const {mode, actual} = admitted;
    const first = failures[0];
    const firstFailure = first && {...first, message:String(first.message ?? '').slice(0, 300)};
    const executed = executedIds.length, failed = failures.length;
    console.log(JSON.stringify({tool, mode, actual, executed, executedIds, failed, firstFailure}));
    if (failed || executed !== expected) process.exitCode = 1;
  } catch (error) {
    const message = phase === 'input' && !(error instanceof AftInputError) ? 'Cannot read isolated AFT inputs' : String(error?.message ?? 'Runner failed').slice(0, 300);
    console.log(JSON.stringify({tool, mode:admitted?.mode, actual:admitted?.actual, executed:0, executedIds:[], failed:1,
      firstFailure:{phase, message}}));
    process.exitCode = 1;
  }
}
