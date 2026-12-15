import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadCatalogue } from '../../../tests/fixtures/tool-adapters/aft/read/catalogue.ts';
import { runSession } from './session.mjs';
import { runAftTool } from '../aft-inputs.mjs';

await runAftTool('read', async ({executable, modules, bundle}) => {
  const catalogue = loadCatalogue();
  const failures = [];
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
    return {expected:catalogue.contracts.size, executedIds, failures};
  } finally {
    process.chdir(start);
    rmSync(work, { recursive: true, force: true });
  }
});
