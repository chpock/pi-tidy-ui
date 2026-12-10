import '../../../fixtures/test-guard.mjs';
import { SourceExecution } from '../../../../src/highlighting/source-execution.ts';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { setImmediate as turn, setTimeout as delay } from 'node:timers/promises';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RuntimeHealth } from '../../../../src/diagnostics/runtime-health.ts';
import { reportRuntime } from '../../../../src/diagnostics/diagnostics.ts';
import { SyntaxClient } from '../../../../src/application/syntax-client.ts';
import { SyntaxRuntime } from '../../../../src/application/syntax-runtime.ts';
import { ApplicationPreferences } from '../../../../src/application/preferences.ts';
import { ExtensionSettings, SETTINGS_FILE_MAX_BYTES, type SettingsLoadResult, type SettingsSaveResult } from '../../../../src/application/settings.ts';
import type { ThemePreference, ThemeVariant } from '../../../../src/appearance/theme-preference.ts';
import { type ProviderTransport } from '../../../../src/occipital/provider.ts';
import { fingerprintRules } from '../../../../src/occipital/wire/style-rules.ts';
import { compactSelection } from '../../../fixtures/syntax/palettes/test-style-selection.ts';
import { CardSources } from '../../../../src/syntax/cards.ts';
import { PaletteInputOwner } from '../../../../src/syntax/pi-input-owner.ts';
import { bashToolReaderFixture, fileToolReaderFixture } from '../../../fixtures/tool-adapters/reader-fixture.ts';
import { highlightCode } from '@earendil-works/pi-coding-agent';
import { getThemeByName, initTheme, setThemeInstance } from '../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
import { piPreference, native, deferred, descriptor, Peer, Clock, Store, clients, disposeClients, settle, fixture, demand, nativeStyles } from './support/client-fixture.ts';

afterEach(disposeClients);

const pi = { id: 'pi', label: 'Follow Pi', fingerprint: 'pi-palette-v1' };
const preference = (id: string, variant: ThemeVariant = 'dark'): Extract<ThemePreference, { kind: 'theme' }> =>
  ({ kind: 'theme', id: id.replace(/-(?:dark|light)$/u, ''), variant });
const themeChoice = preference('gruvbox-dark');
async function parsedSources(f: ReturnType<typeof fixture>, keys: string[], firstContext = 1) {
  for (const [offset, key] of keys.entries()) {
    f.c.sourceWork.observe(demand(f.c, key)); f.c.sourcePump.flush();
    const index = f.peer.calls.length - 1; assert.equal(f.peer.calls[index]!.request.op, 'highlight');
    f.peer.answerSource(index, firstContext + offset); await settle();
  }
}

test('constructor, snapshots and source inspection never load, acquire or dispatch', async () => {
  const f = fixture({ initialTheme: piPreference }); const before = f.c.sourceStatistics.stats();
  for (let i = 0; i < 20; i++) { f.c.snapshot(); f.c.sourceWork.status('one'); f.c.sourcePump.flush(); }
  assert.equal(f.store.loads, 0); assert.equal(f.store.writes.length, 0); assert.equal(f.sharedAttempts(), 0);
  assert.equal(f.acquisitions(), 0); assert.equal(f.peer.calls.length, 0); assert.deepEqual(f.c.sourceStatistics.stats(), before);
  assert.equal(f.c.sourceWork.observe({ key: 'one', version: 1, text: 'x', complete: true }), false);
  assert.equal(f.c.snapshot().enabled, true); assert.equal(f.c.snapshot().effective, undefined);
  assert.equal(f.peer.calls.length, 0);
});
for (const choice of [piPreference, themeChoice, preference('missing')] as ThemePreference[]) {
  test(`one startup restores ${JSON.stringify(choice)} without writing defaults`, async () => {
    const store = new Store(); store.restored = { ok: true, themePreference: choice }; const f = fixture({}, store);
    const a = f.c.start(), b = f.c.start(); assert.equal(a, b); await a; await f.c.start();
    assert.equal(store.loads, 1); assert.equal(store.writes.length, 0); assert.equal(f.sharedAttempts(), 1); assert.equal(f.acquisitions(), 0);
    assert.deepEqual(f.c.snapshot().selected, choice); assert.equal(f.c.snapshot().effective?.id, choice.kind === 'theme' && choice.id === 'gruvbox' ? native.id : pi.id);
    assert.equal(f.errors.length, choice.kind === 'theme' && choice.id === 'missing' ? 1 : 0);
    assert.deepEqual(f.peer.calls.map(call => call.request.op), ['describe']);
  });
}

test('provider readiness does not publish a palette before settings load; explicit choice beats slow load', async () => {
  const restored = deferred<SettingsLoadResult>(), store = new Store(); store.loadResult = restored.promise; const f = fixture({}, store);
  const start = f.c.start(); await settle(); assert.ok(f.c.snapshot().provider.description); assert.equal(f.c.snapshot().effective, undefined);
  assert.equal(f.c.sourceWork.observe({ key: 'one', version: 1, text: 'x', complete: true }), false);
  const choice: ThemePreference = preference(native.id); await f.preferences.confirmTheme(f.themeScope, choice); choice.id = 'mutated';
  assert.deepEqual(f.c.snapshot().selected, themeChoice); assert.equal(f.c.snapshot().effective?.id, native.id);
  restored.resolve({ ok: true, themePreference: piPreference }); await start;
  assert.equal(f.c.snapshot().effective?.id, native.id); assert.equal(f.peer.calls.length, 1);
  const snapshot = f.c.snapshot(); (snapshot.selected as { id: string }).id = 'bad'; (snapshot.effective as { fingerprint: string }).fingerprint = 'bad';
  assert.equal(f.c.snapshot().effective?.fingerprint, native.fingerprint); assert.equal((f.c.snapshot().selected as { id: string }).id, 'gruvbox');
  assert.equal(f.c.snapshot().provider.description, f.c.broker.snapshot().description);
});

test('application settings failure supplies Pi defaults and one bounded health report without a second native reader', async () => {
  const store = new Store(); store.restored = { ok: false, themePreference: piPreference, issue: { code: 'invalid-theme', message: 'Settings contain an invalid syntax theme preference.' } };
  const notices: string[] = [], health = new RuntimeHealth(message => notices.push(message)), diagnostic = health.sink(() => {});
  const f = fixture({ diagnostic }, store); await f.c.start(); f.preferences.reportInitialIssue(diagnostic); await settle();
  assert.equal(f.c.snapshot().effective?.id, 'pi'); assert.equal(store.writes.length, 0); assert.equal(store.loads, 1);
  assert.equal(f.errors.length, 0); assert.equal(health.snapshot().errors, 1); assert.equal(notices.length, 1);
  const otherNotices: string[] = [], otherHealth = new RuntimeHealth(message => otherNotices.push(message)), otherDiagnostic = otherHealth.sink(() => {});
  const other = fixture({ diagnostic: otherDiagnostic, settings: { load: async () => { throw Error('/SECRET/path'); }, update: async () => ({ ok: true }) } });
  await other.c.start(); other.preferences.reportInitialIssue(otherDiagnostic); await settle();
  assert.equal(other.c.snapshot().effective?.id, 'pi'); assert.equal(other.errors.length, 0); assert.equal(otherNotices.length, 1);
  assert.doesNotMatch(otherNotices[0]!, /SECRET/); assert.equal(JSON.stringify(other.c.snapshot()).includes('SECRET'), false);
});

test('real store failure keeps prior disk and new active choice; cancellation signals are per-save', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'syntax-client-')); const file = join(directory, 'config.json');
  try {
    const previous = '{"syntaxTheme":{"kind":"pi"}}\n'; await writeFile(file, previous);
    const settings = new ExtensionSettings({ file }); const f = fixture({ settings }); await f.c.start();
    await writeFile(file, 'invalid'); assert.equal((await f.preferences.confirmTheme(f.themeScope, preference(native.id))).ok, false);
    assert.equal(f.c.snapshot().effective?.id, native.id); assert.equal(await readFile(file, 'utf8'), 'invalid');
    assert.equal(f.c.snapshot().lastIssue?.includes('invalid JSON'), true);
    const fixed = { syntaxTheme: { kind: 'pi' }, unknown: '' };
    fixed.unknown = 'x'.repeat(SETTINGS_FILE_MAX_BYTES - Buffer.byteLength(JSON.stringify(fixed)));
    const valid = JSON.stringify(fixed); await writeFile(file, valid);
    const retained = fixture({ settings }); await retained.c.start();
    assert.equal(retained.c.snapshot().effective?.id, 'pi');
    assert.equal((await retained.preferences.confirmTheme(retained.themeScope, preference(native.id))).ok, false);
    assert.equal(retained.c.snapshot().effective?.id, native.id);
    assert.equal(await readFile(file, 'utf8'), valid, 'failed oversized replacement must keep previous valid disk file');
  } finally { await rm(directory, { recursive: true, force: true }); }
  const held = deferred<SettingsSaveResult>(), store = new Store(); store.saveResult = held.promise; const f = fixture({}, store); await f.c.start();
  const first = f.preferences.confirmTheme(f.themeScope, preference(native.id)); const second = f.preferences.confirmTheme(f.themeScope, piPreference);
  assert.notEqual(store.writes[0]!.signal, store.writes[1]!.signal); assert.equal(store.writes[0]!.signal!.aborted, true);
  const off = f.c.setEnabled(false); assert.equal(store.writes[1]!.signal!.aborted, true); await off;
  const third = f.preferences.confirmTheme(f.themeScope, piPreference); assert.equal(store.writes[2]!.signal!.aborted, false);
  await f.c.dispose(); assert.equal(store.writes[2]!.signal!.aborted, true);
  held.resolve({ ok: false, issue: { code: 'write-failed', message: 'SECRET' } }); await Promise.all([first, second, third]);
  assert.equal(f.c.snapshot().lastIssue, undefined); assert.equal(f.errors.length, 0);
});

test('off retires sources synchronously and startup while off does not acquire a provider', async () => {
  const f = fixture(); await f.c.setEnabled(false);
  await f.c.start();
  assert.equal(f.sharedAttempts(), 0); assert.equal(f.store.loads, 1); assert.equal(f.c.snapshot().effective?.id, pi.id);
  await f.preferences.confirmTheme(f.themeScope, preference(native.id)); assert.equal(f.sharedAttempts(), 0);
  await f.c.setEnabled(true); assert.equal(f.c.snapshot().effective?.id, native.id);
  const source = demand(f.c); f.c.sourceWork.observe(source); f.c.sourcePump.flush();
  const call = f.peer.calls.at(-1)!; const exit = deferred<void>(); f.peer.exit = exit.promise;
  const stopping = f.c.setEnabled(false); assert.equal(call.options!.signal!.aborted, true); assert.equal(f.c.sourceStatistics.stats().sourceRecords, 1, 'off retains paid primitive execution evidence, not native payload');
  assert.equal(f.c.sourceStatistics.stats().retention.retainedBytes, 0);
  assert.equal(f.c.snapshot().enabled, false); exit.resolve(); await stopping;
  await f.c.setEnabled(true); assert.equal(f.store.loads, 1); assert.equal(f.store.writes.length, 1);
  await f.c.dispose();
  const counts = [f.sharedAttempts(), f.store.writes.length, f.notices(), f.errors.length];
  await f.c.start(); await f.c.setEnabled(true); await f.preferences.confirmTheme(f.themeScope, piPreference); await settle();
  assert.deepEqual([f.sharedAttempts(), f.store.writes.length, f.notices(), f.errors.length], counts);
});

test('unknown local theme warns once; palette choice is independent of provider metadata', async () => {
  const missing = 'quote"\n\u001b'; const store = new Store(); store.restored = { ok: true, themePreference: preference(missing) };
  const f = fixture({}, store); await f.c.start();
  assert.equal(f.errors.length, 1); assert.ok(f.errors[0]!.includes(JSON.stringify(missing))); assert.equal(f.errors[0]!.includes('\u001b'), false);
  assert.equal(f.c.snapshot().effective?.id, 'pi');
  await f.c.setEnabled(false); await f.c.setEnabled(true); assert.equal(f.errors.length, 1);
  await f.preferences.confirmTheme(f.themeScope, themeChoice);
  assert.equal(f.errors.length, 1); assert.equal(f.c.snapshot().effective?.id, native.id);
  assert.deepEqual(f.c.snapshot().selected, themeChoice); assert.equal(store.writes.length, 1);
  assert.deepEqual(f.peer.calls.map(call => call.request.op), ['describe']);
});


test('local palette changes never reparse or re-request SOURCE', async () => {
  const f = fixture(); await f.c.start(); await f.preferences.confirmTheme(f.themeScope, themeChoice);
  const source = demand(f.c); f.c.sourceWork.observe(source); f.c.sourcePump.flush(); f.peer.answerSource(1); await settle();
  const stats = f.c.sourceStatistics.stats(), accepted = f.c.broker.stats().successfulClassifications;
  const calls = f.peer.calls.length;
  await f.preferences.confirmTheme(f.themeScope, preference('solarized')); await settle();
  assert.equal(f.c.snapshot().effective?.id, 'solarized-dark');
  assert.equal(f.peer.calls.length, calls, 'owned palette selection is local and does not ask the helper for a theme catalogue');
  assert.deepEqual(f.c.sourceStatistics.stats(), stats); assert.equal(f.c.broker.stats().successfulClassifications, accepted);
});
test('ordinary off/on preserves initialShared and does not restart an old return window', async () => {
  const clock = new Clock(), first = new Peer(); let attempts = 0;
  const f = fixture({ provider: { clock, tryShared: async () => ++attempts === 1 ? first : undefined, acquireOwned: async () => new Peer() } });
  await f.c.start(); first.end('lost'); await settle();
  assert.equal(f.c.snapshot().provider.availability, 'unavailable');
  assert.equal(await f.c.broker.whenSettled(), true);
  await f.c.broker.recover(); assert.equal(f.c.broker.snapshot().kind, 'owned');
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.snapshot().provider.kind, 'owned');
  const episodes = f.c.broker.stats().recoveryEpisodes;
  await clock.advance(60000);
  const probes = f.c.broker.stats().probesStarted;
  assert.equal(probes, 1, 'the existing return-window tick occurs during the service-spacing interval');
  await f.c.setEnabled(false); await f.c.setEnabled(true); assert.equal(f.c.snapshot().provider.initialShared, true);
  assert.equal(f.c.snapshot().provider.availability, 'ready');
  assert.equal(f.c.broker.stats().recoveryTimers, 0); assert.equal(f.c.broker.stats().recoveryEpisodes, episodes);
  await clock.advance(600000); assert.equal(f.c.broker.stats().probesStarted, probes, 'Off/On creates no new return-window probe');
  assert.equal(f.store.writes.length, 0);
});

function detachedOwner(peer: Peer, preferences: ApplicationPreferences) {
  const themeScope = preferences.openThemeScope();
  const c = new SyntaxClient({ provider: { tryShared: async () => peer, acquireOwned: async () => new Peer() }, standaloneVersion: '0.1.0', initialTheme: piPreference,
    onActivationChanged: themeScope.onActivationChanged, onDisposed: themeScope.onDisposed });
  themeScope.bind(c);
  const execution = c.sourceWork;
  assert.ok(execution instanceof SourceExecution);
  assert.equal(c.sourcePump, execution); assert.equal(c.sourceStatistics, execution); assert.equal(c.sourceLifecycle, execution);
  return { weak: new WeakRef(c), broker: c.broker, execution, start: c.start() };
}
function nativeScopeProbe(preferences: ApplicationPreferences) {
  const scope = preferences.openThemeScope();
  const client = new SyntaxClient({ standaloneVersion: 'scope-release', initialTheme: piPreference,
    provider: { tryShared: async () => new Peer(), acquireOwned: async () => new Peer() },
    onActivationChanged: scope.onActivationChanged, onDisposed: scope.onDisposed });
  scope.bind(client); clients.add(client);
  return { client, scope: new WeakRef(scope) };
}
test('application preference owner releases retired native scope while the factory and client remain live', { timeout: 10000 }, async () => {
  assert.equal(typeof global.gc, 'function');
  const preferences = new ApplicationPreferences(new Store(), { appearanceEnabled: true, loggingEnabled: true });
  const probe = nativeScopeProbe(preferences);
  for (let i = 0; i < 3; i++) { await delay(0); global.gc!(); await delay(0); }
  assert.equal(probe.scope.deref() !== undefined, true, 'an active native incarnation has a real retained confirmation scope');
  await probe.client.dispose();
  for (let i = 0; i < 100; i++) { await delay(0); global.gc!(); await delay(0); if (!probe.scope.deref()) break; }
  assert.equal(probe.scope.deref() === undefined, true, 'actual native disposal releases the matching confirmation scope');
  assert.deepEqual(preferences.selectedTheme, piPreference);
  assert.equal(probe.client.snapshot().provider.availability, 'disposed');
});
test('retained production broker/source observer callbacks cannot retain first owner under active second client', async () => {
  assert.equal(typeof global.gc, 'function', 'run this control with --expose-gc');
  const preferences = new ApplicationPreferences(new Store(), { appearanceEnabled: true, loggingEnabled: true });
  const peer = new Peer(), first = detachedOwner(peer, preferences); await first.start;
  const second = fixture(); await second.c.start();
  for (let i = 0; i < 100; i++) { await delay(0); global.gc!(); await delay(0); if (!first.weak.deref()) break; }
  assert.equal(first.weak.deref() === undefined, true, 'live preference scope and borrowed native owners must not retain the first client');
  assert.deepEqual(preferences.selectedTheme, piPreference);
  assert.equal(second.c.snapshot().provider.availability, 'ready');
  first.execution.observe({ key: 'collected', version: 1, text: 'x', complete: true });
  first.execution.flush(); peer.answerSource(1); await settle();
  assert.equal(peer.calls.length, 2, 'retained source observer must not resurrect collected client metadata work');
  assert.equal(second.c.snapshot().provider.availability, 'ready'); first.execution.dispose(); await first.broker.dispose();
});

test('explicit preference before start is not overwritten by startup restore; known late restore gates native work', async () => {
  const early = fixture(); await early.preferences.confirmTheme(early.themeScope, preference(native.id)); await early.c.start();
  assert.equal(early.c.snapshot().effective?.id, native.id); assert.equal(early.store.loads, 1);
  const load = deferred<SettingsLoadResult>(), store = new Store(); store.loadResult = load.promise;
  const f = fixture({}, store); const start = f.c.start(); await settle();
  const piDemand = { key: 'one', version: 1, text: 'x', complete: true };
  assert.equal(f.c.sourceWork.observe(piDemand), false); f.c.sourcePump.flush(); assert.equal(f.peer.calls.length, 1);
  load.resolve({ ok: true, themePreference: preference(native.id) }); await start;
  f.c.sourceWork.observe(demand(f.c)); f.c.sourcePump.flush();
  assert.equal(f.c.snapshot().effective?.id, native.id);
  assert.equal(Object.hasOwn(f.peer.calls[1]!.request.sources[0], 'profile'), false);
  assert.equal(Object.hasOwn(f.peer.calls[1]!.request.sources[0], 'fingerprint'), false);
  f.peer.answerSource(1); await settle(); nativeStyles(f.c); f.peer.answerStyle(2); await settle();
  assert.ok(f.c.sourceWork.displayBasis('one')); assert.equal(f.peer.calls[2]!.request.rules.revision, 2);
  assert.equal(f.peer.calls[2]!.request.rules.binding_slots, 44);
  assert.equal(f.c.broker.stats().successfulClassifications, 1); assert.equal(f.c.broker.stats().styleDispatches, 1);
});

test('stale source reply after current content demand cannot publish or reset classification crash budget', async () => {
  const f = fixture(); await f.c.start(); f.c.sourceWork.observe(demand(f.c)); f.c.sourcePump.flush();
  const old = f.peer.calls[1]!; await f.preferences.confirmTheme(f.themeScope, preference(native.id));
  f.c.sourceWork.observe({ ...demand(f.c), version: 2, text: 'y' }); f.c.sourcePump.flush();
  assert.equal(old.options?.signal?.aborted, true, 'content replacement retires parser work, unlike theme-only selection');
  assert.equal(old.options?.acceptRetired, true, 'canonical terminal evidence passes through the broker');
  f.peer.answerSource(1); await settle(); assert.equal(f.c.sourceStatistics.stats().staleReplies, 1);
  assert.equal(f.c.broker.stats().successfulClassifications, 0); assert.equal(f.c.sourceWork.status('one')?.classificationVersion, undefined);
  assert.equal(Object.hasOwn(f.peer.calls[2]!.request.sources[0], 'profile'), false); f.peer.answerSource(2); await settle();
  assert.equal(f.c.sourceWork.status('one')?.exact, true); assert.equal(f.c.broker.stats().successfulClassifications, 1);
});

test('theme-only selection accepts held SOURCE once while obsolete STYLE cannot publish the new definition', async () => {
  const f = fixture(); await f.c.start(); f.c.sourceWork.observe(demand(f.c)); f.c.sourcePump.flush();
  const source = f.peer.calls[1]!;
  await f.preferences.confirmTheme(f.themeScope, themeChoice); nativeStyles(f.c, 'gruvbox-dark');
  f.c.sourceWork.observe(demand(f.c)); f.c.sourcePump.flush();
  assert.equal(f.peer.calls.length, 2); assert.equal(source.options?.signal?.aborted, false);
  f.peer.answerSource(1); await settle(); assert.equal(f.c.sourceWork.status('one')?.exact, true);
  assert.equal(f.c.broker.stats().successfulClassifications, 1); assert.equal(f.peer.calls[2]!.request.op, 'styles.resolve');
  nativeStyles(f.c, 'solarized-dark');
  f.c.sourceWork.observe(demand(f.c)); f.c.sourcePump.flush();
  assert.equal(f.peer.calls[2]!.options?.signal?.aborted, false, 'the shared semantic definition keeps its physical settlement');
  f.peer.answerStyle(2); await settle(); assert.ok(f.c.sourceWork.displayBasis('one'));
  assert.equal(f.c.sourceStatistics.stats().staleReplies, 0);
  assert.equal(f.c.broker.stats().sourceDispatches, 1); assert.equal(f.c.broker.stats().styleDispatches, 1);
  assert.equal(f.c.broker.stats().successfulClassifications, 1); assert.equal(f.peer.calls.length, 3);
});



test('late startup preference/provider completions after disposal neither publish nor notify nor acquire owned', async () => {
  const load = deferred<SettingsLoadResult>(), connection = deferred<ProviderTransport | undefined>(), store = new Store(); store.loadResult = load.promise;
  let acquired = 0; const f = fixture({ provider: { tryShared: async () => connection.promise, acquireOwned: async () => { acquired++; return new Peer(); } } }, store);
  const start = f.c.start(); await settle(); await f.c.dispose(); const notices = f.notices();
  const late = new Peer(); connection.resolve(late); load.resolve({ ok: true, themePreference: preference('missing') });
  await start; await settle(); assert.equal(acquired, 0); assert.equal(late.closes, 1); assert.equal(late.calls.length, 0);
  assert.equal(f.c.snapshot().provider.availability, 'disposed'); assert.equal(f.c.snapshot().effective, undefined);
  assert.equal(f.c.sourceWork.observe({ key: 'one', version: 1, text: 'x', complete: true }), false);
  assert.equal(f.notices(), notices); assert.equal(f.errors.length, 0); assert.equal(store.writes.length, 0);
});



test('client forwards coalesced source keys without turning local palette changes into source notifications', async () => {
  const packets: string[][] = [];
  const { c, preferences, themeScope, peer } = fixture({ onSourceChange: (keys: readonly string[]) => { packets.push([...keys]); } });
  await c.start(); await settle(); assert.equal(packets.length, 0);
  c.sourceWork.observe(demand(c, 'one')); c.sourceWork.observe(demand(c, 'two')); c.sourcePump.flush();
  assert.equal(peer.calls.length, 3); peer.answerSource(1); peer.answerSource(2); await settle();
  assert.deepEqual(packets.map(keys => keys.toSorted()), [['one', 'two']]);
  const before = c.sourceStatistics.stats();
  await preferences.confirmTheme(themeScope, themeChoice); await settle();
  assert.deepEqual(packets.map(keys => keys.toSorted()), [['one', 'two']]);
  assert.equal(c.sourceStatistics.stats().dispatches, before.dispatches);
  assert.equal(c.sourceStatistics.stats().preparedBytes, before.preparedBytes);
});

test('a throwing source-specific client observer cannot lose generic delivery or trigger metadata work', async () => {
  let sourceNotices = 0;
  const { c, preferences, themeScope, peer, notices } = fixture({ onSourceChange: (_keys: readonly string[]) => { sourceNotices++; throw Error('external presentation'); } });
  await c.start(); await preferences.confirmTheme(themeScope, themeChoice); await settle(); const before = notices();
  c.sourceWork.observe(demand(c)); c.sourcePump.flush(); peer.answerSource(1); await settle();
  assert.equal(sourceNotices, 1); nativeStyles(c); peer.fault(2, 'busy'); await settle();
  assert.equal(sourceNotices, 1, 'STYLE refusal is generic presentation state, not a new source/group publication'); assert.ok(notices() > before);
  assert.equal(peer.calls.filter(call => call.request.op === 'describe').length, 1);
  const source = c.sourceStatistics.stats(); assert.equal(source.globalUnsettledJobs, 0);
  assert.equal(c.broker.stats().successfulClassifications, 1); assert.equal(c.broker.stats().styleDispatches, 1);
  await c.setEnabled(false); await settle();
  c.acceptSourceChange(['one']); await settle();
  assert.equal(sourceNotices, 1, 'retired source delivery cannot reach the external observer');
});


test('client forwards useful canonical permission notices while off, never guessing stop from shared or failed owned cleanup', async () => {
  for (const kind of ['shared', 'owned', 'failed'] as const) {
    const peer = new Peer(), exit = deferred<void>(), packets: string[][] = [];
    peer.exit = exit.promise;
    const f = fixture({ provider: { tryShared: async () => kind === 'shared' ? peer : undefined, acquireOwned: async () => peer },
      onSourceChange: keys => packets.push([...keys]) }, new Store(), peer);
    await f.c.start(); f.c.sourceWork.observe(demand(f.c)); f.c.sourcePump.flush();
    const off = f.c.setEnabled(false); await settle();
    assert.equal(f.c.sourceWork.workStatus('one').fallbackEligible, false);
    assert.equal(f.c.sourceWork.workStatus('unrelated').fallbackEligible, true);
    assert.equal(f.c.sourceStatistics.stats().retention.retainedBytes, 0);
    packets.length = 0;
    if (kind === 'failed') exit.reject(new Error('failed reap')); else exit.resolve();
    await off; await settle();
    assert.equal(f.c.sourceWork.workStatus('one').fallbackEligible, kind === 'owned');
    assert.deepEqual(packets, kind === 'owned' ? [['one']] : []);
    assert.equal(f.c.broker.stats().successfulClassifications, 0);
    assert.equal(peer.calls.length, 2, 'no hidden retry/native source work');
  }
});

test('canonical client receives a fully validated retired shared outcome without stale publication or useful credit', async () => {
  for (const outcome of ['complete', 'not_started', 'malformed', 'wrong_vocabulary', 'wrong_source', 'wrong_job'] as const) {
    const peer = new Peer(), packets: string[][] = [];
    peer.close = () => { peer.closes++; peer.end('closed'); return Promise.resolve(); };
    const f = fixture({ onSourceChange: keys => packets.push([...keys]) }, new Store(), peer);
    await f.c.start(); f.c.sourceWork.observe(demand(f.c)); f.c.sourcePump.flush();
    await f.c.setEnabled(false); await settle(); assert.equal(f.c.sourceWork.workStatus('one').execution, 'unsettled');
    if (outcome === 'complete') peer.answerSource(1);
    else if (outcome === 'not_started') peer.fault(1, 'busy');
    else if (outcome === 'malformed') peer.calls[1]!.resolve({ v: 4, status: 'ok' });
    else {
      const reply = peer.sourceReply(1);
      if (outcome === 'wrong_vocabulary') reply.body.vocabulary = 'd'.repeat(64);
      else if (outcome === 'wrong_source') reply.body.sources[0]!.generation++;
      else reply.ticket = 'wrong:job';
      peer.calls[1]!.resolve(reply);
    }
    await settle();
    assert.equal(f.c.sourceWork.workStatus('one').fallbackEligible, outcome === 'complete' || outcome === 'not_started');
    assert.equal(f.c.sourceStatistics.stats().staleReplies, outcome === 'complete' ? 1 : 0);
    assert.deepEqual(packets, [['one']]);
    assert.equal(f.c.broker.stats().successfulClassifications, 0);
    assert.equal(f.c.sourceStatistics.stats().retention.retainedBytes, 0);
    assert.equal(f.c.sourceWork.status('one'), undefined); assert.equal(peer.calls.length, 2);
  }
});


test('theme preview applies immediately, copies the choice, coalesces notices and never persists', async () => {
  const f = fixture(); await f.c.start(); await settle();
  const choice: ThemePreference = preference(native.id);
  f.c.previewTheme(choice); choice.id = 'mutated';
  assert.deepEqual(f.c.snapshot().selected, themeChoice);
  assert.equal(f.c.snapshot().effective?.id, native.id);
  f.c.previewTheme(piPreference); f.c.previewTheme(preference(native.id)); f.c.previewTheme(piPreference);
  await settle(); assert.equal(f.c.snapshot().effective?.id, pi.id);
  assert.equal(f.store.writes.length, 0); assert.deepEqual(f.peer.calls.map(call => call.request.op), ['describe']);
  const before = f.notices();
  for (let i = 0; i < 100; i++) f.c.previewTheme(piPreference);
  await settle(); assert.equal(f.notices(), before, 'unchanged previews are not new metadata demand');
  assert.equal((await f.preferences.confirmTheme(f.themeScope, piPreference)).ok, true);
  assert.deepEqual(f.store.writes.map(write => write.choice), [{ kind: 'pi' }]);
});

test('theme preview cannot cancel an earlier confirmation or be overwritten by its late save result', async () => {
  const held = deferred<SettingsSaveResult>(), store = new Store(); store.saveResult = held.promise;
  const f = fixture({}, store); await f.c.start();
  const confirming = f.preferences.confirmTheme(f.themeScope, preference(native.id));
  f.c.previewTheme(piPreference);
  assert.equal(store.writes[0]!.signal!.aborted, false);
  held.resolve({ ok: true }); assert.equal((await confirming).ok, true);
  assert.deepEqual(f.c.snapshot().selected, piPreference);
  f.c.previewTheme(preference(native.id));
  assert.equal(f.c.snapshot().effective?.id, native.id); assert.equal(store.writes.length, 1);
});

test('theme preview and rollback remain current after a late preference load', async () => {
  const restored = deferred<SettingsLoadResult>(), store = new Store(); store.loadResult = restored.promise;
  const f = fixture({}, store); const starting = f.c.start(); await settle();
  f.c.previewTheme(themeChoice); f.c.previewTheme(piPreference);
  restored.resolve({ ok: true, themePreference: themeChoice }); await starting;
  assert.equal(f.c.snapshot().effective?.id, pi.id);
  f.c.previewTheme(themeChoice); f.c.previewTheme(piPreference);
  assert.equal(f.c.snapshot().effective?.id, pi.id); assert.equal(store.writes.length, 0);
  assert.deepEqual(f.peer.calls.map(call => call.request.op), ['describe']);
});

test('theme preview and rollback leave the real settings bytes intact; only confirmation writes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'theme-preview-')), file = join(directory, 'config.json');
  try {
    const original = '{"syntaxTheme":{"kind":"pi"},"unknown":{"preserved":true}}\n'; await writeFile(file, original);
    const store = new ExtensionSettings({ file }); let writes = 0;
    const f = fixture({ settings: { load: () => store.load(), update: (...args) => { writes++; return store.update(...args); } } });
    await f.c.start();
    f.c.previewTheme(preference(native.id)); f.c.previewTheme(piPreference);
    assert.equal(writes, 0); assert.equal(await readFile(file, 'utf8'), original);
    f.c.previewTheme(preference(native.id));
    assert.equal((await f.preferences.confirmTheme(f.themeScope, preference(native.id))).ok, true);
    assert.equal(writes, 1);
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { syntaxTheme: { kind: 'theme', id: 'gruvbox' }, syntaxThemeVariant: 'dark', unknown: { preserved: true } });
    await f.c.dispose(); const selected = f.c.snapshot().selected;
    f.c.previewTheme(piPreference);
    assert.deepEqual(f.c.snapshot().selected, selected); assert.equal(writes, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('runtime health: actual theme-save failure is counted without capture and successful theme save recovers the shared settings operation', async () => {
  const notices: string[] = [], health = new RuntimeHealth(message => notices.push(message));
  const diagnostic = health.sink(() => {}), f = fixture({ diagnostic });
  f.store.saveResult = { ok: false, issue: { code: 'write-failed', message: 'PRIVATE_SAVE_FAILURE' } };
  assert.equal((await f.preferences.confirmTheme(f.themeScope, piPreference)).ok, false); await settle();
  assert.equal(health.snapshot().errors, 1); assert.equal(health.snapshot().active, 1); assert.equal(notices.length, 1);
  assert.doesNotMatch(notices[0]!, /PRIVATE_SAVE_FAILURE/);
  f.store.saveResult = { ok: true }; await f.preferences.confirmTheme(f.themeScope, piPreference);
  assert.equal(health.snapshot().active, 0); assert.equal(health.snapshot().last?.state, 'recovered');
  reportRuntime(diagnostic, { kind: 'failure', scope: f.store, operation: 'save', area: 'settings', code: 'settings_save' });
  await f.preferences.confirmTheme(f.themeScope, preference(native.id)); assert.equal(health.snapshot().active, 0);
});

test('runtime health: a retired theme-save failure is not a runtime incident', async () => {
  const health = new RuntimeHealth(() => {}), f = fixture({ diagnostic: health.sink(() => {}) });
  const pending = deferred<SettingsSaveResult>(); f.store.saveResult = pending.promise;
  const saving = f.preferences.confirmTheme(f.themeScope, piPreference); await f.c.dispose();
  pending.resolve({ ok: false, issue: { code: 'write-failed', message: 'cancelled' } }); await saving;
  assert.equal(health.snapshot().errors, 0);
});


test('completion boundary: client observes held preference restoration without initiating startup', { timeout: 12000 }, async () => {
  const load = deferred<SettingsLoadResult>(), store = new Store(); store.loadResult = load.promise;
  const f = fixture({}, store);
  try {
    const pending = f.c.whenSettled(); await settle();
    assert.equal(store.loads, 1, 'application wiring, not client inspection, owns the already-started read');
    assert.equal(f.sharedAttempts(), 0);
    const start = f.c.start(), completion = f.c.whenSettled();
    assert.equal(completion, pending, 'startup joins the existing observation rather than replacing it');
    let completed = false; void completion.then(() => { completed = true; });
    await f.c.broker.start(); await settle();
    assert.equal(f.c.snapshot().provider.availability, 'ready'); assert.equal(completed, false);
    load.resolve(store.restored); await start;
    assert.equal(await completion, true); assert.equal(f.c.snapshot().effective?.id, 'pi');
    assert.equal(f.peer.calls.length, 1);
  } finally { load.resolve(store.restored); }
});

for (const action of ['suspend', 'dispose', 'off'] as const) test(`completion boundary: client ${action} cancels held producer work`, { timeout: 12000 }, async () => {
  const f = fixture(); await f.c.start();
  f.c.sourceWork.observe(demand(f.c)); f.c.sourcePump.flush(); await settle();
  const completion = f.c.whenSettled();
  if (action === 'off') await f.c.setEnabled(false); else await f.c[action]();
  assert.equal(await completion, false);
});

async function detachedWaitingClient(peer: Peer) {
  const client = new SyntaxClient({ provider: { tryShared: async () => peer, acquireOwned: async () => new Peer() }, standaloneVersion: '0.2.0', initialTheme: piPreference });
  const execution = client.sourceWork;
  assert.ok(execution instanceof SourceExecution);
  assert.equal(client.sourcePump, execution); assert.equal(client.sourceStatistics, execution); assert.equal(client.sourceLifecycle, execution);
  await client.start(); execution.observe(demand(client)); execution.flush();
  return { weak: new WeakRef(client), execution, broker: client.broker, completion: client.whenSettled() };
}
test('completion boundary: source/provider completion callbacks do not retain their first client', { timeout: 12000 }, async () => {
  assert.equal(typeof global.gc, 'function');
  const peer = new Peer(), first = await detachedWaitingClient(peer), second = fixture(); await second.c.start();
  try {
    assert.equal(first.execution.stats().unsettledJobs, 1);
    for (let i = 0; i < 100; i++) { await delay(0); global.gc!(); await delay(0); if (!first.weak.deref()) break; }
    assert.equal(first.weak.deref() === undefined, true);
    peer.answerSource(1); await settle();
    assert.equal(await first.completion, false, 'an abandoned client cannot acknowledge an operation from retained producer callbacks');
    assert.equal(second.c.snapshot().provider.availability, 'ready');
  } finally { first.execution.dispose(); await first.broker.dispose(); }
});


test('completion boundary: cancelled waits reuse observers of unchanged pending startup and restore Promises', { timeout: 12000 }, async t => {
  const load = deferred<SettingsLoadResult>(), store = new Store(); store.loadResult = load.promise;
  const f = fixture({}, store), start = f.c.start();
  const restore = Reflect.get(f.c, 'restore') as Promise<void>;
  function subscriptions(promise: Promise<void>) {
    let count = 0; const then = promise.then.bind(promise);
    t.mock.method(promise, 'then', (...args: Parameters<Promise<void>['then']>) => { count++; return then(...args); });
    return () => count;
  }
  const restoreSubscriptions = subscriptions(restore), startupSubscriptions = subscriptions(start);
  try {
    await f.c.broker.start();
    for (let cycle = 0; cycle < 3; cycle++) {
      const completion = f.c.whenSettled(); await settle();
      f.c.suspend(); assert.equal(await completion, false); await f.c.resume();
    }
    const completion = f.c.whenSettled(); let completed = false;
    void completion.then(() => { completed = true; }); await settle();
    assert.equal(completed, false);
    assert.equal(restoreSubscriptions(), 1, 'one observer per unchanged producer, not one per cancelled wait');
    assert.equal(startupSubscriptions(), 1);
    load.resolve(store.restored); assert.equal(await completion, true);
  } finally { load.resolve(store.restored); await start; }
});


test('completion boundary: cancelled source callbacks cannot cancel a successor client observation', { timeout: 12000 }, async t => {
  const load = deferred<SettingsLoadResult>(), store = new Store(); store.loadResult = load.promise;
  const f = fixture({}, store), start = f.c.start();
  let release: (() => void) | undefined, held!: () => void;
  const yielding = new Promise<void>(resolve => { held = resolve; });
  const execution = f.c.sourceWork;
  assert.ok(execution instanceof SourceExecution);
  const resume = execution.resumePreparation;
  t.mock.method(execution, 'resumePreparation', function(this: SourceExecution) {
    if (!release) { release = () => resume.call(this); held(); return; }
    return resume.call(this);
  });
  let visits = 0;
  const tasks = Array.from({ length: 3 }, () => ({ keys: new Set<string>(), requiresCredit() { return false; }, needsRefresh() { return false; }, prepare() { visits++; } }));
  try {
    await f.c.broker.start();
    for (const task of tasks) execution.queuePreparation(execution.registerPreparation(task)!, true);
    await yielding;
    const old = f.c.whenSettled(); f.c.suspend();
    const resumed = f.c.resume(), successor = f.c.whenSettled();
    let completed = false; void successor.then(() => { completed = true; });
    assert.equal(await old, false); await resumed; await settle();
    assert.equal(completed, false, 'old source cancellation must not cancel or resolve the successor');
    assert.ok(release); release();
    load.resolve(store.restored); assert.equal(await successor, true); assert.equal(visits, 3);
  } finally { release?.(); load.resolve(store.restored); await start; }
});


test('theme preferences retain the chosen variant for Pi and save both canonical settings keys', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'syntax-theme-variant-'));
  const file = join(directory, 'config.json');
  try {
    const settings = new ExtensionSettings({ file });
    const f = fixture({ settings });
    const piLight: ThemePreference = { kind: 'pi', variant: 'light' };
    f.c.applySavedTheme(piPreference);
    f.c.previewTheme(piLight);
    assert.deepEqual(f.c.snapshot().selected, piLight, 'variant-only Pi preview updates its remembered choice');
    f.c.applySavedTheme(piLight);
    assert.deepEqual(f.c.snapshot().selected, piLight, 'Pi retains a variant even though its effective palette ignores it');
    assert.equal(f.c.snapshot().effective?.id, 'pi');

    const light: ThemePreference = { kind: 'theme', id: 'github', variant: 'light' };
    assert.equal((await f.preferences.confirmTheme(f.themeScope, light)).ok, true);
    assert.deepEqual(f.c.snapshot().selected, light);
    assert.equal(f.c.snapshot().effective?.id, 'github-light');
    const saved = await readFile(file, 'utf8');
    assert.deepEqual(JSON.parse(saved), {
      syntaxTheme: { kind: 'theme', id: 'github' }, syntaxThemeVariant: 'light',
    });
    const dark: ThemePreference = { ...light, variant: 'dark' };
    f.c.previewTheme(dark);
    assert.deepEqual(f.c.snapshot().selected, dark, 'variant-only owned preview updates its selected pair');
    assert.equal(f.c.snapshot().effective?.id, 'github-dark');
    assert.equal(await readFile(file, 'utf8'), saved, 'preview does not save its variant');
  } finally { await rm(directory, { recursive: true, force: true }); }
});


test('unknown-family warning is not repeated for variant-only changes', async () => {
  const store = new Store();
  const missing: ThemePreference = { kind: 'theme', id: 'not-installed', variant: 'dark' };
  store.restored = { ok: true, themePreference: missing };
  const f = fixture({}, store); await f.c.start();
  assert.equal(f.errors.length, 1);
  f.c.previewTheme({ ...missing, variant: 'light' });
  assert.equal(f.errors.length, 1, 'previewing a variant does not start another missing-family episode');
  f.c.applySavedTheme(missing);
  assert.equal(f.errors.length, 1, 'an external variant-only update retains the same warning episode');
  await f.preferences.confirmTheme(f.themeScope, { ...missing, variant: 'light' });
  assert.equal(f.errors.length, 1, 'explicit variant confirmation retains the same warning episode');
  f.c.applySavedTheme({ kind: 'theme', id: 'another-missing-family', variant: 'light' });
  assert.equal(f.errors.length, 2, 'a different missing family is a new episode');
  f.c.applySavedTheme(piPreference); f.c.applySavedTheme(missing);
  assert.equal(f.errors.length, 3, 'returning after a known preference starts a new episode');
});


test('completion boundary: supplied running choice data is observed without starting its provider', { timeout: 12000 }, async () => {
  const input = deferred<ThemePreference>(), f = fixture({ initialTheme: input.promise });
  try {
    const completion = f.c.whenSettled(); let completed = false;
    void completion.then(() => { completed = true; }); await settle();
    assert.equal(completed, false, 'an already-running application input is a real pending producer');
    assert.equal(f.store.loads, 0); assert.equal(f.store.writes.length, 0);
    assert.equal(f.sharedAttempts(), 0); assert.equal(f.acquisitions(), 0); assert.equal(f.peer.calls.length, 0);
    input.resolve(themeChoice); assert.equal(await completion, true);
    assert.equal(f.sharedAttempts(), 0, 'completion does not turn input readiness into provider demand');
    await f.c.start(); assert.deepEqual(f.c.snapshot().selected, themeChoice);
    assert.equal(f.c.snapshot().effective?.id, native.id);
  } finally { input.resolve(themeChoice); }
});


test('retired native preference scopes cannot cancel or publish through a successor confirmation', async () => {
  const store = new Store(), preferences = new ApplicationPreferences(store, { appearanceEnabled: true, loggingEnabled: true });
  const oldScope = preferences.openThemeScope();
  const first = new SyntaxClient({ standaloneVersion: 'scope-first', initialTheme: piPreference,
    onActivationChanged: oldScope.onActivationChanged, onDisposed: oldScope.onDisposed,
    provider: { tryShared: async () => undefined, acquireOwned: async () => new Peer() } });
  oldScope.bind(first); clients.add(first);
  const held = deferred<SettingsSaveResult>(); store.saveResult = held.promise;
  const oldSave = preferences.confirmTheme(oldScope, themeChoice), scope = preferences.openThemeScope();
  const second = new SyntaxClient({ standaloneVersion: 'scope-second', initialTheme: piPreference,
    onActivationChanged: scope.onActivationChanged, onDisposed: scope.onDisposed,
    provider: { tryShared: async () => undefined, acquireOwned: async () => new Peer() } });
  scope.bind(second); clients.add(second);
  const currentSave = preferences.confirmTheme(scope, piPreference);
  try {
    assert.equal(store.writes.length, 2); assert.equal(store.writes[0]!.signal!.aborted, true);
    await first.setEnabled(false); await first.dispose();
    assert.equal(store.writes[1]!.signal!.aborted, false, 'old native callbacks cannot retire a successor request');
    assert.equal((await preferences.confirmTheme(oldScope, themeChoice)).ok, false);
    assert.equal(store.writes.length, 2, 'an obsolete scope cannot admit a new write');
    held.resolve({ ok: true });
    assert.equal((await oldSave).ok, false); assert.equal((await currentSave).ok, true);
    assert.deepEqual(second.snapshot().selected, piPreference); assert.deepEqual(preferences.selectedTheme, piPreference);
  } finally { held.resolve({ ok: true }); await Promise.all([oldSave, currentSave]); }
});


test('general native recovery: reentrant terminal stop rejects local STYLE publication until useful return', async () => {
  const first = new Peer(), next = new Peer(); let acquisitions = 0, stopOnSelection = false, stops = 0;
  const f = fixture({ provider: { tryShared: async () => { acquisitions++; return acquisitions === 1 ? first : next; },
    acquireOwned: async () => { throw new Error('fixture owned provider unavailable'); } } });
  await f.c.start();
  const selected = compactSelection(1, 'stop-at-publication', 'same-rules');
  assert.equal(f.c.cardSource.setStyleSelection(selected), true);
  const input = { key: 'stop-at-publication', version: 1, text: 'const staged = 1;', complete: true };
  const preparation = { keys: new Set([input.key]),
    prepare() { f.c.sourceWork.observe(input); }, needsRefresh() { return false; },
    acceptsSelection() { if (stopOnSelection) { stopOnSelection = false; stops++; f.c.suspend(); } return true; } };
  const group = f.c.cardSource.registerPreparation(preparation)!;
  f.c.cardSource.queuePreparation(group); f.c.sourcePump.flush(); await settle();
  const source = first.calls.findIndex(call => call.request.op === 'highlight'); assert.equal(source >= 0, true);
  first.answerSource(source); await settle();
  const style = first.calls.findIndex(call => call.request.op === 'styles.resolve'); assert.equal(style >= 0, true);
  first.answerStyle(style);
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.cardSource.groupPresentation(group)!.palette, selected.palette, 'a real ready publication precedes the stop control');
  const before = f.c.sourceStatistics.stats();
  const rebound = compactSelection(2, 'stop-at-publication', 'same-rules'); stopOnSelection = true;
  assert.equal(f.c.cardSource.setStyleSelection(rebound), true); f.c.sourcePump.flush(); await settle();
  assert.equal(stops, 1, 'the public selection predicate stops the real client during local reconciliation');
  assert.equal(await f.c.whenSettled(), false);
  assert.equal(f.c.sourceStatistics.stats().stylePublications, before.stylePublications, 'an already entered visit cannot publish after reentrant terminal stop');
  const stoppedView = f.c.cardSource.groupPresentation(group);
  if (stoppedView) assert.equal(stoppedView.palette, selected.palette, 'stopping does not replace the retained ready palette');
  assert.equal(f.c.sourceStatistics.stats().dispatches, before.dispatches);
  await f.c.resume(); await settle();
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.cardSource.groupPresentation(group)!.palette, rebound.palette);
  assert.equal(f.c.sourceStatistics.stats().dispatches, before.dispatches, 'useful return reuses complete scopes and cached expressions without SOURCE or STYLE RPC');
  assert.equal(f.c.sourceWork.status(input.key)!.exact, true);
  assert.equal(preparation.keys.has(input.key), true, 'the preparation remains live through recovered publication');
});


for (const interrupted of [false, true]) test(`prepared Bash completion: same-version final input reaches native after ${interrupted ? 'interrupted' : 'ready'} preparation`, { timeout: 12000 }, async () => {
  initTheme('system', false);
  const theme = getThemeByName('system')!, palettes = new PaletteInputOwner(), clock = new Clock(); setThemeInstance(theme);
  const first = new Peer(), next = new Peer(); next.holdMetadata = true;
  let cards: CardSources<object> | undefined, acquisitions = 0, classifications = 0;
  const f = fixture({ provider: { clock, tryShared: async () => ++acquisitions === 1 ? first : next,
    acquireOwned: async () => { throw new Error('shared fixture must remain available'); } },
    onChange() { cards?.metadataChanged(palettes.palette(theme, f.c.snapshot().effective!)); },
    onSourceChange(keys, groups) { cards?.sourceChanged(keys, groups); } });
  const text = 'printf ready\n', bytes = Buffer.byteLength(text), owner = {};
  function answer(peer: Peer, index: number) {
    const r = peer.calls[index]!.request, append = r.op === 'stream.append', source = append ? r : r.sources[0], complete = r.op !== 'stream.open';
    if (append) { assert.equal(r.append, ''); assert.equal(r.final, true); }
    peer.calls[index]!.resolve({ v: 4, ticket: r.ticket, instance: 'instance', assets: 'assets', status: 'ok', body: {
      kind: 'source', vocabulary: descriptor(r.ticket).body.vocabulary.fingerprint, sources: [{
        key: source.key, generation: source.generation, source_version: source.source_version,
        revision: append ? 2 : 1, replace_from: append ? bytes : 0, source_bytes: bytes, committed_bytes: bytes, complete,
        ...(complete ? {} : { lease: 'completion-lease' }), contexts: append ? [] : [[0, 1]], runs: append ? [] : [bytes, 1],
        counters: { committed_line_calls: 0, committed_line_bytes: 0, tail_calls: 1, tail_bytes: append ? 0 : bytes },
      }] } });
  }
  try {
    await f.c.start();
    cards = new CardSources(f.c, {
      preparePaletteInput: (selection, revision, mode, funding, fallback) => palettes.prepare(theme, selection, revision, mode, funding, fallback),
      classify() { classifications++; return []; }, invalidate() {}, requestRender() {}
    });
    const reader = bashToolReaderFixture({ args: { command: text }, partial: true, argsComplete: false });
    const input = { kind: 'bash' as const, reader, complete: false, revision: 1, sourceRevision: 1, serviceRevision: 1,
      palette: palettes.palette(theme, f.c.snapshot().effective!), mode: 'truecolor' as const };
    assert.equal(cards.updateDisplay(owner, input), true); cards.useful(owner, input.revision);
    await settle(); await settle();
    const open = first.calls.findIndex(call => call.request.op === 'stream.open'); assert.ok(open >= 0);
    answer(first, open); await settle();
    const styles = first.calls.findIndex(call => call.request.op === 'styles.resolve'); assert.ok(styles >= 0);
    first.answerStyle(styles); assert.equal(await f.c.whenSettled(), true);
    assert.equal(cards.visit(owner, display => { assert.equal(display.kind, 'bash'); }), true);
    const original = cards.identities(owner)[0]!;
    assert.equal(original.complete, false); assert.equal(f.c.sourceWork.status(original.key)?.complete, false);
    if (interrupted) {
      f.c.sourceWork.observe(demand(f.c, 'independent-connection-need')); f.c.sourcePump.flush();
      assert.equal(first.calls.at(-1)!.request.op, 'highlight');
      first.end('lost'); await settle(); await settle();
      assert.equal(acquisitions, 2); assert.equal(next.calls[0]!.request.op, 'describe');
      assert.notEqual(f.c.snapshot().provider.availability, 'ready');
    }
    const finishedReader = bashToolReaderFixture({ args: { command: text }, partial: false, argsComplete: true });
    assert.deepEqual(finishedReader.source(), reader.source(), 'normal reader identity excludes completion');
    const finished = { ...input, reader: finishedReader, complete: true, revision: 2, serviceRevision: 2 };
    assert.equal(cards.updateDisplay(owner, finished), true); cards.useful(owner, finished.revision);
    f.c.sourcePump.flush(); await settle(); await settle();
    const current = cards.identities(owner)[0]!;
    assert.equal(current.version, original.version, 'completion does not manufacture a new text version');
    assert.equal(current.complete, true, 'the real card prepared the latest formation');
    if (interrupted) {
      assert.equal(f.c.sourceWork.status(original.key)?.complete, true, 'latest completion is admitted before native readiness');
      assert.equal(next.calls.filter(call => call.request.op !== 'describe').length, 0, 'admission cannot dispatch before readiness');
      next.answerMetadata(0); await settle(); await settle();
    }
    const peer = interrupted ? next : first, operation = interrupted ? 'highlight' : 'stream.append';
    const finish = peer.calls.findIndex(call => call.request.op === operation && (operation === 'stream.append' || call.request.sources[0].text === text));
    assert.ok(finish >= 0, 'native must receive the latest completion even though retained text already looks exact');
    assert.equal(f.c.sourceWork.status(original.key)?.complete, true);
    answer(peer, finish);
    for (let index = 0; index < peer.calls.length; index++) {
      if (index !== finish && peer.calls[index]!.request.op === 'highlight') peer.answerSource(index);
    }
    await settle();
    for (let index = 0; index < peer.calls.length; index++) if (peer.calls[index]!.request.op === 'styles.resolve') peer.answerStyle(index);
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.sourceWork.status(original.key)?.exact, true);
    const calls = peer.calls.length;
    cards.useful(owner, finished.revision); await settle();
    assert.equal(peer.calls.length, calls); assert.equal(classifications, 0, 'Bash never uses Pi fallback');
  } finally { cards?.dispose(); palettes.dispose(); }
});

for (const initial of ['empty', 'first metadata refusal', 'unavailable metadata refusal'] as const) test(initial === 'empty'
  ? 'native interest boundary: empty stays idle until a genuinely new deferred input'
  : initial === 'first metadata refusal'
    ? 'native interest boundary: first metadata refusal creates no source record or healthy-route churn'
    : 'native interest boundary: unavailable metadata refusal preserves real Pi without acquisition interest', async () => {
  initTheme('system', false);
  const theme = getThemeByName('system')!, palettes = new PaletteInputOwner(), clock = new Clock(); setThemeInstance(theme);
  const first = new Peer(), next = new Peer();
  let available = false, attempts = 0, offered = 0, classifications = 0, cards: CardSources<object> | undefined;
  const sourcePath = initial === 'unavailable metadata refusal' ? 'p'.repeat(1536) + '.ts' : 'interest.ts';
  const f = fixture({ provider: { clock,
    tryShared: async () => { attempts++; return initial === 'first metadata refusal' && attempts === 1 ? first : available ? next : undefined; },
    acquireOwned: async () => { throw new Error('fixture owned route unavailable'); } },
    ...(initial !== 'empty' ? { source: { maxBookkeepingBytes: initial === 'unavailable metadata refusal' ? 4096 : 2047 } } : {}),
    onChange() { cards?.metadataChanged(palettes.palette(theme, f.c.snapshot().effective!)); },
    onSourceChange(keys, groups) { cards?.sourceChanged(keys, groups); } });
  const observe = f.c.sourceWork.observe.bind(f.c.sourceWork);
  f.c.sourceWork.observe = input => { offered++; return observe(input); };
  try {
    await f.c.start();
    cards = new CardSources(f.c, {
      preparePaletteInput: (selection, revision, mode, funding, fallback) => palettes.prepare(theme, selection, revision, mode, funding, fallback),
      classify(text) { classifications++; return highlightCode(text, 'typescript'); }, invalidate() {}, requestRender() {}
    });
    const owner = {}, reader = fileToolReaderFixture({ name: 'write', args: { path: sourcePath, content: 'const refused = 1;' }, result: {} });
    const common = { revision: 1, sourceRevision: 1, serviceRevision: 1,
      palette: palettes.palette(theme, f.c.snapshot().effective!), mode: 'truecolor' as const };
    const input = initial === 'empty'
      ? { ...common, kind: 'bash' as const, reader: bashToolReaderFixture({ args: { command: '' } }), complete: true }
      : { ...common, kind: 'file' as const, reader, diagnostics: reader.diagnostics('full') };
    assert.equal(cards.updateDisplay(owner, input), true);
    const nativeBookkeeping = f.c.sourceStatistics.stats().bookkeepingBytes;
    assert.equal(f.c.sourceStatistics.stats().sourceRecords, 0, 'cold registration does not offer SOURCE');
    cards.useful(owner, input.revision);
    assert.equal(await f.c.whenSettled(), true);
    if (initial === 'unavailable metadata refusal') {
      assert.equal(f.c.snapshot().provider.availability, 'unavailable');
      assert.ok(classifications > 0, 'the actual SDK Pi classifier succeeds independently of native admission');
      assert.equal(cards.visit(owner, (display, paint) => {
        assert.equal(display.kind, 'file'); assert.equal(paint.origin, 'pi');
        if (display.kind === 'file') assert.ok(display.rows.some(row => row.region?.text === 'const refused = 1;'));
      }), true);
      const before = attempts;
      await clock.advance(120000);
      assert.equal(attempts, before, 'unfunded native input does not sustain recovery');
      assert.equal(clock.timers.size, 0); assert.equal(first.calls.length, 0); assert.equal(next.calls.length, 0);
      const bookkeeping = f.c.sourceStatistics.stats().bookkeepingBytes;
      assert.equal(observe({ key: 'native-meta-fit', version: 1, text: 'x', complete: true }), true,
        'the same enabled unavailable owner can fund a small native record');
      assert.ok(f.c.sourceStatistics.stats().bookkeepingBytes > bookkeeping);
      f.c.cardSource.remove('native-meta-fit');
      assert.equal(f.c.sourceStatistics.stats().bookkeepingBytes, bookkeeping);
      assert.equal(observe({ key: cards.identities(owner)[0]!.key, version: 1,
        text: 'const refused = 1;', path: sourcePath, complete: true }), false,
      'the actual native boundary refuses this path while the real Pi publication remains funded');
      assert.equal(f.c.sourceStatistics.stats().bookkeepingBytes, bookkeeping);
      assert.equal(f.c.sourceStatistics.stats().sourceRecords, 0);
    }
    assert.equal(offered > 0, true, 'useful preparation offers bounded SOURCE before readiness, including locally empty input');
    assert.equal(f.c.sourceStatistics.stats().sourceRecords, initial === 'empty' ? 1 : 0);
    assert.equal(cards.identities(owner).length, 1, 'the paid current card slot survives');
    if (initial === 'empty') {
      const key = cards.identities(owner)[0]!.key, admitted = f.c.sourceWork.borrowSource(key);
      assert.ok(admitted !== undefined); assert.equal(admitted.text, '');
      assert.equal(f.c.sourceStatistics.stats().bookkeepingBytes - nativeBookkeeping,
        1024 + 2 * (key.length + (admitted.language?.length ?? 0) + (admitted.path?.length ?? 0)),
        'the B admission delta is exactly the existing source record fee, not recovery work');
      assert.equal(f.c.sourceWork.status(key)?.acknowledgedVersion, undefined);
    }
    if (initial !== 'empty') {
      assert.equal(f.c.sourceWork.status(cards.identities(owner)[0]!.key), undefined);
      assert.equal(f.c.snapshot().provider.availability, initial === 'first metadata refusal' ? 'ready' : 'unavailable');
      assert.equal(first.calls.filter(call => call.request.op !== 'describe').length, 0);
      const before = attempts;
      await clock.advance(120000);
      assert.equal(attempts, before); assert.equal(first.closes, 0);
      const changedReader = fileToolReaderFixture({ name: 'write', args: { path: sourcePath, content: 'const stillRefused = 2;' }, result: {} });
      const changed = { ...common, kind: 'file' as const, reader: changedReader, diagnostics: changedReader.diagnostics('full'),
        revision: 2, sourceRevision: 2, serviceRevision: 2 };
      const priorOffers = offered, classified = classifications;
      assert.equal(cards.updateDisplay(owner, changed), true); cards.useful(owner, changed.revision);
      assert.equal(await f.c.whenSettled(), true); assert.ok(offered > priorOffers);
      if (initial === 'unavailable metadata refusal') {
        assert.ok(classifications > classified);
        assert.equal(cards.visit(owner, (display, paint) => {
          assert.equal(paint.origin, 'pi');
          if (display.kind === 'file') assert.ok(display.rows.some(row => row.region?.text === 'const stillRefused = 2;'));
        }), true);
      }
      assert.equal(attempts, before); assert.equal(first.closes, 0);
      assert.equal(first.calls.filter(call => call.request.op !== 'describe').length, 0);
      assert.equal(f.c.sourceStatistics.stats().sourceRecords, 0);
      return;
    }
    assert.equal(f.c.snapshot().provider.availability, 'unavailable');
    const before = attempts; available = true;
    assert.equal(clock.timers.size, 0, 'neither known refusal nor empty input sustains service recovery');
    await clock.advance(120000);
    assert.equal(attempts, before); assert.equal(next.calls.length, 0);
    const latest = 'const newlyDeferred = 2;';
    const changedReader = fileToolReaderFixture({ name: 'write', args: { path: 'interest.ts', content: latest }, result: {} });
    const changed = input.kind === 'file'
      ? { ...input, reader: changedReader, diagnostics: changedReader.diagnostics('full'), revision: 2, sourceRevision: 2, serviceRevision: 2 }
      : { ...input, reader: bashToolReaderFixture({ args: { command: latest } }), revision: 2, sourceRevision: 2, serviceRevision: 2 };
    assert.equal(cards.updateDisplay(owner, changed), true); cards.useful(owner, changed.revision);
    await settle(); await settle();
    assert.ok(attempts > before, 'the paired actual new nonempty deferred input must request an available route');
    const source = next.calls.findIndex(call => call.request.op === 'highlight');
    assert.ok(source >= 0); assert.equal(next.calls[source]!.request.sources[0].text, latest);
    next.answerSource(source); await settle();
    for (let index = 0; index < next.calls.length; index++) if (next.calls[index]!.request.op === 'styles.resolve') next.answerStyle(index);
    assert.equal(await f.c.whenSettled(), true);
    const stable = attempts, calls = next.calls.length;
    await clock.advance(120000); cards.useful(owner, changed.revision); await settle();
    assert.equal(attempts, stable); assert.equal(next.calls.length, calls);
  } finally { cards?.dispose(); palettes.dispose(); f.c.sourceWork.observe = observe; }
});

test('terminal inactive: idle provider closes and later useful input uses ordinary activation', async () => {
  const clock = new Clock(), next = new Peer(); let connections = 0;
  const f = fixture({ provider: { clock,
    tryShared: async () => ++connections === 1 ? f.peer : next,
    acquireOwned: async () => { throw new Error('shared fixture remains available'); } } });
  await f.c.start();
  assert.equal(f.c.snapshot().provider.availability, 'ready');
  assert.equal(f.c.sourceStatistics.stats().unsettledJobs, 0);
  assert.deepEqual(f.peer.calls.map(call => call.request.op), ['describe']);
  f.c.suspend();
  assert.equal(await f.c.whenSettled(), false);
  assert.equal(f.peer.closes, 1, 'actual terminal stop closes an idle connection too');
  await settle();
  assert.equal(clock.timers.size, 0, 'after bounded connection cleanup there is no recovery wake for idle work');
  await f.c.resume();
  const input = demand(f.c, 'after-idle-terminal-return');
  assert.equal(f.c.sourceWork.observe(input), true); f.c.sourcePump.flush();
  await settle(); await settle();
  const source = next.calls.findIndex(call => call.request.op === 'highlight');
  assert.ok(source >= 0, 'normal activation/current demand replaces the closed route');
  assert.equal(next.calls[source]!.request.sources[0].text, input.text);
  next.answerSource(source); assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.status(input.key)?.exact, true);
  const calls = next.calls.length;
  await clock.advance(120000); f.c.sourcePump.flush(); await settle();
  assert.equal(next.calls.length, calls);
});



test('execution wake funding: exhausted bookkeeping still permits one live wake and refunds its ordinary source records', async () => {
  const clock = new Clock(), peer = new Peer(); let acquisitions = 0;
  const sourceBytes = 1024 + 2, limit = 128 + 2 * sourceBytes;
  const f = fixture({ source: { maxBookkeepingBytes: limit }, provider: { clock,
    tryShared: async () => { acquisitions++; return peer; },
    acquireOwned: async () => { throw new Error('shared fixture remains available'); } } });
  await f.c.start();
  assert.equal(f.c.sourceStatistics.stats().bookkeepingBytes, 128);
  const a = { key: 'a', version: 1, text: 'const a = 1;', complete: true };
  const b = { ...a, key: 'b', text: 'const b = 2;' };
  assert.equal(f.c.sourceWork.observe(a), true); assert.equal(f.c.sourceWork.observe(b), true);
  f.c.sourcePump.flush();
  const attempts = (text: string) => peer.calls.filter(call => call.request.op === 'highlight' && call.request.sources[0].text === text);
  assert.equal(attempts(a.text).length, 1); assert.equal(attempts(b.text).length, 1);
  assert.equal(f.c.sourceStatistics.stats().bookkeepingBytes, limit, 'no new bookkeeping grant can fit');
  assert.equal(clock.timers.size, 0, 'the ready shared route has no unrelated broker timer');
  peer.fault(peer.calls.indexOf(attempts(a.text)[0]!), 'busy'); await settle();
  assert.equal(clock.timers.size, 1, 'the complete control is already paid before the first failure');
  assert.equal(f.c.sourceStatistics.stats().bookkeepingBytes, limit);
  await clock.advance(1000);
  peer.fault(peer.calls.indexOf(attempts(b.text)[0]!), 'busy');
  assert.equal(await f.c.whenSettled(), true, 'future execution opportunities are not current work');
  assert.equal(clock.timers.size, 1, 'multiple useful sources share one execution wake');
  assert.equal(Math.min(...[...clock.timers.values()].map(timer => timer.at)), 60000);
  f.c.cardSource.remove(a.key);
  assert.equal(f.c.sourceStatistics.stats().bookkeepingBytes, 128 + sourceBytes);
  assert.equal(clock.timers.size <= 1, true);
  await clock.advance(59000);
  assert.equal(attempts(a.text).length, 1); assert.equal(attempts(b.text).length, 1,
    'a possibly stale early wake cannot run the remaining source before its own deadline');
  assert.equal(clock.timers.size, 1);
  await clock.advance(1000);
  assert.equal(attempts(a.text).length, 1); assert.equal(attempts(b.text).length, 2);
  assert.equal(clock.timers.size, 0, 'a fired wake is no longer live');
  assert.equal(f.c.sourceStatistics.stats().bookkeepingBytes, 128 + sourceBytes);
  peer.answerSource(peer.calls.indexOf(attempts(b.text)[1]!));
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.status(b.key)?.exact, true);
  f.c.cardSource.remove(b.key);
  assert.equal(f.c.sourceStatistics.stats().bookkeepingBytes, 128);
  assert.equal(clock.timers.size, 0); assert.equal(acquisitions, 1); assert.equal(peer.closes, 0);
  await f.c.dispose();
  assert.equal(f.c.sourceStatistics.stats().bookkeepingBytes, 0);
  assert.equal(clock.timers.size, 0);
});


test('terminal inactive: direct SOURCE observation refuses admission and ordinary return accepts current input', async () => {
  const clock = new Clock(), peers: Peer[] = [];
  const f = fixture({ provider: { clock, tryShared: async () => { const peer = new Peer(); peers.push(peer); return peer; },
    acquireOwned: async () => { throw new Error('shared fixture remains available'); } } });
  await f.c.start();
  const input = { key: 'inactive-direct', version: 1, text: 'const current = 1;', complete: true };
  assert.equal(f.c.sourceStatistics.stats().sourceRecords, 0);
  f.c.suspend();
  assert.equal(await f.c.whenSettled(), false);
  assert.equal(f.c.sourceWork.observe(input), false, 'inactivity is checked at the source admission boundary');
  f.c.sourcePump.flush(); await settle();
  assert.equal(f.c.sourceStatistics.stats().sourceRecords, 0);
  assert.equal(peers.flatMap(peer => peer.calls).filter(call => call.request.op !== 'describe').length, 0);
  assert.equal(clock.timers.size, 0);
  await f.c.resume();
  assert.equal(f.c.sourceWork.observe(input), true); f.c.sourcePump.flush(); await settle();
  const current = peers.at(-1)!, source = current.calls.findIndex(call => call.request.op === 'highlight');
  assert.ok(source >= 0); assert.equal(current.calls[source]!.request.sources[0].text, input.text);
  current.answerSource(source);
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.status(input.key)?.exact, true);
});




for (const consumer of ['direct', 'prepared file'] as const) for (const smaller of [false, true]) {
  test(`pre-ready SOURCE admission: ${consumer} reconciles ${smaller ? 'smaller' : 'fitting'} negotiated source cap`, async () => {
    initTheme('system', false);
    const theme = getThemeByName('system')!, palettes = new PaletteInputOwner(); setThemeInstance(theme);
    const clock = new Clock(), peer = new Peer(); peer.holdMetadata = true;
    let cards: CardSources<object> | undefined, classifications = 0;
    const f = fixture({ provider: { clock, tryShared: async () => peer,
      acquireOwned: async () => { throw new Error('the selected shared route remains available'); } },
      onChange() { cards?.metadataChanged(palettes.palette(theme, f.c.snapshot().effective!)); },
      onSourceChange(keys, groups) { cards?.sourceChanged(keys, groups); } });
    const starting = f.c.start(), owner = {}, text = 'const bounded = 1;';
    const input = { key: 'pre-ready-cap', version: 1, text, complete: true };
    let key = input.key;
    try {
      await settle(); await settle();
      assert.equal(f.c.snapshot().enabled, true);
      assert.equal(f.c.snapshot().provider.availability, 'initializing');
      assert.equal(peer.calls.length, 1); assert.equal(peer.calls[0]!.request.op, 'describe');
      if (consumer === 'direct') {
        assert.equal(f.c.sourceWork.observe(input), true); f.c.sourcePump.flush(); await settle();
      } else {
        cards = new CardSources(f.c, {
          preparePaletteInput: (selection, revision, mode, funding, fallback) => palettes.prepare(theme, selection, revision, mode, funding, fallback),
          classify(value) { classifications++; return highlightCode(value, 'typescript'); }, invalidate() {}, requestRender() {}
        });
        const reader = fileToolReaderFixture({ name: 'write', args: { path: 'bounded.ts', content: text }, result: {} });
        const display = { kind: 'file' as const, reader, diagnostics: reader.diagnostics('full'),
          revision: 1, sourceRevision: 1, serviceRevision: 1,
          palette: palettes.palette(theme, f.c.snapshot().effective!), mode: 'truecolor' as const };
        assert.equal(cards.updateDisplay(owner, display), true); cards.useful(owner, display.revision);
        await settle(); await settle();
        assert.ok(classifications > 0);
        key = cards.identities(owner)[0]!.key;
        assert.equal(cards.visit(owner, (prepared, paint) => {
          assert.equal(paint.origin, 'pi'); assert.equal(prepared.kind, 'file');
          let colored = 0;
          assert.equal(paint.ranges(key)?.((_start, _end, style) => { if (style.open !== paint.roles.code.open) colored++; }), true);
          assert.ok(colored > 0, 'real Pi classification is distinguishable from the peer default-code styles');
          if (prepared.kind === 'file') assert.ok(prepared.rows.some(row => row.region?.text === text));
        }), true);
      }
      assert.equal(f.c.sourceStatistics.stats().sourceRecords, 1, 'the ordinary useful input is admitted before negotiation');
      assert.equal(f.c.sourceWork.borrowSource(key)?.text, text);
      assert.ok(f.c.sourceStatistics.stats().retention.snapshotBytes > 0, 'early retention is already funded');
      assert.equal(f.c.sourceWork.status(key)?.acknowledgedVersion, undefined);
      assert.equal(f.c.sourceWork.workStatus(key).fallbackEligible, true, 'never-ready input adds no priority-only Pi veto');
      assert.equal(peer.calls.length, 1, 'no SOURCE is sent before descriptor validation');
      const metadata = descriptor(peer.calls[0]!.request.ticket);
      if (smaller) metadata.body.limits.source_bytes = 4;
      peer.calls[0]!.resolve(metadata);
      await starting; await settle(); await settle();
      assert.equal(f.c.snapshot().provider.availability, 'ready');
      f.c.sourcePump.flush(); await settle();
      const sources = () => peer.calls.filter(call => call.request.op === 'highlight');
      if (smaller) {
        assert.equal(sources().length, 0, 'new negotiated limits are checked before any oversized RPC');
        assert.equal(f.c.sourceStatistics.stats().unsettledJobs, 0);
        assert.equal(f.c.sourceWork.status(key)?.acknowledgedVersion, undefined);
        assert.equal(f.c.sourceWork.workStatus(key).fallbackEligible, true);
        if (cards) assert.equal(cards.visit(owner, (_prepared, paint) => { assert.equal(paint.origin, 'pi'); }), true);
        await clock.advance(120000); f.c.sourcePump.flush(); await settle();
        assert.equal(sources().length, 0); assert.equal(peer.closes, 0);
      } else {
        assert.equal(sources().length, 1, 'readiness reconciles admitted input without a new caller observation');
        assert.equal(sources()[0]!.request.sources[0].text, text);
        peer.answerSource(peer.calls.indexOf(sources()[0]!)); await settle();
        for (let index = 0; index < peer.calls.length; index++) if (peer.calls[index]!.request.op === 'styles.resolve') peer.answerStyle(index);
        assert.equal(await f.c.whenSettled(), true);
        assert.equal(f.c.sourceWork.status(key)?.exact, true);
        if (cards) assert.equal(cards.visit(owner, (prepared, paint) => {
          let nativeRanges = 0;
          assert.equal(paint.ranges(key)?.((_start, _end, style) => {
            nativeRanges++; assert.equal(style.open, paint.roles.code.open);
          }), true);
          assert.ok(nativeRanges > 0, 'native scopes use the peer default-code styles instead of cached Pi token colors');
          assert.equal(paint.origin, 'pi', 'palette origin is independent of the native SOURCE/STYLE executor');
          if (prepared.kind === 'file') assert.ok(prepared.rows.some(row => row.region?.text === text));
        }), true);
        const requests = peer.calls.length;
        await clock.advance(120000); f.c.sourcePump.flush(); await settle();
        assert.equal(peer.calls.length, requests);
      }
      if (cards) cards.remove(owner); else f.c.cardSource.remove(key);
      await settle();
      assert.equal(f.c.sourceStatistics.stats().sourceRecords, 0);
      assert.equal(f.c.sourceStatistics.stats().retention.snapshotBytes, 0);
    } finally {
      cards?.dispose(); palettes.dispose(); await f.c.dispose(); await starting;
      assert.equal(f.c.sourceStatistics.stats().bookkeepingBytes, 0);
      assert.equal(f.c.sourceStatistics.stats().retention.retainedBytes, 0);
    }
  });
}


test('execution wake lifetime: a cancelled callback cannot clear a successor wake after Off/On', async () => {
  const clock = new Clock(), peers: Peer[] = [];
  const f = fixture({ provider: { clock, tryShared: async () => { const peer = new Peer(); peers.push(peer); return peer; },
    acquireOwned: async () => { throw new Error('shared fixture remains available'); } } });
  const input = { key: 'stale-wake', version: 1, text: 'const current = 1;', complete: true };
  await f.c.start();
  f.c.sourceWork.observe(input); f.c.sourcePump.flush();
  peers[0]!.fault(peers[0]!.calls.findIndex(call => call.request.op === 'highlight'), 'busy');
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(clock.timers.size, 1);
  const stale = [...clock.timers.values()][0]!.callback;
  await clock.advance(1000); await f.c.setEnabled(false);
  assert.equal(clock.timers.size, 0);
  await f.c.setEnabled(true);
  f.c.sourceWork.observe(input); f.c.sourcePump.flush();
  const next = peers[1]!, sources = () => next.calls.filter(call => call.request.op === 'highlight');
  assert.equal(sources().length, 1);
  next.fault(next.calls.indexOf(sources()[0]!), 'busy');
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(clock.timers.size, 1);
  const [id, successor] = [...clock.timers][0]!;
  assert.equal(successor.at, 61000);
  stale(); await settle();
  assert.equal(clock.timers.size, 1); assert.equal(clock.timers.has(id), true);
  assert.equal(sources().length, 1);
  await clock.advance(59999); assert.equal(sources().length, 1);
  await clock.advance(1); assert.equal(sources().length, 2);
  assert.equal(clock.timers.size, 0);
  next.answerSource(next.calls.indexOf(sources()[1]!));
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.status(input.key)?.exact, true);
  assert.equal(clock.timers.size, 0);
});

async function detachedExecutionWake(clock: Clock, peer: Peer) {
  const client = new SyntaxClient({ provider: { clock, tryShared: async () => peer, acquireOwned: async () => new Peer() },
    standaloneVersion: 'wake-lifetime', initialTheme: piPreference });
  try {
    await client.start();
    client.sourceWork.observe({ key: 'weak-wake', version: 1, text: 'const weak = 1;', complete: true }); client.sourcePump.flush();
    peer.fault(peer.calls.findIndex(call => call.request.op === 'highlight'), 'busy');
    assert.equal(await client.whenSettled(), true);
    assert.equal(clock.timers.size, 1);
    const stats = client.sourceStatistics.stats();
    assert.ok(stats.bookkeepingBytes > 128);
    return { client: new WeakRef(client), execution: new WeakRef(client.sourceWork),
      globalBytes: stats.globalBookkeepingBytes, charged: stats.bookkeepingBytes };
  } catch (error) { await client.dispose(); throw error; }
}

test('execution wake lifetime: a live delayed callback does not retain its first client or source owner', { timeout: 12000 }, async () => {
  assert.equal(typeof global.gc, 'function');
  const clock = new Clock(), peer = new Peer(), live = fixture(); await live.c.start();
  const first = await detachedExecutionWake(clock, peer);
  try {
    for (let index = 0; index < 40; index++) {
      await turn(); global.gc!(); await turn();
      if (!first.client.deref() && !first.execution.deref() && clock.timers.size === 0) break;
    }
    assert.equal(first.client.deref() === undefined, true);
    assert.equal(first.execution.deref() === undefined, true);
    assert.equal(clock.timers.size, 0, 'finalization cancels the same live execution handle');
    assert.equal(live.c.sourceStatistics.stats().globalBookkeepingBytes, first.globalBytes - first.charged);
    assert.equal(live.c.snapshot().provider.availability, 'ready');
    const calls = peer.calls.length;
    await clock.advance(120000);
    assert.equal(peer.calls.length, calls);
  } finally {
    await first.client.deref()?.dispose();
    const execution = first.execution.deref(); if (execution instanceof SourceExecution) execution.dispose();
    await peer.close();
  }
});

test('execution wake pass minimum: partial quota visits preserve the older deadline and firing cannot reset quota', { timeout: 12000 }, async t => {
  const clock = new Clock(), f = fixture({ provider: { clock, tryShared: async () => f.peer,
    acquireOwned: async () => { throw new Error('shared fixture remains available'); } } });
  await f.c.start();
  const input = { key: 'oldest-deadline', version: 1, text: 'const oldest = 1;', complete: true };
  f.c.sourceWork.observe(input); f.c.sourcePump.flush();
  const sources = () => f.peer.calls.filter(call => call.request.op === 'highlight');
  f.peer.fault(f.peer.calls.indexOf(sources()[0]!), 'busy');
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(clock.timers.size, 1);
  const execution = f.c.sourceWork; assert.ok(execution instanceof SourceExecution);
  const resume = execution.resumePreparation, held = deferred<void>();
  let release: (() => void) | undefined, intercepted = false;
  t.mock.method(execution, 'resumePreparation', function(this: SourceExecution) {
    if (!intercepted) { intercepted = true; release = () => resume.call(this); held.resolve(); return; }
    return resume.call(this);
  });
  const visits: number[] = [];
  const tasks = Array.from({ length: 3 }, (_, index) => ({ keys: new Set<string>(), requiresCredit() { return false; },
    needsRefresh() { return false; }, prepare() { visits.push(index); } }));
  const groups = tasks.map(task => execution.registerPreparation(task)!);
  try {
    for (const group of groups) execution.queuePreparation(group, true);
    await held.promise;
    assert.deepEqual(visits, [2, 1]);
    assert.equal(clock.timers.size, 1, 'an incomplete pass cannot prove that the unseen older deadline disappeared');
    execution.flush(); await Promise.resolve(); execution.flush();
    assert.deepEqual(visits, [2, 1]); assert.equal(clock.timers.size, 1);
    await clock.advance(60000);
    assert.deepEqual(visits, [2, 1]); assert.equal(sources().length, 1, 'timer delivery never resets the host-turn budget');
    assert.ok(release); const next = release; release = undefined; next();
    await settle();
    assert.deepEqual(visits, [2, 1, 0]); assert.equal(sources().length, 2);
    f.peer.answerSource(f.peer.calls.indexOf(sources()[1]!));
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.sourceWork.status(input.key)?.exact, true);
    assert.equal(clock.timers.size, 0);
  } finally { release?.(); for (const group of groups) execution.unregisterPreparation(group); }
});


test('SOURCE delay qualification: retired payload before deferred abort cannot seed a later retry deadline', { timeout: 12000 }, async t => {
  const clock = new Clock(), f = fixture({ source: { retention: { maxBytes: 65536 } },
    provider: { clock, tryShared: async () => f.peer, acquireOwned: async () => { throw new Error('shared route remains available'); } } });
  await f.c.start();
  const execution = f.c.sourceWork; assert.ok(execution instanceof SourceExecution);
  const input = { key: 'retired-before-abort', version: 1, text: 'x'.repeat(4096), complete: true };
  assert.equal(execution.observe(input), true); execution.flush();
  const sources = () => f.peer.calls.filter(call => call.request.op === 'highlight');
  assert.equal(sources().length, 1);
  const bytes = f.c.sourceStatistics.stats().transientBytes; assert.ok(bytes > 0);
  const gate = t.mock.method(execution, 'continueWork', function() {});
  let held: { release(): void } | undefined;
  try {
    const grant = execution.geometryFunding()!.grant(60000); assert.ok(grant);
    held = grant.consume(60000); grant.close();
    assert.equal(execution.borrowSource(input.key), undefined, 'real geometry pressure evicts the admitted source payload');
    assert.equal(f.c.sourceStatistics.stats().unsettledJobs, 1);
    assert.equal(f.c.sourceStatistics.stats().transientBytes, bytes);
    assert.equal(sources()[0]!.options?.signal?.aborted, false, 'the real continuation has not applied deferred abort');
    f.peer.fault(f.peer.calls.indexOf(sources()[0]!), 'busy');
    await settle(); await settle();
    assert.equal(f.c.sourceStatistics.stats().unsettledJobs, 0);
    assert.equal(f.c.sourceStatistics.stats().transientBytes, 0);
    assert.equal(clock.timers.size, 0);
    held.release(); held = undefined;
    gate.mock.restore();
    assert.equal(execution.retryEvicted(input.key), true);
    assert.equal(execution.observe(input), true); execution.flush(); await settle();
    assert.equal(clock.now(), 0);
    assert.equal(sources().length, 2, 'an obsolete pre-abort failure cannot postpone new funded reobservation');
    f.peer.answerSource(f.peer.calls.indexOf(sources()[1]!));
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(execution.status(input.key)?.exact, true);
    await clock.advance(120000); execution.flush(); await settle();
    assert.equal(sources().length, 2); assert.equal(clock.timers.size, 0); assert.equal(f.peer.closes, 0);
  } finally { held?.release(); gate.mock.restore(); execution.continueWork(); }
});


test('terminal activity: Pi admission stays inactive until ordinary return even with Native Off', async () => {
  const f = fixture(); await f.c.start(); await f.c.setEnabled(false); f.c.suspend();
  const request: Parameters<typeof f.c.pi.classify>[0] = { key: 'stopped-pi', version: 1, text: 'x', language: 'typescript', palette: 1,
    neutral: { foreground: { kind: 'terminal-default' }, background: { kind: 'terminal-default' }, attributes: 0 } };
  const before = f.c.sourceStatistics.stats(); let classified = 0;
  const classify = () => { classified++; return ['x']; };
  f.c.pi.classify(request, classify);
  assert.equal(classified, 0, 'terminal inactivity forbids a new Pi classification independently of Native Off');
  assert.equal(f.c.pi.piProjection(request.key, 1, 1), undefined);
  assert.equal(f.c.sourceStatistics.stats().piSourceRecords, before.piSourceRecords);
  assert.equal(f.c.sourceStatistics.stats().retention.retainedBytes, before.retention.retainedBytes);
  assert.equal(f.c.sourceStatistics.stats().retention.outstandingPeakBytes, 0);
  await f.c.resume();
  assert.equal(f.c.pi.classify(request, classify).outcome, 'pi', 'Native Off still permits Pi while the terminal is active');
  assert.equal(classified, 1); assert.ok(f.c.pi.piProjection(request.key, 1, 1));
  assert.equal(f.c.sourceStatistics.stats().dispatches, 0);
});

test('terminal activity: reentrant stop prevents Pi projection adoption and preserves the prior ready projection', async () => {
  const f = fixture(); await f.c.start(); await f.c.setEnabled(false);
  const request: Parameters<typeof f.c.pi.classify>[0] = { key: 'staging-pi', version: 1, text: 'x', language: 'typescript', palette: 1,
    neutral: { foreground: { kind: 'terminal-default' }, background: { kind: 'terminal-default' }, attributes: 0 } };
  assert.equal(f.c.pi.classify(request, () => ['x']).outcome, 'pi', 'active Native Off positively completes the existing Pi transaction');
  assert.equal(await f.c.whenSettled(), true);
  const prior = f.c.pi.piProjection(request.key, 1, 1)!;
  assert.ok(prior); const before = f.c.sourceStatistics.stats();
  let stop = true, classified = 0, result: string | undefined;
  const preparation = { keys: new Set([request.key]), requiresCredit: () => false,
    prepare() {
      result = f.c.pi.classify({ ...request, palette: 2 }, () => {
        classified++; if (stop) { stop = false; f.c.suspend(); }
        return ['\x1b[31mx\x1b[39m'];
      }).outcome;
    } };
  const group = f.c.cardSource.registerPreparation(preparation)!;
  try {
    f.c.cardSource.queuePreparation(group, true);
    const waiting = f.c.whenSettled(); f.c.sourcePump.flush();
    assert.equal(await waiting, false, 'stop ends a real outstanding work observation');
    assert.equal(classified, 1);
    assert.equal(result, 'stale', 'a classifier that stops the client cannot continue preparing or adopting its returned rows');
    assert.equal(f.c.pi.piProjection(request.key, 1, 2), undefined);
    assert.equal(f.c.pi.piProjection(request.key, 1, 1)?.revision, prior.revision);
    let visited = 0; assert.equal(prior.visitRanges(() => { visited++; }), true); assert.ok(visited > 0);
    assert.equal(f.c.sourceStatistics.stats().retention.retainedBytes, before.retention.retainedBytes);
    assert.equal(f.c.sourceStatistics.stats().retention.outstandingPeakBytes, 0);
    assert.equal(f.c.pi.piFailure(request.key, 1, 2), undefined, 'inactivation is not a cached permanent Pi failure');
    await f.c.resume(); assert.equal(await f.c.whenSettled(), true);
    assert.equal(classified, 2); assert.equal(result, 'pi'); assert.ok(f.c.pi.piProjection(request.key, 1, 2));
    assert.equal(f.c.sourceStatistics.stats().dispatches, 0);
    for (let index = 0; index < 5; index++) f.c.sourcePump.flush();
    await settle(); assert.equal(classified, 2, 'completed warm visits do not classify again');
  } finally { f.c.cardSource.unregisterPreparation(group); }
});



for (const delivery of ['timer-first', 'continuation-first'] as const) {
  test(`execution first wake: an unfinished positive pass survives a pause (${delivery})`, { timeout: 12000 }, async t => {
    const clock = new Clock(), f = fixture({ provider: { clock, tryShared: async () => f.peer,
      acquireOwned: async () => { throw new Error('shared fixture remains available'); } } });
    await f.c.start();
    const execution = f.c.sourceWork; assert.ok(execution instanceof SourceExecution);
    const visits: number[] = [];
    const tasks = Array.from({ length: 3 }, (_, index) => ({ keys: new Set<string>(), requiresCredit() { return false; },
      needsRefresh() { return false; }, prepare() { visits.push(index); } }));
    const groups = tasks.map(task => execution.registerPreparation(task)!);
    const input = { key: 'first-positive-deadline', version: 1, text: 'const delayed = 1;', complete: true };
    const sources = () => f.peer.calls.filter(call => call.request.op === 'highlight');
    const resume = execution.resumePreparation, held = deferred<void>();
    let release: (() => void) | undefined, intercepted = false;
    t.mock.method(execution, 'resumePreparation', function(this: SourceExecution) {
      if (!intercepted) { intercepted = true; release = () => resume.call(this); held.resolve(); return; }
      return resume.call(this);
    });
    const continuation = t.mock.method(execution, 'continueWork', function() {});
    try {
      assert.equal(execution.observe(input), true); execution.flush(); assert.equal(sources().length, 1);
      for (const group of groups) execution.queuePreparation(group, true);
      f.peer.fault(f.peer.calls.indexOf(sources()[0]!), 'busy');
      await settle();
      assert.equal(clock.timers.size, 0, 'no prior pass has admitted a delayed wake');
      assert.deepEqual(visits, []);
      continuation.mock.restore(); execution.flush(); await held.promise;
      assert.deepEqual(visits, [2, 1], 'older local work consumes the host-turn quota before pass exhaustion');
      assert.equal(clock.timers.size, 1, 'the visited useful SOURCE arms its first wake without waiting for the older cursor');
      if (delivery === 'timer-first') {
        await clock.advance(60000);
        assert.deepEqual(visits, [2, 1]); assert.equal(sources().length, 1, 'wake delivery cannot reset the held host-turn quota');
      } else clock.time += 60000;
      assert.ok(release); const next = release; release = undefined; next();
      await settle();
      if (delivery === 'continuation-first') {
        assert.equal(clock.timers.size, 1, 'a resumed older cursor cannot cancel the already-due positive wake');
        await clock.advance(0);
      }
      await settle();
      assert.deepEqual(visits, [2, 1, 0]); assert.equal(sources().length, 2);
      f.peer.answerSource(f.peer.calls.indexOf(sources()[1]!));
      assert.equal(await f.c.whenSettled(), true); assert.equal(execution.status(input.key)?.exact, true);
      assert.equal(clock.timers.size, 0); assert.equal(execution.stats().unsettledJobs, 0);
      assert.equal(execution.stats().transientBytes, 0);
    } finally { continuation.mock.restore(); release?.(); for (const group of groups) execution.unregisterPreparation(group); }
  });
}

for (const interruption of ['stop', 'selection'] as const) {
  test(`general native recovery: STYLE settlement ${interruption} cannot cache stale publication as local refusal`, async () => {
    const first = new Peer(), next = new Peer(); let acquisitions = 0, interruptOnSelection = false, interruptions = 0;
    const f = fixture({ provider: { tryShared: async () => ++acquisitions === 1 ? first : next,
      acquireOwned: async () => { throw new Error('fixture owned provider unavailable'); } } });
    await f.c.start();
    const selected = compactSelection(1, 'settlement-publication', 'settlement-rules');
    const rebound = compactSelection(2, 'settlement-publication', 'settlement-rules');
    assert.equal(f.c.cardSource.setStyleSelection(selected), true);
    const input = { key: `settlement-${interruption}`, version: 1, text: 'const settled = 1;', complete: true };
    const preparation = { keys: new Set([input.key]),
      prepare() { f.c.sourceWork.observe(input); }, needsRefresh() { return false; },
      acceptsSelection() {
        if (interruptOnSelection) {
          interruptOnSelection = false; interruptions++;
          if (interruption === 'stop') f.c.suspend();
          else assert.equal(f.c.cardSource.setStyleSelection(rebound), true);
        }
        return true;
      } };
    const group = f.c.cardSource.registerPreparation(preparation)!;
    f.c.cardSource.queuePreparation(group); f.c.sourcePump.flush(); await settle();
    const source = first.calls.findIndex(call => call.request.op === 'highlight'); assert.equal(source >= 0, true);
    first.answerSource(source); await settle();
    const style = first.calls.findIndex(call => call.request.op === 'styles.resolve'); assert.equal(style >= 0, true);
    const before = f.c.sourceStatistics.stats();
    assert.equal(before.globalUnsettledJobs, 1, 'the controlled interruption occurs during a real pending STYLE settlement');
    interruptOnSelection = true; first.answerStyle(style); await settle();
    assert.equal(interruptions, 1);
    assert.equal(f.c.sourceStatistics.stats().globalUnsettledJobs, 0, 'lifecycle or selection invalidation must not retain physical STYLE credit');
    assert.equal(f.c.sourceStatistics.stats().globalTransientBytes, 0);
    if (interruption === 'stop') {
      assert.equal(await f.c.whenSettled(), false);
      assert.equal(f.c.sourceStatistics.stats().stylePublications, before.stylePublications, 'inactive settlement cannot publish');
      await f.c.resume(); await settle();
    }
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.cardSource.groupPresentation(group)?.palette, interruption === 'stop' ? selected.palette : rebound.palette,
      'ordinary useful reconciliation publishes installed expressions without a poisoned local refusal');
    assert.equal(f.c.sourceStatistics.stats().dispatches, before.dispatches, 'no replacement SOURCE or STYLE RPC is needed');
    assert.equal(first.calls.filter(call => call.request.op === 'highlight').length, 1);
    assert.equal(first.calls.filter(call => call.request.op === 'styles.resolve').length, 1);
    assert.deepEqual(next.calls.map(call => call.request.op), interruption === 'stop' ? ['describe'] : [],
      'ordinary reconnection may negotiate metadata, but cannot repeat data work');
    assert.equal(first.closes, interruption === 'stop' ? 1 : 0);
    assert.equal(acquisitions, interruption === 'stop' ? 2 : 1);
    assert.equal(f.c.sourceWork.status(input.key)!.exact, true);
    assert.equal(preparation.keys.has(input.key), true);
  });
}


test('explicit Off withdraws pressure-retained Bash colors before a same-turn On', { timeout: 12000 }, async () => {
  initTheme('system', false);
  const theme = getThemeByName('system')!, first = new Peer(), next = new Peer();
  let cards: CardSources<object> | undefined, acquisitions = 0, piCalls = 0;
  const runtime = new SyntaxRuntime({ standaloneVersion: '0.2.0', initialTheme: themeChoice,
    provider: { tryShared: async () => ++acquisitions === 1 ? first : next, acquireOwned: async () => assert.fail('shared route remains available') } });
  const presentation = { active: true, syntaxMetadataChanged() { cards?.metadataChanged(runtime.palette(theme)); },
    syntaxSourceChanged(keys: readonly string[], groups?: readonly number[]) { cards?.sourceChanged(keys, groups); } };
  const owner = {}, text = 'echo ready';
  try {
    runtime.attach(presentation); await settle(); assert.equal(runtime.snapshot().provider.availability, 'ready');
    cards = new CardSources(runtime, { preparePaletteInput: (palette, revision, mode, funding, fallback) => runtime.preparePaletteInput(palette, theme, revision, mode, funding, fallback),
      classify() { piCalls++; return []; }, invalidate() {}, requestRender() {} });
    const input = { kind: 'bash' as const, reader: bashToolReaderFixture({ args: { command: text } }), complete: true,
      revision: 1, sourceRevision: 1, serviceRevision: 1, palette: runtime.palette(theme), mode: 'truecolor' as const };
    assert.ok(cards.updateDisplay(owner, input)); cards.useful(owner, 1); await settle();
    const source = first.calls.findIndex(call => call.request.op === 'highlight'); assert.ok(source >= 0); first.answerSource(source); await settle();
    const q = first.calls.find(call => call.request.op === 'styles.resolve'); assert.ok(q);
    q.resolve({ v: 4, ticket: q.request.ticket, instance: 'instance', assets: 'assets', status: 'ok', body: { kind: 'styles',
      vocabulary: q.request.vocabulary, rules: fingerprintRules(q.request.rules), styles: [{ foreground: { kind: 'rgb', r: 11, g: 2, b: 3 },
        background: { kind: 'inherit' }, attributes: 0, attribute_mask: 0 }], indices: q.request.contexts.map(() => 1) } });
    assert.ok(await runtime.sourceLifecycle.whenSettled()); cards.freeze(owner); assert.ok(await runtime.sourceLifecycle.whenSettled());
    const key = cards.identities(owner)[0]!.key;
    const nativeBytes = () => {
      let bytes = 0;
      assert.ok(cards!.visit(owner, (_display, paint) => paint.ranges(key)?.((from, to, style) => {
        if (style.open.includes('38;2;11;2;3m')) bytes += to - from;
      })));
      return bytes;
    };
    assert.equal(nativeBytes(), Buffer.byteLength(text));
    const funding = runtime.cardSource.geometryFunding()!, used = funding.budget.stats();
    const pressure = funding.grant(used.limit - used.retainedBytes - used.outstandingPeakBytes + 1);
    assert.ok(pressure); pressure.close(); await settle();
    assert.equal(runtime.cardSource.displayBasis(key), undefined);
    assert.equal(nativeBytes(), Buffer.byteLength(text));
    const off = runtime.setEnabled(false), on = runtime.setEnabled(true);
    await Promise.all([off, on]); await settle(); assert.ok(await runtime.sourceLifecycle.whenSettled());
    assert.equal(runtime.snapshot().enabled, true);
    assert.equal(nativeBytes(), 0, 'Off withdrew the old native colors; a frozen card cannot acquire them again');
    assert.deepEqual([...first.calls, ...next.calls].map(c => c.request.op).filter(op => op !== 'describe'), ['highlight', 'styles.resolve']);
    assert.equal(piCalls, 0);
  } finally { cards?.dispose(); await runtime.dispose(); }
});
