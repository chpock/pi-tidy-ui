import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadCatalogue } from '../../../tests/fixtures/tool-adapters/aft/edit/catalogue.ts';
import { runSession } from './session.mjs';

assert.ok(process.platform === 'linux' && process.getuid() !== 0, 'Use an unprivileged isolated Linux account');
assert.equal(process.argv.length, 5, 'Expected AFT executable, aft-pi package and prepared node_modules');
const [executable, pkg, modules] = process.argv.slice(2).map(path => realpathSync(path));
const metadata = path => JSON.parse(readFileSync(resolve(path, 'package.json'), 'utf8'));
const aft = metadata(pkg);
assert.equal(aft.name, '@cortexkit/aft-pi');
const pi = metadata(resolve(modules, '@earendil-works/pi-coding-agent')).version;
assert.equal(metadata(resolve(modules, '@earendil-works/pi-ai')).version, pi);
const { baseline, contracts, synthetic, sessions } = loadCatalogue();
const start = process.cwd();
const parent = realpathSync(tmpdir());
assert.doesNotMatch(parent, /^\/(?:var\/)?tmp(?:\/|$)/, 'Set TMPDIR to a private work area outside system temp paths for backup scenarios');
const work = mkdtempSync(resolve(parent, 'aft-edit-'));
try {
  process.chdir(work);
  for (const key of Object.keys(process.env)) delete process.env[key];
  // AFT intentionally skips backups beneath its temporary directory. Keep test projects outside it.
  const scratch = mkdtempSync(resolve(work, 'tmp-'));
  Object.assign(process.env, { HOME: work, TMPDIR: scratch, SHELL: '/bin/sh', PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' });
  const version = execFileSync(executable, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim();
  assert.equal(version, `aft ${aft.version}`);
  const bundle = readFileSync(resolve(pkg, 'dist/index.js'));
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const actual = { aft: aft.version, pi };
  const drift = { aft: baseline.aft !== actual.aft, pi: baseline.pi !== pi };
  console.log(JSON.stringify({ baseline, actual, drift, engine: sha(readFileSync(executable)), adapter: sha(bundle) }));
  symlinkSync(modules, 'node_modules', 'dir');
  // Use the actual registration and SDK validation, without starting a user's Pi or installing the extension.
  writeFileSync('adapter.mjs', Buffer.concat([bundle, Buffer.from('\nexport { registerHoistedTools, buildConfigTierConfigureParams };\n')]));
  writeFileSync('sdk.mjs', "export { validateToolArguments } from '@earendil-works/pi-ai';\n");
  const adapter = await import(pathToFileURL(resolve('adapter.mjs')));
  const sdk = await import(pathToFileURL(resolve('sdk.mjs')));
  const failures = [];
  const diskFailures = [];
  let executed = 0;
  for (const [name, rows] of sessions) {
    process.env.HOME = mkdtempSync(resolve(work, 'home-'));
    const diskMatches = await runSession({ executable, adapter, sdk, rows, root: resolve(work, name), failures });
    if (!diskMatches) diskFailures.push(name);
    executed += rows.length;
    console.log(`${name}: ${rows.length} scenarios`);
  }
  assert.equal(executed, contracts.size);
  console.log(JSON.stringify({ executed, failed: failures.length, diskFailures, synthetic: [...synthetic.keys()] }));
  if (failures.length || diskFailures.length) process.exitCode = 1;
} finally {
  process.chdir(start);
  rmSync(work, { recursive: true, force: true });
}
