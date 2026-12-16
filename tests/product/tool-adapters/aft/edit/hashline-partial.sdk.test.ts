import '../../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { captures, contract, group, historicalResponse, stoppedReplayGroup } from '../../../../fixtures/tool-adapters/aft/edit/inputs.ts';
import test from 'node:test';
import xterm from '@xterm/headless';
import { initTheme } from '../../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
import { cardInputTheme, plain } from '../../../../fixtures/contracts/sdk-contract-support.ts';
import { clickFile, completeLiveFile, fixture, settled } from '../../../syntax/entry/support/entry-fixture.ts';
import { resultFrames, renderResult, frame, attachEdit, addWrite, restoredEdit, readyRows, checkFramePaint } from '../../../../fixtures/presentation/edit-card-fixture.ts';
import { groupDetails } from '../../../../fixtures/tool-adapters/aft/edit/group.ts';

initTheme('dark', false);

const change = '-1 one\n+1 X\n 2 two\n 3 three';
const long = `-1 one\n+1 ${'z'.repeat(20_000)}\n 2 two\n 3 three`;
const moved = '+1 one\n+2 two\n+3 three';
const hint = '┃ … (Click to expand)';

type StoppedEdit = {
  args: { patch: string };
  details: { classifications: { requested_path: string; role?: string }[]; partialSummary: string; files: readonly unknown[] };
  content: { type: string; text: string }[];
};
const stopped: Record<'HF2' | 'HL8' | 'STOP-write-mid' | 'STOP-write-last', StoppedEdit> =
  group('A01');

async function stoppedView(id: string, input: StoppedEdit, expanded: boolean) {
  const saved = structuredClone(input);
  const [rows] = await resultFrames(id, input.args, input.details, [120], expanded, 1, '/project', input.content);
  assert.deepEqual(input, saved, 'the model and session keep the complete result');
  const lines = rows!.map(line => plain(line).trimEnd());
  frame(lines);
  return lines.join('\n');
}

for (const expanded of [false, true]) {
  for (const [id, changed, skipped] of [
    ['HF2', 'a.txt', 'b.txt'], ['HL8', 'a.txt', undefined],
    ['STOP-write-mid', 'pre.txt', 'post.txt'], ['STOP-write-last', 'pre.txt', undefined],
  ] as const) test(`A01 ${id} show applied edit and failed attempt only, expanded=${expanded}`, async () => {
    const text = await stoppedView(id, stopped[id], expanded);
    assert.ok(text.includes(`${id}/${changed}`));
    assert.ok(text.includes(`${id}/ro/a.txt`));
    assert.doesNotMatch(text, /not[_ ]attempted|\bskipped\b|\bunchanged\b|\[no changes\]/iu);
    if (skipped) {
      assert.ok(!text.includes(skipped));
      assert.ok(!text.includes(stopped[id].details.partialSummary));
    }
    if (expanded) {
      assert.equal(text.match(/1 - one/gu)?.length, 1);
      assert.equal(text.match(/1 \+ X/gu)?.length ?? 0, id === 'HL8' ? 0 : 1);
    }
  });

  test(`A01 extending only the unattempted tail adds no rows, count or hint, expanded=${expanded}`, async () => {
    const input = structuredClone(stopped.HF2);
    const { details, args, content } = input;
    const skipped = details.classifications[2]!;
    const extra: string[] = [];
    for (let i = 0; i < 12; i++) {
      const path = `/project/HF2/later${i}.txt`;
      args.patch += `\n[${path}#133A]\nPUT 1:\n+X`;
      details.classifications.push({ ...skipped, requested_path: path });
      extra.push(`primary ${path}: not_attempted (unmutated)`);
    }
    details.partialSummary = '1 of 15 files applied';
    content[0]!.text = content[0]!.text.replace(stopped.HF2.details.partialSummary, details.partialSummary)
      .replace('stop_reason:', `${extra.join('\n')}\nstop_reason:`);
    const original = await stoppedView('HF2', stopped.HF2, expanded);
    assert.equal(await stoppedView('HF2', input, expanded), original);
  });
}

for (const [id, input] of Object.entries(stopped)) {
  for (const width of [34, 120, 121]) test(`A02 ${id} failed write ends the full card at width ${width}`, async () => {
    const [rows] = await resultFrames(id, input.args, input.details, [width], true, 1, '/project', input.content);
    const lines = rows!.map(row => plain(row).trim());
    frame(lines);
    const heading = `← Failed to write ${id}/ro/a.txt`;
    const explanation = 'Execution stopped. The file may have been modified.';
    const content = lines.slice(1, -1).map(line => line.slice(1).trim());
    assert.equal(content.filter(line => line.startsWith('← Failed')).length, 1);
    assert.match(content[0]!, /^← Edited(?: |$)/u);
    if (width >= 120) {
      assert.deepEqual(content.slice(-4), ['', heading, '', explanation]);
    } else {
      // Compare wrapped logical blocks without prescribing where the path or message wraps.
      const blocks = content.join('\n').split('\n\n');
      assert.deepEqual(blocks.slice(-2).map(block => block.replace(/\s/g, '')),
        [heading, explanation].map(block => block.replace(/\s/g, '')));
    }
    assert.doesNotMatch(content.join(' '), /failed_write|unknown_possibly_mutated|stop_reason|\[error:/u);
  });
}

async function checkStopPaint(rows: string[], width: number, checkText: boolean, id: string,
  stop: 'none' | 'write' | 'delete' | { title: string; explanation: string; earlierEdit: boolean; completed?: string[]; omitted?: boolean } = 'write') {
  const text = rows.map(plain);
  frame(text);
  const roles = ['warning', 'borderMuted', 'muted', 'error', 'toolOutput', 'toolDiffRemoved', 'toolDiffAdded', 'syntaxComment'] as const;
  const colors = roles.map(role => cardInputTheme.fg(role, 'x')).join('');
  const terminal = new xterm.Terminal({ cols: width, rows: rows.length + 1, allowProposedApi: true });
  try {
    await new Promise<void>(done => terminal.write([colors, ...rows].join('\r\n'), done));
    const line = (y: number) => terminal.buffer.active.getLine(y + 1)!;
    const expected = (role: typeof roles[number]) => line(-1).getCell(roles.indexOf(role))!.getFgColor();
    for (const [y, row] of text.entries()) {
      const stripe = line(y).getCell(row.indexOf('┃'))!;
      assert.equal(stripe.getFgColor(), expected(stop === 'none' ? 'borderMuted' : 'warning'), `stripe at row ${y}`);
      assert.equal(stripe.getBgColorMode(), 0);
    }
    if (!checkText) return;
    function check(value: string, role: typeof roles[number]) {
      const y = text.findIndex(row => row.includes(value));
      assert.ok(y >= 0, value);
      const start = text[y]!.indexOf(value);
      for (let x = 0; x < value.length; x++) if (value[x] !== ' ') {
        assert.equal(line(y).getCell(start + x)!.getFgColor(), expected(role), `${role} at ${start + x},${y}`);
      }
    }
    if (typeof stop === 'object') {
      for (const title of stop.completed ?? []) check(title, 'muted');
      check(stop.title, 'error');
      check(stop.explanation, 'toolOutput');
      if (stop.omitted) {
        check(omissionNotice, 'error');
        check(omissionReason, 'syntaxComment');
      }
      if (!stop.earlierEdit) return;
    }
    const edited = typeof stop === 'object' || id.startsWith('STOP') ? 'pre.txt' : 'a.txt';
    check(`← Edited ${id}/${edited}`, 'muted');
    if (stop === 'write' || stop === 'delete') {
      check(`← Failed to ${stop} ${id}/ro/a.txt`, 'error');
      check(stop === 'delete' ? 'Execution stopped.' : stopExplanation, 'toolOutput');
    }
    check(' - ', 'toolDiffRemoved');
    if (id !== 'HL8') check(' + ', 'toolDiffAdded');
  } finally { terminal.dispose(); }
}

for (const [id, input] of Object.entries(stopped)) {
  for (const expanded of [false, true]) test(`A03 ${id} warning stripe and operation colors, expanded=${expanded}`, async () => {
    const widths = expanded ? [120, 121] : [34, 120];
    const frames = await resultFrames(id, input.args, input.details, widths, expanded, 1, '/project', input.content);
    for (const [i, rows] of frames.entries()) await checkStopPaint(rows, widths[i]!, expanded, id);
  });
}

for (const width of [120, 121]) test(`A03 ordinary edit retains its neutral stripe and diff colors at ${width}`, async () => {
  const [rows] = await resultFrames('ordinary', { path: 'HF2/a.txt' }, { diff: '-1 one\n+1 X\n 2 two\n 3 three' }, [width], true, 1, '/project');
  await checkStopPaint(rows!, width, true, 'HF2', 'none');
});

const stopExplanation = 'Execution stopped. The file may have been modified.';
for (const [id, input] of Object.entries(stopped)) {
  for (const width of [34, 120, 121]) test(`A04 ${id} short preview keeps the whole stop at ${width}`, async () => {
    const [preview] = await resultFrames(id, input.args, input.details, [width], false, 1, '/project', input.content);
    const [full] = await resultFrames(id, input.args, input.details, [width], true, 1, '/project', input.content);
    const lines = preview!.map(line => plain(line).trim());
    frame(lines);
    const text = lines.map(line => line.slice(1)).join('').replace(/\s/gu, '');
    assert.ok(text.endsWith(`←Failedtowrite${id}/ro/a.txt${stopExplanation.replace(/\s/gu, '')}`));
    assert.doesNotMatch(text, /…|Clicktoexpand/u);
    assert.deepEqual(lines, full!.map(line => plain(line).trim()));
    if (width >= 120) await checkStopPaint(preview!, width, true, id);
    else await checkFramePaint(preview!, 'warning', [[`← Failed to write ${id}/ro/a.txt`, 'error'], [stopExplanation, 'toolOutput']]);
  });
}

function stoppedGroup(count: number, first = change, failed = 'ro/a.txt', action: 'write' | 'delete' = 'write') {
  const files = Array.from({ length: count }, (_, i) => ({
    path: `in${i}.txt`, diff: i === 0 ? first : change, additions: 1, deletions: 1,
  }));
  const group = groupDetails(files, () => false);
  const sample = action === 'delete' ? failedDeletions['STOP-remove-mid'] : stopped.HF2;
  const [, stop, skipped] = sample.details.classifications;
  const details = {
    ...group, complete: false, partial: true, stop_reason: 'failed_write', partialSummary: `${count} of ${count + 2} files applied`,
    classifications: [...group.classifications, { ...stop, requested_path: `${captures.cwd}/${failed}` },
      { ...skipped, requested_path: `${captures.cwd}/later.txt` }],
  };
  const patch = details.classifications.map(({ requested_path }, i) => {
    const header = `[${requested_path}#2543]`;
    if (i === count && action === 'delete') return `${header}\nREM`;
    return `${header}\nPUT 1:\n+${i === 0 && first === long ? 'z'.repeat(20_000) : 'X'}`;
  }).join('\n');
  return { details, args: { patch } };
}

for (const [count, footer] of [
  [6, hint], [7, hint], [8, '┃ … 1 more operation (Click to expand)'], [10, '┃ … 3 more operations (Click to expand)'],
] as const) {
  for (const expanded of [false, true]) test(`A04 ${count} applied, one stop, one skipped, expanded=${expanded}`, async () => {
    const { args, details } = stoppedGroup(count);
    const rows = (await renderResult('A04', args, details, 120, expanded)).map(row => row.trim());
    frame(rows);
    const titles = details.files.slice(0, expanded ? count : 7).map(({ path }, i) =>
      `┃ ← Edited ${path}` + (expanded || i === 0 ? '' : ' (…)'));
    const stop = '┃ ← Failed to write ro/a.txt';
    assert.deepEqual(rows.filter(row => row.startsWith('┃ ←')), [...titles, stop]);
    assert.equal(rows.filter(row => row.includes('1 + X')).length, expanded ? count : 1);
    assert.deepEqual(rows.slice(rows.indexOf(stop) - 1), ['┃', stop, '┃', `┃ ${stopExplanation}`, ...(expanded ? [] : ['┃', footer]), '┃']);
    assert.doesNotMatch(rows.join('\n'), /later\.txt|files applied/u);
  });
}

test('A04 ten first-diff rows and a clipped failed title do not displace the explanation', async () => {
  const { args, details } = stoppedGroup(1, long, `ro/${'q'.repeat(240)}.txt`);
  const [preview] = await resultFrames('A04', args, details, [40], false);
  const rows = preview!.map(row => plain(row).trim());
  frame(rows);
  assert.equal(rows.indexOf('┃ …'), 13);
  assert.equal(rows[14], '┃');
  assert.ok(rows[15]!.startsWith('┃ ← Failed to write'));
  assert.equal(rows.indexOf('┃', 15), 19);
  const full = await renderResult('A04', args, details, 40, true);
  const start = full.findIndex(row => row.includes('← Failed to write'));
  assert.ok(start >= 0);
  const prefix = full.slice(start, start + 4).map(row => row.trim());
  assert.deepEqual(rows.slice(15, 19), prefix);
  await checkFramePaint(preview!, 'warning', [[prefix.map(row => row.slice(1)).join(''), 'error']]);
  assert.deepEqual(rows.slice(-3), ['┃', hint, '┃']);
  assert.equal(rows.slice(20, -3).map(row => row.slice(1)).join('').replace(/\s/gu, ''), stopExplanation.replace(/\s/gu, ''));
});

function expectWriteStop(rows: string[], count: number, full: boolean) {
  frame(rows);
  assert.equal(rows.filter(row => row.includes('1 + X')).length, full ? count : 1);
  assert.equal(rows.filter(row => row.includes('← Edited')).length, full ? count : Math.min(count, 7));
  assert.equal(rows.filter(row => row.includes('← Failed to write')).length, 1);
  assert.ok(rows.includes(`┃ ${stopExplanation}`));
  assert.doesNotMatch(rows.join('\n'), /later\.txt|not_attempted/u);
  if (full) assert.doesNotMatch(rows.join('\n'), /Click to expand|\(…\)/u);
  else assert.equal(rows.at(-2), count === 8 ? '┃ … 1 more operation (Click to expand)' : '┃ … 3 more operations (Click to expand)');
}

for (const count of [8, 10]) {
  for (const completion of ['live', 'unmatched'] as const) test(`A10 ${count} applied before stop, ${completion} completion before turn end`, async () => {
    const { args, details } = stoppedGroup(count);
    const rows = await renderResult('A10', args, details, 120, completion);
    expectWriteStop(rows.map(row => row.trim()), count, completion === 'live');
  });

  test(`A10 ${count} applied: restored preview, global expansion, stop clicks and manual choice`, async () => {
    const h = fixture();
    try {
      await h.ready; await h.start();
      const { args, details } = stoppedGroup(count);
      const tool = restoredEdit(h, 'A10', args, details);
      const compact = await readyRows(tool);
      expectWriteStop(compact, count, false);
      tool.setExpanded(true);
      const full = await readyRows(tool);
      expectWriteStop(full, count, true);
      tool.setExpanded(false);
      assert.deepEqual(await readyRows(tool), compact);
      const heading = compact.indexOf('┃ ← Failed to write ro/a.txt');
      assert.ok(heading > 0);
      h.root.selection = true;
      assert.equal(clickFile(tool, heading, 120)?.handled, undefined);
      h.root.selection = false;
      assert.deepEqual(await readyRows(tool), compact);
      assert.equal(clickFile(tool, heading, 120)?.handled, true);
      assert.deepEqual(await readyRows(tool), full);
      tool.setExpanded(true); tool.setExpanded(false);
      assert.deepEqual(await readyRows(tool), full);
      assert.equal(clickFile(tool, full.indexOf(`┃ ${stopExplanation}`), 120, full.length)?.handled, true);
      assert.deepEqual(await readyRows(tool), compact);
    } finally { await h.stop(); }
  });
}

for (const [id, input] of Object.entries(stopped)) {
  test(`A10 ${id} identical views ignore stop clicks without preparation or redraw`, async () => {
    let preparations = 0;
    const h = fixture('tui', false, undefined, undefined, () => { preparations++; });
    try {
      await h.ready; await h.start();
      const tool = attachEdit(h, id, input.args, '/project');
      tool.updateResult({ content: input.content, isError: false, details: input.details }, false);
      const compact = await readyRows(tool);
      frame(compact);
      for (const expanded of [true, false]) {
        tool.setExpanded(expanded);
        const rows = await readyRows(tool);
        assert.deepEqual(rows, compact);
        const before = [preparations, h.root.requests];
        for (const target of ['← Failed to write', stopExplanation]) {
          const y = rows.findIndex(row => row.includes(target));
          assert.ok(y > 0);
          assert.equal(clickFile(tool, y, 120)?.handled, undefined);
        }
        await settled();
        assert.deepEqual([preparations, h.root.requests], before);
        assert.deepEqual(await readyRows(tool), compact);
      }
    } finally { await h.stop(); }
  });
}

// Observe the other owners: an identical-view card cannot reveal slot membership through its own rows.
const windowCases = { interim: 'A10', error: 'A10', short: 'A10', long: 'A10', deletion: 'A11', incompleteMove: 'A12', destination: 'A13', titleOnly: 'A14', unchangedOnly: 'A16', backup: 'A17', drift: 'A18' };
for (const [kind, rule] of Object.entries(windowCases)) test(`${rule} ${kind} result: rolling-window displacement`, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const writes = Array.from({ length: 10 }, (_, i) => addWrite(h, i));
    const full = () => writes.map((tool, i) => tool.render(80).join('\n').includes(`window_${i}_row_13`));
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.deepEqual(full(), Array(10).fill(true));
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const samples: Record<string, StoppedEdit> = {
      short: stopped.HF2, deletion: failedDeletions.HL10, incompleteMove: incompleteMoves.HF3, destination: destinationFailures['STOP-dest-mid'],
      titleOnly: mixedStops['MD-write']!,
      unchangedOnly: unchangedStops['NN-write']!,
      backup: backupStops.partial['same-remove']!,
      drift: driftStops['edit-remove']!,
    };
    const saved = samples[kind];
    const { args, details } = saved ?? stoppedGroup(10);
    const tool = attachEdit(h, rule, args, saved ? '/project' : captures.cwd);
    tool.markExecutionStarted();
    const result = { content: [], isError: kind === 'error', details };
    if (kind !== 'interim') h.events.get('tool_execution_end')!({ type: 'tool_execution_end', toolCallId: rule, toolName: 'edit', result, isError: result.isError }, h.ctx);
    tool.updateResult(result, kind === 'interim');
    tool.render(120);
    assert.deepEqual(full(), Array(10).fill(true));
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.deepEqual(full(), [kind === 'interim' || kind === 'error', ...Array(9).fill(true)]);
  } finally { await h.stop(); }
});

for (const manual of [false, true]) test(`A10 one stop stays open through nine newer cards; manual override=${manual}`, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const { args, details } = stoppedGroup(10);
    const tool = attachEdit(h, 'A10', args);
    completeLiveFile(h, tool, { content: [], isError: false, details });
    const full = await readyRows(tool);
    expectWriteStop(full, 10, true);
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.deepEqual(await readyRows(tool), full);
    if (manual) {
      assert.equal(clickFile(tool, 1, 120)?.handled, true);
      expectWriteStop(await readyRows(tool), 10, false);
      assert.equal(clickFile(tool, 1, 120)?.handled, true);
      assert.deepEqual(await readyRows(tool), full);
    }
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    for (let i = 0; i < 9; i++) addWrite(h, i);
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.deepEqual(await readyRows(tool), full);
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    addWrite(h, 9);
    assert.deepEqual(await readyRows(tool), full);
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    expectWriteStop(await readyRows(tool), 10, manual);
  } finally { await h.stop(); }
});

const failedDeletions: Record<'STOP-remove-mid' | 'STOP-remove-last' | 'HL10', StoppedEdit> =
  group('A11');

for (const [id, input] of Object.entries(failedDeletions)) {
  for (const expanded of [false, true]) for (const width of [34, 120, 121]) {
    test(`A11 ${id} failed deletion after edit at ${width}, expanded=${expanded}`, async () => {
      const saved = structuredClone(input);
      const [rows] = await resultFrames(id, input.args, input.details, [width], expanded, 1, '/project', input.content);
      assert.deepEqual(input, saved);
      const lines = rows!.map(row => plain(row).trim());
      frame(lines);
      const text = lines.join('\n');
      assert.doesNotMatch(text, /post\.txt|later\.txt|b\.txt|Failed to write|← Deleted|← Moved|files applied|\[file deleted\]|…|Click to expand/u);
      const blocks = lines.slice(1, -1).map(row => row.slice(1).trim()).join('\n').split('\n\n');
      assert.equal(blocks.length, 4);
      const squash = (s: string) => s.replace(/\s/gu, '');
      assert.equal(squash(blocks[0]!), squash(`← Edited ${id}/${id === 'HL10' ? 'a' : 'pre'}.txt`));
      assert.match(blocks[1]!, /one/u);
      assert.match(blocks[1]!, /X/u);
      assert.deepEqual(blocks.slice(2).map(squash), [squash(`← Failed to delete ${id}/ro/a.txt`), 'Executionstopped.']);
      if (width >= 120) assert.deepEqual(lines.slice(-5), ['┃', `┃ ← Failed to delete ${id}/ro/a.txt`, '┃', '┃ Execution stopped.', '┃']);
      await checkStopPaint(rows!, width, width >= 120, id, 'delete');
    });
  }
}

for (const id of ['STOP-remove-first', 'STOP-remove-only']) test(`A11 ${id} stays a final Pi error`, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const { args, error } = contract(id);
    assert.ok(error);
    const tool = attachEdit(h, id, args);
    tool.updateResult({ content: [{ type: 'text', text: error }], isError: true }, false);
    tool.setExpanded(true);
    const rows = await readyRows(tool);
    assert.ok(rows.includes('┃ edit failed') && rows.includes('┃ [error: tool call failed]'));
    assert.doesNotMatch(rows.join('\n'), /Failed to delete|Execution stopped|← Deleted/u);
  } finally { await h.stop(); }
});

function manyBeforeDeletion() {
  return stoppedGroup(8, change, 'ro/a.txt', 'delete');
}

for (const view of ['live', 'unmatched', false, true] as const) test(`A11 eight applied edits then deletion failure, view=${view}`, async () => {
  const { args, details } = manyBeforeDeletion();
  const rows = (await renderResult('A11', args, details, 120, view)).map(row => row.trim());
  frame(rows);
  const full = view === 'live' || view === true;
  assert.equal(rows.filter(row => row.includes('← Edited')).length, full ? 8 : 7);
  assert.equal(rows.filter(row => row.includes('1 + X')).length, full ? 8 : 1);
  const stop = '┃ ← Failed to delete ro/a.txt';
  assert.deepEqual(rows.slice(rows.indexOf(stop) - 1), ['┃', stop, '┃', '┃ Execution stopped.',
    ...(full ? [] : ['┃', '┃ … 1 more operation (Click to expand)']), '┃']);
  assert.doesNotMatch(rows.join('\n'), /later\.txt|may have been modified/u);
});

test('A11 click on the deletion explanation opens the whole card; global expansion preserves manual collapse', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const { args, details } = manyBeforeDeletion();
    const tool = restoredEdit(h, 'A11', args, details);
    const preview = await readyRows(tool);
    assert.ok(preview.includes('┃ … 1 more operation (Click to expand)'));
    const y = preview.indexOf('┃ Execution stopped.');
    assert.ok(y > 0);
    assert.equal(clickFile(tool, y, 120)?.handled, true);
    const full = await readyRows(tool);
    assert.equal(full.filter(row => row.includes('1 + X')).length, 8);
    assert.equal(clickFile(tool, full.indexOf('┃ ← Failed to delete ro/a.txt'), 120, full.length)?.handled, true);
    assert.deepEqual(await readyRows(tool), preview);
    tool.setExpanded(true);
    assert.deepEqual(await readyRows(tool), full);
    tool.setExpanded(false);
    assert.deepEqual(await readyRows(tool), preview);
  } finally { await h.stop(); }
});

const moveExplanation = 'Execution stopped. The destination was written, but the source could not be deleted.';
const incompleteMoves: Record<'HF3' | `STOP-unlink-${'first' | 'mid' | 'last' | 'only'}`, StoppedEdit> =
  group('A12');
const destinationExplanation = 'Execution stopped while writing the destination. It may have been modified.';
const destinationFailures = {
  'STOP-dest-mid': historicalResponse('STOP-dest-mid') as StoppedEdit,
  'STOP-dest-last': historicalResponse('STOP-dest-last') as StoppedEdit,
};

function checkWriteOrMoveFailure(id: string, input: StoppedEdit, label: string, title: string, explanation: string, earlierEdit: boolean) {
  for (const expanded of [false, true]) for (const width of [34, 120, 121]) {
    test(`${label} at ${width}, expanded=${expanded}`, async () => {
      const saved = structuredClone(input);
      const [rows] = await resultFrames(id, input.args, input.details, [width], expanded, 1, '/project', input.content);
      assert.deepEqual(input, saved);
      const lines = rows!.map(row => plain(row).trim());
      frame(lines);
      const blocks = lines.slice(1, -1).map(row => row.slice(1).trim()).join('\n').split('\n\n');
      const squash = (s: string) => s.replace(/\s/gu, '');
      assert.equal(blocks.length, earlierEdit ? 4 : 2);
      if (earlierEdit) {
        assert.equal(squash(blocks[0]!), squash(`← Edited ${id}/pre.txt`));
        assert.match(blocks[1]!, /one/u);
        assert.match(blocks[1]!, /X/u);
        assert.doesNotMatch(blocks[1]!, /\+\s*one/u);
      }
      assert.deepEqual(blocks.slice(-2).map(squash), [title, explanation].map(squash));
      if (width >= 120) assert.deepEqual(lines.slice(-5), ['┃', `┃ ${title}`, '┃', `┃ ${explanation}`, '┃']);
      if (width < 120) await checkFramePaint(rows!, 'warning', [[title, 'error'], [explanation, 'toolOutput']]);
      else await checkStopPaint(rows!, width, true, id, { title, explanation, earlierEdit });
    });
  }
}

const noMoveFiles = structuredClone(incompleteMoves.HF3);
Reflect.deleteProperty(noMoveFiles.details, 'files');
checkWriteOrMoveFailure('HF3', noMoveFiles, 'A26 missing file list does not erase a confirmed stop',
  '← Failed to move HF3/ro/a.txt → HF3/b.txt', moveExplanation, false);
const classifiedMove = structuredClone(noMoveFiles);
const failedSource = classifiedMove.details.classifications.find(entry => entry.role === 'mv_source');
assert.ok(failedSource);
failedSource.requested_path = '/project/reported.txt';
checkWriteOrMoveFailure('HF3', classifiedMove, 'A26 classified source overrides patch and prose',
  '← Failed to move reported.txt → HF3/b.txt', moveExplanation, false);

for (const [id, input] of Object.entries(incompleteMoves)) {
  checkWriteOrMoveFailure(id, input, `A12 ${id} written destination, failed source removal`,
    `← Failed to move ${id}/ro/a.txt → ${id}/${id === 'HF3' ? 'b' : 'out'}.txt`, moveExplanation,
    id === 'STOP-unlink-mid' || id === 'STOP-unlink-last');
}

for (const id of ['STOP-dest-mid', 'STOP-dest-last'] as const) {
  checkWriteOrMoveFailure(id, destinationFailures[id], `A13 ${id} failed destination, source identifies the move`,
    `← Failed to move ${id}/a.txt → ${id}/ro/a.txt`, destinationExplanation, true);
}

// Synthetic: the producer uses this status for some I/O failures, not for ordinary permission errors.
function syntheticDurabilityFailure(original: StoppedEdit) {
  const input = structuredClone(original);
  const failed = input.details.classifications.find(entry => 'classification' in entry && entry.classification === 'failed_write');
  assert.ok(failed && 'classification' in failed);
  failed.classification = 'failed_durability';
  Object.assign(input.details, { stop_reason: 'failed_durability' });
  input.content[0]!.text = input.content[0]!.text.replaceAll('failed_write', 'failed_durability');
  return input;
}

for (const id of ['STOP-write-mid', 'STOP-write-last'] as const) {
  checkWriteOrMoveFailure(id, syntheticDurabilityFailure(stopped[id]), `A19 ${id} uncertain primary write`,
    `← Failed to write ${id}/ro/a.txt`, stopExplanation, true);
}
for (const id of ['STOP-dest-mid', 'STOP-dest-last'] as const) {
  checkWriteOrMoveFailure(id, syntheticDurabilityFailure(destinationFailures[id]), `A19 ${id} uncertain destination write`,
    `← Failed to move ${id}/a.txt → ${id}/ro/a.txt`, destinationExplanation, true);
}

checkWriteOrMoveFailure('dest-fresh', contract('v074:dest-fresh') as StoppedEdit, 'A13 absent destination in a read-only directory',
  '← Failed to move dest-fresh/a.txt → dest-fresh/ro/absent.txt', destinationExplanation, true);

function checkOccupiedError(rows: string[], error: string) {
  assert.match(error, /MV destination already exists/u);
  assert.equal(rows[1], '┃ ← Edit');
  assert.ok(rows.includes('┃ [error: tool call failed]'));
  const body = rows.slice(3, -3).map(row => row.slice(1).trim()).join(' ');
  assert.equal(body, error);
  assert.doesNotMatch(rows.join('\n'), /Failed to move|Execution stopped|← Moved/u);
}

for (const id of ['STOP-dest-first', 'STOP-dest-mid', 'STOP-dest-last', 'STOP-dest-only'] as const) test(`A13 ${id} occupied destination is a final Pi error`, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const { args, error } = contract(id);
    assert.ok(error);
    const tool = attachEdit(h, id, args, '/project');
    tool.updateResult({ content: [{ type: 'text', text: error }], isError: true }, false);
    tool.setExpanded(true);
    const rows = await readyRows(tool);
    checkOccupiedError(rows, error);
  } finally { await h.stop(); }
});

for (const expanded of [false, true]) test(`A13 keep the attempted pair but not the next skipped pair, expanded=${expanded}`, async () => {
  const original = destinationFailures['STOP-dest-last'];
  const extended = structuredClone(original);
  const later = failedDeletions.HL10;
  extended.args.patch += `\n${later.args.patch.slice(later.args.patch.lastIndexOf('['))}`;
  extended.details.classifications.push(...structuredClone(later.details.classifications.slice(-2)));
  extended.details.partialSummary = '1 of 5 files applied';
  const skipped = later.content[0]!.text.split('\n').filter(line => line.startsWith('mv_'));
  extended.content[0]!.text = original.content[0]!.text.replace(original.details.partialSummary, extended.details.partialSummary)
    .replace('stop_reason:', `${skipped.join('\n')}\nstop_reason:`);
  const before = await stoppedView('STOP-dest-last', original, expanded);
  assert.ok(before.includes('← Failed to move STOP-dest-last/a.txt → STOP-dest-last/ro/a.txt'));
  assert.equal(await stoppedView('STOP-dest-last', extended, expanded), before);
});

test('A12 a lone incomplete move has a card but no click target when both views fit', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const { args, details } = incompleteMoves.HF3;
    const tool = attachEdit(h, 'HF3', args, '/project');
    tool.updateResult({ content: [], isError: false, details }, false);
    const rows = await readyRows(tool);
    assert.deepEqual(rows, ['┃', '┃ ← Failed to move HF3/ro/a.txt → HF3/b.txt', '┃', `┃ ${moveExplanation}`, '┃']);
    for (const y of [1, 3]) assert.equal(clickFile(tool, y, 120)?.handled, undefined);
    tool.setExpanded(true);
    assert.deepEqual(await readyRows(tool), rows);
  } finally { await h.stop(); }
});

function editsBeforeIncompleteMove(count: number) {
  const prior = Array.from({ length: count }, (_, i) => ({ path: `in${i}.txt`, diff: change, additions: 1, deletions: 1 }));
  const group = groupDetails([...prior, { path: 'out.txt', diff: moved, additions: 3, deletions: 0 }], () => false);
  const pair = incompleteMoves.HF3.details.classifications;
  const details = {
    ...group, complete: false, partial: true, stop_reason: 'failed_source_unlink', partialSummary: `${count + 1} of ${count + 2} files applied`,
    classifications: [...group.classifications.slice(0, count), { ...pair[0], requested_path: 'out.txt' },
      { ...pair[1], requested_path: `${captures.cwd}/ro/a.txt` }],
  };
  const patch = [...prior.map(({ path }) => `[${captures.cwd}/${path}#2543]\nPUT 1:\n+X`),
    `[${captures.cwd}/ro/a.txt#2543]\nMV out.txt`].join('\n');
  return { args: { patch }, details };
}

function editsBeforeFailedDestination(count: number) {
  const files = Array.from({ length: count }, (_, i) => ({ path: `in${i}.txt`, diff: change, additions: 1, deletions: 1 }));
  const group = groupDetails(files, () => false);
  const [, destination, source] = destinationFailures['STOP-dest-last'].details.classifications;
  const details = {
    ...group, complete: false, partial: true, stop_reason: 'failed_write', partialSummary: `${count} of ${count + 2} files applied`,
    classifications: [...group.classifications, { ...destination, requested_path: 'ro/a.txt' },
      { ...source, requested_path: `${captures.cwd}/a.txt` }],
  };
  const patch = [...files.map(({ path }) => `[${captures.cwd}/${path}#2543]\nPUT 1:\n+X`),
    `[${captures.cwd}/a.txt#2543]\nMV ro/a.txt`].join('\n');
  return { args: { patch }, details };
}

for (const [rule, build, incompleteTitle, explanation] of [
  ['A12', editsBeforeIncompleteMove, '┃ ← Failed to move ro/a.txt → out.txt', moveExplanation],
  ['A13', editsBeforeFailedDestination, '┃ ← Failed to move a.txt → ro/a.txt', destinationExplanation],
] as const) {
  for (const count of [7, 8]) for (const view of ['live', 'unmatched', false, true] as const) {
    test(`${rule} one reserved place after ${count} edits, view=${view}`, async () => {
      const { args, details } = build(count);
      const rows = (await renderResult(rule, args, details, 120, view)).map(row => row.trim());
      frame(rows);
      const full = view === true || view === 'live';
      assert.deepEqual(rows.filter(row => row.includes('←')), [
        ...Array.from({ length: full ? count : 7 }, (_, i) => `┃ ← Edited in${i}.txt${full || !i ? '' : ' (…)'}`), incompleteTitle,
      ]);
      assert.equal(rows.filter(row => row.includes('1 + X')).length, full ? count : 1);
      const expansion = count === 7 ? hint : '┃ … 1 more operation (Click to expand)';
      assert.deepEqual(rows.slice(rows.indexOf(incompleteTitle) - 1), ['┃', incompleteTitle, '┃', `┃ ${explanation}`,
        ...(full ? [] : ['┃', expansion]), '┃']);
    });
  }

  test(`${rule} restored move stop toggles the whole card and retains manual collapse across Ctrl+O`, async () => {
    const h = fixture();
    try {
      await h.ready; await h.start();
      const { args, details } = build(8);
      const tool = restoredEdit(h, rule, args, details);
      const preview = await readyRows(tool);
      assert.ok(preview.includes('┃ … 1 more operation (Click to expand)'));
      const y = preview.indexOf(`┃ ${explanation}`);
      assert.ok(y > 0);
      assert.equal(clickFile(tool, y, 120)?.handled, true);
      const full = await readyRows(tool);
      assert.equal(full.filter(row => row.includes('1 + X')).length, 8);
      assert.equal(clickFile(tool, full.indexOf(incompleteTitle), 120, full.length)?.handled, true);
      assert.deepEqual(await readyRows(tool), preview);
      tool.setExpanded(true);
      assert.deepEqual(await readyRows(tool), full);
      tool.setExpanded(false);
      assert.deepEqual(await readyRows(tool), preview);
    } finally { await h.stop(); }
  });
}

const mixedStops: Record<string, StoppedEdit> =
  stoppedReplayGroup('A14');

// These are the operations submitted in the capture, independent of the returned path records.
const sequences = ['D', 'M', 'MD', 'DE', 'EMD', 'MDMDMDMD'];
const stopKinds = ['write', 'remove', 'dest', 'unlink'] as const;
const scenarios = sequences.flatMap(sequence => stopKinds.map(kind => ({ id: `${sequence}-${kind}`, sequence, kind })));
scenarios.push({ id: 'MoveThenStop', sequence: 'M', kind: 'write' });

function stopText(id: string, kind: typeof stopKinds[number]) {
  const failed = `${id}/ro/a.txt`;
  return ({
    write: [`← Failed to write ${failed}`, stopExplanation],
    remove: [`← Failed to delete ${failed}`, 'Execution stopped.'],
    dest: [`← Failed to move ${id}/source.txt → ${failed}`, destinationExplanation],
    unlink: [`← Failed to move ${failed} → ${id}/out.txt`, moveExplanation],
  } as const)[kind];
}

for (const { id, sequence, kind } of scenarios) {
  const [title, explanation] = stopText(id, kind);
  for (const width of [34, 120, 121]) for (const expanded of [false, true]) {
    test(`A14 ${id} at ${width}, expanded=${expanded}`, async () => {
      const input = mixedStops[id]!;
      const saved = structuredClone(input);
      const [rows] = await resultFrames(id, input.args, input.details, [width], expanded, 1, '/project', input.content);
      assert.deepEqual(input, saved);
      const lines = rows!.map(row => plain(row).trim());
      frame(lines);
      const blocks: string[] = [], completed: string[] = [];
      for (const [i, op] of [...(expanded ? sequence : sequence.slice(0, 7))].entries()) {
        const path = `${id}/f${i}.txt`;
        const heading = op === 'D' ? `← Deleted ${path}` : op === 'M' ? `← Moved ${path} → ${id}/new${i}.txt` : `← Edited ${path}`;
        completed.push(heading);
        const hidden = op === 'E' && !expanded && i > 0;
        blocks.push(heading + (hidden ? ' (…)' : ''));
        if (op === 'E' && !hidden) {
          const reference = await renderResult('reference', { path }, { diff: change }, width);
          blocks.push(reference.slice(3, -1).map(row => row.trim().slice(1).trim()).join('\n'));
        }
      }
      blocks.push(title, explanation);
      if (!expanded && sequence === 'DE') blocks.push('… (Click to expand)');
      if (!expanded && sequence.length === 8) blocks.push('… 1 more operation (Click to expand)');
      const actual = lines.slice(1, -1).map(row => row.slice(1).trim()).join('\n').split('\n\n');
      const normalize = (value: string) => width < 120 ? value.replace(/\s/gu, '') : value;
      assert.deepEqual(actual.map(normalize), blocks.map(normalize));
      await checkStopPaint(rows!, width, width >= 120, id, { title, explanation, completed, earlierEdit: false });
    });
  }
}

for (const id of ['MD-write', 'MDMDMDMD-dest', 'DE-unlink']) {
  test(`A14 ${id} live completion, clicks and global expansion`, async () => {
    const h = fixture();
    try {
      await h.ready; await h.start();
      h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
      const { args, details } = mixedStops[id]!;
      const tool = attachEdit(h, id, args);
      completeLiveFile(h, tool, { content: [], isError: false, details });
      const full = await readyRows(tool);
      assert.ok(full.some(row => row.includes('← Failed to')));
      assert.doesNotMatch(full.join('\n'), /Click to expand|\(…\)/u);
      if (id === 'DE-unlink') assert.ok(full.some(row => row.includes('1 + X')));
      if (id === 'MDMDMDMD-dest') assert.ok(full.includes(`┃ ← Deleted ${id}/f7.txt`));
      h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
      assert.deepEqual(await readyRows(tool), full);
      const identical = id === 'MD-write';
      assert.equal(clickFile(tool, 1, 120)?.handled, identical ? undefined : true);
      const compact = await readyRows(tool);
      if (identical) assert.deepEqual(compact, full);
      else assert.match(compact.join('\n'), /Click to expand/u);
      tool.setExpanded(true);
      assert.deepEqual(await readyRows(tool), full);
      tool.setExpanded(false);
      assert.deepEqual(await readyRows(tool), compact);
    } finally { await h.stop(); }
  });
}

const omissionNotice = 'Diff unavailable: the tool reported truncation.';
const omissionReason = 'The tool did not return the file diffs because the response size limit was exceeded.';
const stats = '1 line added, 1 line removed';
const omittedStops: typeof mixedStops = stoppedReplayGroup('A15');

// L replaces one line with a 76,000-character line. E replaces it with one character.
const omittedCases = ['L', 'DL', 'LE', 'EL', 'D', 'M', 'MDMDMDMDL'].flatMap(sequence =>
  stopKinds.map(kind => ({ id: `${sequence}-${kind}`, sequence, kind })));
omittedCases.push({ id: 'HZ7', sequence: 'L', kind: 'write' });

for (const { id, sequence, kind } of omittedCases) {
  const [title, explanation] = stopText(id, kind);
  const lostBody = sequence !== 'D' && sequence !== 'M';
  const headings = [...sequence].map((op, i) => {
    const path = id === 'HZ7' ? 'HZ7/a.txt' : `${id}/f${i}.txt`;
    if (op === 'D') return `← Deleted ${path}`;
    if (op === 'M') return `← Moved ${path} → ${id}/new${i}.txt`;
    return `← Edited ${path}`;
  });
  for (const expanded of [false, true]) for (const width of [34, 120]) {
    test(`A15 ${id} at ${width}, expanded=${expanded}`, async () => {
      const input = omittedStops[id]!;
      const saved = structuredClone(input);
      const [rows] = await resultFrames(id, input.args, input.details, [width], expanded, 1, '/project', input.content);
      assert.deepEqual(input, saved);
      const completed = expanded ? headings : headings.slice(0, 7);
      const expected = completed.flatMap((heading, i) => {
        if (!heading.startsWith('← Edited')) return [heading];
        return expanded || i === 0 ? [heading, stats] : [`${heading} (…)`];
      });
      expected.push(title, explanation);
      if (lostBody) expected.push(omissionNotice, omissionReason);
      if (!expanded && sequence === 'MDMDMDMDL') expected.push('… 2 more operations (Click to expand)');
      if (!expanded && ['DL', 'LE', 'EL'].includes(sequence)) expected.push('… (Click to expand)');
      await checkStopPaint(rows!, width, width >= 120, id, { title, explanation, completed, earlierEdit: false, omitted: lostBody });
      const actual = rows!.slice(1, -1).map(row => plain(row).trim().slice(1).trim()).join('\n').split('\n\n');
      const normalize = (value: string) => width === 34 ? value.replace(/\s/gu, '') : value;
      assert.deepEqual(actual.map(normalize), expected.map(normalize));
    });
  }
}

for (const id of ['HZ7', 'DL-remove', 'MDMDMDMDL-dest', 'M-unlink']) {
  test(`A15 ${id} warning is not a hidden body or an expansion trigger`, async () => {
    const h = fixture();
    try {
      await h.ready; await h.start();
      h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
      const { args, details } = id === 'M-unlink' ? contract('a15:M-unlink') : omittedStops[id]!;
      assert.ok(details && Array.isArray(details.files));
      const tool = attachEdit(h, id, args);
      completeLiveFile(h, tool, { content: [], isError: false, details: { ...details, files: details.files } });
      const full = await readyRows(tool);
      assert.ok(full.some(row => row.includes('← Failed to')));
      const warning = id !== 'M-unlink';
      assert.equal(full.some(row => row.includes(stats)), warning);
      assert.equal(full.some(row => row.includes(omissionReason)), warning);
      h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
      const canToggle = id === 'DL-remove' || id === 'MDMDMDMDL-dest';
      assert.equal(clickFile(tool, 1, 120)?.handled, canToggle ? true : undefined);
      const preview = await readyRows(tool);
      if (canToggle) {
        assert.ok(preview.some(row => row.includes(omissionReason)));
        assert.doesNotMatch(preview.join('\n'), /line added/u);
        assert.match(preview.join('\n'), /Click to expand/u);
      } else assert.deepEqual(preview, full);
      tool.setExpanded(true);
      assert.deepEqual(await readyRows(tool), full);
    } finally { await h.stop(); }
  });
}

const unchangedStops: typeof mixedStops = stoppedReplayGroup('A16');

// In the last seven controls, empty deletions and moves to identical text also have zero counts.
const unchangedCases = ['N', 'NN', 'NE', 'EN', 'ND', 'MN', 'NNNNNNNE', 'NL', 'LN'].flatMap(sequence =>
  stopKinds.map(kind => ({ id: `${sequence}-${kind}`, sequence, kind })));
for (const sequence of ['D', 'M', 'NDM']) for (const kind of ['write', 'unlink'] as const) {
  unchangedCases.push({ id: `${sequence}-${kind}`, sequence, kind });
}
unchangedCases.push({ id: 'identical-N-unlink', sequence: 'N', kind: 'unlink' });

for (const { id, sequence, kind } of unchangedCases) {
  const folder = id.replace(/^identical-/u, '');
  const [title, explanation] = stopText(folder, kind);
  for (const expanded of [false, true]) for (const width of [34, 120]) {
    test(`A16 ${id} at ${width}, expanded=${expanded}`, async () => {
      const input = unchangedStops[id]!;
      const saved = structuredClone(input);
      const [rows] = await resultFrames(id, input.args, input.details, [width], expanded, 1, '/project', input.content);
      assert.deepEqual(input, saved);
      const lines = rows!.map(row => plain(row).trim());
      frame(lines);
      const expected: string[] = [], completed: string[] = [];
      for (const [i, op] of [...(expanded ? sequence : sequence.slice(0, 7))].entries()) {
        const path = `${folder}/f${i}.txt`;
        const heading = op === 'N' ? `← Unchanged ${path}` : op === 'D' ? `← Deleted ${path}` :
          op === 'M' ? `← Moved ${path} → ${folder}/new${i}.txt` : `← Edited ${path}`;
        completed.push(heading);
        const hidden = !expanded && i > 0 && (op === 'E' || op === 'L');
        expected.push(heading + (hidden ? ' (…)' : ''));
        if (hidden) continue;
        if (op === 'L') expected.push(stats);
        if (op === 'E') {
          const reference = await renderResult('reference', { path }, { diff: change }, width);
          expected.push(reference.slice(3, -1).map(row => row.trim().slice(1).trim()).join('\n'));
        }
      }
      expected.push(title, explanation);
      const omitted = sequence === 'NL' || sequence === 'LN';
      if (omitted) expected.push(omissionNotice, omissionReason);
      if (!expanded && sequence === 'NNNNNNNE') expected.push('… 1 more operation (Click to expand)');
      if (!expanded && (sequence === 'NE' || sequence === 'NL')) expected.push('… (Click to expand)');
      const actual = lines.slice(1, -1).map(row => row.slice(1).trim()).join('\n').split('\n\n');
      const normalize = (value: string) => width === 34 ? value.replace(/\s/gu, '') : value;
      assert.deepEqual(actual.map(normalize), expected.map(normalize));
      await checkStopPaint(rows!, width, width >= 120, id, { title, explanation, completed, earlierEdit: false, omitted });
    });
  }
}

for (const id of ['NN-write', 'NE-remove', 'NNNNNNNE-dest', 'NL-unlink']) {
  test(`A16 ${id} live completion and whole-card expansion`, async () => {
    const h = fixture();
    try {
      await h.ready; await h.start();
      h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
      const { args, details } = unchangedStops[id]!;
      const tool = attachEdit(h, id, args);
      completeLiveFile(h, tool, { content: [], isError: false, details });
      const full = await readyRows(tool);
      assert.ok(full.includes(`┃ ← Unchanged ${id}/f0.txt`));
      assert.ok(full.some(row => row.includes('← Failed to')));
      const identical = id === 'NN-write';
      const body = id === 'NL-unlink' ? stats : '1 + X';
      if (!identical) assert.ok(full.some(row => row.includes(body)));
      h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
      assert.deepEqual(await readyRows(tool), full);
      assert.equal(clickFile(tool, 1, 120)?.handled, identical ? undefined : true);
      const preview = await readyRows(tool);
      if (identical) assert.deepEqual(preview, full);
      else {
        assert.ok(!preview.some(row => row.includes(body)));
        assert.match(preview.join('\n'), /Click to expand/u);
      }
      tool.setExpanded(true);
      assert.deepEqual(await readyRows(tool), full);
      tool.setExpanded(false);
      assert.deepEqual(await readyRows(tool), preview);
    } finally { await h.stop(); }
  });
}

const backupStops: {
  partial: typeof mixedStops;
  errors: Record<string, { args: { patch: string }; error: string }>;
} = { partial: stoppedReplayGroup('A17partial'), errors: group('A17errors') };
const backupExplanation = 'Execution stopped. The tool could not prepare a backup.';
const backupKinds = ['write', 'remove', 'existing', 'new', 'source', 'sourceExisting'];
const backupCases = ['edit', 'same'].flatMap(prefix => backupKinds.map(kind => `${prefix}-${kind}`));

const driftStops = stoppedReplayGroup<typeof mixedStops>('A18');
const driftExplanation = 'Execution stopped. The tool could not confirm the expected file state.';
const driftCases = ['edit-write', 'edit-remove', 'edit-source', 'edit-existing', 'edit-sourceExisting', 'eight-source', 'large-source'];

for (const [rule, inputs, explanation, ids] of [
  ['A17', backupStops.partial, backupExplanation, [...backupCases, 'eight-source', 'large-source']],
  ['A18', driftStops, driftExplanation, driftCases],
] as const) for (const id of ids) {
  const title = id.endsWith('-write') ? `← Failed to edit ${id}/stop.txt` :
    id.endsWith('-remove') ? `← Failed to delete ${id}/stop.txt` :
    id.includes('-source') ? `← Failed to move ${id}/stop.txt → ${id}/out.txt` :
    `← Failed to move ${id}/source.txt → ${id}/stop.txt`;
  for (const expanded of [false, true]) for (const width of [34, 120, 121]) {
    test(`${rule} ${id} at ${width}, expanded=${expanded}`, async () => {
      const input = inputs[id]!;
      const saved = structuredClone(input);
      const [rows] = await resultFrames(id, input.args, input.details, [width], expanded, 1, '/project', input.content);
      assert.deepEqual(input, saved);
      const lines = rows!.map(row => plain(row).trim());
      frame(lines);
      const omitted = id === 'large-source';
      const eight = id === 'eight-source';
      const hasDiff = id.startsWith('edit-') || (eight && rule === 'A18');
      const completed: string[] = [];
      if (hasDiff) completed.push(`← Edited ${id}/ok.txt`);
      if (omitted) completed.push(`← Edited ${id}/f0.txt`);
      if (id.startsWith('same-')) completed.push(`← Unchanged ${id}/ok.txt`);
      if (eight) {
        const visibleUnchanged = (expanded ? 8 : 7) - completed.length;
        for (let i = 0; i < visibleUnchanged; i++) completed.push(`← Unchanged ${id}/f${i}.txt`);
      }
      const expected = [...completed];
      if (hasDiff) {
        const reference = await renderResult('reference', { path: `${id}/ok.txt` }, { diff: change }, width);
        expected.splice(1, 0, reference.slice(3, -1).map(row => row.trim().slice(1).trim()).join('\n'));
      }
      if (omitted) expected.push(rule === 'A18' ? '1 line added, 1000 lines removed' : stats);
      expected.push(title, explanation);
      if (omitted) expected.push(omissionNotice, omissionReason);
      if (id === 'eight-source' && !expanded) expected.push('… 1 more operation (Click to expand)');
      const actual = lines.slice(1, -1).map(row => row.slice(1).trim()).join('\n').split('\n\n');
      const normalize = (value: string) => width === 34 ? value.replace(/\s/gu, '') : value;
      assert.deepEqual(actual.map(normalize), expected.map(normalize));
      await checkStopPaint(rows!, width, width >= 120, id, { title, explanation, completed, earlierEdit: false, omitted });
    });
  }
}

for (const kind of backupKinds) test(`A17 first-${kind} uses the ordinary Pi error`, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const id = `first-${kind}`;
    const { args, error } = backupStops.errors[id]!;
    const tool = attachEdit(h, id, args, '/project');
    tool.updateResult({ content: [{ type: 'text', text: error }], isError: true }, false);
    tool.setExpanded(true);
    const rows = await readyRows(tool);
    if (kind === 'existing' || kind === 'sourceExisting') checkOccupiedError(rows, error);
    else assert.ok(rows.includes('┃ edit failed') && rows.includes('┃ [error: tool call failed]'));
    assert.doesNotMatch(rows.join('\n'), /Failed to |Execution stopped|prepare a backup/u);
  } finally { await h.stop(); }
});

for (const [rule, inputs, explanation, id, last] of [
  ['A17', backupStops.partial, backupExplanation, 'same-write', undefined],
  ['A17', backupStops.partial, backupExplanation, 'eight-source', 'f7.txt'],
  ['A18', driftStops, driftExplanation, 'edit-write', undefined],
  ['A18', driftStops, driftExplanation, 'eight-source', 'f6.txt'],
] as const) test(`${rule} ${id} live completion and expansion`, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const { args, details } = inputs[id]!;
    const tool = attachEdit(h, id, args, '/project');
    completeLiveFile(h, tool, { content: [], isError: false, details });
    const full = await readyRows(tool);
    assert.ok(full.includes(`┃ ${explanation}`));
    if (last) assert.ok(full.includes(`┃ ← Unchanged ${id}/${last}`));
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.deepEqual(await readyRows(tool), full);
    assert.equal(clickFile(tool, 1, 120)?.handled, last ? true : undefined);
    const preview = await readyRows(tool);
    if (last) {
      assert.ok(preview.includes(`┃ ${explanation}`));
      assert.ok(preview.includes('┃ … 1 more operation (Click to expand)'));
      assert.ok(!preview.join('\n').includes(last));
    } else assert.deepEqual(preview, full);
    tool.setExpanded(true);
    assert.deepEqual(await readyRows(tool), full);
    tool.setExpanded(false);
    assert.deepEqual(await readyRows(tool), preview);
  } finally { await h.stop(); }
});

// A future reason is a synthetic variation, not a new producer contract.
function unfamiliarStop(input: StoppedEdit) {
  const copy = structuredClone(input);
  Object.assign(copy.details, { stop_reason: 'future_stop' });
  return copy;
}

checkWriteOrMoveFailure('HF3', unfamiliarStop(incompleteMoves.HF3), 'A20 source removal failure still identifies one incomplete move',
  '← Failed to move HF3/ro/a.txt → HF3/b.txt', moveExplanation, false);
checkWriteOrMoveFailure('STOP-write-mid', unfamiliarStop(stopped['STOP-write-mid']), 'A20 preserve independent evidence of an uncertain write',
  '← Failed to write STOP-write-mid/ro/a.txt', stopExplanation, true);

function unlocatedStop(count: number) {
  const { args, details } = stoppedGroup(count);
  // The saved request and prose still name candidate paths. Neither identifies an attempted operation.
  Object.assign(details.classifications[count]!, { classification: 'unrecognized_result', mutation_state: 'unmutated' });
  return { args, details: { ...details, stop_reason: 'future_stop' } };
}

for (const expanded of [false, true]) test(`A20 unmatched cause cannot imply a possible write, expanded=${expanded}`, async () => {
  const { args, details, content } = unfamiliarStop(stopped.HF2);
  Object.assign(details.classifications[1]!, { mutation_state: 'unmutated' });
  const rows = (await renderResult('HF2', args, details, 120, expanded, content)).map(row => row.trim());
  frame(rows);
  assert.ok(rows.includes('┃ ← Edited HF2/a.txt'));
  assert.ok(rows.includes('┃ Execution stopped.'));
  assert.doesNotMatch(rows.join(''), /may have been modified|backup|expected file state|future_stop/u);
});

for (const expanded of [false, true]) for (const width of [120, 121]) {
  for (const [id, title] of [
    ['edit-write', '← Failed to edit edit-write/stop.txt'],
    ['edit-remove', '← Failed to delete edit-remove/stop.txt'],
    ['edit-source', '← Failed to move edit-source/stop.txt → edit-source/out.txt'],
  ] as const) test(`A20 ${id} known attempt without a recognized reason at ${width}, expanded=${expanded}`, async () => {
    const { args, details, content } = unfamiliarStop(backupStops.partial[id]!);
    const [raw] = await resultFrames(id, args, details, [width], expanded, 1, '/project', content);
    const rows = raw!.map(row => plain(row).trim());
    const completed = [`← Edited ${id}/ok.txt`];
    await checkStopPaint(raw!, width, true, id, { title, explanation: 'Execution stopped.', completed, earlierEdit: false });
    assert.deepEqual(rows.filter(row => row.startsWith('┃ ←')), [`┃ ${completed[0]}`, `┃ ${title}`]);
    assert.ok(rows.some(row => row.includes('1 + X')));
    assert.deepEqual(rows.slice(-5), ['┃', `┃ ${title}`, '┃', '┃ Execution stopped.', '┃']);
    assert.doesNotMatch(rows.join('\n'), /future_stop|files applied|later\.txt|backup/u);
  });

  for (const count of [1, 8, 9]) test(`A20 no failed path after ${count} confirmed edits at ${width}, expanded=${expanded}`, async () => {
    const { args, details } = unlocatedStop(count);
    const [raw] = await resultFrames('A20', args, details, [width], expanded, 1, '/project', stopped.HF2.content);
    await checkStopPaint(raw!, width, false, 'A20');
    const rows = raw!.map(row => plain(row).trim());
    const visible = expanded ? count : Math.min(8, count);
    assert.deepEqual(rows.filter(row => row.startsWith('┃ ←')), details.files.slice(0, visible).map(({ path }, i) =>
      `┃ ← Edited ${path}${!expanded && i ? ' (…)': ''}`));
    assert.equal(rows.filter(row => row.includes('1 + X')).length, expanded ? count : 1);
    const tail = ['┃', '┃ Execution stopped.', '┃'];
    if (!expanded && count > 1) tail.push(count === 9 ? '┃ … 1 more operation (Click to expand)' : hint, '┃');
    assert.deepEqual(rows.slice(-tail.length), tail);
    assert.equal(rows.filter(row => row.includes('Execution stopped.')).length, 1);
    assert.doesNotMatch(rows.join('\n'), /ro\/|later\.txt|HF2|files applied|future_stop|unrecognized_result|Failed to/u);
  });
}

for (const expanded of [true, false]) test(`A20 unlocated stop retains omission notice and error rows, expanded=${expanded}`, async () => {
  const input = unfamiliarStop(backupStops.partial['large-source']!);
  input.details.classifications = input.details.classifications.slice(0, 1);
  const diagnostics = Array.from({ length: 6 }, (_, i) => ({ severity: 'error', message: `message-${i}` }));
  const rows = (await renderResult('A20', input.args, { ...input.details, diagnostics }, 120, expanded, input.content)).map(row => row.trim());
  frame(rows);
  const expected = ['┃ ← Edited large-source/f0.txt', `┃ ${stats}`, '┃ Execution stopped.',
    `┃ ${omissionNotice}`, `┃ ${omissionReason}`, ...diagnostics.slice(0, expanded ? 6 : 4).map(d => `┃ Error: ${d.message}`)];
  if (!expanded) expected.push('┃ … 2 more errors', hint);
  assert.deepEqual(rows.filter(row => row !== '┃'), expected);
});

test('A20 live opening and click on a pathless stop use the whole card', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const { args, details } = unlocatedStop(9);
    const tool = attachEdit(h, 'A20', args);
    completeLiveFile(h, tool, { content: [], isError: false, details });
    const full = await readyRows(tool);
    assert.ok(full.includes('┃ ← Edited in8.txt'));
    const stop = '┃ Execution stopped.';
    assert.ok(full.includes(stop));
    assert.equal(clickFile(tool, full.indexOf(stop), 120, full.length)?.handled, true);
    const preview = await readyRows(tool);
    assert.ok(preview.includes(stop));
    assert.ok(preview.includes('┃ … 1 more operation (Click to expand)'));
    assert.equal(clickFile(tool, preview.indexOf(stop), 120)?.handled, true);
    assert.deepEqual(await readyRows(tool), full);
  } finally { await h.stop(); }
});

for (const expanded of [false, true]) test(`A14 G08 partial files override request order expanded=${expanded}`, async () => {
  const { args, details, content } = mixedStops['DE-write']!;
  const rows = (await renderResult('DE-write', args, { ...details, files: [...details.files].reverse() }, 120, expanded, content)).map(row => row.trim());
  frame(rows);
  assert.deepEqual(rows.filter(row => row.startsWith('┃ ←')), ['┃ ← Edited DE-write/f1.txt', '┃ ← Deleted DE-write/f0.txt', '┃ ← Failed to write DE-write/ro/a.txt']);
  assert.ok(rows.slice(2, rows.indexOf('┃ ← Deleted DE-write/f0.txt')).some(row => row.includes('1 + X')));
  assert.deepEqual(rows.slice(-3), ['┃', `┃ ${stopExplanation}`, '┃']);
});

for (const isError of [false, true]) test(`A01 P01 interim evidence cannot select the final result, Pi error=${isError}`, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const { args, details, content } = stopped.HF2;
    const tool = attachEdit(h, 'HF2', args);
    tool.markExecutionStarted();
    tool.updateResult({ content, details, isError: false }, true);
    const pending = await readyRows(tool);
    assert.equal(clickFile(tool, 0, 120, pending.length)?.handled, undefined);
    assert.equal(pending[0]!.slice(1), ' edit HF2/a.txt, HF2/ro/a.txt, HF2/b.txt');
    tool.setExpanded(true);
    assert.deepEqual((await readyRows(tool)).slice(1), ['Waiting for file content.']);
    tool.setExpanded(false);
    const result = { content: isError ? [{ type: 'text', text: 'Rejected.' }] : content, details, isError };
    h.events.get('tool_execution_end')!({ type: 'tool_execution_end', toolCallId: 'HF2', toolName: 'edit', result, isError }, h.ctx);
    tool.updateResult(result, false);
    const rows = await readyRows(tool);
    if (isError) {
      assert.deepEqual(rows, ['← edit HF2/a.txt, HF2/ro/a.txt, HF2/b.txt']);
      tool.setExpanded(true);
      assert.deepEqual((await readyRows(tool)).filter(row => row !== '┃'), ['┃ ← Edit', '┃ Rejected.', '┃ [error: tool call failed]']);
    } else {
      assert.ok(rows.includes('┃ ← Edited HF2/a.txt'));
      assert.ok(rows.includes('┃ ← Failed to write HF2/ro/a.txt'));
    }
  } finally { await h.stop(); }
});
