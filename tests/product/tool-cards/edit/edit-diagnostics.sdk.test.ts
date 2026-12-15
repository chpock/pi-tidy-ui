import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { captures, detailsFor, group } from '../../../fixtures/tool-adapters/aft/edit/inputs.ts';
import test from 'node:test';
import { ToolExecutionComponent } from '@earendil-works/pi-coding-agent';
import { initTheme } from '../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
import { cardInputTheme, installTidyUi, plain, Root } from '../../../fixtures/contracts/sdk-contract-support.ts';
import { clickFile, fixture } from '../../syntax/entry/support/entry-fixture.ts';
import { CardSources } from '../../../../src/syntax/cards.ts';
import { observeSyntaxLocalWork } from '../../../fixtures/syntax/syntax-local-work.ts';
import { renderers, resultFrames, renderResult, frame, restoredEdit, readyRows } from '../../../fixtures/presentation/edit-card-fixture.ts';

initTheme('dark', false);

const change = '-1 one\n+1 X\n 2 two\n 3 three';
const long = `-1 one\n+1 ${'z'.repeat(20_000)}\n 2 two\n 3 three`;
const hint = '┃ … (Click to expand)';
const stopExplanation = 'Execution stopped. The file may have been modified.';

type StoppedEdit = {
  args: { patch: string };
  details: { classifications: { requested_path: string }[]; partialSummary: string };
  content: { type: string; text: string }[];
};
const stopped: Record<'HF2' | 'HL8' | 'STOP-write-mid' | 'STOP-write-last', StoppedEdit> =
  group('A01');

// The captured edits did not include LSP diagnostics. Exercise the adapter's saved shape explicitly.
const diagnosticErrors = Array.from({ length: 5 }, (_, i) => ({ severity: 'error', line: i + 1, message: `problem-${i + 1}` }));
function diagnosticEdit(mode: 'ordinary' | 'hashline' | 'group', diagnostics: unknown[]) {
  const path = 'HP2/a.txt', diff = '-1 one\n+1 new\n 2 two\n 3 three';
  const { patch } = captures.cases.find(c => c.id === (mode === 'group' ? 'HG1' : 'HP2'))!;
  const args: Record<string, string> = mode === 'ordinary' ? { path } : { patch };
  const details = { ...detailsFor(mode === 'group' ? 'HG1' : 'HP2'), diagnostics };
  return { args, details: mode === 'ordinary' ? { diff, diagnostics } : details };
}

for (const mode of ['ordinary', 'hashline', 'group'] as const) {
  for (const count of [1, 4, 5]) for (const expanded of [false, true]) {
    test(`A05 ${mode} ${count} short error messages, expanded=${expanded}`, async () => {
      const { args, details } = diagnosticEdit(mode, diagnosticErrors.slice(0, count));
      const rows = await renderResult('A05', args, details, 120, expanded);
      frame(rows);
      const visible = expanded ? count : Math.min(4, count);
      assert.deepEqual(rows.join('\n').match(/Error \[\d+\]: problem-\d+/gu) ?? [],
        diagnosticErrors.slice(0, visible).map(d => `Error [${d.line}]: ${d.message}`));
      assert.doesNotMatch(rows.join('\n'), /tool call failed|RESULT_BODY/u);
    });
  }

  test(`A05 ${mode} filter and format like the full view`, async () => {
    const { args, details } = diagnosticEdit(mode, [null, { severity: 'warning', message: 'IGNORE' },
      { severity: 1, message: 'IGNORE' }, { severity: 'error', message: 77 },
      { severity: 'error', line: -1, message: 'bad\n  token' }, { severity: 'error', line: 42, message: 'missing name' }]);
    const rows = await renderResult('A05', args, details, 120, false);
    frame(rows);
    assert.match(rows.join('\n'), /Error: bad token[\s\S]+Error \[42\]: missing name/u);
    assert.doesNotMatch(rows.join('\n'), /IGNORE|Error: 77|\[-1\]/u);
  });

  test(`A05 ${mode} one wrapped error fills the allowance, resize reveals the next`, async () => {
    const { args, details } = diagnosticEdit(mode, [
      { severity: 'error', message: 'q'.repeat(100) }, { severity: 'error', message: 'next-error' },
    ]);
    const frames = await resultFrames('A05', args, details, [25, 120, 25], false);
    for (const [i, raw] of frames.entries()) {
      const rows = raw.map(plain);
      frame(rows);
      const start = rows.findIndex(row => row.includes('Error:'));
      assert.ok(start >= 0);
      if (i === 1) {
        assert.ok(rows[start]!.includes('q'.repeat(100)));
        assert.match(rows.join('\n'), /Error: next-error/u);
      } else {
        assert.ok(rows[start + 3]!.includes('q'));
        assert.doesNotMatch(rows.slice(start + 4).join('\n'), /q|next-error/u);
      }
    }
  });
}

test('A05 ordinary edit refreshes diagnostic text and line when the array is reused', async () => {
  const root = new Root();
  const tool = new ToolExecutionComponent('edit', 'A05', { path: 'a.txt' }, undefined, renderers, root as never, captures.cwd);
  root.addChild(tool);
  const controller = installTidyUi(root, () => cardInputTheme);
  const entry = { severity: 'error', message: 'original', line: 2 };
  try {
    tool.setArgsComplete(); tool.markExecutionStarted();
    tool.updateResult({ content: [], details: { diff: change, diagnostics: [entry] }, isError: false }, false);
    tool.setExpanded(false);
    for (const [line, message] of [[2, 'original'], [2, 'replaced'], [7, 'replaced']] as const) {
      Object.assign(entry, { line, message });
      tool.invalidate(); tool.render(120);
      await new Promise<void>(resolve => setImmediate(resolve));
      const text = tool.render(120).map(plain).join('\n');
      assert.deepEqual(text.match(/Error \[\d+\]: \w+/gu), [`Error [${line}]: ${message}`]);
    }
  } finally { controller.restore(); }
});

test('A05 diagnostics do not consume the ten ordinary diff rows', async () => {
  const args = { path: 'long.txt' };
  const reference = await renderResult('reference', args, { diff: long }, 120, false);
  const rows = await renderResult('A05', args, { diff: long, diagnostics: diagnosticErrors }, 120, false);
  assert.deepEqual(rows.slice(3, 13), reference.slice(3, 13));
  assert.equal(rows.filter(row => row.includes('problem-')).length, 4);
});

test('A05 error diagnostics do not displace the A04 uncertainty message', async () => {
  const { args, details, content } = stopped.HF2;
  const [rows] = await resultFrames('A05', args, { ...details, diagnostics: diagnosticErrors }, [120], false, 1, '/project', content);
  const text = rows!.map(plain).join('\n');
  assert.ok(text.includes(stopExplanation));
  assert.equal(text.match(/problem-\d+/gu)?.length, 4);
});

const warning = { severity: 'warning', message: 'unused variable' };
for (const mode of ['ordinary', 'hashline', 'group'] as const) {
  for (const expanded of [false, true]) {
    for (const [label, ignored] of [
      ['warning only', [warning]],
      ['no eligible errors', [null, { severity: 'info', message: 'note' }, { severity: 'error', message: 42 }, { message: 'no severity' }]],
    ] as const) test(`A06 ${mode} ${label} matches an empty array, expanded=${expanded}`, async () => {
      const { args, details } = diagnosticEdit(mode, []);
      const reference = await renderResult('A06', args, details, 120, expanded);
      frame(reference);
      assert.equal(reference.some(row => row.includes('Click to expand')), mode === 'group' && !expanded);
      const actual = await renderResult('A06', args, { ...details, diagnostics: ignored }, 120, expanded);
      assert.deepEqual(actual, reference);
    });

    test(`A06 ${mode} ignored warnings leave room for four errors, expanded=${expanded}`, async () => {
      const { args, details } = diagnosticEdit(mode, [warning, ...diagnosticErrors.slice(0, 4), warning]);
      const rows = await renderResult('A06', args, details, 120, expanded);
      frame(rows);
      const text = rows.join('\n');
      assert.deepEqual(text.match(/problem-\d+/gu), ['problem-1', 'problem-2', 'problem-3', 'problem-4']);
      assert.doesNotMatch(text, /unused variable|Diagnostics available/u);
      assert.equal(text.includes('Click to expand'), mode === 'group' && !expanded);
    });
  }
}

for (const mode of ['ordinary', 'hashline'] as const) {
  for (const expanded of [false, true]) test(`A06 ${mode} changing severity in place removes the last error, expanded=${expanded}`, async () => {
    const h = fixture('tui', false);
    try {
      await h.ready; await h.start();
      const entry = { severity: 'error', message: 'missing value' };
      const { args, details } = diagnosticEdit(mode, [entry]);
      const tool = restoredEdit(h, 'A06', args, details);
      tool.setExpanded(expanded);
      const before = await readyRows(tool);
      assert.ok(before.includes('┃ Error: missing value'));
      entry.severity = 'warning';
      tool.invalidate();
      const after = await readyRows(tool);
      frame(after);
      assert.doesNotMatch(after.join('\n'), /missing value|Diagnostics available|Click to expand/u);
      assert.equal(clickFile(tool, 1, 120)?.handled, undefined);
      entry.severity = 'error';
      tool.invalidate();
      assert.deepEqual(await readyRows(tool), before);
    } finally { await h.stop(); }
  });
}

test('A06 an ignored warning leaves the long diff expansion hint intact', async () => {
  const args = { path: 'long.txt' };
  const reference = await renderResult('A06', args, { diff: long }, 120, false);
  assert.ok(reference.some(row => row.includes('Click to expand')));
  assert.deepEqual(await renderResult('A06', args, { diff: long, diagnostics: [warning] }, 120, false), reference);
});

for (const mode of ['ordinary', 'hashline', 'group'] as const) {
  for (const position of ['first', 'last'] as const) test(`A07 ${mode} finds one ${position} error among 999 warnings`, async () => {
    const diagnostics = Array<unknown>(999).fill(warning);
    if (position === 'first') diagnostics.unshift(diagnosticErrors[0]);
    else diagnostics.push(diagnosticErrors[0]);
    const { args, details } = diagnosticEdit(mode, diagnostics);
    const rows = await renderResult('A07', args, details, 120, false);
    frame(rows);
    assert.deepEqual(rows.join('\n').match(/Error \[\d+\]: problem-\d+/gu), ['Error [1]: problem-1']);
    assert.doesNotMatch(rows.join('\n'), /unused variable|Diagnostics available/u);
  });

  test(`A07 ${mode} counts through the tail for A08 and reuses the selection`, async () => {
    let visits = 0, fifth = 0, tail = 0;
    const skipped = { get severity() { visits++; return 'warning'; }, message: 'ignore' };
    const diagnostics: unknown[] = diagnosticErrors.slice(0, 4).flatMap(error => [...Array(70).fill(skipped), error]);
    diagnostics.push({ severity: 'error', message: 9 }, ...Array(70).fill(skipped),
      { severity: 'error', get message() { fifth++; return 'problem-5'; } });
    Object.defineProperty(diagnostics, diagnostics.length, { enumerable: true, get() {
      tail++;
      return { severity: 'error', message: 'problem-6' };
    } });
    const h = fixture('tui', false);
    try {
      await h.ready; await h.start();
      const { args, details } = diagnosticEdit(mode, diagnostics);
      const tool = restoredEdit(h, 'A07', args, details);
      const preview = await readyRows(tool);
      assert.deepEqual(preview.join('\n').match(/problem-\d+/gu), ['problem-1', 'problem-2', 'problem-3', 'problem-4']);
      assert.ok(visits >= 350 && fifth > 0 && tail > 0, 'inspect eligibility through the final record');
      assert.ok(preview.includes('┃ … 2 more errors'), 'exclude the malformed error and include the sixth');
      const before = [visits, fifth, tail];
      assert.deepEqual(await readyRows(tool), preview);
      assert.deepEqual([visits, fifth, tail], before, 'unchanged renders reuse the observed diagnostics');
      tool.setExpanded(true);
      const full = await readyRows(tool);
      assert.deepEqual(full.join('\n').match(/problem-\d+/gu), Array.from({ length: 6 }, (_, i) => `problem-${i + 1}`));
    } finally { await h.stop(); }
  });

  test(`A07 ${mode} full view includes errors after the fifth`, async () => {
    const { args, details } = diagnosticEdit(mode, [...diagnosticErrors, warning, { severity: 'error', message: 'problem-6' }]);
    const rows = await renderResult('A07', args, details, 120, true);
    frame(rows);
    assert.deepEqual(rows.join('\n').match(/problem-\d+/gu), Array.from({ length: 6 }, (_, i) => `problem-${i + 1}`));
  });
}

const elevenErrors = Array.from({ length: 11 }, (_, i) => ({ severity: 'error', message: `issue-${i + 1}` }));

for (const mode of ['ordinary', 'hashline', 'group'] as const) {
  for (const [count, summary] of [[4, undefined], [5, '┃ … 1 more error'], [11, '┃ … 7 more errors']] as const) {
    test(`A08 ${mode} separate summary for ${count} eligible errors`, async () => {
      const diagnostics = elevenErrors.slice(0, count).flatMap(error => [warning, error, { severity: 'error', message: false }]);
      const { args, details } = diagnosticEdit(mode, diagnostics);
      const rows = await renderResult('A08', args, details, 120, false);
      frame(rows);
      const expected = ['┃ Error: issue-1', '┃ Error: issue-2', '┃ Error: issue-3', '┃ Error: issue-4'];
      if (summary) expected.push(summary);
      if (summary || mode === 'group') expected.push('┃', hint);
      expected.push('┃');
      assert.deepEqual(rows.slice(-expected.length).map(row => row.trimStart()), expected);
      assert.equal(rows.filter(row => row.includes('Click to expand')).length, summary || mode === 'group' ? 1 : 0);
      assert.doesNotMatch(rows.join('\n'), /more warnings?|unused variable/u);
    });
  }

  test(`A08 ${mode} full view contains the actual errors and no summary`, async () => {
    const { args, details } = diagnosticEdit(mode, elevenErrors);
    const rows = await renderResult('A08', args, details, 120, true);
    frame(rows);
    assert.deepEqual(rows.filter(row => row.includes('Error:')).map(row => row.trimStart()), elevenErrors.map(e => `┃ Error: ${e.message}`));
    assert.doesNotMatch(rows.join('\n'), /more error|Click to expand/u);
  });

  for (const extra of [0, 2]) test(`A08 ${mode} partial error and ${extra} wholly hidden errors on resize`, async () => {
    const { args, details } = diagnosticEdit(mode, [{ severity: 'error', message: 'q'.repeat(100) }, ...elevenErrors.slice(0, extra)]);
    const frames = await resultFrames('A08', args, details, [25, 120, 25], false);
    for (const [index, raw] of frames.entries()) {
      const rows = raw.map(row => plain(row).trim());
      frame(rows);
      const narrow = index !== 1;
      const start = rows.findIndex(row => row.startsWith('┃ Error:'));
      assert.ok(start >= 0);
      const visible = narrow ? ['┃ Error:', ...Array(3).fill(`┃ ${'q'.repeat(20)}`)] : [`┃ Error: ${'q'.repeat(100)}`];
      assert.deepEqual(rows.slice(start, start + visible.length), visible);
      assert.ok(rows.slice(start + visible.length).every(row => !row.includes('q')));
      assert.equal(rows.filter(row => row.includes('issue-')).length, narrow ? 0 : extra);
      assert.deepEqual(rows.filter(row => row.includes('more error')), narrow && extra ? ['┃ … 2 more errors'] : []);
      assert.equal(rows.filter(row => row.includes('Click to expand')).length, narrow || mode === 'group' ? 1 : 0);
    }
  });

  test(`A08 ${mode} refreshes the count when only a hidden error changes severity`, async () => {
    const h = fixture('tui', false);
    try {
      await h.ready; await h.start();
      const hidden = { severity: 'error', message: 'last-error' };
      const { args, details } = diagnosticEdit(mode, [...diagnosticErrors, hidden]);
      const tool = restoredEdit(h, 'A08', args, details);
      const before = await readyRows(tool);
      assert.ok(before.includes('┃ … 2 more errors'));
      hidden.severity = 'warning';
      tool.invalidate();
      assert.deepEqual(await readyRows(tool), before.map(row => row === '┃ … 2 more errors' ? '┃ … 1 more error' : row));
    } finally { await h.stop(); }
  });
}

test('A08 twelve operations and eleven errors keep both counts on separate lines', async () => {
  const id = 'SET-EEEEEEEEEEEE';
  const { patch } = captures.cases.find(row => row.id === id)!;
  const details = detailsFor(id);
  const rows = await renderResult('A08', { patch }, { ...details, diagnostics: elevenErrors }, 120, false);
  frame(rows);
  assert.deepEqual(rows.slice(-5).map(row => row.trimStart()), ['┃ Error: issue-4', '┃ … 7 more errors', '┃', '┃ … 4 more operations (Click to expand)', '┃']);
  assert.equal(rows.filter(row => row.includes('Click to expand')).length, 1);
});

test('A08 ordinary truncated diff and hidden errors share a single final hint', async () => {
  const rows = await renderResult('A08', { path: 'long.txt' }, { diff: long, diagnostics: diagnosticErrors }, 120, false);
  frame(rows);
  assert.deepEqual(rows.slice(-5).map(row => row.trimStart()), ['┃ Error [4]: problem-4', '┃ … 1 more error', '┃', hint, '┃']);
  assert.equal(rows.filter(row => row.includes('Click to expand')).length, 1);
});

for (const mode of ['ordinary', 'hashline', 'group'] as const) {
  for (const expanded of [false, true]) {
    test(`A09 ${mode} long invisible spans do not hide a short message, expanded=${expanded}`, async () => {
      const spaces = ' \t\n'.repeat(4000);
      const message = `first${spaces}\x1b[31msecond\x1b[0m\x1b]0;${'x'.repeat(10000)}\x07`;
      const { args, details } = diagnosticEdit(mode, [{ severity: 'error', line: 42, message }]);
      const rows = await renderResult('A09', args, details, 120, expanded);
      frame(rows);
      assert.ok(rows.some(row => row.trim() === '┃ Error [42]: first second'));
      assert.doesNotMatch(rows.join('\n'), /xxxx|more error/u);
      assert.equal(rows.some(row => row.trim() === hint), mode === 'group' && !expanded);
    });
  }

  test(`A09 ${mode} gives only the remaining two rows to a long message`, async () => {
    const diagnostics = [...diagnosticErrors.slice(0, 2), { severity: 'error', message: 'x '.repeat(10000) }, ...elevenErrors];
    const { args, details } = diagnosticEdit(mode, diagnostics);
    const rows = await renderResult('A09', args, details, 120, false);
    frame(rows);
    const block = rows.slice(-8).map(row => row.trim());
    assert.deepEqual(block.slice(0, 2), ['┃ Error [1]: problem-1', '┃ Error [2]: problem-2']);
    assert.match(block[2]!, /^┃ Error: x(?: x)*$/u);
    assert.match(block[3]!, /^┃ x(?: x)*$/u);
    assert.deepEqual(block.slice(4), ['┃ … 11 more errors', '┃', hint, '┃']);
    assert.doesNotMatch(rows.join('\n'), /issue-/u);
  });

  test(`A09 ${mode} prefix follows full Unicode wrapping through resize and expansion`, async () => {
    const message = 'A👩‍💻e\u0301界'.repeat(100) + 'END';
    const { args, details } = diagnosticEdit(mode, [{ severity: 'error', message }]);
    const h = fixture('tui', false);
    try {
      await h.ready; await h.start();
      const tool = restoredEdit(h, 'A09', args, details);
      let fullBlock: string[] = [];
      for (const width of [34, 120, 34]) {
        const preview = await readyRows(tool, width);
        const full = (await renderResult('reference', { path: 'a.txt' }, { diff: change, diagnostics: [{ severity: 'error', message }] }, width)).map(row => row.trim());
        const start = full.findIndex(row => row.startsWith('┃ Error:'));
        assert.ok(start >= 0 && full.length - start > 5);
        if (width === 120) fullBlock = full.slice(start, -1);
        assert.deepEqual(preview.slice(-7), [...full.slice(start, start + 4), '┃', hint, '┃']);
      }
      tool.setExpanded(true);
      const full = await readyRows(tool, 120);
      const start = full.findIndex(row => row.startsWith('┃ Error:'));
      assert.ok(start >= 0);
      assert.deepEqual(full.slice(start, -1), fullBlock);
      assert.ok(fullBlock.at(-1)?.endsWith('END'));
    } finally { await h.stop(); }
  });
}

// Count actual preparation separately from the glyphs and buffers still attached to the accepted display.
for (const expanded of [false, true]) test(`A09 ordinary diagnostic measurement control, expanded=${expanded}`, async () => {
  const visit = CardSources.prototype.visit;
  const work = observeSyntaxLocalWork(text => text.includes('qqqq'));
  let glyphs = 0, bufferBytes = 0, textUnits = 0;
  CardSources.prototype.visit = function(owner, consume) {
    return visit.call(this, owner, (display, paint) => {
      if (display.kind === 'file') {
        glyphs = bufferBytes = textUnits = 0;
        for (const region of display.diagnostics) {
          glyphs += region.measured.glyphCount;
          bufferBytes += region.measured.bufferBytes;
          textUnits += region.text.length;
        }
      }
      consume(display, paint);
    });
  };
  try {
    const observe = async (length: number) => {
      const { args, details } = diagnosticEdit('ordinary', [{ severity: 'error', message: 'q'.repeat(length) }]);
      const h = fixture('tui', false);
      let rows: string[], segmentUnits: number;
      try {
        await h.ready; await h.start();
        const before = work.snapshot().sourceSegmentUnits;
        const tool = restoredEdit(h, 'A09', args, details);
        tool.setExpanded(expanded);
        rows = await readyRows(tool);
        segmentUnits = work.snapshot().sourceSegmentUnits - before;
        const warm = work.snapshot();
        assert.deepEqual(await readyRows(tool), rows);
        assert.deepEqual(work.snapshot(), warm, 'unchanged redraws must not remeasure the diagnostic');
      } finally { await h.stop(); }
      const visibleRows = rows.filter(row => row.startsWith('┃ Error:') || row.includes('qqqq')).length;
      if (!expanded) assert.deepEqual(rows.slice(-7), ['┃ Error:', ...Array(3).fill(`┃ ${'q'.repeat(115)}`), '┃', hint, '┃']);
      const counters = { length, segmentUnits, glyphs, bufferBytes, textUnits, visibleRows };
      console.log(JSON.stringify({ diagnosticMeasurement: counters }));
      return counters;
    };
    const small = await observe(2048);
    assert.ok(small.glyphs > 0 && small.bufferBytes > 0);
    if (expanded) {
      assert.ok(small.glyphs >= small.length && small.segmentUnits >= small.length && small.visibleRows > 4);
    } else {
      const large = await observe(100000);
      assert.ok(small.segmentUnits > 0 && large.segmentUnits > 0, 'measure diagnostic text rather than the old notice');
      assert.equal(small.visibleRows, 4);
      assert.equal(large.visibleRows, 4);
      for (const metric of ['glyphs', 'bufferBytes', 'textUnits', 'segmentUnits'] as const) {
        assert.equal(large[metric], small[metric], `${metric} must not scale with an invisible ASCII suffix`);
      }
      assert.ok(small.glyphs < small.length && small.textUnits < small.length && small.segmentUnits < small.length);
    }
  } finally { CardSources.prototype.visit = visit; work.restore(); }
});

// Only the selected body and diagnostics are synthetic. Do not teach the contract runner to emit broken diffs.
const formatNotice = '┃ Diff unavailable: unsupported format.';
function rejectedEdit(mode: 'ordinary' | 'hashline', diagnostics: unknown[], counts = true) {
  const { args } = diagnosticEdit(mode, diagnostics);
  const diff = '-1 prefix\n+1 replacement\n+0 invalid-tail';
  const stats = counts ? { additions: 1, deletions: 1 } : {};
  const details = mode === 'ordinary' ? { diff, diagnostics, ...stats } : {
    ...detailsFor('HP2'), diff: '-1 aggregate\n+1 substitute', diagnostics, additions: 52, deletions: 71,
    files: [{ path: 'HP2/a.txt', diff, ...stats }],
  };
  return { args, details };
}

for (const mode of ['ordinary', 'hashline'] as const) {
  for (const expanded of [false, true]) for (const width of [120, 121]) {
    for (const counts of [false, true]) for (const errors of [0, 4, 6]) {
      test(`D04 ${mode} unsupported diff, counts=${counts}, errors=${errors}, width=${width}, expanded=${expanded}`, async () => {
        const entries = elevenErrors.slice(0, errors);
        const { args, details } = rejectedEdit(mode, [warning, ...entries], counts);
        const saved = structuredClone(details);
        const rows = (await renderResult('D04', args, details, width, expanded)).map(row => row.trim());
        assert.deepEqual(details, saved);
        frame(rows);
        const expected = ['┃', '┃ ← Edited HP2/a.txt', '┃'];
        if (counts) expected.push('┃ 1 line added, 1 line removed', '┃');
        expected.push(formatNotice, '┃');
        for (const entry of expanded ? entries : entries.slice(0, 4)) expected.push(`┃ Error: ${entry.message}`);
        if (!expanded && errors === 6) expected.push('┃ … 2 more errors', '┃', hint);
        if (errors) expected.push('┃');
        assert.deepEqual(rows, expected);
      });
    }
  }

  for (const errors of [4, 6]) test(`D04 ${mode} click depends only on hidden errors (${errors} total)`, async () => {
    const h = fixture('tui', false);
    try {
      await h.ready; await h.start();
      const { args, details } = rejectedEdit(mode, elevenErrors.slice(0, errors));
      const tool = restoredEdit(h, 'D04', args, details);
      const before = await readyRows(tool);
      assert.ok(before.includes(formatNotice));
      assert.equal(before.includes(hint), errors === 6);
      assert.equal(clickFile(tool, 1, 120)?.handled, errors === 6 ? true : undefined);
      const after = await readyRows(tool);
      assert.ok(after.includes(formatNotice));
      assert.deepEqual(after.filter(row => row.includes('Error:')), elevenErrors.slice(0, errors).map(e => `┃ Error: ${e.message}`));
      assert.doesNotMatch(after.join('\n'), /more errors|Click to expand/u);
      if (errors === 6) assert.equal(clickFile(tool, 1, 120)?.handled, true);
      assert.deepEqual(await readyRows(tool), before);
    } finally { await h.stop(); }
  });
}

for (const expanded of [false, true]) test(`D04 ordinary rejected patch never falls through to valid diff, expanded=${expanded}`, async () => {
  const rows = await renderResult('D04', { path: 'a.txt' }, {
    patch: '@@ -1,2 +1,2 @@\n-old\n+new', diff: change, diagnostics: [diagnosticErrors[0]],
  }, 120, expanded);
  assert.deepEqual(rows.map(row => row.trim()), ['┃', '┃ ← Edited a.txt', '┃', formatNotice, '┃', '┃ Error [1]: problem-1', '┃']);
});

for (const [width, length] of [[25, 100], [120, 2048]] as const) {
  test(`A09 ordinary full view counts a label-only row at ${width}`, async () => {
    const { args, details } = diagnosticEdit('ordinary', [{ severity: 'error', message: 'q'.repeat(length) }]);
    const rows = (await renderResult('reference', args, details, width, true)).map(row => row.trim());
    const start = rows.indexOf('┃ Error:');
    assert.ok(start > 0);
    assert.deepEqual(rows.slice(start + 1, start + 4), Array(3).fill(`┃ ${'q'.repeat(width - 5)}`));
    assert.ok(rows[start + 4]?.includes('qqqq'));
  });
}

test('A08 changing only the fifth severity invalidates and restores click behavior', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const diagnostics = structuredClone(diagnosticErrors);
    const { args, details } = diagnosticEdit('ordinary', diagnostics);
    const tool = restoredEdit(h, 'severity', args, details);
    for (const severity of ['error', 'warning', 'error']) {
      diagnostics[4]!.severity = severity;
      tool.invalidate();
      const rows = await readyRows(tool);
      const more = severity === 'error';
      assert.equal(rows.includes(hint), more);
      assert.equal(rows.includes('┃ … 1 more error'), more);
      assert.equal(clickFile(tool, 1, 120)?.handled, more ? true : undefined);
      assert.equal((await readyRows(tool)).includes('┃ Error [5]: problem-5'), more);
      if (more) assert.equal(clickFile(tool, 1, 120)?.handled, true);
      assert.deepEqual(await readyRows(tool), rows);
    }
  } finally { await h.stop(); }
});

test('A09 only a clipped diagnostic makes this short edit clickable after resize', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const { args, details } = diagnosticEdit('ordinary', [{ severity: 'error', message: 'q'.repeat(100) }]);
    const tool = restoredEdit(h, 'clip', args, details);
    for (const width of [25, 120, 25]) {
      const rows = await readyRows(tool, width);
      const clipped = width === 25;
      assert.equal(rows.join('').includes('Click to expand'), clipped);
      assert.equal(clickFile(tool, 1, width, rows.length)?.handled, clipped ? true : undefined);
      const full = await readyRows(tool, width);
      assert.equal(full.join('').split('q').length - 1, 100);
      if (clipped) assert.equal(clickFile(tool, 1, width, full.length)?.handled, true);
    }
  } finally { await h.stop(); }
});
