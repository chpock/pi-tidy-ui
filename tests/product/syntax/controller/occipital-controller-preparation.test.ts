import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { SourceExecution } from '../../../../src/highlighting/source-execution.ts';
import type { SourcePreparation } from '../../../../src/highlighting/work-registry.ts';
import { fingerprintRules } from '../../../../src/occipital/wire/style-rules.ts';
import { compactSelection, syntheticSelection } from '../../../fixtures/syntax/palettes/test-style-selection.ts';
import type { ConcreteStyle } from '../../../../src/appearance/style-materialization.ts';
import { HIGHLIGHT_LIMITS } from '../../../../src/highlighting/limits.ts';
import { awaitFixture } from '../../../fixtures/contracts/await-fixture.ts';
import { RenderCache } from '../../../../src/presentation/cache/render-cache.ts';
import { RuntimeHealth } from '../../../../src/diagnostics/runtime-health.ts';
import { measure, reflow, type MeasuredRowLayout } from '../../../../src/rendering/measured-rows.ts';
import { paintFlat, type FlatPaintRows } from '../../../../src/rendering/flat-paint.ts';
import { DataBudget, type DataCleanupReceipt } from '../../../../src/resources/data-budget.ts';
import { fingerprint, Host, demand, fixture, semanticPool, ranges, settle, disposeControllerFixtures } from './support/controller-fixture.ts';

afterEach(disposeControllerFixtures);

function frameCleanup(layout: DataCleanupReceipt, paint: DataCleanupReceipt): DataCleanupReceipt {
  return { release() { layout.release(); paint.release(); } };
}
function paintRows(painted: FlatPaintRows) {
  const rows: string[] = []; assert.equal(painted.visitRows((_index, text) => rows.push(text)), true); return rows;
}

test('waiting to prepare a card does not count its previous text as a pending parse', async () => {
  const { host, controller: c } = fixture(), busy = fixture();
  let version = 1, preparations = 0;
  const prepare: SourcePreparation = { keys: new Set(['source']), requiresCredit: () => true,
    prepare() { preparations++; c.observe(demand(version === 1 ? 'old' : 'new', version, true)); } };
  const group = c.registerPreparation(prepare)!;
  c.queuePreparation(group); c.flush(); host.answer(0); await settle();
  const old = c.status('source')!.generation!;
  assert.equal(c.status('source')!.acknowledgedVersion, 1);
  for (const key of ['a', 'b']) { busy.controller.observe(demand(key, 1, true, key)); busy.controller.flush(); }
  assert.equal(busy.host.calls.length, 2);
  const pool = semanticPool(c), peer = pool.admit('peer', 1, 'recent').generation!;
  assert.equal(pool.borrowSnapshot(peer)?.text, 'recent');
  version++; c.queuePreparation(group); c.flush();
  assert.equal(preparations, 1, 'the new card input has not been prepared yet');
  const { maxBytes, retainedBytes } = pool.stats();
  const pressure = pool.reserve(undefined, maxBytes - retainedBytes + 1); c.receipts(pressure.released);
  assert.ok(pressure.accepted); assert.deepEqual(pressure.released.map(r => r.generation), [old]);
  busy.host.answer(0); busy.host.answer(1); await settle();
  assert.deepEqual(host.calls.map(call => call.request.sources[0].text), ['old', 'new']);
  host.answer(1); await settle(); assert.equal(c.status('source')!.acknowledgedVersion, 2);
});

test('paused grouped SOURCE remains fallback-ineligible until explicit resume', async () => {
  const { host, controller: c } = fixture();
  let current = demand('echo first\n', 1, false);
  const preparation: SourcePreparation = {
    keys: new Set(['source']),
    prepare() { assert.equal(c.observe(current), true); },
    needsRefresh() { return false; },
  };
  const group = c.registerPreparation(preparation)!;
  c.queuePreparation(group);
  c.flush();
  assert.equal(host.calls.length, 1);
  assert.equal(host.calls[0]!.request.op, 'stream.open');
  host.answer(0); await settle();

  c.pausePreparation(group);
  current = demand('echo first\necho second\n', 2, false);
  assert.equal(c.observe(current), true);
  c.flush();
  assert.equal(host.calls.length, 1);
  const paused = c.workStatus('source');
  assert.equal(paused.execution, 'acknowledged', 'the actual older attempt survives a new unparsed target');
  assert.equal(paused.version, 2); assert.equal(c.status('source')!.acknowledgedVersion, 1);
  assert.equal(c.status('source')!.exact, false);
  assert.equal(paused.fallbackEligible, false);
  await settle();
  c.flush(); await settle();
  assert.equal(host.calls.length, 1, 'later turns still cannot dispatch paused grouped SOURCE');
  const stillPaused = c.workStatus('source');
  assert.equal(stillPaused.execution, 'acknowledged');
  assert.equal(c.status('source')!.exact, false);
  assert.equal(stillPaused.fallbackEligible, false);

  c.queuePreparation(group);
  await settle();
  assert.equal(host.calls.length, 2);
  assert.equal(host.calls[1]!.request.op, 'stream.append');
  assert.equal(host.calls[1]!.request.append, 'echo second\n');
  assert.equal(host.calls[1]!.request.source_version, 2);
  const resumed = c.workStatus('source');
  assert.equal(resumed.execution, 'unsettled');
  assert.equal(resumed.fallbackEligible, false);

  host.answer(1); await settle();
  c.remove('source'); c.flush();
  assert.equal(host.calls.length, 3);
  assert.equal(host.calls[2]!.request.op, 'stream.close');
  host.answer(2); await settle();
  assert.equal(await awaitFixture(c.whenSettled()), true);
  c.dispose();
});

async function pendingStyle(complete = true) {
  const result = fixture(); selectStyle(result.controller);
  result.controller.observe(demand('echo x', 1, complete)); result.controller.flush(); result.host.answer(0); await settle();
  assert.equal(result.host.calls[1]!.request.op, 'styles.resolve');
  return result;
}
function selectStyle(c: SourceExecution, id = 'selected', selectedFingerprint = fingerprint) {
  const seed = Number.parseInt(selectedFingerprint.slice(0, 2), 16) || 1;
  assert.equal(c.setStyleSelection(syntheticSelection(seed, id)), true);
}
function selectionRuleFingerprint(selection: ReturnType<typeof syntheticSelection>) {
  return fingerprintRules(selection.definition);
}
async function paint(c: SourceExecution, host: Host, sourceIndex: number, red = 80) {
  host.answer(sourceIndex); await settle();
  const index = host.calls.length - 1;
  if (host.calls[index]!.request.op === 'styles.resolve') { host.style(index, red); await settle(); }
  assert.ok(c.displayBasis('source'), 'display checks require an independently validated STYLE result');
}

function displaySnapshot(controller: SourceExecution, key = 'source') {
  const basis = controller.displayBasis(key);
  if (!basis) return undefined;
  let text: string | undefined;
  const spans: { start: number; end: number; style: ConcreteStyle }[] = [];
  const available = basis.visit((value, read) => {
    text = value;
    assert.equal(read((start, end, style) => spans.push({ start, end, style })), true);
  });
  return available ? { version: basis.version, generation: basis.generation, stamp: basis.stamp, text, spans } : undefined;
}

test('display basis: acknowledged full provisional colors stay paired with their own text during an append', async () => {
  const { host, controller: c } = fixture(); selectStyle(c);
  c.observe(demand('a\nt')); c.flush(); await paint(c, host, 0);
  const initial = displaySnapshot(c)!; assert.equal(initial.text, 'a\nt'); assert.equal(initial.version, 1);
  assert.deepEqual(initial.spans.map(({ start, end }) => [start, end]), [[0, 2], [2, 3]]);
  assert.ok(initial.spans.every(({ style }) => style.foreground.kind === 'rgb' && style.foreground.r === 80));
  const before = c.stats(); c.observe(demand('a\ntx', 2));
  assert.deepEqual(displaySnapshot(c), initial); assert.deepEqual(ranges(c), [[0, 2, true]]);
  assert.equal(c.borrowSource('source')!.text, 'a\ntx');
  for (let i = 0; i < 100; i++) { assert.equal(c.displayStamp('source'), initial.stamp); displaySnapshot(c); }
  assert.equal(host.calls.length, 2); assert.equal(c.stats().preparedBytes, before.preparedBytes);
  c.flush(); await paint(c, host, 2);
  assert.equal(displaySnapshot(c)!.text, 'a\ntx'); assert.notEqual(c.displayStamp('source'), initial.stamp);
  assert.equal(host.calls.length, 3, 'existing context style is reused after append');
});

test('display basis: completion-only acknowledgement preserves paint effect but settles authority and lease', async () => {
  const { host, controller: c } = fixture(); selectStyle(c);
  c.observe(demand('a\nt')); c.flush(); await paint(c, host, 0);
  const initial = displaySnapshot(c)!, paintStamp = c.displayBasis('source')!.paintStamp;
  c.observe(demand('a\nt', 2, true)); c.flush(); assert.equal(host.calls[2]!.request.append, '');
  host.answer(2); await settle(); const final = displaySnapshot(c)!;
  assert.equal(final.text, initial.text); assert.deepEqual(final.spans, initial.spans);
  assert.equal(c.displayBasis('source')!.paintStamp, paintStamp);
  assert.equal(final.version, 1, 'unchanged paint keeps its own semantic capture version');
  assert.equal(c.status('source')!.acknowledgedVersion, 2); assert.equal(c.status('source')!.exact, true);
  assert.equal(c.stats().remoteLeases, 0); assert.equal(c.stats().globalUnsettledJobs, 0); assert.equal(host.calls.length, 3);
});

test('display basis: source rewrites retain one charged historical basis without asserting current coverage', async () => {
  const { host, controller: c } = fixture(); selectStyle(c);
  c.observe(demand('echo red')); c.flush(); await paint(c, host, 0); const initial = displaySnapshot(c)!;
  c.observe(demand('echo blue', 2)); assert.deepEqual(displaySnapshot(c), initial);
  assert.deepEqual(ranges(c), []); assert.equal(c.status('source')!.exact, false); assert.equal(c.stats().retention.entries, 2);
  c.observe(demand('echo green', 3)); assert.deepEqual(displaySnapshot(c), initial); assert.equal(c.stats().retention.entries, 2);
  assert.equal(c.borrowSource('source')!.text, 'echo green'); c.flush();
  assert.equal(host.calls[2]!.request.op, 'stream.close'); host.answer(2); await settle();
  await paint(c, host, 3); assert.equal(displaySnapshot(c)!.text, 'echo green'); assert.equal(c.stats().retention.entries, 1);
  c.observe({ ...demand('echo green', 3), language: 'rust' }); assert.equal(c.displayBasis('source'), undefined); assert.equal(c.displayStamp('source'), 0);
});

test('display basis: frozen formation retains charged colors, closes work and ignores a late append', async () => {
  const { host, controller: c } = fixture(); selectStyle(c);
  c.observe(demand('a\nt')); c.flush(); await paint(c, host, 0);
  const initial = displaySnapshot(c)!, retained = c.stats().retention.snapshotBytes;
  c.observe(demand('a\ntxy', 2)); c.flush();
  const physical = c.stats().globalTransientBytes;
  c.freeze('source');
  assert.equal(host.calls[2]!.signal!.aborted, true);
  assert.equal(c.stats().globalTransientBytes, physical, 'Abort is not actual settlement');
  assert.deepEqual(displaySnapshot(c), initial);
  assert.equal(c.borrowSource('source'), undefined);
  assert.equal(c.workStatus('source').fallbackEligible, false, 'Frozen presentation admits no new parser');
  assert.equal(c.stats().retention.snapshotBytes, retained, 'Discard waiting text without leaking frozen basis credit');
  assert.equal(c.observe(demand('resurrection', 3)), false);
  host.answer(2); await settle();
  assert.deepEqual(displaySnapshot(c), initial, 'Late colors cannot replace the frozen presentation');
  assert.equal(host.calls[3]!.request.op, 'stream.close');
  host.answer(3); await settle();
  assert.equal(c.stats().remoteLeases, 0); assert.equal(c.stats().globalUnsettledJobs, 0);
  assert.deepEqual(host.acceptedClassifications, [host.generation], 'Stale reply does not reset useful native-work budget');
  const borrowed = c.displayBasis('source')!;
  c.remove('source');
  assert.equal(c.stats().retention.entries, 0); assert.equal(c.stats().retention.contexts, 0); assert.equal(c.stats().retention.styles, 0);
  assert.equal(borrowed.visit(() => assert.fail('Removed basis must not be visited')), false);
});

test('display basis: a frozen unanswered open closes its late lease while a neighboring source progresses', async () => {
  const { host, controller: c } = fixture();
  c.observe(demand('held')); c.flush(); c.freeze('source');
  assert.equal(c.stats().globalUnsettledJobs, 1); assert.equal(c.displayBasis('source'), undefined);
  c.observe(demand('peer', 1, true, 'peer')); c.flush();
  host.answer(1); await settle();
  assert.equal(c.status('peer')!.exact, true);
  host.answer(0); await settle();
  assert.equal(c.displayBasis('source'), undefined);
  assert.equal(host.calls[2]!.request.op, 'stream.close');
  host.answer(2); await settle();
  assert.equal(c.stats().remoteLeases, 0); assert.equal(c.stats().globalUnsettledJobs, 0);
  assert.equal(host.calls.length, 3);
  assert.equal(c.observe(demand('held', 2)), false);
});

test('display basis: zero parser-call counters cannot conceal changed validated styles', async () => {
  const { host, controller: c } = fixture(); selectStyle(c);
  c.observe(demand('x')); c.flush(); await paint(c, host, 0); const initial = c.displayStamp('source');
  const parsed = c.stats().preparedBytes; selectStyle(c, 'second', 'b'.repeat(64)); await settle();
  assert.equal(host.calls[2]!.request.op, 'styles.resolve'); host.style(2, 190); await settle();
  assert.equal(c.stats().tailCalls, 0); assert.equal(c.stats().committedLineCalls, 0); assert.equal(c.stats().preparedBytes, parsed);
  assert.notEqual(c.displayStamp('source'), initial);
  assert.ok(displaySnapshot(c)!.spans.every(({ style }) => style.foreground.kind === 'rgb' && style.foreground.r === 190));
  assert.equal(host.acceptedClassifications.length, 1);
});

async function detachedDisplayOwner(host: Host) {
  const controller = new SourceExecution(host);
  selectStyle(controller); controller.observe(demand('owned display', 1, true)); controller.flush(); await paint(controller, host, 0);
  controller.freeze('source');
  return { owner: new WeakRef(controller), pool: new WeakRef((controller as unknown as { pool: object }).pool), view: controller.displayBasis('source')! };
}

test('display basis: a persistent view does not retain the first frozen owner or its pool', async () => {
  assert.equal(typeof global.gc, 'function');
  const first = await detachedDisplayOwner(new Host());
  const { controller: active } = fixture(); active.observe(demand('active', 1, true));
  assert.ok(first.view);
  for (let i = 0; i < 60; i++) { await turn(); global.gc!(); await turn(); }
  assert.equal(first.owner.deref(), undefined); assert.equal(first.pool.deref(), undefined);
  assert.equal(first.view.visit(() => assert.fail('Collected display owner must not be visited')), false);
  assert.equal(active.stats().sourceRecords, 1);
});

test('display basis: frozen colors can be evicted without native re-admission and off drops charged payload', async () => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 65536 } });
  assert.equal(c.setStyleSelection(compactSelection()), true);
  c.observe(demand('echo one')); c.flush(); await paint(c, host, 0);
  const view = c.displayBasis('source')!; assert.ok(view); assert.ok(c.stats().retention.displayBytes > 0);
  assert.ok(c.stats().retention.retainedBytes > 4096 && c.stats().retention.retainedBytes < 65536);
  c.freeze('source'); c.flush(); assert.equal(host.calls[2]!.request.op, 'stream.close'); host.answer(2); await settle();
  assert.equal(c.observe(demand('x'.repeat(22000), 1, true, 'peer')), true);
  assert.equal(c.displayBasis('source'), undefined); assert.equal(c.displayStamp('source'), 0);
  assert.equal(view.visit(() => assert.fail('Evicted view cannot deliver')), false);
  assert.ok(c.stats().retention.retainedBytes <= 65536);
  const calls = host.calls.length;
  assert.equal(c.observe(demand('echo two', 2)), false); c.flush(); assert.equal(host.calls.length, calls + 1);
  assert.equal(host.calls[calls]!.request.op, 'highlight'); host.answer(calls); await settle();
  c.setEnabled(false); assert.equal(c.stats().retention.entries, 0); assert.equal(c.stats().retention.styles, 0);
  c.setEnabled(true); assert.equal(c.observe(demand('echo two', 3)), false);
  c.remove('source'); assert.equal(c.observe(demand('echo two', 1)), true);
});

test('display basis: retaining rewrite colors does not clear unresolved same-provider authority', async () => {
  const { host, controller: c } = fixture(); selectStyle(c);
  c.observe(demand('echo old')); c.flush(); await paint(c, host, 0); const initial = c.displayStamp('source');
  c.observe(demand('echo older', 2)); c.flush(); host.calls[2]!.reject(new Error('uncertain RPC')); await settle();
  assert.equal(c.workStatus('source').execution, 'unknown'); c.observe(demand('echo rewrite', 3)); c.flush();
  assert.equal(c.displayStamp('source'), initial); assert.equal(c.workStatus('source').fallbackEligible, false);
  assert.equal(c.workStatus('source').execution, 'unknown');
  assert.deepEqual(host.calls.map(call => call.request.op), ['stream.open', 'styles.resolve', 'stream.append', 'stream.close']);
  host.answer(3); await settle(); assert.equal(c.workStatus('source').execution, 'unsettled');
  assert.equal(host.calls.length, 5); assert.equal(host.calls[4]!.request.op, 'stream.open');
  assert.equal(host.calls[4]!.request.sources[0].text, 'echo rewrite');
  assert.equal(c.displayStamp('source'), initial); assert.equal(c.workStatus('source').fallbackEligible, false);
  host.answer(4); await settle(); assert.equal(c.status('source')!.exact, true);
  assert.equal(c.workStatus('source').execution, 'unknown'); assert.equal(c.workStatus('source').fallbackEligible, false);
});

test('stream review F2: rewrite then provider recovery never promotes historical colors into committed coverage', async () => {
  const { host, controller: c } = fixture(); selectStyle(c);
  c.observe(demand('if', 1, true)); c.flush(); await paint(c, host, 0);
  c.observe(demand('zz', 2, true)); c.flush();
  assert.deepEqual(ranges(c), []); assert.equal(c.status('source')?.exact, false);
  host.generation++; c.observe(demand('zz', 2, true)); c.flush();
  assert.deepEqual(ranges(c), [], 'recovery cannot make the old keyword apply to corrected text');
  assert.equal(c.status('source')?.exact, false); assert.equal(c.workStatus('source').fallbackEligible, false);
  let historical = '';
  assert.equal(c.displayBasis('source')?.visit(text => { historical = text; }), true);
  assert.equal(historical, 'if');
});

test('LIFO registry: standalone sources start newest first without serializing completion', async () => {
  const { host, controller: c } = fixture();
  for (let i = 0; i < 5; i++) c.observe(demand(`source ${i}`, 1, true, `source-${i}`));
  c.flush(); assert.deepEqual(host.calls.map(call => call.request.sources[0].text), ['source 4', 'source 3']);
  host.answer(1); await settle();
  assert.equal(c.status('source-3')?.exact, true); assert.equal(c.status('source-4')?.exact, false);
  assert.equal(host.calls[2]!.request.sources[0].text, 'source 2');
  for (const i of [0, 2, 3, 4]) { host.answer(i); await settle(); }
  assert.deepEqual(host.calls.map(call => call.request.sources[0].text), ['source 4', 'source 3', 'source 2', 'source 1', 'source 0']);
  assert.equal(c.stats().unsettledJobs, 0);
});

test('LIFO registry: preparation records obey capacity, retirement and native-off fallback lifetime', async () => {
  const limited = fixture({ maxBookkeepingBytes: 128 });
  assert.equal(limited.controller.registerPreparation({ keys: new Set(), prepare() { assert.fail('refused preparation'); } }), undefined);
  assert.equal(limited.controller.stats().bookkeepingBytes, 128);
  const { controller: c } = fixture();
  let visits = 0;
  const preparation = { keys: new Set<string>(), prepare() { visits++; } };
  const group = c.registerPreparation(preparation)!; assert.ok(group);
  c.setEnabled(false); c.queuePreparation(group); await settle(); assert.equal(visits, 1, 'local work remains eligible with native off');
  c.queuePreparation(group); c.unregisterPreparation(group); await settle(); assert.equal(visits, 1);
  assert.equal(c.stats().bookkeepingBytes, 128);
  const retired = c.registerPreparation(preparation)!;
  c.queuePreparation(retired); c.dispose(); await settle();
  assert.equal(visits, 1); assert.equal(c.stats().bookkeepingBytes, 0);
});

test('palette display: requested identity never relabels retained colors; rollback reuses matching styles without parsing', async () => {
  const { host, controller: c } = fixture(); selectStyle(c); const a = demand('echo retained', 1, true);
  c.observe(a); c.flush(); await paint(c, host, 0); const display = displaySnapshot(c)!, basis = c.displayBasis('source')!, prepared = c.stats().preparedBytes;
  selectStyle(c, 'B', 'b'.repeat(64)); c.flush();
  assert.equal(host.calls[2]!.request.op, 'styles.resolve'); assert.equal(c.borrowSource('source')!.generation, basis.generation);
  assert.equal(c.displayBasis('source')!.palette, basis.palette); assert.deepEqual(displaySnapshot(c), display);
  assert.equal(c.status('source')!.exact, true, 'semantic completion is independent of selected palette');
  selectStyle(c); c.flush(); await settle();
  assert.deepEqual(displaySnapshot(c)!.spans, display.spans); assert.equal(host.calls.length, 3); assert.equal(c.stats().preparedBytes, prepared);
  assert.equal(c.stats().unsettledJobs, 1, 'cached rollback never releases held obsolete STYLE credit');
  host.style(2, 170); await settle(); assert.deepEqual(displaySnapshot(c)!.spans, display.spans);
  assert.equal(c.displayBasis('source')!.palette, basis.palette); assert.equal(host.acceptedClassifications.length, 1);
});

test('palette display: repeated pending palettes retain one semantic basis; actual language changes discard it', async () => {
  const { host, controller: c } = fixture(); selectStyle(c); const a = demand('echo retained', 1, true);
  c.observe(a); c.flush(); await paint(c, host, 0); const initial = displaySnapshot(c)!, basis = c.displayBasis('source')!, generation = c.status('source')!.generation;
  for (const byte of ['b', 'c', 'd', 'e']) {
    selectStyle(c, byte, byte.repeat(64)); c.flush(); await settle();
    assert.deepEqual(displaySnapshot(c), initial); assert.equal(c.status('source')!.generation, generation);
    assert.equal(c.stats().retention.entries, 1, 'palette selection adds no parser or source history');
    assert.equal(c.displayBasis('source')!.palette, basis.palette);
  }
  c.observe({ ...a, version: 2, language: 'python' }); assert.equal(c.displayBasis('source'), undefined);
});

test('palette display: provisional rollback keeps parser lease; completion still needs one empty final append', async () => {
  const { host, controller: c } = fixture(); selectStyle(c); const original = demand('echo partial');
  c.observe(original); c.flush(); await paint(c, host, 0); assert.equal(c.displayBasis('source')!.complete, false);
  const generation = c.status('source')!.generation;
  selectStyle(c, 'preview', 'b'.repeat(64)); selectStyle(c);
  c.observe({ ...original, complete: true }); c.flush();
  assert.equal(c.status('source')!.generation, generation); assert.equal(host.calls[2]!.request.op, 'stream.append');
  assert.equal(host.calls[2]!.request.append, ''); assert.equal(host.calls[2]!.request.final, true);
  host.answer(2); await settle(); assert.equal(c.status('source')!.exact, true); assert.equal(c.stats().remoteLeases, 0);
  assert.equal(host.calls.length, 3); assert.equal(host.acceptedClassifications.length, 2);
});

for (const alreadyPending of [false, true]) test(`palette display recovery: compatible provider resolves selected styles without source replay ${alreadyPending ? 'after' : 'during'} selection`, async () => {
  const { host, controller: c } = fixture(); selectStyle(c); const original = demand('echo recovery', 1, true);
  c.observe(original); c.flush(); await paint(c, host, 0); const display = displaySnapshot(c)!;
  selectStyle(c, 'B', 'b'.repeat(64));
  if (alreadyPending) { c.flush(); assert.equal(host.calls.length, 3); }
  host.generation++; c.observe(original); c.flush();
  assert.equal(c.status('source')!.exact, true); assert.equal(c.status('source')!.acknowledgedVersion, undefined);
  assert.deepEqual(displaySnapshot(c), display); assert.equal(c.stats().preparedBytes, 13);
  if (alreadyPending) { host.style(2, 130); await settle(); }
  const selectedRules = selectionRuleFingerprint(syntheticSelection(0xbb, 'B'));
  const styles = host.calls.map((call, index) => ({ call, index })).filter(({ call }) => call.request.op === 'styles.resolve' && fingerprintRules(call.request.rules) === selectedRules);
  for (const { index } of styles) { host.style(index, 130); await settle(); }
  const basis = c.displayBasis('source')!;
  assert.equal(basis.palette, syntheticSelection(0xbb, 'B').palette); assert.equal(basis.rules, selectedRules);
  assert.equal(host.calls.filter(call => call.request.op === 'highlight').length, 1);
});

test('palette burst: superseding styles leave already-dispatched work to settle normally without parser replay', async () => {
  const { host, controller: c } = fixture(); selectStyle(c); const source = demand('echo original', 1, true);
  c.observe(source); c.flush(); await paint(c, host, 0);
  selectStyle(c, 'B', 'b'.repeat(64)); await settle(); selectStyle(c, 'C', 'c'.repeat(64)); await settle();
  assert.equal(host.calls[2]!.signal!.aborted, false); assert.equal(c.displayBasis('source')!.palette, syntheticSelection(0xaa, 'selected').palette);
  host.style(2, 140); await settle(); assert.equal(fingerprintRules(host.calls[3]!.request.rules), selectionRuleFingerprint(syntheticSelection(0xcc, 'C')));
  assert.equal(c.workStatus('source').execution, 'acknowledged'); assert.equal(c.stats().preparedBytes, 13);
  host.style(3, 180); await settle(); assert.equal(c.displayBasis('source')!.palette, syntheticSelection(0xcc, 'C').palette);
  assert.equal(host.calls.length, 4); assert.equal(host.acceptedClassifications.length, 1);
});

test('theme burst: yielded preparation bounds weak registry visits per owner', async () => {
  const { host, controller: c } = fixture(); selectStyle(c); host.ready = false;
  const tasks: { keys: Set<string>; prepare(): void }[] = [];
  let prepared = 0, visits = 0;
  for (let i = 0; i < 32; i++) {
    const task = { keys: new Set<string>(), prepare() { prepared++; } }; tasks.push(task);
    const group = c.registerPreparation(task)!;
    const deref = group.preparation.deref.bind(group.preparation);
    group.preparation.deref = () => { visits++; return deref(); };
    c.queuePreparation(group);
  }
  const registrationVisits = visits; visits = 0;
  for (let i = 0; i < 32; i++) await settle();
  const waveVisits = visits;
  assert.equal(prepared, tasks.length);
  assert.ok(registrationVisits <= 4 * tasks.length, `registration visited ${registrationVisits} entries for ${tasks.length} owners`);
  assert.ok(waveVisits <= 8 * tasks.length, `yielded preparation wave visited ${waveVisits} entries for ${tasks.length} owners`);
  assert.equal(host.calls.length, 0);
});

test('theme burst: two same-turn settlements cannot strand a newer coalesced source', async () => {
  const { host, controller: c } = fixture(); selectStyle(c);
  c.observe(demand('old a', 1, true, 'a')); c.flush(); c.observe(demand('old b', 1, true, 'b')); c.flush();
  c.observe(demand('new a', 2, true, 'a')); c.observe(demand('new b', 2, true, 'b')); c.flush();
  host.answer(1); host.answer(0); await settle();
  assert.deepEqual(host.calls.slice(2).map(call => call.request.sources[0].text).sort(), ['new a', 'new b']);
});

test('theme burst: byte backpressure defers repeated group preparation with one physical job', async () => {
  const { host, controller: c } = fixture({ maxTransientBytes: 50000, retention: { maxBytes: 8192 } });
  host.description.limits.request_bytes = 1024; host.description.limits.reply_bytes = 1024;
  let prepared = 0;
  const tasks = Array.from({ length: 8 }, (_, i) => ({ keys: new Set([`byte-${i}`]), prepare() {
    prepared++; c.observe(demand('one', 1, true, `byte-${i}`));
  } }));
  for (const task of tasks) c.queuePreparation(c.registerPreparation(task)!);
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(host.calls.length, 1); assert.equal(prepared, 2, 'one bounded look-ahead discovers the byte refusal');
  for (let i = 0; i < 100; i++) { c.refreshPreparations(); await settle(); }
  assert.equal(host.calls.length, 1); assert.equal(prepared, 2, 'metadata cannot bypass exhausted byte credit');
});

for (const action of ['remove', 'freeze', 'off', 'rewrite'] as const) test(`palette selection: ${action} still cancels a held parser only at the source lifecycle boundary`, async () => {
  const { host, controller: c } = fixture(); selectStyle(c);
  const source = demand('echo old', 1, true);
  c.observe(source); c.flush(); selectStyle(c, 'B', 'b'.repeat(64)); c.flush();
  assert.equal(host.calls[0]!.signal?.aborted, false);
  if (action === 'remove') c.remove('source');
  else if (action === 'freeze') c.freeze('source');
  else if (action === 'off') c.setEnabled(false);
  else c.observe({ ...source, text: 'corrected', version: 2 });
  assert.equal(host.calls[0]!.signal?.aborted, true, 'lifecycle cancellation owns every pending generation of this incarnation');
  assert.equal(c.stats().globalUnsettledJobs, 1, 'cancel delivery is not physical settlement');
  host.answer(0); await settle();
  assert.equal(c.displayBasis('source'), undefined, 'obsolete completion cannot restore retired display');
});


test('generic STYLE refusal does not invent source retry or provider recovery', async () => {
  for (const code of ['busy', 'invalid_rules']) {
    const packets: string[][] = [];
    const { host, controller: c } = fixture({ onChange(keys) { packets.push([...keys]); } });
    selectStyle(c); c.observe(demand('echo x', 1, true)); c.flush(); host.answer(0); await settle();
    packets.length = 0; host.fault(1, code); await settle();
    assert.deepEqual(packets, []);
    assert.equal(c.workStatus('source').execution, 'acknowledged'); assert.equal(c.status('source')!.exact, true);
    c.flush(); await settle(); assert.equal(host.calls.length, 2); assert.equal(host.acceptedClassifications.length, 1);
  }
});

test('geometry funding: useful group generations survive pressure; admission is not source authority', async () => {
  const budget = new DataBudget(65536);
  const { host, controller: c } = fixture({ retention: { budget } });
  const preparation = { keys: new Set(['source']), prepare() { c.observe(demand('echo useful', 1, true)); } };
  const group = c.registerPreparation(preparation)!;
  c.queuePreparation(group, true); c.flush(); host.answer(0); await settle();
  const pool = semanticPool(c), own = c.status('source')!.generation!;
  assert.equal(pool.status(own)!.sourceVersion, 1);
  const neighbor = pool.admit('pressure-victim', 1, 'n'.repeat(4000)); assert.equal(neighbor.accepted, true);
  const funding = c.geometryFunding(group)!;
  assert.equal(funding.budget, budget);
  const counts = c.stats(), calls = host.calls.length;
  const remaining = budget.limit - budget.stats().retainedBytes;
  const grant = funding.grant(remaining + 1); assert.ok(grant, 'evictable neighbor must fund the operation');
  assert.equal(grant.budget, budget); assert.equal(pool.status(neighbor.generation!), undefined);
  assert.equal(pool.status(own)!.sourceVersion, 1, 'useful source remains resident without copying a protected-generation list');
  grant.close(); assert.equal(budget.stats().outstandingPeakBytes, 0);
  await settle(); assert.equal(host.calls.length, calls); assert.equal(c.stats().preparedBytes, counts.preparedBytes);
  assert.equal(c.stats().piSourceRecords, counts.piSourceRecords); assert.equal(c.workStatus('source').fallbackEligible, false);
  c.unregisterPreparation(group); assert.equal(funding.grant(0), undefined, 'released group cannot mint new grants');
  const successor = c.registerPreparation(preparation)!; assert.notEqual(successor, group);
  assert.equal(funding.grant(0), undefined, 'new membership cannot revive the old operation handle');
  void preparation;
});

test('geometry funding: native Off preserves funded geometry; explicit removal and disposal close only new admission', () => {
  const { controller: c } = fixture();
  const preparation = { keys: new Set<string>(), prepare() {} }, group = c.registerPreparation(preparation)!;
  const funding = c.geometryFunding(group)!;
  assert.equal(c.geometryFunding({ ...group }), undefined, 'structural identity is insufficient');
  const grant = funding.grant(128)!; const retained = grant.consume(128); grant.close();
  c.setEnabled(false);
  const off = funding.grant(64); assert.ok(off, 'native Off is not presentation shutdown'); off.close();
  assert.equal(funding.budget.stats().retainedBytes, 128);
  c.dispose(); assert.equal(funding.grant(1), undefined); assert.equal(funding.budget.stats().retainedBytes, 128);
  retained.release(); assert.equal(funding.budget.stats().retainedBytes, 0); void preparation;
});

for (const settleFirst of [false, true]) test(`geometry funding: source/style pressure cancels only after render, credit waits for outcome (${settleFirst})`, async () => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 65536 } });
  assert.equal(c.setStyleSelection(compactSelection(1, 'initial')), true);
  c.observe(demand('echo A', 1, true)); c.flush(); await paint(c, host, 0);
  const previous = c.displayBasis('source')!;
  assert.equal(c.setStyleSelection(compactSelection(2, 'next', 'replacement')), true); await settle();
  assert.equal(host.calls[2]!.request.op, 'styles.resolve');
  c.observe(demand('echo other', 1, true, 'other')); c.flush();
  assert.equal(host.calls[3]!.request.op, 'highlight');
  let renderDepth = 0, duringRender = 0; const cancellations: number[] = [];
  let drained!: () => void; const cancellation = new Promise<void>(resolve => { drained = resolve; });
  for (const index of [2, 3]) host.calls[index]!.signal!.addEventListener('abort', () => {
    if (renderDepth) duringRender++; cancellations.push(index);
    if (cancellations.length === (settleFirst ? 1 : 2)) drained();
  }, { once: true });
  const funding = c.geometryFunding()!, before = c.stats();
  renderDepth++; try {
    assert.equal(funding.grant(funding.budget.limit), undefined, 'held physical captures prevent whole-budget admission');
    assert.equal(previous.role('panel'), undefined); assert.equal(c.stats().retention.entries, 0);
    c.flush(); assert.equal(duringRender, 0, 'transport cancellation would encode/write synchronously here');
    assert.deepEqual(cancellations, [], 'a synchronous flush cannot drain render-pressure cancellation');
    assert.equal(c.stats().globalUnsettledJobs, before.globalUnsettledJobs); assert.equal(host.calls.length, 4);
  } finally { renderDepth--; }
  if (settleFirst) host.answer(3);
  await awaitFixture(cancellation);
  assert.deepEqual(cancellations, settleFirst ? [2] : [2, 3]);
  assert.equal(c.stats().globalUnsettledJobs, settleFirst ? 1 : 2, 'abort alone is never settlement evidence');
  if (!settleFirst) host.answer(3); host.style(2); await settle();
  assert.equal(c.stats().globalUnsettledJobs, 0); assert.equal(c.displayBasis('source'), undefined);
  assert.equal(c.stats().preparedBytes, before.preparedBytes); assert.equal(host.calls.length, 4);
});

for (const action of ['off', 'remove', 'dispose'] as const) test(`geometry funding: explicit ${action} drains retired job synchronously without waiting for the render continuation`, async () => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 65536 } });
  c.observe(demand('held', 1, true)); c.flush();
  let cancelled = 0; host.calls[0]!.signal!.addEventListener('abort', () => { cancelled++; }, { once: true });
  const funding = c.geometryFunding()!, grant = funding.grant(funding.budget.limit);
  assert.ok(grant, 'SOURCE request credit is separate from released logical data'); grant.close();
  assert.equal(cancelled, 0); assert.equal(c.stats().globalUnsettledJobs, 1);
  if (action === 'off') c.setEnabled(false); else if (action === 'remove') c.remove('source'); else c.dispose();
  assert.equal(cancelled, 1); assert.equal(c.stats().globalUnsettledJobs, 1); host.answer(0); await settle();
  assert.equal(c.stats().globalUnsettledJobs, 0); assert.equal(cancelled, 1);
});

function detachedGeometryFunding(host: Host) {
  const controller = new SourceExecution(host);
  return { weak: new WeakRef(controller), funding: controller.geometryFunding()! };
}
test('geometry funding: retained funding capability has no strong controller or source owner', async () => {
  assert.equal(typeof global.gc, 'function');
  const probe = detachedGeometryFunding(new Host());
  for (let i = 0; i < 80; i++) { await turn(); global.gc!(); await turn(); if (!probe.weak.deref()) break; }
  assert.equal(probe.weak.deref(), undefined); assert.equal(probe.funding.grant(0), undefined);
});

async function abandonedGeometryPreparation(controller: SourceExecution, kind: 'empty' | 'source' | 'palette') {
  let preparation: { keys: Set<string>; prepare(): void } | undefined = {
    keys: new Set(kind === 'source' ? ['source'] : []),
    prepare() { if (kind === 'source') controller.observe(demand('held group source', 1, true)); },
  };
  const group = controller.registerPreparation(preparation)!;
  if (kind !== 'empty') { controller.queuePreparation(group, true); controller.flush(); }
  // Keep the owner alive until previous cooperative continuations have finished.
  await turn(); await turn();
  const weak = new WeakRef(preparation); preparation = undefined;
  return { group, weak };
}
for (const kind of ['empty', 'source', 'palette'] as const) test(`geometry funding: automatic ${kind} preparation GC sweep cannot drain transport cancellation inside render`, async () => {
  assert.equal(typeof global.gc, 'function');
  const { host, controller: c } = fixture({ retention: { maxBytes: 65536 } });
  if (kind !== 'source') { c.observe(demand('held independent source', 1, true)); c.flush(); }
  if (kind === 'palette') assert.equal(c.setStyleSelection(compactSelection()), true);
  const abandoned = await abandonedGeometryPreparation(c, kind);
  for (let i = 0; i < 80; i++) { await turn(); global.gc!(); await turn(); if (!abandoned.weak.deref()) break; }
  assert.equal(abandoned.weak.deref(), undefined, 'actual owner GC is a required precondition');
  assert.equal(host.calls[0]!.request.op, 'highlight');
  if (kind === 'palette') assert.equal(host.calls.length, 1, 'palette-only selection is local and does not send a STYLE request');
  const jobs = 1;
  assert.equal(c.stats().globalUnsettledJobs, jobs);
  let renderDepth = 0, inside = 0, aborted = 0, done!: () => void;
  const cancelled = new Promise<void>(resolve => { done = resolve; });
  for (const call of host.calls) call.signal!.addEventListener('abort', () => {
    if (renderDepth) inside++; if (++aborted === jobs) done();
  }, { once: true });
  c.refreshPreparations(); // Cold notification parks the actual existing cursor at the abandoned record.
  const funding = c.geometryFunding()!, before = c.stats();
  renderDepth++; try {
    funding.grant(funding.budget.limit)?.close();
    assert.equal(aborted, 0, 'geometry pressure alone defers cancellation');
    c.flush();
    assert.equal(inside, 0, 'automatic weak sweeping, including nested source removal, must stay transport-free');
    assert.equal(aborted, 0); assert.equal(c.stats().globalUnsettledJobs, jobs);
    assert.equal(c.geometryFunding(abandoned.group), undefined);
    assert.ok(c.stats().bookkeepingBytes < before.bookkeepingBytes, 'dead registration must actually be removed');
  } finally { renderDepth--; }
  await awaitFixture(cancelled); assert.equal(inside, 0); assert.equal(aborted, jobs);
  assert.equal(c.stats().globalUnsettledJobs, jobs, 'cleanup does not release physical request credit');
  host.answer(0); await settle();
  assert.equal(c.stats().globalUnsettledJobs, 0); assert.equal(c.displayBasis('source'), undefined);
  assert.equal(c.stats().preparedBytes, before.preparedBytes); assert.equal(host.calls.length, jobs);
});

test('geometry funding: explicit unregister remains immediate for a retired owned source', async () => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 65536 } });
  const preparation = { keys: new Set(['source']), prepare() { c.observe(demand('held owned source', 1, true)); } };
  const group = c.registerPreparation(preparation)!;
  c.queuePreparation(group, true); c.flush(); assert.equal(host.calls[0]!.request.op, 'highlight');
  let aborted = 0; host.calls[0]!.signal!.addEventListener('abort', () => { aborted++; }, { once: true });
  const funding = c.geometryFunding()!; funding.grant(funding.budget.limit)?.close();
  assert.equal(c.stats().retention.entries, 0); assert.equal(aborted, 0);
  c.unregisterPreparation(group);
  assert.equal(aborted, 1); assert.equal(c.stats().globalUnsettledJobs, 1);
  assert.equal(c.stats().sourceRecords, 0); assert.equal(c.geometryFunding(group), undefined);
  host.answer(0); await settle(); assert.equal(aborted, 1); assert.equal(c.stats().globalUnsettledJobs, 0);
  void preparation;
});

test('geometry funding: actual kernel, protected source and cache cleanup share one ledger through resize, pressure and native Off', async () => {
  const budget = new DataBudget(65536);
  const { host, controller: c } = fixture({ retention: { budget } });
  const text = 'echo 界\nnext', preparation = { keys: new Set(['source']), prepare() { c.observe(demand(text, 1, true)); } };
  const group = c.registerPreparation(preparation)!;
  c.queuePreparation(group, true); c.flush(); host.answer(0); await settle();
  const pool = semanticPool(c), generation = c.status('source')!.generation!, funding = c.geometryFunding(group)!;
  const cache = new RenderCache(), neutral = { open: '', close: '' };
  assert.equal(funding.budget, budget);
  let grants = 0, peak = 0, segments = 0;
  const grant = (bytes: number) => {
    grants++; const result = funding.grant(bytes), stats = funding.budget.stats();
    peak = Math.max(peak, stats.retainedBytes + stats.outstandingPeakBytes);
    assert.ok(peak <= funding.budget.limit); return result;
  };
  const measured = measure(text, funding.budget, grant)!;
  const frame = (layout: MeasuredRowLayout) => {
    const painted = paintFlat(text, measured, layout, () => true, neutral, neutral, 0, funding.budget, grant);
    assert.ok(painted);
    return cache.put({ layout, painted }, paintRows(painted), 'bash', frameCleanup(layout.cleanupReceipt(), painted.cleanupReceipt()));
  };
  const previous = frame(reflow(measured, { mode: 'bash', width: 8 }, grant)!);
  const oldRows = paintRows(previous.value!.painted), measurementBytes = measured.allocationBytes;
  const before = c.stats(), calls = host.calls.length, accepted = host.acceptedClassifications.length;
  const neighbor = pool.admit('geometry-victim', 1, 'n'.repeat(8000)); assert.equal(neighbor.accepted, true);
  const fillingBytes = funding.budget.limit - funding.budget.stats().retainedBytes - 32;
  assert.ok(fillingBytes > 0);
  const raw = funding.budget.reserve(fillingBytes)!, filler = raw.consume(fillingBytes); raw.close();
  const filled = funding.budget.stats(); peak = Math.max(peak, filled.retainedBytes + filled.outstandingPeakBytes);
  const segment = Intl.Segmenter.prototype.segment;
  Intl.Segmenter.prototype.segment = () => { segments++; throw new Error('resize repeated source measurement'); };
  try {
    assert.equal(reflow(measured, { mode: 'bash', width: 4 }), undefined, 'raw budget cannot bypass the controlled pressure precondition');
    assert.deepEqual(paintRows(previous.value!.painted), oldRows); assert.ok(measured.isValid);
    const layout = reflow(measured, { mode: 'bash', width: 4 }, grant); assert.ok(layout);
    assert.equal(pool.status(neighbor.generation!), undefined, 'the controller evicts the unrelated source, not useful geometry');
    assert.equal(pool.status(generation)!.sourceVersion, 1, 'the active source generation is protected');
    const current = frame(layout); cache.drop(previous);
    assert.ok(current.value!.layout.isValid && current.value!.painted.isValid && measured.isValid);
    assert.equal(c.stats().preparedBytes, before.preparedBytes); assert.equal(c.stats().piSourceRecords, 0);
    await settle(); assert.equal(host.calls.length, calls); assert.equal(host.acceptedClassifications.length, accepted);
    filler.release(); c.setEnabled(false);
    assert.ok(measured.isValid && current.value!.layout.isValid && current.value!.painted.isValid);
    const off = funding.grant(0); assert.ok(off, 'native Off must not disable neutral presentation funding'); off.close();
    let callbacks = 0;
    const painted = current.value!.painted;
    assert.equal(painted.visitRows(() => {
      callbacks++; cache.clear();
      assert.ok(funding.budget.stats().retainedBytes > measurementBytes, 'callback-held painted rows stay charged after cache invalidation');
      assert.equal(funding.budget.reserve(funding.budget.limit), undefined);
    }), false);
    assert.equal(callbacks, 1); assert.equal(funding.budget.stats().retainedBytes, measurementBytes);
    measured.cleanupReceipt().release(); assert.equal(funding.budget.stats().retainedBytes, 0);
    assert.equal(host.calls.length, calls); assert.equal(host.acceptedClassifications.length, accepted);
    assert.equal(preparation.keys.size, 1); assert.equal(segments, 0);
    console.log(JSON.stringify({ geometryControllerCache: { grants, peak, limit: funding.budget.limit, segments,
      nativeRequestDelta: host.calls.length - calls, sourceAcceptanceDelta: host.acceptedClassifications.length - accepted,
      piSources: c.stats().piSourceRecords, finalBytes: funding.budget.stats().retainedBytes } }));
  } finally { Intl.Segmenter.prototype.segment = segment; filler.release(); cache.clear(); measured.dispose(); }
  assert.equal(funding.budget.stats().outstandingPeakBytes, 0);
});

test('runtime health: invalid SOURCE remains visible despite success of another source, without journal capture', async () => {
  const notices: string[] = [], records: string[] = [], health = new RuntimeHealth(message => notices.push(message));
  const { host, controller: c } = fixture({ diagnostic: health.sink(level => records.push(level)) });
  c.observe(demand('bad', 1, true, 'a')); c.observe(demand('good', 1, true, 'b')); c.flush();
  const a = host.calls.findIndex(call => call.request.sources?.[0]?.text === 'bad');
  const b = host.calls.findIndex(call => call.request.sources?.[0]?.text === 'good');
  host.calls[a]!.resolve({}); await settle();
  assert.equal(health.snapshot().errors, 1); assert.equal(health.snapshot().active, 1);
  assert.equal(c.workStatus('a').execution, 'unknown'); assert.ok(records.includes('ERROR'));
  host.answer(b); await settle(); assert.equal(c.workStatus('b').execution, 'acknowledged');
  assert.equal(health.snapshot().active, 1); assert.equal(notices.length, 1);
  c.remove('a'); assert.equal(health.snapshot().active, 0); assert.equal(health.snapshot().last?.state, 'released');
});

test('runtime health: expected SOURCE limit refusal and explicit native Off are not runtime errors', async () => {
  const health = new RuntimeHealth(() => {}), { host, controller: c } = fixture({ diagnostic: health.sink(() => {}) });
  c.observe(demand('x', 1, true)); c.flush(); host.fault(0, 'source_limit'); await settle();
  assert.equal(health.snapshot().errors, 0);
  c.observe(demand('y', 1, true, 'pending')); c.flush(); const pending = host.calls.at(-1)!;
  c.setEnabled(false); pending.reject(new Error('cancelled during Off')); await settle();
  assert.equal(health.snapshot().errors, 0);
});

test('runtime health: unexpected STYLE response clears only after that owner publishes valid replacement styles', async () => {
  const health = new RuntimeHealth(() => {}), { host, controller: c } = fixture({ diagnostic: health.sink(() => {}) });
  selectStyle(c); c.observe(demand('x', 1, true)); c.flush(); host.answer(0); await settle();
  assert.equal(host.calls[1]!.request.op, 'styles.resolve'); host.calls[1]!.resolve({}); await settle();
  assert.equal(health.snapshot().active, 1); assert.equal(health.snapshot().issues[0]!.operation, 'styles');
  selectStyle(c, 'replacement', 'b'.repeat(64)); c.flush(); await settle();
  const index = host.calls.length - 1; assert.equal(host.calls[index]!.request.op, 'styles.resolve');
  host.style(index); await settle(); assert.equal(health.snapshot().active, 0);
  assert.equal(health.snapshot().errors, 1); assert.equal(health.snapshot().last?.state, 'recovered');
});

test('runtime health: actual encoded frame refusal keeps no-start authority without reporting an unexpected error', async () => {
  const health = new RuntimeHealth(() => {}), { host, controller: c } = fixture({ diagnostic: health.sink(() => {}) });
  host.description.limits.request_bytes = 1024;
  c.observe(demand('"'.repeat(600), 1, true)); c.flush(); await settle();
  assert.equal(host.calls.length, 0); assert.equal(c.workStatus('source').execution, 'not_started');
  assert.equal(health.snapshot().errors, 0); assert.equal(c.stats().unsettledJobs, 0);
});

for (const rejected of [false, true]) test(`runtime health: obsolete STYLE ${rejected ? 'rejection' : 'invalid reply'} cannot reopen healthy cached rollback`, async () => {
  const health = new RuntimeHealth(() => {}), { host, controller: c } = fixture({ diagnostic: health.sink(() => {}) });
  selectStyle(c); const a = demand('echo retained', 1, true); c.observe(a); c.flush(); await paint(c, host, 0);
  selectStyle(c, 'B', 'b'.repeat(64)); c.flush();
  assert.equal(host.calls[2]!.request.op, 'styles.resolve');
  selectStyle(c); c.observe(a); c.flush(); await settle(); assert.equal(c.stats().unsettledJobs, 1);
  if (rejected) host.calls[2]!.reject(new Error('PRIVATE_OLD_THEME')); else host.calls[2]!.resolve({});
  await settle(); assert.equal(c.displayBasis('source')!.palette, syntheticSelection(0xaa, 'selected').palette);
  assert.equal(health.snapshot().errors, 0); assert.equal(health.snapshot().active, 0);
});

test('runtime health: unexpected lease-close failure belongs to the live source despite the cleanup-job sentinel', async () => {
  const health = new RuntimeHealth(() => {}), { host, controller: c } = fixture({ diagnostic: health.sink(() => {}) });
  c.observe(demand('x\n', 1)); c.flush(); host.answer(0); await settle();
  c.freeze('source'); c.flush(); await settle();
  const index = host.calls.findIndex(call => call.request.op === 'stream.close'); assert.ok(index >= 0);
  host.calls[index]!.resolve({}); await settle();
  assert.equal(health.snapshot().errors, 1); assert.match(health.snapshot().issues[0]!.operation, /^lease:/);
  c.remove('source'); assert.equal(health.snapshot().active, 0); assert.equal(health.snapshot().last?.state, 'released');
});

test('runtime health: removed owners and replacement sources cannot inherit an obsolete close failure', async () => {
  const health = new RuntimeHealth(() => {}), { host, controller: c } = fixture({ diagnostic: health.sink(() => {}) });
  c.observe(demand('x\n', 1)); c.flush(); host.answer(0); await settle(); c.freeze('source'); c.flush(); await settle();
  const index = host.calls.findIndex(call => call.request.op === 'stream.close'); assert.ok(index >= 0);
  c.remove('source'); c.observe(demand('new owner', 1, true));
  host.calls[index]!.resolve({}); await settle(); assert.equal(health.snapshot().errors, 0);
});

test('runtime health: cleanup generated by a late removed-source open cannot blame a replacement with the same key', async () => {
  const health = new RuntimeHealth(() => {}), { host, controller: c } = fixture({ diagnostic: health.sink(() => {}) });
  c.observe(demand('old\n', 1)); c.flush();
  c.remove('source'); c.observe(demand('', 1, true));
  host.answer(0); await settle(); c.flush(); await settle();
  const index = host.calls.findIndex(call => call.request.op === 'stream.close'); assert.ok(index >= 0, 'late lease still requires cleanup');
  host.calls[index]!.resolve({}); await settle();
  assert.equal(health.snapshot().errors, 0); assert.equal(health.snapshot().active, 0);
  assert.equal(c.stats().pendingCloses, 0);
});

for (const late of ['reply', 'rejection'] as const) test(`intentional suspend retains credit and retries current source after ${late}`, async () => {
  const { host, controller: c } = fixture();
  c.observe(demand('before', 1, true)); c.flush();
  const bytes = c.stats().transientBytes; assert.ok(bytes > 0);
  c.suspend(); c.retireProvider(host.generation, 'suspended'); host.ready = false; host.generation++;
  assert.equal(c.observe(demand('latest', 2, true)), false); c.flush(); await settle();
  assert.equal(c.borrowSource('source')?.text, 'before', 'inactive observation cannot replace the admitted input');
  assert.equal(host.calls.length, 1); assert.equal(c.stats().transientBytes, bytes);
  assert.equal(c.workStatus('source').fallbackEligible, false);
  if (late === 'reply') host.answer(0); else host.calls[0]!.reject(new Error('intentional close'));
  await settle(); assert.equal(c.stats().unsettledJobs, 0); assert.equal(host.acceptedClassifications.length, 0);
  host.ready = true; c.resume(); assert.equal(c.observe(demand('latest', 2, true)), true); await settle(); c.flush();
  assert.equal(host.calls.length, 2); assert.equal(host.calls[1]!.request.sources[0].text, 'latest');
  host.answer(1); await settle(); assert.equal(c.status('source')!.exact, true);
  c.flush(); await settle(); assert.equal(host.calls.length, 2);
});

test('intentional suspend preserves frozen exclusion and ordinary uncertainty during useful native re-entry', async () => {
  const { host, controller: c } = fixture();
  c.observe(demand('unknown', 1, true, 'unknown')); c.flush(); host.calls[0]!.reject(new Error('ordinary timeout')); await settle();
  c.observe(demand('freeze', 1, true, 'freeze')); c.flush();
  c.suspend(); c.retireProvider(host.generation, 'suspended'); c.freeze('freeze');
  host.generation++; host.calls[1]!.reject(new Error('intentional close')); await settle();
  assert.equal(c.workStatus('unknown').execution, 'unknown'); assert.equal(host.calls.length, 2);
  c.resume(); await settle(); assert.equal(host.calls.length, 3);
  assert.equal(host.calls[2]!.request.op, 'highlight'); assert.equal(host.calls[2]!.request.sources[0].text, 'unknown');
  assert.equal(c.workStatus('unknown').execution, 'unsettled'); assert.equal(c.workStatus('unknown').fallbackEligible, false);
  assert.equal(c.workStatus('freeze').fallbackEligible, false);
  host.answer(2); await settle(); assert.equal(c.status('unknown')!.exact, true);
  assert.equal(c.workStatus('unknown').execution, 'unknown'); assert.equal(c.workStatus('unknown').fallbackEligible, false);
  assert.equal(host.calls.length, 3, 'frozen work is never parsed during ordinary re-entry');
});

test('intentional suspend reopens an interrupted append using latest full source and retains committed annotations', async () => {
  const { host, controller: c } = fixture();
  c.observe(demand('line\ntail')); c.flush(); host.answer(0); await settle();
  c.observe(demand('line\ntails', 2)); c.flush(); assert.equal(host.calls[1]!.request.op, 'stream.append');
  const before = ranges(c);
  c.suspend(); c.retireProvider(host.generation, 'suspended'); host.generation++;
  host.answer(1); await settle(); assert.deepEqual(ranges(c), before);
  c.resume(); await settle(); c.flush();
  assert.equal(host.calls[2]!.request.op, 'stream.open'); assert.equal(host.calls[2]!.request.sources[0].text, 'line\ntails');
  assert.notEqual(host.calls[2]!.request.sources[0].key, host.calls[0]!.request.sources[0].key);
  host.answer(2); await settle(); assert.equal(c.status('source')!.acknowledgedVersion, 2);
});

test('intentional suspend retries STYLE without reparsing completed scopes', async () => {
  const { host, controller: c } = fixture();
  selectStyle(c);
  c.observe(demand('done', 1, true)); c.flush(); host.answer(0); await settle(); c.flush();
  assert.equal(host.calls[1]!.request.op, 'styles.resolve');
  c.suspend(); c.retireProvider(host.generation, 'suspended'); host.generation++;
  host.calls[1]!.reject(new Error('deliberate style interruption')); await settle();
  c.resume(); await settle(); c.flush();
  assert.equal(host.calls[2]!.request.op, 'styles.resolve');
  host.style(2); await settle();
  assert.equal(host.calls.filter(call => call.request.op === 'highlight').length, 1);
  assert.equal(c.stats().unsettledJobs, 0);
});

test('intentional suspend keeps complete source and ready styles locally reusable', async () => {
  const { host, controller: c } = fixture();
  selectStyle(c);
  c.observe(demand('done', 1, true)); c.flush(); host.answer(0); await settle(); c.flush(); host.style(1); await settle();
  const before = c.displayBasis('source'); assert.ok(before);
  c.suspend(); c.flush(); assert.equal(c.displayBasis('source')?.stamp, before.stamp);
  c.resume(); await settle(); c.flush();
  assert.equal(host.calls.length, 2); assert.equal(c.displayBasis('source')?.stamp, before.stamp);
});

for (const kind of ['owned', 'shared'] as const) test(`intentional suspend followed by Off preserves ${kind} fallback authority`, async () => {
  const { host, controller: c } = fixture(); const original = host.snapshot.bind(host);
  host.snapshot = () => ({ ...original(), kind });
  c.observe(demand('pending', 1, true)); c.flush();
  c.suspend(); c.retireProvider(host.generation, 'suspended'); c.setEnabled(false);
  assert.equal(c.workStatus('source').fallbackEligible, false, 'Off is not execution-stop proof');
  if (kind === 'owned') c.ownedStopped(host.generation);
  host.calls[0]!.reject(new Error('deliberate close')); await settle(); c.resume(); await settle();
  assert.equal(c.workStatus('source').fallbackEligible, kind === 'owned');
  assert.equal(host.calls.length, 1);
});

for (const state of ['hidden', 'removed'] as const) test(`intentional suspend does not revive a ${state} preparation owner`, async () => {
  const { host, controller: c } = fixture();
  const task = { keys: new Set(['source']), prepare() { c.observe(demand('body', 1, true)); } };
  const group = c.registerPreparation(task)!; c.queuePreparation(group); await settle();
  assert.equal(host.calls.length, 1);
  c.suspend(); c.retireProvider(host.generation, 'suspended');
  if (state === 'hidden') c.pausePreparation(group); else { c.unregisterPreparation(group); c.remove('source'); }
  host.generation++; host.calls[0]!.reject(new Error('intentional close')); await settle(); c.resume(); await settle();
  assert.equal(host.calls.length, 1);
  if (state === 'hidden') {
    c.queuePreparation(group); await settle(); assert.equal(host.calls.length, 2);
    host.answer(1); await settle(); assert.equal(c.status('source')!.exact, true);
  }
});

for (const kind of ['owned', 'shared'] as const) test(`intentional suspend failed reacquisition preserves ${kind} fallback authority`, async () => {
  const { host, controller: c } = fixture(); const original = host.snapshot.bind(host);
  let availability: 'initializing' | 'unavailable' = 'initializing';
  host.snapshot = () => host.ready ? { ...original(), kind } : { ...original(), availability };
  c.observe(demand('pending', 1, true)); c.flush();
  c.suspend(); c.retireProvider(host.generation, 'suspended'); host.ready = false; host.generation++;
  if (kind === 'owned') c.ownedStopped(host.generation - 1);
  host.calls[0]!.reject(new Error('deliberate close')); await settle(); c.resume(); await settle();
  assert.equal(c.workStatus('source').fallbackEligible, false, 'pending reacquisition keeps native recovery priority');
  availability = 'unavailable'; c.flush();
  assert.equal(c.workStatus('source').fallbackEligible, kind === 'owned', 'terminal failure permits only already-proven fallback');
  assert.equal(host.calls.length, 1);
});


for (const changeDuringPreparation of [false, true]) test(changeDuringPreparation
  ? 'reentrant selection change preserves the same two-entry host-turn quota'
  : 'active selection preserves the two-entry quota across direct flushes and microtasks', { timeout: 12000 }, async t => {
  const { controller: c, host } = fixture(); host.ready = false;
  if (!changeDuringPreparation) selectStyle(c);
  const visits: number[] = [];
  const tasks = Array.from({ length: 3 }, (_, index) => ({ keys: new Set<string>(), requiresCredit() { return false; }, prepare() {
    visits.push(index); if (changeDuringPreparation && index === 2) selectStyle(c);
  } }));
  const heldVisits = changeDuringPreparation ? [2] : [2, 1];
  let retained!: () => void;
  const yielding = new Promise<void>(resolve => { retained = resolve; });
  const resume = c.resumePreparation;
  let release: (() => void) | undefined, held = false, completed = false;
  t.mock.method(c, 'resumePreparation', function(this: SourceExecution) {
    if (!held) { held = true; release = () => resume.call(this); retained(); return; }
    return resume.call(this);
  });
  try {
    for (const task of tasks) c.queuePreparation(c.registerPreparation(task)!, true);
    await yielding;
    assert.deepEqual(visits, heldVisits, 'a selection-triggered revisit consumes the same two-entry quota');
    assert.equal(c.stats().unsettledJobs, 0);
    c.flush(); await Promise.resolve(); c.flush(); await Promise.resolve(); c.flush();
    assert.deepEqual(visits, heldVisits, 'direct flushes and microtasks do not reset the held host-turn quota');
    const completion = c.whenSettled(); void completion.then(() => { completed = true; });
    await turn(); assert.equal(completed, false, 'the held continuation still owns completion');
    assert.deepEqual(visits, heldVisits);
    assert.ok(release); const next = release; release = undefined; next();
    assert.equal(await awaitFixture(completion), true);
    assert.deepEqual(visits, [2, 1, 0], 'the host-turn continuation visits only the remaining entry');
    assert.equal(host.calls.length, 0);
  } finally { release?.(); c.dispose(); }
});

test('completion boundary: yielded preparation and its reentrant queue drain without native jobs', { timeout: 12000 }, async t => {
  const { controller: c, host } = fixture(); host.ready = false;
  const visits: number[] = [];
  const tail = { keys: new Set<string>(), prepare() { visits.push(3); }, requiresCredit() { return false; } };
  const tailGroup = c.registerPreparation(tail)!;
  const tasks = Array.from({ length: 3 }, (_, index) => ({ keys: new Set<string>(), requiresCredit() { return false; }, prepare() {
    visits.push(index); if (index === 0) c.queuePreparation(tailGroup, true);
  } }));
  let retained!: () => void;
  const yielding = new Promise<void>(resolve => { retained = resolve; });
  const resume = c.resumePreparation;
  let release: (() => void) | undefined, held = false, completed = false;
  t.mock.method(c, 'resumePreparation', function(this: SourceExecution) {
    if (!held) { held = true; release = () => resume.call(this); retained(); return; }
    return resume.call(this);
  });
  try {
    for (const task of tasks) c.queuePreparation(c.registerPreparation(task)!, true);
    await yielding;
    assert.deepEqual(visits, [2, 1], 'normal two-owner quota yielded with preparation still queued');
    assert.equal(c.stats().unsettledJobs, 0);
    const completion = c.whenSettled(); void completion.then(() => { completed = true; });
    await turn(); assert.equal(completed, false, 'queued continuation, not native jobs, owns completion');
    assert.deepEqual(visits, [2, 1], 'observation must not flush or resume held work');
    assert.ok(release); const next = release; release = undefined; next();
    assert.equal(await awaitFixture(completion), true);
    assert.deepEqual(visits, [2, 1, 0, 3], 'reentrant preparation is included without another explicit flush');
    assert.equal(host.calls.length, 0);
  } finally { release?.(); }
});

for (const action of ['suspend', 'dispose', 'off'] as const) test(`completion boundary: ${action} cancels the current wait without claiming held RPC success`, async () => {
  const { controller: c, host } = fixture();
  c.observe(demand('held', 1, true)); c.flush();
  const completion = c.whenSettled();
  if (action === 'off') c.setEnabled(false); else c[action]();
  assert.equal(await awaitFixture(completion), false);
  assert.equal(c.stats().unsettledJobs, 1, 'observation cancellation does not refund physical credit');
  host.answer(0); await settle();
  assert.equal(c.stats().unsettledJobs, 0);
});


test('completion boundary: Native Off still awaits queued local preparation', { timeout: 12000 }, async () => {
  const { controller: c, host } = fixture(); c.setEnabled(false);
  let prepared = 0;
  const tasks = Array.from({ length: 3 }, () => ({ keys: new Set<string>(), requiresCredit() { return false; }, prepare() { prepared++; } }));
  for (const task of tasks) c.queuePreparation(c.registerPreparation(task)!, true);
  assert.equal(await awaitFixture(c.whenSettled()), true);
  assert.equal(prepared, 3); assert.equal(host.calls.length, 0);
});

function detachedCompletionOwner(host: Host) {
  const controller = new SourceExecution(host, { deadlineMs: 1000 });
  controller.observe(demand('held completion', 1, true)); controller.flush();
  return { weak: new WeakRef(controller), completion: controller.whenSettled() };
}
test('completion boundary: pending observation does not retain an abandoned source owner or refund its held RPC', { timeout: 12000 }, async () => {
  assert.equal(typeof global.gc, 'function');
  const host = new Host(), first = detachedCompletionOwner(host);
  const second = new SourceExecution(host, { deadlineMs: 1000 });
  try {
    second.observe(demand('active peer', 1, true)); second.flush();
    for (let i = 0; i < 60; i++) { await turn(); global.gc!(); await turn(); if (!first.weak.deref()) break; }
    assert.equal(first.weak.deref() === undefined, true);
    assert.equal(await awaitFixture(first.completion), false, 'existing owner finalization cancels the shared observation');
    assert.equal(second.stats().globalUnsettledJobs, 2, 'collection does not manufacture physical settlement');
    host.answer(0); host.answer(1); await settle();
    assert.equal(second.stats().globalUnsettledJobs, 0);
  } finally { second.dispose(); for (let i = 0; i < host.calls.length; i++) host.answer(i); await settle(); }
});


for (const idleSibling of [false, true]) for (const withdrawal of ['unregister', 'pause'] as const) test(`completion boundary: ${withdrawal} of the sole credit-blocked preparation${idleSibling ? ' with an unpaused idle sibling' : ''} does not await another controller`, { timeout: 12000 }, async () => {
  const busy = fixture(), waiting = fixture();
  busy.controller.observe(demand('held a', 1, true, 'a')); busy.controller.observe(demand('held b', 1, true, 'b')); busy.controller.flush();
  let prepared = 0;
  const idle = { keys: new Set<string>(), requiresCredit() { return true; }, needsRefresh() { return false; }, prepare() { assert.fail('an idle sibling is not queued preparation'); } };
  if (idleSibling) waiting.controller.registerPreparation(idle);
  const preparation = { keys: new Set<string>(), requiresCredit() { return true; }, needsRefresh() { return false; }, prepare() { prepared++; } };
  const group = waiting.controller.registerPreparation(preparation)!;
  try {
    waiting.controller.queuePreparation(group); await turn();
    assert.equal(busy.controller.stats().globalUnsettledJobs, 2); assert.equal(waiting.controller.stats().unsettledJobs, 0);
    const completion = waiting.controller.whenSettled();
    if (withdrawal === 'pause') waiting.controller.pausePreparation(group); else waiting.controller.unregisterPreparation(group);
    assert.equal(await awaitFixture(completion), true, 'withdrawn work must finish while unrelated physical jobs remain held');
    assert.equal(prepared, 0); assert.equal(waiting.host.calls.length, 0);
    assert.equal(busy.controller.stats().globalUnsettledJobs, 2, 'observation cannot refund or settle the peer jobs');
  } finally { busy.host.answer(0); busy.host.answer(1); await settle(); }
});

test('completion boundary: withdrawing one credit-blocked preparation cannot hide another queued preparation', { timeout: 12000 }, async () => {
  const busy = fixture(), waiting = fixture();
  busy.controller.observe(demand('held a', 1, true, 'a')); busy.controller.observe(demand('held b', 1, true, 'b')); busy.controller.flush();
  let prepared = 0;
  const remaining = { keys: new Set<string>(), requiresCredit() { return true; }, needsRefresh() { return false; }, prepare() { prepared++; } };
  const withdrawn = { keys: new Set<string>(), requiresCredit() { return true; }, needsRefresh() { return false; }, prepare() { assert.fail('withdrawn preparation cannot run'); } };
  const keep = waiting.controller.registerPreparation(remaining)!, remove = waiting.controller.registerPreparation(withdrawn)!;
  try {
    waiting.controller.queuePreparation(keep); waiting.controller.queuePreparation(remove); await turn();
    const completion = waiting.controller.whenSettled(); let completed = false;
    void completion.then(() => { completed = true; });
    waiting.controller.unregisterPreparation(remove); await turn();
    assert.equal(completed, false, 'the other genuinely queued preparation still owns completion'); assert.equal(prepared, 0);
    busy.host.answer(0); busy.host.answer(1);
    assert.equal(await awaitFixture(completion), true); assert.equal(prepared, 1);
  } finally { busy.host.answer(0); busy.host.answer(1); await settle(); }
});


for (const withdrawal of ['remove', 'freeze', 'refuse', 'empty'] as const) test(`completion boundary: SOURCE ${withdrawal} withdraws queued work without refunding peer credit`, { timeout: 12000 }, async () => {
  const busy = fixture(), waiting = fixture();
  busy.controller.observe(demand('held a', 1, true, 'a')); busy.controller.observe(demand('held b', 1, true, 'b')); busy.controller.flush();
  waiting.controller.observe(demand('withdrawn source', 1, true)); waiting.controller.flush();
  const completion = waiting.controller.whenSettled();
  try {
    if (withdrawal === 'remove' || withdrawal === 'freeze') waiting.controller[withdrawal]('source');
    else waiting.controller.observe(demand(withdrawal === 'empty' ? '' : 'x'.repeat(HIGHLIGHT_LIMITS.sourceBytes + 1), 2, true));
    assert.equal(await awaitFixture(completion), true);
    assert.equal(waiting.host.calls.length, 0); assert.equal(waiting.controller.stats().unsettledJobs, 0);
    assert.equal(busy.controller.stats().globalUnsettledJobs, 2);
    if (withdrawal === 'freeze') assert.equal(waiting.controller.workStatus('source').fallbackEligible, false, 'reconciliation cannot strengthen frozen fallback authority');
  } finally { busy.host.answer(0); busy.host.answer(1); await settle(); }
});

test('completion boundary: withdrawing desired STYLE does not wait on unrelated native jobs', { timeout: 12000 }, async () => {
  const busy = fixture(), waiting = fixture();
  busy.controller.observe(demand('held a', 1, true, 'a')); busy.controller.observe(demand('held b', 1, true, 'b')); busy.controller.flush();
  const preparation = { keys: new Set<string>(), requiresCredit() { return false; }, needsRefresh() { return false; }, prepare() { assert.fail('palette-only demand does not queue preparation'); } };
  const group = waiting.controller.registerPreparation(preparation)!;
  waiting.controller.updatePreparation(group); waiting.controller.setStyleSelection(syntheticSelection(0xaa, 'selected'));
  try {
    await turn();
    const completion = waiting.controller.whenSettled(); waiting.controller.setStyleSelection(undefined);
    assert.equal(await awaitFixture(completion), true);
    assert.equal(waiting.host.calls.length, 0); assert.equal(busy.controller.stats().globalUnsettledJobs, 2);
  } finally { busy.host.answer(0); busy.host.answer(1); await settle(); }

  const target = fixture(), peer = fixture(), c = target.controller;
  const input = demand('echo selected', 1, true);
  const withSource = { keys: new Set([input.key]), requiresCredit() { return false; }, needsRefresh() { return false; },
    prepare() { c.observe(input); } };
  const remoteGroup = c.registerPreparation(withSource); assert.ok(remoteGroup);
  c.queuePreparation(remoteGroup, true); c.flush();
  assert.equal(target.host.calls[0]?.request.op, 'highlight');
  target.host.answer(0); await settle();
  assert.equal(c.status(input.key)?.acknowledgedVersion, input.version);
  assert.deepEqual(ranges(c, input.key), [[0, Buffer.byteLength(input.text), true]]);

  peer.controller.observe(demand('peer a', 1, true, 'a')); peer.controller.observe(demand('peer b', 1, true, 'b')); peer.controller.flush();
  const selection = syntheticSelection(2, 'remote');
  try {
    assert.equal(c.setStyleSelection(selection), true); await turn();
    const completion = c.whenSettled(); let completed: boolean | undefined;
    void completion.then(value => { completed = value; }); await turn();
    assert.equal(completed, undefined, 'nonempty uncached STYLE remains pending without physical credit');
    assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().globalUnsettledJobs, 2);
    assert.equal(target.host.calls.length, 1);

    assert.equal(c.setStyleSelection(undefined), true);
    const settled = await awaitFixture(completion).catch(cause => {
      throw new Error('queued STYLE did not settle while unrelated native replies remained held', { cause });
    });
    assert.equal(settled, true, 'withdrawing queued STYLE is ordinary completion, not cancellation');
    assert.equal(c.stats().globalUnsettledJobs, 2);

    peer.host.answer(0); peer.host.answer(1); await settle();
    assert.deepEqual(target.host.calls.map(call => call.request.op), ['highlight'], 'withdrawn STYLE cannot dispatch on the credit wake');
    assert.equal(c.displayBasis(input.key), undefined);

    assert.equal(c.setStyleSelection(selection), true); await settle();
    const resumed = target.host.calls[1]?.request;
    assert.equal(resumed?.op, 'styles.resolve'); assert.deepEqual(resumed?.contexts, [[0, 1]]);
    assert.equal(fingerprintRules(resumed?.rules), selectionRuleFingerprint(selection));
    target.host.style(1, 88); assert.equal(await awaitFixture(c.whenSettled()), true);
    const display = displaySnapshot(c, input.key);
    assert.equal(display?.version, input.version); assert.equal(display?.text, input.text);
    assert.deepEqual(display?.spans.map(({ style }) => style.foreground), [{ kind: 'rgb', r: 88, g: 120, b: 160 }]);
    assert.deepEqual(target.host.calls.map(call => call.request.op), ['highlight', 'styles.resolve']);
    assert.equal(remoteGroup.preparation.deref() === withSource, true, 'the test retains its registered preparation through validation');
  } finally { peer.host.answer(0); peer.host.answer(1); await settle(); }
});

for (const withdrawal of ['pause', 'unregister', 'remove', 'freeze', 'style'] as const) test(`completion boundary: repeated no-op ${withdrawal} cannot reconcile another queued registration`, { timeout: 12000 }, async t => {
  const busy = fixture(), waiting = fixture(), c = waiting.controller;
  busy.controller.observe(demand('held a', 1, true, 'a')); busy.controller.observe(demand('held b', 1, true, 'b')); busy.controller.flush();
  let prepared = 0, wakes = 0;
  const remaining = { keys: new Set<string>(), requiresCredit() { return true; }, needsRefresh() { return false; }, prepare() { prepared++; } };
  c.queuePreparation(c.registerPreparation(remaining)!);
  const withdrawn = { keys: new Set<string>(), requiresCredit() { return true; }, needsRefresh() { return false; }, prepare() { assert.fail('withdrawn preparation cannot run'); } };
  const group = c.registerPreparation(withdrawn)!;
  if (withdrawal === 'pause' || withdrawal === 'unregister') c.queuePreparation(group);
  else if (withdrawal === 'style') { c.updatePreparation(group); selectStyle(c); }
  else c.observe(demand('withdrawn source', 1, true));
  const wake = c.wake;
  t.mock.method(c, 'wake', function(this: SourceExecution) { wakes++; return wake.call(this); });
  const withdraw = () => {
    if (withdrawal === 'pause') c.pausePreparation(group);
    else if (withdrawal === 'unregister') c.unregisterPreparation(group);
    else if (withdrawal === 'style') c.setStyleSelection(undefined);
    else c[withdrawal]('source');
  };
  try {
    await turn(); const completion = c.whenSettled(); let completed = false;
    void completion.then(() => { completed = true; });
    withdraw(); assert.equal(wakes, 1, 'one real withdrawal starts ordinary reconciliation');
    await turn(); assert.equal(completed, false); assert.equal(prepared, 0);
    for (let i = 0; i < 20; i++) withdraw();
    await turn(); assert.equal(wakes, 1, 'no-op withdrawal must not requeue a still-blocked controller');
    assert.equal(completed, false); assert.equal(waiting.host.calls.length, 0);
    assert.equal(busy.controller.stats().globalUnsettledJobs, 2);
    busy.host.answer(0); busy.host.answer(1);
    assert.equal(await awaitFixture(completion), true); assert.equal(prepared, 1);
  } finally { busy.host.answer(0); busy.host.answer(1); await settle(); }
});


test('completion boundary: preparation release reconciles only after all member sources are removed', { timeout: 12000 }, async t => {
  const busy = fixture(), waiting = fixture(), c = waiting.controller;
  busy.controller.observe(demand('held a', 1, true, 'a')); busy.controller.observe(demand('held b', 1, true, 'b')); busy.controller.flush();
  const preparation = { keys: new Set(['first', 'second']), requiresCredit() { return false; }, needsRefresh() { return false; }, prepare() {
    c.observe(demand('first', 1, true, 'first')); c.observe(demand('second', 1, true, 'second'));
  } };
  const group = c.registerPreparation(preparation)!; c.queuePreparation(group, true); await turn();
  const completion = c.whenSettled(), bytes = c.stats().globalTransientBytes, wake = c.wake; let wakes = 0;
  t.mock.method(c, 'wake', function(this: SourceExecution) {
    wakes++; assert.equal(this.workStatus('first').version, undefined); assert.equal(this.workStatus('second').version, undefined);
    return wake.call(this);
  });
  try {
    c.unregisterPreparation(group); assert.equal(await awaitFixture(completion), true);
    assert.equal(wakes, 1); assert.equal(c.stats().sourceRecords, 0); assert.equal(waiting.host.calls.length, 0);
    assert.equal(c.stats().globalTransientBytes, bytes); assert.equal(c.stats().globalUnsettledJobs, 2);
  } finally { busy.host.answer(0); busy.host.answer(1); await settle(); }
});

test('completion boundary: withdrawal reconciliation preserves LIFO and the ordinary host-turn quota', { timeout: 12000 }, async t => {
  const busy = fixture(), waiting = fixture(), c = waiting.controller;
  busy.controller.observe(demand('held a', 1, true, 'a')); busy.controller.observe(demand('held b', 1, true, 'b')); busy.controller.flush();
  const visits: number[] = [];
  const tasks = Array.from({ length: 5 }, (_, index) => ({ keys: new Set<string>(), requiresCredit() { return true; }, needsRefresh() { return false; }, prepare() { visits.push(index); } }));
  for (const task of tasks) c.queuePreparation(c.registerPreparation(task)!);
  c.observe(demand('withdrawn newest', 1, true)); await turn();
  let held!: () => void, release: (() => void) | undefined;
  const yielding = new Promise<void>(resolve => { held = resolve; }), resume = c.resumePreparation;
  t.mock.method(c, 'resumePreparation', function(this: SourceExecution) {
    if (!release) { release = () => resume.call(this); held(); return; }
    return resume.call(this);
  });
  try {
    const completion = c.whenSettled(); let completed = false; void completion.then(() => { completed = true; });
    c.remove('source'); await turn();
    assert.deepEqual(visits, []); assert.equal(c.stats().globalUnsettledJobs, 2); assert.equal(waiting.host.calls.length, 0);
    busy.host.answer(0); busy.host.answer(1); await awaitFixture(yielding);
    assert.deepEqual(visits, [4, 3]); assert.equal(completed, false, 'withdrawal cannot bypass the actual two-owner continuation');
    assert.ok(release); release(); assert.equal(await awaitFixture(completion), true);
    assert.deepEqual(visits, [4, 3, 2, 1, 0]); assert.equal(waiting.host.calls.length, 0);
  } finally { release?.(); busy.host.answer(0); busy.host.answer(1); await settle(); }
});

test('completion boundary: SOURCE freeze re-registers genuinely blocked retained STYLE work', { timeout: 12000 }, async t => {
  const waiting = await pendingStyle(); waiting.host.style(1); await settle();
  const busy = fixture(), c = waiting.controller;
  busy.controller.observe(demand('held a', 1, true, 'a')); busy.controller.observe(demand('held b', 1, true, 'b')); busy.controller.flush();
  let dispatched!: () => void; const styling = new Promise<void>(resolve => { dispatched = resolve; });
  const request = waiting.host.request;
  t.mock.method(waiting.host, 'request', function(this: Host, ...args: Parameters<Host['request']>) {
    const result = request.apply(this, args); if (args[1].op === 'styles.resolve') dispatched(); return result;
  });
  selectStyle(c, 'replacement', 'b'.repeat(64)); await turn();
  const completion = c.whenSettled(); let completed = false; void completion.then(() => { completed = true; });
  try {
    c.freeze('source'); await turn();
    assert.equal(completed, false); assert.equal(waiting.host.calls.length, 2); assert.equal(c.stats().globalUnsettledJobs, 2);
    busy.host.answer(0); busy.host.answer(1); await awaitFixture(styling);
    assert.equal(waiting.host.calls.length, 3); assert.equal(waiting.host.calls[2]!.request.op, 'styles.resolve');
    waiting.host.style(2); assert.equal(await awaitFixture(completion), true);
    assert.equal(c.workStatus('source').fallbackEligible, false); assert.equal(waiting.host.calls.filter(call => call.request.op === 'highlight').length, 1);
  } finally { busy.host.answer(0); busy.host.answer(1); await settle(); }
});


for (const queuedSibling of [false, true]) test(`completion boundary: another card's geometry eviction withdraws SOURCE${queuedSibling ? ' but preserves queued preparation' : ''}`, { timeout: 12000 }, async () => {
  const busy = fixture(), waiting = fixture(), c = waiting.controller;
  busy.controller.observe(demand('held a', 1, true, 'a')); busy.controller.observe(demand('held b', 1, true, 'b')); busy.controller.flush();
  c.observe(demand('never admitted', 1, true)); c.flush();
  let prepared = 0;
  const remaining = { keys: new Set<string>(), requiresCredit() { return true; }, needsRefresh() { return false; }, prepare() { prepared++; } };
  if (queuedSibling) c.queuePreparation(c.registerPreparation(remaining)!);
  const other = { keys: new Set<string>(), needsRefresh() { return false; }, prepare() { assert.fail('geometry funding is not a preparation demand'); } };
  const group = c.registerPreparation(other)!, funding = c.geometryFunding(group)!;
  await turn(); const completion = c.whenSettled(), bytes = c.stats().globalTransientBytes;
  let completed = false; void completion.then(() => { completed = true; });
  try {
    funding.grant(funding.budget.limit)?.close();
    assert.equal(c.status('source')!.generation, undefined, 'another card normal funding consumes a real SOURCE eviction receipt');
    assert.equal(c.stats().globalTransientBytes, bytes); assert.equal(c.stats().globalUnsettledJobs, 2);
    assert.equal(waiting.host.calls.length, 0);
    if (queuedSibling) {
      await turn(); assert.equal(completed, false); assert.equal(prepared, 0);
      busy.host.answer(0); busy.host.answer(1);
    }
    assert.equal(await awaitFixture(completion), true); assert.equal(prepared, queuedSibling ? 1 : 0);
  } finally { busy.host.answer(0); busy.host.answer(1); await settle(); }
});

test('completion boundary: another card evicts the last frozen STYLE basis without releasing peer credit', { timeout: 12000 }, async () => {
  const waiting = await pendingStyle(); waiting.host.style(1); await settle(); const c = waiting.controller;
  c.freeze('source'); assert.equal(await awaitFixture(c.whenSettled()), true); assert.ok(c.displayBasis('source'));
  const busy = fixture(); busy.controller.observe(demand('held a', 1, true, 'a')); busy.controller.observe(demand('held b', 1, true, 'b')); busy.controller.flush();
  const other = { keys: new Set<string>(), needsRefresh() { return false; }, prepare() { assert.fail('geometry funding is not a preparation demand'); } };
  const funding = c.geometryFunding(c.registerPreparation(other)!)!;
  selectStyle(c, 'replacement', 'b'.repeat(64)); await turn();
  const completion = c.whenSettled(), bytes = c.stats().globalTransientBytes;
  try {
    funding.grant(funding.budget.limit)?.close();
    assert.equal(c.displayBasis('source'), undefined, 'the real release receipt detached the previous frozen basis');
    assert.equal(await awaitFixture(completion), true);
    assert.equal(c.workStatus('source').fallbackEligible, false); assert.equal(waiting.host.calls.length, 2);
    assert.equal(c.stats().globalUnsettledJobs, 2); assert.equal(c.stats().globalTransientBytes, bytes);
  } finally { busy.host.answer(0); busy.host.answer(1); await settle(); }
});

test('completion boundary: retention withdrawal preserves a genuinely queued lease close', { timeout: 12000 }, async t => {
  const waiting = fixture(), c = waiting.controller;
  c.observe(demand('echo first\n', 1, false)); c.flush(); waiting.host.answer(0); await settle();
  const busy = fixture(); busy.controller.observe(demand('held a', 1, true, 'a')); busy.controller.observe(demand('held b', 1, true, 'b')); busy.controller.flush();
  c.observe(demand('echo first\necho next', 2, false)); c.flush();
  let closed!: () => void; const closing = new Promise<void>(resolve => { closed = resolve; }), request = waiting.host.request;
  t.mock.method(waiting.host, 'request', function(this: Host, ...args: Parameters<Host['request']>) {
    const result = request.apply(this, args); if (args[1].op === 'stream.close') closed(); return result;
  });
  const completion = c.whenSettled(); let completed = false; void completion.then(() => { completed = true; });
  const funding = c.geometryFunding()!;
  try {
    funding.grant(funding.budget.limit)?.close(); await turn();
    assert.equal(c.status('source')!.generation, undefined); assert.equal(completed, false, 'an actual queued close is still owned work');
    assert.equal(waiting.host.calls.length, 1); assert.equal(c.stats().globalUnsettledJobs, 2);
    busy.host.answer(0); busy.host.answer(1); await awaitFixture(closing);
    assert.equal(waiting.host.calls.length, 2); assert.equal(waiting.host.calls[1]!.request.op, 'stream.close');
    waiting.host.answer(1); assert.equal(await awaitFixture(completion), true);
  } finally { busy.host.answer(0); busy.host.answer(1); for (let i = 1; i < waiting.host.calls.length; i++) waiting.host.answer(i); await settle(); }
});
