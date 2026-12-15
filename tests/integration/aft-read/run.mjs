import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadCatalogue } from '../../../tests/fixtures/tool-adapters/aft/read/catalogue.ts';
import { runSession } from './session.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const metadata = path => JSON.parse(readFileSync(resolve(path, 'package.json'), 'utf8'));

async function main() {
  assert.ok(process.platform === 'linux' && process.getuid() !== 0, 'Use an unprivileged isolated Linux account');
  assert.equal(process.argv.length, 5, 'Expected AFT executable, aft-pi package and prepared Pi node_modules');
  const [executable, pkg, modules] = process.argv.slice(2).map(path => realpathSync(path));
  const aft = metadata(pkg);
  const pi = metadata(resolve(modules, '@earendil-works/pi-coding-agent')).version;
  const piAi = metadata(resolve(modules, '@earendil-works/pi-ai')).version;
  const catalogue = loadCatalogue();
  const bundle = readFileSync(resolve(pkg, 'dist/index.js'));
  const identity = { engine: sha256(readFileSync(executable)), adapter: sha256(bundle) };
  const actual = { aft: aft.version, pi, piAi, identity };
  const failures = [];
  if (aft.name !== '@cortexkit/aft-pi') failures.push(`unexpected AFT package ${aft.name}`);
  if (pi !== piAi) failures.push(`Pi package versions disagree: coding-agent=${pi}, pi-ai=${piAi}`);
  if (aft.version !== catalogue.baseline.aft) failures.push(`AFT version drift: expected ${catalogue.baseline.aft}, received ${aft.version}`);
  if (pi !== catalogue.baseline.pi) failures.push(`Pi version drift: expected ${catalogue.baseline.pi}, received ${pi}`);
  if (identity.engine !== catalogue.identity.engine) failures.push('AFT binary identity differs from the captured baseline');
  if (identity.adapter !== catalogue.identity.adapter) failures.push('AFT bundle identity differs from the captured baseline');
  try {
    const version = execFileSync(executable, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim();
    if (version !== `aft ${aft.version}`) failures.push(`binary/package version mismatch: ${version}`);
  } catch (error) {
    failures.push(`AFT version probe failed: ${error.message}`);
  }
  if (failures.length) {
    console.log(JSON.stringify({ baseline: catalogue.baseline, actual, executed: 0, executedIds: [], failed: failures.length, failures }));
    process.exitCode = 1;
    return;
  }

  const start = process.cwd();
  const parent = realpathSync(tmpdir());
  assert.doesNotMatch(parent, /^\/(?:var\/)?tmp(?:\/|$)/u, 'Set TMPDIR to a private work area outside system temporary paths');
  const work = mkdtempSync(resolve(parent, 'aft-read-'));
  try {
    process.chdir(work);
    for (const key of Object.keys(process.env)) delete process.env[key];
    const scratch = mkdtempSync(resolve(work, 'tmp-'));
    Object.assign(process.env, { HOME: work, TMPDIR: scratch, SHELL: '/bin/sh', PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' });
    symlinkSync(modules, 'node_modules', 'dir');
    writeFileSync('adapter.mjs', Buffer.concat([bundle, Buffer.from('\nexport { registerHoistedTools, buildConfigTierConfigureParams, piHashlineEffective };\n')]));
    writeFileSync('sdk.mjs', "export { validateToolArguments } from '@earendil-works/pi-ai';\n");
    const adapter = await import(pathToFileURL(resolve(work, 'adapter.mjs')));
    const sdk = await import(pathToFileURL(resolve(work, 'sdk.mjs')));
    const executedIds = [];

    for (const mode of ['default', 'hashline']) {
      const rows = [...catalogue.contracts.values()].filter(row => row.mode === mode);
      const root = resolve(work, mode, 'project');
      const home = resolve(work, mode);
      try {
        const outcome = await runSession({ executable, adapter, sdk, rows, mode, root, home });
        executedIds.push(...outcome.executedIds);
        failures.push(...outcome.failures);
        console.log(`${mode}: ${outcome.executedIds.length}/${outcome.expected} contracts executed`);
      } catch (error) {
        failures.push({ mode, phase: 'runner', message: error.message });
      }
    }
    console.log(JSON.stringify({
      baseline: catalogue.baseline,
      actual,
      executed: executedIds.length,
      executedIds,
      failed: failures.length,
      failures,
    }));
    if (failures.length || executedIds.length !== catalogue.contracts.size) process.exitCode = 1;
  } finally {
    process.chdir(start);
    rmSync(work, { recursive: true, force: true });
  }
}

await main();
