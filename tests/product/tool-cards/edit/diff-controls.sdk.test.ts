import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import { initTheme } from '../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
import { filePreviewText, prepareFileCard } from '../../../../src/cards/file-input.ts';
import { fileDiagnosticText } from '../../../../src/cards/file-display.ts';
import { Tool, setup, plain } from '../../../fixtures/contracts/sdk-contract-support.ts';
import { frame, resultFrames } from '../../../fixtures/presentation/edit-card-fixture.ts';

initTheme('dark', false);

// Synthetic file inputs isolate display semantics from producer-specific validation.
const widths = [120, 121];
const old = 'old\0\0end';
const next = '\0new\0';
const context = 'same\0line';
const unified = `@@ -1,2 +1,2 @@\n-${old}\n+${next}\n ${context}`;
const numbered = `-1 ${old}\n+1 ${next}\n 2 ${context}`;

async function writeRows(details: Record<string, unknown>, expanded: boolean, width: number) {
  const tool = new Tool('write', { path: 'file.txt', content: 'a\0b' });
  tool.updateResult({ content: [], details });
  tool.setExpanded(expanded);
  const saved = structuredClone({ args: tool.args, result: tool.result });
  const { controller } = setup([tool]);
  try {
    tool.render(width);
    await new Promise<void>(resolve => setImmediate(resolve));
    const rows = tool.render(width);
    assert.deepEqual({ args: tool.args, result: tool.result }, saved);
    return rows;
  } finally { controller.restore(); }
}

function body(rows: string[], width: number) {
  frame(rows.map(plain));
  assert.ok(rows.every(row => visibleWidth(row) <= width && !row.includes('\0')));
  return rows.map(plain).join('\n');
}

test('D01 plain read, pending text and diagnostics still drop NUL', () => {
  const read = prepareFileCard({ kind: 'read', path: 'file.txt', complete: true, failed: false,
    viewMode: 'full', readRows: [{ text: 'a\0b', line: 1 }] });
  assert.equal(read?.sources[0]?.text, 'ab');
  assert.equal(filePreviewText('a\0b').text, 'ab');
  assert.deepEqual(fileDiagnosticText([{ message: 'a\0b' }]), ['Error: ab']);
});

test('D01 language detection uses raw text while syntax receives the displayed diff including earlier context', () => {
  const value = ' 1 #!/usr/bin/python3 -u\0\n 2 second\n 3 third\n 4 fourth\n-5 old\n+5 next';
  const clean = prepareFileCard({ kind: 'edit', path: 'script', complete: true, failed: false,
    viewMode: 'full', saved: { format: 'numbered', value: value.replace('\0', '') } });
  assert.deepEqual(clean?.sources.map(source => source.languageHint), ['python', 'python']);
  const file = prepareFileCard({ kind: 'edit', path: 'script', complete: true, failed: false,
    viewMode: 'full', saved: { format: 'numbered', value } });
  assert.equal(file?.sources.length, 2);
  for (const source of file!.sources) {
    assert.equal(source.languageHint, undefined);
    assert.ok(source.text.startsWith('#!/usr/bin/python3 -u␀\nsecond\nthird\nfourth\n'), source.text);
  }
});

test('D01 literal control picture has consistent narrow-terminal geometry', async () => {
  assert.equal(visibleWidth('␀'), 1);
  const widths = [0, 1, 2, 6, 120];
  const show = (value: string) => resultFrames('narrow', { path: 'file.txt' }, { diff: `+1 ${value}` }, widths, false);
  const expected = await show('␀');
  const actual = await show('\0');
  assert.ok(expected.at(-1)!.some(row => plain(row).includes('␀')));
  assert.deepEqual(actual.map(rows => rows.map(plain)), expected.map(rows => rows.map(plain)));
});

for (const expanded of [false, true]) {
  for (const [name, details] of Object.entries({ numbered: { diff: numbered }, patch: { patch: unified }, detected: { diff: unified } })) {
    for (const literal of [false, true]) test(`D01 edit ${name} ${literal ? 'literal symbol' : 'NUL'} on both sides and in context after resize, expanded=${expanded}`, async () => {
      const input = literal ? Object.fromEntries(Object.entries(details).map(([key, value]) => [key, value.replaceAll('\0', '␀')])) : details;
      const saved = structuredClone(input);
      const frames = await resultFrames('nul', { path: 'file.txt' }, input, widths, expanded);
      assert.deepEqual(input, saved);
      for (const [index, rows] of frames.entries()) {
        const width = widths[index]!;
        const text = body(rows, width);
        assert.match(text, /1 - old␀␀end/u);
        assert.match(text, /1 \+ ␀new␀/u);
        assert.equal(text.split('same␀line').length - 1, width === 121 ? 2 : 1);
        assert.equal(rows.some(row => plain(row).includes('old␀␀end') && plain(row).includes('␀new␀')), width === 121);
      }
    });
  }

  for (const width of widths) {
    test(`D01 edit NUL-only insertion at ${width}, expanded=${expanded}`, async () => {
      const [rows] = await resultFrames('insert', { path: 'file.txt' }, { diff: '-1 ab\n+1 a\0b' }, [width], expanded);
      const text = body(rows!, width);
      assert.match(text, /1 - ab/u);
      assert.match(text, /1 \+ a␀b/u);
    });
    for (const [label, details, shown] of [
      ['Edited', { diff: ' 1 retained\n+2 a\0b' }, 'a␀b'],
      ['Replaced', { patch: '@@ -1 +1 @@\n-a\0b\n+ab' }, 'a␀b'],
      ['Created', { diff: '+1 a\0b' }, 'ab'],
      ['Wrote', {}, 'ab'],
      ['Wrote truncated', { diff: '-1 previous\n+1 a\0b', truncated: true }, 'ab'],
    ] as const) test(`D01 write ${label} at ${width}, expanded=${expanded}`, async () => {
      const text = body(await writeRows(details, expanded, width), width);
      assert.ok(text.includes(`← ${label.split(' ')[0]} file.txt`));
      assert.ok(text.includes(shown), text);
      if (shown === 'ab') assert.ok(!text.includes('␀'));
    });
  }

  test(`D01 only standalone NUL is projected, expanded=${expanded}`, async () => {
    const diff = '+1 a\x1b]0;hidden\0payload\x07b\0c\x07d␀e\\0';
    const [rows] = await resultFrames('controls', { path: 'file.txt' }, { diff }, [120], expanded);
    const text = body(rows!, 120);
    assert.doesNotMatch(text, /hidden|payload|\x07/u);
    assert.ok(text.includes('ab␀cd␀e\\0'), text);
  });

  test(`D01 visible symbol occupies the same space as literal U+2400 through reflow, expanded=${expanded}`, async () => {
    const input = '界\0\tX'.repeat(32);
    const show = (value: string) => resultFrames('wrap', { path: 'file.txt' }, { diff: `+1 ${value}` }, [20, 90, 20], expanded);
    const actual = await show(input);
    const reference = await show(input.replaceAll('\0', '␀'));
    assert.ok(reference[0]!.some(row => plain(row).includes('␀')));
    assert.deepEqual(actual.map(rows => rows.map(plain)), reference.map(rows => rows.map(plain)));
  });
}

const separators = [['2028', '\u2028'], ['2029', '\u2029'], ['0085', '\u0085']] as const;
const rawSeparators = /[\u2028\u2029\u0085]/u;

for (const [code, separator] of [...separators, ['2028', '\\u2028'] as const]) {
  const escape = `\\u${code}`;
  const description = separator === escape ? 'literal escape' : `U+${code}`;
  for (const expanded of [false, true]) {
    for (const format of ['numbered', 'unified', 'detected'] as const) {
      test(`D02 ${format} ${description} is data on both sides and in context, expanded=${expanded}`, async () => {
        const patch = `@@ -1,2 +1,2 @@\n-a${separator}b\n+${separator}+2 x\n end${separator}`;
        const details = format === 'numbered' ? { diff: `-1 a${separator}b\n+1 ${separator}+2 x\n 2 end${separator}` }
          : format === 'unified' ? { patch } : { diff: patch };
        const snapshot = structuredClone(details);
        const frames = await resultFrames('separator', { path: 'file.txt' }, details, widths, expanded);
        assert.deepEqual(details, snapshot);
        for (const [i, rows] of frames.entries()) {
          const text = body(rows, widths[i]!);
          assert.doesNotMatch(text, rawSeparators);
          assert.ok(text.includes(`1 - a${escape}b`), text);
          assert.ok(text.includes(`1 + ${escape}+2 x`), text);
          assert.equal(text.split(`end${escape}`).length - 1, widths[i] === 121 ? 2 : 1);
        }
      });
    }
    for (const [label, details] of [
      ['Edited', { diff: ` 1 keep\n+2 a${separator}b` }],
      ['Replaced', { patch: `@@ -1 +1 @@\n-a${separator}b\n+ab` }],
    ] as const) test(`D02 write ${label} ${description}, expanded=${expanded}`, async () => {
      for (const width of widths) {
        const text = body(await writeRows(details, expanded, width), width);
        assert.ok(text.includes(`← ${label} file.txt`));
        assert.doesNotMatch(text, rawSeparators);
        assert.ok(text.includes(`a${escape}b`), text);
      }
    });
  }
}

for (const [code, separator] of separators) {
  const escape = `\\u${code}`;
  for (const tail of ['', '\t界Z']) {
    test(`D02 U+${code} preview resumes within ${tail ? 'embedded' : 'final'} escape`, async () => {
      for (const width of [19, 20]) {
        // Frame and gutter take ten columns. Stop the last visible row inside the escape.
        const cells = width - 10, visible = width === 19 ? 1 : 3;
        const prefix = 'x'.repeat(cells * 10 - visible);
        const show = (value: string) => resultFrames('cut', { path: 'file.txt' },
          { patch: `@@ -0,0 +1 @@\n+${prefix}${value}${tail}` }, [width, 120, width], false);
        const reference = (await show(escape)).map(rows => rows.map(plain));
        const last = 'x'.repeat(cells - visible) + escape.slice(0, visible);
        assert.ok(reference[0]!.some(row => row.trimEnd().endsWith(last)));
        assert.ok(reference[1]!.join('').includes(prefix + escape));
        assert.deepEqual(reference[2], reference[0]);
        const actual = await show(separator);
        for (const [i, rows] of actual.entries()) {
          assert.equal(rows.some(row => rawSeparators.test(row)), false);
          assert.deepEqual(rows.map(plain), reference[i]);
        }
      }
    });
  }
}

for (const expanded of [false, true]) {
  test(`D02 terminal payloads stay hidden and literal escapes survive, expanded=${expanded}`, async () => {
    const value = 'a\x1b]0;hidden\u2028\u2029\u0085\x07b\\u2028\\u2029\\u0085';
    const [rows] = await resultFrames('osc', { path: 'file.txt' }, { patch: `@@ -0,0 +1 @@\n+${value}` }, [120], expanded);
    const text = body(rows!, 120);
    assert.doesNotMatch(text, /hidden|[\u2028\u2029\u0085]/u);
    assert.ok(text.includes('ab\\u2028\\u2029\\u0085'));
  });
  test(`D02 invalid structure still rejects the complete diff, expanded=${expanded}`, async () => {
    for (const details of [{ diff: '+1 a\u2028b\n+0 invalid' }, { patch: '@@ -0,0 +1,2 @@\n+a\u2029b' }]) {
      const [rows] = await resultFrames('invalid', { path: 'file.txt' }, details, [120], expanded);
      assert.deepEqual(rows!.map(row => plain(row).trim()), ['┃', '┃ ← Edited file.txt', '┃', '┃ Diff unavailable: unsupported format.', '┃']);
    }
  });
}

test('D02 syntax receives six ASCII units per separator, including earlier context', () => {
  const value = ' 1 a\u2028b\u2029c\u0085d\n 2 next\n 3 more\n 4 last\n-5 old\n+5 new';
  const file = prepareFileCard({ kind: 'edit', path: 'file.txt', complete: true, failed: false,
    viewMode: 'full', saved: { format: 'numbered', value } });
  assert.equal(file?.sources.length, 2);
  for (const source of file!.sources) assert.ok(source.text.startsWith('a\\u2028b\\u2029c\\u0085d\nnext\nmore\nlast\n'));
});
