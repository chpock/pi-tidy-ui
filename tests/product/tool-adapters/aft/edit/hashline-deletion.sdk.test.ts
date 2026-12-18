import '../../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { captures, contract, detailsFor, group, historicalResponse, omitted } from '../../../../fixtures/tool-adapters/aft/edit/inputs.ts';
import { applied, literalPaths, foldedUnixPathDetails } from '../../../../fixtures/tool-adapters/aft/edit/group.ts';
import test from 'node:test';
import { ToolExecutionComponent, type ToolRenderers } from '@earendil-works/pi-coding-agent';
import { Text, visibleWidth } from '@earendil-works/pi-tui';
import { initTheme } from '../../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
import { installTidyUi, plain, Root } from '../../../../fixtures/contracts/sdk-contract-support.ts';
import { clickFile, completeLiveFile, completeLiveWrite, fixture, writeOwner, writeSource } from '../../../syntax/entry/support/entry-fixture.ts';

initTheme('dark', false);
const renderers: ToolRenderers = {
  renderCall: () => new Text('NATIVE_CALL', 0, 0),
  renderResult: () => new Text('NATIVE_RESULT', 0, 0),
};
const unchangedIds = ['HT1', 'HC5', 'HW29', 'SAME-EN', 'SAME-NN', 'HTX8'] as const;
const removed = '-1 one\n-2 two\n-3 three';
const added = '+1 one\n+2 two\n+3 three';
const muted = '\x1b[36m';
const theme = { fg: (role: string, text: string) => (role === 'muted' ? muted : '\x1b[37m') + text + '\x1b[0m' };

// Synthetic size and incomplete-data controls only. Real operations use the shared catalogue.
function deletion(path: string, diff: string | undefined) {
  const counts = { additions: 0, deletions: diff?.split('\n').length ?? 0 };
  return { complete: true, partial: false, classifications: [applied(`${captures.cwd}/${path}`, 'primary', true)],
    files: [{ path, diff, ...counts }], diff, ...counts };
}
function inspect(id: string, details: Record<string, unknown>, check: (tool: ToolExecutionComponent) => void,
  state: 'success' | 'error' | 'interim' = 'success', cwd = captures.cwd, saved = contract(id)) {
  const root = new Root();
  assert.ok(typeof saved.args.patch === 'string');
  const patch = saved.args.patch.replaceAll(`${captures.cwd}/`, `${cwd}/`);
  const tool = new ToolExecutionComponent('edit', id, { patch }, undefined, renderers, root as never, cwd);
  root.addChild(tool);
  const controller = installTidyUi(root, () => theme);
  try {
    tool.setArgsComplete();
    tool.markExecutionStarted();
    const content = saved.content ?? [{ type: 'text', text: saved.error! }];
    const result = { content, isError: state === 'error', details };
    const original = structuredClone(result);
    tool.updateResult(result, state === 'interim');
    check(tool);
    assert.deepEqual(result, original);
  } finally { controller.restore(); }
}

type SummaryRule = 'X01' | 'M01' | 'G05' | 'G06' | 'G08' | 'B02' | 'B05' | 'B07' | 'A21' | 'A22' | 'A24' | 'A26' | 'A27' | 'A28';
function oneLine(rule: SummaryRule, id: string, label: string | string[], suffix: string, details: Record<string, unknown>, scenario = id,
  saved?: ReturnType<typeof contract>) {
  for (const expanded of [false, true]) test(`${rule} ${scenario} ${expanded ? 'expanded' : 'compact'} one-line ${suffix}`, () => {
    inspect(id, details, tool => {
      tool.setExpanded(expanded);
      const rows = tool.render(140);
      const lines = rows.map(line => plain(line).trim());
      const expected = Array.isArray(label) ? label.join(', ') : label;
      assert.deepEqual(lines, [`← edit ${expected} ${suffix}`]);
      assert.equal(rows.some(line => line.split(muted).slice(1).some(part => part.split('\x1b')[0]!.includes(suffix))), true,
        'the informational suffix has the muted foreground');
      const click = clickFile(tool, 0, 140);
      if (suffix === '[outcome unknown]' || suffix === '[file details unavailable]') assert.notEqual(click?.handled, true);
      assert.deepEqual(tool.render(140), rows);
      if (Array.isArray(label)) {
        const width = 24, wrapped = tool.render(width), text = wrapped.map(plain);
        const y = text.findIndex((row, i) => i > 0 && /\S/u.test(row));
        if (rule === 'G06' && id === 'PAIR-MM') assert.ok(y > 0, 'PAIR-MM has a visible continuation at width 24');
        assert.ok(wrapped.every(row => visibleWidth(row) <= width));
        assert.equal(text.join('').replace(/\s/g, ''), lines[0]!.replace(/\s/g, ''));
        if (wrapped.length > 1) {
          assert.ok(y > 0, 'wrapped summary has a visible continuation');
          const row = text[y]!, x = visibleWidth(row.slice(0, row.search(/\S/u)));
          tool.handleMouse({ type: 'click', button: 'left', x, y, screenX: x, screenY: y, width, height: 40,
            shift: false, alt: false, ctrl: false });
          assert.deepEqual(tool.render(width), wrapped, 'clicking visible continuation text does not expand the summary');
        }
      }
    }, 'success', captures.cwd, saved);
  });
}

for (const id of ['HR1', 'HR2', 'HI22', 'HS5', 'SAME-ER', 'SAME-CR', 'SAME-NR', 'HTX12']) {
  const path = `${id}/a.txt`;
  oneLine('X01', id, path, '[file deleted]', detailsFor(id));
}

for (const id of ['a22:single', 'a22:pair', 'a22:reverse', 'a22:delete', 'a22:mixed'] as const) {
  const names = literalPaths[id].map(path => path.includes('\\') ? JSON.stringify(path) : path);
  oneLine('A22', id, names, '[outcome unknown]', foldedUnixPathDetails(id), `${id} mismatched names`);
}
oneLine('A22', 'a22:delete', [JSON.stringify('delete/y\\d.txt'), 'delete/y/d.txt'], '[files deleted]',
  detailsFor('a22:delete'), 'a22:delete matching names');

function moved(source: string, path: string, diff: string | undefined, tag: string, cwd = captures.cwd) {
  const sourcePath = `${cwd}/${source}`;
  const counts = { additions: diff?.match(/^\+/gm)?.length ?? 0, deletions: diff?.match(/^-/gm)?.length ?? 0 };
  const classifications = [
    { ...applied(path, 'mv_destination', false), final_tag: tag },
    { ...applied(sourcePath, 'mv_source', true), final_tag: null },
  ];
  return { complete: true, partial: false, files: [{ path, sourcePath, diff, ...counts }], classifications, diff, ...counts };
}
for (const [id, name] of [
  ['HM1', 'b.txt'], ['HM2', 'b.txt'], ['HM4', 'new/b.txt'], ['HM6', 'b.txt'],
  ['HM8', 'b.txt'], ['HS4', 'out.txt'], ['HC12', 'newname.txt'], ['HI29', 'b.txt'],
  ['HW26', 'ro/new.txt'], ['HW27', 'new.ts'], ['SAME-EM', 'out.txt'], ['SAME-EV', 'out.txt'],
  ['SAME-CM', 'out.txt'], ['SAME-NM', 'out.txt'], ['SAME-NV', 'out.txt'], ['HTX13', 'out.txt'], ['HTX17', 'out.txt'],
] as const) {
  oneLine('M01', id, `${id}/a.txt → ${id}/${name}`, '[file moved]', detailsFor(id));
}
oneLine('M01', 'HI10', 'HI10/a.txt → "HI10/x y"', '[file moved]', detailsFor('HI10'));
for (const [id, folder] of [['HM3', 'HM3'], ['HM7', 'HM7'], ['b05:HM2', 'HM2']] as const) {
  const saved = historicalResponse(id);
  oneLine('M01', id, `${folder}/a.txt → ${folder}/b.txt`, '[file moved]', saved.details, `${id} saved overwrite`, saved);
}

function combine(results: Array<ReturnType<typeof deletion> | ReturnType<typeof moved>>) {
  const files = results.flatMap(result => result.files);
  return {
    complete: true, partial: false, files,
    classifications: results.flatMap(result => result.classifications),
    additions: results.reduce((sum, result) => sum + result.additions, 0),
    deletions: results.reduce((sum, result) => sum + result.deletions, 0),
    diff: files.map(file => {
      const from = 'sourcePath' in file ? `${file.sourcePath} → ` : '';
      return `${from}${file.path} (+${file.additions}/-${file.deletions})\n${file.diff}`;
    }).join('\n'),
  };
}

// Vary the saved result independently of the request. These are presentation limits, not filesystem limits.
const incomplete = '… [list incomplete]';
function resultLimit(id: string, name: string, details: Record<string, unknown>, list: string, suffix: string, cwd = captures.cwd) {
  for (const expanded of [false, true]) test(`G09 ${name} ${expanded ? 'expanded' : 'compact'}`, () => {
    assert.ok(list.length <= 8192);
    inspect(id, details, tool => {
      tool.setExpanded(expanded);
      const expected = `← edit ${list} ${suffix}`;
      const rows = tool.render(8300);
      const actual = rows.map(plain).join('\n').trim();
      assert.ok(actual === expected,
        `expected ${expected.length} units ending ${expected.slice(-42)}; got ${actual.length}: ${actual.slice(0, 60)}`);
      assert.ok(rows.some(line => line.split(muted).slice(1).some(part => part.split('\x1b')[0]!.includes(suffix))));
      const wrapped = tool.render(73);
      assert.ok(wrapped.every(row => visibleWidth(row) <= 73));
      assert.ok(wrapped.map(plain).join('').replace(/\s/g, '') === expected.replace(/\s/g, ''));
      clickFile(tool, 0, 73);
      assert.ok(tool.render(73).join('\n') === wrapped.join('\n'));
    }, 'success', cwd);
  });
}

function deletedList(paths: string[]) {
  return combine(paths.map(path => deletion(path, removed)));
}
function sameText(paths: string[]) {
  return {
    complete: true, partial: false, additions: 0, deletions: 0,
    files: paths.map(path => ({ path, additions: 0, deletions: 0 })),
    classifications: paths.map(path => applied(path, 'primary', false)),
  };
}

const edge = 'a'.repeat(4096);
// Give the 8192-unit raw paths enough removable prefix for the arrow and overflow marker.
// Otherwise the formatted-list limit fires first and masks the raw-path limit.
const limitCwd = `${captures.cwd}/`.padEnd(127, 'd');
const directory = `${limitCwd}/`;
for (const delta of [-1, 0, 1]) {
  const size = 4096 + delta;
  const path = '😀'.repeat(2047) + 'x'.repeat(2 + delta);
  const shown = delta > 0 ? incomplete : path;
  resultLimit('HR1', `source ${size}`, deletion(path, removed), shown, '[file deleted]');
  resultLimit('HT1', `unchanged ${size}`, sameText([path]), shown, '[no changes]');
  resultLimit('HM1', `destination ${size}`, moved('s', path, added, '2543'),
    delta > 0 ? incomplete : `s → ${path}`, '[file moved]');

  const names = Array.from({ length: 64 + delta }, (_, i) => `f${99 - i}`);
  const end = delta > 0 ? ` ${incomplete}` : '';
  const visible = names.slice(0, 64);
  resultLimit('HG3', `deletions ${names.length}`, deletedList(names), visible.join(', ') + end, '[files deleted]');
  resultLimit('HG10', `unchanged group ${names.length}`, sameText(names), visible.join(', ') + end, '[no changes]');
  resultLimit('PAIR-MM', `moves ${names.length}`, combine(names.map(s => moved(s, `new${s}`, added, '2543'))),
    visible.map(s => `${s} → new${s}`).join(', ') + end, '[files moved]');

  const tail = 'b'.repeat(4094 + delta);
  resultLimit('HG3', `formatted ${8192 + delta}`, deletedList([edge, tail]),
    delta > 0 ? `${edge} ${incomplete}` : `${edge}, ${tail}`, '[files deleted]');

  const raw = [directory.padEnd(3000, 'a'), directory.padEnd(3000, 'b'), directory.padEnd(2192 + delta, 'c')];
  const labels = raw.map(s => s.slice(directory.length));
  resultLimit('HG10', `before shortening ${8192 + delta}`, sameText(raw),
    labels.slice(0, delta > 0 ? 2 : 3).join(', ') + end, '[no changes]', limitCwd);
}
resultLimit('HG3', 'make room for marker only after overflow', deletedList([edge, 'b'.repeat(4094), 'c']),
  `${edge} ${incomplete}`, '[files deleted]');
resultLimit('HG3', 'include quotes and do not skip ahead', deletedList([edge, ',' + 'b'.repeat(4092), 'c']),
  `${edge} ${incomplete}`, '[files deleted]');
resultLimit('HG3', 'distinct results with the same cleaned label', deletedList(['z  z', 'z z', 'a']),
  '"z z", "z z", a', '[files deleted]');
resultLimit('PAIR-MM', 'a later oversized destination drops the whole pair', combine([
  moved('z', 'q', added, '2543'), moved('a', 'x'.repeat(4097), added, '2543'), moved('b', 'c', added, '2543'),
]), `z → q ${incomplete}`, '[files moved]');
resultLimit('HM1', 'raw source too long despite shortening', moved('x'.repeat(4097 - directory.length), 'y', added, '2543', limitCwd),
  incomplete, '[file moved]', limitCwd);
resultLimit('PAIR-MM', 'both ends of a move count before shortening', combine([
  moved('x'.repeat(4096 - directory.length), directory.padEnd(4096, 'y'), added, '2543', limitCwd),
  moved('a', 'b', added, '2543', limitCwd),
]), `${'x'.repeat(4096 - directory.length)} → ${'y'.repeat(4096 - directory.length)} ${incomplete}`, '[files moved]', limitCwd);
const twoDeleted = detailsFor('HG3');
assert.ok(Array.isArray(twoDeleted.files));
oneLine('G05', 'HG3', ['HG3/a.txt', 'HG3/b.txt'], '[files deleted]', twoDeleted);
const rr = ['PAIR-RR/in0.txt', 'PAIR-RR/in1.txt'];
oneLine('G05', 'PAIR-RR', rr, '[files deleted]', detailsFor('PAIR-RR'));

for (const id of ['PAIR-MM', 'PAIR-MV', 'PAIR-VM', 'PAIR-VV']) {
  const labels = [0, 1].map(i => `${id}/in${i}.txt → ${id}/new${i}.txt`);
  oneLine('G06', id, labels, '[files moved]', detailsFor(id));
}

// Synthetic G08 controls: change only details.files, not the patch, classifications or aggregate diff.
oneLine('G08', 'HG3', ['HG3/b.txt', 'HG3/a.txt'], '[files deleted]',
  { ...twoDeleted, files: twoDeleted.files.toReversed() });
const movePair = detailsFor('PAIR-MM');
assert.ok(Array.isArray(movePair.files));
oneLine('G08', 'PAIR-MM', ['PAIR-MM/in1.txt → PAIR-MM/new1.txt', 'PAIR-MM/in0.txt → PAIR-MM/new0.txt'],
  '[files moved]', { ...movePair, files: movePair.files.toReversed() });

oneLine('B05', 'HR1', 'HR1/a.txt', '[file deleted]', omitted('HR1').details);
for (const id of ['HM1', 'HM2']) {
  oneLine('B05', id, `${id}/a.txt → ${id}/b.txt`, '[file moved]', omitted(id).details);
}
oneLine('B05', 'PAIR-RR', rr, '[files deleted]', omitted('PAIR-RR').details);
for (const id of ['PAIR-MM', 'PAIR-VV']) {
  const labels = [0, 1].map(i => `${id}/in${i}.txt → ${id}/new${i}.txt`);
  oneLine('B05', id, labels, '[files moved]', omitted(id).details);
}

// All seven updates were checked against captured before/after text, independently of the adapter.
type UnchangedGroup = { files: { path: string; additions: number; deletions: number }[]; classifications: unknown[] };
const unchanged: Record<'HG10' | 'PAIR-NN' | 'SET-NNN', UnchangedGroup> =
  group('B02', 'details');
oneLine('B02', 'HG10', ['HG10/a.txt', 'HG10/b.txt'], '[no changes]', unchanged.HG10);
oneLine('B02', 'PAIR-NN', ['PAIR-NN/in0.txt', 'PAIR-NN/in1.txt'], '[no changes]', unchanged['PAIR-NN']);
oneLine('B02', 'SET-NNN', ['SET-NNN/in0.txt', 'SET-NNN/in1.txt', 'SET-NNN/in2.txt'], '[no changes]', unchanged['SET-NNN']);
oneLine('B02', 'HG10', ['HG10/b.txt', 'HG10/a.txt'], '[no changes]',
  { ...unchanged.HG10, files: unchanged.HG10.files.toReversed() }, 'HG10 reversed result order');

for (const id of unchangedIds) {
  oneLine('B07', id, [`${id}/a.txt`], '[no changes]', detailsFor(id));
}

const single = detailsFor('HT1');
for (const [label, details, state] of [
  ['zero counts alone', { files: single.files, additions: 0, deletions: 0 }, 'success'],
  ['missing counts', { ...single, files: [{ path: 'HT1/a.txt' }] }, 'success'],
  ['partial execution', { ...single, partial: true, complete: false }, 'success'],
  ['failed call', single, 'error'],
  ['interim result', single, 'interim'],
] as const) test(`B07 HT1 ${label} cannot establish no changes`, () => {
  inspect('HT1', details, tool => {
    for (const expanded of [false, true]) {
      tool.setExpanded(expanded);
      assert.doesNotMatch(tool.render(140).map(plain).join(''), /\[no changes\]/u);
    }
  }, state);
});

const missing = structuredClone(unchanged.HG10);
missing.files[1]!.additions = 1;
for (const [label, details, state] of [
  ['positive line count without a diff', { ...missing, additions: 1, diffPreviewOmitted: true }, 'success'],
  ['zero counts alone', { files: unchanged.HG10.files, additions: 0, deletions: 0 }, 'success'],
  ['partial execution', { ...unchanged.HG10, partial: true, complete: false }, 'success'],
  ['failed call', unchanged.HG10, 'error'],
  ['interim result', unchanged.HG10, 'interim'],
] as const) test(`B02 HG10 ${label} cannot confirm the entire group`, () => {
  inspect('HG10', details, tool => {
    for (const expanded of [false, true]) {
      tool.setExpanded(expanded);
      assert.doesNotMatch(tool.render(140).map(plain).join(''), /\[no changes\]/u);
    }
  }, state);
});

const { classifications, complete: _complete, partial: _partial, ...legacy } = detailsFor('HR1');
const cut = detailsFor('HC2');
const move = detailsFor('HM1');
for (const [id, label, details, state] of [
  ['HC2', 'same diff but file retained', cut, 'success'],
  ['HM1', 'move source is not a standalone deletion', move, 'success'],
  ['HR1', 'legacy REM without confirmation', legacy, 'success'],
  ['HR1', 'failed call', { classifications }, 'error'],
  ['HR1', 'interim result', detailsFor('HR1'), 'interim'],
] as const) test(`X01 ${id} ${label}`, () => {
  inspect(id, details, tool => {
    for (const expanded of [false, true]) {
      tool.setExpanded(expanded);
      for (const width of [140, 24]) {
        const rows = tool.render(width);
        assert.ok(rows.every(line => visibleWidth(line) <= width));
        assert.doesNotMatch(rows.map(plain).join(''), /\[file deleted\]|undefined|NaN|\[object Object\]|\x1b/u);
      }
    }
  }, state);
});

const partialMove = moved('HF3/ro/a.txt', 'HF3/b.txt', added, '2543');
const failedUnlink = { ...partialMove, complete: false, partial: true, stop_reason: 'failed_source_unlink',
  classifications: [partialMove.classifications[0], { ...partialMove.classifications[1],
    classification: 'failed_source_unlink', mutation_state: 'partial_mv', remove_file: false }] };
for (const [id, label, details, state] of [
  ['HF3', 'destination written but source unlink failed', failedUnlink, 'success'],
  ['HF3', 'released partial destination without sourcePath', detailsFor('HF3'), 'success'],
  ['HM5', 'same-path error', {}, 'error'],
  ['HM1', 'interim move', move, 'interim'],
] as const) test(`M01 ${id} ${label} cannot report a completed move`, () => {
  inspect(id, details, tool => {
    for (const expanded of [false, true]) {
      tool.setExpanded(expanded);
      assert.doesNotMatch(tool.render(140).map(plain).join(''), /\[file (moved|deleted)\]/u);
    }
  }, state);
});

// The baseline producer cannot emit these contradictory claims. Keep the original request and saved prose.
const conflictingFlags = { complete: true, partial: true };
for (const id of ['HP2', 'HR1', 'HM1', 'HT1', 'HG1', 'HF2', 'HF3']) {
  const request = captures.cases.find(row => row.id === id)!.label;
  const saved = detailsFor(id);
  oneLine('A21', id, [request], '[outcome unknown]', { ...saved, ...conflictingFlags });
  if (id !== 'HT1') oneLine('A21', id, [request], '[outcome unknown]', { ...saved, rolledBack: true }, `${id} rollback conflict`);
}

oneLine('A21', 'HG1', ['HG1/a.txt', 'HG1/b.txt'], '[outcome unknown]', {
  ...detailsFor('HG1'), ...conflictingFlags, files: detailsFor('HG1').files.toReversed(),
  diagnostics: [{ severity: 'error', message: 'not shown in an outcome summary' }],
}, 'request order, not returned paths or diagnostics');

for (const [id, label, details, state] of [
  ['HF2', 'Pi failure first', { ...detailsFor('HF2'), ...conflictingFlags }, 'error'],
  ['HF2', 'not final', { ...detailsFor('HF2'), ...conflictingFlags }, 'interim'],
  ['HF2', 'consistent unknown stop', { ...detailsFor('HF2'), stop_reason: 'future_stop' }, 'success'],
  ['HF3', 'consistent incomplete move', detailsFor('HF3'), 'success'],
] as const) test(`A21 ${label} does not select the unknown outcome summary`, () => {
  inspect(id, details, tool => {
    for (const expanded of [false, true]) {
      tool.setExpanded(expanded);
      assert.doesNotMatch(tool.render(140).map(plain).join(''), /\[outcome unknown\]/u);
    }
  }, state);
});

// Keep the original prose, paths, counts and diff. None can substitute for operation evidence.
for (const id of ['HC2', 'HR1', 'HP2', 'HT1', 'HM1', 'HG2', 'HF2', 'HF3']) {
  const request = captures.cases.find(row => row.id === id)!.label;
  const saved = detailsFor(id);
  delete saved.classifications;
  oneLine('A24', id, [request], '[outcome unknown]', saved, `${id} no classifications`);
}
oneLine('A24', 'HR1', ['HR1/a.txt'], '[outcome unknown]', legacy, 'no classifications or completion flags');
const unknownGroup = {
  ...detailsFor('HG1'), files: detailsFor('HG1').files.toReversed(), classifications: [],
  diagnostics: [{ severity: 'error', message: 'not shown in an outcome summary' }],
};
oneLine('A24', 'HG1', ['HG1/a.txt', 'HG1/b.txt'], '[outcome unknown]', unknownGroup, 'empty evidence, request order');
for (const [scenario, evidence] of [
  ['invalid rows', [null, 'applied']],
  ['unknown classification', [{ ...applied('/project/HR1/a.txt', 'primary', true), classification: 'future_status' }]],
  ['missing removal flag', [{ ...applied('/project/HR1/a.txt', 'primary', true), remove_file: undefined }]],
] as const) {
  oneLine('A24', 'HR1', ['HR1/a.txt'], '[outcome unknown]', { ...detailsFor('HR1'), classifications: evidence }, scenario);
}

for (const state of ['error', 'interim'] as const) test(`A24 missing classifications during ${state}`, () => {
  inspect('HG1', unknownGroup, tool => {
    for (const expanded of [false, true]) {
      tool.setExpanded(expanded);
      assert.doesNotMatch(tool.render(140).map(plain).join(''), /\[outcome unknown\]/u);
    }
  }, state);
});

// Damage only the file list. Even an intact aggregate diff is not a replacement for it.
const unavailable = '[file details unavailable]';
for (const id of ['HP2', 'HR1', 'HT1', 'HM1', 'HG2']) {
  const request = captures.cases.find(row => row.id === id)!.label;
  const saved: Record<string, unknown> = detailsFor(id);
  delete saved.files;
  oneLine('A26', id, [request], unavailable, saved, `${id} absent list`);
  oneLine('A26', id, [request], unavailable, { ...saved, files: [] }, `${id} empty list`);
  const neither = { ...saved };
  delete neither.classifications;
  oneLine('A26', id, [request], '[outcome unknown]', neither, `${id} neither list`);
}

const emptyList = { ...detailsFor('HG2'), files: [] };
oneLine('A26', 'HG2', ['HG2/a.txt', 'HG2/b.txt'], '[outcome unknown]', { ...emptyList, ...conflictingFlags }, 'conflict first');
oneLine('A26', 'HG2', ['HG2/a.txt', 'HG2/b.txt'], '[outcome unknown]', { ...emptyList, classifications: [] }, 'both lists empty');
for (const state of ['error', 'interim'] as const) test(`A26 empty list during ${state}`, () => {
  inspect('HG2', emptyList, tool => {
    for (const expanded of [false, true]) {
      tool.setExpanded(expanded);
      assert.doesNotMatch(tool.render(140).map(plain).join(''), /\[(file details unavailable|outcome unknown)\]/u);
    }
  }, state);
});

for (const files of [null, 'unexpected', { path: 'a.txt' }]) {
  oneLine('A27', 'HR1', ['HR1/a.txt'], unavailable, { ...detailsFor('HR1'), files }, `non-array ${JSON.stringify(files)}`);
}
const three = 'SET-ECN';
const threePaths = captures.cases.find(row => row.id === three)!.label;
for (const index of [0, 1, 2]) {
  for (const [reason, path] of [['null row', null], ['missing path', undefined], ['empty path', ''], ['non-string path', 1]] as const) {
    const saved = detailsFor(three);
    const row = saved.files[index] as Record<string, unknown>;
    if (path === null) saved.files[index] = null;
    else if (path === undefined) delete row.path;
    else row.path = path;
    oneLine('A27', three, [threePaths], unavailable, saved, `row ${index} ${reason}`);
  }
}

for (const [reason, path] of [['missing', undefined], ['blank', '  '], ['empty', ''], ['non-string', 42]] as const) {
  const saved = detailsFor('HM1');
  const destination = saved.files[0] as Record<string, unknown>;
  if (path === undefined) delete destination.sourcePath;
  else destination.sourcePath = path;
  oneLine('A27', 'HM1', ['HM1/a.txt → HM1/b.txt'], unavailable, saved, `${reason} completed move source`);
}
oneLine('A27', 'HP2', ['HP2/a.txt'], unavailable, { ...detailsFor('HP2'), files: [{ path: '  ' }] }, 'blank path');
const hiddenName = '\u200b \u200b';
oneLine('A27', 'HR1', 'HR1/a.txt', '[outcome unknown]', deletion(hiddenName, removed), 'blank normalized file and classification');
oneLine('A27', 'HR1', '" a.txt "', '[file deleted]', deletion(' a.txt ', removed), 'visible name with significant spaces');
oneLine('A27', 'HR1', 'HR1/a.txt', '[outcome unknown]', {
  ...deletion(' a.txt ', removed), classifications: [applied('a.txt', 'primary', true)],
}, 'matching does not trim significant spaces');
for (const [id, role, label] of [
  ['HR1', 'primary', 'HR1/a.txt'],
  ['HM1', 'mv_source', 'HM1/a.txt → HM1/b.txt'],
  ['HM1', 'mv_destination', 'HM1/a.txt → HM1/b.txt'],
] as const) {
  const saved = detailsFor(id);
  const classification = (saved.classifications as Record<string, unknown>[]).find(row => row.role === role);
  assert.ok(classification);
  classification.requested_path = './ ';
  oneLine('A27', id, label, '[outcome unknown]', saved, `blank normalized ${role} classification`);
}
for (const [id, field, label] of [
  ['HG2', 'path', 'HG2/a.txt, HG2/b.txt'],
  ['HM1', 'path', 'HM1/a.txt → HM1/b.txt'],
  ['HM1', 'sourcePath', 'HM1/a.txt → HM1/b.txt'],
] as const) {
  const saved = detailsFor(id);
  (saved.files[0] as Record<string, unknown>)[field] = './ ';
  oneLine('A27', id, label, unavailable, saved, `${id} blank normalized ${field}`);
}
oneLine('A27', 'HG2', ['HG2/a.txt', 'HG2/b.txt'], '[outcome unknown]', {
  ...emptyList, files: null, classifications: [{ mutation_state: 'applied', classification: 'future_status' }],
}, 'unusable list and no recognized applied role');

// The two file entries are indistinguishable, but only one operation removed a file.
const mixed = foldedUnixPathDetails('a22:mixed');
const mixedPaths = [JSON.stringify('mixed/y\\d.txt'), 'mixed/y/d.txt'];
oneLine('A28', 'a22:mixed', mixedPaths, '[outcome unknown]', {
  ...mixed, classifications: (detailsFor('a22:mixed').classifications as unknown[]).toReversed(),
}, 'reversing role order cannot resolve the collision');

test('A21 / A26 / G08 observe the same result object on input changes, not while painting', () => {
  const root = new Root();
  const saved = contract('HG3');
  const details = detailsFor('HG3');
  const [first, second] = details.files;
  let visits = 0;
  const rows: unknown[] = details.classifications as unknown[];
  Object.defineProperty(details, 'classifications', { get: () => { visits++; return rows; } });
  const tool = new ToolExecutionComponent('edit', 'HG3', saved.args, undefined, renderers, root as never, captures.cwd);
  root.addChild(tool);
  const controller = installTidyUi(root, () => theme);
  try {
    tool.setArgsComplete();
    const result = { content: saved.content!, details, isError: false };
    tool.updateResult(result, false);
    const calls = visits;
    const line = (width = 140) => tool.render(width).map(plain).join('\n').trim();
    assert.ok(calls > 0, 'observe as soon as the result is delivered');
    assert.equal(line(), '← edit HG3/a.txt, HG3/b.txt [files deleted]');
    line(24); tool.setExpanded(true); line();
    assert.equal(visits, calls, 'paint, resize and redraw do not visit saved classifications');
    details.files = [second, first];
    tool.invalidate();
    assert.equal(line(), '← edit HG3/b.txt, HG3/a.txt [files deleted]');
    details.partial = true;
    tool.updateResult(result, false);
    assert.equal(line(), '← edit HG3/a.txt, HG3/b.txt [outcome unknown]');
    details.partial = false;
    details.files = [];
    tool.invalidate();
    assert.equal(line(), '← edit HG3/a.txt, HG3/b.txt [file details unavailable]');
  } finally { controller.restore(); }
});

for (const [rule, id, details] of [
  ['A21', 'HP2', { ...detailsFor('HP2'), ...conflictingFlags }],
  ['A21', 'HF2', { ...detailsFor('HF2'), ...conflictingFlags }],
  ['A24', 'HG1', unknownGroup],
  ['A26', 'HG2', emptyList],
  ['X01', 'HR1', detailsFor('HR1')],
  ['M01', 'HM1', move],
  ['G05', 'HG3', twoDeleted],
  ['G06', 'PAIR-MM', movePair],
  ['B02', 'SET-NNN', unchanged['SET-NNN']],
  ['B07', 'SAME-EN', detailsFor('SAME-EN')],
] as const) test(`${rule} ${id} does not evict the oldest of ten live file cards`, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const writes = Array.from({ length: 10 }, (_, i) => writeOwner(h, `live_${i}`, writeSource(`live_${i}`)));
    for (const tool of writes) completeLiveWrite(h, tool);
    const firstFull = () => writes[0]!.render(80).join('\n').includes('live_0_row_13');
    assert.ok(firstFull());
    const patch = captures.cases.find(row => row.id === id)!.patch;
    const tool = new ToolExecutionComponent('edit', id, { patch }, undefined, renderers, h.root as never, captures.cwd);
    h.root.addChild(tool); tool.setArgsComplete();
    completeLiveFile(h, tool, { content: contract(id).content!, isError: false, details });
    tool.render(140);
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.ok(firstFull(), `${id} must not consume an automatic slot`);
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    completeLiveWrite(h, writeOwner(h, 'next', writeSource('next')));
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.equal(firstFull(), false, 'a real eleventh card does displace the oldest');
    assert.ok(writes[1]!.render(80).join('\n').includes('live_1_row_13'));
  } finally { await h.stop(); }
});
