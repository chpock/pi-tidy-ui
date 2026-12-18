import '../../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { captures, contract, detailsFor, group as fixtureGroup, historical, historicalResponse, omitted } from '../../../../fixtures/tool-adapters/aft/edit/inputs.ts';
import test from 'node:test';
import { initTheme } from '../../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
import { plain } from '../../../../fixtures/contracts/sdk-contract-support.ts';
import { clickFile, completeLiveFile, fixture, settled, writeOwner, writeSource } from '../../../syntax/entry/support/entry-fixture.ts';
import { resultFrames, rawResult, renderResult, frame, type LiveFixture, attachEdit, addWrite, restoredEdit, readyRows, checkFramePaint } from '../../../../fixtures/presentation/edit-card-fixture.ts';
import { applied, type GroupFile, groupDetails, literalPaths, foldedUnixPathDetails } from '../../../../fixtures/tool-adapters/aft/edit/group.ts';

initTheme('dark', false);

const change = '-1 one\n+1 X\n 2 two\n 3 three';
const red = '-1 red\n+1 X\n 2 blue';
const cut = '-1 one\n 2 two\n 3 three';
const long = `-1 one\n+1 ${'z'.repeat(20_000)}\n 2 two\n 3 three`;
const pairs = (a: string, b: string) => ({ 'in0.txt': a, 'in1.txt': b });
const examples: Record<string, Record<string, string>> = {
  HG1: { 'a.txt': change, 'b.txt': red },
  HG4: { 'a.txt': cut, 'b.txt': ' 1 red\n+2 one\n 2 blue' },
  HS9: { 'a.txt': '-1 one\n-2 two\n+1 X\n+2 Y\n 3 three', 'b.txt': red },
  'PAIR-EE': pairs(change, change), 'PAIR-EC': pairs(change, cut),
  'PAIR-CE': pairs(cut, change), 'PAIR-CC': pairs(cut, cut),
  'SET-EEEEEEEEEEEE': Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`in${i}.txt`, change])),
  HZ6: { 'a.txt': change, 'b.py': '-1 def foo():\n+1 X\n 2     return 1', 'c.md': '-1 # Title\n+1 X' },
  HL6: { 'a.txt': long, 'b.txt': long },
  HL14: { 'b.txt': ' 1 one\n 2 two\n-3 three\n+3 X', 'a.txt': change },
  // Corrected #1877 shape: both sign-prefixed source lines survive conversion.
  HTX11: { 'a.txt': '-1 --old\n+1 ++new', 'b.txt': change },
};

const removed = '-1 one\n-2 two\n-3 three';
const mixed: Record<string, { entries: Record<string, string>; deleted: string }> = {
  HG2: { entries: { 'a.txt': change, 'b.txt': '-1 red\n-2 blue' }, deleted: 'b.txt' },
  'PAIR-ER': { entries: pairs(change, removed), deleted: 'in1.txt' },
  'PAIR-RE': { entries: pairs(removed, change), deleted: 'in0.txt' },
  'PAIR-CR': { entries: pairs(cut, removed), deleted: 'in1.txt' },
  'PAIR-RC': { entries: pairs(removed, cut), deleted: 'in0.txt' },
};

type Move = { from: string; diff: string };
const moved = '+1 one\n+2 two\n+3 three';
const revised = '+1 X\n+2 two\n+3 three';
const moveFirst = (diff: string, edit: string) => ({ 'new0.txt': { from: 'in0.txt', diff }, 'in1.txt': edit });
const moveLast = (edit: string, diff: string) => ({ 'in0.txt': edit, 'new1.txt': { from: 'in1.txt', diff } });
const moves: Record<string, Record<string, string | Move>> = {
  HG5: { 'a.txt': change, 'out.txt': { from: 'b.txt', diff: '+1 red\n+2 blue' } },
  'PAIR-EM': moveLast(change, moved), 'PAIR-EV': moveLast(change, revised),
  'PAIR-CM': moveLast(cut, moved), 'PAIR-CV': moveLast(cut, revised),
  'PAIR-ME': moveFirst(moved, change), 'PAIR-VE': moveFirst(revised, change),
  'PAIR-MC': moveFirst(moved, cut), 'PAIR-VC': moveFirst(revised, cut),
  HL7: { 'a.txt': cut, 'new.ts': { from: 'b.txt', diff: '+1 one\n+2 one\n+3 two\n+4 three' } },
};

const hint = '┃ … (Click to expand)';

for (const expanded of [false, true]) {
  for (const id of ['HC2', 'HR1']) {
    test(`X01 ${id} identical diff with matched evidence, expanded=${expanded}`, async () => {
      const { patch } = captures.cases.find(row => row.id === id)!;
      const [rows] = await resultFrames(id, { patch }, detailsFor(id), [120], expanded, 1, captures.cwd, contract(id).content);
      const text = rows!.map(plain).join('\n');
      if (id === 'HR1') assert.match(text, /a\.txt \[file deleted\]/u);
      else {
        assert.match(text, /← Edited .*a\.txt/u);
        assert.match(text, /1 - one/u);
        assert.doesNotMatch(text, /file deleted/u);
      }
    });
    test(`A29 ${id} no suffix match outside the original cwd, expanded=${expanded}`, async () => {
      const { args, content } = contract(id);
      const [rows] = await resultFrames(id, args, detailsFor(id), [120], expanded, 1, '/different', content);
      assert.deepEqual(rows!.map(row => plain(row).trim()), [`← edit /project/${id}/a.txt [outcome unknown]`]);
    });
  }
  for (const [id, path] of [['HW24', 'HW24/file#s.txt'], ['HI31', 'HI31/имя #1 file.txt']] as const) {
    test(`V01 ${id} released hash in filename, expanded=${expanded}`, async () => {
      const { patch } = captures.cases.find(row => row.id === id)!;
      const expected = await rawResult(id, { path }, { diff: change }, 120, expanded);
      frame(expected.map(row => plain(row).trim()));
      assert.ok(plain(expected[1]!).includes(path));
      const rows = await rawResult(id, { patch }, detailsFor(id), 120, expanded, 1, contract(id).content);
      assert.deepEqual(rows, expected);
    });
  }
  test(`B06 HTX11 release preserves both diffs, expanded=${expanded}`, async () => {
    const { patch } = captures.cases.find(row => row.id === 'HTX11')!;
    const rows = await renderResult('HTX11', { patch }, detailsFor('HTX11'), 120, expanded, contract('HTX11').content);
    frame(rows);
    const text = rows.join('\n');
    assert.match(text, /1 - --old/u);
    assert.match(text, /1 \+ \+\+new/u);
    assert.ok(text.includes('← Edited HTX11/b.txt' + (expanded ? '' : ' (…)')));
    assert.equal(text.includes('1 + X'), expanded);
    assert.doesNotMatch(text, /Diff unavailable|lines? (added|removed)/u);
  });
  test(`B06 constructed legacy-shaped HTX11 reply remains safe, expanded=${expanded}`, async () => {
    const { patch } = captures.cases.find(row => row.id === 'HTX11')!;
    for (const rows of await resultFrames('HTX11', { patch }, historical('legacyHTX11'), [120, 24, 121], expanded)) {
      const text = rows.map(plain).join('\n');
      assert.doesNotMatch(text, /undefined|NaN|\[object Object\]|[\x00-\x09\x0b-\x1f\x7f]/u);
    }
  });
}

for (const width of [120, 121]) {
  for (const [id, diff] of [['HP2', '-1 one\n+1 new\n 2 two\n 3 three'], ['HL2', `-1 one\n+1 ${'z'.repeat(62_000)}\n 2 two\n 3 three`]] as const) {
    for (const expanded of [false, true]) test(`V01 ${id} single ${expanded ? 'full' : 'compact'} bytes at ${width}`, async () => {
      const { patch } = captures.cases.find(example => example.id === id)!;
      const path = `${id}/a.txt`;
      const reference = await rawResult(id, { path }, { diff }, width, expanded);
      const text = reference.map(row => plain(row).trim());
      frame(text);
      assert.ok(reference.some(row => row.includes('\x1b[')), 'compare styled rows');
      assert.equal(text[1], `┃ ← Edited ${path}`);
      assert.equal(text.includes(hint), !expanded && id === 'HL2');
      if (!expanded && id === 'HL2') {
        assert.equal(text.indexOf(hint), 13, 'ten rows directly followed by the hint');
        assert.match(text[12]!, /zzzz/u);
      }
      const actual = await rawResult(id, { patch }, detailsFor(id), width, expanded, 1, contract(id).content);
      assert.doesNotMatch(actual.join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
      assert.equal(actual.length, reference.length);
      for (const [i, row] of reference.entries()) assert.equal(actual[i], row, `unmodified ANSI row ${i}`);
    });
  }
}

type CardGroup = { rule: string; id: string; entries: Record<string, string | Move>; deleted: string | undefined };
const groups: CardGroup[] = [
    ...Object.entries(examples).map(([id, entries]) => ({ rule: 'G01', id, entries, deleted: undefined })),
    ...Object.entries(mixed).map(([id, { entries, deleted }]) => ({ rule: 'G02', id, entries, deleted: `${id}/${deleted}` })),
    ...Object.entries(moves).map(([id, entries]) => ({ rule: 'G03', id, entries, deleted: undefined })),
    {
      rule: 'G04', id: 'SET-ECMRV', deleted: 'SET-ECMRV/in3.txt',
      entries: {
        'in0.txt': change, 'in1.txt': cut,
        'new2.txt': { from: 'in2.txt', diff: moved },
        'in3.txt': removed,
        'new4.txt': { from: 'in4.txt', diff: revised },
      },
    },
    { rule: 'G07', id: 'PAIR-RM', entries: moveLast(removed, moved), deleted: 'PAIR-RM/in0.txt' },
    { rule: 'G07', id: 'PAIR-RV', entries: moveLast(removed, revised), deleted: 'PAIR-RV/in0.txt' },
    { rule: 'G07', id: 'PAIR-MR', entries: moveFirst(moved, removed), deleted: 'PAIR-MR/in1.txt' },
    { rule: 'G07', id: 'PAIR-VR', entries: moveFirst(revised, removed), deleted: 'PAIR-VR/in1.txt' },
];

function groupInput({ id, entries }: CardGroup) {
  const { args, details, content } = contract(id);
  assert.ok(details && Array.isArray(details.files) && typeof args.patch === 'string' && content);
  // The expected sections describe the submitted operations, not the adapter's interpretation.
  const files = Object.entries(entries).map(([name, entry]) => ({
    path: `${id}/${name}`, diff: typeof entry === 'string' ? entry : entry.diff,
    sourcePath: typeof entry === 'string' ? undefined : `${captures.cwd}/${id}/${entry.from}`,
  }));
  return { patch: args.patch, files, details: details as { files: unknown[] }, content };
}

for (const width of [120, 121]) {
  test(`G01 standalone reference at ${width}`, async () => {
    const rows = await renderResult('reference', { path: 'HG1/a.txt' }, { diff: change }, width);
    frame(rows);
    assert.equal(rows[1]!.trim(), '┃ ← Edited HG1/a.txt');
    assert.equal(rows[2]!.trim(), '┃');
    assert.match(rows[3]!, /1 - one/u);
    assert.match(rows[width === 121 ? 3 : 4]!, /1 \+ X/u);
  });

  const cases = groups.flatMap(group => ['compact', 'expanded', 'live'].map(view => ({ ...group, view })));
  for (const { rule, id, entries, deleted, view } of cases) test(`${view === 'live' ? 'W01 ' : ''}${rule} ${id} ${view} at ${width} G08${view === 'compact' ? ' V01' : ''}${id === 'SET-EEEEEEEEEEEE' ? ' V02' : ''}`, async () => {
    const { patch, files, details, content } = groupInput({ rule, id, entries, deleted });
    const rows = await renderResult(id, { patch }, details, width, view === 'live' ? 'live' : view === 'expanded', content);
    if (view === 'compact') {
      const expected = ['┃'];
      // HL6 wraps on the very first replacement at both widths. Every other first edit fits.
      const clipped = id === 'HL6';
      const twelveEdits = id === 'SET-EEEEEEEEEEEE';
      const visible = twelveEdits ? files.slice(0, 8) : files;
      for (const [i, file] of visible.entries()) {
        if (i > 0) expected.push('┃');
        if (file.sourcePath) {
          expected.push(`┃ ← Moved ${file.sourcePath.slice(captures.cwd.length + 1)} → ${file.path}`);
        } else if (file.path === deleted) {
          expected.push(`┃ ← Deleted ${file.path}`);
        } else if (i > 0) {
          expected.push(`┃ ← Edited ${file.path} (…)`);
        } else {
          const ordinary = (await renderResult(id, { path: file.path }, { diff: file.diff }, width, false)).map(row => row.trim());
          frame(ordinary);
          assert.equal(ordinary[1], `┃ ← Edited ${file.path}`);
          assert.equal(ordinary.includes(hint), clipped);
          expected.push(...ordinary.slice(1, clipped ? -2 : -1));
          if (clipped) expected.push('┃ …');
        }
      }
      const laterEdit = rule === 'G01' || rule === 'G04' || ['PAIR-RE', 'PAIR-RC', 'PAIR-ME', 'PAIR-MC', 'PAIR-VE', 'PAIR-VC'].includes(id);
      if (twelveEdits) expected.push('┃', '┃ … 4 more operations (Click to expand)');
      else if (clipped || laterEdit) expected.push('┃', hint);
      expected.push('┃');
      assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
      frame(rows);
      assert.deepEqual(rows.map(row => row.trim()), expected);
      return;
    }
    assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
    frame(rows);
    const titles = rows.flatMap((row, i) => /^┃ ← (Edited|Deleted|Moved) /u.test(row.trimStart()) ? [i] : []);
    assert.equal(titles.length, files.length);
    assert.equal(titles[0], 1);
    for (const [i, start] of titles.entries()) {
      const file = files[i]!;
      const action = file.sourcePath ? `Moved ${file.sourcePath.slice(captures.cwd.length + 1)} →`
        : file.path === deleted ? 'Deleted' : 'Edited';
      const title = `┃ ← ${action} ${file.path}`;
      assert.equal(rows[start]!.trim(), title, `G08: section ${i + 1} must follow details.files`);
      const section = rows.slice(start, titles[i + 1]);
      if (file.path === deleted || file.sourcePath) {
        assert.equal(section.length, 2, `${title}: only the title and the shared blank row`);
        assert.equal(section[1]!.trim(), '┃');
        continue;
      }
      const reference = await renderResult(file.path, { path: file.path }, { diff: file.diff }, width);
      frame(reference);
      // The last padding row doubles as the single separator before the next title.
      assert.equal(section.length, reference.length - 1, title);
      for (const [n, line] of section.entries()) assert.equal(line, reference[n + 1], `${title} row ${n}`);
    }
  });

  for (const expanded of [false, true]) test(`G08 HG1 reversed file list at ${width} ${expanded ? 'expanded' : 'V01 compact'}`, async () => {
    const { patch } = captures.cases.find(example => example.id === 'HG1')!;
    // Isolate the order signal: only the display list differs from the request and classifications.
    const rows = await renderResult('HG1', { patch }, {
      complete: true, partial: false, additions: 2, deletions: 2,
      classifications: ['a.txt', 'b.txt'].map(name => applied(`${captures.cwd}/HG1/${name}`, 'primary', false)),
      files: [
        { path: 'HG1/b.txt', diff: red, additions: 1, deletions: 1 },
        { path: 'HG1/a.txt', diff: change, additions: 1, deletions: 1 },
      ],
      diff: `HG1/a.txt (+1/-1)\n${change}\nHG1/b.txt (+1/-1)\n${red}`,
    }, width, expanded);
    assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
    assert.deepEqual(rows.filter(row => row.includes('←')).map(row => row.trim()),
      ['┃ ← Edited HG1/b.txt', `┃ ← Edited HG1/a.txt${expanded ? '' : ' (…)'}`]);
    if (!expanded) {
      assert.match(rows.join('\n'), /1 - red/u);
      assert.doesNotMatch(rows.join('\n'), /1 - one/u);
    } else {
      const b = await renderResult('b', { path: 'HG1/b.txt' }, { diff: red }, width);
      const a = await renderResult('a', { path: 'HG1/a.txt' }, { diff: change }, width);
      assert.deepEqual(rows, [...b, ...a.slice(1)]);
    }
  });
}

for (const id of ['a22:single', 'a22:pair', 'a22:reverse'] as const) {
  for (const width of [120, 121]) for (const expanded of [false, true]) {
    test(`A22 ${id} matching names preserve each edit and its body at ${width}, expanded=${expanded}`, async () => {
      const { args, content } = contract(id);
      const details = detailsFor(id);
      const paths = literalPaths[id];
      const rows = (await renderResult(id, args, details, width, expanded, content)).map(row => row.trim());
      frame(rows);
      const events = rows.filter(row => row.includes('←') || row.includes('1 + '));
      const expected = [`┃ ← Edited ${paths[0]}`, 'first'];
      if (paths.length > 1) {
        expected.push(`┃ ← Edited ${paths[1]}${expanded ? '' : ' (…)'}`);
        if (expanded) expected.push('second');
      }
      assert.deepEqual(events.map(row => row.includes('←') ? row : row.split('1 + ')[1]!.trim()), expected);
    });
  }
}

for (const expanded of [false, true]) {
  test(`A22 matching names distinguish deletion from clearing, expanded=${expanded}`, async () => {
    const id = 'a22:mixed';
    const { args, content } = contract(id);
    const rows = (await renderResult(id, args, detailsFor(id), 120, expanded, content)).map(row => row.trim());
    frame(rows);
    assert.deepEqual(rows.filter(row => row.includes('←')), [
      '┃ ← Deleted mixed/y\\d.txt', `┃ ← Edited mixed/y/d.txt${expanded ? '' : ' (…)'}`,
    ]);
    assert.equal(rows.filter(row => row.includes('1 - one')).length, expanded ? 1 : 0);
  });

  test(`A22 matching duplicate keys preserve distinct edit bodies, expanded=${expanded}`, async () => {
    const id = 'a22:pair';
    const { args, content } = contract(id);
    const { files } = foldedUnixPathDetails(id);
    const rows = (await renderResult(id, args, groupDetails(files, () => false), 120, expanded, content)).map(row => row.trim());
    frame(rows);
    assert.deepEqual(rows.filter(row => row.includes('←')), [
      '┃ ← Edited pair/u/e.txt', `┃ ← Edited pair/u/e.txt${expanded ? '' : ' (…)'}`,
    ]);
    assert.deepEqual(rows.filter(row => row.includes('1 + ')).map(row => row.split('1 + ')[1]!.trim()),
      expanded ? ['first', 'second'] : ['first']);
  });
}

// A single edited file plus a deletion is still a group. Only the first diff can hide details here.
for (const [width, added, visual] of [[120, 6, 9], [120, 7, 10], [120, 8, 11], [121, 7, 9], [121, 8, 10], [121, 9, 11]] as const) {
  const path = 'HG2/a.txt', deleted = 'HG2/b.txt';
  const lines = Array.from({ length: added }, (_, i) => `replacement_${i + 1}`);
  const diff = ['-1 one', ...lines.map((text, i) => `+${i + 1} ${text}`), ' 2 two', ' 3 three'].join('\n');
  const full = async () => (await renderResult('reference', { path }, { diff }, width)).map(row => row.trim());
  test(`V01 default control ${visual} visual rows at ${width}`, async () => {
    const rows = await full();
    frame(rows);
    assert.equal(rows.length, visual + 4);
    assert.match(rows.at(-2)!, /three$/u);
    const preview = (await renderResult('reference', { path }, { diff }, width, false)).map(row => row.trim());
    assert.deepEqual(preview, visual === 11 ? [...rows.slice(0, 13), hint, '┃'] : rows);
  });
  test(`V01 HG2 synthetic ${visual} visual rows at ${width}`, async () => {
    const patch = captures.cases.find(example => example.id === 'HG2')!.patch.replace('+X', lines.map(text => `+${text}`).join('\n'));
    const removal = '-1 red\n-2 blue';
    const rows = (await renderResult('HG2', { patch }, {
      complete: true, partial: false, additions: added, deletions: 3,
      classifications: [applied(`${captures.cwd}/${path}`, 'primary', false), applied(`${captures.cwd}/${deleted}`, 'primary', true)],
      files: [{ path, diff, additions: added, deletions: 1 }, { path: deleted, diff: removal, additions: 0, deletions: 2 }],
      diff: `${path} (+${added}/-1)\n${diff}\n${deleted} (+0/-2)\n${removal}`,
    }, width, false)).map(row => row.trim());
    assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
    const expected = (await full()).slice(0, 3 + Math.min(10, visual));
    if (visual === 11) expected.push('┃ …');
    expected.push('┃', `┃ ← Deleted ${deleted}`);
    if (visual === 11) expected.push('┃', hint);
    assert.deepEqual(rows, [...expected, '┃']);
  });
}

test('V01 PAIR-RE later edit suffix wraps with the title', async () => {
  const { patch } = captures.cases.find(example => example.id === 'PAIR-RE')!;
  const a = 'PAIR-RE/in0.txt', b = 'PAIR-RE/in1.txt';
  const rows = (await renderResult('PAIR-RE', { patch }, {
    complete: true, partial: false, additions: 1, deletions: 4,
    classifications: [applied(`${captures.cwd}/${a}`, 'primary', true), applied(`${captures.cwd}/${b}`, 'primary', false)],
    files: [{ path: a, diff: removed, additions: 0, deletions: 3 }, { path: b, diff: change, additions: 1, deletions: 1 }],
    diff: `${a} (+0/-3)\n${removed}\n${b} (+1/-1)\n${change}`,
  }, 26, false)).map(row => row.trim());
  assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
  frame(rows);
  assert.deepEqual(rows.slice(-3), ['┃', hint, '┃']);
  const titles = rows.slice(1, -3).map(row => row.slice(1).trim()).join('').replaceAll(' ', '');
  assert.equal(titles, `←Deleted${a}←Edited${b}(…)`);
  assert.ok(rows.length > 7, 'at least one title wraps');
});

// Synthetic G07: only whole operations can be hidden. A move has two classifications but one title.
for (const [count, footer] of [
  [7, null], [8, null], [9, '┃ … 1 more operation (Click to expand)'], [10, '┃ … 2 more operations (Click to expand)'],
] as const) {
  for (const expanded of [false, true]) test(`V02 G07 ${count} operations ${expanded ? 'expanded' : 'compact'}`, async () => {
    const sources = Array.from({ length: count }, (_, i) => `group/in${i}.txt`);
    const files = sources.map((name, i) => i % 2 === 0
      ? { path: `group/new${i}.txt`, sourcePath: `${captures.cwd}/${name}`, diff: moved, additions: 3, deletions: 0 }
      : { path: name, diff: removed, additions: 0, deletions: 3 });
    const patch = files.map(({ path, sourcePath }) => sourcePath
      ? `[${sourcePath}#2543]\nMV ${path}` : `[${captures.cwd}/${path}#2543]\nREM`).join('\n');
    const rows = await renderResult('V02', { patch }, groupDetails(files, () => true), 120, expanded);
    assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
    frame(rows);
    const titles = sources.map((name, i) => i % 2 === 0 ? `┃ ← Moved ${name} → group/new${i}.txt` : `┃ ← Deleted ${name}`);
    const expected = (expanded ? titles : titles.slice(0, 8)).flatMap(title => ['┃', title]);
    if (!expanded && footer) expected.push('┃', footer);
    assert.deepEqual(rows.map(row => row.trim()), [...expected, '┃']);
  });
}

for (const [count, footer] of [[8, hint], [9, '┃ … 1 more operation (Click to expand)']] as const) {
  test(`V02 ${count} edits with a clipped first diff and hidden details`, async () => {
    const files = Array.from({ length: count }, (_, i) => ({
      path: `group/in${i}.txt`, diff: i === 0 ? long : change, additions: 1, deletions: 1,
    }));
    const patch = files.map(({ path }, i) => `[${captures.cwd}/${path}#2543]\nPUT 1:\n+${i === 0 ? 'z'.repeat(20_000) : 'X'}`).join('\n');
    const rows = await renderResult('V02', { patch }, groupDetails(files, () => false), 120, false);
    const first = (await renderResult('reference', { path: 'group/in0.txt' }, { diff: long }, 120, false)).map(row => row.trim());
    assert.equal(first.at(-2), hint);
    const later = files.slice(1, 8).flatMap(({ path }) => ['┃', `┃ ← Edited ${path} (…)`]);
    assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
    frame(rows);
    assert.deepEqual(rows.map(row => row.trim()), [...first.slice(0, -2), '┃ …', ...later, '┃', footer, '┃']);
  });
}

// At 20 content cells the first row has room for exactly ten cells after '← Deleted '.
for (const [length, titleRows] of [[50, 3], [70, 4], [71, 5]] as const) {
  const name = 'a'.repeat(length);
  const title = ['← Deleted aaaaaaaaaa', 'a'.repeat(20), 'a'.repeat(20), 'a'.repeat(20), 'a'].slice(0, titleRows);
  for (const padding of [0, 1]) {
    const width = 23 + 2 * padding;
    test(`V03 default control: ${titleRows} title rows padding ${padding}`, async () => {
      const path = `${name}x`;
      const rows = (await rawResult('reference', { path }, { diff: change }, width, false, padding)).map(row => plain(row).trim());
      frame(rows);
      // The extra letter offsets the shorter 'Edited' label. A sole edit must keep even row five.
      assert.equal(rows.indexOf('┃', 1) - 1, titleRows);
      assert.equal(rows.slice(1, rows.indexOf('┃', 1)).map(row => row.slice(2)).join(''), `← Edited ${path}`);
    });
    for (const expanded of [false, true]) test(`V03 deletion ${titleRows} rows padding ${padding} ${expanded ? 'expanded' : 'compact'}`, async () => {
      const patch = `[${captures.cwd}/${name}#2543]\nREM\n[${captures.cwd}/b#2543]\nMV c`;
      const details = groupDetails([
        { path: name, diff: removed, additions: 0, deletions: 3 },
        { path: 'c', sourcePath: `${captures.cwd}/b`, diff: moved, additions: 3, deletions: 0 },
      ], () => true);
      const rows = (await rawResult('V03', { patch }, details, width, expanded, padding)).map(row => plain(row).trim());
      assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
      frame(rows);
      const expected = ['┃', ...(expanded ? title : title.slice(0, 4)).map(line => `┃ ${line}`), '┃', '┃ ← Moved b → c'];
      if (!expanded && titleRows === 5) expected.push('┃', hint);
      assert.deepEqual(rows, [...expected, '┃']);
    });
  }
}

// The suffix alone would occupy row five. Do not reserve room for it or count the edit as missing.
test('V03 later edit suffix falls outside four rows; plain hint wraps', async () => {
  const name = 'b'.repeat(39);
  const patch = `[${captures.cwd}/a#2543]\nREM\n[${captures.cwd}/${name}#2543]\nPUT 1:\n+X`;
  const details = groupDetails([
    { path: 'a', diff: removed, additions: 0, deletions: 3 },
    { path: name, diff: change, additions: 1, deletions: 1 },
  ], path => path === 'a');
  const rows = (await renderResult('V03', { patch }, details, 17, false)).map(row => row.trim());
  assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
  assert.deepEqual(rows, ['┃', '┃ ← Deleted a', '┃', '┃ ← Edited bbb', ...Array(3).fill(`┃ ${'b'.repeat(12)}`),
    '┃', '┃ … (Click to', '┃ expand)', '┃']);
});

function narrowGroup(count: number) {
  const source = 'z'.repeat(100);
  const files: GroupFile[] = [{ path: 'destination', sourcePath: `${captures.cwd}/${source}`, diff: moved, additions: 3, deletions: 0 }];
  const sections = [`[${captures.cwd}/${source}#2543]\nMV destination`];
  for (let i = 1; i < count; i++) {
    const path = `${i}${'界'.repeat(40)}`;
    files.push({ path, diff: removed, additions: 0, deletions: 3 });
    sections.push(`[${captures.cwd}/${path}#2543]\nREM`);
  }
  return { patch: sections.join('\n'), details: groupDetails(files, () => true) };
}

for (const [count, message] of [[9, '… 1 more operation'], [10, '… 2 more operations']] as const) {
  test(`V03 ${count} operations: each title gets four rows, counted hint wraps`, async () => {
    const { patch, details } = narrowGroup(count);
    const rows = (await renderResult('V03', { patch }, details, 25, false)).map(row => row.trim());
    assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
    frame(rows);
    const expected = ['┃', `┃ ← Moved ${'z'.repeat(12)}`, ...Array(3).fill(`┃ ${'z'.repeat(20)}`)];
    for (let i = 1; i <= 7; i++) expected.push('┃', `┃ ← Deleted ${i}${'界'.repeat(4)}`, ...Array(3).fill(`┃ ${'界'.repeat(10)}`));
    assert.deepEqual(rows, [...expected, '┃', `┃ ${message}`, '┃ (Click to expand)', '┃']);
  });
}

for (const width of [0, 1, 2, 6]) test(`V03 minimum width ${width}: bounded output without recursion`, async () => {
  const { patch, details } = narrowGroup(9);
  const rows = (await renderResult('V03', { patch }, details, width, false)).map(row => row.trim());
  assert.doesNotMatch(rows.join(''), /NATIVE_CALL|NATIVE_RESULT/u);
  if (!width) return assert.equal(rows.length, 0);
  // At one content cell even the action names fill the title budget. Spaces do not get their own rows.
  const stripe = width === 1 ? '' : '┃';
  const line = (text: string) => width === 2 ? `${stripe}${text}` : `${stripe} ${text}`.trim();
  const expected = [stripe, ...Array.from('←Mov', line)];
  for (let i = 1; i <= 7; i++) expected.push(stripe, ...Array.from('←Del', line));
  assert.equal(rows.length, 46);
  assert.deepEqual(rows, [...expected, stripe, ...Array.from('…1mo', line), stripe]);
});

test('V03 resize restores the hidden move destination and removes the plain hint', async () => {
  const { patch, details } = narrowGroup(2);
  const frames = (await resultFrames('V03', { patch }, details, [25, 160, 25], false))
    .map(rows => rows.map(row => plain(row).trim()));
  for (const rows of frames) assert.doesNotMatch(rows.join(''), /NATIVE_CALL|NATIVE_RESULT/u);
  assert.equal(frames[0]!.at(-2), hint);
  assert.doesNotMatch(frames[0]!.join(''), /destination/u);
  assert.deepEqual(frames[1], ['┃', `┃ ← Moved ${'z'.repeat(100)} → destination`, '┃', `┃ ← Deleted 1${'界'.repeat(40)}`, '┃']);
  assert.deepEqual(frames[2], frames[0]);
});

test('V03 four title rows do not consume the first ten visual diff rows', async () => {
  const path = 'a'.repeat(100);
  const patch = `[${captures.cwd}/${path}#2543]\nPUT 1:\n+${'z'.repeat(20_000)}\n[${captures.cwd}/b#2543]\nREM`;
  const details = groupDetails([
    { path, diff: long, additions: 1, deletions: 1 },
    { path: 'b', diff: removed, additions: 0, deletions: 3 },
  ], name => name === 'b');
  const reference = (await renderResult('reference', { path }, { diff: long }, 25, false)).map(row => row.trim());
  const start = reference.indexOf('┃', 1);
  assert.ok(start > 5);
  assert.equal(reference.indexOf(hint), start + 11);
  const rows = (await renderResult('V03', { patch }, details, 25, false)).map(row => row.trim());
  assert.doesNotMatch(rows.join(''), /NATIVE_CALL|NATIVE_RESULT/u);
  assert.deepEqual(rows, [...reference.slice(0, 5), ...reference.slice(start, -2), '┃ …', '┃', '┃ ← Deleted b', '┃', hint, '┃']);
});

for (const view of ['live', 'unmatched'] as const) {
  test(`W01 ordinary edit control: ${view} completion before turn end`, async () => {
    const rows = await renderResult('control', { path: 'control.txt' }, { diff: long }, 120, view);
    frame(rows);
    assert.equal(rows.some(row => row.trim() === hint), view === 'unmatched');
    assert.equal(rows.some(row => row.includes('three')), view === 'live');
  });

  test(`W01 G07 ${view}: nine long titles distinguish full from compact without any edit body`, async () => {
    const { patch, details } = narrowGroup(9);
    const rows = await renderResult('W01', { patch }, details, 25, view);
    const text = rows.join('\n');
    assert.doesNotMatch(text, /NATIVE_CALL|NATIVE_RESULT/u);
    frame(rows);
    assert.equal(rows.filter(row => row.includes('← Deleted')).length, view === 'live' ? 8 : 7);
    assert.equal(text.includes('destination'), view === 'live');
    assert.equal(text.includes('… 1 more operation'), view === 'unmatched');
  });
}

test('W01 HG1: completion of another call cannot reveal the second edit', async () => {
  const { patch } = captures.cases.find(row => row.id === 'HG1')!;
  const details = groupDetails([
    { path: 'HG1/a.txt', diff: change, additions: 1, deletions: 1 },
    { path: 'HG1/b.txt', diff: red, additions: 1, deletions: 1 },
  ], () => false);
  const rows = await renderResult('HG1', { patch }, details, 120, 'unmatched');
  assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT|1 - red/u);
  frame(rows);
  assert.ok(rows.some(row => row.trim() === '┃ ← Edited HG1/b.txt (…)'));
  assert.equal(rows.at(-2)!.trim(), hint);
});

test('W01 HG1: a completion after the final result reveals the group before turn end', async () => {
  const { patch } = captures.cases.find(row => row.id === 'HG1')!;
  const details = groupDetails([
    { path: 'HG1/a.txt', diff: change, additions: 1, deletions: 1 },
    { path: 'HG1/b.txt', diff: red, additions: 1, deletions: 1 },
  ], () => false);
  const h = fixture();
  try {
    await h.ready; await h.start();
    const id = 'late-completion';
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const tool = attachEdit(h, id, { patch });
    tool.markExecutionStarted();
    const result = { content: [], isError: false, details };
    tool.updateResult(result, false);
    const before = (await readyRows(tool)).join('\n');
    assert.match(before, /Edited HG1\/b\.txt \(…\)/u);
    assert.doesNotMatch(before, /1 - red/u);
    h.events.get('tool_execution_end')!({ type: 'tool_execution_end', toolCallId: id, toolName: 'edit', result, isError: false }, h.ctx);
    const after = (await readyRows(tool)).join('\n');
    assert.match(after, /1 - red/u);
    assert.doesNotMatch(after, /Click to expand|NATIVE_RESULT/u);
  } finally { await h.stop(); }
});

function completeGroup(h: LiveFixture, group: CardGroup) {
  const { patch, details, content } = groupInput(group);
  const tool = attachEdit(h, group.id, { patch });
  completeLiveFile(h, tool, { content, isError: false, details });
  return tool;
}

for (const group of groups) test(`W02 ${group.rule} ${group.id} displaces exactly one older card at turn end`, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const writes = Array.from({ length: 10 }, (_, i) => addWrite(h, i));
    const full = () => writes.map((tool, i) => tool.render(80).join('\n').includes(`window_${i}_row_13`));
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.deepEqual(full(), Array(10).fill(true));
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    completeGroup(h, group).render(120);
    assert.deepEqual(full(), Array(10).fill(true), 'do not evict before turn end');
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.deepEqual(full(), [false, ...Array(9).fill(true)]);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.match(writes[0]!.render(80).map(plain).join('\n'), /Click to expand/u);
  } finally { await h.stop(); }
});

test('W02 twelve edits remain full through nine newer writes and switch together on the tenth', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const tool = completeGroup(h, groups.find(group => group.id === 'SET-EEEEEEEEEEEE')!);
    const rows = () => tool.render(120).map(row => plain(row).trim());
    rows();
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    for (let i = 0; i < 9; i++) addWrite(h, i);
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    const full = rows();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    addWrite(h, 9);
    assert.deepEqual(rows(), full);
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    rows();
    await new Promise<void>(resolve => setImmediate(resolve));
    const compact = rows();
    assert.doesNotMatch([...full, ...compact].join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
    const titles = Array.from({ length: 12 }, (_, i) => `┃ ← Edited SET-EEEEEEEEEEEE/in${i}.txt`);
    assert.deepEqual(full.filter(row => row.includes('← Edited')), titles);
    assert.equal(full.filter(row => row.includes('1 + X')).length, 12);
    assert.deepEqual(compact.filter(row => row.includes('← Edited')), titles.slice(0, 8).map((title, i) => i ? `${title} (…)` : title));
    assert.equal(compact.filter(row => row.includes('1 + X')).length, 1);
    assert.equal(compact.at(-2), '┃ … 4 more operations (Click to expand)');
  } finally { await h.stop(); }
});

// G and V separately check the full and compact rows. Here check the transitions between them.
for (const group of groups) test(`W03 ${group.rule} ${group.id} restored, global and whole-card click`, async () => {
  let preparations = 0;
  const h = fixture('tui', false, undefined, undefined, () => { preparations++; });
  try {
    await h.ready; await h.start();
    const { patch, details } = groupInput(group);
    const tool = restoredEdit(h, group.id, { patch }, details);
    const compact = await readyRows(tool);
    const distinct = group.rule === 'G01' || group.rule === 'G04' || /^(?:PAIR-[RMV][EC])$/u.test(group.id);
    assert.equal(compact.some(row => row.includes('Click to expand')), distinct);
    tool.setExpanded(true);
    const full = await readyRows(tool);
    assert.ok(!full.some(row => row.includes('Click to expand') || row.endsWith(' (…)')));
    assert.equal(full.filter(row => row.includes('← ')).length, Object.keys(group.entries).length);
    if (!distinct) assert.deepEqual(full, compact);
    const title = (rows: string[]) => rows.findLastIndex(row => row.includes('← '));
    for (const [expanded, expected] of [[true, full], [false, compact]] as const) {
      if (!expanded) tool.setExpanded(false);
      assert.deepEqual(await readyRows(tool), expected);
      if (distinct) continue;
      const before = [preparations, h.root.requests];
      for (let i = 0; i < 3; i++) assert.equal(clickFile(tool, title(expected), 120)?.handled, undefined);
      await settled();
      assert.deepEqual([preparations, h.root.requests], before);
      assert.deepEqual(await readyRows(tool), expected);
    }
    if (!distinct) return;
    assert.equal(clickFile(tool, title(compact), 120)?.handled, true);
    assert.deepEqual(await readyRows(tool), full);
    assert.equal(clickFile(tool, 1, 120)?.handled, true);
    assert.deepEqual(await readyRows(tool), compact);
  } finally { await h.stop(); }
});

for (const target of ['first title', 'first diff', 'separator', 'deletion', 'move', 'hint'] as const) {
  test(`W03 SET-ECMRV click on ${target} toggles all sections`, async () => {
    const h = fixture();
    try {
      await h.ready; await h.start();
      const id = 'SET-ECMRV';
      const { patch, details } = groupInput(groups.find(group => group.id === id)!);
      const tool = restoredEdit(h, id, { patch }, details);
      const compact = await readyRows(tool);
      const second = compact.findIndex(row => row.includes('in1.txt (…)'));
      assert.ok(second > 1 && compact[second - 1] === '┃');
      const y = {
        'first title': compact.findIndex(row => row.includes('in0.txt')),
        'first diff': compact.findIndex(row => row.includes('1 + X')),
        separator: second - 1,
        deletion: compact.findIndex(row => row.includes('← Deleted')),
        move: compact.findIndex(row => row.includes('← Moved')),
        hint: compact.indexOf(hint),
      }[target];
      assert.ok(y > 0);
      assert.equal(clickFile(tool, y, 120)?.handled, true);
      const full = await readyRows(tool);
      assert.equal(full.filter(row => row.includes('1 - one')).length, 2);
      assert.ok(!full.includes(hint));
      const laterBody = full.findLastIndex(row => row.includes('1 - one'));
      assert.equal(clickFile(tool, laterBody, 120)?.handled, true);
      assert.deepEqual(await readyRows(tool), compact);
    } finally { await h.stop(); }
  });
}

for (const id of ['ordinary', 'HG1']) test(`W03 ${id}: selection and per-card override of global expansion`, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const { patch, details } = groupInput(groups.find(group => group.id === 'HG1')!);
    const tool = id === 'ordinary' ? restoredEdit(h, id, { path: 'control.txt' }, { diff: long }) : restoredEdit(h, id, { patch }, details);
    const other = writeOwner(h, 'other', writeSource('other'));
    other.updateResult({ content: [], isError: false }, false);
    const compact = await readyRows(tool);
    assert.ok(compact.includes(hint));
    tool.setExpanded(true); other.setExpanded(true);
    const full = await readyRows(tool);
    assert.ok(!full.includes(hint));
    h.root.selection = true;
    assert.equal(clickFile(tool, 1, 120)?.handled, undefined);
    assert.deepEqual(await readyRows(tool), full);
    h.root.selection = false;
    assert.equal(clickFile(tool, 1, 120)?.handled, true);
    assert.deepEqual(await readyRows(tool), compact);
    assert.match((await readyRows(other)).join('\n'), /other_row_13/u);
    tool.setExpanded(false); other.setExpanded(false);
    assert.deepEqual(await readyRows(tool), compact);
    assert.equal(clickFile(tool, 1, 120)?.handled, true);
    tool.setExpanded(true); tool.setExpanded(false);
    assert.deepEqual(await readyRows(tool), full);
  } finally { await h.stop(); }
});

test('W03 G07 identical wide titles become clickable after clipping and return to inert when wide', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const { patch, details } = narrowGroup(2);
    const tool = restoredEdit(h, 'narrow', { patch }, details);
    const wide = await readyRows(tool, 160);
    assert.equal(clickFile(tool, 1, 160)?.handled, undefined);
    const narrow = await readyRows(tool, 25);
    assert.ok(narrow.includes(hint));
    assert.equal(clickFile(tool, 1, 25)?.handled, true);
    assert.match((await readyRows(tool, 25)).join(''), /destination/u);
    assert.deepEqual(await readyRows(tool, 160), wide);
    assert.equal(clickFile(tool, 1, 160)?.handled, undefined);
    assert.ok(!(await readyRows(tool, 25)).includes(hint));
  } finally { await h.stop(); }
});

test('W03 V01 later context-only diff does not offer to expand an identical view', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const details = groupDetails([
      { path: 'a.txt', diff: change, additions: 1, deletions: 1 },
      { path: 'b.txt', diff: '@@ -1 +1 @@\n RETAINED_CONTEXT_ROW', additions: 0, deletions: 0 },
    ], () => false);
    const patch = '[a.txt#ABCD]\nPUT 1:\n+X\n[b.txt#ABCD]\nPUT 1:\n+RETAINED_CONTEXT_ROW';
    const tool = restoredEdit(h, 'context-only', { patch }, details);
    const compact = await readyRows(tool, 120);
    assert.ok(compact.includes('┃ ← Edited b.txt'));
    assert.doesNotMatch(compact.join('\n'), /RETAINED_CONTEXT_ROW|unsupported format|\(…\)|Click to expand/u);
    assert.equal(clickFile(tool, 1, 120)?.handled, undefined);
    tool.setExpanded(true);
    assert.deepEqual(await readyRows(tool, 120), compact);
  } finally { await h.stop(); }
});

test('W03 G07 counted hint alone reveals the ninth operation, not a diff', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const { patch, details } = narrowGroup(9);
    const tool = restoredEdit(h, 'nine', { patch }, details);
    const compact = await readyRows(tool, 160);
    assert.equal(compact.at(-2), '┃ … 1 more operation (Click to expand)');
    assert.equal(clickFile(tool, compact.length - 2, 160)?.handled, true);
    const full = await readyRows(tool, 160);
    assert.equal(full.at(-2), `┃ ← Deleted 8${'界'.repeat(40)}`);
    assert.deepEqual(full.slice(0, -2), compact.slice(0, -2));
    assert.equal(clickFile(tool, full.length - 2, 160)?.handled, true);
    assert.deepEqual(await readyRows(tool, 160), compact);
  } finally { await h.stop(); }
});

for (const manual of ['full', 'compact']) test(`W03 manual ${manual} beats automatic window changes`, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const tool = completeGroup(h, groups.find(group => group.id === 'HG1')!);
    const full = await readyRows(tool);
    assert.match(full.join('\n'), /1 - red/u);
    assert.equal(clickFile(tool, 1, 120)?.handled, true);
    const compact = await readyRows(tool);
    assert.ok(compact.includes(hint));
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.deepEqual(await readyRows(tool), compact);
    if (manual === 'full') assert.equal(clickFile(tool, 1, 120)?.handled, true);
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    for (let i = 0; i < (manual === 'full' ? 10 : 1); i++) addWrite(h, i);
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.deepEqual(await readyRows(tool), manual === 'full' ? full : compact);
    tool.setExpanded(true);
    assert.deepEqual(await readyRows(tool), full);
    tool.setExpanded(false);
    assert.deepEqual(await readyRows(tool), manual === 'full' ? full : compact);
  } finally { await h.stop(); }
});

// Expected operations come from the observed disk effects, not from missing diffs or zero counts.
const mixedUpdates: Record<string, { files: { path: string; diff?: string; additions: number; deletions: number }[]; diff?: string }> =
  fixtureGroup('B01', 'details');
const observed: Record<string, string> = { HG7: 'NE', HG9: 'EN', HL15: 'NE' };
for (const [id, details] of Object.entries(mixedUpdates)) {
  const operations = observed[id] ?? id.split('-')[1]!;
  const { patch } = captures.cases.find(row => row.id === id)!;
  for (const view of ['compact', 'expanded', 'live']) test(`B01 ${id} ${view} preserves every confirmed unchanged file`, async () => {
    const rows = await renderResult(id, { patch }, details, 120, view === 'live' ? 'live' : view === 'expanded', contract(id).content);
    assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
    frame(rows);
    const expected = ['┃'];
    let hidden = false;
    for (const [i, op] of [...operations].entries()) {
      const file = details.files[i]!;
      if (op === 'N') expected.push(`┃ ← Unchanged ${file.path}`);
      else if (op === 'R') expected.push(`┃ ← Deleted ${file.path}`);
      else if (op === 'M' || op === 'V') expected.push(`┃ ← Moved ${id}/in${i}.txt → ${file.path}`);
      else if (view === 'compact' && i > 0) {
        expected.push(`┃ ← Edited ${file.path} (…)`);
        hidden = true;
      } else {
        const reference = await renderResult(file.path, { path: file.path }, { diff: file.diff }, 120, view !== 'compact');
        frame(reference);
        assert.equal(reference[1]!.trim(), `┃ ← Edited ${file.path}`);
        expected.push(...reference.slice(1, -1).map(row => row.trim()));
      }
      expected.push('┃');
    }
    if (hidden) expected.push(hint, '┃');
    assert.deepEqual(rows.map(row => row.trim()), expected);
  });
}

for (const scenario of ['missing diff', 'omitted preview', 'unconfirmed status']) {
  test(`B01 ${scenario} alone cannot justify an Unchanged title`, async () => {
    const id = 'HG9';
    const { patch } = captures.cases.find(row => row.id === id)!;
    const details = structuredClone(mixedUpdates[id]!);
    const [changed, sibling] = details.files;
    delete changed!.diff;
    delete details.diff;
    if (scenario === 'omitted preview') Object.assign(details, { diffPreviewOmitted: true });
    if (scenario === 'unconfirmed status') Object.assign(details, { partial: true, complete: false, classifications: [] });
    const rows = await renderResult(id, { patch }, details, 120);
    assert.ok(!rows.some(row => row.includes(`← Unchanged ${changed!.path}`)));
    if (scenario === 'unconfirmed status') assert.ok(!rows.some(row => row.includes(`← Unchanged ${sibling!.path}`)));
  });
}

const omittedGroups: Record<'HZ2' | 'HL5', Record<string, unknown>> =
  fixtureGroup('B03', 'details');
const omissionNotice = 'Diff unavailable: the tool reported truncation.';
const omissionReason = 'The edits succeeded, but the tool did not return any diffs. The combined diff exceeded the response size limit.';

async function checkOmission(raw: string[], unchanged = false) {
  const rows = raw.map(row => plain(row).trim());
  assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT|RESULT_BODY|\[error:|\[no changes\]/u);
  assert.equal(rows.some(row => row.includes('← Unchanged')), unchanged);
  frame(rows);
  await checkFramePaint(raw, 'warning', [[omissionNotice, 'error'], [omissionReason, 'syntaxComment']]);
  const text = rows.map(row => row.slice(1)).join('').replace(/\s+/gu, '');
  const warning = (omissionNotice + omissionReason).replace(/\s+/gu, '');
  assert.equal(text.split(warning).length, 2, 'one complete shared explanation at any width');
  assert.ok(text.indexOf(warning) > text.lastIndexOf('←Edited'));
  if (text.includes('Clicktoexpand')) assert.ok(text.indexOf(warning) < text.indexOf('Clicktoexpand'));
  return rows;
}

for (const id of ['HZ2', 'HL5'] as const) {
  const { patch } = captures.cases.find(row => row.id === id)!;
  for (const expanded of [false, true, 'live'] as const) {
    for (const width of [24, 140]) test(`B03 ${id} warning explains omission at ${width}, expanded=${expanded}`, async () => {
      const raw = await rawResult(id, { patch }, omittedGroups[id], width, expanded, 1, contract(id).content);
      const rows = await checkOmission(raw);
      if (width === 24) return;
      const counts = '┃ 1 line added, 1 line removed';
      assert.deepEqual(rows, ['┃', `┃ ← Edited ${id}/a.txt`, '┃', counts, '┃',
        ...(expanded ? [`┃ ← Edited ${id}/b.txt`, '┃', counts] : [`┃ ← Edited ${id}/b.txt (…)`]),
        '┃', `┃ ${omissionNotice}`, '┃', `┃ ${omissionReason}`, ...(expanded ? [] : ['┃', hint]), '┃']);
    });
  }
  test(`B03 ${id} no size claim from missing diffs alone`, async () => {
    const details = { ...omittedGroups[id] };
    delete details.diffPreviewOmitted;
    for (const expanded of [false, true]) {
      const rows = await renderResult(id, { patch }, details, 140, expanded);
      assert.doesNotMatch(rows.join('\n'), /size limit|reported truncation|\[no changes\]/u);
    }
  });
}

for (const expanded of [false, true]) test(`B03 nine edited files keep one explanation, expanded=${expanded}`, async () => {
  const counts = [[17, 0], [0, 25], [154, 32], [0, 1], [1, 0], [1, 2], [2, 1], [3, 4], [5, 6]] as const;
  const files = counts.map(([additions, deletions], i) => ({ path: `file${i}.txt`, additions, deletions }));
  const patch = files.map(({ path }) => `[${path}#2543]\nPUT 1:\n+X`).join('\n');
  const details = { complete: true, partial: false, diffPreviewOmitted: true, files,
    classifications: files.map(file => applied(`${captures.cwd}/${file.path}`, 'primary', false)),
    additions: files.reduce((sum, f) => sum + f.additions, 0), deletions: files.reduce((sum, f) => sum + f.deletions, 0) };
  const rows = await checkOmission(await rawResult('nine', { patch }, details, 140, expanded));
  assert.equal(rows.filter(row => row.includes('← Edited')).length, expanded ? 9 : 8);
  assert.deepEqual(rows.filter(row => /lines? (added|removed)/u.test(row)), expanded ? [
    '┃ 17 lines added', '┃ 25 lines removed', '┃ 154 lines added, 32 lines removed', '┃ 1 line removed', '┃ 1 line added',
    '┃ 1 line added, 2 lines removed', '┃ 2 lines added, 1 line removed', '┃ 3 lines added, 4 lines removed', '┃ 5 lines added, 6 lines removed',
  ] : ['┃ 17 lines added']);
  assert.equal(rows.at(-2), expanded ? `┃ ${omissionReason}` : '┃ … 1 more operation (Click to expand)');
});

const singleOmissions: Record<string, Record<string, unknown>> =
  fixtureGroup('B04', 'details');
const singleReason = 'The edit succeeded, but the tool did not return a diff. This can happen when the file or the diff exceeds a size limit.';

async function singlePanel(raw: string[], path: string, counts?: string) {
  const rows = raw.map(row => plain(row).trim());
  assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
  assert.deepEqual(rows, ['┃', `┃ ← Edited ${path}`, '┃', ...(counts ? [`┃ ${counts}`, '┃'] : []),
    `┃ ${omissionNotice}`, '┃', `┃ ${singleReason}`, '┃']);
  await checkFramePaint(raw, 'warning');
}

for (const [id, details] of Object.entries(singleOmissions)) {
  const path = `${id}/a.txt`;
  const { args, content } = contract(id);
  const expected = id === 'DZ2' ? '1 line added' : '1 line added, 1 line removed';
  for (const expanded of [false, true]) test(`B04 ${id} single omission, expanded=${expanded}`, async () => {
    await singlePanel(await rawResult(id, args, details, 140, expanded, 1, content), path, expected);
  });
}

for (const [name, counts, expected] of [
  ['absent', {}, undefined], ['zero', { additions: 0, deletions: 0 }, undefined],
  ['incomplete', { additions: 1 }, undefined], ['negative', { additions: -1, deletions: 1 }, undefined],
  ['fractional', { additions: 0.5, deletions: 1 }, undefined], ['string', { additions: 2, deletions: '1' }, undefined],
  ['removed', { additions: 0, deletions: 25 }, '25 lines removed'],
  ['mixed', { additions: 154, deletions: 32 }, '154 lines added, 32 lines removed'],
] as const) {
  test(`B04 default ${name} counters preserve the warning`, async () => {
    const path = 'control.txt';
    await singlePanel(await rawResult('control', { path }, { truncated: true, ...counts }, 140, false), path, expected);
  });
  test(`B04 hashline ${name} counters preserve the warning`, async () => {
    const path = 'HZ1/a.txt';
    const { patch } = captures.cases.find(row => row.id === 'HZ1')!;
    const details = { ...singleOmissions.HZ1, additions: 77, deletions: 13, files: [{ path, ...counts }] };
    await singlePanel(await rawResult('HZ1', { patch }, details, 140, false), path, expected);
  });
}

for (const id of ['DZ1', 'HZ1']) {
  const path = `${id}/a.txt`;
  const { args } = contract(id);
  test(`B04 ${id} no extra statistics when a diff is available`, async () => {
    const file = { path, diff: change, additions: 1, deletions: 1 };
    const details = id === 'DZ1' ? file : { ...file, files: [file], complete: true, partial: false,
      classifications: [applied(`${captures.cwd}/${path}`, 'primary', false)] };
    const rows = await renderResult(id, args, details, 100);
    assert.match(rows.join('\n'), /1 \+ X/u);
    assert.doesNotMatch(rows.join('\n'), /lines? (added|removed)|Diff unavailable/u);
  });
  for (const withCounts of [true, false]) test(`B04 ${id} narrow one-view warning, counts=${withCounts}`, async () => {
    const h = fixture();
    try {
      await h.ready; await h.start();
      const tool = attachEdit(h, id, args);
      const details = withCounts ? singleOmissions[id] : id === 'DZ1' ? { truncated: true }
        : { ...singleOmissions.HZ1, additions: 0, deletions: 0, files: [{ path, additions: 0, deletions: 0 }] };
      tool.updateResult({ content: [], isError: false, details }, false);
      const rows = await readyRows(tool, 24);
      const text = rows.map(row => row.slice(1)).join('').replace(/\s+/gu, '');
      assert.equal(text.includes('1lineadded,1lineremoved'), withCounts);
      assert.doesNotMatch(text, /Clicktoexpand|nochanges|Unchanged/u);
      assert.ok(text.includes((omissionNotice + singleReason).replace(/\s+/gu, '')));
      assert.equal(clickFile(tool, 1, 24)?.handled, undefined);
      tool.setExpanded(true);
      assert.deepEqual(await readyRows(tool, 24), rows);
    } finally { await h.stop(); }
  });
}

function cardBlocks(rows: string[]) {
  return rows.slice(1, -1).map(row => row.trim().slice(1).trim()).join('\n').split('\n\n');
}

// Only the historical result records actual omission for this small mixed move.
const replacementCount = '1 line added, 1 line removed';
const mixedSections: Record<string, [string, string?][]> = {
  'b05:move': [['Moved move/a.txt → move/c.txt'], ['Edited move/b.txt', replacementCount]],
  HG2: [['Edited HG2/a.txt', replacementCount], ['Deleted HG2/b.txt']],
  'PAIR-RE': [['Deleted PAIR-RE/in0.txt'], ['Edited PAIR-RE/in1.txt', replacementCount]],
  'PAIR-EV': [['Edited PAIR-EV/in0.txt', replacementCount], ['Moved PAIR-EV/in1.txt → PAIR-EV/new1.txt']],
  'SET-ECMRV': [
    ['Edited SET-ECMRV/in0.txt', replacementCount], ['Edited SET-ECMRV/in1.txt', '1 line removed'],
    ['Moved SET-ECMRV/in2.txt → SET-ECMRV/new2.txt'], ['Deleted SET-ECMRV/in3.txt'],
    ['Moved SET-ECMRV/in4.txt → SET-ECMRV/new4.txt'],
  ],
};
for (const [id, sections] of Object.entries(mixedSections)) {
  const saved = id === 'b05:move' ? historicalResponse(id) : undefined;
  const { patch, details } = saved ? { patch: saved.args.patch, details: saved.details } : omitted(id);
  for (const expanded of [false, true, 'live'] as const) test(`B05 ${id} mixed omission, expanded=${expanded}`, async () => {
    const rows = await checkOmission(await rawResult(id, { patch }, details, 140, expanded, 1, saved?.content));
    const expected = ['┃'];
    for (const [i, [title, counts]] of sections.entries()) {
      const hidden = counts && !expanded && i > 0;
      expected.push(`┃ ← ${title}${hidden ? ' (…)': ''}`, '┃');
      if (counts && !hidden) expected.push(`┃ ${counts}`, '┃');
    }
    expected.push(`┃ ${omissionNotice}`, '┃', `┃ ${omissionReason}`, '┃');
    if (!expanded && sections.slice(1).some(([, counts]) => counts)) expected.push(hint, '┃');
    assert.deepEqual(rows, expected);
  });
}

for (const expanded of [false, true]) {
  test(`B05 actual shared budget exhausted by a changed move, narrow, expanded=${expanded}`, async () => {
    const id = 'v074:move-budget';
    const { args, details, content } = contract(id);
    const rows = await checkOmission(await rawResult(id, args, details!, 24, expanded, 1, content), true);
    const expected = [
      '← Unchanged move-budget/f0.txt',
      '← Moved move-budget/f1.txt → move-budget/new1.txt',
      '← Edited move-budget/f2.txt' + (expanded ? '' : ' (…)'),
      ...(expanded ? [replacementCount] : []),
      omissionNotice, omissionReason,
      ...(expanded ? [] : [hint.slice(1).trim()]),
    ];
    const unwrap = (blocks: string[]) => blocks.map(block => block.replace(/\s+/gu, ''));
    assert.deepEqual(unwrap(cardBlocks(rows)), unwrap(expected));
  });
  for (const id of ['PAIR-RM', 'PAIR-VR']) test(`B05 ${id} title-only card unchanged, expanded=${expanded}`, async () => {
    const { patch, details } = omitted(id);
    const reference = groupInput(groups.find(g => g.id === id)!);
    const normal = await rawResult(id, { patch }, reference.details, 140, expanded);
    const raw = await rawResult(id, { patch }, details, 140, expanded);
    const rows = raw.map(row => plain(row).trim());
    frame(rows);
    assert.equal(rows.length, 5);
    assert.match(rows.join('\n'), /← Moved/u);
    assert.match(rows.join('\n'), /← Deleted/u);
    assert.deepEqual(raw, normal);
  });
  test(`B05 only the ninth operation would have a diff, expanded=${expanded}`, async () => {
    const paths = Array.from({ length: 9 }, (_, i) => `item${i}.txt`);
    const patch = paths.map((path, i) => `[${path}#2543]\n${i < 8 ? 'REM' : 'PUT 1:\n+X'}`).join('\n');
    const details = { complete: true, partial: false, diffPreviewOmitted: true, additions: 1, deletions: 25,
      files: paths.map((path, i) => ({ path, additions: i < 8 ? 0 : 1, deletions: i < 8 ? 3 : 1 })),
      classifications: paths.map((path, i) => applied(`${captures.cwd}/${path}`, 'primary', i < 8)) };
    const rows = await checkOmission(await rawResult('ninth', { patch }, details, 140, expanded));
    const expected = paths.slice(0, 8).flatMap(path => [`┃ ← Deleted ${path}`, '┃']);
    if (expanded) expected.push('┃ ← Edited item8.txt', '┃', `┃ ${replacementCount}`, '┃');
    assert.deepEqual(rows, ['┃', ...expected, `┃ ${omissionNotice}`, '┃', `┃ ${omissionReason}`, '┃',
      ...(expanded ? [] : ['┃ … 1 more operation (Click to expand)', '┃'])]);
  });
}

// In these captured groups every ordinary edit that changed text replaced exactly one line.
const omittedWithUnchanged: Record<string, { patch: string; details: { files: readonly unknown[] } }> =
  fixtureGroup('B08', 'patch');
const omittedTitles = {
  SameEdit: ['Unchanged SameEdit/f0.txt', 'Edited SameEdit/f1.txt'],
  EditSame: ['Edited EditSame/f0.txt', 'Unchanged EditSame/f1.txt'],
  SameMoveEdit: ['Unchanged SameMoveEdit/f0.txt', 'Moved SameMoveEdit/f1.txt → SameMoveEdit/new1.txt', 'Edited SameMoveEdit/f2.txt'],
  MixedAll: ['Unchanged MixedAll/f0.txt', 'Moved MixedAll/f1.txt → MixedAll/new1.txt', 'Deleted MixedAll/f2.txt', 'Edited MixedAll/f3.txt'],
  DeleteSame: ['Deleted DeleteSame/f0.txt', 'Unchanged DeleteSame/f1.txt'],
  MoveSame: ['Moved MoveSame/f0.txt → MoveSame/new0.txt', 'Unchanged MoveSame/f1.txt'],
  MoveAndDeleteSame: ['Moved MoveAndDeleteSame/f0.txt → MoveAndDeleteSame/new0.txt', 'Deleted MoveAndDeleteSame/f1.txt', 'Unchanged MoveAndDeleteSame/f2.txt'],
};
for (const [id, titles] of Object.entries(omittedTitles)) {
  const saved = id === 'MoveSame' || id === 'SameMoveEdit' ? historicalResponse(id) : undefined;
  const { patch, details } = saved ? { patch: saved.args.patch, details: saved.details } : omittedWithUnchanged[id]!;
  const content = saved?.content ?? contract(id).content;
  const edit = titles.findIndex(title => title.startsWith('Edited '));
  for (const expanded of [false, true, 'live'] as const) test(`B08 ${id} unchanged under shared omission, expanded=${expanded}`, async () => {
    const raw = await rawResult(id, { patch }, details, 140, expanded, 1, content);
    const rows = raw.map(row => plain(row).trim());
    frame(rows);
    const hidden = !expanded && edit > 0;
    const expected = ['┃'];
    for (const [index, title] of titles.entries()) {
      expected.push(`┃ ← ${title}${index === edit && hidden ? ' (…)': ''}`, '┃');
      if (index === edit && !hidden) expected.push(`┃ ${replacementCount}`, '┃');
    }
    if (edit >= 0) expected.push(`┃ ${omissionNotice}`, '┃', `┃ ${omissionReason}`, '┃');
    if (hidden) expected.push(hint, '┃');
    assert.deepEqual(rows, expected);
    await checkFramePaint(raw, edit >= 0 ? 'warning' : 'borderMuted');
  });
  test(`B08 ${id} only hidden statistics enable expansion at ordinary width`, async () => {
    const h = fixture();
    try {
      await h.ready; await h.start();
      const tool = restoredEdit(h, id, { patch }, details, content);
      const before = await readyRows(tool, 140);
      const title = before.findIndex(row => row.includes('← Unchanged '));
      assert.ok(title > 0);
      assert.equal(clickFile(tool, title, 140)?.handled, edit > 0 ? true : undefined);
      const after = await readyRows(tool, 140);
      if (edit > 0) {
        assert.ok(!before.includes(`┃ ${replacementCount}`));
        assert.ok(after.includes(`┃ ${replacementCount}`));
      } else assert.deepEqual(after, before);
    } finally { await h.stop(); }
  });
}

for (const [id, path, titles] of [
  ['b05:move', 'move/b.txt', ['Moved move/a.txt → move/c.txt', 'Edited move/b.txt']],
  ['SameMoveEdit', 'SameMoveEdit/f2.txt', omittedTitles.SameMoveEdit],
] as const) for (const view of [false, true, 'live'] as const) {
  test(`B05/B08 ${id} restored ordinary diff, view=${view}`, async () => {
    const { args, content } = contract(id);
    const rows = (await renderResult(id, args, detailsFor(id), 140, view, content)).map(row => row.trim());
    frame(rows);
    const headings = titles.map((title, i) => `← ${title}${!view && i === titles.length - 1 ? ' (…)': ''}`);
    const ordinary = await renderResult('reference', { path }, { diff: change }, 140, true);
    const body = view ? cardBlocks(ordinary).slice(1) : [hint.slice(1).trim()];
    assert.deepEqual(cardBlocks(rows), [...headings, ...body]);
  });
}

const tagCases = ['Tag', 'TagEdit', 'EditTag', 'TagMove', 'TagPartial', 'TagOmitted'] as const;
for (const id of tagCases) for (const expanded of [false, true]) for (const width of [120, 121]) {
  test(`F01 ${id} unavailable tag preserves outcome at ${width}, expanded=${expanded}`, async () => {
    const input = contract(`f01:${id}`);
    const { args, details, content } = input;
    assert.ok(details && Array.isArray(details.classifications));
    const raw = await rawResult(id, args, details, width, expanded, 1, content);
    assert.deepEqual(input, contract(`f01:${id}`));
    const rows = raw.map(row => plain(row).trim());
    const text = rows.join('\n');
    assert.ok(!raw.some(row => row.includes('\0')));
    assert.doesNotMatch(text, /hashline|tag unavailable|re-read|applied_tag|tag_notice/iu);
    // Vary continuation metadata only, including when the entire result is a move summary.
    const control = structuredClone(details);
    assert.ok(Array.isArray(control.classifications));
    const changed = control.classifications.find(entry => entry.classification === 'applied_tag_unavailable');
    assert.ok(changed);
    Object.assign(changed, { classification: 'applied', tag_notice: null });
    assert.deepEqual(raw, await rawResult(id, args, control, width, expanded, 1, content));
    if (id === 'TagMove') {
      assert.deepEqual(rows.filter(Boolean), ['← edit TagMove/f0.txt → TagMove/new0.txt [file moved]']);
      return;
    }
    frame(rows);
    assert.equal(rows[1], `┃ ← Edited ${id}/f0.txt`);
    if (id === 'TagEdit' || id === 'EditTag' || id === 'TagOmitted') {
      assert.ok(rows.includes(`┃ ← Edited ${id}/f1.txt${expanded ? '' : ' (…)'}`));
    }
    if (id === 'TagOmitted') {
      await checkOmission(raw);
      assert.equal(rows.filter(row => row === `┃ ${replacementCount}`).length, expanded ? 2 : 1);
    } else {
      assert.match(text, / - one/u);
      if (id === 'TagPartial') {
        assert.ok(rows.includes('┃ ← Failed to write TagPartial/ro/a.txt'));
        assert.ok(rows.includes('┃ Execution stopped. The file may have been modified.'));
        assert.doesNotMatch(text, /f2\.txt/u);
      }
    }
  });
}

for (const id of tagCases) for (const expanded of [false, true]) for (const width of [120, 121]) {
  test(`D01 ${id} projects NUL only for visible edits at ${width}, expanded=${expanded}`, async () => {
    const input = contract(`f01:${id}`);
    const { args, details, content } = input;
    assert.ok(details);
    const rows = await rawResult(id, args, details, width, expanded, 1, content);
    assert.deepEqual(input, contract(`f01:${id}`));
    assert.ok(rows.every(row => !row.includes('\0')));
    const text = rows.map(plain).join('\n');
    if (id === 'TagMove') assert.match(text, /\[file moved\]/u);
    else frame(rows.map(plain));
    const visible = id !== 'TagMove' && id !== 'TagOmitted' && (expanded || id !== 'EditTag');
    assert.equal(text.split('␀').length - 1, visible ? 1 : 0);
    if (visible) assert.match(text, /1 \+ a␀b/u);
  });
}

for (const code of ['2028', '2029', '0085']) for (const shape of ['single', 'pair']) {
  const id = `d02:${code}:${shape}`;
  for (const expanded of [false, true]) for (const width of [120, 121]) {
    test(`D02 Hashline ${id} displays escaped text at ${width}, expanded=${expanded}`, async () => {
      const input = contract(id);
      const { args, details, content } = input;
      assert.ok(details && Array.isArray(details.files));
      const raw = await rawResult(id, args, details, width, expanded, 1, content);
      assert.deepEqual(input, contract(id));
      const rows = raw.map(row => plain(row).trim());
      frame(rows);
      const text = rows.join('\n');
      assert.doesNotMatch(text, /[\u2028\u2029\u0085]/u);
      assert.ok(rows.includes(`┃ ← Edited ${details.files[0].path}`));
      assert.ok(text.includes(`1 + a\\u${code}b`));
      if (shape === 'pair') {
        assert.ok(rows.includes(`┃ ← Edited ${details.files[1].path}${expanded ? '' : ' (…)'}`));
        assert.equal(text.includes('1 + X'), expanded);
      }
    });
  }
}

// Synthetic damage only. Keep the producer's aggregate diff intact to catch accidental fallback.
const unsupportedNotice = '┃ Diff unavailable: unsupported format.';
async function damagedGroup(id: string, indices: number[], expanded: boolean, width: number, counts = 'valid', diagnostics = false) {
  const { args, details, content } = contract(id);
  assert.ok(details && Array.isArray(details.files));
  for (const index of indices) {
    const file = details.files[index];
    file.diff = '-1 invalid-prefix\n+1 hidden-prefix\n+0 bad-tail';
    if (counts === 'missing') delete file.additions;
    if (counts === 'negative') file.deletions = -1;
    if (counts === 'zero') file.additions = file.deletions = 0;
  }
  if (diagnostics) details.diagnostics = [{ severity: 'error', line: 4, message: 'saved diagnostic' }];
  const saved = structuredClone(details);
  const rows = (await renderResult(id, args, details, width, expanded, content)).map(row => row.trim());
  assert.deepEqual(details, saved);
  frame(rows);
  assert.doesNotMatch(rows.join('\n'), /invalid-prefix|hidden-prefix|bad-tail|NATIVE_|truncation|response size limit|Unchanged/u);
  return rows;
}

for (const expanded of [false, true]) for (const width of [120, 121]) {
  for (const index of [0, 1]) for (const counts of ['valid', 'missing', 'negative', 'zero']) {
    test(`D03 HG1 reject only file ${index}, counts=${counts}, width=${width}, expanded=${expanded}`, async () => {
      const rows = await damagedGroup('HG1', [index], expanded, width, counts);
      const expected = ['┃'];
      const hiddenBody = !expanded && (index === 0 || counts === 'valid');
      for (const [i, name] of ['a.txt', 'b.txt'].entries()) {
        const path = `HG1/${name}`;
        expected.push(`┃ ← Edited ${path}${i && hiddenBody ? ' (…)' : ''}`);
        if (i === index) {
          if (counts === 'valid' && (!i || expanded)) expected.push('┃', `┃ ${replacementCount}`);
          expected.push('┃', unsupportedNotice);
        } else if (!i || expanded) {
          const reference = await renderResult('ordinary', { path }, { diff: i ? red : change }, width, expanded);
          frame(reference);
          assert.ok(reference.some(row => row.includes(i ? '1 - red' : '1 - one')));
          expected.push(...reference.slice(2, -1).map(row => row.trim()));
        }
        expected.push('┃');
      }
      if (hiddenBody) expected.push(hint, '┃');
      assert.deepEqual(rows, expected);
    });
  }
  test(`D03 two rejected diffs keep independent notices and one diagnostic at ${width}, expanded=${expanded}`, async () => {
    const rows = await damagedGroup('HG1', [0, 1], expanded, width, 'valid', true);
    assert.equal(rows.filter(row => row === unsupportedNotice).length, 2);
    assert.equal(rows.filter(row => row === `┃ ${replacementCount}`).length, expanded ? 2 : 1);
    assert.equal(rows.filter(row => row.includes('Error [4]: saved diagnostic')).length, 1);
    assert.doesNotMatch(rows.join('\n'), /1 - one|1 - red|1 \+ X/u);
    assert.equal(rows.includes(hint), !expanded);
  });
  test(`D03 HF2 keeps the stop after a rejected diff at ${width}, expanded=${expanded}`, async () => {
    const rows = await damagedGroup('HF2', [0], expanded, width);
    assert.deepEqual(rows, ['┃', '┃ ← Edited HF2/a.txt', '┃', `┃ ${replacementCount}`, '┃', unsupportedNotice, '┃',
      '┃ ← Failed to write HF2/ro/a.txt', '┃', '┃ Execution stopped. The file may have been modified.', '┃']);
  });
  test(`D03 unsupported ninth edit stays in its slot at ${width}, expanded=${expanded}`, async () => {
    const rows = await damagedGroup('SET-EEEEEEEEEEEE', [8], expanded, width);
    assert.equal(rows.filter(row => row.startsWith('┃ ← Edited ')).length, expanded ? 12 : 8);
    assert.equal(rows.includes(unsupportedNotice), expanded);
    assert.equal(rows.includes('┃ … 4 more operations (Click to expand)'), !expanded);
    if (expanded) {
      const index = rows.indexOf('┃ ← Edited SET-EEEEEEEEEEEE/in8.txt');
      assert.ok(index > 0);
      assert.deepEqual(rows.slice(index + 1, index + 5), ['┃', `┃ ${replacementCount}`, '┃', unsupportedNotice]);
    }
  });
  for (const id of ['HG2', 'HG5']) test(`D03 ${id} suppressed diff adds no explanation at ${width}, expanded=${expanded}`, async () => {
    const rows = await damagedGroup(id, [1], expanded, width);
    const { args, details, content } = contract(id);
    assert.ok(details);
    const original = await renderResult(id, args, details, width, expanded, content);
    assert.deepEqual(rows, original.map(row => row.trim()));
    assert.ok(rows.some(row => row.startsWith(id === 'HG2' ? '┃ ← Deleted ' : '┃ ← Moved ')));
    assert.ok(!rows.includes(unsupportedNotice));
  });
}

const unknownOutcomes = '┃ Some file outcomes are unknown.';

// Synthetic damage to a completed response. Keep all file rows, aggregate data and original prose.
function incompleteEvidence(id: string, missing: number[]) {
  const { args, details, content } = contract(id);
  assert.ok(details && details.complete === true && details.partial === false && Array.isArray(details.classifications));
  details.classifications = details.classifications.filter((_, index) => !missing.includes(index));
  return { args, details, content };
}

for (const expanded of [false, true, 'live'] as const) {
  for (const width of [120, 121]) for (const [id, missing, path, diff] of [
    ['HG2', 1, 'HG2/a.txt', change],
    ['HG1', 0, 'HG1/b.txt', red],
  ] as const) test(`A25 ${id} retain the known edit at ${width}, expanded=${expanded}`, async () => {
    const { args, details, content } = incompleteEvidence(id, [missing]);
    const saved = structuredClone(details);
    const raw = await rawResult(id, args, details, width, expanded, 1, content);
    const rows = raw.map(row => plain(row).trim());
    frame(rows);
    await checkFramePaint(raw, 'borderMuted');
    const reference = (await renderResult('ordinary', { path }, { diff }, width, expanded)).map(row => row.trim());
    frame(reference);
    assert.ok(reference.some(row => row.includes(missing ? '1 - one' : '1 - red')));
    assert.deepEqual(rows, [...reference, unknownOutcomes, '┃']);
    assert.deepEqual(details, saved);
  });

  for (const [id, missing, title] of [
    ['HG3', [1], 'Deleted HG3/a.txt'],
    ['PAIR-MM', [2, 3], 'Moved PAIR-MM/in0.txt → PAIR-MM/new0.txt'],
    ['SET-NNN', [0, 2], 'Unchanged SET-NNN/in1.txt'],
  ] as const) test(`A25 ${id} no whole-call suffix for a known subset, expanded=${expanded}`, async () => {
    const { args, details, content } = incompleteEvidence(id, [...missing]);
    const rows = (await renderResult(id, args, details, 120, expanded, content)).map(row => row.trim());
    frame(rows);
    assert.deepEqual(rows, ['┃', `┃ ← ${title}`, '┃', unknownOutcomes, '┃']);
  });

  test(`A25 preview counts only confirmed operations, expanded=${expanded}`, async () => {
    const id = 'SET-EEEEEEEEEEEE';
    const { args, details, content } = incompleteEvidence(id, [0, 4, 11]);
    const rows = (await renderResult(id, args, details, 120, expanded, content)).map(row => row.trim());
    frame(rows);
    const shown = [1, 2, 3, 5, 6, 7, 8, 9, 10].slice(0, expanded ? 9 : 8);
    assert.deepEqual(rows.filter(row => row.includes('← ')), shown.map((i, j) =>
      `┃ ← Edited ${id}/in${i}.txt${!expanded && j ? ' (…)': ''}`));
    assert.equal(rows.filter(row => row.includes('1 + X')).length, expanded ? 9 : 1);
    assert.equal(rows.filter(row => row === unknownOutcomes).length, 1);
    assert.deepEqual(rows.slice(rows.indexOf(unknownOutcomes)), expanded ? [unknownOutcomes, '┃'] :
      [unknownOutcomes, '┃', '┃ … 1 more operation (Click to expand)', '┃']);
  });
}

for (const id of ['HG3', 'SET-EEEEEEEEEEEE']) test(`A25 ${id} notice follows whole-card click rules`, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const { args, details, content } = incompleteEvidence(id, [1]);
    const tool = attachEdit(h, id, args);
    tool.updateResult({ details, content: content!, isError: false }, false);
    const compact = await readyRows(tool);
    const notice = compact.indexOf(unknownOutcomes);
    assert.ok(notice > 0);
    const distinct = id !== 'HG3';
    assert.equal(clickFile(tool, notice, 120)?.handled, distinct ? true : undefined);
    const after = await readyRows(tool);
    if (!distinct) assert.deepEqual(after, compact);
    else {
      assert.equal(after.filter(row => row.includes('1 + X')).length, 11);
      assert.equal(after.filter(row => row === unknownOutcomes).length, 1);
      assert.equal(clickFile(tool, 1, 120)?.handled, true);
      assert.deepEqual(await readyRows(tool), compact);
    }
  } finally { await h.stop(); }
});

// Synthetic variants isolate path identity from identical minus rows, array order and requested actions.
for (const expanded of [false, true] as const) {
  for (const reverse of [false, true]) test(`A29 nested names, reversed=${reverse}, expanded=${expanded}`, async () => {
    const paths = ['a.txt', 'src/a.txt'];
    const files = paths.map(path => ({ path, diff: removed, additions: 0, deletions: 3 }));
    const details = groupDetails(files, path => path === 'src/a.txt');
    details.classifications[0]!.requested_path = '/project/./a.txt';
    details.classifications[1]!.requested_path = './src/a.txt';
    if (reverse) details.files.reverse();
    const patch = '[/project/a.txt#2543]\nCUT 1..3\n[/project/src/a.txt#2543]\nREM';
    const rows = (await renderResult('nested', { patch }, details, 120, expanded)).map(row => row.trim());
    frame(rows);
    const edit = `┃ ← Edited a.txt${reverse && !expanded ? ' (…)' : ''}`;
    const deletion = '┃ ← Deleted src/a.txt';
    assert.deepEqual(rows.filter(row => row.includes('←')), reverse ? [deletion, edit] : [edit, deletion]);
    assert.equal(rows.filter(row => row.includes('1 - one')).length, reverse && !expanded ? 0 : 1);
  });

  test(`A29 shared cleanup participates in matching, expanded=${expanded}`, async () => {
    const details = groupDetails([{ path: 'a  b.txt', diff: removed, additions: 0, deletions: 3 }], () => true);
    details.classifications[0]!.requested_path = '/project/a b.txt';
    const rows = await renderResult('spacing', { patch: '[/project/a b.txt#2543]\nREM' }, details, 120, expanded);
    assert.deepEqual(rows.map(row => row.trim()), ['← edit "a b.txt" [file deleted]']);
  });

  for (const sameEffect of [true, false]) test(`A29 equal normalized keys, same effect=${sameEffect}, expanded=${expanded}`, async () => {
    const files = ['a.txt', './a.txt'].map(path => ({ path, diff: removed, additions: 0, deletions: 3 }));
    const details = groupDetails(files, path => sameEffect || path === 'a.txt');
    const patch = '[/project/a.txt#2543]\nREM\n[./a.txt#2543]\nCUT 1..3';
    const rows = await renderResult('collision', { patch }, details, 120, expanded);
    assert.deepEqual(rows.map(row => row.trim()), [sameEffect ? '← edit a.txt, a.txt [files deleted]' : '← edit a.txt [outcome unknown]']);
  });

  test(`A29 changed cwd keeps only independently matched effects, expanded=${expanded}`, async () => {
    const { args, content } = contract('HG2');
    const details = detailsFor('HG2');
    const roles = details.classifications as { requested_path: string }[];
    roles[1]!.requested_path = './HG2/b.txt';
    const [rows] = await resultFrames('HG2', args, details, [120], expanded, 1, '/different', content);
    assert.deepEqual(rows!.map(row => plain(row).trim()), ['┃', '┃ ← Deleted HG2/b.txt', '┃', unknownOutcomes, '┃']);
  });

  for (const match of [false, true]) test(`A29 move checks both names, source match=${match}, expanded=${expanded}`, async () => {
    const { args, content } = contract('HM1');
    const details = detailsFor('HM1');
    const roles = details.classifications as { requested_path: string }[];
    roles[0]!.requested_path = '/project/HM1/./b.txt';
    roles[1]!.requested_path = match ? './HM1/a.txt' : './other/HM1/a.txt';
    const rows = await renderResult('HM1', args, details, 120, expanded, content);
    assert.deepEqual(rows.map(row => row.trim()), [match ? '← edit HM1/a.txt → HM1/b.txt [file moved]' : '← edit HM1/a.txt → HM1/b.txt [outcome unknown]']);
  });
}

for (const expanded of [false, true]) {
  for (const damage of ['destination', 'nonadjacent', 'missing', 'not removed', 'not applied']) {
    test(`A29 HM1 rejects incomplete move evidence: ${damage}, expanded=${expanded}`, async () => {
      const { args, content } = contract('HM1');
      const details = detailsFor('HM1');
      const roles = details.classifications;
      assert.ok(Array.isArray(roles));
      if (damage === 'destination') roles[0].requested_path = '/project/elsewhere.txt';
      if (damage === 'nonadjacent') roles.splice(1, 0, { ...roles[0], role: 'primary', requested_path: 'other.txt',
        classification: 'not_attempted', mutation_state: 'unmutated' });
      if (damage === 'missing') roles.pop();
      if (damage === 'not removed') roles[1].remove_file = false;
      if (damage === 'not applied') roles[1].mutation_state = 'unmutated';
      const rows = await renderResult('HM1', args, details, 120, expanded, content);
      assert.deepEqual(rows.map(row => row.trim()), ['← edit HM1/a.txt → HM1/b.txt [outcome unknown]']);
    });
  }

  for (const appliedState of [true, false]) test(`F01 injected validation failure, applied=${appliedState}, expanded=${expanded}`, async () => {
    const { args, content } = contract('HR1');
    const details = detailsFor('HR1');
    assert.ok(Array.isArray(details.classifications));
    Object.assign(details.classifications[0], { classification: 'applied_with_validation_failure', mutation_state: appliedState ? 'applied' : 'unmutated' });
    const rows = await renderResult('HR1', args, details, 120, expanded, content);
    assert.deepEqual(rows.map(row => row.trim()), [`← edit HR1/a.txt [${appliedState ? 'file deleted' : 'outcome unknown'}]`]);
  });

  test(`A28 ambiguous pair does not erase an independent edit, expanded=${expanded}`, async () => {
    const details = groupDetails([
      { path: 'a.txt', diff: removed, additions: 0, deletions: 3 },
      { path: './a.txt', diff: removed, additions: 0, deletions: 3 },
      { path: 'b.txt', diff: change, additions: 1, deletions: 1 },
    ], path => path === 'a.txt');
    const patch = '[a.txt#2543]\nREM\n[./a.txt#2543]\nCUT 1..3\n[b.txt#2543]\nPUT 1:\n+X';
    const rows = await renderResult('collision', { patch }, details, 120, expanded);
    const ordinary = await renderResult('ordinary', { path: 'b.txt' }, { diff: change }, 120, expanded);
    frame(ordinary);
    assert.deepEqual(rows.map(row => row.trim()), [...ordinary.map(row => row.trim()), unknownOutcomes, '┃']);
  });
}

test('A29 same saved HG2 result loses and regains a match on cwd change', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const { patch } = captures.cases.find(row => row.id === 'HG2')!;
    const details = detailsFor('HG2');
    assert.ok(Array.isArray(details.classifications));
    details.classifications[1].requested_path = './HG2/b.txt';
    const tool = restoredEdit(h, 'HG2', { patch }, details, contract('HG2').content);
    const original = await readyRows(tool);
    assert.ok(original.includes('┃ ← Edited HG2/a.txt') && original.includes('┃ ← Deleted HG2/b.txt'));
    for (const cwd of ['/different', '/project']) {
      Object.assign(tool, { getRenderContext: () => ({ cwd }) });
      tool.invalidate();
      assert.deepEqual(await readyRows(tool), cwd === '/project' ? original : ['┃', '┃ ← Deleted HG2/b.txt', '┃', unknownOutcomes, '┃']);
    }
  } finally { await h.stop(); }
});
