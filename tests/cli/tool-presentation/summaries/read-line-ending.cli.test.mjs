import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { PiTerminal } from '../../../fixtures/terminal/terminal-harness.mjs';
import { closeTerminals } from '../../../fixtures/terminal/terminal-cleanup.mjs';

const captured = JSON.parse(readFileSync(new URL('../../../fixtures/tool-adapters/aft/read-result.json', import.meta.url), 'utf8'));
const stockReads = [
  { args: { path: 'no-newline.txt' }, text: 'NO_FINAL_NEWLINE', last: '1 NO_FINAL_NEWLINE' },
  { args: { path: 'terminated.txt' }, text: 'ONE_FINAL_NEWLINE\n', last: '1 ONE_FINAL_NEWLINE' },
  { args: { path: 'ten-blank-lines.txt' }, text: '\n'.repeat(10), blankLines: 10 },
];
const aftRead = { args: { path: 'aft-saved.md', offset: 2, limit: 7 }, text: captured.input, last: '8 Returned source ends here.' };
const traffic = terminal => terminal.events().filter(event => ['call', 'result', 'model_context'].includes(event.type));

function assertPanelTail(screen, { args, last, blankLines }) {
  const title = screen.findIndex(row => row.trim().startsWith(`┃ → Read ${args.path}`));
  assert.ok(title >= 0, `missing physical Read panel: ${args.path}`);
  const body = [];
  for (let y = title + 1; screen[y]?.trimStart().startsWith('┃'); y++) body.push(screen[y].trim());
  assert.equal(body.at(-1), '┃', 'the frame retains one bottom padding row');
  if (blankLines) {
    assert.deepEqual(body.slice(1, -1).map(row => row.slice(1).trim()), Array.from({ length: blankLines }, (_, i) => String(i + 1)),
      'all ten real empty rows are present and numbered, with no eleventh row');
  } else {
    assert.equal(body.at(-2)?.slice(1).trim(), last, 'the last source line is immediately followed by bottom padding');
  }
}

for (const mode of ['regular', 'fullscreen']) for (const producer of ['stock', 'aft']) {
  test(`expanded ${producer} Read in ${mode} does not draw the row after a final newline`, { timeout: 60000 }, async () => {
    const terminals = [];
    const reads = producer === 'aft' ? [aftRead] : stockReads;
    const create = (phase, options = {}) => {
      const terminal = new PiTerminal(`read-line-ending-${mode}-${producer}-${phase}`, {
        mode, tidyUi: true, ...options,
        tidyUiSettings: { nativeHighlightingEnabled: false, terminalColorsEnabled: false },
        extensions: producer === 'aft' ? [resolve('tests/fixtures/tool-adapters/aft/read-driver.ts')] : [],
      });
      terminals.push(terminal);
      return terminal;
    };
    try {
      const live = create('live');
      for (const { args, text } of reads) writeFileSync(join(live.work, args.path), text);
      const calls = reads.map(({ args }) => ({ name: 'read', arguments: args }));
      writeFileSync(join(live.output, 'highlighting-limits.json'), JSON.stringify({ calls }));
      await live.ready(); await live.run('highlighting-limits-read');
      const results = traffic(live).filter(event => event.type === 'result');
      assert.equal(results.length, reads.length);
      assert.ok(results.every(result => !result.isError));
      assert.deepEqual(results.map(result => result.content), producer === 'aft' ? [captured.result.content]
        : reads.map(({ text }) => [{ type: 'text', text }]), 'the tools really returned the original terminators');
      live.send('\x0f'); await live.settle();
      const expanded = await live.capture('expanded');
      for (const read of reads) assertPanelTail(expanded.screen, read);
      const saved = readFileSync(expanded.session);
      await live.close();
      const replay = create('replay', { session: expanded.session, workspace: live.work });
      await replay.ready(); replay.send('\x0f'); await replay.settle();
      const restored = await replay.capture('expanded');
      for (const read of reads) assertPanelTail(restored.screen, read);
      assert.equal(traffic(replay).length, 0);
      assert.equal(restored.session, expanded.session, 'Pi reopened the exact saved session file');
      assert.deepEqual(readFileSync(restored.session), saved);
    } finally { await closeTerminals(terminals); }
  });
}
