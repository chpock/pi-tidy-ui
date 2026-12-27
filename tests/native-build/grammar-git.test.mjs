import '../../scripts/test/native-build/native-guard.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { childEnv } from '../../scripts/test/context.mjs';
import { readNativeInputs } from '../../scripts/test/native-build/prepare-native.mjs';
import { grammarCheckout, grammars } from '../harness/native-harness/grammar-checkout.mjs';

test('grammar registration reads the real gitlink without caller Git configuration or a Windows device path', t => {
  const inputs = readNativeInputs(process.env.TIDY_NATIVE_TEST_INPUTS);
  const root = mkdtempSync(join(process.env.TIDY_NATIVE_TEST_ENVIRONMENT, 'grammar-git-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = join(root, 'checkout');
  mkdirSync(checkout);
  const env = childEnv(join(root, 'caller'), { GIT_ALLOW_PROTOCOL: '' }, inputs);
  const options = { cwd: checkout, env, encoding: 'utf8', timeout: 10000 };
  execFileSync(inputs.tools.git, ['init', '-q'], options);
  grammarCheckout({ checkout, env });

  const poison = '[invalid config\n';
  const global = join(env.HOME, '.gitconfig');
  writeFileSync(global, poison);
  env.GIT_CONFIG_GLOBAL = global;
  const control = spawnSync(inputs.tools.git, ['config', '--file', '.gitmodules', '--null', '--list'], options);
  assert.match(control.stderr, /bad config line 1.*\.gitconfig/);
  assert.notEqual(control.status, 0);

  // Windows runs the actual CLI unmodified. On POSIX the Windows device name
  // can be an ordinary file. Make misuse observable without replacing Git.
  const args = [];
  if (process.platform !== 'win32') {
    const device = String.raw`\\.\nul`;
    writeFileSync(join(checkout, device), poison);
    const preload = `import os from 'node:os'; import { syncBuiltinESMExports } from 'node:module';
      Object.defineProperty(os, 'devNull', { value: ${JSON.stringify(device)} }); syncBuiltinESMExports();`;
    args.push('--import', `data:text/javascript,${encodeURIComponent(preload)}`);
  }
  const result = spawnSync(inputs.node.path, [...args, join(grammars, 'cli.mjs'), 'registration'], options);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(global, 'utf8'), poison, 'registration must not repair the caller’s Git configuration');
});
