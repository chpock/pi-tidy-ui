import '../../../fixtures/test-guard.mjs';
import { hostCells } from '../../../fixtures/terminal/host-cells.ts';
import { compileStyleAnsi } from '../../../../src/appearance/style-ansi.ts';
import { materializeStyle } from '../../../../src/appearance/style-materialization.ts';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import type { FlatRangeReader } from '../../../../src/rendering/card-values.ts';
import { DataCharge } from '../../../../src/resources/data-budget.ts';
import { layoutCard, type CardRows } from '../../../../src/rendering/card-layout.ts';
import { fingerprintRules } from '../../../../src/occipital/wire/style-rules.ts';
import { CARD_ROLES } from '../../../../src/appearance/card-roles.ts';
import { resolveTheme } from '../../../../src/themes/selection.ts';
import { sampleOwnedPalette } from '../../../../src/themes/owned-palette.ts';
import { samplePiPalette } from '../../../../src/syntax/pi-palette.ts';
import { samplePiPrefix } from '../../../../src/appearance/terminal-ink.ts';
import { THEME_CATALOGUE } from '../../../../src/themes/catalogue.ts';
import { reflow, type prepareMeasuredAppend, type MeasuredText } from '../../../../src/rendering/measured-rows.ts';
import { paintFlat } from '../../../../src/rendering/flat-paint.ts';
import { stripVTControlCharacters } from 'node:util';
import { bashToolReaderFixture } from '../../../fixtures/tool-adapters/reader-fixture.ts';
import { RETENTION_LIMITS } from '../../../../src/highlighting/storage/retention.ts';
import { palettePreference } from '../../../fixtures/syntax/palettes/palette-preference.ts';
import { observePaletteInput } from '../../../fixtures/syntax/palettes/palette-input-observer.mjs';
import { preparedCardReady } from '../../../fixtures/performance/performance-readiness.mjs';
import { type Frame, type Owner, fileInput, withFileCall, withBashCall, bash, written, edited, read, fixture, settle, inspect, weakFilePayloads, cardState, command, style, themeReady, disposeCardFixtures } from './support/card-fixture.ts';

afterEach(disposeCardFixtures);

async function collectFilePayload(reference: WeakRef<object>, description = 'demoted full-file payload') {
  assert.equal(typeof global.gc, 'function', 'run the retained-file regression with the prepared GC-enabled input');
  for (let pass = 0; pass < 40; pass++) {
    await turn(); global.gc!(); await turn();
    if (!reference.deref()) return;
  }
  assert.fail(`${description} was retained while its owner stayed live`);
}

function rowsFromLayout(output: CardRows) { const result: string[] = []; assert.equal(output.visitRows((_index, row) => result.push(row)), true); return result; }
type PaintStateProbe = { slots: ReadonlyMap<unknown, unknown>; display?: { kind: string; group?: { explanation?: unknown } };
  paint?: { table: ReadonlyMap<object, object>; native: ReadonlyMap<unknown, { literals: readonly object[] }>;
    pi: ReadonlyMap<unknown, { literals: readonly object[] }> } };
function paintGrantProbe(f: ReturnType<typeof fixture>, owner: Owner) {
  const state = cardState(f.cards, owner) as unknown as PaintStateProbe | undefined;
  const paint = state?.paint;
  assert.ok(state && paint);
  const literals = [...paint.native.values(), ...paint.pi.values()].flatMap(member => member.literals);
  const comment = state.display?.kind === 'file' && !!state.display.group?.explanation;
  const coverageBytes = literals.length * 2560 + state.slots.size * 512;
  return { bytes: 4096 + (CARD_ROLES.length + Number(comment)) * 640 + coverageBytes, coverageBytes,
    literalCount: literals.length, literalKeys: new Set(literals).size, tableEntries: paint.table.size,
    materializedEntries: new Set(paint.table.values()).size, slots: state.slots.size, comment: !!comment };
}
function trackAcceptedGeometryGrants(f: ReturnType<typeof fixture>) {
  const accepted: number[] = [], original = f.sources.geometryFunding, funding = original.bind(f.sources);
  f.sources.geometryFunding = group => {
    const current = funding(group);
    return current && { budget: current.budget, grant(bytes: number) {
      const grant = current.grant(bytes);
      if (grant) accepted.push(bytes);
      return grant;
    } };
  };
  return { accepted, restore: () => { f.sources.geometryFunding = original; } };
}

async function prepareBashCard(f: ReturnType<typeof fixture>, owner: Owner, text: string, accepted: readonly number[]) {
  const start = accepted.length;
  f.use(owner, bash(text, true)); await settle();
  for (let index = 0; index < f.calls.length; index++) {
    const call = f.calls[index]!;
    if (call.done) continue;
    if (call.request.op === 'styles.resolve') f.answerStyle(index, 11);
    else {
      assert.equal(call.request.op, 'highlight');
      assert.equal(call.request.sources[0].text, text);
      f.answerSource(index, text);
    }
    await settle();
  }
  return accepted.slice(start);
}

function verifyBashColor(f: ReturnType<typeof fixture>, owner: Owner, text: string) {
  const key = f.cards.identities(owner)[0]!.key;
  inspect(f, owner, (display, paint) => {
    assert.equal(display.kind, 'bash');
    let covered = 0;
    assert.equal(paint.basis(key, (basis, ranges) => {
      assert.equal(basis, text);
      assert.equal(ranges((start, end, style) => {
        assert.equal(start, covered); assert.ok(end > start); covered = end;
        assert.match(style.open, /38;2;11;2;3/u, `${text} uses its accepted native color`);
      }), true);
    }), true, `accepted color coverage remains readable for ${text}`);
    assert.equal(covered, Buffer.byteLength(text));
  });
}

function verifyBashPaintGrant(f: ReturnType<typeof fixture>, owner: Owner, phaseGrants: readonly number[], label: string) {
  const probe = paintGrantProbe(f, owner), exactGrants = phaseGrants.filter(bytes => bytes === probe.bytes);
  assert.equal(probe.tableEntries, probe.literalKeys, 'the four-surface table contains only distinct coverage literals');
  assert.equal(exactGrants.length, 1, `${label} accepted its formula-sized paint grant in this phase`);
  return { ...probe, diagnostic: `${label}: expected paint grant ${probe.bytes}; accepted phase grants ${phaseGrants.join(',')}; exact paint grants=${exactGrants.length}; literals=${probe.literalCount}; tableKeys=${probe.tableEntries}; fourSurfaceEntries=${probe.materializedEntries}; slots=${probe.slots}; comment=${probe.comment}` };
}

test('file preview identity separates bounded excerpts from full saved-file preparation', async () => {
  const f = fixture(), owner: Owner = {};
  const prefix = Array.from({ length: 10 }, (_, i) => `const row${i + 1} = ${i + 1};`).join('\n');
  const preview = { ...written(`${prefix}\nSMALL_HIDDEN_SUFFIX`), viewMode: 'preview' as const };
  f.use(owner, preview); await settle();
  const previewKey = f.cards.identities(owner)[0]?.key;
  assert.ok(previewKey);
  let previewRows: string[] = [];
  inspect(f, owner, display => { if (display.kind === 'file') previewRows = display.rows.map(row => row.region?.text ?? ''); });
  assert.ok(previewRows.join('\n').includes('row10'));
  assert.doesNotMatch(previewRows.join('\n'), /SMALL_HIDDEN_SUFFIX/u);
  const firstClassifications = f.env.classifications.slice();
  const firstRetainedBytes = f.sources.stats().retention.retainedBytes;
  assert.ok(firstClassifications.length > 0);
  assert.equal(f.calls.length, 0);

  const largeFixture = fixture(), largeOwner: Owner = {};
  const largeSuffix = { ...written(`${prefix}\n${'HIDDEN_SUFFIX '.repeat(100_000)}`), viewMode: 'preview' as const };
  largeFixture.use(largeOwner, largeSuffix); await settle();
  assert.equal(largeFixture.sources.stats().retention.retainedBytes, firstRetainedBytes,
    'same visible prefix and revision fund the same descriptor allowance despite a much larger hidden suffix');
  let largeRows: string[] = [];
  inspect(largeFixture, largeOwner, display => { if (display.kind === 'file') largeRows = display.rows.map(row => row.region?.text ?? ''); });
  assert.deepEqual(largeRows, previewRows, 'a much larger saved suffix does not change prepared preview rows');
  assert.deepEqual(largeFixture.env.classifications, firstClassifications,
    'the classifier receives the same bounded prefix and volume for either hidden suffix');

  const modeOwner: Owner = {};
  const fullSuffixRows = Array.from({ length: 160 }, (_, i) => `const full_tail_${i} = ${i};`).join('\n');
  const fullTailMarker = 'full_tail_159';
  const fullSource = `${prefix}\n${fullSuffixRows}`;
  const sameSourcePreview = { ...written(fullSource), viewMode: 'preview' as const };
  f.use(modeOwner, sameSourcePreview); await settle();
  const previewRetainedBytes = f.sources.stats().retention.retainedBytes;
  const classificationsBeforeFull = f.env.classifications.length;
  const sameSourceFull = { ...sameSourcePreview, revision: 2, viewMode: 'full' as const };
  f.use(modeOwner, sameSourceFull); await settle();
  const fullRetainedBytes = f.sources.stats().retention.retainedBytes;
  const fullIdentity = f.cards.identities(modeOwner)[0];
  assert.ok(fullIdentity);
  let fullRows: string[] = [], fullMeasurement: { isValid: boolean } | undefined;
  inspect(f, modeOwner, display => { if (display.kind === 'file') {
    fullRows = display.rows.map(row => row.region?.text ?? '');
    fullMeasurement = display.rows.find(row => row.region)?.region?.measured;
  } });
  assert.ok(fullRows.length > previewRows.length);
  assert.ok(fullRows.some(row => row.includes(fullTailMarker)));
  assert.ok(f.env.classifications.slice(classificationsBeforeFull).some(text => text.includes(fullTailMarker)),
    'full mode admits the entire saved suffix rather than reusing the bounded preview source');
  assert.ok(fullRetainedBytes > previewRetainedBytes, 'the expanded source and display retain additional charged data while the owner is live');
  const fullPayloads = weakFilePayloads(f, modeOwner);

  f.use(modeOwner, { ...sameSourceFull, revision: 3, viewMode: 'preview' }); await settle();
  const previewAfterFullBytes = f.sources.stats().retention.retainedBytes;
  const previewIdentityAfterFull = f.cards.identities(modeOwner)[0];
  assert.ok(previewIdentityAfterFull && previewIdentityAfterFull.version > fullIdentity.version,
    'the live owner adopts a new bounded source version after full-to-preview demotion');
  assert.ok(previewAfterFullBytes < fullRetainedBytes, 'the accepted smaller view releases the full display and source charges without removing the owner');
  assert.ok(modeOwner.input && f.cards.identities(modeOwner).length === 1, 'the owner and its current preview remain retained after release');
  let demotedRows: string[] = [];
  inspect(f, modeOwner, display => { if (display.kind === 'file') demotedRows = display.rows.map(row => row.region?.text ?? ''); });
  assert.deepEqual(demotedRows, previewRows, 'demotion of the still-live owner returns to the bounded preview source without the full-only suffix');
  assert.equal(fullMeasurement?.isValid, false, 'the old measured row is invalidated at accepted demotion');
  fullMeasurement = undefined;
  await collectFilePayload(fullPayloads.rows);
  await collectFilePayload(fullPayloads.measurement);
  const accepted = cardState(f.cards, modeOwner)?.input;
  assert.equal(accepted?.kind, 'file');
  assert.equal(accepted?.reader === sameSourceFull.reader, true, 'the accepted preview keeps the original reader');
  assert.equal(sameSourceFull.reader.argsRef.content, fullSource, 'the original full call data stays with the live reader');
});

test('a wide mixed preview pairs both sides and uses one overflow hint', async () => {
  const f = fixture(), owner: Owner = {};
  const changes = Array.from({ length: 12 }, (_, i) => `-const old_preview_${i} = ${i};\n+const new_preview_${i} = ${i + 1};`).join('\n');
  const input = { ...edited(`@@ -1,12 +1,12 @@\n${changes}`), viewMode: 'preview' as const, previewSize: { width: 160, padding: 1 } };
  f.use(owner, input); await settle();
  const funding = f.sources.geometryFunding()!;
  const retainedBeforeLayout = funding.budget.stats().retainedBytes;
  inspect(f, owner, (display, preparedPaint) => {
    assert.equal(display.kind, 'file'); if (display.kind !== 'file') throw Error('missing file preview');
    assert.equal(display.preview, true); assert.equal(display.omitted, true);
    const layout = layoutCard(display, { width: 160 }, funding)!;
    const painted = layout.paint(display, preparedPaint, funding)!;
    const visible = rowsFromLayout(painted).map(stripVTControlCharacters);
    const oldRow = visible.findIndex(row => row.includes('old_preview_0'));
    const newRow = visible.findIndex(row => row.includes('new_preview_0'));
    assert.ok(oldRow >= 0 && oldRow === newRow, `the same pair occupies one physical row:\n${visible.join('\n')}`);
    assert.ok(visible.some(row => row.includes('Click to expand')), `visual overflow gets a separate literal expansion hint:\n${visible.join('\n')}`);
    assert.ok(visible.filter(row => /(?:old|new)_preview_\d/u.test(row)).length <= 10);
    painted.dispose(); layout.dispose();
  });
  assert.equal(funding.budget.stats().retainedBytes, retainedBeforeLayout, 'direct scene layout releases only its new geometry receipts');
});

test('split preview replaces provisional context measurements and reuses the funded geometry on resize', async () => {
  const f = fixture(), owner: Owner = {};
  f.env.enabled = false; f.sources.setEnabled(false);
  const long = 'SHARED_CONTEXT_' + 'x'.repeat(1600);
  const input = { ...edited(`@@ -1,2 +1,2 @@\n ${long}\n-old\n+new`), viewMode: 'preview' as const };
  const budget = f.sources.geometryFunding()!.budget;
  let revision = 0;
  const at = async (width: number) => {
    f.use(owner, { ...input, revision: ++revision, previewSize: { width, padding: 1 } });
    await settle();
    inspect(f, owner, display => {
      assert.equal(display.kind, 'file');
      if (display.kind === 'file') assert.equal(display.previewGeometry?.width, width);
    });
    return budget.stats().retainedBytes;
  };
  await at(122); // Each context row uses two unequal pane widths here.
  const unified = await at(120);
  const split = await at(122);
  for (let i = 0; i < 3; i++) {
    assert.equal(await at(120), unified);
    assert.equal(await at(122), split);
  }
  f.cards.remove(owner);
  await settle();
  // The fixture's disposal checks also verify that no superseded receipt leaked.
});

test('growing a split preview does not classify its unchanged side again', async () => {
  const f = fixture(), owner: Owner = {};
  f.env.enabled = false; f.sources.setEnabled(false);
  const old = 'const OLD_VALUE = ' + 'x'.repeat(2400), next = 'const NEW_VALUE = 1;';
  const input = { ...edited(`-1 ${old}\n+1 ${next}`), viewMode: 'preview' as const };
  f.use(owner, { ...input, previewSize: { width: 121, padding: 1 } }); await settle();
  assert.equal(f.env.classifications.length, 2);
  const first = f.env.classifications.find(text => text.startsWith('const OLD_VALUE'))!;
  assert.ok(first.length < old.length && old.startsWith(first));
  assert.ok(f.env.classifications.includes(next));

  f.use(owner, { ...input, revision: 2, previewSize: { width: 141, padding: 1 } }); await settle();
  assert.equal(f.env.classifications.length, 3, 'only the side whose admitted text grew is passed to Pi again');
  const grown = f.env.classifications[2]!;
  assert.ok(grown.length > first.length && grown.length < old.length && old.startsWith(grown));
  assert.equal(f.env.classifications.filter(text => text === next).length, 1);
  f.cards.useful(owner, 2); await settle();
  assert.equal(f.env.classifications.length, 3, 'a settled view does not classify either side on reuse');
});

test('preview submits hidden preceding comment context without measuring or displaying it', async t => {
  const f = fixture(), owner = {};
  f.env.enabled = false; f.sources.setEnabled(false);
  const context = ['/* HIDDEN_COMMENT_START', ...Array.from({ length: 6 }, (_, i) => `comment_context_${i}`)];
  const patch = ['@@ -1,8 +1,8 @@', ...context.map(row => ` ${row}`), '-old_comment_end */', '+new_comment_end */'].join('\n');
  const original = Intl.Segmenter.prototype.segment;
  let hidden = 0;
  t.mock.method(Intl.Segmenter.prototype, 'segment', function(this: Intl.Segmenter, value: string) {
    if (value.includes('HIDDEN_COMMENT_START')) hidden++;
    return original.call(this, value);
  });
  f.use(owner, { ...edited(patch), viewMode: 'preview' });
  await settle();
  inspect(f, owner, display => {
    assert.equal(display.kind, 'file'); if (display.kind !== 'file') return;
    const text = display.rows.map(row => row.region?.text).join('\n');
    assert.doesNotMatch(text, /HIDDEN_COMMENT_START|comment_context_2/);
    assert.match(text, /comment_context_3/);
    assert.match(text, /new_comment_end/);
  });
  assert.equal(hidden, 0);
  assert.ok(f.env.classifications.includes([...context, 'old_comment_end */'].join('\n')));
  assert.ok(f.env.classifications.includes([...context, 'new_comment_end */'].join('\n')));
});

for (const kind of ['edit', 'write'] as const) for (const format of ['numbered', 'unified'] as const)
  for (const viewMode of ['preview', 'full'] as const) for (const native of [true, false]) {
  test(`${kind} ${format} ${viewMode} ${native ? 'Occipital' : 'Pi'}: both classifiers receive visible diff and preceding context without the hidden suffix`, async () => {
    const lines = ['/* HIDDEN_OPEN', 'context_2', 'context_3', 'context_4'];
    const after = ['context_6', 'context_7', 'context_8'];
    const patch = ['@@ -1,9 +1,9 @@', ...lines.map(text => ` ${text}`), '-before', '+after', ...after.map(text => ` ${text}`), ' HIDDEN_SUFFIX */'].join('\n');
    const diff = [...lines.map((text, i) => ` ${i + 1} ${text}`), '-5 before', '+5 after', ...after.map((text, i) => ` ${i + 6} ${text}`), ' 9 HIDDEN_SUFFIX */'].join('\n');
    const expected = ['before', 'after'].map(change => [...lines, change, ...after, ''].join('\n')).sort();
    const f = fixture(native), owner = {};
    if (!native) { f.env.enabled = false; f.sources.setEnabled(false); }
    const details = format === 'numbered' ? { diff } : { patch };
    const input = fileInput({ name: kind, args: { path: 'excerpt.ts', content: 'not the saved diff' }, result: { details } }, 1, viewMode);
    f.use(owner, { ...input, previewSize: { width: 152, padding: 1 } }); await settle();
    const requests = f.calls.filter(call => call.request.op === 'highlight').flatMap(call => call.request.sources.map((source: Frame) => source.text));
    assert.deepEqual((native ? requests : f.env.classifications).sort(), expected,
      `${viewMode}/${native ? 'Occipital' : 'Pi'}: keep the hidden opener and the proven LF but not the hidden closer`);
    inspect(f, owner, display => {
      assert.equal(display.kind, 'file'); if (display.kind !== 'file') return;
      const text = display.rows.map(row => row.region?.text).join('\n');
      assert.doesNotMatch(text, /HIDDEN_OPEN|HIDDEN_SUFFIX/u);
      assert.match(text, /context_2[\s\S]*before[\s\S]*after[\s\S]*context_8/u);
    });
  });
}

test('a preview clipped mid-line sends no LF even though the full diff has a contiguous following row', async () => {
  const f = fixture(), owner = {};
  f.env.enabled = false; f.sources.setEnabled(false);
  const old = `OLD_LINE_${'x'.repeat(3000)}`, next = 'NEW_LINE';
  const input = { ...edited(`-1 ${old}\n+1 ${next}\n 2 SHARED_SUCCESSOR`), viewMode: 'preview' as const };
  f.use(owner, { ...input, previewSize: { width: 121, padding: 1 } }); await settle();
  const clipped = f.env.classifications.find(text => text.startsWith('OLD_LINE_'))!;
  assert.ok(clipped && clipped.length < old.length && old.startsWith(clipped), 'no synthetic LF or hidden continuation after the cut');
  assert.ok(f.env.classifications.includes(`${next}\n`), 'the complete partner row keeps its proven LF');
  assert.ok(f.env.classifications.every(text => !text.includes('SHARED_SUCCESSOR')));
});

for (const viewMode of ['preview', 'full'] as const) test(`${viewMode}: a diff projection keeps interior context but skips an unused range`, async () => {
  const f = fixture(), owner = {};
  f.env.enabled = false; f.sources.setEnabled(false);
  const patch = '@@ -1 +1 @@\n UNUSED_RANGE\n@@ -4,9 +4,9 @@\n-firstOld\n+firstNew\n'
    + Array.from({ length: 7 }, (_, i) => ` context_${i + 1}`).join('\n') + '\n-lastOld\n+lastNew';
  const input = fileInput({ name: 'edit', args: { path: 'range.ts' }, result: { details: { patch } } }, 1, viewMode);
  f.use(owner, { ...input, previewSize: { width: 152, padding: 1 } }); await settle();
  assert.deepEqual(f.env.classifications, ['Old', 'New'].map(side =>
    [`first${side}`, ...Array.from({ length: 7 }, (_, i) => `context_${i + 1}`), `last${side}`].join('\n')),
  'keep the omitted fourth context row between visible changes; do not join the earlier unused hunk or invent a final LF');
  inspect(f, owner, display => {
    assert.equal(display.kind, 'file'); if (display.kind !== 'file') return;
    const text = display.rows.map(row => row.region?.text).join('\n');
    assert.doesNotMatch(text, /UNUSED_RANGE|context_4/u);
    assert.match(text, /firstOld[\s\S]*lastNew/u);
    const changed = display.rows.filter(row => row.kind === '-' || row.kind === '+');
    assert.equal(changed.length, 4);
    for (const row of changed) {
      const position = row.oldSource ?? row.nextSource;
      assert.ok(position);
      const classified = f.sources.pi.borrowPiSource(position.key);
      assert.ok(classified, 'the display key must still address the classified fragment after skipping an earlier range');
      assert.ok(classified.text.startsWith(row.region!.text, position.utf16), 'the source offset addresses the selected row');
    }
  });
});

test('funding refusal cold-discards a full file view without unregistering same-index execution authority', async () => {
  const f = fixture(true), owner: Owner = {};
  const fullText = `${Array.from({ length: 24 }, (_, i) => `const full${i} = ${i};`).join('\n')}\nHIDDEN_FULL_SUFFIX`;
  const full = written(fullText); f.theme(); f.use(owner, full); await settle();
  const identity = f.cards.identities(owner)[0]; assert.ok(identity);
  const sourceCall = f.calls.findIndex(call => !call.done && call.request.sources?.some((source: Frame) => source.text === fullText));
  assert.notEqual(sourceCall, -1, 'the full view has an admitted but unsettled native SOURCE request');
  let fullMeasurement: { isValid: boolean } | undefined;
  inspect(f, owner, display => { assert.equal(display.kind, 'file'); if (display.kind === 'file') fullMeasurement = display.rows.find(row => row.region)?.region?.measured; });
  assert.ok(fullMeasurement?.isValid);
  const retainedBefore = f.sources.stats().retention.retainedBytes;
  const workBefore = f.sources.workStatus(identity.key);
  const physical = () => { const s = f.sources.stats(); return [s.globalUnsettledJobs, s.globalTransientBytes]; };
  const held = physical(); assert.equal(workBefore.execution, 'unsettled'); assert.ok(held[0]! > 0 && held[1]! > 0);
  const originalFunding = f.sources.geometryFunding.bind(f.sources);
  f.sources.geometryFunding = () => undefined;
  try { assert.equal(f.update(owner, { ...written(fullText, 2), viewMode: 'preview' }), false); }
  finally { f.sources.geometryFunding = originalFunding; }

  assert.equal(f.cards.visit(owner, () => assert.fail('unfunded preview must not retain the old full display')), false);
  assert.equal(fullMeasurement.isValid, false, 'old measured rows are released at the cold boundary');
  assert.deepEqual(f.cards.identities(owner), [identity], 'same-index key/version evidence remains registered');
  assert.deepEqual(f.sources.workStatus(identity.key), workBefore, 'unsettled SOURCE execution authority remains unchanged');
  assert.deepEqual(physical(), held, 'turning down geometry leaves the actual request paid');
  assert.ok(f.sources.stats().retention.retainedBytes < retainedBefore, 'full display and compiled paint charges are released');

  f.answerSource(sourceCall, fullText);
  await settle();
  assert.deepEqual(physical(), [0, 0]);
  assert.equal(f.cards.visit(owner, () => assert.fail('a late full-view reply cannot republish the discarded display')), false);

  const preview = { ...written(fullText, 3), viewMode: 'preview' as const };
  f.use(owner, preview); await settle();
  let previewRows: string[] = [];
  inspect(f, owner, display => { assert.equal(display.kind, 'file'); if (display.kind === 'file') previewRows = display.rows.map(row => row.region?.text ?? ''); });
  assert.equal(f.cards.identities(owner)[0]?.key, identity.key, 'the retry reuses same-index ownership');
  assert.ok(previewRows.length <= 10);
  assert.doesNotMatch(previewRows.join('\n'), /HIDDEN_FULL_SUFFIX/u);
});

test('read reopens complete saved rows after discarding paint with a retained native group', async () => {
  const f = fixture(true), owner: Owner = {}, text = 'const REOPEN_SAVED_READ = 73;';
  const input = read(text);
  f.use(owner, input); await settle();
  const source = f.calls.findIndex(call => !call.done && call.request.sources?.[0]?.text === text);
  assert.notEqual(source, -1, 'a genuine native SOURCE request was admitted');
  f.answerSource(source, text); await settle();
  const styles = f.calls.findIndex(call => !call.done && call.request.op === 'styles.resolve');
  assert.notEqual(styles, -1, 'the parsed source requires an actual native STYLE response');
  f.answerStyle(styles); await settle();
  inspect(f, owner, (_display, paint) => assert.ok(paint.publication > 0, 'first expansion has published native paint'));
  const identity = f.cards.identities(owner), requests = f.calls.length;
  const original = f.sources.groupPresentation;
  let retainedGroup = false;
  f.sources.groupPresentation = function (work) {
    const group = original.call(this, work);
    retainedGroup ||= !!group;
    return group;
  };
  try {
    for (const revision of [2, 3]) {
      f.cards.discardFile(owner);
      assert.equal(f.cards.visit(owner, () => assert.fail('collapsed read must release the full display')), false);
      retainedGroup = false;
      assert.equal(f.update(owner, { ...input, revision }), true);
      assert.equal(retainedGroup, true, 'the real controller retains current native styles across collapse');
      inspect(f, owner, (display, paint) => {
        assert.equal(display.kind, 'file'); if (display.kind !== 'file') return;
        assert.equal(display.rows.map(row => row.region?.text ?? '').join('\n'), text);
        assert.ok(paint.publication > 0, 'reopening has usable native paint before render enrollment');
      });
      f.cards.useful(owner, revision); await settle();
      assert.deepEqual(f.cards.identities(owner).map(item => item.key), identity.map(item => item.key), 'reopening retains the same source owner');
      assert.equal(f.calls.length, requests, 'reopening never reparses or resolves unchanged native styles');
    }
  } finally { f.sources.groupPresentation = original; }
});

test('cards prepared display exists before useful work', async () => {
  const f = fixture(), owner = {};
  assert.equal(f.update(owner, bash('a\t界\r\nb')), true);
  inspect(f, owner, (d, p) => { assert.equal(d.kind, 'bash'); if (d.kind === 'bash') { assert.equal(d.command.text, 'a\t界\nb'); assert.ok(d.command.measured.glyphCount); }
    assert.deepEqual(Object.keys(p.roles), CARD_ROLES); assert.equal(p.origin, 'pi'); });
  await settle(); assert.equal(f.calls.length, 0); assert.deepEqual(f.env.classifications, []); assert.equal(f.sources.stats().captures, 0);
});

test('cards keep selected owned colors fixed across public Pi theme changes', async () => {
  const f = fixture(false), owner: Owner = {}; f.theme('gruvbox-dark'); f.use(owner, written('const value = 1;')); await settle();
  const expected = style(f, owner), acquisitions = f.env.acquisitions, samples = f.env.samples;
  const classifications = [...f.env.classifications], calls = f.calls.length;
  f.piTheme('light'); await settle();
  inspect(f, owner, (_display, paint) => { assert.equal(paint.origin, 'owned'); assert.equal(paint.roles.code.open, expected); });
  assert.equal(f.env.acquisitions, acquisitions); assert.equal(f.env.samples, samples);
  assert.deepEqual(f.env.classifications, classifications); assert.equal(f.calls.length, calls);
});

test('cards show the selected owned palette for a neutral FILE while Native is Off and no helper is ready', async () => {
  const f = fixture(false), owner = {}; f.env.enabled = false; f.sources.setEnabled(false); f.theme('gruvbox-dark');
  f.use(owner, written('const value = 1;')); await settle();
  inspect(f, owner, (display, paint) => {
    assert.equal(display.kind, 'file'); assert.equal(paint.origin, 'owned');
    assert.equal(paint.roles.code.open, sampleOwnedPalette('gruvbox-dark', 'truecolor').compiledRoles.code.open);
    assert.equal(paint.ranges(f.cards.identities(owner)[0]!.key), undefined, 'no semantic source proof is fabricated');
  });
  assert.equal(f.calls.length, 0); assert.deepEqual(f.env.classifications, []); assert.equal(f.sources.stats().dispatches, 0);
});

test('cards keep selected local title and code paint when Bash STYLE is refused', async () => {
  const f = fixture(true), card = {}, palette = 'gruvbox-dark', text = 'echo neutral';
  const expected = sampleOwnedPalette(palette, 'truecolor').compiledRoles;
  f.theme(palette); f.use(card, bash(text, true)); await settle();
  assert.equal(f.calls[0]?.request.op, 'highlight');
  f.answerSource(0, text); await settle();
  const member = f.cards.identities(card)[0]; assert.ok(member);
  assert.equal(f.calls[1]?.request.op, 'styles.resolve'); assert.deepEqual(f.calls[1]?.request.contexts, [[0, 1]]);
  const checkNeutral = () => inspect(f, card, (display, paint) => {
    if (display.kind !== 'bash') assert.fail('Bash command expected');
    assert.equal(display.command.text, text);
    assert.equal(paint.origin, 'owned');
    assert.deepEqual(paint.roles.title, expected.title, 'prepared command retains its selected local title paint');
    assert.deepEqual(paint.roles.code, expected.code, 'prepared card retains its selected local code paint');
    assert.equal(paint.ranges(member.key), undefined);
  });
  checkNeutral();
  const before = f.sources.stats();
  f.fault(1); await settle();
  checkNeutral();
  assert.equal(f.sources.status(member.key)?.acknowledgedVersion, member.version);
  assert.equal(f.sources.displayBasis(member.key), undefined);
  assert.equal(f.sources.stats().stylePreparations, before.stylePreparations);
  assert.deepEqual(f.calls.map(call => call.request.op), ['highlight', 'styles.resolve']);
  assert.equal(f.env.classifications.length, 0);
});


test('cards retain a complete owned-neutral paint when a selected catalogue asset is corrupt', async () => {
  const f = fixture(false), owner = {}; f.theme('gruvbox-dark'); f.use(owner, written('const value = 1;')); await settle();
  inspect(f, owner, (_display, paint) => assert.equal(paint.origin, 'owned', 'precondition: the prior complete paint uses a valid owned palette'));
  const source = f.cards.identities(owner)![0]!, oldColor = style(f, owner), target = fileURLToPath(new URL('../../../../src/themes/palettes/gruvbox-light.json', import.meta.url));
  const directory = fs.mkdtempSync(join(tmpdir(), 'toolview-card-palette-')), corrupt = join(directory, 'replacement.json');
  fs.writeFileSync(corrupt, '{');
  const originalOpen = fs.openSync; let opens = 0;
  const intercepted = ((file: string | URL, flags: string | number, mode?: number) => {
    if (String(file) === target) { opens++; return originalOpen(corrupt, flags, mode); }
    return originalOpen(file, flags, mode);
  }) as typeof fs.openSync;
  Object.defineProperty(fs, 'openSync', { configurable: true, writable: true, value: intercepted }); syncBuiltinESMExports();
  try {
    f.theme('gruvbox-light'); await settle();
    assert.equal(opens, 1, 'the known catalogue asset reached its file read and failed validation');
    inspect(f, owner, (display, paint) => {
      assert.equal(display.kind, 'file'); assert.equal(paint.origin, 'owned');
      assert.equal(paint.roles.code.open, oldColor, 'the last complete owned-neutral presentation remains visible');
       assert.equal(paint.ranges(f.cards.identities(owner)[0]!.key), undefined, 'no stale or fabricated semantic group is published');
       assert.equal(f.cards.identities(owner)![0]!.key, source.key);
       assert.equal(f.cards.identities(owner)![0]!.version, source.version, 'asset failure retains the exact SOURCE version');
    });
    assert.deepEqual(f.env.classifications, [], 'retaining owned colors does not invoke Pi classification');
  } finally {
    Object.defineProperty(fs, 'openSync', { configurable: true, writable: true, value: originalOpen }); syncBuiltinESMExports();
    fs.rmSync(directory, { recursive: true, force: true });
  }
  f.theme('dracula-dark'); await settle();
  inspect(f, owner, (_display, paint) => {
    assert.equal(paint.origin, 'owned'); assert.equal(paint.roles.code.open, sampleOwnedPalette('dracula-dark', 'truecolor').compiledRoles.code.open);
  });
});

test('cards use current Pi colors only when a failed owned palette has no prior complete paint', async () => {
  const f = fixture(false), owner: Owner = {}, target = fileURLToPath(new URL('../../../../src/themes/palettes/gruvbox-light.json', import.meta.url));
  const directory = fs.mkdtempSync(join(tmpdir(), 'toolview-card-palette-')), corrupt = join(directory, 'replacement.json'); fs.writeFileSync(corrupt, '{');
  const originalOpen = fs.openSync; let opens = 0;
  const intercepted = ((file: string | URL, flags: string | number, mode?: number) => {
    if (String(file) === target) { opens++; return originalOpen(corrupt, flags, mode); }
    return originalOpen(file, flags, mode);
  }) as typeof fs.openSync;
  Object.defineProperty(fs, 'openSync', { configurable: true, writable: true, value: intercepted }); syncBuiltinESMExports();
  try {
    f.theme('gruvbox-light'); f.use(owner, written('const value = 1;')); await settle();
    assert.equal(opens, 1); assert.deepEqual(f.env.classifications, ['const value = 1;']);
    inspect(f, owner, (_display, paint) => assert.equal(paint.origin, 'pi'));
    const [source] = f.cards.identities(owner)!;
    assert.equal(f.env.classifications.length, 1);
    f.piTheme('light'); await settle(); assert.equal(opens, 1, 'a public Pi theme change does not reread the known failed asset');
    assert.equal(f.cards.identities(owner)![0]!.key, source!.key, 'Pi input refresh retains the same logical SOURCE key');
    assert.equal(f.cards.identities(owner)![0]!.version, source!.version, 'Pi input refresh retains the same logical SOURCE version');
    assert.deepEqual(f.env.classifications, ['const value = 1;', 'const value = 1;'], 'the unchanged source is classified once for each distinct fallback palette');
    assert.equal(f.calls.length, 0, 'with no ready semantic group, fallback recoloring stays local and does not call Occipital');
    const expected = compileStyleAnsi(samplePiPalette(f.sampled, 'truecolor').roles.code, 'truecolor').open;
    inspect(f, owner, (_display, paint) => {
      assert.equal(paint.origin, 'pi'); assert.equal(paint.roles.code.open, expected);
      assert.ok(paint.ranges(f.cards.identities(owner)![0]!.key), 'the local Pi fallback exposes its current source projection without an Occipital group');
    });
    const warmSamples = f.env.samples, classifications = [...f.env.classifications];
    for (let i = 0; i < 20; i++) f.cards.useful(owner, owner.input!.revision);
    await settle(); assert.equal(f.env.samples, warmSamples); assert.deepEqual(f.env.classifications, classifications); assert.equal(opens, 1);
  } finally {
    Object.defineProperty(fs, 'openSync', { configurable: true, writable: true, value: originalOpen }); syncBuiltinESMExports();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('cards retain a funded no-group palette while a known replacement asset is corrupt, then recover', async t => {
  const f = fixture(false), owner: Owner = {}, target = fileURLToPath(new URL('../../../../src/themes/palettes/gruvbox-light.json', import.meta.url));
  f.theme('catppuccin-dark'); f.use(owner, written('const value = 1;')); await settle();
  const previous = style(f, owner), sourceRevision = owner.input!.sourceRevision, sourceVersion = f.cards.identities(owner)[0]!.version;
  inspect(f, owner, (_display, paint) => { assert.equal(paint.origin, 'owned'); assert.equal(paint.ranges(f.cards.identities(owner)![0]!.key), undefined); });
  const directory = fs.mkdtempSync(join(tmpdir(), 'toolview-card-palette-')), corrupt = join(directory, 'replacement.json'); fs.writeFileSync(corrupt, '{');
  const originalOpen = fs.openSync; let opens = 0;
  const intercepted = ((file: string | URL, flags: string | number, mode?: number) => {
    if (String(file) === target) { opens++; return originalOpen(corrupt, flags, mode); }
    return originalOpen(file, flags, mode);
  }) as typeof fs.openSync;
  Object.defineProperty(fs, 'openSync', { configurable: true, writable: true, value: intercepted }); syncBuiltinESMExports();
  try {
    f.theme('gruvbox-light'); await settle();
    assert.equal(opens, 1, 'one known-catalogue replacement read fails');
    assert.equal(style(f, owner), previous, 'the last complete owned neutral paint remains visible');
    assert.equal(owner.input!.sourceRevision, sourceRevision); assert.equal(f.cards.identities(owner)[0]!.version, sourceVersion);
    inspect(f, owner, (_display, paint) => { assert.equal(paint.origin, 'owned'); assert.equal(paint.ranges(f.cards.identities(owner)![0]!.key), undefined); });
    const attempts = f.env.acquisitions;
    for (let i = 0; i < 20; i++) f.cards.useful(owner, owner.input!.revision);
    await settle(); assert.equal(f.env.acquisitions, attempts, 'a memoized failed palette is not retried on warm visits');
    assert.equal(opens, 1);

    const peer: Owner = {}, peerText = 'const new_palette_peer = 2;', bindings: string[] = [];
    const setStyle = f.sources.setStyleSelection.bind(f.sources);
    t.mock.method(f.sources, 'setStyleSelection', (selection: Parameters<typeof setStyle>[0]) => {
      const accepted = setStyle(selection); if (accepted && selection) bindings.push(selection.palette); return accepted;
    });
    f.use(peer, written(peerText)); await settle();
    const [a, b] = [f.cards.identities(owner)[0]!, f.cards.identities(peer)[0]!];
    let peerRow: MeasuredText | undefined, ownerRow: MeasuredText | undefined;
    inspect(f, owner, (display, paint) => {
      if (display.kind !== 'file') assert.fail('file');
      ownerRow = display.rows[0]?.region?.measured;
      assert.equal(paint.origin, 'owned'); assert.equal(paint.roles.code.open, previous); assert.equal(paint.ranges(a.key), undefined);
    });
    const piRole = compileStyleAnsi(samplePiPalette(f.sampled, 'truecolor').roles.code, 'truecolor').open;
    inspect(f, peer, (display, paint) => {
      if (display.kind !== 'file') assert.fail('file');
      peerRow = display.rows[0]?.region?.measured;
      assert.equal(paint.origin, 'pi'); assert.equal(paint.roles.code.open, piRole); assert.ok(paint.ranges(b.key));
    });
    assert.equal(ownerRow?.isValid, true); assert.equal(peerRow?.isValid, true);
    assert.deepEqual(f.env.classifications, [peerText]); assert.equal(f.calls.length, 0);
    const work = () => ({ opens, acquisitions: f.env.acquisitions, requests: f.calls.length, classifications: [...f.env.classifications], bindings: [...bindings] });
    const warm = work();
    for (let i = 0; i < 4; i++) {
      inspect(f, owner, () => {}); inspect(f, peer, () => {});
    }
    await settle(); assert.deepEqual(work(), warm);
    f.theme('catppuccin-light'); await settle();
    const expected = sampleOwnedPalette('catppuccin-light', 'truecolor').compiledRoles.code.open;
    assert.equal(style(f, owner), expected);
    for (const [card, row, key] of [[owner, ownerRow, a.key], [peer, peerRow, b.key]] as const) inspect(f, card, (display, paint) => {
      if (display.kind !== 'file') assert.fail('file');
      assert.equal(display.rows[0]?.region?.measured === row, true);
      assert.equal(paint.origin, 'owned'); assert.equal(paint.roles.code.open, expected); assert.equal(paint.ranges(key), undefined);
    });
    const recovered = work();
    for (let i = 0; i < 4; i++) { inspect(f, owner, () => {}); inspect(f, peer, () => {}); }
    await settle(); assert.deepEqual(work(), recovered);
  } finally {
    Object.defineProperty(fs, 'openSync', { configurable: true, writable: true, value: originalOpen }); syncBuiltinESMExports();
    fs.rmSync(directory, { recursive: true, force: true });
  }
  f.theme('gruvbox-light'); await settle();
  assert.equal(opens, 1);
  assert.equal(style(f, owner), sampleOwnedPalette('gruvbox-light', 'truecolor').compiledRoles.code.open, 'a later explicit selection can recover the known asset');
  assert.equal(owner.input!.sourceRevision, sourceRevision); assert.equal(f.cards.identities(owner)[0]!.version, sourceVersion);
});

test('cards never seeds Follow Pi projections from a retained owned lease when Pi input replacement is denied', async () => {
  const f = fixture(false), owner: Owner = {};
  f.env.highlight = text => [text]; // Exercise absent foreground independently of the selected SDK's default code color.
  f.theme('gruvbox-dark'); f.use(owner, written('const value = 1;')); await settle();
  const ownedColor = style(f, owner), classifications = [...f.env.classifications], acquisitions = f.env.acquisitions;
  const sourceRevision = owner.input!.sourceRevision, sourceVersion = f.cards.identities(owner)[0]!.version;
  const denials = f.env.deniedPaletteInputs;
  f.env.denyPaletteInput = true; f.followPi(); await settle();
  assert.equal(f.env.acquisitions, acquisitions + 1, 'Follow Pi input acquisition was attempted');
  assert.equal(f.env.deniedPaletteInputs, denials + 1, 'the matching Pi input lease was actually denied');
  const deniedRevisionAcquisitions = f.env.acquisitions;
  for (let i = 0; i < 20; i++) f.cards.useful(owner, owner.input!.revision);
  await settle(); assert.equal(f.env.acquisitions, deniedRevisionAcquisitions, 'denied input is not retried on warm visits');
  inspect(f, owner, (_display, paint) => { assert.equal(paint.origin, 'owned'); assert.equal(paint.roles.code.open, ownedColor); });
  assert.deepEqual(f.env.classifications, classifications, 'no Pi projection is created without a matching Pi neutral input');
  f.piTheme('dark'); await settle();
  inspect(f, owner, (_display, paint) => { assert.equal(paint.origin, 'owned'); assert.equal(paint.roles.code.open, ownedColor); });
  assert.deepEqual(f.env.classifications, classifications, 'Pi theme changes cannot reuse a fallback lease from another public color object');
  f.env.denyPaletteInput = false; f.use(owner, { ...owner.input!, revision: owner.input!.revision + 1, sourceRevision }); await settle();
  assert.equal(owner.input!.sourceRevision, sourceRevision, 'retry uses the exact original source version');
  assert.equal(f.cards.identities(owner)[0]!.version, sourceVersion, 'palette recovery does not create a new SOURCE generation');
  assert.deepEqual(f.env.classifications, ['const value = 1;']);
  const foreground = samplePiPrefix(f.sampled.getFgAnsi('toolOutput'));
  const background = samplePiPrefix(f.sampled.getBgAnsi('toolPendingBg'), 'background');
  const expected = compileStyleAnsi({ foreground: foreground.ink, background: background.ink, attributes: foreground.attributes }, 'truecolor');
  let key = '', plainToken: unknown;
  inspect(f, owner, (_display, paint) => {
    assert.equal(paint.origin, 'pi'); assert.equal(paint.roles.code.open, expected.open);
    key = f.cards.identities(owner)[0]!.key;
    assert.equal(paint.ranges(key)!((start, end, token) => { if (start <= 5 && end > 5) plainToken = token; }), true);
  });
  assert.ok(key); assert.deepEqual(plainToken, expected, 'the post-recovery unstyled token uses public Pi default FG/BG/attributes');
});

test('cards keep a valid owned palette for a no-group Native Off card across public Pi theme changes', async () => {
  const f = fixture(false), owner: Owner = {};
  f.theme('gruvbox-dark'); f.env.enabled = false; f.sources.setEnabled(false); f.cards.metadataChanged();
  f.use(owner, written('const value = 1;')); await settle();
  const expected = sampleOwnedPalette('gruvbox-dark', 'truecolor').compiledRoles.code.open;
  assert.equal(style(f, owner), expected);
  inspect(f, owner, (display, paint) => {
    assert.equal(display.kind, 'file'); assert.equal(paint.origin, 'owned');
    assert.equal(paint.ranges(f.cards.identities(owner)[0]!.key), undefined, 'Native Off does not invent a semantic group');
  });
  const before = [f.env.acquisitions, f.env.samples, f.env.classifications.length, f.calls.length];
  f.piTheme('light'); await settle(); f.cards.useful(owner, owner.input!.revision); await settle();
  assert.equal(style(f, owner), expected, 'a valid owned palette is independent of public Pi theme changes');
  assert.deepEqual([f.env.acquisitions, f.env.samples, f.env.classifications.length, f.calls.length], before);
});

test('cards cache actual Pi system faint fallback once across warm visits and widths', async () => {
  const f = fixture(), owner = {}; f.use(owner, written('const x=1; // faint')); await settle();
  assert.equal(f.env.classifications.length, 1);
  let faint = false;
  for (const width of [24, 60, 100, 24]) inspect(f, owner, (d, p) => {
    assert.equal(d.kind, 'file'); if (d.kind !== 'file') return;
    const row = d.rows[0]!, region = row.region!, key = row.nextSource!.key;
    const ranges = p.ranges(key)!; assert.ok(ranges); ranges((_a, _b, s) => { faint ||= s.open.includes('\x1b[2m'); });
    const funding = f.sources.geometryFunding()!, layout = reflow(region.measured, { mode: 'file', width }, funding.grant)!;
    const painted = paintFlat(region.text, region.measured, layout, ranges, p.roles.code, p.roles.prompt, Number.MAX_SAFE_INTEGER, funding.budget, funding.grant)!;
    assert.ok(painted); const rows: string[] = []; painted.visitRows((_i, text) => rows.push(stripVTControlCharacters(text)));
    assert.equal(rows.join(''), region.text); painted.dispose(); layout.dispose();
  });
  assert.equal(faint, true); assert.equal(f.env.classifications.length, 1); assert.equal(f.calls.length, 0);
});

test('cards output-only updates and equal-text finalization reuse normalized command measurement', async () => {
  const f = fixture(), owner = {}; f.use(owner, bash('a\tb\n')); await settle();
  let measured: object | undefined, stamp = 0; inspect(f, owner, d => { if (d.kind === 'bash') { measured = d.command.measured; stamp = d.geometryStamp; } });
  const input = withBashCall({ ...bash('a\tb\n'), revision: 2, serviceRevision: 2 },
    { args: {}, expanded: false, isPartial: true, result: { content: [{ type: 'text', text: 'out' }] } });
  assert.equal(f.update(owner, input), true); inspect(f, owner, d => { if (d.kind === 'bash') { assert.equal(d.command.measured, measured); assert.equal(d.service.output[0], 'out'); } });
  const final = { ...input, revision: 3, complete: true, sourceRevision: 3 };
  assert.equal(f.update(owner, final), true); inspect(f, owner, d => { if (d.kind === 'bash') assert.equal(d.command.measured, measured); });
  await settle(); assert.equal(f.cards.identities(owner)[0]!.complete, true); assert.equal(f.env.classifications.length, 0); assert.ok(stamp);
});

test('cards spaced Bash updates remain whole-command neutral even for explicit useful demand', async () => {
  const f = fixture(), owner = {}; f.use(owner, bash('a')); await settle();
  for (const [i, text] of ['ab', 'abc', 'abcd'].entries()) { f.update(owner, bash(text, i === 2, i + 2)); assert.equal(command(f, owner), text); }
  await settle(); assert.deepEqual(f.env.classifications, []); assert.equal(f.sources.stats().piSourceRecords, 0);
});

test('cards render cold/warm geometry and gap/side mapping without source work', async () => {
  const f = fixture(), owner = {}; f.use(owner, edited()); await settle();
  assert.deepEqual(f.env.classifications, ['\tx', 'a', '\ty', 'b']);
  inspect(f, owner, d => { assert.equal(d.kind, 'file'); if (d.kind !== 'file') return;
    assert.deepEqual(d.rows.map(r => r.kind), ['-', '+', 'gap', '-', '+']);
    assert.equal(d.rows[0]!.region!.text, '\tx'); assert.equal(d.rows[1]!.region!.text, '\ty');
    assert.equal(d.rows[0]!.oldSource!.byte, 0); assert.notEqual(d.rows[0]!.oldSource!.key, d.rows[3]!.oldSource!.key);
    assert.notEqual(d.rows[0]!.oldSource!.key, d.rows[1]!.nextSource!.key);
  });
  const before = [f.env.samples, f.env.classifications.length, f.sources.stats().dispatches];
  for (let i = 0; i < 100; i++) { f.cards.useful(owner, 1); inspect(f, owner, () => {}); }
  await settle(); assert.deepEqual([f.env.samples, f.env.classifications.length, f.sources.stats().dispatches], before);
});

test('file coordinates and useful demands share exact side-ordered segment identities and Unicode offsets', async () => {
  const f = fixture(), owner = {};
  const diff = '-1 #!/usr/bin/env python3\n+1 #!/usr/bin/env ruby\n 2 \t😀\n-3 \n+3 xé\n 4 tail\n  ...\n-9 名\n+9 Z\n-11 end\n+11 end2';
  assert.equal(f.update(owner, edited(diff)), true);
  let prefix: string | undefined;
  const coordinate = (value: { readonly key: string; readonly utf16: number; readonly byte: number } | undefined) => {
    if (!value) return undefined;
    const boundary = value.key.lastIndexOf(':'), current = value.key.slice(0, boundary);
    if (prefix === undefined) { prefix = current; assert.match(prefix, /^card:\d+$/u); }
    else assert.equal(current, prefix, 'all segment keys belong to the same prepared owner');
    return [Number(value.key.slice(boundary + 1)), value.utf16, value.byte];
  };
  let rows: unknown[] = [];
  inspect(f, owner, display => {
    if (display.kind !== 'file') assert.fail('expected file display');
    rows = display.rows.map(row => [row.index, row.kind, coordinate(row.oldSource), coordinate(row.nextSource)]);
  });
  assert.deepEqual(rows, [
    [0, '-', [0, 0, 0], undefined], [1, '+', undefined, [3, 0, 0]],
    [2, ' ', [0, 23, 23], [3, 20, 20]], [3, '-', [0, 27, 29], undefined],
    [4, '+', undefined, [3, 24, 26]], [5, ' ', [0, 28, 30], [3, 27, 30]],
    [6, 'gap', undefined, undefined], [7, '-', [1, 0, 0], undefined],
    [8, '+', undefined, [4, 0, 0]], [9, '-', [2, 0, 0], undefined], [10, '+', undefined, [5, 0, 0]],
  ]);
  assert.equal(f.calls.length, 0); assert.equal(f.env.classifications.length, 0, 'cold coordinates are not source demand');
  f.cards.useful(owner, 1); await settle();
  assert.deepEqual(f.env.classifications, ['#!/usr/bin/env python3\n\t😀\n\ntail', '名', 'end', '#!/usr/bin/env ruby\n\t😀\nxé\ntail', 'Z', 'end2']);
  const slots = f.cards.identities(owner);
  assert.deepEqual(slots.map(slot => slot.key), Array.from({ length: 6 }, (_value, index) => `${prefix}:${index}`));
  assert.deepEqual(slots.map(slot => slot.language), ['python', 'python', 'python', 'ruby', 'ruby', 'ruby']);
  const before = [f.env.classifications.length, f.calls.length, f.sources.stats().dispatches];
  for (let frame = 0; frame < 25; frame++) { f.cards.useful(owner, 1); inspect(f, owner, () => {}); }
  await settle(); assert.deepEqual([f.env.classifications.length, f.calls.length, f.sources.stats().dispatches], before);
});

test('cards file coordinates include omitted context and preserve tabs without measuring omitted rows', () => {
  const f = fixture(), owner = {};
  const diff = ['-1 old', '+1 new', ...Array.from({ length: 20 }, (_x, i) => ` ${i + 2} \t界${i}`), '-22 old', '+22 new'].join('\n');
  f.update(owner, edited(diff));
  inspect(f, owner, d => { if (d.kind !== 'file') assert.fail('file');
    assert.equal(d.rows.filter(r => r.kind === ' ').length, 6); assert.equal(d.rows.filter(r => r.kind === 'gap').length, 1);
    const last = d.rows.find(r => r.old === 22)!;
    // Ten single-digit and ten two-digit context suffixes precede the final change.
    assert.equal(last.oldSource!.byte, 134); assert.equal(last.oldSource!.utf16, 94);
    const next = d.rows.find(r => r.next === 22)!; assert.equal(next.nextSource!.byte, 134); assert.equal(next.nextSource!.utf16, 94);
    assert.equal(d.rows[2]!.region!.text[0], '\t');
  });
  assert.equal(f.calls.length, 0);
});

test('cards owned palette and mixed semantic segments publish atomically without Pi syntax poisoning', async () => {
  const f = fixture(true), owner = {}; f.theme(); f.use(owner, edited()); await settle();
  assert.equal(f.env.classifications.length, 0);
  const readMembers = () => f.cards.identities(owner).map(({ key, version }) => ({ key, version }))
    .sort((a, b) => a.key.localeCompare(b.key) || a.version - b.version);
  const members = readMembers();
  assert.ok(members.length > 1, 'the card has multiple semantic segments');
  const readPaint = () => {
    let origin: 'pi' | 'owned' | undefined;
    const roles: string[][] = [], spans: number[] = [];
    inspect(f, owner, (_display, paint) => {
      assert.deepEqual(readMembers(), members, 'the same source keys and versions must remain attached between replies');
      origin = paint.origin;
      for (const role of CARD_ROLES) roles.push([paint.roles[role].open, paint.roles[role].close]);
      for (const { key } of members) {
        let count = 0;
        const reader = paint.ranges(key);
        if (reader) assert.equal(reader(() => { count++; }), true);
        spans.push(count);
      }
    });
    return { origin, roles, spans };
  };
  const initial = readPaint();
  assert.deepEqual(initial.spans, members.map(() => 0), 'no semantic ranges before the first reply');
  let sawPartialSourceCompletion = false;
  for (let step = 0; step < 12; step++) {
    let answered = false;
    for (let i = 0; i < f.calls.length; i++) if (!f.calls[i]!.done) { const q = f.calls[i]!.request;
      if (q.op === 'styles.resolve') f.answerStyle(i, 77);
      else { f.answerSource(i, q.sources[0].text); }
      answered = true; await settle();
      if (f.calls.some(call => !call.done)) {
        assert.deepEqual(readPaint(), initial, 'the card must retain its paint between replies without adopting any member early');
        if (!sawPartialSourceCompletion && f.calls.some(call => !call.done && call.request.op === 'highlight')) {
          let acknowledged = false, held = false;
          for (const { key, version } of members) {
            const status = f.sources.status(key);
            if (status?.version !== version) continue;
            if (status.acknowledgedVersion === version) acknowledged = true;
            else if (status.execution === 'unsettled') held = true;
          }
          sawPartialSourceCompletion = acknowledged && held;
        }
      }
    }
    if (!answered) break;
  }
  assert.ok(sawPartialSourceCompletion, 'observed one segment acknowledged while a different segment still had a held SOURCE reply');
  inspect(f, owner, (_display, paint) => {
    assert.deepEqual(readMembers(), members, 'the final paint must cover the original source keys and versions');
    assert.equal(paint.origin, 'owned');
    for (const role of CARD_ROLES) assert.ok(paint.roles[role].open.length > 0);
    for (const { key } of members) {
      const reader = paint.ranges(key); assert.ok(reader);
      let count = 0;
      assert.equal(reader((_a, _b, style) => { count++; assert.ok(style.open.includes('77')); }), true);
      assert.ok(count);
    }
  });
  assert.equal(f.env.classifications.length, 0); f.env.poison = true;
  const samples = f.env.samples; f.update(owner, { ...edited(), revision: 2, palette: 2 }); inspect(f, owner, () => {}); assert.equal(f.env.samples, samples);
});

test('cards actual palette-only group notice is targeted and does not fake an empty source', async () => {
  const f = fixture(true), owner = {}, untouched = {}; f.theme(); f.update(owner, withFileCall(written(''),
    { name: 'edit', args: { path: 'a' }, result: {} }));
  f.update(untouched, bash('not useful')); f.cards.useful(owner, 1); await settle();
  assert.deepEqual(f.calls, [], 'an empty file has neither SOURCE text nor semantic contexts to resolve');
  f.env.invalidated.length = 0; await settle();
  assert.deepEqual(f.env.invalidated, []);
  assert.equal(f.sources.stats().sourceRecords, 0); inspect(f, owner, (_d, p) => assert.equal(p.origin, 'owned'));
});

test('cards provider metadata refresh preserves locally owned palette and ready geometry', async () => {
  const f = fixture(true), owner = {}; await themeReady(f, owner); const before = f.cards.displayStamp(owner), count = f.calls.length;
  let measured: object | undefined; inspect(f, owner, d => { if (d.kind === 'bash') measured = d.command.measured; });
  f.env.invalidated.length = 0; f.env.generation++; f.cards.metadataChanged(); await settle();
  inspect(f, owner, d => { if (d.kind === 'bash') assert.equal(d.command.measured, measured); });
  assert.equal(f.cards.displayStamp(owner), before); assert.equal(f.calls.length, count); assert.deepEqual(f.env.invalidated, []);
});

test('cards owned palette replacement reuses ready semantic styles without replaying SOURCE', async () => {
  const f = fixture(true), owner = {}; await themeReady(f, owner); const key = f.cards.identities(owner)[0]!,
    sourceCalls = f.calls.filter(c => c.request.op !== 'styles.resolve').length, styleCalls = f.calls.filter(c => c.request.op === 'styles.resolve').length,
    original = style(f, owner);
  inspect(f, owner, (_d, p) => assert.ok(p.ranges(key.key), 'prior source styles are ready'));
  f.theme('monokai-dark'); await settle();
  inspect(f, owner, (_d, p) => { assert.notEqual(p.roles.code.open, original, 'owned card roles switch to the selected local palette'); assert.ok(p.ranges(key.key)); });
  assert.equal(f.calls.filter(c => c.request.op === 'styles.resolve').length, styleCalls, 'palette rebinding reuses cached semantic styles');
  assert.equal(f.calls.filter(c => c.request.op !== 'styles.resolve').length, sourceCalls, 'palette changes never reparse SOURCE');
  assert.equal(f.env.classifications.length, 0);
});

test('cards Bash service preparation preserves timeout reminder and phase policy', () => {
  const node = { args: { description: 'desc\nline' }, expanded: false, isPartial: false, argsComplete: false,
    result: { isError: true, content: [{ type: 'text', text: 'out\n\n[command timed out]\n[exit code: 124]\n\n<system-reminder>\nreminder\n</system-reminder>' }], details: { exit_code: 124 } } };
  const prepared = bashToolReaderFixture(node).prepareService('a\tb'); assert.equal(prepared.footer, '[exit code: 124; error: command timed out]');
  assert.deepEqual(prepared.output.slice(prepared.first, prepared.last), ['out']); assert.equal(prepared.output[prepared.reminder], '<system-reminder>');
  assert.equal(prepared.description, 'desc line'); assert.equal(prepared.heading, '# Running in a b');
  assert.equal(bashToolReaderFixture({ ...node, result: { isError: true, content: [] } }).prepareService(undefined).footer, '[error: incomplete tool call]');
});

test('constructed successful Edit keeps saved diff continuity in logical-only preparation', () => {
  const input = edited(), normal = input.reader.prepareFile('full')!, logical = input.reader.prepareFile('full', true)!;
  assert.deepEqual(normal.sources.map(s => s.text), ['\tx', 'a', '\ty', 'b']); assert.deepEqual(logical.sources, []);
  assert.equal(logical.view.lines[0]!.kind === 'gap' ? '' : logical.view.lines[0]!.text, '\tx');
});

test('saved diff validation projects ten rows without measuring a much larger diff or unused write input', () => {
  const f = fixture(), owner = {};
  const source = 'VISIBLE_SOURCE\n' + 'x'.repeat(16_384) + '\nHIDDEN_SOURCE_SUFFIX';
  const diff = Array.from({ length: 1200 }, (_, i) => `+${i + 1} visible_${i + 1}`).join('\n') + '\n+1201 HIDDEN_DIFF_SUFFIX';
  const original = Intl.Segmenter.prototype.segment; let hiddenMeasurements = 0;
  Intl.Segmenter.prototype.segment = function(value: string) {
    if (/HIDDEN_|VISIBLE_SOURCE|visible_11\b/.test(value)) hiddenMeasurements++;
    return original.call(this, value);
  };
  try {
    const input = withFileCall({ ...written(source), viewMode: 'preview' as const },
      { name: 'write', args: { path: 'a.ts', content: source }, result: { details: { diff } } });
    assert.equal(f.update(owner, input), true);
    inspect(f, owner, display => {
      assert.equal(display.kind, 'file'); if (display.kind !== 'file') return;
      assert.equal(display.preview, true); assert.equal(display.omitted, true); assert.ok(display.rows.length <= 10);
      assert.ok(display.rows.some(row => row.region?.text.includes('visible_1')));
      assert.ok(display.rows.every(row => !row.region?.text.includes('HIDDEN')));
    });
    assert.equal(hiddenMeasurements, 0);
    assert.equal(f.calls.length, 0, 'display preparation alone does not dispatch source work');
  } finally { Intl.Segmenter.prototype.segment = original; f.cards.dispose(); }
});

test('cards warm resize readers do zero normalization measurement sampling compilation classifier or RPC', async () => {
  const f = fixture(), owner = {}, marker = 'normalization\tmarker';
  let normalizations = 0, measurements = 0, compilations = 0;
  const replace = String.prototype.replace, segment = Intl.Segmenter.prototype.segment, freeze = Object.freeze;
  String.prototype.replace = function(search: any, replacement: any) { if (String(this) === marker && search instanceof RegExp && search.source === '\\r\\n?') normalizations++; return replace.call(this, search, replacement); };
  Intl.Segmenter.prototype.segment = function(input: string) { if (input === marker) measurements++; return segment.call(this, input); };
  Object.freeze = ((value: any) => { if (typeof value?.open === 'string' && typeof value?.close === 'string') compilations++; return freeze(value); }) as typeof Object.freeze;
  try {
    f.update(owner, bash(marker)); assert.ok(normalizations > 0); assert.ok(measurements > 0); assert.ok(compilations > 0);
    const before = [normalizations, measurements, compilations, f.env.samples, f.env.classifications.length, f.calls.length];
    for (const width of [12, 60, 100, 12]) for (let i = 0; i < 25; i++) inspect(f, owner, (d, p) => {
      if (d.kind !== 'bash') assert.fail('bash');
      const funding = f.sources.geometryFunding()!, layout = reflow(d.command.measured, { mode: 'bash', width }, funding.grant)!;
      const plain: FlatRangeReader = () => true;
      const painted = paintFlat(d.command.text, d.command.measured, layout, plain, p.roles.title, p.roles.prompt, 0, funding.budget, funding.grant)!;
      assert.ok(painted); painted.dispose(); layout.dispose();
    });
    assert.deepEqual([normalizations, measurements, compilations, f.env.samples, f.env.classifications.length, f.calls.length], before);
    const input = withBashCall({ ...bash(marker), revision: 2, serviceRevision: 2 },
      { args: {}, expanded: false, isPartial: true, result: { content: [{ type: 'text', text: 'output only' }] } });
    f.update(owner, input); assert.deepEqual([normalizations, measurements], before.slice(0, 2));
    console.log(JSON.stringify({ warmReader: { frames: 100, newNormalizations: 0, newCommandMeasurements: 0, newCompilations: 0, newSamples: 0, newClassifiers: 0, newRPC: 0 } }));
  } finally { String.prototype.replace = replace; Intl.Segmenter.prototype.segment = segment; Object.freeze = freeze; }
});

test('cards 100 owned-palette choices publish locally without helper work or historical store accumulation', async () => {
  const f = fixture(true), owner = {}; await themeReady(f, owner); const initialCalls = f.calls.length;
  const baselineStats = f.sources.stats().retention, baselineRetainedBytes = baselineStats.retainedBytes;
  assert.equal(f.env.paletteInputBytes.length, 1, 'the starting presentation owns one palette-input lease');
  const initialPaletteInputBytes = f.env.paletteInputBytes[0]!;
  const nonPaletteBaselineBytes = baselineRetainedBytes - initialPaletteInputBytes, baselineEntries = baselineStats.entries;
  const selectionIdentity = (id: string) => { const palette = resolveTheme(palettePreference(id)).effective;
    return `theme:${palette.id}:${palette.fingerprint}:truecolor`; };
  const initialSelection = selectionIdentity('gruvbox-dark');
  const roleLiteralCount = (id: string) => new Set(Object.values(sampleOwnedPalette(id, 'truecolor').roles).map(style => JSON.stringify(style))).size;
  const initialRoleLiterals = roleLiteralCount('gruvbox-dark');
  let maxPaletteInputBytes = initialPaletteInputBytes, peakSettledBytes = baselineRetainedBytes;
  assert.ok(nonPaletteBaselineBytes >= 0 && maxPaletteInputBytes > 0, 'the live owner holds exactly one selected palette input');
  let selected = 'gruvbox-dark';
  for (let i = 2; i <= 101; i++) {
    selected = THEME_CATALOGUE[(i - 2) % THEME_CATALOGUE.length]!.id; f.theme(selected); await settle();
    const stats = f.sources.stats(); assert.equal(stats.unsettledJobs, 0);
    assert.equal(stats.retention.entries, baselineEntries, 'replacing one selection does not accumulate historical semantic entries');
    maxPaletteInputBytes = Math.max(maxPaletteInputBytes, ...f.env.paletteInputBytes);
    peakSettledBytes = Math.max(peakSettledBytes, stats.retention.retainedBytes);
    const currentPaletteInputBytes = f.env.paletteInputBytes.at(-1)!;
    const selection = selectionIdentity(selected), identityDelta = selection.length - initialSelection.length;
    const selectionBytesDelta = 2 * identityDelta, displayIdentityBytesDelta = 2 * baselineEntries * identityDelta;
    const roleLiteralBytesDelta = 256 * baselineEntries * (roleLiteralCount(selected) - initialRoleLiterals);
    const allowedBytes = nonPaletteBaselineBytes + currentPaletteInputBytes + selectionBytesDelta + displayIdentityBytesDelta + roleLiteralBytesDelta;
    assert.ok(stats.retention.retainedBytes <= allowedBytes,
      `settled palette ${i - 1}: retained=${stats.retention.retainedBytes}, allowed=${allowedBytes}, input=${currentPaletteInputBytes}, selectionDelta=${selectionBytesDelta}, displayDelta=${displayIdentityBytesDelta}, roleLiteralDelta=${roleLiteralBytesDelta}`);
  }
  assert.equal(style(f, owner), sampleOwnedPalette(selected, 'truecolor').compiledRoles.code.open);
  assert.equal(f.calls.length, initialCalls, 'local palette changes do not use the helper');
  console.log(JSON.stringify({ ownedPaletteChurn: { choices: 100, liveOwners: 1, nonPaletteBaselineBytes,
    peakSettledBytes, initialPaletteInputBytes, maxPaletteInputBytes } }));
});

test('cards warm owned-palette reads reuse one selected asset and render without further preparation', async () => {
  const f = fixture(true), first = {}, second = {}, observed = observePaletteInput('gruvbox-dark');
  try {
    await themeReady(f, first);
    inspect(f, first, (_display, paint) => assert.equal(paint.origin, 'owned'));
    const cold = observed.snapshot();
    assert.equal(cold.opens, 1); assert.ok(cold.reads > 0); assert.equal(cold.ownerLookups, 1);

    f.use(second, bash('second owner\n', true)); await settle();
    for (let i = 0; i < f.calls.length; i++) if (!f.calls[i]!.done) {
      if (f.calls[i]!.request.op === 'styles.resolve') f.answerStyle(i);
      else f.answerSource(i, f.calls[i]!.request.sources?.[0]?.text ?? 'second owner\n');
      await settle();
    }
    inspect(f, second, (_display, paint) => assert.equal(paint.origin, 'owned'));
    const shared = observed.snapshot();
    assert.equal(shared.opens, cold.opens); assert.equal(shared.reads, cold.reads);
    assert.equal(shared.ownerLookups, cold.ownerLookups + 1, 'the second live owner acquires the same cached palette store');
    assert.equal(f.sources.stats().unsettledJobs, 0);

    const ownerLookups = shared.ownerLookups, acquisitions = f.env.acquisitions, calls = f.calls.length;
    const dispatches = f.sources.stats().dispatches, paletteInputBytes = [...f.env.paletteInputBytes];
    const preparations = [...f.env.preparations], unsettled = f.sources.stats().unsettledJobs;
    const renderOwnedCard = (owner: Owner) => { inspect(f, owner, () => {}); f.cards.useful(owner, owner.input!.revision); };
    for (let i = 0; i < 20; i++) { renderOwnedCard(first); renderOwnedCard(second); }
    await settle();
    assert.deepEqual(observed.snapshot(), shared, 'warm visit/useful renders do not reopen, reread or prepare the owned asset');
    assert.equal(observed.snapshot().ownerLookups, ownerLookups);
    assert.equal(f.env.acquisitions, acquisitions); assert.deepEqual(f.env.paletteInputBytes, paletteInputBytes);
    assert.equal(f.calls.length, calls); assert.equal(f.sources.stats().dispatches, dispatches);
    assert.deepEqual(f.env.preparations, preparations, 'warm renders do not add card-preparation receipts');
    assert.equal(f.sources.stats().unsettledJobs, unsettled);
  } finally { observed.restore(); }
});

test('cards local palette selection does not create preview requests or replay SOURCE', async () => {
  const f = fixture(true), owner = {}; await themeReady(f, owner); const before = f.calls.length, identity = f.cards.identities(owner)[0]!;
  f.theme('monokai-dark'); await settle();
  inspect(f, owner, (_d, p) => { assert.equal(p.origin, 'owned'); assert.equal(p.roles.code.open, sampleOwnedPalette('monokai-dark', 'truecolor').compiledRoles.code.open); });
  assert.equal(f.calls.length, before); const next = f.cards.identities(owner)[0]!;
  assert.deepEqual({ key: next.key, version: next.version, language: next.language, complete: next.complete },
    { key: identity.key, version: identity.version, language: identity.language, complete: identity.complete });
  assert.notEqual(next.palette, identity.palette, 'palette selection advances only local presentation identity');
});

test('cards palette-only updates preserve logical file geometry and source identities', async () => {
  const f = fixture(), owner = {}; f.use(owner, written('x')); await settle(); let measured: object | undefined;
  inspect(f, owner, d => { if (d.kind === 'file') measured = d.rows[0]!.region!.measured; }); const identity = f.cards.identities(owner)[0]!;
  f.update(owner, { ...written('x'), revision: 2, palette: 2 }); f.cards.useful(owner, 2); await settle();
  inspect(f, owner, d => { if (d.kind === 'file') assert.equal(d.rows[0]!.region!.measured, measured); });
  assert.equal(f.cards.identities(owner)[0]!.version, identity.version); assert.equal(f.cards.identities(owner)[0]!.key, identity.key);
});

test('cards changed Pi palette refreshes paint and classifies once while preserving source identity and measured geometry', async () => {
  const source = 'const x = 1; // palette', f = fixture(), owner = {};
  f.use(owner, written(source)); await settle();
  assert.deepEqual(f.env.classifications, [source]);
  const [before] = f.cards.identities(owner), beforeInk = style(f, owner);
  assert.ok(before && beforeInk);
  let measured: object | undefined;
  inspect(f, owner, d => { if (d.kind === 'file') measured = d.rows[0]!.region!.measured; });
  assert.ok(measured);
  const palette = f.piTheme('light'); f.update(owner, { ...written(source), revision: 2, palette });
  f.cards.useful(owner, 2); await settle();
  assert.deepEqual(f.env.classifications, [source, source]);
  const [after] = f.cards.identities(owner);
  assert.ok(after);
  assert.notEqual(palette, before.palette);
  assert.equal(after.palette, palette);
  const ink = style(f, owner);
  assert.notEqual(ink, beforeInk);
  assert.deepEqual([after.key, after.version], [before.key, before.version]);
  inspect(f, owner, d => { assert.equal(d.kind, 'file'); assert.equal(d.rows[0]!.region!.measured, measured); });
  for (let i = 0; i < 100; i++) f.cards.useful(owner, 2); await settle(); assert.equal(f.env.classifications.length, 2); assert.equal(f.calls.length, 0);
  const cells = await hostCells([`${ink}x\x1b[0m`, `${f.sampled.getFgAnsi('toolOutput')}x\x1b[0m`]);
  const actual = cells[0]![0]!, expected = cells[1]![0]!;
  assert.deepEqual([actual.fg, actual.fgMode], [expected.fg, expected.fgMode], 'new neutral paint uses the replacement Pi foreground');
});

for (const kind of ['bash', 'file'] as const) test(`cards every warm ${kind} owner recolors newest first without SOURCE replay`, async () => {
  const f = fixture(true), owners = [{}, {}, {}]; f.theme();
  owners.forEach((o, i) => f.use(o, kind === 'bash' ? bash(`x${i}`, true) : written(`x${i}`))); await settle();
  for (let round = 0; round < 20; round++) { const pending = f.calls.map((c, i) => ({ c, i })).filter(x => !x.c.done); if (!pending.length) break;
    for (const { c, i } of pending) { if (c.request.op === 'styles.resolve') f.answerStyle(i); else f.answerSource(i, c.request.sources[0].text); } await settle(); }
  const before = f.calls.filter(c => c.request.op !== 'styles.resolve').length; f.env.invalidated.length = 0;
  f.theme('gruvbox-light'); await settle();
  for (let i = 0; i < f.calls.length; i++) if (!f.calls[i]!.done && f.calls[i]!.request.op === 'styles.resolve') { f.answerStyle(i, 44); await settle(); }
  assert.equal(f.calls.filter(c => c.request.op !== 'styles.resolve').length, before);
  for (const o of owners) assert.equal(style(f, o), sampleOwnedPalette('gruvbox-light', 'truecolor').compiledRoles.code.open);
});

test('cards owned palette change then Follow Pi replaces roles locally without SOURCE replay', async () => {
  const f = fixture(true), owner = {}; await themeReady(f, owner); const sources = f.calls.filter(c => c.request.op !== 'styles.resolve').length, before = f.calls.length;
  f.theme('gruvbox-light'); await settle(); const owned = style(f, owner);
  f.env.selected = { kind: 'pi', variant: 'dark' }; f.piTheme('system'); await settle();
  inspect(f, owner, (_d, p) => { assert.equal(p.origin, 'pi'); assert.notEqual(p.roles.code.open, owned); });
  assert.equal(f.calls.length, before); assert.equal(f.calls.filter(c => c.request.op !== 'styles.resolve').length, sources);
});

test('cards helper loss preserves the selected owned palette and cached source without Pi classification', async () => {
  const f = fixture(true), owner = {}; f.theme(); f.use(owner, written('x')); await settle();
  for (let round = 0; round < 10; round++) { const pending = f.calls.map((c, i) => ({ c, i })).filter(x => !x.c.done); if (!pending.length) break;
    for (const { c, i } of pending) { if (c.request.op === 'styles.resolve') f.answerStyle(i, 55); else f.answerSource(i, c.request.sources[0].text); } await settle(); }
  const before = style(f, owner); f.env.ready = false; f.theme('gruvbox-light'); await settle();
  assert.notEqual(style(f, owner), before, 'local palette selection remains effective without the helper');
  assert.equal(f.env.classifications.length, 0);
});

test('cards palette acquisition reentrant removal releases the returned funded lease and cannot publish', async () => {
  const f = fixture(), owner = {}, original = f.paletteInputs.prepare.bind(f.paletteInputs);
  f.paletteInputs.prepare = (...args) => { const lease = original(...args); f.cards.remove(owner); return lease; };
  assert.equal(f.update(owner, bash('reentrant')), false); assert.deepEqual(f.cards.identities(owner), []);
  assert.equal(f.cards.visit(owner, () => assert.fail('removed owner')), false);
  f.sources.setStyleSelection(undefined); await settle(); assert.equal(f.sources.stats().retention.retainedBytes, 0);
});

test('cards prepared Bash service measurements use explicit roles and original output coordinates', () => {
  const f = fixture(), owner = {}, input = withBashCall(bash('echo x', true),
    { args: { command: 'echo x', description: 'desc\nline' }, expanded: false, isPartial: false,
      result: { isError: true, details: { exit_code: 124 }, content: [
        { type: 'text', text: 'out\n\n[command timed out]\n[exit code: 124]\n\n<system-reminder>\nnote\n</system-reminder>' }] } });
  f.update(owner, { ...input, directory: 'a\tb' }); inspect(f, owner, d => { if (d.kind !== 'bash') assert.fail('bash');
    assert.equal(d.regions.description!.text, '# desc line'); assert.equal(d.regions.heading!.text, '# Running in a b');
    assert.equal(d.regions.output[0]!.text, 'out'); assert.equal(d.regions.output[2], undefined); assert.equal(d.regions.output[3], undefined);
    assert.equal(d.regions.output[d.service.reminder]!.text, '<system-reminder>'); assert.ok(d.regions.footer!.text.includes('command timed out'));
  });
});

test('cards file service diagnostics and notes are prepared while cwd updates reuse source measurements', () => {
  const f = fixture(), owner = {}, input = withFileCall(written('x'), { name: 'write', args: { path: 'a.ts', content: 'x' },
    result: { details: { noOp: true, diagnostics: [{ severity: 'error', line: 3, message: 'bad\n\tmessage\x1b[31m' }, { severity: 'warning', message: 'ignored' }] } } });
  f.update(owner, input); let measured: object | undefined;
  inspect(f, owner, d => { if (d.kind !== 'file') assert.fail('file'); measured = d.rows[0]!.region!.measured;
    assert.equal(d.note!.text, 'No changes.'); assert.equal(d.diagnostics[0]!.text, 'Error [3]: bad message'); assert.equal(d.diagnostics.length, 1); assert.equal(d.error, false); });
  f.update(owner, { ...input, revision: 2, serviceRevision: 2, cwd: '/different' });
  inspect(f, owner, d => { if (d.kind === 'file') assert.equal(d.rows[0]!.region!.measured, measured); });
  assert.equal(f.calls.length, 0); assert.equal(f.env.classifications.length, 0);
});

test('diagnostic-only FILE update keeps paid source rows and releases only the displaced diagnostic', async t => {
  const f = fixture(), control = fixture(), owner = {}, reference = {};
  const text = 'const unchanged = 1;', path = 'diagnostic-descriptor-probe.ts';
  const input = (message: string, revision: number, content = text, sourceRevision = 1) => ({
    ...fileInput({ name: 'write', args: { path, content }, result: { details: { diagnostics: [{ severity: 'error', line: 1, message }] } } }, revision), sourceRevision,
  });
  const original = input('FIRST_DIAGNOSTIC', 1), latest = input('FINAL_DIAGNOSTIC', 2);
  f.use(owner, original); control.use(reference, latest); await settle();
  const before = [f.calls.length, f.env.classifications.length, f.env.acquisitions], identity = f.cards.identities(owner)[0]!;
  let row: MeasuredText | undefined, retired: MeasuredText | undefined, role: string | undefined;
  inspect(f, owner, (display, paint) => {
    if (display.kind !== 'file') assert.fail('file');
    row = display.rows[0]?.region?.measured; retired = display.diagnostics[0]?.measured;
    role = paint.roles.code.open;
    assert.ok(paint.ranges(identity.key), 'positive current source range before the service change');
  });
  assert.equal(row?.isValid, true); assert.equal(retired?.isValid, true); assert.ok(role);
  const estimates: number[] = [], grants: number[] = [], realEstimate = latest.reader.estimateBytes;
  latest.reader = { ...latest.reader, estimateBytes(context) {
    const bytes = realEstimate.call(latest.reader, context); estimates.push(bytes); return bytes;
  } };
  const descriptorBytes = realEstimate.call(latest.reader, { mode: 'full', language: latest.reader.language() });
  const funding = f.sources.geometryFunding.bind(f.sources);
  t.mock.method(f.sources, 'geometryFunding', (...args: Parameters<typeof funding>) => {
    const current = funding(...args);
    return current && { budget: current.budget, grant(bytes: number) { grants.push(bytes); return current.grant(bytes); } };
  });
  f.use(owner, latest); await settle();
  assert.equal(estimates.length, 0); assert.ok(grants.length > 0, 'the new diagnostic measurement is legitimately funded');
  assert.equal(grants.filter(bytes => bytes === descriptorBytes).length, 0, 'no temporary descriptor grant on service-only replacement');
  assert.equal(retired?.isValid, false); assert.equal(row?.isValid, true);
  inspect(f, owner, (display, paint) => {
    if (display.kind !== 'file') assert.fail('file');
    assert.equal(display.rows[0]?.region?.measured === row, true);
    assert.equal(display.diagnostics[0]?.measured.isValid, true);
    assert.equal(display.diagnostics[0]?.text, 'Error [1]: FINAL_DIAGNOSTIC');
    assert.equal(paint.roles.code.open, role); assert.ok(paint.ranges(identity.key));
  });
  assert.deepEqual(f.cards.identities(owner), [identity]);
  assert.deepEqual([f.calls.length, f.env.classifications.length, f.env.acquisitions], before);
  assert.deepEqual(funding()!.budget.stats(), control.sources.geometryFunding()!.budget.stats());
  const changed = input('FINAL_DIAGNOSTIC', 3, 'const changed = 2;', 2);
  const changedEstimate = changed.reader.estimateBytes({ mode: 'full', language: changed.reader.language() });
  grants.length = 0;
  assert.equal(f.update(owner, changed), true);
  assert.equal(grants[0], changedEstimate, 'matched source change requests its actual descriptor estimate first');
  f.cards.remove(owner); control.cards.remove(reference);
  assert.deepEqual(funding()!.budget.stats(), control.sources.geometryFunding()!.budget.stats());
});

test('an unsupported FILE with new diagnostics still requests a descriptor before reading', t => {
  const f = fixture(), owner = {}, input = (message: string, revision: number) => {
    const offered = fileInput({ name: 'edit', args: { path: 'unsupported.ts' },
      result: { details: { diagnostics: [{ severity: 'error', message }] } } }, revision);
    return { ...offered, reader: { ...offered.reader, prepareFile: () => undefined }, sourceRevision: 1 };
  };
  assert.equal(f.update(owner, input('PRIOR_DIAGNOSTIC', 1)), true);
  assert.equal(f.cards.filePreparationOutcome(owner), 'unsupported');
  const next = input('REPLACEMENT_DIAGNOSTIC', 2), prepare = next.reader.prepareFile;
  let decoded = 0;
  next.reader = { ...next.reader, prepareFile(...args) { decoded++; return prepare.apply(this, args); } };
  const descriptorBytes = next.reader.estimateBytes({ mode: 'full', language: next.reader.language() });
  const funding = f.sources.geometryFunding.bind(f.sources), grants: number[] = [];
  let deny = true;
  t.mock.method(f.sources, 'geometryFunding', (...args: Parameters<typeof funding>) => {
    const current = funding(...args);
    return current && { budget: current.budget, grant(bytes: number) {
      grants.push(bytes); return deny && bytes === descriptorBytes ? undefined : current.grant(bytes);
    } };
  });
  assert.equal(f.update(owner, next), false); assert.deepEqual(grants, [descriptorBytes]); assert.equal(decoded, 0);
  inspect(f, owner, display => { if (display.kind !== 'file') assert.fail('file'); assert.match(display.diagnostics[0]!.text, /PRIOR_DIAGNOSTIC/u); });
  deny = false;
  assert.equal(f.update(owner, next), true); assert.equal(decoded, 1);
  inspect(f, owner, display => { if (display.kind !== 'file') assert.fail('file'); assert.match(display.diagnostics[0]!.text, /REPLACEMENT_DIAGNOSTIC/u); });
});

test('cards denied replacement palette input retains the prior complete paint until funding recovers', async () => {
  const f = fixture(true), owner = {}; await themeReady(f, owner); const before = style(f, owner), key = f.cards.identities(owner)[0]!.key;
  const funding = f.sources.geometryFunding.bind(f.sources), stamp = f.cards.displayStamp(owner);
  f.sources.geometryFunding = group => { const original = funding(group); return original && { budget: original.budget, grant: bytes => bytes > 4096 ? undefined : original.grant(bytes) }; };
  f.theme('gruvbox-light'); await settle();
  inspect(f, owner, (_d, p) => { assert.equal(p.origin, 'owned'); assert.equal(p.roles.code.open, before); assert.ok(p.ranges(key), 'old semantic ranges stay paired with the retained palette'); });
  assert.equal(f.cards.displayStamp(owner), stamp); assert.equal(f.env.classifications.length, 0);
  f.sources.geometryFunding = funding; f.update(owner, { ...bash('x\n', true), revision: 3 }); f.cards.useful(owner, 3); await settle();
  inspect(f, owner, (_d, p) => assert.equal(p.roles.code.open, sampleOwnedPalette('gruvbox-light', 'truecolor').compiledRoles.code.open));
});

for (const refusal of ['palette', 'table'] as const) test(`terminal mode stays old while ${refusal} replacement funding is denied`, async t => {
  const f = fixture(), owner = {}, id = 'catppuccin-dark';
  f.theme(id); f.use(owner, written('const unchanged_mode = 1;')); await settle();
  const identity = f.cards.identities(owner)[0]!, before = [f.calls.length, f.env.classifications.length];
  let row: MeasuredText | undefined, rgb = '';
  inspect(f, owner, (display, paint) => {
    if (display.kind !== 'file') assert.fail('file');
    row = display.rows[0]?.region?.measured; rgb = paint.roles.code.open;
    assert.equal(paint.mode, 'truecolor'); assert.match(rgb, /;2;/u);
  });
  assert.ok(row?.isValid);
  const funding = f.sources.geometryFunding.bind(f.sources);
  let active = true, denied = 0;
  const beforePalette = f.env.paletteInputBytes.length;
  const deniedAllocation = refusal === 'palette' ? 128 * 1024 : paintGrantProbe(f, owner).bytes;
  t.mock.method(f.sources, 'geometryFunding', (...args: Parameters<typeof funding>) => {
    const current = funding(...args);
    return current && { budget: current.budget, grant(bytes: number) {
      if (active && bytes === deniedAllocation) { denied++; return undefined; }
      return current.grant(bytes);
    } };
  });
  const next = { ...written('const unchanged_mode = 1;'), revision: 2, mode: '256color' as const };
  assert.equal(f.update(owner, next), true);
  assert.ok(denied > 0); assert.equal(f.env.paletteInputBytes.length > beforePalette, refusal === 'table');
  inspect(f, owner, (display, paint) => {
    if (display.kind !== 'file') assert.fail('file');
    assert.equal(display.rows[0]?.region?.measured === row, true);
    assert.equal(paint.mode, 'truecolor'); assert.equal(paint.roles.code.open, rgb);
  });
  active = false;
  assert.equal(f.update(owner, { ...next, revision: 3 }), true);
  inspect(f, owner, (display, paint) => {
    if (display.kind !== 'file') assert.fail('file');
    assert.equal(display.rows[0]?.region?.measured === row, true);
    assert.equal(paint.mode, '256color'); assert.match(paint.roles.code.open, /;5;/u);
    assert.equal(paint.roles.code.open, sampleOwnedPalette(id, '256color').compiledRoles.code.open);
  });
  assert.deepEqual(f.cards.identities(owner), [identity]); assert.deepEqual([f.calls.length, f.env.classifications.length], before);
  const warm = [f.env.acquisitions, f.env.samples, f.calls.length, f.env.classifications.length];
  for (let i = 0; i < 3; i++) inspect(f, owner, () => {});
  assert.deepEqual([f.env.acquisitions, f.env.samples, f.calls.length, f.env.classifications.length], warm);
});

test('performance readiness rejects retained FILE colors after a new-mode paint grant is denied', async t => {
  const f = fixture(), owner = {}, id = 'catppuccin-dark';
  f.env.enabled = false; f.sources.setEnabled(false); f.theme(id);
  const initial = written('const unchanged_mode = 1;');
  f.use(owner, initial); assert.equal(await f.sources.whenSettled(), true);
  inspect(f, owner, (_display, paint) => {
    assert.equal(paint.mode, 'truecolor'); assert.match(paint.roles.code.open, /;2;/u);
  });
  assert.equal(f.cards.identities(owner).length, 1);
  assert.equal(preparedCardReady(f.cards, owner), true);

  const funding = f.sources.geometryFunding.bind(f.sources);
  const tableBytes = paintGrantProbe(f, owner).bytes;
  let deny = true, refused = 0;
  t.mock.method(f.sources, 'geometryFunding', (...args: Parameters<typeof funding>) => {
    const current = funding(...args);
    return current && { budget: current.budget, grant(bytes: number) {
      if (deny && bytes === tableBytes) { refused++; return undefined; }
      return current.grant(bytes);
    } };
  });
  const next = { ...initial, revision: 2, mode: '256color' as const };
  f.use(owner, next); assert.equal(await f.sources.whenSettled(), true);
  assert.ok(refused > 0);
  inspect(f, owner, (_display, paint) => {
    assert.equal(paint.mode, 'truecolor'); assert.match(paint.roles.code.open, /;2;/u);
  });
  assert.equal(preparedCardReady(f.cards, owner), false, 'valid old colors do not certify readiness for the requested mode');

  deny = false;
  f.use(owner, { ...next, revision: 3 }); assert.equal(await f.sources.whenSettled(), true);
  inspect(f, owner, (_display, paint) => {
    assert.equal(paint.mode, '256color'); assert.match(paint.roles.code.open, /;5;/u);
  });
  assert.equal(preparedCardReady(f.cards, owner), true);
  assert.deepEqual([f.calls.length, f.env.classifications.length], [0, 0]);
});

test('paint replacement keeps its predecessor paid until a suspended compile unwinds', t => {
  const f = fixture(), owner = {};
  f.theme('catppuccin-dark'); assert.equal(f.update(owner, written('original paint')), true);
  const state = () => (Reflect.get(f.cards, 'states') as WeakMap<object, { paint?: { charge: DataCharge } }>).get(owner);
  const original = state()?.paint?.charge;
  assert.ok(original instanceof DataCharge && original.bytes > 0);
  const funding = f.sources.geometryFunding.bind(f.sources);
  let reentered = 0, pinned = false;
  t.mock.method(f.sources, 'geometryFunding', (...args: Parameters<typeof funding>) => {
    const current = funding(...args);
    return current && { budget: current.budget, grant(bytes: number) {
      if (bytes === 4096 && reentered === 0) {
        reentered++;
        assert.equal(state()?.paint?.charge === original, true);
        assert.equal(f.update(owner, written('nested paint', 3)), true);
        const replacement = state()?.paint?.charge;
        assert.ok(replacement instanceof DataCharge && replacement.bytes > 0);
        assert.equal(replacement === original, false);
        original.retain().release(); pinned = true;
      }
      return current.grant(bytes);
    } };
  });
  f.update(owner, { ...written('original paint'), revision: 2, mode: '256color' });
  assert.equal(reentered, 1); assert.equal(pinned, true);
  assert.throws(() => original.retain(), /released data charge/u);
  inspect(f, owner, (display, paint) => {
    if (display.kind !== 'file') assert.fail('file');
    assert.equal(display.rows[0]?.region?.text, 'nested paint'); assert.equal(paint.mode, 'truecolor');
  });
});

for (const native of [false, true]) test(`review F1: changed file never borrows previous ranges before preparation, ownedPalette=${native}`, async () => {
  const f = fixture(native), owner = {}; if (native) f.theme();
  f.use(owner, written('const previous = 1')); await settle();
  if (native) for (let round = 0; round < 8; round++) {
    const pending = f.calls.map((c, i) => ({ c, i })).filter(x => !x.c.done); if (!pending.length) break;
    for (const { c, i } of pending) { if (c.request.op === 'styles.resolve') f.answerStyle(i); else f.answerSource(i, c.request.sources[0].text); }
    await settle();
  }
  const key = f.cards.identities(owner)[0]!.key, oldGeneration = f.sources.status(key)?.generation;
  inspect(f, owner, (_d, p) => assert.ok(p.ranges(key), 'positive ready old-source control'));
  const calls = f.calls.length, classifications = f.env.classifications.length;
  if (native) {
    f.env.ready = false; f.cards.metadataChanged();
    inspect(f, owner, (_d, p) => assert.ok(p.ranges(key), 'provider loss alone preserves unchanged file colors'));
  }
  assert.equal(f.update(owner, written('x', 2)), true);
  inspect(f, owner, (d, p) => {
    if (d.kind !== 'file') assert.fail('file'); assert.equal(d.rows[0]!.region!.text, 'x');
    assert.equal(p.ranges(d.rows[0]!.nextSource!.key), undefined, 'new text must be neutral before current-source proof');
    assert.equal(p.basis(key, () => assert.fail('previous file is not a historical Bash basis')), false);
    assert.equal(p.origin, native ? 'owned' : 'pi'); assert.deepEqual(Object.keys(p.roles), CARD_ROLES);
  });
  assert.equal(f.calls.length, calls); assert.equal(f.env.classifications.length, classifications);
  f.cards.useful(owner, 2); await settle();
  if (!native) { assert.equal(f.env.classifications.length, classifications + 1); inspect(f, owner, (_d, p) => assert.ok(p.ranges(key))); }
  else {
    assert.equal(f.sources.borrowSource(key)?.version, 2, 'useful offline preparation admits current SOURCE before readiness');
    assert.equal(f.sources.borrowSource(key)?.text, 'x');
    assert.equal(typeof oldGeneration, 'number');
    assert.notEqual(f.sources.status(key)?.generation, oldGeneration, 'an incompatible FILE has a new admitted generation');
    assert.equal(f.sources.stats().retention.entries, 1, 'only the current admitted FILE generation remains retained');
    assert.equal(f.sources.displayBasis(key), undefined, 'incompatible FILE admission retires its old canonical source basis');
    assert.equal(f.sources.displayStamp(key), 0);
    inspect(f, owner, (d, p) => {
      if (d.kind !== 'file') assert.fail('file'); assert.equal(d.rows[0]!.region!.text, 'x');
      assert.equal(p.origin, 'owned'); assert.deepEqual(Object.keys(p.roles), CARD_ROLES);
      assert.equal(p.ranges(key), undefined, 'new demand metadata cannot make the previous FILE ranges compatible');
      assert.equal(p.basis(key, () => assert.fail('deferred offline preparation cannot publish the old file text')), false);
    });
    assert.equal(f.calls.length, calls); assert.equal(f.env.classifications.length, classifications);
  }
});

for (const otherOwner of [false, true]) test(`review F2: rejected owned-palette selection retries at a cold update after real funding recovery, otherOwner=${otherOwner}`, async () => {
  const f = fixture(true), owner = {};
  f.update(owner, bash('selection', true));
  const budget = f.sources.geometryFunding()!.budget, select = f.sources.setStyleSelection.bind(f.sources);
  let pressure: ReturnType<typeof budget.reserve>, refuse = true;
  const accepted: boolean[] = [];
  f.sources.setStyleSelection = input => {
    if (input?.palette.startsWith('theme:')) {
      if (refuse && !pressure) { const usage = budget.stats(); pressure = budget.reserve(usage.limit - usage.retainedBytes - usage.outstandingPeakBytes); assert.ok(pressure); }
      const result = select(input); accepted.push(result); return result;
    }
    return select(input);
  };
  try {
    f.theme(); f.update(owner, { ...bash('selection', true), revision: 2 });
    assert.deepEqual(accepted, [false], 'actual controller admission must refuse with its existing budget');
    pressure!.close(); pressure = undefined; refuse = false;
    const current = otherOwner ? {} : owner;
    assert.equal(f.update(current, { ...bash('selection', true), revision: 3 }), true);
    assert.deepEqual(accepted, [false, true], 'a refusal cannot be memoized as installed');
    f.cards.useful(current, 3); await settle();
    const source = f.calls.findIndex(c => c.request.op !== 'styles.resolve'); assert.ok(source >= 0); f.answerSource(source, 'selection'); await settle();
    const styleRequest = f.calls.find(c => c.request.op === 'styles.resolve')?.request;
    assert.ok(styleRequest); assert.equal(styleRequest.rules.revision, 2);
    assert.ok(styleRequest.rules.rules.every((rule: { context: unknown }) => rule.context !== undefined));
  } finally { pressure?.close(); f.sources.setStyleSelection = select; }
});

for (const kind of ['bash', 'file'] as const) test(`review F3: prepared ${kind} containers reject mutation without freezing opaque handles`, () => {
  const f = fixture(), owner = {}, input = kind === 'bash'
    ? withBashCall(bash('echo x'), { args: {}, expanded: false, isPartial: false, result: { content: [{ type: 'text', text: 'out' }] } })
    : edited();
  f.update(owner, input); let checkAgain: (() => void) | undefined;
  inspect(f, owner, (d, p) => {
    assert.equal(Reflect.set(p.roles, 'code', p.roles.title), false, 'role table is immutable');
    if (d.kind === 'bash') {
      const service = d.service, regions = d.regions;
      checkAgain = () => { assert.throws(() => Array.prototype.pop.call(service.output), TypeError); assert.equal(Reflect.set(service, 'footer', 'forged'), false); };
      checkAgain(); assert.equal(Reflect.set(regions, 'footer', undefined), false);
      assert.throws(() => Array.prototype.pop.call(regions.output), TypeError);
      assert.equal(Reflect.set(d.command, 'text', 'forged'), false);
      assert.ok(d.command.measured.glyphCount > 0, 'opaque geometry handles remain usable');
    } else {
      assert.throws(() => Array.prototype.pop.call(d.rows), TypeError); assert.throws(() => Array.prototype.push.call(d.diagnostics, d.heading), TypeError);
      const row = d.rows.find(r => r.kind === '-')!;
      assert.equal(Reflect.set(row, 'index', -1), false); assert.equal(Reflect.set(row.oldSource!, 'byte', 42), false);
      assert.equal(Reflect.set(row.region!, 'text', 'forged'), false);
    }
  });
  checkAgain?.(); inspect(f, owner, d => { if (d.kind === 'bash') assert.deepEqual(d.service.output.slice(d.service.first, d.service.last), ['out']); else assert.equal(d.rows.length, 5); });
});

for (const noOp of [false, true]) test(`review F4: file service note follows both metadata transitions with reused source geometry, initial=${noOp}`, async () => {
  const f = fixture(), owner = {}, initial = withFileCall(written('const same = 1'), { name: 'write',
    args: { path: 'a.ts', content: 'const same = 1' }, result: { details: { noOp } } });
  f.use(owner, initial); await settle(); const identity = f.cards.identities(owner), before = [f.env.classifications.length, f.calls.length];
  let measurement: object | undefined;
  inspect(f, owner, d => { if (d.kind !== 'file') assert.fail('file'); measurement = d.rows[0]!.region!.measured; assert.equal(d.note?.text, noOp ? 'No changes.' : undefined); });
  for (const [index, current] of [!noOp, noOp].entries()) {
    const input = withFileCall({ ...initial, revision: index + 2, serviceRevision: index + 2 },
      { name: 'write', args: initial.reader.argsRef, result: { details: { noOp: current } } });
    f.update(owner, input); f.cards.useful(owner, input.revision);
    inspect(f, owner, d => { if (d.kind !== 'file') assert.fail('file'); assert.equal(d.note?.text, current ? 'No changes.' : undefined); assert.equal(d.rows[0]!.region!.measured, measurement); });
    await settle(); assert.deepEqual(f.cards.identities(owner), identity); assert.deepEqual([f.env.classifications.length, f.calls.length], before);
  }
});

test('review final delta: ready owned-palette adoption releases its Pi lease and never reacquires it', async () => {
  const f = fixture(true), owner = {}, prepare = f.paletteInputs.prepare.bind(f.paletteInputs);
  const leases: NonNullable<ReturnType<typeof prepare>>[] = [];
  f.paletteInputs.prepare = (...args) => { const lease = prepare(...args); if (lease) leases.push(lease); return lease; };
  f.use(owner, bash('x\n', true)); await settle();
  for (let i = 0; i < f.calls.length; i++) if (!f.calls[i]!.done) { if (f.calls[i]!.request.op === 'styles.resolve') f.answerStyle(i); else f.answerSource(i, 'x\n'); await settle(); }
  const piLeases = leases.filter(lease => lease.paletteId === 'pi'); assert.ok(piLeases.length > 0 && piLeases.some(lease => lease.isValid));
  const before = [f.env.acquisitions, f.env.samples, f.calls.length];
  f.theme('gruvbox-dark'); await settle();
  assert.ok(piLeases.every(lease => !lease.isValid), 'owned-palette adoption releases every superseded Pi lease');
  const stable = [f.env.acquisitions, f.env.samples, f.calls.length];
  f.piTheme('light'); await settle();
  inspect(f, owner, (_d, p) => assert.equal(p.origin, 'owned')); assert.deepEqual([f.env.acquisitions, f.env.samples, f.calls.length], stable);
  assert.ok(stable[0] > before[0]); f.cards.remove(owner); assert.ok(piLeases.every(lease => !lease.isValid));
});

test('card sources: neutral deferred slot registration preserves paint effect while ready Pi coverage changes it', async () => {
  const f = fixture(false), shell = {}, file = {};
  assert.equal(f.cards.updateDisplay(shell, bash('waiting')), true);
  let first = 0;
  inspect(f, shell, (_d, p) => { first = p.paintStamp; });
  f.cards.useful(shell, 1); await settle();
  assert.equal(f.cards.identities(shell).length, 1, 'deferred work identity remains registered');
  inspect(f, shell, (_d, p) => assert.equal(p.paintStamp, first, 'no roles or syntax colors changed'));
  assert.equal(f.cards.updateDisplay(file, written('const n=1;')), true);
  let neutral = 0;
  inspect(f, file, (_d, p) => { neutral = p.paintStamp; });
  f.cards.useful(file, 1); await settle();
  inspect(f, file, (_d, p) => assert.notEqual(p.paintStamp, neutral, 'actual ready Pi coverage must repaint'));
});

for (const selection of ['owned palette', 'Follow Pi'] as const) test(`C19 frozen cards recolor locally after ${selection} selection without SOURCE or version advance`, async () => {
  const f = fixture(true), owner = {}; await themeReady(f, owner, 'x\n');
  f.cards.freeze(owner);
  f.update(owner, bash('x\nlatest\t界', false, 2));
  const identities = f.cards.identities(owner), sourceCalls = f.calls.filter(c => c.request.op !== 'styles.resolve').length;
  const sourceIdentity = identities.map(({ key, version, language, complete }) => ({ key, version, language, complete }));
  const originalRoles = style(f, owner), originalRanges = (() => { let value = ''; inspect(f, owner, (_d, p) => p.ranges(identities[0]!.key)?.((_a, _b, s) => { value = s.open; })); return value; })(), beforeCalls = f.calls.length;
  if (selection === 'owned palette') f.theme('gruvbox-light');
  else { f.env.selected = { kind: 'pi', variant: 'dark' }; f.piTheme('system'); }
  f.cards.useful(owner, 3); await settle();
  assert.notEqual(style(f, owner), originalRoles, 'selected local roles are immediately visible');
  assert.equal(f.calls.length, beforeCalls, 'palette rebinding has no remote STYLE/profile request');
  const rangesAfter = (() => { let value = ''; inspect(f, owner, (_d, p) => p.ranges(identities[0]!.key)?.((_a, _b, s) => { value = s.open; })); return value; })();
  const explicitForeground = (open: string) => open.match(/^\x1b\[38;2;\d+;\d+;\d+m/)?.[0];
  assert.equal(explicitForeground(rangesAfter), explicitForeground(originalRanges), 'cached explicit STYLE ink survives palette rebinding');
  inspect(f, owner, (d, p) => {
    assert.equal(p.origin, selection === 'owned palette' ? 'owned' : 'pi');
    assert.equal(d.kind, 'bash'); if (d.kind === 'bash') assert.equal(d.command.text, 'x\nlatest\t界');
    assert.equal(p.basis(identities[0]!.key, (text, ranges) => {
      assert.equal(text, 'x\n'); assert.equal(ranges((_a, b) => assert.ok(b <= 2)), true);
    }), true);
  });
  assert.deepEqual(f.cards.identities(owner).map(({ key, version, language, complete }) => ({ key, version, language, complete })),
    sourceIdentity, 'frozen source versions are not aliases for latest display');
  assert.equal(f.calls.filter(c => c.request.op !== 'styles.resolve').length, sourceCalls);
  assert.deepEqual(f.env.classifications, []);
  const calls = f.calls.length, selectedColor = style(f, owner); f.piTheme('light'); await settle();
  if (selection === 'Follow Pi') assert.notEqual(style(f, owner), selectedColor, 'Follow Pi palette changes recolor locally');
  else assert.equal(style(f, owner), selectedColor, 'Pi theme changes do not recolor an owned palette');
  assert.equal(f.calls.length, calls);
});

for (const compatible of [true, false]) test(`C19 frozen cards provider recovery preserves local palette and cached display compatible=${compatible}`, async () => {
  const f = fixture(true), owner = {}; await themeReady(f, owner); f.cards.freeze(owner);
  const identity = f.cards.identities(owner), sourceCalls = f.calls.filter(c => c.request.op !== 'styles.resolve').length, callCount = f.calls.length;
  f.env.ready = false; f.cards.metadataChanged(); await settle(); f.env.generation++;
  if (!compatible) f.env.vocabulary = 'd'.repeat(64);
  f.env.ready = true; f.theme('gruvbox-light'); await settle();
  assert.equal(f.calls.length, callCount, 'local palette restore does not request provider profile or SOURCE data');
  inspect(f, owner, (_d, p) => { assert.equal(p.roles.code.open, sampleOwnedPalette('gruvbox-light', 'truecolor').compiledRoles.code.open); });
  assert.deepEqual(f.cards.identities(owner), identity); assert.equal(f.calls.filter(c => c.request.op !== 'styles.resolve').length, sourceCalls);
  assert.deepEqual(f.env.classifications, []);
});

test('an unsupported Edit diff still prepares bounded preview errors and full diagnostics', () => {
  const f = fixture(true), previewOwner = {}, fullOwner = {};
  let previewEntries = 0;
  const diagnostics = new Proxy(Array.from({ length: 5 }, (_, index) => ({ severity: 'error', line: index + 7, message: `DIAGNOSTIC_${index + 1}` })), {
    get(target, key, receiver) {
      if (key === '0') previewEntries++;
      return Reflect.get(target, key, receiver);
    },
  });
  const preview = withFileCall({ ...edited('', 1), viewMode: 'preview' as const, previewSize: { width: 80, padding: 1 } },
    { name: 'edit', args: { path: 'unsupported.ts' }, result: { details: { patch: { unsupported: true }, diagnostics } } });
  assert.equal(f.update(previewOwner, preview), true);
  assert.equal(previewEntries, 1, 'the preview scans eligibility only once');
  inspect(f, previewOwner, display => {
    if (display.kind !== 'file') assert.fail('expected file display');
    assert.equal(display.diffNotice?.text, 'Diff unavailable: unsupported format.');
    assert.deepEqual(display.diagnostics.map(region => region.text), [
      'Error [7]: DIAGNOSTIC_1', 'Error [8]: DIAGNOSTIC_2', 'Error [9]: DIAGNOSTIC_3', 'Error [10]: DIAGNOSTIC_4', '… 1 more error',
    ]);
  });

  const full = { ...preview, viewMode: 'full' as const };
  assert.equal(f.update(fullOwner, full), true);
  inspect(f, fullOwner, display => {
    if (display.kind !== 'file') assert.fail('expected file display');
    assert.ok(display.diagnostics.some(region => region.text === 'Error [11]: DIAGNOSTIC_5'),
      'full diagnostics remain available even when an unsupported patch has no file rows');
  });
});

test('read saved result uses the common funded plain-file pipeline without retaining image payload in rows', async () => {
  const f = fixture(), owner: Owner = {};
  const opaque = 'opaque_image_payload_not_text'.repeat(1024);
  const first = read('const READ_A = 1;\nPi producer notice: keep verbatim.', 1, [opaque]);
  f.use(owner, first); await settle();
  assert.deepEqual(f.env.classifications, ['const READ_A = 1;\nPi producer notice: keep verbatim.']);
  assert.ok(f.sources.stats().retention.retainedBytes > 0, 'saved text is admitted through ordinary source funding');
  inspect(f, owner, display => {
    assert.equal(display.kind, 'file'); if (display.kind !== 'file') return;
    assert.equal(display.rows.some(row => row.region?.text.includes(opaque)), false, 'opaque image bytes never become prepared text rows');
    assert.ok(display.rows.some(row => row.region?.text.includes('Pi producer notice: keep verbatim.')));
  });

  const changed = read('const READ_B = 2;\nPi producer notice: keep verbatim.', 2, [opaque]);
  f.use(owner, changed); await settle();
  assert.deepEqual(f.env.classifications, [
    'const READ_A = 1;\nPi producer notice: keep verbatim.',
    'const READ_B = 2;\nPi producer notice: keep verbatim.',
  ], 'a same-path/offset replacement reparses only the current saved result');
  assert.equal(owner.input?.reader, changed.reader, 'the controller retains the current producer reader without reconstructing its snapshot');

  const refs = weakFilePayloads(f, owner);
  f.cards.discardFile(owner);
  const measurementInvalidated = (refs.measurement.deref() as { isValid?: boolean } | undefined)?.isValid === false;
  assert.equal(measurementInvalidated, true, 'collapsing an expanded read invalidates its old measurement');
  assert.equal(owner.input?.reader, changed.reader, 'the live owner still retains the current producer reader');
  await collectFilePayload(refs.rows, 'read display row array');
  await collectFilePayload(refs.measurement, 'read measured region');
});

test('read result text and rows participate in construction funding before preparation', () => {
  const f = fixture(), smallOwner: Owner = {}, largeOwner: Owner = {};
  const originalFunding = f.sources.geometryFunding.bind(f.sources), requests: number[] = [];
  const maximumConstructionGrant = 100_000;
  f.sources.geometryFunding = group => {
    const current = originalFunding(group);
    if (!current) return undefined;
    return { budget: current.budget, grant: bytes => {
      requests.push(bytes);
      return bytes > maximumConstructionGrant ? undefined : current.grant(bytes);
    } };
  };
  try {
    const smallText = Array.from({ length: 60 }, (_, index) => `line_${index}`).join('\n');
    assert.equal(f.update(smallOwner, read(smallText)), true, 'ordinary small read results remain admissible');
    assert.ok(requests.length > 0, 'ordinary saved text is presented through the controlled construction grant');
    f.cards.discardFile(smallOwner);

    const largeText = Array.from({ length: 60 }, (_, index) => `line_${index}_${'x'.repeat(800)}`).join('\n');
    assert.ok(largeText.length < 50_000, 'the controlled large saved result remains a normal-sized read body');
    requests.length = 0;
    const before = f.sources.stats().retention.retainedBytes;
    assert.equal(f.update(largeOwner, read(largeText)), false,
      'the larger saved result with the same row count is rejected by the same construction funding');
    assert.ok(requests.length > 0, 'the large saved result reaches the controlled construction grant');
    assert.deepEqual(f.env.classifications, [], 'refused read text never reaches the classifier');
    assert.equal(f.cards.visit(largeOwner, () => {}), false, 'a refused read source publishes no display or prepared rows');
    assert.ok(f.sources.stats().retention.retainedBytes - before < RETENTION_LIMITS.entryAllowance,
      'refused read text retains only bounded bookkeeping, not the body or prepared rows');
  } finally {
    f.sources.geometryFunding = originalFunding;
  }
});

test('card construction refunds a staged command append when later service preparation throws', t => {
  const f = fixture(), owner = {}, initial = 'printf \ud83d';
  assert.equal(f.update(owner, bash(initial)), true);
  const budget = f.sources.geometryFunding()!.budget, before = budget.stats();
  let measured!: MeasuredText;
  inspect(f, owner, display => { if (display.kind !== 'bash') assert.fail('bash'); measured = display.command.measured; });
  const ctor = measured.constructor as Function & { prepareAppend: typeof prepareMeasuredAppend };
  const prepareAppend = ctor.prepareAppend;
  assert.equal(typeof prepareAppend, 'function');
  const staged: MeasuredText[] = [];
  let commits = 0, abandoned = 0, serviceCalls = 0, stagedBytes = 0, liveAtService = false;
  t.mock.method(ctor, 'prepareAppend', function (this: typeof ctor, ...args: Parameters<typeof prepareAppend>) {
    const append = prepareAppend.apply(this, args); if (!append) return undefined;
    staged.push(append.measured);
    return { measured: append.measured,
      commit() { const accepted = append.commit(); if (accepted) commits++; return accepted; },
      dispose() { if (append.measured.isValid) abandoned++; append.dispose(); } };
  });
  const input = bash(`${initial}\ude00 suffix`, false, 2);
  input.reader = { ...input.reader, prepareService() {
    serviceCalls++; stagedBytes = budget.stats().retainedBytes - before.retainedBytes;
    liveAtService = staged.length === 1 && staged[0] !== measured && staged[0]?.isValid === true;
    throw new Error('service preparation failed');
  } };
  assert.throws(() => f.update(owner, input), /service preparation failed/u);
  assert.equal(serviceCalls, 1); assert.ok(stagedBytes > 0, 'the failure occurs with a genuinely funded replacement in progress');
  assert.equal(liveAtService, true); assert.equal(staged[0]?.isValid, false);
  assert.equal(commits, 0); assert.equal(abandoned, 1);
  assert.deepEqual(budget.stats(), before, 'the caller releases all candidate measurement, append and descriptor liability');
  inspect(f, owner, display => {
    if (display.kind !== 'bash') assert.fail('bash');
    assert.equal(display.command.text, initial); assert.equal(display.command.measured === measured, true);
    assert.equal(display.command.measured.isValid, true);
  });
  assert.equal(f.update(owner, bash(`${initial}\ude00 suffix`, false, 3)), true);
  assert.equal(command(f, owner), `${initial}\ude00 suffix`, 'a normal later append can still adopt the preserved numeric basis');
  assert.equal(commits, 1); assert.equal(staged[1]?.isValid, true);
  f.cards.remove(owner); assert.equal(staged[1]?.isValid, false);
  assert.equal(f.calls.length, 0); assert.equal(f.env.classifications.length, 0);
});

test('card construction cannot replace a reentrant winner or retain its rejected file measurements', () => {
  const f = fixture(), control = fixture(), owner = {}, reference = {}, winner = 'winner\t界\nline';
  assert.equal(f.update(owner, written('original')), true); assert.equal(control.update(reference, written('original')), true);
  const outer = written('obsolete outer body', 2), prepareFile = outer.reader.prepareFile.bind(outer.reader);
  let reentries = 0, accepted = false;
  outer.reader = { ...outer.reader, prepareFile(...args) {
    reentries++; accepted = f.update(owner, written(winner, 3));
    return prepareFile(...args);
  } };
  assert.equal(f.update(owner, outer), false); assert.equal(reentries, 1); assert.equal(accepted, true);
  assert.equal(control.update(reference, written(winner, 3)), true);
  let stamp = 0;
  inspect(f, owner, display => {
    if (display.kind !== 'file') assert.fail('file');
    assert.equal(display.revision, 3); assert.equal(display.rows.map(row => row.region?.text ?? '').join('\n'), winner);
    assert.equal(display.rows.every(row => !row.region || row.region.measured.isValid), true); stamp = display.geometryStamp;
  });
  assert.deepEqual(f.sources.geometryFunding()!.budget.stats(), control.sources.geometryFunding()!.budget.stats(),
    'a rejected outer candidate adds no retained or outstanding bytes to the independently accepted winner');
  assert.equal(f.update(owner, written('later accepted body', 4)), true);
  inspect(f, owner, display => assert.ok(display.geometryStamp > stamp, 'new accepted geometry has a distinct identity'));
  assert.equal(f.env.preparations.filter(receipt => receipt.phase === 'updated').length, 3, 'only the three accepted inputs acknowledge preparation');
  assert.equal(f.calls.length, 0); assert.equal(f.env.classifications.length, 0);
});

for (const stage of ['descriptor', 'measurement'] as const) test(stage === 'measurement'
  ? 'card construction refusal after preview decoding drops full payloads but preserves unsettled execution'
  : 'card preview descriptor refusal drops full payloads but preserves unsettled execution', async () => {
  const f = fixture(true), owner = {}, text = Array.from({ length: 24 }, (_, index) => `const row${index} = ${index};`).join('\n');
  f.theme(); f.use(owner, written(text)); await settle();
  const identity = f.cards.identities(owner)[0]!; assert.ok(identity);
  const work = f.sources.workStatus(identity.key), funding = f.sources.geometryFunding.bind(f.sources), budget = funding()!.budget;
  assert.equal(work.execution, 'unsettled');
  const outstanding = budget.stats().outstandingPeakBytes;
  const physical = () => { const s = f.sources.stats(); return [s.globalUnsettledJobs, s.globalTransientBytes]; };
  const held = physical(); assert.ok(held[0]! > 0 && held[1]! > 0);
  let measured: { readonly isValid: boolean } | undefined;
  inspect(f, owner, display => { if (display.kind !== 'file') assert.fail('file'); measured = display.rows[0]!.region!.measured; });
  const input = { ...written(text, 2), viewMode: 'preview' as const }, prepareFile = input.reader.prepareFile.bind(input.reader);
  let decoded = 0, denied = 0, registered = false;
  const grants: number[] = [], descriptor = input.reader.estimateBytes({ mode: 'preview', language: input.reader.language() });
  input.reader = { ...input.reader, prepareFile(...args) { const file = prepareFile(...args); decoded++; return file; } };
  const { limit, retainedBytes, outstandingPeakBytes } = budget.stats();
  const pressure = stage === 'descriptor' ? budget.reserve(limit - retainedBytes - outstandingPeakBytes) : undefined;
  if (stage === 'descriptor') assert.ok(pressure, 'hold only remaining ordinary ledger capacity');
  f.sources.geometryFunding = group => {
    const current = funding(group); registered ||= !!current && !!group;
    return current && { budget: current.budget, grant: bytes => {
      grants.push(bytes);
      if (stage === 'measurement' && decoded) { denied++; return undefined; }
      const grant = current.grant(bytes); if (!grant) denied++;
      return grant;
    } };
  };
  try { assert.equal(f.update(owner, input), false); }
  finally { f.sources.geometryFunding = funding; pressure?.close(); }
  assert.equal(registered, true); assert.equal(grants[0], descriptor); assert.ok(denied > 0, 'the selected funding stage really declined');
  if (stage === 'descriptor') assert.deepEqual(grants, [descriptor]);
  assert.equal(decoded, stage === 'descriptor' ? 0 : 1);
  assert.equal(measured!.isValid, false); assert.equal(f.cards.visit(owner, () => assert.fail('refused preview retained a full view')), false);
  assert.deepEqual(f.cards.identities(owner), [identity]); assert.deepEqual(f.sources.workStatus(identity.key), work);
  assert.equal(budget.stats().outstandingPeakBytes, outstanding, 'candidate refusal does not refund an unsettled job reservation');
  assert.deepEqual(physical(), held);
  const call = f.calls.findIndex(request => !request.done && request.request.sources?.[0]?.text === text);
  assert.ok(call >= 0); f.answerSource(call, text); await settle();
  assert.deepEqual(physical(), [0, 0]); assert.equal(budget.stats().outstandingPeakBytes, 0);
  assert.equal(f.cards.visit(owner, () => assert.fail('late full reply revived a discarded presentation')), false);
});

for (const kind of ['bash', 'file'] as const) test(`${kind} rows do not reset ANSI between adjacent spans with the same materialized style`, async () => {
  const f = fixture(true), text = 'abcXYZ', owner = {}; f.theme();
  const input = kind === 'bash' ? bash(text, true) : written(text);
  f.use(owner, input); await settle();
  const source = f.calls[0]!, q = source.request, s = q.sources[0];
  assert.equal(q.op, 'highlight'); assert.equal(s.text, text);
  source.done = true;
  source.resolve({ v: 4, ticket: q.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: { kind: 'source', vocabulary: f.env.vocabulary,
    sources: [{ key: s.key, generation: s.generation, source_version: s.source_version, revision: 1, replace_from: 0,
      source_bytes: 6, committed_bytes: 6, complete: true, contexts: [[0, 1], [0, 2], [0, 3]], runs: [1, 1, 2, 2, 3, 3],
      counters: { committed_line_calls: 1, committed_line_bytes: 6, tail_calls: 0, tail_bytes: 0 } }] } });
  await settle();
  const style = f.calls[1]!, r = style.request;
  assert.equal(r.op, 'styles.resolve'); assert.deepEqual(r.contexts, [[0, 1], [0, 2], [0, 3]]);
  const foreground = { kind: 'rgb', r: 11, g: 2, b: 3 }, regular = { foreground, background: { kind: 'inherit' }, attributes: 0, attribute_mask: 31 };
  style.done = true;
  style.resolve({ v: 4, ticket: r.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: {
    kind: 'styles', vocabulary: r.vocabulary, rules: fingerprintRules(r.rules), indices: [1, 2, 3],
    styles: [regular, { ...regular, background: { kind: 'rgb', r: 13, g: 14, b: 15 } }, { ...regular, attributes: 1 }]
  } });
  await settle();
  const funding = f.sources.geometryFunding()!;
  inspect(f, owner, (display, paint) => {
    const key = f.cards.identities(owner)[0]!.key;
    let ranges: FlatRangeReader | undefined;
    if (display.kind === 'bash') assert.ok(paint.basis(key, (_text, read) => { ranges = read; }));
    const layout = layoutCard(display, { width: 60 }, funding)!;
    const laid = layout.paint(display, paint, funding, ranges && { ranges, eligibleBytes: 6 })!;
    try {
      const row = rowsFromLayout(laid).find(row => stripVTControlCharacters(row).includes(text))!;
      assert.ok(row);
      assert.equal(row.includes('mabc\u001b['), true, 'the first two semantic spans form one terminal segment');
      assert.equal(row.includes('\u001b[1mXYZ'), true, 'font differences still start a separate segment');
    } finally { laid.dispose(); layout.dispose(); }
  });
});

test('both Bash cards keep their accepted colors within one shared 460 KiB budget', async t => {
  const f = fixture(true, { retention: { maxBytes: 460 * 1024 } }), first = {}, later = {};
  const tracked = trackAcceptedGeometryGrants(f);
  t.after(tracked.restore); f.theme();
  const firstPaint = verifyBashPaintGrant(f, first, await prepareBashCard(f, first, 'echo FIRST', tracked.accepted), 'echo FIRST');
  t.diagnostic(firstPaint.diagnostic); verifyBashColor(f, first, 'echo FIRST');
  const firstKey = f.cards.identities(first)[0]!.key, firstGeneration = f.sources.status(firstKey)?.generation;
  assert.notEqual(firstGeneration, undefined, 'the first parser entry exists before the second card is prepared');
  const laterPaint = verifyBashPaintGrant(f, later, await prepareBashCard(f, later, 'echo LATER', tracked.accepted), 'echo LATER');
  t.diagnostic(laterPaint.diagnostic); verifyBashColor(f, later, 'echo LATER'); verifyBashColor(f, first, 'echo FIRST');
  const afterSecondGeneration = f.sources.status(firstKey)?.generation;
  assert.notEqual(afterSecondGeneration, undefined, 'the ordinary two-card workload no longer supplies enough pressure to evict the first parser');
  const finalFunding = f.sources.geometryFunding()!, beforeWarm = finalFunding.budget.stats();
  t.diagnostic(`no-pressure first parser generation before/after second=${firstGeneration}/${afterSecondGeneration}; accepted paint grants=${firstPaint.bytes}/${laterPaint.bytes}; retained=${beforeWarm.retainedBytes}; limit=${beforeWarm.limit}`);
  const requests = f.calls.length;
  for (let i = 0; i < 50; i++) { f.cards.useful(first, 1); f.cards.useful(later, 1); }
  await settle(); verifyBashColor(f, first, 'echo FIRST'); verifyBashColor(f, later, 'echo LATER');
  assert.equal(f.calls.length, requests);
  const stats = finalFunding.budget.stats();
  assert.ok(stats.retainedBytes <= 460 * 1024);
  assert.equal(stats.outstandingPeakBytes, 0);
  t.diagnostic(`warm request delta=${f.calls.length - requests}; retained=${stats.retainedBytes}; outstanding=${stats.outstandingPeakBytes}; limit=${stats.limit}`);
  f.cards.remove(first); verifyBashColor(f, later, 'echo LATER'); f.cards.remove(later);
});

test('explicit budget pressure evicts the first Bash parser while retaining both accepted colors', async t => {
  const f = fixture(true, { retention: { maxBytes: 460 * 1024 } }), first = {}, later = {};
  const tracked = trackAcceptedGeometryGrants(f);
  t.after(tracked.restore); f.theme();
  const firstPaint = verifyBashPaintGrant(f, first, await prepareBashCard(f, first, 'echo FIRST', tracked.accepted), 'echo FIRST');
  t.diagnostic(firstPaint.diagnostic); verifyBashColor(f, first, 'echo FIRST');
  const firstKey = f.cards.identities(first)[0]!.key, firstGeneration = f.sources.status(firstKey)?.generation;
  assert.notEqual(firstGeneration, undefined, 'the first parser entry exists before deliberate pressure');
  const budget = f.sources.geometryFunding()!.budget, beforePressure = budget.stats();
  const pressureBytes = beforePressure.limit - beforePressure.retainedBytes - beforePressure.outstandingPeakBytes + 1;
  const pressure = f.sources.geometryFunding()!.grant(pressureBytes);
  assert.ok(pressure, 'the over-budget admission succeeds only after parser retention frees space');
  pressure.close(); await settle();
  assert.equal(f.sources.status(firstKey)?.generation, undefined, 'the controlled pressure actually evicted the first parser generation');
  verifyBashColor(f, first, 'echo FIRST');
  const laterPaint = verifyBashPaintGrant(f, later, await prepareBashCard(f, later, 'echo LATER', tracked.accepted), 'echo LATER');
  t.diagnostic(laterPaint.diagnostic); verifyBashColor(f, later, 'echo LATER'); verifyBashColor(f, first, 'echo FIRST');
  const requests = f.calls.length;
  for (let i = 0; i < 50; i++) { f.cards.useful(first, 1); f.cards.useful(later, 1); }
  await settle(); verifyBashColor(f, first, 'echo FIRST'); verifyBashColor(f, later, 'echo LATER');
  assert.equal(f.calls.length, requests, 'warm visits do not repeat SOURCE or STYLE work after parser eviction');
  assert.equal(f.sources.status(firstKey)?.generation, undefined, 'warm visits do not reparse the evicted first card');
  const stats = budget.stats();
  assert.ok(stats.retainedBytes <= 460 * 1024);
  assert.equal(stats.outstandingPeakBytes, 0);
  t.diagnostic(`forced first-generation eviction ${firstGeneration}->undefined; accepted paint grants=${firstPaint.bytes}/${laterPaint.bytes}; retained=${stats.retainedBytes}; outstanding=${stats.outstandingPeakBytes}; limit=${stats.limit}; warm request delta=${f.calls.length - requests}`);
  f.cards.remove(first); verifyBashColor(f, later, 'echo LATER'); f.cards.remove(later);
});

test('turning Occipital Off returns unused paint credit after an outstanding card read', async () => {
  const f = fixture(true), owner = {}, text = 'echo INK';
  f.theme(); f.use(owner, bash(text, true)); await settle();
  f.answerSource(0, text); await settle();
  f.answerStyle(1, 37); await settle();
  const key = f.cards.identities(owner)[0]!.key, budget = f.sources.geometryFunding()!.budget;
  const coverageBytes = paintGrantProbe(f, owner).coverageBytes;
  assert.ok(coverageBytes > 0, 'the accepted paint retains coverage credit while the read is borrowed');
  f.env.enabled = false; f.sources.setEnabled(false);
  const { limit, retainedBytes, outstandingPeakBytes } = budget.stats();
  const occupied = budget.reserve(limit - retainedBytes - outstandingPeakBytes)!;
  assert.ok(occupied);
  try {
    let code = '';
    assert.equal(f.cards.visit(owner, (_display, paint) => {
      assert.ok(paint.ranges(key)); code = paint.roles.code.open;
      f.cards.metadataChanged();
      assert.equal(paint.ranges(key), undefined, 'the old read loses authority immediately');
      assert.equal(budget.reserve(coverageBytes), undefined, 'the outstanding read still pays for its held coverage');
    }), false);
    const released = budget.reserve(coverageBytes);
    assert.ok(released, 'Off returns unused coverage credit after the old read unwinds');
    released.close();
    inspect(f, owner, (_display, paint) => {
      assert.equal(paint.ranges(key), undefined);
      assert.equal(paint.roles.code.open, code, 'structural roles remain available without new funding');
    });
  } finally { occupied.close(); f.cards.remove(owner); f.sources.dispose(); }
});

test('a Pi-colored file keeps its accepted ranges after parser storage pressure without reclassification', async () => {
  const f = fixture(), owner = {}, text = 'token';
  f.env.enabled = false; f.sources.setEnabled(false); f.followPi();
  f.env.highlight = input => [`\x1b[38;2;17;42;73m${input}\x1b[0m`];
  f.use(owner, written(text)); await settle();
  const key = f.cards.identities(owner)[0]!.key;
  function verifyColor() {
    inspect(f, owner, (_, paint) => {
      let end = 0;
      const ranges = paint.ranges(key); assert.ok(ranges, 'accepted FILE paint has ranges');
      assert.ok(ranges((from, to, style) => { assert.equal(from, end); end = to; assert.match(style.open, /38;2;17;42;73/u); }));
      assert.equal(end, Buffer.byteLength(text));
    });
  }
  verifyColor(); assert.deepEqual(f.env.classifications, [text]);
  const funding = f.sources.geometryFunding()!, stats = funding.budget.stats();
  assert.ok(f.sources.pi.borrowPiSource(key));
  const grant = funding.grant(stats.limit - stats.retainedBytes - stats.outstandingPeakBytes + 1);
  assert.ok(grant); grant.close(); assert.equal(f.sources.pi.borrowPiSource(key), undefined);
  await settle(); verifyColor(); assert.deepEqual(f.env.classifications, [text]);
});

test('pressure-evicted Bash coverage can rebind, keeps only the matching prefix after correction, and is withdrawn by Off', async () => {
  const f = fixture(true), owner = {}, text = 'echo OLD', first = 'gruvbox-dark', next = 'gruvbox-light', slot = 1;
  f.theme(first); f.use(owner, bash(text, true)); await settle();
  f.answerSource(0, text); await settle();
  assert.equal(f.calls[1]?.request.op, 'styles.resolve'); f.answerStyle(1, 11, false, slot); await settle();
  const key = f.cards.identities(owner)[0]!.key;
  const expected = (theme: string) => {
    const { roles, bindings } = sampleOwnedPalette(theme, 'truecolor');
    return compileStyleAnsi(materializeStyle({ foreground: { kind: 'binding', slot }, background: { kind: 'inherit' },
      attributes: 0, attribute_mask: 0 }, bindings, roles.title, roles.code.background), 'truecolor').open;
  };
  const colors = () => {
    const found: { to: number; ansi: string }[] = [];
    inspect(f, owner, (_display, paint) => paint.ranges(key)?.((_from, to, style) => found.push({ to, ansi: style.open })));
    return found;
  };
  assert.notEqual(expected(first), expected(next));
  assert.deepEqual(colors(), [{ to: text.length, ansi: expected(first) }]);
  const funding = f.sources.geometryFunding()!, usage = funding.budget.stats();
  const pressure = funding.grant(usage.limit - usage.retainedBytes - usage.outstandingPeakBytes + 1);
  assert.ok(pressure); pressure.close(); assert.equal(f.sources.status(key)?.generation, undefined); await settle();
  f.theme(next); await settle();
  assert.deepEqual(colors(), [{ to: text.length, ansi: expected(next) }]);
  assert.equal(f.calls.length, 2, 'binding the new palette did not start SOURCE or STYLE work');
  assert.equal(f.update(owner, bash('echo NEW', true, 2)), true);
  assert.deepEqual(colors(), [{ to: 5, ansi: expected(next) }]);
  await settle();
  const replacement = f.calls.findIndex((call, index) => index >= 2 && call.request.op === 'highlight');
  assert.ok(replacement >= 2); f.answerSource(replacement, 'echo NEW', 2); await settle();
  const pendingStyle = f.calls.findIndex((call, index) => index > replacement && call.request.op === 'styles.resolve');
  assert.ok(pendingStyle > replacement); f.answerStyle(pendingStyle, 89); await settle();
  assert.deepEqual(colors().map(piece => piece.to), [8]);
  assert.match(colors()[0]!.ansi, /38;2;89;2;3/u);
  f.cards.freeze(owner);
  const before = f.calls.length;
  f.env.enabled = false; f.sources.setEnabled(false); f.cards.metadataChanged();
  f.env.enabled = true; f.sources.setEnabled(true); f.cards.metadataChanged();
  await settle(); assert.deepEqual(colors(), []); assert.equal(f.calls.length, before);
});
