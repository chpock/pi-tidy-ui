import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { readInputs, childEnv } from '../../../scripts/test/context.mjs';
import { PiTerminal, assertFits } from '../../fixtures/terminal/terminal-harness.mjs';
import { editorPaint } from '../../fixtures/presentation/editor-paint.ts';
import * as native from '@earendil-works/pi-tui';
import xterm from '@xterm/headless';

const inputs = readInputs();

test('terminal harness import registers no CLI tests', t => {
  const root = mkdtempSync(join(tmpdir(), 'tidy-harness-import-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = spawnSync(inputs.node.path, ['--input-type=module', '-e',
    `await import(${JSON.stringify(new URL('../../fixtures/terminal/terminal-harness.mjs', import.meta.url).href)}); console.log('HARNESS_IMPORTED');`],
  { cwd: inputs.pi.root, env: childEnv(root), encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'HARNESS_IMPORTED\n', 'import must not register or execute the broad terminal suite');
});

test('independent terminal harness instances cannot reuse evidence at the same clock reading', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const first = await import('../../fixtures/terminal/terminal-harness.mjs?first');
  const next = await import('../../fixtures/terminal/terminal-harness.mjs?next');
  assert.notEqual(first.artifacts, next.artifacts);
});

test('a missing component dump cannot reuse another observation with the same label', async t => {
  const output = mkdtempSync(join(tmpdir(), 'tidy-dump-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const terminal = Object.assign(Object.create(PiTerminal.prototype), {
    output, captureCompleteScreen(_name, dump) { return dump; },
    async command() { /* Input completed but did not publish a new result. */ },
  });
  writeFileSync(join(output, 'replay.json'), JSON.stringify({ session: 'old-session' }));
  await assert.rejects(terminal.capture('replay'), /Duplicate component capture: replay/);
  await assert.rejects(terminal.capture('fresh'), { code: 'ENOENT' });
  assert.equal(terminal.session, undefined);
});

test('terminal harness preserves real cell-width checks', async () => {
  await assertFits(['plain', '\x1b[31m界é\x1b[0m'], 8);
  await assert.rejects(assertFits(['123456789'], 8), /must not wrap/);
  await assert.rejects(assertFits(['one\ntwo'], 8), /line break/);
});

test('terminal harness cleans its owned home when required profile setup fails', () => {
  let home;
  const failure = new Error('required profile missing');
  assert.throws(() => new PiTerminal('harness-missing-profile', { profileFactory({ homeDir }) {
    home = homeDir;
    throw failure;
  } }), error => error === failure);
  assert.ok(home);
  assert.equal(existsSync(home), false);
});

test('syntax terminal missing native input fails instead of silently skipping', t => {
  const root = mkdtempSync(join(tmpdir(), 'tidy-syntax-missing-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'inputs.json');
  writeFileSync(path, JSON.stringify({ ...inputs, native: undefined }));
  const result = spawnSync(inputs.node.path, ['--expose-gc', '--import', pathToFileURL(join(inputs.pi.root, 'scripts/test/bootstrap.mjs')).href, '--test', fileURLToPath(new URL('../../cli/native/syntax/syntax-owned.cli.test.mjs', import.meta.url))],
    { cwd: inputs.pi.root, env: childEnv(root, { TIDY_TEST_INPUTS: path, TIDY_TEST_CONTEXT_READY: '1' }), encoding: 'utf8', timeout: 15000 });
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /Missing required same-source Occipital build/);
});


test('editor comparison uses selected Pi composition and preserves native cursor paint', async () => {
  const cursor = typeof native.renderFakeCursor === 'function' ? native.renderFakeCursor('界') : '\x1b[7m界\x1b[27m';
  const rows = ['\x1b[31mLEFT\x1b[0m' + native.CURSOR_MARKER + cursor + '\x1b[34mRIGHT\x1b[0m'];
  const before = [...rows], painted = editorPaint(rows);
  assert.deepEqual(rows, before, 'observation never rewrites component rows');
  assert.ok(!painted[0].includes('\x1b_pi:'), 'all native cursor metadata is resolved before physical comparison');
  const terminal = new xterm.Terminal({ cols: 20, rows: 4, allowProposedApi: true });
  try {
    await new Promise(resolve => terminal.write(painted.join('\r\n'), resolve));
    const line = terminal.buffer.active.getLine(0);
    assert.equal(line.translateToString(true), 'LEFT界RIGHT');
    assert.ok(line.getCell(4).isInverse(), 'real native cursor paint is preserved, not stripped to hide the mismatch');
    assert.equal(line.getCell(6).isInverse(), 0, 'cursor reset does not color later content');
    assert.equal(line.getCell(0).getFgColor(), 1);
    assert.equal(line.getCell(6).getFgColor(), 4);
  } finally { terminal.dispose(); }
});

for (const label of ['Tidy UI appearance', 'Record diagnostic logs']) test(`settings policy: CLI local switch ${label} never waits for a config field`, async t => {
  let clock = 0, row = `→ ${label}  On`;
  t.mock.method(Date, 'now', () => clock += 2000);
  const host = { async refreshTidyBounds() {}, tidyRows: () => [row], screen: () => [row], tidyHeading: () => false,
    send(key) { assert.equal(key, '\r'); row = `→ ${label}  Off`; },
    get agent() { throw Error('Local switches have no saved field to observe.'); } };
  await PiTerminal.prototype.selectTidyItem.call(host, label);
  assert.equal(row, `→ ${label}  Off`);
});
