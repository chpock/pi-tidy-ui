import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadCatalogue } from '../../../tests/fixtures/tool-adapters/aft/edit/catalogue.ts';
import { runSession } from './session.mjs';
import { runAftTool } from '../aft-inputs.mjs';

await runAftTool('edit', async ({executable, modules, bundle}) => {
  const {contracts, sessions} = loadCatalogue();
  const start = process.cwd();
  const parent = realpathSync(tmpdir());
  assert.doesNotMatch(parent, /^\/(?:var\/)?tmp(?:\/|$)/, 'Set TMPDIR to a private work area outside system temp paths for backup scenarios');
  const work = mkdtempSync(resolve(parent, 'aft-edit-'));
  try {
    process.chdir(work);
    for (const key of Object.keys(process.env)) delete process.env[key];
    // AFT skips backups beneath its temporary directory. Keep the projects outside it.
    const scratch = mkdtempSync(resolve(work, 'tmp-'));
    Object.assign(process.env, { HOME: work, TMPDIR: scratch, SHELL: '/bin/sh', PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' });
    symlinkSync(modules, 'node_modules', 'dir');
    writeFileSync('adapter.mjs', Buffer.concat([bundle, Buffer.from('\nexport { registerHoistedTools, buildConfigTierConfigureParams };\n')]));
    writeFileSync('sdk.mjs', "export { validateToolArguments } from '@earendil-works/pi-ai';\n");
    const adapter = await import(pathToFileURL(resolve('adapter.mjs')));
    const sdk = await import(pathToFileURL(resolve('sdk.mjs')));
    const executedIds = [], failures = [];
    for (const [name, rows] of sessions) {
      process.env.HOME = mkdtempSync(resolve(work, 'home-'));
      const before = executedIds.length;
      try {
        await runSession({ executable, adapter, sdk, rows, root: resolve(work, name), failures, executedIds });
      } catch (error) {
        failures.push({session:name, phase:'runner', message:error.message});
      }
      console.log(`${name}: ${executedIds.length - before}/${rows.length} contracts attempted`);
    }
    return {expected:contracts.size, executedIds, failures};
  } finally {
    process.chdir(start);
    rmSync(work, { recursive: true, force: true });
  }
});
