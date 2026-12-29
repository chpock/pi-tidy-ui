import '../../../fixtures/test-guard.mjs';
import { compileStyleAnsi } from '../../../../src/appearance/style-ansi.ts';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { highlightCode } from '@earendil-works/pi-coding-agent';
import { getThemeByName, setThemeInstance } from '../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
import { CardSources, type CardPreparation } from '../../../../src/syntax/cards.ts';
import type { CardDisplayInput } from '../../../../src/cards/display-input.ts';
import type { PreparedCard, ReadyCardPaint } from '../../../../src/rendering/card-values.ts';
import { DataCharge } from '../../../../src/resources/data-budget.ts';
import type { DiagnosticSink } from '../../../../src/diagnostics/diagnostics.ts';
import { SourceExecution, type SourceWorkGroup } from '../../../../src/highlighting/source-execution.ts';
import { fingerprintRules } from '../../../../src/occipital/wire/style-rules.ts';
import { CARD_ROLES } from '../../../../src/appearance/card-roles.ts';
import { RequestFailure } from '../../../../src/occipital/request-failure.ts';
import { resolveTheme } from '../../../../src/themes/selection.ts';
import { sampleOwnedPalette } from '../../../../src/themes/owned-palette.ts';
import { semanticDescriptor } from '../../../fixtures/native/semantic-provider.ts';
import { reflow } from '../../../../src/rendering/measured-rows.ts';
import { paintFlat } from '../../../../src/rendering/flat-paint.ts';
import { stripVTControlCharacters } from 'node:util';
import { RETENTION_LIMITS } from '../../../../src/highlighting/storage/retention.ts';
import { SyntaxClient } from '../../../../src/application/syntax-client.ts';
import type { ProviderTransport } from '../../../../src/occipital/provider.ts';
import type { TransportEnd } from '../../../../src/occipital/transport-end.ts';
import { awaitFixture } from '../../../fixtures/contracts/await-fixture.ts';
import { type Frame, type Owner, fileInput, withFileCall, withBashCall, bash, written, edited, fixture, settle, inspect, weakFilePayloads, cardState, command, style, themeReady, disposeCardFixtures } from './support/card-fixture.ts';

afterEach(disposeCardFixtures);

function sourceWorkRegistry(sources: SourceExecution) {
  return Reflect.get(sources, 'work') as { size: number; has(group: SourceWorkGroup): boolean };
}

function detachedConsumerCard(f: ReturnType<typeof fixture>, owner: Owner) {
  const consumer = f.createConsumer();
  assert.equal(f.updateConsumer(consumer, owner, written('target row one\ntarget row two')), true);
  const state = cardState(consumer, owner); assert.ok(state?.ticket?.work); assert.equal(state.display?.kind, 'file');
  if (state.display?.kind !== 'file') assert.fail('the target must own a prepared FILE display');
  const rows = state.display.rows, measured = rows.find(row => row.region)?.region?.measured;
  assert.ok(measured?.isValid, 'the target must have a paid measured row');
  const consumerRef = new WeakRef(consumer), stateRef = new WeakRef(state), rowsRef = new WeakRef(rows), measuredRef = new WeakRef(measured);
  return {
    consumer: consumerRef, state: stateRef, rows: rowsRef, measured: measuredRef,
    group: state.ticket.work, groupId: state.ticket.work.id,
    initiallyLive: { consumer: consumerRef.deref() === consumer, state: stateRef.deref() === state, rows: rowsRef.deref() === rows, measured: measuredRef.deref() === measured },
    paid: { descriptorBytes: state.ticket.descriptorCharge?.bytes ?? 0, paintBytes: state.paint?.charge.bytes ?? 0,
      leaseValid: state.paletteInput?.isValid === true }
  };
}

type SlotDiagnostic = { key: string; version: number; outcome: string; execution: string; fallbackEligible: boolean; submitted: number;
  status: { version: number | undefined; execution: string; fallbackEligible: boolean } };

type SourceObservation = { key: string; version: number };

function diagnosticCardFixture() {
  const diagnostics: SlotDiagnostic[] = [], submitted: SourceObservation[] = [], unregistered: number[] = [];
  let onSecond: (() => void) | undefined, reentryError: string | undefined, reentryInvoked = false;
  let readStatus: ((key: string) => ReturnType<SourceExecution['workStatus']>) | undefined;
  const diagnostic: DiagnosticSink = (level, area, explanation, fields) => {
    if (level !== 'DEBUG' || area !== 'syntax' || explanation !== 'Syntax work evaluated outside render'
      || typeof fields?.source !== 'string' || typeof fields.version !== 'number' || typeof fields.outcome !== 'string'
      || typeof fields.execution !== 'string' || typeof fields.fallbackEligible !== 'boolean') return;
    const status = readStatus?.(fields.source);
    diagnostics.push({ key: fields.source, version: fields.version, outcome: fields.outcome, execution: fields.execution,
      fallbackEligible: fields.fallbackEligible, submitted: submitted.length,
      status: { version: status?.version, execution: status?.execution ?? 'missing', fallbackEligible: status?.fallbackEligible ?? false } });
    if (diagnostics.length === 2 && onSecond) {
      const action = onSecond; onSecond = undefined; reentryInvoked = true;
      try { action(); } catch (error) { reentryError = error instanceof Error ? error.message : String(error); }
    }
  };
  const f = fixture(true, {}, undefined, diagnostic), observe = f.sources.observe.bind(f.sources), unregister = f.sources.unregisterPreparation.bind(f.sources);
  readStatus = key => f.sources.workStatus(key);
  f.sources.observe = demand => { submitted.push({ key: demand.key, version: demand.version }); return observe(demand); };
  f.sources.unregisterPreparation = group => { unregistered.push(group.id); unregister(group); };
  return { f, diagnostics, submitted, unregistered, get reentryInvoked() { return reentryInvoked; }, get reentryError() { return reentryError; },
    reenterOnSecond(action: () => void) { onSecond = action; } };
}

const threeFragmentEdit = '-1 #!/usr/bin/env python3\n+1 #!/usr/bin/env ruby\n 2 \t😀\n-3 \n+3 xé\n 4 tail\n  ...\n-9 名\n+9 Z\n-11 end\n+11 end2';

async function rejectPendingSourceCalls(f: ReturnType<typeof fixture>) {
  for (let round = 0; round < 16; round++) {
    const pending = f.calls.flatMap((call, index) => call.done ? [] : [index]);
    if (!pending.length) break;
    for (const index of pending) f.fault(index);
    await settle();
  }
  assert.equal(f.calls.every(call => call.done), true, 'all held source requests settle');
  const stats = f.sources.stats();
  assert.equal(stats.globalUnsettledJobs, 0); assert.equal(stats.globalTransientBytes, 0);
}

function sourceIdentities(f: ReturnType<typeof fixture>, owner: Owner) {
  return f.cards.identities(owner).map(({ key, version }) => ({ key, version }));
}

function assertDiagnosticStatus(events: SlotDiagnostic[]) {
  assert.deepEqual(events.map(({ key, version, execution, fallbackEligible, status }) => ({ key, version, execution, fallbackEligible, status })),
    events.map(({ key, version, execution, fallbackEligible }) => ({ key, version, execution, fallbackEligible,
      status: { version, execution, fallbackEligible } })), 'each observer captured the real post-request work status');
}

test('a completed preview parse must not start STYLE after the file has expanded', async () => {
  const accepted: { version: number; bytes: number }[] = [];
  const f = fixture(true, { diagnostic(_level, _area, message, fields) {
    if (message === 'Validated native result accepted' && typeof fields?.version === 'number' && typeof fields.sourceBytes === 'number')
      accepted.push({ version: fields.version, bytes: fields.sourceBytes });
  } }), owner = {};
  f.theme();
  const preview = Array.from({ length: 10 }, (_, i) => `const x${i} = ${i};`).join('\n');
  const full = `${preview}\nconst tail = 10;`;
  f.use(owner, { ...written(full), viewMode: 'preview' });
  await settle();
  assert.deepEqual(f.calls.map(c => c.request.op), ['highlight']);
  const request = f.calls[0]!.request.sources[0];
  assert.equal(request.text, preview);

  // Resolve first so the controller accepts the preview reply, but queue the expanded
  // view before the next work turn can request styles for that preview.
  f.answerSource(0, preview);
  f.use(owner, { ...written(full, 2), viewMode: 'full' });
  await settle();
  assert.deepEqual(accepted, [{ version: request.source_version, bytes: Buffer.byteLength(preview) }]);
  assert.equal(f.sources.stats().staleReplies, 0);
  assert.deepEqual(f.calls.map(c => c.request.op), ['highlight', 'highlight']);
  assert.equal(f.calls[1]!.request.sources[0].text, full);
  f.answerSource(1, full);
  await settle();
  assert.deepEqual(f.calls.map(c => c.request.op), ['highlight', 'highlight', 'styles.resolve']);
  f.answerStyle(2);
  await settle();
  const [slot] = f.cards.identities(owner);
  assert.ok(slot);
  assert.equal(f.sources.status(slot.key)?.acknowledgedVersion, slot.version);
  inspect(f, owner, (_display, paint) => {
    assert.equal(paint.basis(slot.key, text => assert.equal(text, full)), true);
  });
  assert.equal(f.sources.stats().globalUnsettledJobs, 0);
});

test('an in-flight preview STYLE reply still paints an identical expanded file under occupied credit', async () => {
  const f = fixture(true), owner = {}, first = {}, second = {}, text = 'const n = 1;';
  f.theme();
  f.use(owner, { ...written(text), viewMode: 'preview' });
  await settle();
  f.answerSource(0, text);
  await settle();
  assert.deepEqual(f.calls.map(c => c.request.op), ['highlight', 'styles.resolve']);
  f.use(first, written('first'));
  f.use(second, written('second'));
  await settle();
  assert.equal(f.calls.length, 3);
  // Expansion selects the same text. The pending peer takes the last slot when
  // the STYLE reply arrives, before the full view becomes useful.
  assert.equal(f.update(owner, { ...written(text, 2), viewMode: 'full' }), true);
  f.answerStyle(1);
  await settle();
  assert.deepEqual(f.calls.map(c => c.request.op), ['highlight', 'styles.resolve', 'highlight', 'highlight']);
  assert.equal(f.sources.stats().globalUnsettledJobs, 2);
  f.cards.useful(owner, 2);
  await settle();
  assert.equal(f.calls.length, 4);
  const [slot] = f.cards.identities(owner);
  assert.ok(slot);
  assert.equal(f.sources.status(slot.key)?.exact, true);
  assert.equal(f.cards.fileRevealStatus(owner, 2), 'ready');
  inspect(f, owner, (_display, paint) => assert.equal(paint.basis(slot.key, source => assert.equal(source, text)), true));
  assert.equal(f.sources.stats().globalUnsettledJobs, 2);
  await rejectPendingSourceCalls(f);
});

for (const code of ['busy', 'data_limit'] as const) test(`file expansion retains a shared STYLE ${code} outcome for identical text`, async () => {
  const f = fixture(true), owner = {}, peer = {}, text = 'const n = 1;';
  f.theme();
  f.use(owner, { ...written(text), viewMode: 'preview' });
  f.use(peer, written('const m = 2;'));
  await settle();
  assert.deepEqual(f.calls.map(c => c.request.op), ['highlight', 'highlight']);
  assert.equal(f.update(owner, { ...written(text, 2), viewMode: 'full' }), true);
  // Both replies supply the same context. The newer peer requests its styles
  // while the expanded view has been selected but not yet rendered.
  for (const [i, call] of f.calls.entries()) f.answerSource(i, call.request.sources[0].text);
  await settle();
  assert.deepEqual(f.calls.map(c => c.request.op), ['highlight', 'highlight', 'styles.resolve']);
  const shared = f.calls[2]!;
  shared.done = true;
  shared.resolve({ v: 4, ticket: shared.request.ticket, instance: 'daemon', assets: 'assets', status: 'error',
    error: { code, execution: 'not_started' } });
  await settle();
  f.cards.useful(owner, 2); await settle();
  assert.equal(f.calls.length, 3, 'an unchanged source must not bypass the shared refusal or retry deadline');
  assert.equal(f.sources.stats().globalUnsettledJobs, 0);
});

test('file expansion: a denied Follow Pi input borrow cannot make the old preview eligible for STYLE', async () => {
  const f = fixture(true), owner = {};
  const preview = Array.from({ length: 10 }, (_, i) => `line ${i}`).join('\n');
  const full = `${preview}\n${'x'.repeat(16384)}`;
  f.use(owner, { ...written(full), viewMode: 'preview' }); await settle();
  const [slot] = f.cards.identities(owner);
  assert.ok(slot);
  assert.equal(f.update(owner, { ...written(full, 2), viewMode: 'full' }), true);
  f.answerSource(0, preview); await settle();
  assert.equal(f.calls.length, 1);
  const { budget } = f.sources.geometryFunding()!;
  const { limit, retainedBytes, outstandingPeakBytes } = budget.stats();
  // Fund the batch but leave no credit for the nested palette borrow.
  const batch = full.split('\n').reduce((n, line) => n + 2 * line.length + 128, 1024);
  const held = budget.reserve(limit - retainedBytes - outstandingPeakBytes - batch);
  assert.ok(held);
  try {
    f.cards.useful(owner, 2); await settle();
    assert.equal(f.cards.identities(owner)[0]?.version, 2);
    assert.equal(f.sources.status(slot.key)?.version, slot.version);
    assert.equal(f.sources.borrowSource(slot.key)?.text, preview);
    assert.deepEqual(f.calls.map(call => call.request.op), ['highlight']);
  } finally { held.close(); }
});

test('cards Off releases cached Pi payloads without duplicating unresolved native work; cleanup permits fallback', async () => {
  const f = fixture(true), a = {}, b = {}; f.use(a, written('x')); f.use(b, written('y')); await settle();
  const sourceCalls = f.calls.map((c, i) => ({ c, i })).filter(x => x.c.request.op === 'highlight'); assert.equal(sourceCalls.length, 2);
  assert.equal(f.env.classifications.length, 0);
  f.fault(sourceCalls.find(x => x.c.request.sources[0].text === 'x')!.i); await settle(); assert.deepEqual(f.env.classifications, ['x']);
  f.env.enabled = false; f.sources.setEnabled(false);
  assert.equal(f.sources.stats().piSourceRecords, 0, 'Off explicitly releases the previous Pi payload');
  f.cards.metadataChanged(); await settle();
  assert.deepEqual(f.env.classifications, ['x', 'x'], 'only known no-start x can rebuild its released Pi result; held y remains blocked');
  for (const owner of [a, b]) f.cards.useful(owner, 1);
  f.cards.metadataChanged(); await settle(); assert.deepEqual(f.env.classifications, ['x', 'x'], 'warm Off does not repeat fallback');
  f.sources.ownedStopped(1); await settle(); assert.deepEqual(f.env.classifications.sort(), ['x', 'x', 'y']);
});

test('cards typed unknown work never authorizes a duplicate FILE classifier', async () => {
  const f = fixture(true), owner = {}; f.use(owner, written('x')); await settle(); f.fault(f.calls.findIndex(c => c.request.op === 'highlight'), 'unknown'); await settle();
  for (let i = 0; i < 20; i++) { f.cards.useful(owner, 1); f.cards.metadataChanged(); }
  await settle(); assert.deepEqual(f.env.classifications, []); assert.equal(f.sources.workStatus(f.cards.identities(owner)[0]!.key).fallbackEligible, false);
});

test('cards live frozen Bash accepts latest prepared display without reopening work', async () => {
  const f = fixture(true), owner = {}; await themeReady(f, owner); f.cards.freeze(owner); const count = f.calls.length;
  f.update(owner, bash('x\nnew\t界', false, 2)); assert.equal(command(f, owner), 'x\nnew\t界'); f.cards.useful(owner, 2); await settle();
  assert.equal(f.calls.length, count); assert.equal(f.env.classifications.length, 0);
});

test('cards pause retains display and physical authority until explicit useful resumption', async () => {
  const f = fixture(true), owner = {}; f.use(owner, bash('held', true)); await settle(); f.cards.pause(owner);
  const key = f.cards.identities(owner)[0]!.key; assert.equal(command(f, owner), 'held'); assert.equal(f.sources.workStatus(key).fallbackEligible, false);
  f.update(owner, bash('latest', true, 2)); f.cards.metadataChanged(); await settle(); assert.equal(command(f, owner), 'latest');
  assert.equal(f.calls.filter(c => c.request.op === 'highlight').length, 1); f.cards.useful(owner, 2); await settle(); assert.equal(f.cards.identities(owner)[0]!.key, key);
});

test('cards removal disposal and reentrant replacement cannot resurrect pending ownership', async () => {
  for (const operation of ['remove', 'dispose', 'pause', 'replace'] as const) {
    const f = fixture(), owner = {}; f.env.beforeClassify = () => {
      f.env.beforeClassify = undefined;
      if (operation === 'remove') f.cards.remove(owner); else if (operation === 'dispose') f.cards.dispose(); else if (operation === 'pause') f.cards.pause(owner); else f.update(owner, written('new', 2));
    };
    f.use(owner, written('old')); await settle();
    if (operation === 'remove' || operation === 'dispose') assert.equal(f.cards.identities(owner).length, 0);
    else if (operation === 'replace') inspect(f, owner, d => { if (d.kind === 'file') assert.equal(d.rows[0]!.region!.text, 'new'); });
    assert.equal(f.env.classifications.length, 1);
  }
});

test('cards visitor invalidates reentrantly, pins data through throw and clears escaped accessors', () => {
  const f = fixture(), owner = {}; f.update(owner, bash('x'.repeat(2048)));
  let escaped: PreparedCard | undefined, paint: ReadyCardPaint | undefined;
  const funding = f.sources.geometryFunding()!;
  assert.throws(() => f.cards.visit(owner, (d, p) => { escaped = d; paint = p; f.cards.remove(owner);
    assert.ok(funding.budget.stats().retainedBytes > 0); assert.throws(() => d.kind, /stale/); throw Error('consumer'); }), /consumer/);
  assert.throws(() => escaped!.kind, /stale/); assert.throws(() => paint!.roles, /stale/); assert.equal(paint!.ranges('missing'), undefined);
});

for (const throws of [false, true]) test(`duplicate FILE withdrawal releases acceptance, not a suspended visit, throws=${throws}`, () => {
  const f = fixture(), peer = {}, owner = {};
  f.theme('catppuccin-dark'); assert.equal(f.update(peer, written('peer persists')), true);
  const budget = f.sources.geometryFunding()!.budget, peerOnly = budget.stats();
  assert.equal(f.update(owner, written('withdrawn')), true);
  const state = cardState(f.cards, owner)!;
  const descriptor = state.ticket?.descriptorCharge, compiled = state.paint?.charge;
  assert.ok(descriptor instanceof DataCharge && descriptor.bytes > 0);
  assert.ok(compiled instanceof DataCharge && compiled.bytes > 0);
  const error = new Error('visit consumer stopped');
  const visit = () => f.cards.visit(owner, (display, paint) => {
    assert.equal(display.kind, 'file'); assert.equal(paint.origin, 'owned');
    f.cards.discardFile(owner); f.cards.discardFile(owner); f.cards.remove(owner); f.cards.remove(owner);
    descriptor.retain().release(); compiled.retain().release();
    assert.equal(f.cards.visit(owner, () => assert.fail('removed owner reused a pinned payload')), false);
    assert.throws(() => display.kind, /stale card visit/u);
    if (throws) throw error;
  });
  if (throws) assert.throws(visit, failure => failure === error);
  else assert.equal(visit(), false);
  assert.throws(() => descriptor.retain(), /released data charge/u);
  assert.throws(() => compiled.retain(), /released data charge/u);
  assert.deepEqual(budget.stats(), peerOnly); inspect(f, peer, () => {});
});

test('removing a FILE leaves physical request credit until the actual reply, with a live peer', async () => {
  const f = fixture(true), peer = {}, owner = {}, text = 'const retiring_physical = true;';
  f.theme('catppuccin-dark'); assert.equal(f.update(peer, written('peer persists')), true);
  const budget = f.sources.geometryFunding()!.budget, peerOnly = budget.stats();
  f.use(owner, written(text)); await settle();
  const key = f.cards.identities(owner)[0]?.key;
  assert.ok(key); assert.equal(f.sources.workStatus(key).execution, 'unsettled');
  const call = f.calls.findIndex(item => !item.done && item.request.sources?.[0]?.text === text);
  assert.ok(call >= 0);
  const physical = () => { const s = f.sources.stats(); return [s.globalUnsettledJobs, s.globalTransientBytes]; };
  const held = physical(); assert.equal(held[0], 1); assert.ok(held[1]! > 0);
  f.cards.remove(owner); assert.deepEqual(physical(), held);
  assert.equal(f.cards.visit(owner, () => assert.fail('removed owner')), false);
  f.answerSource(call, text); await settle();
  assert.deepEqual(physical(), [0, 0]); assert.deepEqual(budget.stats(), peerOnly);
  assert.equal(f.cards.visit(owner, () => assert.fail('late reply reattached owner')), false);
  inspect(f, peer, () => {});
});

test('cards first active owner collects and releases descriptors while consumer and peer live', async () => {
  const f = fixture(), peer = {}; f.use(peer, written('peer')); await settle();
  function abandoned() { const first = {}; f.use(first, written('first')); return new WeakRef(first); }
  const weak = abandoned(); await settle(); const before = f.sources.stats().retention.retainedBytes;
  f.env.invalidated.length = 0;
  for (let i = 0; i < 60; i++) { await turn(); global.gc!(); await settle(); if (!weak.deref()) break; }
  assert.equal(weak.deref(), undefined); assert.ok(f.sources.stats().retention.retainedBytes < before); inspect(f, peer, () => {});
  console.log(JSON.stringify({ firstOwnerGC: true, before, after: f.sources.stats().retention.retainedBytes }));
});

test('cards first active pending native owner collects with pending peer and consumer live', async () => {
  const f = fixture(true), peer = {};
  function abandoned() { const owner = {}; f.use(owner, bash('first', true)); return new WeakRef(owner); }
  const first = abandoned(); f.use(peer, bash('peer', true)); await settle();
  f.env.invalidated.length = 0;
  for (let i = 0; i < 60; i++) { await turn(); global.gc!(); await settle(); if (!first.deref()) break; }
  assert.equal(first.deref(), undefined); assert.equal(command(f, peer), 'peer');
});

test('cards collected consumer releases no payload until its component unregisters', async () => {
  const f = fixture(), registered: number[] = [], unregistered: number[] = [];
  const register = f.sources.registerPreparation.bind(f.sources), unregister = f.sources.unregisterPreparation.bind(f.sources);
  f.sources.registerPreparation = preparation => { const group = register(preparation); if (group) registered.push(group.id); return group; };
  f.sources.unregisterPreparation = group => { unregistered.push(group.id); unregister(group); };
  const peerOwner = {};
  assert.equal(f.update(peerOwner, written('peer row one\npeer row two')), true);
  const peerPayload = weakFilePayloads(f, peerOwner), peerPaint = style(f, peerOwner);
  const budget = f.sources.geometryFunding()!.budget, work = sourceWorkRegistry(f.sources);
  const peerGroup = cardState(f.cards, peerOwner)?.ticket?.work; assert.ok(peerGroup && work.has(peerGroup));
  const sourceBalance = () => {
    const stats = f.sources.stats();
    return { bookkeepingBytes: stats.bookkeepingBytes, globalBookkeepingBytes: stats.globalBookkeepingBytes,
      sourceRecords: stats.sourceRecords, retentionBytes: stats.retention.retainedBytes,
      unsettledJobs: stats.globalUnsettledJobs, transientBytes: stats.globalTransientBytes };
  };
  const peerOnly = { budget: budget.stats(), source: sourceBalance(), workSize: work.size, paletteAcquisitions: f.env.acquisitions,
    paletteBytes: f.env.paletteInputBytes.length };
  assert.equal(peerOnly.workSize, 1); assert.ok(peerOnly.budget.retainedBytes > 0);
  assert.ok(peerOnly.source.bookkeepingBytes > 0); assert.equal(f.calls.length, 0);

  let targetOwner: Owner | undefined = {};
  const targetOwnerRef = new WeakRef(targetOwner);
  const target = detachedConsumerCard(f, targetOwner);
  assert.deepEqual(target.initiallyLive, { consumer: true, state: true, rows: true, measured: true });
  assert.ok(target.paid.descriptorBytes > 0 && target.paid.paintBytes > 0 && target.paid.leaseValid);
  assert.notEqual(target.groupId, peerGroup.id); assert.equal(registered.includes(target.groupId), true);
  assert.equal(work.has(target.group), true); assert.equal(work.size, peerOnly.workSize + 1);
  assert.ok(budget.stats().retainedBytes > peerOnly.budget.retainedBytes, 'target display, lease and paint add paid credit');
  assert.ok(f.env.acquisitions > peerOnly.paletteAcquisitions);
  assert.ok(f.env.paletteInputBytes.slice(peerOnly.paletteBytes).some(bytes => bytes > 0));
  assert.equal(f.calls.length, 0, 'neither cold card submits useful source work');

  await settle();
  const targetPaid = budget.stats(), targetSource = sourceBalance();
  assert.equal(target.consumer.deref() !== undefined, true); assert.equal(target.state.deref() !== undefined, true);
  assert.equal(target.rows.deref() !== undefined, true); assert.equal(target.measured.deref() !== undefined, true);
  assert.equal(targetOwnerRef.deref() === targetOwner, true, 'the component stays live during consumer/payload collection');
  const collected = { consumer: false, state: false, rows: false, measured: false };
  let observation = collected;
  for (let pass = 0; pass < 60; pass++) {
    await turn(); global.gc!();
    observation = { consumer: target.consumer.deref() === undefined, state: target.state.deref() === undefined,
      rows: target.rows.deref() === undefined, measured: target.measured.deref() === undefined };
    if (observation.consumer && observation.state && observation.rows && observation.measured) break;
  }
  assert.deepEqual(observation, { consumer: true, state: true, rows: true, measured: true },
    'the consumer, state and target-only row payloads collect while the component remains live');
  assert.equal(targetOwnerRef.deref() === targetOwner, true);
  assert.equal(work.has(target.group), true, 'the real source registration remains until component collection');
  assert.equal(unregistered.includes(target.groupId), false, 'no unregister is delivered while the component lives');
  assert.deepEqual(budget.stats(), targetPaid, 'the target credit remains paid after its consumer and rows collect');
  assert.deepEqual(sourceBalance(), targetSource);
  assert.equal(peerPayload.rows.deref() !== undefined, true); assert.equal(style(f, peerOwner), peerPaint);

  f.env.invalidated.length = 0;
  targetOwner = undefined;
  let ownerCollected = false;
  for (let pass = 0; pass < 60; pass++) {
    await turn(); global.gc!();
    ownerCollected = targetOwnerRef.deref() === undefined;
    if (ownerCollected && unregistered.filter(id => id === target.groupId).length === 1) break;
  }
  assert.equal(ownerCollected, true, 'component collection is independently observed');
  assert.equal(unregistered.filter(id => id === target.groupId).length, 1, 'the actual source unregister arrives exactly once');
  assert.equal(work.has(target.group), false); assert.equal(work.size, peerOnly.workSize);
  assert.deepEqual(budget.stats(), peerOnly.budget, 'only the peer display, lease and paint remain paid');
  assert.deepEqual(sourceBalance(), peerOnly.source, 'source and bookkeeping balances return exactly to the live peer');
  assert.equal(peerPayload.rows.deref() !== undefined, true); assert.equal(style(f, peerOwner), peerPaint, 'the peer remains readable with its selected palette');
});

test('cards eviction refusal and cached failure never cause warm frame retry spin', async () => {
  for (const fail of [true, false]) { const f = fixture(false, fail ? {} : { retention: { maxBytes: 128 * 1024 } }), owner = {};
    f.env.failClassification = fail; f.use(owner, written('x')); await settle(); const calls = f.env.classifications.length;
    for (let i = 0; i < 50; i++) f.cards.useful(owner, 1); await settle(); assert.equal(f.env.classifications.length, calls);
  }
});

test('cards bookkeeping refusal is bounded and memoized without warm retries', async () => {
  const f = fixture(false, {}, RETENTION_LIMITS.entryAllowance), owners = Array.from({ length: 50 }, () => ({}));
  const results = owners.map(owner => f.update(owner, bash('x'))); for (const owner of owners) f.cards.useful(owner, 1); await settle();
  assert.ok(results.some(ok => !ok)); assert.equal(f.calls.length, 0); assert.equal(f.env.classifications.length, 0);
});

for (const generation of [1, 2]) test(`cards online wait: initial readiness in generation ${generation} coalesces latest Bash text`, async () => {
  const f = fixture(), a = {}, b = {}; f.env.generation = generation;
  f.use(a, bash('a', true)); f.use(b, bash('b', true)); await settle(); f.update(a, bash('latest a', true, 2)); f.update(b, bash('latest b', true, 2)); await settle();
  assert.equal(f.calls.length, 0); f.env.ready = true; f.cards.metadataChanged(); await settle();
  assert.deepEqual(f.calls.filter(c => c.request.op === 'highlight').map(c => c.request.sources[0].text).sort(), ['latest a', 'latest b']);
  assert.equal(f.env.classifications.length, 0);
});

for (const kind of ['bash', 'file'] as const) test(`cards online wait: ready scan skips removed frozen unrequested and paused ${kind} owners`, async () => {
  const f = fixture(), live = {}, removed = {}, frozen = {}, paused = {}, unrequested = {};
  const input = (text: string) => kind === 'bash' ? bash(text, true) : written(text);
  for (const [owner, name] of [[live, 'live'], [removed, 'removed'], [frozen, 'frozen'], [paused, 'paused']] as const) f.use(owner, input(name));
  f.update(unrequested, input('unrequested')); await settle(); f.cards.remove(removed); f.cards.freeze(frozen); f.cards.pause(paused);
  f.env.ready = true; f.cards.metadataChanged(); await settle();
  assert.deepEqual(f.calls.filter(c => c.request.op === 'highlight').map(c => c.request.sources[0].text), ['live']);
  f.cards.useful(paused, 1); await settle(); assert.ok(f.calls.some(c => c.request.sources?.[0]?.text === 'paused'));
});

test('cards LIFO backlog retains newest-first order and yields after two preparations', async () => {
  const f = fixture(), owners = Array.from({ length: 8 }, () => ({}));
  owners.forEach((owner, i) => f.use(owner, written(`x${i}`)));
  await turn(); assert.ok(f.env.classifications.length <= 2); await settle();
  assert.deepEqual(f.env.classifications, ['x7', 'x6', 'x5', 'x4', 'x3', 'x2', 'x1', 'x0']);
});

test('cards lifecycle cold native preparation has zero SOURCE STYLE and classifier demand', async () => {
  const f = fixture(true), owner = {}; f.theme(); f.update(owner, bash('cold', true)); await settle();
  assert.equal(f.calls.length, 0); assert.equal(f.env.classifications.length, 0); assert.equal(command(f, owner), 'cold');
});

test('cards native equal-text completion flushes final append after an in-flight reply', async () => {
  const f = fixture(true), owner = {}; f.use(owner, bash('echo x')); await settle();
  const first = f.calls.findIndex(c => c.request.op === 'stream.open'); assert.ok(first >= 0);
  f.update(owner, bash('echo x', true, 2)); await settle(); assert.equal(f.calls.filter(c => c.request.op === 'stream.append').length, 0);
  f.answerSource(first, 'echo x'); await settle(); const append = f.calls.findIndex(c => c.request.op === 'stream.append');
  assert.ok(append >= 0); assert.equal(f.calls[append]!.request.final, true); assert.equal(f.calls[append]!.request.append, '');
  f.answerSource(append, 'echo x', 1, 2, 0); await settle(); assert.equal(f.env.classifications.length, 0);
});

test('cards equal-text FILE revision aliases exact Pi classification rather than reparsing', async () => {
  const f = fixture(), owner = {}; f.use(owner, written('const x = 1')); await settle();
  f.use(owner, written('const x = 1', 2)); await settle(); assert.deepEqual(f.env.classifications, ['const x = 1']);
  inspect(f, owner, (_d, p) => assert.ok(p.ranges(f.cards.identities(owner)[0]!.key)));
});

test('cards deferred obsolete source reply never paints replacement and only current keys invalidate', async () => {
  const f = fixture(true), owner = {}; f.theme(); f.use(owner, bash('old', true)); await settle();
  const first = f.calls.findIndex(c => c.request.op === 'highlight'); f.update(owner, bash('new', true, 2)); f.cards.useful(owner, 2); await settle();
  f.answerSource(first, 'old'); await settle(); assert.equal(command(f, owner), 'new');
  f.cards.remove(owner); f.env.invalidated.length = 0;
  for (let i = 0; i < f.calls.length; i++) if (!f.calls[i]!.done) f.fault(i);
  await settle(); assert.deepEqual(f.env.invalidated, []); assert.deepEqual(f.cards.identities(owner), []);
});

test('cards Bash retains validated native prefix while latest display append is held without Pi fallback', async () => {
  const f = fixture(true), owner = {}; await themeReady(f, owner, 'x\n'); const before = f.calls.length;
  f.update(owner, bash('x\nnew界', false, 2));
  let basis = '', colored = 0;
  inspect(f, owner, (d, p) => { assert.equal(d.kind, 'bash'); assert.equal(p.origin, 'owned');
    const key = f.cards.identities(owner)[0]!.key;
    assert.equal(p.basis(key, (text, ranges) => { basis = text; assert.equal(ranges((_a, b) => { colored = b; }), true); }), true);
  });
  assert.equal(command(f, owner), 'x\nnew界'); assert.equal(basis, 'x\n'); assert.equal(colored, 2);
  assert.equal(f.calls.length, before); assert.equal(f.env.classifications.length, 0);
});

for (const invalid of ['patch', 'content', 'command'] as const) test(`P0 cards invalid ${invalid} preparation preserves held key authority until restored`, async () => {
  const f = fixture(true), owner = {}, input = invalid === 'command' ? bash('held', true) : written('held'); f.use(owner, input); await settle();
  const key = f.cards.identities(owner)[0]!.key;
  const broken = invalid === 'command' ? withBashCall(bash('held', true, 2), { args: { command: undefined } }) : invalid === 'content'
    ? withFileCall(written('', 2), { name: 'write', args: { path: 'a' }, result: {} })
    : withFileCall(written('', 2), { name: 'write', args: { path: 'a' }, result: { details: { patch: '@@ -1 +1 @@\n-x' } } });
  f.update(owner, broken); f.cards.useful(owner, 2); await settle(); assert.equal(f.cards.identities(owner)[0]!.key, key);
  assert.equal(f.sources.workStatus(key).fallbackEligible, false); assert.equal(f.env.classifications.length, 0);
  f.use(owner, invalid === 'command' ? bash('held', true, 3) : written('held', 3)); await settle();
  assert.equal(f.cards.identities(owner)[0]!.key, key); assert.equal(f.env.classifications.length, 0);
});

test('a known edit with rejected metadata retires obsolete sources instead of borrowing their work', async () => {
  const f = fixture(true), owner = {};
  f.use(owner, edited('-1 before\n+1 visible', 1)); await settle();
  const source = f.calls.findIndex(call => call.request.op === 'highlight');
  assert.ok(source >= 0, 'the initial edit has real outstanding source work');
  f.update(owner, withFileCall(edited('', 2), { name: 'edit', args: { path: 'a' },
    result: { details: { patch: '@@ -1 +1 @@\n-x' } } }));
  f.cards.useful(owner, 2); await settle();
  assert.equal(f.cards.identities(owner).length, 0);
  assert.equal(f.env.classifications.length, 0);
  const newJobs = f.calls.length;
  for (let i = 0; i < newJobs; i++) if (!f.calls[i]!.done) f.fault(i);
  await settle();
  assert.equal(f.cards.identities(owner).length, 0, 'the obsolete work cannot reattach to the replacement');
  assert.equal(f.env.classifications.length, 0, 'there is nothing to classify after rejection');
  assert.equal(f.calls.length, newJobs);
  inspect(f, owner, display => {
    assert.equal(display.kind, 'file');
    if (display.kind === 'file') assert.equal(display.rows.length, 0);
  });
});

test('cards LF display paths unsupported wire hints and independent peer preserve full glyphs', async () => {
  const f = fixture(true), a = {}, b = {}; const input = written('\t界 full', 1, 'a\nb.ts'); input.reader.language = () => 'bad\nhint';
  f.use(a, input); f.use(b, written('peer', 1, 'peer.ts')); await settle();
  const primary = f.calls.find(c => c.request.sources?.[0]?.text === '\t界 full');
  assert.ok(primary, 'the primary card still sends its source');
  const native = primary.request.sources[0];
  assert.equal(native.path, undefined); assert.equal(native.language, undefined);
  assert.equal(Object.hasOwn(native.hint, 'path'), false, 'omit the invalid path from the SOURCE hint');
  assert.equal(Object.hasOwn(native.hint, 'language'), false, 'omit the invalid language from the SOURCE hint');
  inspect(f, a, d => { if (d.kind !== 'file') assert.fail('file'); assert.equal(d.rows[0]!.region!.text, '\t界 full'); assert.ok(d.heading!.text.includes('a b.ts')); });
  const peer = f.calls.find(c => c.request.sources?.[0]?.text === 'peer')?.request.sources[0];
  assert.ok(peer, 'the independent peer still sends its source');
  assert.equal(peer.hint.path, 'peer.ts');
  assert.equal(f.env.classifications.length, 0);
});

test('cards actual canonical local refusal enables exactly one FILE Pi fallback without manual retry', async () => {
  const f = fixture(true, { maxTransientBytes: 128 }), owner = {}; f.use(owner, written('x')); await settle();
  assert.equal(f.env.classifications.length, 1); const count = f.calls.length;
  for (let i = 0; i < 100; i++) f.cards.useful(owner, 1); await settle(); assert.equal(f.env.classifications.length, 1); assert.equal(f.calls.length, count);
});

test('cards unavailable metadata does not relabel a processed refusal as new deferred demand', async () => {
  const f = fixture(true, { maxTransientBytes: 128 }), owner = {}; f.use(owner, bash('x', true)); await settle();
  const calls = f.calls.length; f.env.ready = false; f.env.generation++; f.cards.metadataChanged(); await settle(); f.env.ready = true; f.cards.metadataChanged(); await settle();
  assert.equal(f.calls.length, calls); assert.equal(f.env.classifications.length, 0);
});

test('cards ready static Bash does not reparse on provider recovery', async () => {
  const f = fixture(true), a = {}; await themeReady(f, a); const sourceCalls = f.calls.filter(c => c.request.op !== 'styles.resolve').length;
  f.env.ready = false; f.env.generation++; f.cards.metadataChanged(); await settle(); f.env.ready = true; f.cards.metadataChanged(); await settle();
  assert.equal(f.calls.filter(c => c.request.op !== 'styles.resolve').length, sourceCalls);
});

for (const count of [1, 2, 4, 8]) test(`cards online wait: ${count} owners obey physical credit and complete once`, async () => {
  const f = fixture(), owners = Array.from({ length: count }, () => ({})); owners.forEach((o, i) => f.use(o, bash(`owner${i}`, true))); await settle();
  f.env.ready = true; f.cards.metadataChanged(); await settle();
  let rounds = 0;
  while (rounds++ < count * 5 + 8) {
    const pending = f.calls.map((c, i) => ({ c, i })).filter(x => !x.c.done); if (!pending.length) break;
    assert.ok(f.sources.stats().unsettledJobs <= 2);
    for (const { c, i } of pending) { if (c.request.op === 'styles.resolve') f.answerStyle(i); else f.answerSource(i, c.request.sources[0].text); }
    await settle();
  }
  assert.equal(f.calls.filter(c => c.request.op === 'highlight').length, count); assert.equal(f.sources.stats().unsettledJobs, 0);
  const n = f.calls.length; for (const o of owners) f.cards.useful(o, 1); f.cards.metadataChanged(); await settle(); assert.equal(f.calls.length, n);
});

for (const reentrant of [false, true]) test(`cards preparation preserves two-owner host yield with reentrant=${reentrant}`, async () => {
  const f = fixture(), owners = Array.from({ length: 8 }, () => ({})), extra = {};
  owners.forEach((o, i) => f.use(o, written(`owner${i}`)));
  if (reentrant) f.env.beforeClassify = () => { f.env.beforeClassify = undefined; f.use(extra, written('extra')); };
  await turn(); assert.ok(f.env.classifications.length <= 2); await settle(); assert.equal(f.env.classifications.length, 8 + Number(reentrant));
});

test('cards actual credit wake local refusal triggers one FILE fallback without polling', async () => {
  const active = fixture(true), a = {}, b = {}; active.use(a, bash('a', true)); active.use(b, bash('b', true)); await settle();
  assert.equal(active.sources.stats().unsettledJobs, 2);
  const f = fixture(true, { maxTransientBytes: 128 }), owner = {}; f.use(owner, written('x')); await settle();
  assert.equal(f.env.classifications.length, 0); assert.equal(f.calls.length, 0);
  active.fault(active.calls.findIndex(c => c.request.op === 'highlight')); await settle(); assert.deepEqual(f.env.classifications, ['x']);
  const counts = [f.env.classifications.length, f.env.notices.length, f.calls.length]; for (let i = 0; i < 10; i++) await turn();
  assert.deepEqual([f.env.classifications.length, f.env.notices.length, f.calls.length], counts);
});

test('cards held native slots do not delay an unrelated FILE fallback while native is off', async () => {
  const f = fixture(true), a = {}, b = {}, independent = {}; f.use(a, bash('a', true)); f.use(b, bash('b', true)); await settle();
  f.env.enabled = false; f.sources.setEnabled(false); f.cards.metadataChanged(); f.use(independent, written('independent')); await settle();
  assert.deepEqual(f.env.classifications, ['independent']); assert.equal(f.sources.stats().globalUnsettledJobs, 2);
});

test('cards a ready recent result publishes independently while its recent peer remains held', async () => {
  const f = fixture(true), a = {}, b = {}; f.theme(); f.use(a, bash('a', true)); f.use(b, bash('b', true)); await settle();
  const source = f.cards.identities(b)[0];
  assert.ok(source, 'B has a prepared source identity');
  const bCall = f.calls.findIndex(({ request, done }) => !done && request.op === 'highlight' && request.sources?.[0]?.text === 'b');
  assert.notEqual(bCall, -1, 'B has an admitted SOURCE request');
  f.answerSource(bCall, 'b'); await settle();
  for (const [i, call] of f.calls.entries()) {
    if (!call.done && call.request.op === 'styles.resolve') { f.answerStyle(i, 33); await settle(); }
  }

  assert.ok(f.calls.some(({ request, done }) => !done && request.op === 'highlight' && request.sources?.[0]?.text === 'a'), 'A’s SOURCE is still held');
  inspect(f, b, (display, paint) => {
    if (display.kind !== 'bash') assert.fail('expected B’s prepared Bash command');
    assert.equal(display.command.text, 'b');
    assert.equal(paint.origin, 'owned');
    const ranges = paint.ranges(source.key);
    assert.ok(ranges, 'B has prepared semantic ranges');
    const spans: [number, number, string][] = [];
    assert.equal(ranges((start, end, style) => {
      const foreground = style.open.match(/\x1b\[38;2;\d+;\d+;\d+m/gu)?.join('') ?? '';
      spans.push([start, end, foreground]);
    }), true);
    assert.deepEqual(spans, [[0, 1, '\x1b[38;2;33;2;3m']], 'B’s command uses the returned semantic foreground');
    const peer = f.cards.identities(a)[0];
    assert.ok(peer, 'A still has a prepared source identity');
    assert.equal(f.sources.status(peer.key)?.version, peer.version, 'A’s current source remains registered while B is painted');
  });
});

test('cards reentrant pause preserves exact Pi fallback evidence without a duplicate classifier', async () => {
  const f = fixture(), owner = {}; f.env.beforeClassify = () => { f.env.beforeClassify = undefined; f.cards.pause(owner); };
  f.use(owner, written('x')); await settle(); f.cards.useful(owner, 1); await settle(); assert.deepEqual(f.env.classifications, ['x']);
});

test('cards explicit Pi language changes retain key identity but update the classifier demand', async () => {
  const f = fixture(), owner = {}; f.use(owner, written('x')); await settle(); const key = f.cards.identities(owner)[0]!.key;
  const input = written('y', 2, 'next.rb'); input.reader.language = () => 'python'; f.use(owner, input); await settle();
  assert.equal(f.cards.identities(owner)[0]!.key, key); assert.equal(f.cards.identities(owner)[0]!.language, undefined);
  assert.equal(f.cards.identities(owner)[0]!.piLanguage, 'python'); assert.deepEqual(f.env.classifications, ['x', 'y']);
});

test('cards send a shebang-selected Occipital language without replacing path-derived Pi classification', async () => {
  const f = fixture(true), owner = {}; f.theme();
  const input = written('#!/usr/bin/env python3\necho "same"', 1, 'script.rb'); input.reader.language = () => 'ruby'; f.use(owner, input); await settle();
  const call = f.calls.find(entry => entry.request.sources?.[0]?.text.includes('echo "same"'));
  assert.ok(call, 'native SOURCE is admitted for the numbered file source');
  assert.equal(call.request.sources[0].hint.language, 'python');
  assert.equal(call.request.sources[0].hint.path, 'script.rb');
  assert.equal(f.cards.identities(owner)[0]!.piLanguage, 'ruby', 'the path-derived Pi classifier remains independent');
  assert.deepEqual(f.env.classifications, [], 'a ready native palette does not run the Pi classifier');
});

test('cards thrown or denied descriptor funding preserves old display and refunds new grants', () => {
  for (const mode of ['deny', 'throw']) {
    const f = fixture(), owner = {}; f.update(owner, bash('old')); const original = f.sources.geometryFunding.bind(f.sources), funding = original()!, before = funding.budget.stats().retainedBytes;
    f.sources.geometryFunding = group => { const current = original(group); if (!current) return undefined; return { budget: current.budget, grant: () => { if (mode === 'throw') throw Error('funding failure'); return undefined; } }; };
    if (mode === 'throw') assert.throws(() => f.update(owner, bash('replacement', false, 2)), /funding failure/);
    else assert.equal(f.update(owner, bash('replacement', false, 2)), false);
    f.sources.geometryFunding = original; assert.equal(command(f, owner), 'old'); assert.equal(funding.budget.stats().retainedBytes, before);
  }
});

test('cards yielded backlog cannot retain an unprepared owner or revive a disposed consumer', async () => {
  const f = fixture(true), peers = Array.from({ length: 4 }, () => ({}));
  function abandoned() { const owner = {}; f.use(owner, bash('gone', true)); return new WeakRef(owner); }
  const weak = abandoned(); peers.forEach((o, i) => f.use(o, bash(`peer${i}`, true))); await settle(); f.env.invalidated.length = 0;
  for (let i = 0; i < 40; i++) { await turn(); global.gc!(); await settle(); if (!weak.deref()) break; }
  assert.equal(weak.deref(), undefined); assert.equal(f.calls.some(c => c.request.sources?.[0]?.text === 'gone'), false);
  const n = f.calls.length; f.cards.dispose(); for (let i = 0; i < f.calls.length; i++) f.fault(i); await settle(); assert.equal(f.calls.length, n);
});

test('cards unsupported partial malformed and error files are source-less rather than fake empty parsers', async () => {
  const f = fixture(true); f.theme();
  const cases: CardDisplayInput[] = [
    fileInput({ name: 'write', args: { path: 'a', content: 'proposal' }, partial: true }, 1),
    fileInput({ name: 'write', args: { path: 'a', content: 'failed' }, result: { isError: true } }, 1),
    fileInput({ name: 'edit', args: { path: 'a' }, result: { details: { patch: '@@ -1 +1 @@\n-old' } } }, 1),
  ];
  const owners = cases.map(input => { const o = {}; f.use(o, input); return o; }); await settle();
  assert.equal(f.calls.filter(c => c.request.op !== 'styles.resolve').length, 0); assert.equal(f.env.classifications.length, 0); assert.equal(f.sources.stats().sourceRecords, 0);
  for (const o of owners) assert.deepEqual(f.cards.identities(o), []);
});

test('cards reentrant disposal during source capture cannot publish payload or revive keys', async () => {
  const f = fixture(), owner = {}, capture = f.sources.pi.capturePiSource.bind(f.sources.pi);
  f.sources.pi.capturePiSource = (...args) => { f.cards.dispose(); return capture(...args); };
  f.use(owner, written('x')); await settle(); assert.deepEqual(f.cards.identities(owner), []);
  assert.equal(f.sources.stats().piSourceRecords, 0); assert.equal(f.cards.visit(owner, () => assert.fail('disposed')), false);
});

test('original 24: off-held Bash completion preserves native uncertainty, latest text and zero Pi until owned cleanup', async () => {
  const f = fixture(true), owner = {}; f.use(owner, bash('x')); await settle(); const key = f.cards.identities(owner)[0]!.key;
  assert.equal(f.calls.length, 1); f.env.enabled = false; f.sources.setEnabled(false); f.cards.metadataChanged();
  f.update(owner, bash('latest\t界', true, 2)); await settle();
  assert.equal(f.sources.workStatus(key).execution, 'unsettled'); assert.equal(f.sources.workStatus(key).fallbackEligible, false);
  assert.equal(f.cards.identities(owner)[0]!.complete, true); assert.equal(f.cards.identities(owner)[0]!.fallback, 'neutral');
  assert.equal(command(f, owner), 'latest\t界'); inspect(f, owner, (_d, p) => { assert.equal(p.ranges(key), undefined); assert.equal(p.origin, 'pi'); });
  assert.equal(f.env.classifications.length, 0); assert.equal(f.sources.stats().piSourceRecords, 0); assert.equal(f.calls.length, 1);
  f.sources.ownedStopped(1); await settle(); assert.equal(f.sources.workStatus(key).fallbackEligible, true);
  assert.equal(f.env.classifications.length, 0); assert.equal(f.calls.length, 1);
});

test('original 50: freeing bookkeeping capacity does not retry a refused warm revision', async () => {
  const f = fixture(false, {}, RETENTION_LIMITS.entryAllowance * 3 - 1), active = {}, refused = {};
  f.use(active, bash('active', true)); await settle(); assert.equal(f.cards.identities(active).length, 1);
  assert.equal(f.update(refused, bash('refused', true)), false); f.cards.remove(active);
  const before = [f.env.acquisitions, f.env.samples, f.calls.length];
  for (let i = 0; i < 20; i++) f.cards.useful(refused, 1); await settle();
  assert.equal(f.cards.visit(refused, () => assert.fail('warm denial cannot manufacture display')), false);
  assert.deepEqual([f.env.acquisitions, f.env.samples, f.calls.length], before);
  assert.equal(f.update(refused, bash('refused', true, 2)), true); f.cards.useful(refused, 2); await settle();
  assert.equal(command(f, refused), 'refused'); assert.equal(f.cards.identities(refused).length, 1); assert.equal(f.env.classifications.length, 0);
});

for (const count of [1, 2]) test(`original 38: asynchronous local refusal preserves the host yield with ${count} owners`, async () => {
  const f = fixture(true, { maxTransientBytes: 128 }), owners = Array.from({ length: count }, () => ({}));
  let observations = 0; const observe = f.sources.observe.bind(f.sources);
  f.sources.observe = demand => { observations++; return observe(demand); };
  const hostTurn = turn().then(() => { assert.equal(observations, count, 'initial preparation reaches the real local refusal'); assert.equal(f.env.classifications.length, 0, 'notice-driven fallback waits for the host turn'); });
  owners.forEach((owner, index) => f.use(owner, written(`refused${index}`))); await hostTurn; await settle();
  assert.deepEqual(f.env.classifications.sort(), owners.map((_owner, index) => `refused${index}`)); assert.equal(f.calls.length, 0);
  const before = [observations, f.env.classifications.length, f.env.notices.length]; for (let i = 0; i < 10; i++) await turn();
  assert.deepEqual([observations, f.env.classifications.length, f.env.notices.length], before);
});

test('review F1: canonical equal-text alias keeps native file syntax without another parse', async () => {
  const f = fixture(true), owner = {}, text = 'const unchanged = 1'; f.theme();
  f.use(owner, written(text)); await settle();
  for (let round = 0; round < 8; round++) {
    const pending = f.calls.map((c, i) => ({ c, i })).filter(x => !x.c.done); if (!pending.length) break;
    for (const { c, i } of pending) { if (c.request.op === 'styles.resolve') f.answerStyle(i); else f.answerSource(i, c.request.sources[0].text); }
    await settle();
  }
  const key = f.cards.identities(owner)[0]!.key, calls = f.calls.length, classifications = f.env.classifications.length;
  inspect(f, owner, (_d, p) => assert.ok(p.ranges(key), 'ready native positive control'));
  f.use(owner, written(text, 2)); await settle();
  assert.equal(f.sources.displayBasis(key)?.exactVersion, f.cards.identities(owner)[0]!.version, 'the canonical display proves the new exact text alias');
  inspect(f, owner, (_d, p) => {
    let count = 0; assert.equal(p.ranges(key)!( (_start, _end) => count++), true); assert.ok(count > 0);
    assert.equal(p.basis(key, source => assert.equal(source, text)), true);
  });
  assert.equal(f.calls.length, calls); assert.equal(f.env.classifications.length, classifications);
});

test('review F1: an offline generic native group cannot color a different file with historical ranges', async () => {
  const f = fixture(true), owner = {}; f.use(owner, written('const previous = 1')); await settle();
  for (let round = 0; round < 8; round++) {
    const pending = f.calls.map((c, i) => ({ c, i })).filter(x => !x.c.done); if (!pending.length) break;
    for (const { c, i } of pending) { if (c.request.op === 'styles.resolve') f.answerStyle(i); else f.answerSource(i, c.request.sources[0].text); }
    await settle();
  }
  const key = f.cards.identities(owner)[0]!.key, calls = f.calls.length;
  assert.ok(f.sources.displayBasis(key)?.complete, 'the original file has a native semantic display');
  inspect(f, owner, (_d, p) => { assert.equal(p.origin, 'pi'); assert.ok(p.ranges(key)); });
  f.env.ready = false; f.cards.metadataChanged(); f.use(owner, written('x', 2)); await settle();
  inspect(f, owner, (d, p) => {
    if (d.kind !== 'file') assert.fail('file'); assert.equal(d.rows[0]!.region!.text, 'x');
    assert.equal(p.origin, 'pi'); assert.deepEqual(Object.keys(p.roles), CARD_ROLES);
    const read = p.ranges(key); if (read) assert.equal(read((_start, end) => assert.ok(end <= 1, 'only exact new-file Pi ranges may be used')), true);
    assert.equal(p.basis(key, () => assert.fail('the previous generic native text is not the current file')), false);
  });
  assert.equal(f.calls.length, calls);
});

for (const tail of ['file', 'bash'] as const) test(`restored files: every Pi fallback receives first native SOURCE with newest ${tail}, then reuses it`, async () => {
  const f = fixture(false), first = {}, change = {}, newest = {};
  const inputs = [written('const older=1;'), edited('-1 const old=1;\n+1 const next=2;'),
    tail === 'file' ? written('const newest=3;') : bash('echo tail', true)];
  const owners = [first, change, newest];
  owners.forEach((owner, index) => f.use(owner, inputs[index]!)); await settle();
  const captures = tail === 'file' ? 4 : 3;
  assert.equal(f.env.classifications.length, captures);
  assert.equal(f.calls.length, 0, 'all file fragments first use Pi while the provider is unavailable');
  const keys = owners.flatMap(owner => f.cards.identities(owner).map(identity => identity.key));
  const stamps = owners.map(owner => { let stamp = 0; inspect(f, owner, (_d, p) => { stamp = p.paintStamp; }); return stamp; });
  f.env.ready = true; f.cards.metadataChanged(); await settle();
  const initial = f.calls.filter(c => c.request.op === 'highlight');
  assert.equal(initial[0]!.request.sources[0].text, tail === 'file' ? 'const newest=3;' : 'echo tail', 'existing newest-first order is preserved');
  owners.forEach((owner, index) => inspect(f, owner, (_d, p) => assert.equal(p.paintStamp, stamps[index], 'Pi remains visible until semantic replies are complete')));
  const expected = new Set(['const older=1;', 'const old=1;', 'const next=2;', tail === 'file' ? 'const newest=3;' : 'echo tail']);
  for (let i = 0; i < f.calls.length; i++) if (!f.calls[i]!.done) {
    assert.ok(f.calls.filter(call => !call.done).length <= 2, 'all restored owners share the existing physical job limit');
    if (f.calls[i]!.request.op === 'styles.resolve') f.answerStyle(i);
    else { const text = f.calls[i]!.request.sources[0].text; assert.ok(expected.has(text)); f.answerSource(i, text); }
    await settle();
  }
  const completed = f.calls.filter(c => c.request.op === 'highlight');
  assert.equal(completed.length, expected.size, 'every restored file fragment, not just the newest card, is parsed exactly once');
  assert.deepEqual(new Set(completed.map(c => c.request.sources[0].text)), expected);
  for (const key of keys) assert.equal(f.sources.status(key)?.exact, true, 'all current source owners have validated semantic coverage');
  assert.equal(f.env.classifications.length, captures, 'native admission does not repeat Pi classification');
  const count = f.calls.length;
  for (let visit = 0; visit < 20; visit++) owners.forEach((owner, index) => f.cards.useful(owner, inputs[index]!.revision));
  f.sources.refreshPreparations(); await settle();
  assert.equal(f.calls.length, count, 'warm frames and an explicit queue refresh do not parse or restyle again');
  f.env.ready = false; f.env.generation++; f.cards.metadataChanged(); await settle();
  f.env.ready = true; f.cards.metadataChanged(); await settle();
  assert.equal(f.calls.filter(c => c.request.op === 'highlight').length, expected.size, 'compatible recovery reuses completed semantic SOURCE for every card');
  assert.equal(f.env.classifications.length, captures);
});

test('restored files: a held edit fragment keeps Pi paint until atomic semantic publication', async () => {
  const f = fixture(false), change = {}, newest = {};
  f.use(change, edited('-1 const old=1;\n+1 const next=2;')); f.use(newest, bash('echo tail', true)); await settle();
  const keys = f.cards.identities(change).map(identity => identity.key);
  assert.equal(keys.length, 2); assert.equal(f.env.classifications.length, 2);
  let before = 0; inspect(f, change, (_d, p) => { before = p.paintStamp; });
  f.env.ready = true; f.cards.metadataChanged(); await settle();
  const answer = async () => {
    for (let i = 0; i < f.calls.length; i++) if (!f.calls[i]!.done) {
      const q = f.calls[i]!.request;
      if (q.op === 'styles.resolve') f.answerStyle(i);
      else if (q.sources[0].text !== 'const next=2;') f.answerSource(i, q.sources[0].text);
      await settle();
    }
  };
  await answer();
  const held = f.calls.findIndex(call => !call.done && call.request.op === 'highlight' && call.request.sources[0].text === 'const next=2;');
  assert.ok(held >= 0, 'the second edit fragment is admitted without clicks');
  assert.equal(f.sources.status(keys[0]!)?.exact, true, 'the other edit fragment has completed real SOURCE');
  inspect(f, change, (_d, p) => assert.equal(p.paintStamp, before, 'a partially ready group does not replace the fallback'));
  const count = f.calls.length;
  f.sources.refreshPreparations(); f.cards.metadataChanged(); f.cards.useful(change, 1); await settle();
  assert.equal(f.calls.length, count, 'refresh does not duplicate the completed or held segment');
  assert.equal(f.env.classifications.length, 2, 'retained fallback is not recomputed');
  f.answerSource(held, 'const next=2;'); await settle(); await answer();
  for (const key of keys) assert.equal(f.sources.status(key)?.exact, true);
  inspect(f, change, (_d, p) => assert.notEqual(p.paintStamp, before, 'the complete semantic group replaces Pi paint'));
});

for (const phase of ['early', 'pending', 'unknown'] as const) test(`C19 frozen cards ${phase} source never opens or gains fallback authority on recolor`, async () => {
  const f = fixture(phase !== 'early'), owner = {}; f.theme(); f.use(owner, bash('held')); await settle();
  const key = f.cards.identities(owner)[0]!.key;
  if (phase === 'unknown') { f.fault(f.calls.findIndex(c => c.request.op === 'stream.open'), 'unknown'); await settle(); }
  f.cards.freeze(owner); const sources = f.calls.filter(c => c.request.op !== 'styles.resolve').length;
  const status = f.sources.workStatus(key);
  if (phase !== 'early') assert.equal(status.fallbackEligible, false);
  f.env.ready = true; f.theme('gruvbox-light'); f.update(owner, bash('held latest', true, 3)); f.cards.useful(owner, 3); await settle();
  assert.equal(command(f, owner), 'held latest'); assert.equal(f.calls.filter(c => c.request.op !== 'styles.resolve').length, sources);
  if (phase !== 'early') assert.equal(f.sources.workStatus(key).fallbackEligible, false);
  assert.deepEqual(f.env.classifications, []);
  if (phase === 'pending') {
    f.answerSource(f.calls.findIndex(c => c.request.op === 'stream.open'), 'held'); await settle();
    assert.equal(f.sources.displayBasis(key), undefined, 'late cancelled SOURCE cannot revive a frozen display');
  }
});

for (const stop of ['pause', 'remove', 'off'] as const) test(`C19 frozen cards ${stop} preserves SOURCE lifecycle while palette rebinding stays local`, async () => {
  const f = fixture(true), owner: Owner = {}; await themeReady(f, owner); f.cards.freeze(owner);
  const sources = f.calls.filter(c => c.request.op !== 'styles.resolve').length;
  if (stop === 'pause') f.cards.pause(owner);
  else if (stop === 'remove') { f.cards.remove(owner); f.forget(owner); }
  else { f.env.enabled = false; f.sources.setEnabled(false); }
  const calls = f.calls.length; f.theme('gruvbox-light'); await settle(); assert.equal(f.calls.length, calls);
  if (stop === 'pause') {
    f.cards.useful(owner, owner.input!.revision); await settle();
     inspect(f, owner, (_d, p) => assert.equal(p.roles.code.open, sampleOwnedPalette('gruvbox-light', 'truecolor').compiledRoles.code.open));
  } else if (stop === 'off') {
    inspect(f, owner, (_d, p) => assert.equal(p.roles.code.open, sampleOwnedPalette('gruvbox-light', 'truecolor').compiledRoles.code.open));
    f.env.enabled = true; f.sources.setEnabled(true); f.cards.metadataChanged(); f.cards.useful(owner, owner.input!.revision); await settle();
    assert.equal(f.sources.displayBasis(f.cards.identities(owner)[0]!.key), undefined, 'Off discarded scopes, not source freeze');
  } else assert.equal(f.cards.visit(owner, () => assert.fail('removed card')), false);
  assert.equal(f.calls.filter(c => c.request.op !== 'styles.resolve').length, sources); assert.deepEqual(f.env.classifications, []);
});

test('C19 frozen cards first retained owner collects while local palette rebinding keeps a peer live', async () => {
  const f = fixture(true), peer = {}; let weak: WeakRef<Owner>;
  async function abandon() { const owner = {}; await themeReady(f, owner); f.cards.freeze(owner); return new WeakRef(owner); }
  weak = await abandon(); await themeReady(f, peer, 'peer\n'); f.cards.freeze(peer);
  f.env.invalidated.length = 0; const before = f.sources.stats().retention.retainedBytes, calls = f.calls.length;
  for (let i = 0; i < 60; i++) { await turn(); global.gc!(); await settle(); if (!weak.deref()) break; }
  assert.equal(weak.deref(), undefined); assert.ok(f.sources.stats().retention.retainedBytes < before);
  f.theme('gruvbox-light'); await settle();
  assert.equal(f.calls.length, calls, 'local recoloring needs no helper request');
  inspect(f, peer, (_d, p) => { assert.equal(p.roles.code.open, sampleOwnedPalette('gruvbox-light', 'truecolor').compiledRoles.code.open); assert.ok(p.ranges(f.cards.identities(peer)[0]!.key)); });
  assert.equal(command(f, peer), 'peer\n');
});

for (const stop of ['pause', 'remove', 'off'] as const) test(`C19 in-flight STYLE cannot publish across ${stop}`, async () => {
  const f = fixture(true), owner = {}; await themeReady(f, owner);
  const original = style(f, owner), sources = f.calls.filter(c => c.request.op !== 'styles.resolve').length;
  f.update(owner, bash('new context', true, 2)); f.cards.useful(owner, 2); await settle();
  const source = f.calls.findIndex(c => !c.done && c.request.op !== 'styles.resolve'); assert.ok(source >= 0);
  f.answerSource(source, 'new context', 2); await settle();
  const i = f.calls.findIndex(c => !c.done && c.request.op === 'styles.resolve'); assert.ok(i >= 0);
  assert.equal(f.sources.stats().unsettledJobs, 1); f.cards.freeze(owner);
  if (stop === 'pause') f.cards.pause(owner);
  else if (stop === 'remove') f.cards.remove(owner);
  else { f.env.enabled = false; f.sources.setEnabled(false); f.cards.metadataChanged(); }
  f.answerStyle(i, 99); await settle();
  assert.equal(f.sources.stats().unsettledJobs, 0);
  if (stop === 'pause') assert.equal(style(f, owner), original);
  else if (stop === 'remove') assert.equal(f.cards.visit(owner, () => assert.fail('removed STYLE owner')), false);
  else assert.equal(f.sources.displayBasis(f.cards.identities(owner)[0]!.key), undefined);
  assert.equal(f.calls.filter(c => c.request.op !== 'styles.resolve').length, sources + 1); assert.deepEqual(f.env.classifications, []);
});

test('renderer resume reuse: historical Follow Pi paint cannot suppress a source changed while the provider was unavailable', async () => {
  const f = fixture(true), owner = {}, a = 'echo BEFORE\n', b = 'echo AFTER\n';
  f.use(owner, bash(a, true)); await settle();
  for (let i = 0; i < f.calls.length; i++) {
    if (f.calls[i]!.request.op === 'styles.resolve') f.answerStyle(i); else f.answerSource(i, a);
    await settle();
  }
  const key = f.cards.identities(owner)[0]!.key;
  assert.equal(f.sources.borrowSource(key)?.text, a);
  f.env.ready = false; f.cards.metadataChanged(); await settle();
  const unavailableRequests = f.calls.length;
  f.use(owner, bash(b, true, 2)); await settle();
  assert.equal(command(f, owner), b); assert.equal(f.sources.borrowSource(key)?.text, b);
  assert.equal(f.sources.displayBasis(key)?.version, 1, 'historical paint is separate from admitted current text');
  assert.equal(f.calls.length, unavailableRequests, 'early SOURCE admission dispatches no request before readiness');
  const requests = f.calls.filter(c => c.request.op !== 'styles.resolve').length;
  f.env.ready = true; f.cards.metadataChanged(); await settle();
  const sources = f.calls.filter(c => c.request.op !== 'styles.resolve');
  assert.equal(sources.length, requests + 1, 'recovery must admit the unparsed latest text despite a retained historical presentation');
  assert.equal(sources.at(-1)!.request.sources[0].text, b);
  assert.equal(f.cards.identities(owner)[0]!.key, key, 'the card keeps its source owner across recovery');
  assert.equal(f.cards.identities(owner)[0]!.version, 2);
  f.answerSource(f.calls.indexOf(sources.at(-1)!), b); await settle();
  assert.equal(f.sources.borrowSource(key)?.text, b);
  const completed = f.calls.length;
  for (let i = 0; i < 10; i++) f.cards.useful(owner, 2);
  await settle(); assert.equal(f.calls.length, completed, 'ready recovery remains a warm no-op');
  assert.deepEqual(f.env.classifications, [], 'Bash never borrows the Pi classifier');
});

test('cards bounded Pi source keeps the full write display and paints its suffix neutral', async () => {
  const f = fixture(), owner = {}, prefix = 'x'.repeat(8192), text = prefix + 'TAIL';
  f.use(owner, written(text)); await settle();
  assert.equal(f.env.classifications.length, 1); assert.equal(f.env.classifications[0]!.length, prefix.length);
  inspect(f, owner, (d, p) => {
    if (d.kind !== 'file') assert.fail('file');
    const row = d.rows[0]!, region = row.region!, key = row.nextSource!.key;
    assert.equal(region.text, text);
    let end = 0; const ranges = p.ranges(key)!;
    assert.equal(ranges((_a, b) => { end = b; }), true); assert.equal(end, 8192);
    const funding = f.sources.geometryFunding()!, layout = reflow(region.measured, { mode: 'file', width: 9000 }, funding.grant)!;
    const painted = paintFlat(region.text, region.measured, layout, ranges, p.roles.code, p.roles.prompt, Number.MAX_SAFE_INTEGER, funding.budget, funding.grant)!;
    try { const rows: string[] = []; painted.visitRows((_i, value) => rows.push(value));
      assert.equal(rows.map(stripVTControlCharacters).join(''), text);
      assert.ok(rows.join('').includes(p.roles.code.open + 'TAIL' + p.roles.code.close));
    } finally { painted.dispose(); layout.dispose(); }
  });
  f.use(owner, written(prefix + 'different suffix', 2)); await settle();
  assert.equal(f.env.classifications.length, 1);
  // Palette refresh must rebuild from full display, not mistake the borrowed Pi prefix for it.
  f.piTheme('light'); f.update(owner, { ...written(prefix + 'different suffix', 2), revision: 3, palette: 2 });
  f.cards.useful(owner, 3); await settle(); assert.equal(f.env.classifications.length, 2);
  assert.equal(f.env.classifications[1]!.length, prefix.length);
  f.use(owner, written('y' + prefix.slice(1) + 'different suffix', 4)); await settle();
  assert.equal(f.env.classifications.length, 3);
});

test('cards saturated Bash owns a finite Occipital prefix while full command continues and freezes', async () => {
  const f = fixture(true), owner = {}, prefix = 'é'.repeat(32768); f.theme();
  f.use(owner, bash(prefix + 'TAIL')); await settle();
  let index = f.calls.findIndex(c => c.request.op === 'highlight'); assert.ok(index >= 0);
  assert.equal(f.calls[index]!.request.sources[0].text.length, prefix.length);
  f.answerSource(index, prefix); await settle();
  for (let i = 0; i < f.calls.length; i++) if (!f.calls[i]!.done && f.calls[i]!.request.op === 'styles.resolve') { f.answerStyle(i, 77); await settle(); }
  const before = f.sources.stats(), count = f.calls.length;
  assert.equal(before.remoteLeases, 0);
  f.use(owner, bash(prefix + 'more suffix', false, 2)); await settle();
  assert.equal(command(f, owner), prefix + 'more suffix'); assert.equal(f.calls.length, count);
  assert.equal(f.sources.stats().preparedBytes, before.preparedBytes); assert.deepEqual(f.env.classifications, []);
  inspect(f, owner, (_d, p) => { assert.equal(p.origin, 'owned'); let end = 0, color = '';
    assert.equal(p.ranges(f.cards.identities(owner)[0]!.key)!((_a, b, s) => { end = b; color = s.open; }), true); assert.equal(end, 65536);
    assert.ok(color.includes('77')); });
  f.cards.freeze(owner); f.cards.pause(owner); f.cards.useful(owner, 2); await settle(); assert.equal(f.calls.length, count);
  f.cards.remove(owner); assert.equal(f.sources.stats().sourceRecords, 0);
});

test('cards saturated file pending Off veto, bounded fallback/recovery, freeze and actual owner GC retain a live peer', async () => {
  const f = fixture(true), prefix = 'x'.repeat(65536), full = prefix + 'VISIBLE_SUFFIX', peer = {};
  async function abandon() {
    const owner = {}; f.use(owner, written(full)); await settle();
    const pending = f.calls.findIndex(c => !c.done && c.request.op === 'highlight'); assert.ok(pending >= 0);
    assert.equal(f.calls[pending]!.request.sources[0].text, prefix);
    assert.equal(f.sources.stats().globalUnsettledJobs, 1);
    f.env.enabled = false; f.sources.setEnabled(false); f.cards.metadataChanged(); await settle();
    assert.equal(f.sources.stats().globalUnsettledJobs, 1, 'Off does not invent physical settlement');
    for (let i = 0; i < 3; i++) f.cards.useful(owner, 1);
    await settle(); assert.deepEqual(f.env.classifications, []);
    f.fault(pending, 'not_started'); await settle();
    assert.deepEqual(f.env.classifications, [prefix.slice(0, 8192)]);
    assert.equal(f.sources.stats().globalUnsettledJobs, 0);
    f.env.enabled = true; f.sources.setEnabled(true); f.cards.metadataChanged(); f.cards.useful(owner, 1); await settle();
    const recovery = f.calls.findIndex(c => !c.done && c.request.op === 'highlight'); assert.ok(recovery >= 0);
    assert.equal(f.calls[recovery]!.request.sources[0].text, prefix);
    f.answerSource(recovery, prefix); await settle();
    for (let i = 0; i < f.calls.length; i++) if (!f.calls[i]!.done && f.calls[i]!.request.op === 'styles.resolve') { f.answerStyle(i); await settle(); }
    const key = f.cards.identities(owner)[0]!.key;
    assert.equal(f.sources.borrowSource(key)?.text, prefix); assert.equal(f.sources.status(key)?.exact, true);
    inspect(f, owner, d => { assert.equal(d.kind, 'file'); if (d.kind === 'file') assert.equal(d.rows[0]!.region!.text, full); });
    return new WeakRef(owner);
  }
  const abandoned = await abandon(); f.use(peer, bash(prefix + 'PEER_SUFFIX')); await settle();
  for (let i = 0; i < f.calls.length; i++) if (!f.calls[i]!.done) {
    if (f.calls[i]!.request.op === 'styles.resolve') f.answerStyle(i); else f.answerSource(i, prefix); await settle();
  }
  const peerKey = f.cards.identities(peer)[0]!.key;
  assert.equal(f.sources.borrowSource(peerKey)?.text, prefix);
  f.cards.freeze(peer); f.cards.pause(peer); const count = f.calls.length, encoded = f.sources.stats().preparedBytes;
  const frozenText = 'y' + prefix.slice(1) + 'FROZEN_SUFFIX';
  f.use(peer, bash(frozenText, false, 2)); await settle();
  assert.equal(command(f, peer), frozenText); assert.equal(f.calls.length, count);
  assert.equal(f.sources.stats().preparedBytes, encoded, 'frozen useful resume cannot parse even an inside-prefix correction');
  inspect(f, peer, (_d, p) => { assert.equal(p.basis(peerKey, text => assert.equal(text, prefix)), true); });
  f.env.invalidated.length = 0; const before = f.sources.stats().retention.retainedBytes;
  for (let i = 0; i < 60; i++) { await turn(); global.gc!(); await settle(); if (!abandoned.deref()) break; }
  assert.equal(abandoned.deref(), undefined); assert.ok(f.sources.stats().retention.retainedBytes < before);
  assert.equal(f.sources.stats().sourceRecords, 1); inspect(f, peer, () => {});
  assert.ok(f.sources.stats().retention.retainedBytes > 0, 'frozen live peer still owns retained paint');
  f.cards.remove(peer); const removed = f.sources.stats(); assert.equal(removed.sourceRecords, 0);
  assert.equal(removed.globalUnsettledJobs, 0);
  for (const field of ['snapshotBytes', 'rangeBytes', 'bridgeBytes', 'displayBytes', 'displayOnlyRangeBytes'] as const) assert.equal(removed.retention[field], 0);
  // Reusable style/context cache belongs to the still-live controller; afterEach
  // separately requires zero total retention after controller disposal.
  console.log(JSON.stringify({ saturatedLifetime: true, pendingOff: 1, nativePrefixBytes: prefix.length,
    piPrefixBytes: f.env.classifications[0]!.length, recovered: true, collected: true, peerRemoved: true }));
});

test('card preparation completion follows actual classification and applied paint', { timeout: 2000 }, async () => {
  const f = fixture(), owner = {}, input = written('const completion = 7;');
  let signals = 0, watchdog: ReturnType<typeof setTimeout>;
  const completed = new Promise<void>((resolve, reject) => {
    watchdog = setTimeout(() => reject(new Error('Card preparation completion was not emitted')), 1000);
    f.env.beforeClassify = () => assert.equal(signals, 0, 'no completion signal while classification is running');
    f.env.prepared = (actual, receipt) => {
      try {
        signals++;
        assert.equal(actual === owner, true);
        assert.equal(receipt.revision, input.revision);
        assert.equal(receipt.palette, input.palette);
        assert.deepEqual(receipt.outcomes, ['pi']);
        assert.equal(receipt.applied, true);
        assert.equal(f.env.classifications.length, 1);
        inspect(f, owner, (display, paint) => {
          assert.equal(display.revision, input.revision);
          assert.equal(paint.publication, receipt.publication);
          assert.ok(paint.publication > 0);
          assert.equal(display.kind, 'file');
          if (display.kind === 'file') assert.equal(typeof paint.ranges(display.rows[0]!.nextSource!.key), 'function');
        });
        resolve();
      } catch (error) { reject(error); }
    };
  });
  try {
    f.use(owner, input);
    await completed;
    assert.equal(signals, 1);
    assert.deepEqual(f.env.preparations.map(receipt => receipt.phase), ['updated', 'prepared']);
    assert.equal(f.env.preparations[0]!.update, f.env.preparations[1]!.update);
    const service = { ...input, revision: 2, serviceRevision: 2 };
    assert.equal(f.update(owner, service), true);
    assert.equal(f.env.preparations.at(-1)!.update, f.env.preparations[0]!.update, 'service-only changes reuse completed source work');
  } finally { clearTimeout(watchdog!); }
});

test('replaced preparation does not report completion for the obsolete update', { timeout: 2000 }, async () => {
  const f = fixture(), owner = {}, first = written('const before = 1;'), next = written('const after = 2;', 2);
  const revisions: number[] = [];
  let watchdog: ReturnType<typeof setTimeout>;
  const completed = new Promise<void>((resolve, reject) => {
    watchdog = setTimeout(() => reject(new Error('Replacement preparation completion was not emitted')), 1000);
    f.env.prepared = (actual, receipt) => {
      try {
        assert.equal(actual === owner, true);
        revisions.push(receipt.revision);
        if (receipt.revision === next.revision) resolve();
      } catch (error) { reject(error); }
    };
  });
  try {
    f.env.beforeClassify = () => { f.env.beforeClassify = undefined; f.use(owner, next); };
    f.use(owner, first);
    await completed;
    assert.deepEqual(revisions, [next.revision]);
  } finally { clearTimeout(watchdog!); }
});

test('preparation completion distinguishes classification from failed paint application', { timeout: 2000 }, async () => {
  const f = fixture(), owner = {}, input = written('const denied = 3;');
  const funding = f.sources.geometryFunding.bind(f.sources);
  let deny = false, watchdog: ReturnType<typeof setTimeout>;
  f.sources.geometryFunding = (...args) => deny ? undefined : funding(...args);
  f.env.beforeClassify = () => { deny = true; };
  const completed = new Promise<Extract<CardPreparation, { phase: 'prepared' }>>((resolve, reject) => {
    watchdog = setTimeout(() => reject(new Error('Denied paint preparation was not reported')), 1000);
    f.env.prepared = (_owner, receipt) => resolve(receipt);
  });
  try {
    f.use(owner, input);
    const receipt = await completed;
    assert.equal(f.env.classifications.length, 1);
    assert.deepEqual(receipt.outcomes, ['pi']);
    assert.ok(receipt.publication > 0, 'retained neutral paint is not proof of applying the new classification');
    assert.equal(receipt.applied, false, 'a classified source alone must not acknowledge applied paint');
  } finally { clearTimeout(watchdog!); }
});

for (const partial of [false, true]) test(`preparation reports refused source admissions (partial=${partial})`, { timeout: 2000 }, async () => {
  const allowance = RETENTION_LIMITS.entryAllowance;
  const f = fixture(false, {}, partial ? allowance * 2 + 64 : allowance), owner = {};
  const input = partial ? edited('-1 const before = 1;\n+1 const after = 2;') : written('const omitted = 1;');
  let watchdog: ReturnType<typeof setTimeout>;
  const completed = new Promise<Extract<CardPreparation, { phase: 'prepared' }>>((resolve, reject) => {
    watchdog = setTimeout(() => reject(new Error('Refused preparation was not reported')), 1000);
    f.env.prepared = (_owner, receipt) => resolve(receipt);
  });
  try {
    f.use(owner, input);
    const receipt = await completed;
    assert.equal(f.cards.identities(owner).length, partial ? 1 : 0);
    assert.equal(f.env.classifications.length, partial ? 1 : 0);
    assert.ok(receipt.publication > 0, 'retained neutral/partial paint is allowed, but cannot prove all demanded source work');
    assert.equal(receipt.refused, 1);
  } finally { clearTimeout(watchdog!); }
});

for (const remaining of ['none', 'held-local', 'palette-change', 'retained-style', 'recoverable'] as const) test(`completion boundary: ${remaining === 'recoverable' ? 'recoverable' : 'terminal'} provider loss drains real card metadata (${remaining})`, { timeout: 12000 }, async t => {
  let bothBusy!: () => void, requested!: () => void, initiallyYielded!: () => void, terminalDelivered!: () => void, locallyYielded!: () => void, fallbackPrepared!: () => void, recovering!: () => void;
  const busy = new Promise<void>(resolve => { bothBusy = resolve; }), sourceRequest = new Promise<void>(resolve => { requested = resolve; });
  const initialYield = new Promise<void>(resolve => { initiallyYielded = resolve; }), terminal = new Promise<void>(resolve => { terminalDelivered = resolve; });
  const localYield = new Promise<void>(resolve => { locallyYielded = resolve; });
  const fallback = new Promise<void>(resolve => { fallbackPrepared = resolve; });
  const recovery = new Promise<void>(resolve => { recovering = resolve; });
  let releaseRecovery: (() => void) | undefined, sharedAttempts = 0, dispatched = 0;
  const a = fixture(true, { diagnostic: (_level, _area, explanation, fields) => {
    if (explanation === 'Native job dispatched' && fields?.operation === 'highlight' && ++dispatched === 2) bothBusy();
  } });
  const initialJobs = a.sources.stats().globalUnsettledJobs, initialBytes = a.sources.stats().globalTransientBytes;
  class LifetimePeer implements ProviderTransport {
    private finish!: (reason: TransportEnd) => void;
    ended = new Promise<TransportEnd>(resolve => { this.finish = resolve; });
    endReason: TransportEnd | undefined;
    calls: { request: Frame; resolve(value: unknown): void }[] = [];
    request(request: Frame): Promise<unknown> {
      return new Promise(resolve => {
        this.calls.push({ request, resolve });
        if (request.op === 'describe') resolve(semanticDescriptor(request.ticket, 'terminal'));
        if (request.op === 'highlight') requested();
      });
    }
    end(reason: TransportEnd) { this.endReason = reason; this.finish(reason); }
    async close() { this.endReason ??= 'closed'; this.finish(this.endReason); for (const call of this.calls) call.resolve({}); }
    source() {
      const call = this.calls.find(call => call.request.op === 'highlight')!, q = call.request, s = q.sources[0], bytes = Buffer.byteLength(s.text);
      call.resolve({ v: 4, ticket: q.ticket, instance: 'terminal', assets: 'assets', status: 'ok', body: {
        kind: 'source', vocabulary: 'a'.repeat(64), sources: [{ key: s.key, generation: s.generation, source_version: s.source_version,
          revision: 1, source_bytes: bytes, replace_from: 0, committed_bytes: bytes, complete: true, contexts: [[0, 1]], runs: [bytes, 1],
          counters: { committed_line_calls: 0, committed_line_bytes: 0, tail_calls: 1, tail_bytes: bytes } }] } });
    }
    styles() {
      const call = this.calls.find(call => call.request.op === 'styles.resolve'); assert.ok(call);
      const q = call.request;
      call.resolve({ v: 4, ticket: q.ticket, instance: 'terminal', assets: 'assets', status: 'ok', body: {
        kind: 'styles', vocabulary: q.vocabulary, rules: fingerprintRules(q.rules),
        styles: q.contexts.map(() => ({ foreground: { kind: 'rgb', r: 11, g: 2, b: 3 }, background: { kind: 'inherit' }, attributes: 0, attribute_mask: 0 })),
        indices: q.contexts.map(() => 1) } });
    }
  }
  const peer = new LifetimePeer(), replacement = new LifetimePeer(); let theme = getThemeByName('system')!; setThemeInstance(theme);
  let cards: CardSources<Owner>, metadata = 0, classifications = 0, outcomes: readonly string[] = [];
  const client = new SyntaxClient({ standaloneVersion: '0.2.0', initialTheme: { kind: 'pi', variant: 'dark' },
    provider: { tryShared: async () => {
      if (++sharedAttempts === 1) return peer;
      assert.equal(remaining, 'recoverable', 'terminal denial must not recover');
      return new Promise<ProviderTransport>(resolve => { releaseRecovery = () => resolve(replacement); recovering(); });
    }, acquireOwned: async () => { assert.fail('controlled shared recovery must not acquire owned'); } },
    onChange() { metadata++; cards?.metadataChanged(); if (client.snapshot().provider.availability === 'unavailable') terminalDelivered(); },
    onSourceChange(keys, groups) { cards?.sourceChanged(keys, groups); } });
  const execution = client.sourceWork as SourceExecution;
  cards = new CardSources(client, { preparePaletteInput: (_palette, _revision, _mode, funding) => a.runtime.preparePaletteInput(
    resolveTheme({ kind: 'pi', variant: 'dark' }).effective, theme, a.runtime.palette(theme), 'truecolor', funding),
    classify: text => { classifications++; return highlightCode(text, 'typescript'); }, invalidate() {}, requestRender() {},
    preparation(_owner, receipt) {
      if (receipt.phase !== 'prepared' || receipt.revision !== 2 || client.snapshot().provider.availability === 'ready') return;
      outcomes = [...receipt.outcomes];
      if (remaining === 'held-local' && phase === 'open') {
        phase = 'local';
        for (const preparation of local) execution.queuePreparation(execution.registerPreparation(preparation)!, true);
      }
      fallbackPrepared();
    } });
  const resumePreparation = execution.resumePreparation;
  let phase = 'initial', stage = 'startup', withdrawalWakes = 0, releaseInitial: (() => void) | undefined, releaseLocal: (() => void) | undefined;
  t.mock.method(execution, 'resumePreparation', function(this: SourceExecution) {
    const resume = () => resumePreparation.call(this);
    if (phase === 'initial') { phase = 'initial-held'; releaseInitial = resume; initiallyYielded(); return; }
    if (phase === 'local' && visits.length > 0) { phase = 'local-held'; releaseLocal = resume; locallyYielded(); return; }
    resume();
  });
  const owner = {}, visits: number[] = [];
  const local = Array.from({ length: 3 }, (_, i) => ({ keys: new Set<string>(), needsRefresh() { return false; }, requiresCredit() { return false; }, prepare() { visits.push(i); } }));
  try {
    assert.equal(initialJobs, 0); assert.equal(initialBytes, 0);
    let unrelated = 0; globalThis.setImmediate(() => { unrelated++; }); await settle();
    assert.equal(unrelated, 1, 'an unrelated host continuation cannot be mistaken for this execution owner yielding');
    assert.equal(releaseInitial === undefined, true);
    await client.start(); assert.equal(await awaitFixture(client.whenSettled()), true);
    const input = { ...written('const terminal = 1;'), palette: a.runtime.palette(theme) };
    cards.updateDisplay(owner, input); cards.useful(owner, input.revision);
    await awaitFixture(sourceRequest); await awaitFixture(initialYield);
    const p = client.snapshot().effective!;
    for (const key of ['a', 'b']) a.sources.observe({ key, text: key, version: 1, complete: true });
    a.sources.flush(); peer.source(); await awaitFixture(busy);
    assert.equal(a.sources.stats().globalUnsettledJobs, 2); assert.equal(execution.stats().unsettledJobs, 0);
    assert.ok(releaseInitial); phase = 'open'; releaseInitial(); await settle();
    assert.equal(execution.stats().waitingOwners, 1, 'B owns real credit interest after its actual SOURCE reply and preparation continuation');
    assert.equal(peer.calls.length, 2, 'only metadata and SOURCE were dispatched; STYLE waits on foreign credit');
    const key = cards.identities(owner)[0]!.key;
    const retained = remaining === 'retained-style';
    const latest = retained ? input : { ...written('const terminal = 2;', 2), palette: input.palette };
    if (!retained) { cards.updateDisplay(owner, latest); cards.useful(owner, latest.revision); await settle(); }
    assert.equal(execution.status(key)!.version, retained ? 1 : 2, 'source ownership remains while native dispatch is credit-blocked');
    assert.equal(execution.stats().waitingOwners, 1);
    const generation = execution.status(key)!.generation;
    let completion = client.whenSettled(), completed = false; void completion.then(() => { completed = true; });
    const beforeMetadata = metadata, bytes = a.sources.stats().globalTransientBytes;
    const recoverable = remaining === 'recoverable';
    peer.end(recoverable ? 'lost' : 'denied'); await awaitFixture(recoverable ? recovery : terminal);
    stage = 'provider-fallback'; if (!retained) await awaitFixture(fallback);
    if (!recoverable) assert.equal(await awaitFixture(client.broker.whenSettled()), true);
    await settle();
    assert.equal(client.snapshot().provider.reason, recoverable ? 'proven_loss' : 'transport_denied');
    assert.equal(client.snapshot().provider.availability, recoverable ? 'transitioning' : 'unavailable');
    assert.equal(client.broker.stats().recoveryTimers, 0); assert.equal(client.broker.stats().activeProbes, 0);
    assert.equal(client.snapshot().effective?.id, 'pi'); assert.ok(metadata > beforeMetadata);
    assert.equal(execution.status(key)!.generation, generation, 'metadata fallback retains the source rather than invoking a removal hook');
    assert.equal(peer.calls.length, 2); assert.equal(classifications, retained ? 0 : 1, 'only an unparsed FILE needs a real Pi classifier fallback');
    assert.deepEqual(outcomes, retained ? [] : ['pi']);
    assert.equal(cards.visit(owner, (display, paint) => { assert.equal(display.kind, 'file'); assert.equal(paint.origin, 'pi'); if (display.kind === 'file') assert.equal(display.rows.find(row => row.region)?.region?.text, retained ? 'const terminal = 1;' : 'const terminal = 2;'); }), true);
    if (remaining === 'held-local') {
      stage = 'local-continuation'; await awaitFixture(localYield);
      assert.ok(visits.length > 0 && visits.length < 3); assert.equal(completed, false, 'reentrant local work is owed by the original observation');
      cards.remove(owner); assert.equal(completed, false, 'withdrawing native interest cannot release a held local continuation');
      assert.equal(execution.stats().unsettledJobs, 0); assert.ok(releaseLocal); phase = 'open'; releaseLocal();
    }
    if (remaining === 'palette-change' || retained) {
      const wake = execution.wake;
      t.mock.method(execution, 'wake', function(this: SourceExecution) { withdrawalWakes++; return wake.call(this); });
      theme = getThemeByName('dark')!; setThemeInstance(theme);
      const next = { ...latest, revision: 3, palette: a.runtime.palette(theme) };
      cards.updateDisplay(owner, next); cards.useful(owner, next.revision); await settle();
      assert.ok(withdrawalWakes <= 1, 'a single actual palette replacement cannot add repeated withdrawal wakes');
      completion = client.whenSettled();
    }
    if (recoverable) {
      assert.equal(await awaitFixture(execution.whenSettled()), true, 'source work can drain while the broker owes recovery');
      const brokerCompletion = client.broker.whenSettled(); let brokerCompleted = false; void brokerCompletion.then(() => { brokerCompleted = true; });
      await settle(); assert.equal(completed, false); assert.equal(brokerCompleted, false);
      assert.equal(sharedAttempts, 2); assert.equal(execution.stats().waitingOwners, 0);
      assert.equal(a.sources.stats().globalUnsettledJobs, 2); assert.equal(a.sources.stats().globalTransientBytes, bytes);
      assert.ok(releaseRecovery); releaseRecovery(); assert.equal(await awaitFixture(brokerCompletion), true); await settle();
      stage = 'ready-credit';
      assert.equal(client.snapshot().provider.availability, 'ready');
      assert.deepEqual(replacement.calls.map(call => call.request.op), ['describe'], 'native work cannot bypass held foreign credit');
      assert.equal(a.sources.stats().globalUnsettledJobs, 2); assert.equal(a.sources.stats().globalTransientBytes, bytes);
      assert.equal(execution.stats().unsettledJobs, 0); assert.equal(execution.stats().pendingCloses, 0);
      assert.equal(execution.stats().waitingOwners, 1);
      assert.equal(execution.status(key)!.version, 2); assert.equal(execution.status(key)!.exact, false);
      assert.equal(execution.status(key)!.protective, false); assert.equal(execution.status(key)!.acknowledgedVersion, undefined);
      assert.equal(execution.borrowSource(key)?.text, 'const terminal = 2;');
      assert.equal(execution.workStatus(key).fallbackEligible, false); assert.equal(classifications, 1);
      assert.equal(completed, false, 'ready Pi paint does not settle the still-owed native target');
      let sourceCompleted = false; const sourceCompletion = execution.whenSettled(); void sourceCompletion.then(() => { sourceCompleted = true; });
      await settle(); assert.equal(sourceCompleted, false);
      stage = 'foreign-retirement'; a.sources.dispose();
      assert.equal(a.sources.stats().globalUnsettledJobs, 2, 'disposing a foreign owner is not physical settlement');
      assert.equal(a.sources.stats().globalTransientBytes, bytes);
      assert.equal(a.calls.filter(call => !call.done).length, 2);
      for (const call of a.calls) if (!call.done) call.reject(new RequestFailure('cleanup', 'not_started'));
      await settle(); stage = 'native-source';
      assert.equal(a.sources.stats().transientBytes, 0);
      assert.deepEqual(replacement.calls.map(call => call.request.op), ['describe', 'highlight']);
      const target = replacement.calls[1]!.request.sources[0];
      assert.equal(target.source_version, 2); assert.equal(target.text, 'const terminal = 2;');
      assert.equal(target.generation, generation, 'recovery reuses the already-funded replacement target');
      assert.equal(target.generation, execution.status(key)!.generation);
      assert.equal(execution.stats().unsettledJobs, 1); assert.equal(execution.stats().globalUnsettledJobs, 1);
      assert.equal(completed, false); assert.equal(sourceCompleted, false);
      replacement.source(); await settle(); stage = 'native-style';
      assert.deepEqual(replacement.calls.map(call => call.request.op), ['describe', 'highlight', 'styles.resolve']);
      assert.equal(execution.status(key)!.acknowledgedVersion, 2);
      assert.equal(execution.stats().unsettledJobs, 1); assert.equal(completed, false); assert.equal(sourceCompleted, false);
      replacement.styles(); assert.equal(await awaitFixture(sourceCompletion), true);
    }
    stage = 'completion'; assert.equal(await awaitFixture(completion), true);
    if (remaining === 'held-local') assert.deepEqual(visits, [2, 1, 0]);
    if (recoverable) {
      assert.equal(execution.status(key)!.acknowledgedVersion, 2); assert.equal(execution.status(key)!.exact, true);
      let nativeStyle: string | undefined;
      assert.equal(execution.visitRanges(key, (_start, _end, style) => {
        assert.deepEqual(style.foreground, { kind: 'rgb', r: 11, g: 2, b: 3 });
        const compiled = compileStyleAnsi(style, 'truecolor').open;
        if (nativeStyle !== undefined) assert.equal(compiled, nativeStyle);
        nativeStyle = compiled;
      }), true);
      assert.ok(nativeStyle);
      assert.equal(cards.visit(owner, (display, paint) => {
        assert.equal(display.kind, 'file'); if (display.kind !== 'file') return;
        assert.equal(display.rows.find(row => row.region)?.region?.text, 'const terminal = 2;');
        const ranges = paint.ranges(key); assert.ok(ranges);
        let end = 0;
        assert.equal(ranges((start, next, style) => { assert.equal(start, end); assert.equal(style.open, nativeStyle); end = next; }), true);
        assert.equal(end, Buffer.byteLength('const terminal = 2;'), 'current card ranges use the completed native styles, not retained Pi fallback');
      }), true);
      assert.equal(execution.stats().waitingOwners, 0); assert.equal(execution.stats().unsettledJobs, 0);
      assert.equal(a.sources.stats().globalUnsettledJobs, initialJobs); assert.equal(a.sources.stats().globalTransientBytes, initialBytes);
      assert.equal(classifications, 1); assert.equal(sharedAttempts, 2);
      const requests = replacement.calls.length;
      assert.equal(await awaitFixture(client.whenSettled()), true); await settle();
      assert.equal(replacement.calls.length, requests); assert.equal(classifications, 1);
    } else {
      assert.equal(a.sources.stats().globalUnsettledJobs, 2); assert.equal(a.sources.stats().globalTransientBytes, bytes);
    }
  } catch (error) {
    const state = execution.stats();
    console.log(JSON.stringify({ terminalProviderProbe: { remaining, stage, availability: client.snapshot().provider.availability,
      classifications, outcomes, withdrawalWakes, waitingOwners: state.waitingOwners, jobs: state.unsettledJobs, globalJobs: state.globalUnsettledJobs,
      closes: state.pendingCloses, recoveryTimers: client.broker.stats().recoveryTimers } }));
    throw error;
  } finally {
    phase = 'open'; releaseInitial?.(); releaseLocal?.(); releaseRecovery?.(); cards.dispose(); await client.dispose();
    a.sources.dispose(); for (const call of a.calls) call.reject(new RequestFailure('cleanup', 'not_started')); await settle();
  }
});

for (const action of ['none', 'pause', 'replace', 'remove'] as const) test(`second actual FILE request diagnostic: ${action} preserves admission and stops only the abandoned traversal`, async () => {
  const trace = diagnosticCardFixture(), { f } = trace, owner = {};
  f.theme('catppuccin-dark');
  assert.equal(f.update(owner, edited(threeFragmentEdit)), true);
  const group = cardState(f.cards, owner)?.ticket?.work;
  assert.ok(group);
  let expectedKeys: string[] = [];
  inspect(f, owner, display => {
    if (display.kind !== 'file') assert.fail('FILE with both source sides');
    expectedKeys = [...new Set(display.rows.flatMap(row => [row.oldSource?.key, row.nextSource?.key].filter(key => key !== undefined)))].sort();
  });
  assert.equal(expectedKeys.length, 6, 'the real FILE display has three fragments on each side');
  const version = 1;
  let nestedAccepted: boolean | undefined;
  if (action !== 'none') trace.reenterOnSecond(() => {
    if (action === 'pause') f.cards.pause(owner);
    else if (action === 'remove') f.cards.remove(owner);
    else {
      nestedAccepted = f.update(owner, written('const winner_fragment = 3;', 2));
      f.cards.useful(owner, 2);
    }
  });
  f.cards.useful(owner, 1); await settle();
  assert.equal(trace.reentryError, undefined); assert.equal(trace.reentryInvoked, action !== 'none');
  assertDiagnosticStatus(trace.diagnostics);
  const original = trace.submitted.filter(item => item.version === version);
  const expected = action === 'none' ? expectedKeys.length : 2;
  assert.deepEqual(original.map(item => item.key), expectedKeys.slice(0, expected));
  assert.deepEqual(trace.diagnostics.slice(0, expected).map(({ key, version }) => ({ key, version })), original);
  assert.deepEqual(trace.diagnostics.slice(0, expected).map(item => item.submitted), Array.from({ length: expected }, (_, i) => i + 1));
  assert.equal(f.env.preparations.filter(receipt => receipt.phase === 'prepared' && receipt.revision === 1).length, action === 'none' ? 1 : 0);
  assert.deepEqual(f.env.classifications, []);
  const work = sourceWorkRegistry(f.sources), live = action !== 'remove';
  assert.equal(work.has(group), live); assert.deepEqual(trace.unregistered, live ? [] : [group.id]);
  if (action === 'replace') {
    assert.equal(nestedAccepted, true);
    assert.deepEqual(sourceIdentities(f, owner), [{ key: original[0]!.key, version: 2 }]);
    assert.deepEqual(trace.submitted.slice(expected), [{ key: original[0]!.key, version: 2 }]);
    assert.equal(f.sources.workStatus(original[0]!.key).version, 2);
    inspect(f, owner, display => {
      if (display.kind !== 'file') assert.fail('FILE winner');
      assert.equal(display.rows[0]?.region?.text, 'const winner_fragment = 3;');
    });
  } else if (action === 'none') {
    assert.deepEqual(sourceIdentities(f, owner), original);
    assert.equal(f.env.preparations.filter(receipt => receipt.phase === 'prepared').length, 1);
  } else {
    assert.deepEqual(sourceIdentities(f, owner), []);
    assert.equal(f.env.preparations.some(receipt => receipt.phase === 'prepared'), false);
    for (const { key } of original) assert.equal(f.sources.workStatus(key).version, action === 'pause' ? version : undefined);
  }
  const stats = f.sources.stats();
  // A pause of card preparation does not revoke the earlier two admitted SOURCE demands.
  assert.equal(stats.globalUnsettledJobs > 0, action !== 'remove');
  assert.equal(stats.globalTransientBytes > 0, stats.globalUnsettledJobs > 0);
  if (action === 'pause') {
    const dispatched = f.calls.flatMap(call => call.request.sources?.map((source: Frame) => source.text) ?? []);
    assert.deepEqual(dispatched, ['#!/usr/bin/env python3\n\t😀\n\ntail', '名']);
  }
  await rejectPendingSourceCalls(f);
});
