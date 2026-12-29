import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { foregroundAnsi, parseColor } from '@earendil-works/pi-tui';
import { PiTerminal, plain } from '../../fixtures/terminal/terminal-harness.mjs';
import { referenceCell } from '../../fixtures/presentation/main-cli-support.mjs';

const open = '<system-reminder>', close = '</system-reminder>';
const completion = [open, '[BACKGROUND BASH COMPLETED]', '- task bash-52f99df4e0e01d31 (exit 0)',
  '    OK: lint', '    OK: format-check', '    OK: typecheck', '    OK: test', '    OK: docs-cli-check', '    OK: build-check'];
const truncationHelp = 'For truncated tasks, use bash_status({ task_id: "..." }) to retrieve full output.';
const notices = {
  complete: [...completion, close].join('\n'),
  'complete-quote': [...completion, '    > match', close].join('\n'),
  truncated: [...completion, '', truncationHelp, close].join('\n'),
  'truncated-wrap': [...completion, `    output says: ${close}`, '', truncationHelp, close].join('\n'),
};

for (const [form, palette, withBash] of [
  ['truncated', 'pi', true], ['truncated', 'github-dark', true], ['truncated', 'github-dark', false],
  ['complete', 'pi', true], ['complete', 'github-dark', false],
  ['complete-quote', 'pi', true], ['truncated-wrap', 'pi', true],
])
  test(`saved AFT user reminder uses the Bash foreground only (${form}, ${palette}, ${withBash ? 'with Bash' : 'without any tool card'})`, async () => {
  const userText = ['**Before notice**', notices[form], '`After notice`', '`' + close + '`',
    '```text\n' + open + '\nQUOTED EXAMPLE\n' + close + '\n```'].join('\n\n');
  mkdirSync(resolve('.test-artifacts'), { recursive: true });
  const work = mkdtempSync(resolve('.test-artifacts/user-reminder-'));
  const manager = SessionManager.create(work, join(work, 'sessions'));
  manager.appendModelChange('tidy-ui-offline', 'scripted'); manager.appendThinkingLevelChange('off');
  let timestamp = 0;
  manager.appendMessage({ role: 'user', content: [{ type: 'text', text: userText }], timestamp: ++timestamp });
  manager.appendMessage({ role: 'assistant', content: withBash ? [{ type: 'toolCall', id: 'saved-bash', name: 'bash', arguments: { command: 'echo done' } }] : [{ type: 'text', text: 'Done.' }],
    api: 'openai-completions', provider: 'tidy-ui-offline', model: 'scripted', stopReason: withBash ? 'toolUse' : 'stop', timestamp: ++timestamp,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
  if (withBash) manager.appendMessage({ role: 'toolResult', toolCallId: 'saved-bash', toolName: 'bash', content: [
    { type: 'text', text: `done\n\n${open}\nBASH REMINDER REFERENCE\n${close}` }], details: { exit_code: 0 }, isError: false, timestamp: ++timestamp });
  const session = manager.getSessionFile(), bytes = readFileSync(session);
  const terminal = new PiTerminal(`user-reminder-${form}-${palette}-${withBash}`, { tidyUi: true, session, workspace: work, mode: withBash ? 'fullscreen' : 'regular', dimensions: { columns: 88, rows: 70 },
    extraEnv: { TIDY_UI_TEST_USER_CARDS: '1' }, tidyUiSettings: { nativeHighlightingEnabled: false, terminalColorsEnabled: false,
      ...(palette === 'pi' ? {} : { syntaxTheme: { kind: 'theme', id: 'github' }, syntaxThemeVariant: 'dark' }) } });
  try {
    await terminal.ready();
    let muted;
    for (const width of [88, form === 'truncated-wrap' ? 35 : 38]) {
      await terminal.resize(width, 100);
      const dump = await terminal.capture(`pointer-reminder-${width}`), rows = dump.screen.map(plain);
      muted = await referenceCell(dump.summaryStyles.muted);
      const first = rows.findIndex(line => line.includes(open)), after = rows.findIndex(row => row.includes('After notice'));
      const last = rows.findLastIndex((line, y) => y < after && line.includes(close));
      const ref = rows.findIndex(line => line.includes('BASH REMINDER REFERENCE'));
      assert.ok(first > 0 && last > first, 'the replayed user reminder is on screen');
      assert.equal(dump.users[0].text, userText);
      for (const line of completion.slice(3)) assert.ok(rows.slice(first, last).some(row => row.includes(line.trim())), line);
      const expected = await referenceCell(palette === 'pi' ? dump.summaryStyles.muted : foregroundAnsi(parseColor(JSON.parse(readFileSync(
        new URL('../../../src/themes/palettes/github-dark.json', import.meta.url))).roles.reminder.foreground), 'truecolor') + 'x');
      if (withBash) {
        assert.ok(ref > last, 'the real Bash reference is on screen');
        const bash = dump.cells[ref][rows[ref].indexOf('BASH REMINDER REFERENCE')];
        assert.deepEqual([bash.fgMode, bash.fg], [expected.fgMode, expected.fg]);
      } else assert.equal(ref, -1);
      const userBg = await referenceCell(dump.backgroundStyles.userMessageBg), stripe = await referenceCell(dump.frameStyles.userBorder);
      for (let y = first; y <= last; y++) {
        const cells = dump.cells[y];
        assert.equal(cells[1].text, '┃'); assert.equal(cells[1].fg, stripe.fg);
        for (const cell of cells.slice(3, width - 2)) {
          assert.equal(cell.bg, userBg.bg); assert.equal(cell.bgMode, userBg.bgMode);
          if (!cell.text.trim()) continue;
          assert.deepEqual([cell.fgMode, cell.fg], [expected.fgMode, expected.fg], `reminder foreground at row ${y}: ${rows[y]}`);
        }
      }
      const quoted = rows.findIndex(row => row.includes('QUOTED EXAMPLE'));
      const code = await referenceCell(dump.summaryStyles.mdCode);
      assert.ok(after > last && quoted > after); assert.equal(dump.cells[after][rows[after].indexOf('After notice')].fg, code.fg);
      const quotedClose = rows.findIndex((row, y) => y > after && y < quoted && row.includes(close));
      assert.ok(quotedClose > after, 'the standalone inline-code example is present');
      const quotedTag = dump.cells[quotedClose][rows[quotedClose].indexOf(close)];
      assert.deepEqual([quotedTag.fgMode, quotedTag.fg], [code.fgMode, code.fg]);
      assert.notDeepEqual([dump.cells[quoted][rows[quoted].indexOf('QUOTED EXAMPLE')].fgMode, dump.cells[quoted][rows[quoted].indexOf('QUOTED EXAMPLE')].fg], [expected.fgMode, expected.fg]);
      const warm = await terminal.capture(`pointer-reminder-warm-${width}`);
      assert.deepEqual(warm.users, dump.users); assert.equal(warm.userWork.transforms, dump.userWork.transforms);
    }
    if (!withBash) {
      const config = join(terminal.agent, 'extensions/pi-tidy-ui/config.json');
      writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, 'utf8')), syntaxTheme: { kind: 'pi' } }));
      // No menu, capture, frame fence or terminal input may supply the repaint.
      await terminal.waitForFrame(() => {
        const label = '[BACKGROUND BASH COMPLETED]', rows = terminal.screen(), y = rows.findIndex(line => line.includes(label));
        const buffer = terminal.term.buffer.active, cell = y >= 0 && buffer.getLine(buffer.viewportY + y)?.getCell(rows[y].indexOf(label));
        return cell && cell.getFgColor() === muted.fg && cell.getFgColorMode() === muted.fgMode;
      }, 'the settings watcher repaints an idle user-only transcript');
    }
    assert.equal(terminal.events().filter(event => ['call', 'result', 'model_context'].includes(event.type)).length, 0);
    assert.ok(readFileSync(session).equals(bytes), 'replay never edits the message or session');
  } finally { await terminal.close(); }
});
