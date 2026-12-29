import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import xterm from '@xterm/headless';
import { PiTerminal, observeRenderFrames } from '../../fixtures/terminal/terminal-harness.mjs';
import { compareEditReplayColors } from '../../fixtures/presentation/edit-replay-comparator.mjs';
import { observedCacheActivity, observedCacheLayouts } from '../../fixtures/presentation/cache/cache-menu-observation.ts';

const { Terminal } = xterm;

function journalReader(t) {
  const output = mkdtempSync(join(tmpdir(), 'pi-tidy-ui-journal-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  return Object.assign(Object.create(PiTerminal.prototype), { output, nativeProgress: new EventEmitter() });
}

test('CLI event journal: incomplete model-context record never reaches the JSON parser', t => {
  const reader = journalReader(t), path = join(reader.output, 'events.jsonl');
  const event = { type: 'model_context', text: 'x'.repeat(600) };
  const bytes = Buffer.from(JSON.stringify(event) + '\n');
  writeFileSync(path, bytes.subarray(0, 537));
  assert.deepEqual(reader.events(), []);
  appendFileSync(path, bytes.subarray(537));
  assert.deepEqual(reader.events(), [event]);
});

test('CLI event journal: every UTF8 snapshot returns only complete exact records', t => {
  const reader = journalReader(t), path = join(reader.output, 'events.jsonl');
  const events = [{ type: 'start' }, { type: 'call', text: 'я🙂\nline\r\n' }, { type: 'agent_end' }];
  const records = events.map(event => Buffer.from(JSON.stringify(event) + '\n'));
  const bytes = Buffer.concat(records);
  const ends = records.map((_, index) => records.slice(0, index + 1).reduce((sum, record) => sum + record.length, 0));
  for (let length = 0; length <= bytes.length; length++) {
    writeFileSync(path, bytes.subarray(0, length));
    assert.deepEqual(reader.events(), events.filter((_, index) => ends[index] <= length), `snapshot ${length}`);
  }
});

test('CLI event journal: valid JSON remains unpublished until its newline arrives', t => {
  const reader = journalReader(t), path = join(reader.output, 'events.jsonl');
  const event = { type: 'agent_end' };
  writeFileSync(path, JSON.stringify(event));
  assert.deepEqual(reader.events(), []);
  appendFileSync(path, '\n');
  assert.deepEqual(reader.events(), [event]);
});

test('CLI event journal: notification publishes an event exactly after its delimiter', async t => {
  const reader = journalReader(t), path = join(reader.output, 'events.jsonl');
  const event = { type: 'agent_end' };
  writeFileSync(path, JSON.stringify(event));
  let observed = false;
  const waiting = reader.event('agent_end').then(() => { observed = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(observed, false);
  reader.nativeProgress.emit('progress');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(observed, false, 'a notification cannot publish an incomplete record');
  appendFileSync(path, '\n');
  reader.nativeProgress.emit('progress');
  await waiting;
  assert.equal(observed, true);
  assert.deepEqual(reader.events(), [event]);
});

test('CLI event journal: malformed completed records still fail immediately', t => {
  const reader = journalReader(t), path = join(reader.output, 'events.jsonl');
  for (const body of ['not-json\n', '{"type":\n', '{"type":"start"}\n{"type":\n{"unfinished":"']) {
    writeFileSync(path, body);
    assert.throws(() => reader.events(), SyntaxError);
  }
});

test('CLI event journal: missing files are empty and host failures remain visible', t => {
  const reader = journalReader(t);
  assert.deepEqual(reader.events(), []);
  const error = new Error('fixture host failed'); reader.error = error;
  assert.throws(() => reader.events(), thrown => thrown === error);
  delete reader.error;
  reader.exited = { code: 1, signal: null }; reader.stderr = 'fixture host exited';
  assert.throws(() => reader.events(), /Bridge exited/);
});

test('edit replay comparison: accepts exact cold foreground including wrapped source and rejects all unrelated changes', () => {
  const uncolored = { fg: 0x68b58d, fgMode: 50331648, dim: 0 };
  const colored = 0xa798d7, width = 36;
  const rows = [' ┃ ← Edited html-example.html', ' ┃   1 -   <meta charset>', ' ┃         var(--bg) 75%); }', ' ┃ …', ' ┃ +1 -1'];
  const expected = { width, screen: rows, tools: Array.from({ length: 7 }, (_, index) =>
    ({ name: 'edit', lines: index === 4 ? rows.map(row => `\x1b[38;2;167;152;215m${row}\x1b[39m`) : ['other'] })),
    cells: rows.map(row => Array.from({ length: width }, (_, x) => ({ text: row[x] ?? ' ', width: 1,
      fg: colored, fgMode: uncolored.fgMode, dim: 0, bold: 0, italic: 0, underline: 0, inverse: false, bg: 0x333435, bgMode: uncolored.fgMode }))) };
  const actual = { ...expected, tools: expected.tools.map(tool => ({ ...tool, lines: tool.lines.slice() })),
    cells: expected.cells.map(row => row.map(cell => ({ ...cell }))) };
  actual.tools[4].lines = rows.map(row => `\x1b[38;2;104;181;141m${row}\x1b[39m`);
  const sourceOrigin = /^\s*┃\s+\d+ [ +\-] /.exec(rows[1])[0].length;
  for (const row of [1, 2]) for (let x = sourceOrigin; x < width; x++) actual.cells[row][x].fg = uncolored.fg;
  compareEditReplayColors(expected, expected, uncolored);
  compareEditReplayColors(actual, expected, uncolored);
  const expandedError = { ...actual, tools: actual.tools.map(tool => ({ ...tool, lines: tool.lines.slice() })) };
  expandedError.tools[2].lines = ['Original file content:', 'Error text'];
  assert.throws(() => compareEditReplayColors(expandedError, expected, uncolored), 'error details remain compared by default');
  compareEditReplayColors(expandedError, expected, uncolored, [2]);
  assert.throws(() => compareEditReplayColors(expandedError, expected, uncolored, [3]), 'only the named expanded detail may differ');
  for (const [row, column, field] of [[1, sourceOrigin, 'fg'], [1, sourceOrigin + 2, 'fg'],
    [2, sourceOrigin + 2, 'fg'], [1, sourceOrigin + 2, 'bg'], [1, sourceOrigin + 2, 'bold'],
    [1, 1, 'fg'], [0, 4, 'fg'], [3, 3, 'fg'], [4, 3, 'fg']]) {
    const damaged = { ...actual, cells: actual.cells.slice() };
    damaged.cells[row] = actual.cells[row].slice();
    damaged.cells[row][column] = { ...actual.cells[row][column], [field]: actual.cells[row][column][field] ^ 1 };
    assert.throws(() => compareEditReplayColors(damaged, expected, uncolored), `${field} at ${row}:${column} stays protected`);
  }
  const eagerChanged = { ...actual, tools: actual.tools.map(tool => ({ ...tool, lines: tool.lines.slice() })) };
  eagerChanged.tools[0].lines[0] = '\x1b[31mother\x1b[39m';
  assert.throws(() => compareEditReplayColors(eagerChanged, expected, uncolored), 'non-HTML color changes are never accepted');
});

for (const framed of [true, false]) test(`CLI popup closure distinguishes its own rows from native read arrows (${framed ? 'framed' : 'compact'})`,
  { timeout: 1000 }, async () => {
    const terminal = Object.create(PiTerminal.prototype);
    terminal.term = { cols: 24, rows: framed ? 12 : 3 };
    let closed = false, sends = 0;
    const selected = '→ Tidy UI appearan… On';
    terminal.screen = () => closed ? ['→ read a.txt'] : framed
      ? ['╭──────────────────────╮', `│${selected.padEnd(22)}│`, '╰──────────────────────╯'] : [selected];
    terminal.send = data => { assert.equal(data, '\x03'); sends++; closed = true; };
    terminal.settle = async () => {};
    assert.ok(terminal.tidyRows().some(row => row === selected));
    await terminal.closeTidyMenu();
    assert.equal(sends, 1); assert.deepEqual(terminal.tidyRows(), ['→ read a.txt']);
  });

for (const width of [39, 58, 72]) test(`CLI popup geometry observes ${width}-column frames after wide transcript characters`, () => {
  const terminal = Object.create(PiTerminal.prototype); terminal.term = { cols: 100, rows: 30 };
  const left = Math.floor((100 - width) / 2), prefix = '界'.repeat(4) + ' '.repeat(left - 8), inner = width - 2;
  terminal.screen = () => [prefix + `╭${'─'.repeat(inner)}╮` + 'background',
    prefix + `│${'→ Code color theme'.padEnd(inner)}│` + 'background', prefix + `╰${'─'.repeat(inner)}╯` + 'background'];
  assert.deepEqual(terminal.tidyFrame(), { left, width, top: 0, bottom: 2 });
  assert.deepEqual(terminal.tidyRows(), ['', '→ Code color theme', '']);
});

test('cache detail reader keeps all visible rows when the last short viewport overlaps', async () => {
  const terminal = Object.create(PiTerminal.prototype);
  const details = ['Type', 'Compact tool summaries', '  Layouts: 7', '  Rows: 8', '  Est. size: 900 B', 'Whole Pi JS heap: 4,800 B (not the display cache).'];
  let offset = 0;
  terminal.nativeProgress = new EventEmitter();
  terminal.tidyRows = () => ['Display cache', '', ...details.slice(offset, offset + 4), '', '  Clear saved layouts', '→ Back'];
  terminal.send = data => {
    assert.equal(data, '\x1b[6~');
    queueMicrotask(() => {
      offset = Math.min(details.length - 4, offset + 4);
      terminal.nativeProgress.emit('rendered');
    });
  };
  assert.deepEqual(await terminal.readCacheDetailRows('Display cache', /not the display cache/u), details);
  assert.equal(offset, 2);
});

test('visible size totals permit rounding, but reject a missing layout or an incorrect size', () => {
  const rows = ['Total  2  2  1.999 MiB', 'Compact tool summaries  1  1  1023 KiB',
    'Bash cards  1  1  1 MiB', 'Read cards  0  0  0 KiB', 'Edit cards  0  0  0 KiB', 'Write cards  0  0  0 KiB',
    'User messages  0  0  0 KiB', 'Queued messages  0  0  0 KiB', 'Tidy UI footer: Not owned by Tidy UI.',
    'Estimated text: 1 MiB', 'Estimated bookkeeping: 1023 KiB', 'Whole Pi JS heap: 23 MiB (not the display cache).'];
  assert.equal(observedCacheLayouts(rows).presentationEntries, 2);
  assert.throws(() => observedCacheLayouts(['Total  1  2  1.999 MiB', ...rows.slice(1)]), /Total entries/u);
  assert.throws(() => observedCacheLayouts(['Total  2  2  1.989 MiB', ...rows.slice(1)]), /Total estimated size by layout type/u);
});

test('cache counter reader preserves exact values when a narrow frame wraps a label', () => {
  const lines = ['Cache hits', '  Total: 19', '  Tool cards: 7', '  Other layouts: 12',
    'Cache misses', '  Total: 13', '  Tool cards: 6', '  Other layouts: 7',
    'Layouts built', '  Total: 11', '  Tool cards: 5', '  Other layouts: 6',
    'Layouts released', '  Total: 8', '  Tool cards: 3', '  Other layouts: 5',
    'Of those, collected by', 'GC', '  Total: 3', '  Tool cards: 1', '  Other layouts: 2'];
  const stats = observedCacheActivity(lines);
  assert.equal(stats.collected, 3);
  assert.equal(stats.cards.collected, 1);
  assert.equal(stats.ordinary.collected, 2);
});

test('cache detail reader waits for a complete synchronized terminal frame before reading numbers', async () => {
  const terminal = Object.create(PiTerminal.prototype);
  terminal.term = new Terminal({ cols: 58, rows: 12, allowProposedApi: true });
  observeRenderFrames(terminal.term, terminal);
  terminal.nativeProgress = new EventEmitter();
  terminal.queue = Promise.resolve();
  const write = text => terminal.queue = new Promise(done => terminal.term.write(text, done));
  const body = text => '│' + text.padEnd(56) + '│';
  const rows = ['╭' + '─'.repeat(56) + '╮', body('Display cache'), '├' + '─'.repeat(56) + '┤',
    body('Queued messages  7001(stale)'), body('Whole Pi JS heap: 4,800 B (not the display cache).'), body(''), body('→ Clear saved layouts'),
    body(''), body('Return to the previous page.'), '├' + '─'.repeat(56) + '┤', body('Esc Back'), '╰' + '─'.repeat(56) + '╯'];
  let unsafeReads = 0, outcome;
  terminal.tidyRows = () => { if (terminal.rendering) unsafeReads++; return PiTerminal.prototype.tidyRows.call(terminal); };
  await write('\x1b[?2026h\x1b[H' + rows.join('\r\n'));
  assert.equal(terminal.rendering, true, 'the emulator has parsed Begin Synchronized Output but not End');
  const pending = terminal.readCacheDetailRows('Display cache', /not the display cache/u)
    .then(value => { outcome = { value }; }, error => { outcome = { error }; });
  try {
    await new Promise(setImmediate);
    assert.equal(unsafeReads, 0);
    assert.equal(outcome, undefined, 'the reader does not accept intermediate output');
    const valid = 'Queued messages  7  8  900 B';
    await write('\x1b[4;2H' + valid.padEnd(56) + '\x1b[?2026l');
    await pending;
    if (outcome.error) throw outcome.error;
    assert.ok(outcome.value.includes(valid));
    assert.equal(unsafeReads, 0); assert.equal(terminal.completedRenders, 1);
  } finally {
    if (terminal.rendering) await write('\x1b[?2026l');
    await pending; terminal.term.dispose();
  }
});


test('CLI scenario completion waits for the final complete frame after agent_end and output silence', { timeout: 2000 }, async () => {
  const terminal = Object.create(PiTerminal.prototype);
  terminal.term = new Terminal({ cols: 60, rows: 4, allowProposedApi: true });
  observeRenderFrames(terminal.term, terminal);
  terminal.nativeProgress = new EventEmitter();
  terminal.queue = Promise.resolve();
  const write = text => terminal.queue = new Promise(done => terminal.term.write(text, done));
  terminal.events = () => [];
  terminal.send = data => { assert.equal(data, 'run delayed-frame\r'); };
  terminal.event = async (name, count) => { assert.equal(name, 'agent_end'); assert.equal(count, 1); };
  const observing = Promise.withResolvers();
  let checks = 0;
  terminal.health = () => { checks++; observing.resolve(); };
  terminal.settle = async sample => { if (!checks) await write('Working'); sample(); };
  let unsafeReads = 0, outcome;
  terminal.screen = () => { if (terminal.rendering) unsafeReads++; return PiTerminal.prototype.screen.call(terminal); };
  const pending = terminal.run('delayed-frame').then(() => { outcome = { passed: true }; }, error => { outcome = { error }; });
  try {
    // Do not start the provisional redraw before the input receipt and first state check.
    await Promise.race([observing.promise, pending]);
    if (outcome?.error) throw outcome.error;
    assert.equal(outcome, undefined, 'agent_end and a quiet terminal do not prove that final output has rendered');
    const initialChecks = checks;
    await write('\x1b[?2026h\x1b[HTERMINAL_DONE_delayed-frame');
    // An unrelated notification can arrive while the marker is still provisional.
    terminal.nativeProgress.emit('progress'); await new Promise(setImmediate);
    assert.ok(checks > initialChecks, 'a progress notification has observed the provisional marker frame');
    assert.equal(outcome, undefined, 'even the marker is provisional until its synchronized frame ends');
    await write('\x1b[?2026l');
    await pending;
    if (outcome.error) throw outcome.error;
    assert.equal(outcome.passed, true); assert.equal(unsafeReads, 0);
  } finally {
    if (terminal.rendering) await write('\x1b[?2026l');
    await pending; terminal.term.dispose();
  }
});


test('CLI reload command waits for native completion and its parsed frame, not reprinted status bytes', { timeout: 2000 }, async t => {
  const terminal = Object.create(PiTerminal.prototype);
  terminal.term = new Terminal({ cols: 100, rows: 5, allowProposedApi: true });
  observeRenderFrames(terminal.term, terminal);
  terminal.raw = []; terminal.queue = Promise.resolve();
  const write = text => {
    terminal.raw.push(Buffer.from(text));
    return terminal.queue = new Promise(done => terminal.term.write(text, done));
  };
  const done = 'Reloaded keybindings, extensions, skills, prompts, themes, and context files';
  const loading = 'Reloading keybindings, extensions, skills, prompts, themes, and context files...';
  await write(`\x1b[?2026h${done}\x1b[?2026l`);
  let sends = 0, outcome, finishNative, finishFrame, observedQuiet;
  const nativeDone = new Promise(resolve => { finishNative = resolve; });
  const frameDone = new Promise(resolve => { finishFrame = resolve; });
  const quiet = new Promise(resolve => { observedQuiet = resolve; });
  // Keep the former raw-byte predicate a fast counterexample.
  let clock = 0; t.mock.method(Date, 'now', () => clock += 12001);
  terminal.nativeSequence = 0;
  terminal.send = data => {
    if (data === '/reload\r') sends++;
    else assert.equal(data, '\x1b[?997;1;1n');
  };
  terminal.nativeReceipt = async (type, id) => { assert.equal(type, 'armed'); assert.equal(id, 1); };
  terminal.nativeFence = async (id, kind) => {
    assert.equal(id, 1); assert.equal(kind, 2);
    await write(`\x1b[?2026h\x1b[H${done}\r\n${loading}\x1b[?2026l`); observedQuiet();
    await nativeDone; await frameDone; await terminal.queue;
  };
  const pending = terminal.command('/reload').then(() => { outcome = { passed: true }; }, error => { outcome = { error }; });
  try {
    await quiet; await new Promise(setImmediate);
    assert.equal(outcome, undefined, 'quiet output and a previous success status do not establish current reload completion');
    finishNative();
    await write('\x1b[?2026h\x1b[2;1H\x1b[2K');
    await new Promise(setImmediate);
    assert.equal(outcome, undefined, 'native completion still requires the parsed end of its frame');
    await write('\x1b[?2026l'); finishFrame(); await pending;
    assert.ok(terminal.screen().some(row => row.includes(done)));
    assert.ok(!terminal.screen().some(row => row.includes(loading)));
    if (outcome.error) throw outcome.error;
    assert.equal(outcome.passed, true); assert.equal(sends, 1, 'no retry of the reload action');
  } finally {
    finishNative(); finishFrame();
    if (terminal.rendering) await write('\x1b[?2026l');
    await pending; terminal.term.dispose();
  }
});
