import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { createReadTool, SessionManager } from '@earendil-works/pi-coding-agent';
import { PiTerminal, plain } from '../../../fixtures/terminal/terminal-harness.mjs';
import { closeTerminals } from '../../../fixtures/terminal/terminal-cleanup.mjs';
import { referenceCell } from '../../../fixtures/presentation/main-cli-support.mjs';

const readWarning = '[read output truncated]';
const readSizeLimit = '[read output truncated: output size limit reached]';
const readFirstLineLimit = '[read output truncated: first requested line exceeds the size limit]';
const writeWarning = '[diff unavailable]';
const aft = JSON.parse(readFileSync(new URL('../../../fixtures/tool-adapters/aft/read-result.json', import.meta.url), 'utf8'));
const text = dump => dump.screen.map(plain).join('\n');
async function assertWarningInk(dump, badge, occurrences) {
  const expected = await referenceCell(dump.frameStyles.warningBorder);
  const screen = dump.screen.map(plain);
  const rows = screen.flatMap((line, y) => line.includes(badge) ? [y] : []);
  assert.equal(rows.length, occurrences);
  for (const y of rows) {
    const x = screen[y].indexOf(badge);
    for (let i = x; i < x + badge.length; i++) {
      assert.equal(dump.cells[y][i].fg, expected.fg);
      assert.equal(dump.cells[y][i].fgMode, expected.fgMode);
    }
  }
}

for (const mode of ['regular', 'fullscreen']) test(`Read and Write limitation status on physical ${mode} replay`, { timeout: 60000 }, async () => {
  const terminals = [];
  try {
    mkdirSync(resolve('.test-artifacts'), { recursive: true });
    const work = mkdtempSync(resolve('.test-artifacts/file-truncation-'));
    writeFileSync(join(work, 'capped.txt'), 'RETURNED_BY_PI\n' + 'X'.repeat(70 * 1024));
    writeFileSync(join(work, 'unreturned.txt'), 'UNRETURNED_PI_LINE' + 'X'.repeat(70 * 1024));
    const read = createReadTool(work);
    const capped = await read.execute('capped', { path: 'capped.txt' });
    const unreturned = await read.execute('unreturned', { path: 'unreturned.txt' });
    assert.equal(capped.details?.truncation?.truncatedBy, 'bytes');
    assert.equal(unreturned.details?.truncation?.firstLineExceedsLimit, true);
    const entries = [
      { name: 'read', args: { path: 'capped.txt' }, output: capped },
      { name: 'read', args: { path: 'unreturned.txt' }, output: unreturned },
      { name: 'read', args: { path: 'requested.md', ...aft.arguments }, output: aft.result },
      { name: 'write', args: { path: 'written.txt', content: 'SUBMITTED_BY_AGENT' }, output: {
        content: [{ type: 'text', text: 'Successfully wrote' }], details: { truncated: true },
      } },
    ];
    const manager = SessionManager.create(work, join(work, 'sessions'));
    manager.appendModelChange('tidy-ui-offline', 'scripted');
    manager.appendThinkingLevelChange('off');
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
    manager.appendMessage({ role: 'user', content: [{ type: 'text', text: 'Read and write these files' }], timestamp: Date.now() });
    manager.appendMessage({ role: 'assistant', content: entries.map(({ name, args }, i) => ({ type: 'toolCall', id: `file-${i}`, name, arguments: args })),
      api: 'openai-completions', provider: 'tidy-ui-offline', model: 'scripted', usage, stopReason: 'toolUse', timestamp: Date.now() });
    for (const [i, { name, output }] of entries.entries()) manager.appendMessage({ role: 'toolResult', toolCallId: `file-${i}`,
      toolName: name, content: output.content, details: output.details, isError: false, timestamp: Date.now() });
    const session = manager.getSessionFile(), bytes = readFileSync(session);
    const terminal = new PiTerminal(`file-truncation-${mode}`, { mode, tidyUi: true, session, workspace: work,
      dimensions: { columns: 140, rows: 62 }, tidyUiSettings: { nativeHighlightingEnabled: false, terminalColorsEnabled: false } });
    terminals.push(terminal); await terminal.ready();
    const before = await terminal.capture('compact');
    await assertWarningInk(before, readWarning, 1);
    await assertWarningInk(before, readFirstLineLimit, 1);
    await assertWarningInk(before, writeWarning, 1);
    assert.doesNotMatch(text(before), /RETURNED_BY_PI|Showing lines|Use bash|output size limit|before returning all the requested text/);
    assert.match(text(before), /SUBMITTED_BY_AGENT/);
    terminal.send('\x0f'); await terminal.settle();
    const full = await terminal.capture('full');
    await assertWarningInk(full, readSizeLimit, 1);
    await assertWarningInk(full, readFirstLineLimit, 1);
    await assertWarningInk(full, writeWarning, 1);
    assert.match(text(full), /1 RETURNED_BY_PI/);
    assert.match(text(full), /2 ## SAVED_AFT_HEADING/);
    assert.match(text(full), /formatting may have changed/);
    assert.doesNotMatch(text(full), /UNRETURNED_PI_LINE|Showing lines|Use offset=|Use bash|\[error:|\[read output truncated\]|before returning all the requested text/);
    assert.equal(full.session, session);
    assert.ok(readFileSync(session).equals(bytes), 'session bytes remain unchanged');
    assert.equal(terminal.events().filter(event => ['call', 'result', 'model_context'].includes(event.type)).length, 0);
  } finally { await closeTerminals(terminals); }
});
