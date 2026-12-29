import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { PiTerminal, plain } from '../../../fixtures/terminal/terminal-harness.mjs';
import { closeTerminals } from '../../../fixtures/terminal/terminal-cleanup.mjs';
import { referenceCell } from '../../../fixtures/presentation/main-cli-support.mjs';

const path = 'src/example.py';
const notice = 'Diff unavailable: the tool reported truncation.';
const statistics = '36 lines added';
const explanation = 'The edit succeeded, but the tool did not return a diff. This can happen when the file or the diff exceeds a size limit.';

async function checkPanel(dump) {
  const y = dump.screen.findIndex(row => plain(row).includes(`┃ ← Edited ${path}`));
  assert.ok(y >= 0, 'the Edit header is visible inside a real panel');
  const screen = dump.screen.map(plain), x = screen[y].indexOf('┃');
  const stripe = await referenceCell(dump.frameStyles.warningBorder);
  const firstInk = await referenceCell(dump.summaryStyles.error);
  const secondInk = await referenceCell(dump.summaryStyles.syntaxComment);
  const panelText = [];
  let end = y;
  function matchInk(actual, expected) {
    assert.equal(actual.fg, expected.fg);
    assert.equal(actual.fgMode, expected.fgMode);
  }
  for (; screen[end]?.[x] === '┃'; end++) {
    const line = screen[end];
    matchInk(dump.cells[end][x], stripe);
    panelText.push(line.slice(x + 1).trim());
  }
  assert.deepEqual(panelText.slice(1, 4), ['', statistics, '']);
  const separator = panelText.indexOf('', 4);
  assert.ok(separator >= 5);
  assert.equal(panelText.slice(4, separator).join(' '), notice);
  assert.equal(panelText.slice(separator + 1, -1).join(' '), explanation);
  assert.equal(panelText.at(-1), '');
  for (let i = 4; i < panelText.length - 1; i++) if (i !== separator) {
    const column = screen[y + i].indexOf(panelText[i], x + 1);
    matchInk(dump.cells[y + i][column], i < separator ? firstInk : secondInk);
  }
  return { text: panelText, x, y };
}

for (const mode of ['regular', 'fullscreen']) test(`truncated successful Edit is a stable warning on replay in ${mode}`,
  { timeout: 60000 }, async () => {
    const terminals = [];
    try {
      mkdirSync(resolve('.test-artifacts'), { recursive: true });
      const work = mkdtempSync(resolve('.test-artifacts/truncated-edit-'));
      const manager = SessionManager.create(work, join(work, 'sessions'));
      manager.appendModelChange('tidy-ui-offline', 'scripted');
      manager.appendThinkingLevelChange('off');
      const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
      let timestamp = 0;
      manager.appendMessage({ role: 'user', content: [{ type: 'text', text: 'Edit example.py' }], timestamp: ++timestamp });
      manager.appendMessage({ role: 'assistant', content: [{ type: 'toolCall', id: 'saved-edit', name: 'edit',
        arguments: { path, edits: [{ oldString: 'old', newString: 'new' }] } }], api: 'openai-completions',
      provider: 'tidy-ui-offline', model: 'scripted', usage, stopReason: 'toolUse', timestamp: ++timestamp });
      manager.appendMessage({ role: 'toolResult', toolCallId: 'saved-edit', toolName: 'edit',
        content: [{ type: 'text', text: 'Successfully applied edits' }], isError: false,
        details: { additions: 36, deletions: 0, editsApplied: 10, truncated: true }, timestamp: ++timestamp });
      const session = manager.getSessionFile(), bytes = readFileSync(session);
      const terminal = new PiTerminal(`truncated-edit-${mode}`, { mode, tidyUi: true, session, workspace: work,
        dimensions: { columns: 140, rows: 60 }, tidyUiSettings: { nativeHighlightingEnabled: false, terminalColorsEnabled: false } });
      terminals.push(terminal);
      await terminal.ready();
      const before = await checkPanel(await terminal.capture('truncated-edit-replay'));
      terminal.send('\x0f'); await terminal.settle();
      assert.deepEqual((await checkPanel(await terminal.capture('truncated-edit-ctrl-o'))).text, before.text);
      terminal.send('\x0f'); await terminal.settle();
      if (mode === 'fullscreen') {
        const { x, y } = await checkPanel(await terminal.capture('truncated-edit-before-click'));
        terminal.send(`\x1b[<0;${x + 4};${y + 1}M\x1b[<0;${x + 4};${y + 1}m`);
        await terminal.settle();
        assert.deepEqual((await checkPanel(await terminal.capture('truncated-edit-click'))).text, before.text);
      }
      await terminal.resize(34, 60);
      const narrow = await terminal.capture('truncated-edit-narrow');
      await checkPanel(narrow);
      assert.equal(narrow.session, session);
      assert.ok(readFileSync(session).equals(bytes), 'replaying and interacting does not alter the saved session');
      assert.equal(terminal.events().filter(event => ['call', 'result', 'model_context', 'syntax_native_dispatch'].includes(event.type)).length, 0);
    } finally { await closeTerminals(terminals); }
  });
