import '../../../fixtures/test-guard.mjs';
import { SourceExecution } from '../../../../src/highlighting/source-execution.ts';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { PROVIDER_LIMITS } from '../../../../src/occipital/provider.ts';
import { ExpectedOwnedUnavailable } from '../../../../src/occipital/owned-startup.ts';
import { compactSelection } from '../../../fixtures/syntax/palettes/test-style-selection.ts';
import { CardSources } from '../../../../src/syntax/cards.ts';
import { PaletteInputOwner } from '../../../../src/syntax/pi-input-owner.ts';
import { fingerprintRules } from '../../../../src/occipital/wire/style-rules.ts';
import { fileToolReaderFixture } from '../../../fixtures/tool-adapters/reader-fixture.ts';
import { highlightCode } from '@earendil-works/pi-coding-agent';
import { getThemeByName, initTheme, setThemeInstance } from '../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
import { piPreference, deferred, descriptor, Peer, Clock, Store, disposeClients, settle, fixture, demand, nativeStyles } from './support/client-fixture.ts';

afterEach(disposeClients);

test('unclassified SOURCE rejection keeps truthful uncertainty without inventing timed retry or harming its peer', async () => {
  const clock = new Clock(), peer = new Peer(); let sharedAttempts = 0, ownedStarts = 0;
  const f = fixture({ provider: { clock, tryShared: async () => { sharedAttempts++; return peer; },
    acquireOwned: async () => { ownedStarts++; return new Peer(); } } }, new Store(), peer);
  await f.c.start();
  const input = { ...demand(f.c, 'unclassified'), text: 'unclassified input' };
  const healthy = { ...demand(f.c, 'healthy'), text: 'healthy input' };
  f.c.sourceWork.observe(input); f.c.sourceWork.observe(healthy); f.c.sourcePump.flush();
  const data = () => peer.calls.filter(call => call.request.op === 'highlight');
  const failed = peer.calls.findIndex(call => call.request.op === 'highlight' && call.request.sources[0].text === input.text);
  const sibling = peer.calls.findIndex(call => call.request.op === 'highlight' && call.request.sources[0].text === healthy.text);
  assert.ok(failed >= 0 && sibling >= 0); assert.equal(data().length, 2);
  peer.calls[failed]!.reject(new Error('busy deadline retry'));
  peer.answerSource(sibling); assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.workStatus(input.key).execution, 'unknown');
  assert.equal(f.c.sourceWork.workStatus(input.key).fallbackEligible, false);
  assert.equal(f.c.sourceWork.status(healthy.key)!.exact, true);
  assert.equal(f.c.sourceStatistics.stats().globalTransientBytes, 0); assert.equal(peer.closes, 0);
  for (let version = 2; version <= 4; version++) { f.c.sourceWork.observe({ ...input, version }); f.c.sourcePump.flush(); }
  await clock.advance(59999); assert.equal(data().length, 2);
  await clock.advance(1); assert.equal(data().length, 2, 'unclassified rejection cannot mint a minute-based retry');
  await clock.advance(120000); f.c.sourcePump.flush(); assert.equal(data().length, 2);
  assert.equal(clock.timers.size, 0); assert.equal(sharedAttempts, 1); assert.equal(ownedStarts, 0); assert.equal(peer.closes, 0);
  assert.equal(f.c.sourceWork.workStatus(input.key).fallbackEligible, false);
  assert.equal(f.c.sourceWork.status(healthy.key)!.exact, true);
  const changed = { ...input, version: 5, text: 'genuinely changed input' };
  assert.equal(f.c.sourceWork.observe(changed), true); f.c.sourcePump.flush(); assert.equal(data().length, 3);
  assert.equal(f.c.sourceWork.workStatus(input.key).execution, 'unsettled');
  assert.equal(f.c.sourceWork.workStatus(input.key).fallbackEligible, false);
  peer.answerSource(peer.calls.indexOf(data().at(-1)!)); assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.status(input.key)!.exact, true);
  assert.equal(f.c.sourceWork.workStatus(input.key).execution, 'unknown', 'later native success does not erase ordinary shared history');
  assert.equal(f.c.sourceWork.workStatus(input.key).fallbackEligible, false);
  assert.equal(f.c.sourceStatistics.stats().globalTransientBytes, 0);
});

test('local palette and UI changes neither create recovery demand nor reset service pacing; explicit off/on waits for its deadline', async () => {
  const clock = new Clock(), peers: Peer[] = [];
  const f = fixture({ provider: { clock, tryShared: async () => undefined,
    acquireOwned: async () => { const peer = new Peer(); peers.push(peer); return peer; } } });
  await f.c.start(); assert.equal(peers.length, 1);
  peers[0]!.end('lost'); await settle();
  for (let frame = 0; frame < 3; frame++) {
    await f.preferences.confirmTheme(f.themeScope, piPreference); f.c.snapshot();
    await clock.advance(60000);
    assert.equal(peers.length, 1, 'local presentation and inspection do not create native interest');
  }
  const input = demand(f.c, 'ui-recovery');
  assert.equal(f.c.sourceWork.observe(input), true); f.c.sourcePump.flush(); await settle();
  assert.equal(peers.length, 2); assert.equal(f.c.broker.stats().ownedRestarts, 1);
  const source = peers[1]!.calls.findIndex(call => call.request.op === 'highlight'); assert.ok(source >= 0);
  peers[1]!.fault(source, 'busy', 'not_started'); assert.equal(await f.c.whenSettled(), true);
  for (let frame = 0; frame < 3; frame++) {
    await f.preferences.confirmTheme(f.themeScope, piPreference); f.c.snapshot();
  }
  assert.equal(peers.length, 2); assert.equal(f.c.broker.stats().successfulClassifications, 0);
  await f.c.setEnabled(false); await f.c.setEnabled(true);
  assert.equal(f.c.snapshot().provider.reason, 'activation_deferred'); assert.equal(peers.length, 2);
  assert.equal(f.c.sourceWork.observe(input), true); f.c.sourcePump.flush(); await settle();
  await clock.advance(59999); assert.equal(peers.length, 2);
  await clock.advance(1); await settle(); assert.equal(peers.length, 3);
  assert.equal(f.c.snapshot().provider.availability, 'ready'); assert.equal(f.c.snapshot().provider.initialShared, false);
  assert.equal(f.c.broker.stats().ownedRestarts, 1, 'due explicit activation is not another automatic failure cycle');
  const resumed = peers[2]!.calls.findIndex(call => call.request.op === 'highlight'); assert.ok(resumed >= 0);
  peers[2]!.answerSource(resumed); assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.broker.stats().successfulClassifications, 1);
});

for (const disruption of ['uncertain connection end', 'failed initial acquisition'] as const) {
  test(`general native recovery: ${disruption} resumes useful current SOURCE without terminal callbacks`, async () => {
    const clock = new Clock(), first = new Peer(), next = new Peer();
    let attempts = 0, available = disruption === 'uncertain connection end';
    const f = fixture({ provider: {
      clock,
      tryShared: async () => {
        attempts++;
        return available ? (attempts === 1 ? first : next) : undefined;
      },
      acquireOwned: async () => { throw new Error('fixture owned provider unavailable'); },
    } });
    const input = { key: 'recover-current', version: 1, text: 'const current = 1;', language: 'typescript', complete: true };
    await f.c.start();
    if (disruption === 'failed initial acquisition') {
      assert.equal(f.c.snapshot().provider.availability, 'unavailable');
      assert.equal(first.calls.length, 0);
      available = true;
    }
    assert.equal(f.c.sourceWork.observe(input), true);
    f.c.sourcePump.flush();
    if (disruption === 'uncertain connection end') {
      assert.equal(first.calls.filter(call => call.request.op === 'highlight').length, 1);
      first.end('uncertain');
      await settle();
      assert.equal(first.closes, 1);
      assert.equal(f.c.sourceWork.workStatus(input.key).fallbackEligible, false);
    }
    await settle();
    if (!next.calls.some(call => call.request.op === 'highlight')) {
      assert.equal(clock.timers.size > 0, true, 'useful native work must have an automatic recovery opportunity');
      const at = Math.min(...[...clock.timers.values()].map(timer => timer.at));
      assert.equal(Number.isFinite(at), true);
      await clock.advance(Math.max(0, at - clock.now()));
      await settle();
    }
    const index = next.calls.findIndex(call => call.request.op === 'highlight');
    assert.equal(index >= 0, true, 'automatic recovery must dispatch the retained current SOURCE without terminal callbacks, reobservation or Off/On');
    assert.equal(next.calls[index]!.request.sources[0].text, input.text);
    assert.equal(next.calls.filter(call => call.request.op === 'highlight').length, 1);
    next.answerSource(index);
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.sourceWork.status(input.key)!.exact, true);
    if (disruption === 'uncertain connection end') {
      assert.equal(f.c.sourceWork.workStatus(input.key).fallbackEligible, false, 'new native success does not erase prior shared uncertainty or expand Pi permission');
    }
  });
}


test('general native recovery: parser resynchronization remains available after useful success and respects the minute bound', async () => {
  const clock = new Clock(), peer = new Peer();
  let acquisitions = 0;
  const f = fixture({ provider: { clock, tryShared: async () => peer,
    acquireOwned: async () => { acquisitions++; throw new Error('fixture must keep its healthy shared route'); } } });
  const input = (text: string, version: number) => ({ key: 'repeat-resync', text, version, language: 'bash', complete: false });
  function answerOpen(index: number, text: string) {
    const call = peer.calls[index]!, r = call.request;
    assert.equal(r.op, 'stream.open');
    assert.equal(r.sources[0].text, text);
    const s = r.sources[0], bytes = Buffer.byteLength(text);
    call.resolve({ v: 4, ticket: r.ticket, instance: 'instance', assets: 'assets', status: 'ok', body: {
      kind: 'source', vocabulary: descriptor(r.ticket).body.vocabulary.fingerprint, sources: [{
        key: s.key, generation: s.generation, source_version: s.source_version,
        revision: 1, replace_from: 0, source_bytes: bytes,
        committed_bytes: Buffer.byteLength(text.slice(0, text.lastIndexOf('\n') + 1)), complete: false,
        lease: `resync-lease-${index}`, contexts: [[0, 1]], runs: [bytes, 1],
        counters: { committed_line_calls: 0, committed_line_bytes: 0, tail_calls: 1, tail_bytes: bytes },
      }] } });
  }
  function answerClose(index: number) {
    const call = peer.calls[index]!;
    assert.equal(call.request.op, 'stream.close');
    call.resolve({ v: 4, ticket: call.request.ticket, instance: 'instance', assets: 'assets', status: 'ok', body: { kind: 'closed' } });
  }
  const opens = () => peer.calls.filter(call => call.request.op === 'stream.open');
  await f.c.start();
  const generation = f.c.snapshot().provider.generation;
  assert.equal(f.c.sourceWork.observe(input('a\nt', 1)), true); f.c.sourcePump.flush();
  answerOpen(1, 'a\nt'); await settle();
  assert.equal(f.c.sourceWork.status('repeat-resync')!.exact, true);

  assert.equal(f.c.sourceWork.observe(input('a\ntx', 2)), true); f.c.sourcePump.flush();
  assert.equal(peer.calls[2]!.request.op, 'stream.append'); peer.fault(2, 'restart_required'); await settle();
  answerClose(3); await settle();
  assert.equal(opens().length, 2, 'the first parser recovery does not wait for a minute');
  assert.notEqual(peer.calls[4]!.request.sources[0].key, peer.calls[1]!.request.sources[0].key);
  answerOpen(4, 'a\ntx'); await settle();
  assert.equal(f.c.sourceWork.status('repeat-resync')!.acknowledgedVersion, 2);
  assert.equal(f.c.sourceWork.status('repeat-resync')!.exact, true, 'the first recovery must actually succeed before testing another loss');

  await clock.advance(1000);
  assert.equal(f.c.sourceWork.observe(input('a\ntxy', 3)), true); f.c.sourcePump.flush();
  assert.equal(peer.calls[5]!.request.op, 'stream.append'); peer.fault(5, 'restart_required'); await settle();
  answerClose(6); await settle();
  assert.equal(opens().length, 2, 'useful success does not reset the per-card recovery interval');
  await clock.advance(58999);
  assert.equal(opens().length, 2, 'the second recovery cannot start before sixty seconds from the first');
  await clock.advance(1);
  assert.equal(opens().length, 3, 'a second independent loss must not exhaust automatic parser recovery permanently');
  answerOpen(7, 'a\ntxy');
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.status('repeat-resync')!.acknowledgedVersion, 3);
  assert.equal(f.c.sourceWork.status('repeat-resync')!.exact, true);
  assert.equal(f.c.snapshot().provider.generation, generation);
  assert.equal(peer.closes, 0, 'parser repair must not retire a functioning route');
  assert.equal(acquisitions, 0);
  const requests = peer.calls.length;
  for (let i = 0; i < 3; i++) { f.c.sourcePump.flush(); await settle(); }
  assert.equal(peer.calls.length, requests, 'successful unchanged work does not keep retrying');
});


for (const [failure, code, execution] of [
  ['invalid SOURCE body', undefined, undefined],
  ['busy', 'busy', 'not_started'],
  ['queue_expired', 'queue_expired', 'not_started'],
  ['data_limit (not_started)', 'data_limit', 'not_started'],
  ['data_limit (started)', 'data_limit', 'started'],
  ['state_limit (not_started)', 'state_limit', 'not_started'],
  ['state_limit (started)', 'state_limit', 'started'],
  ['session_limit', 'session_limit', 'not_started'],
  ['busy (started)', 'busy', 'started'],
] as const) {
  test(`general native recovery: ${failure} retries only the useful affected SOURCE once per minute on its functioning route`, async () => {
    const clock = new Clock(), peer = new Peer();
    let acquisitions = 0;
    const f = fixture({ provider: { clock,
      tryShared: async () => { acquisitions++; return peer; },
      acquireOwned: async () => { throw new Error('fixture must keep its functioning shared route'); },
    } });
    await f.c.start();
    const generation = f.c.snapshot().provider.generation;
    const affected = { key: 'paced-source', version: 1, text: 'const affected = 1;', language: 'typescript', complete: true };
    const sibling = { ...affected, key: 'healthy-sibling', text: 'const sibling = 2;' };
    assert.equal(f.c.sourceWork.observe(affected), true);
    assert.equal(f.c.sourceWork.observe(sibling), true);
    f.c.sourcePump.flush();
    const attempts = (text: string) => peer.calls.filter(call => call.request.op === 'highlight' && call.request.sources[0].text === text);
    assert.equal(attempts(affected.text).length, 1);
    assert.equal(attempts(sibling.text).length, 1);
    const affectedIndex = peer.calls.indexOf(attempts(affected.text)[0]!);
    const siblingIndex = peer.calls.indexOf(attempts(sibling.text)[0]!);
    const answerFailure = (index: number) => {
      if (failure === 'invalid SOURCE body') {
        const reply = peer.sourceReply(index);
        reply.body.sources[0]!.runs = [0, 1];
        peer.calls[index]!.resolve(reply);
      } else peer.fault(index, code!, execution);
    };
    await clock.advance(5000);
    answerFailure(affectedIndex); peer.answerSource(siblingIndex);
    assert.equal(await f.c.whenSettled(), true, 'future retry opportunities are not current work');
    assert.equal(f.c.sourceWork.status(sibling.key)!.exact, true);
    assert.equal(f.c.sourceStatistics.stats().globalUnsettledJobs, 0);
    const unproven = failure === 'invalid SOURCE body' || execution === 'started';
    assert.equal(f.c.sourceWork.workStatus(affected.key).fallbackEligible, !unproven);
    if (execution) assert.equal(f.c.sourceWork.workStatus(affected.key).execution, execution);
    assert.equal(peer.closes, 0);
    assert.equal(acquisitions, 1);
    for (let index = 0; index < 3; index++) {
      f.c.sourceWork.status(affected.key); f.c.sourceWork.workStatus(affected.key); f.c.sourcePump.flush();
      await settle();
    }
    await clock.advance(59999);
    assert.equal(attempts(affected.text).length, 1, 'warm visits and elapsed time below the bound cannot resend');
    await clock.advance(1);
    assert.equal(attempts(affected.text).length, 2, 'useful recovery must run automatically when its minute is due');
    assert.equal(attempts(sibling.text).length, 1, 'a successful sibling must not be resent');
    assert.equal(f.c.snapshot().provider.generation, generation);
    assert.equal(peer.closes, 0);
    assert.equal(acquisitions, 1);
    for (let attempt = 2; attempt <= 3; attempt++) {
      answerFailure(peer.calls.indexOf(attempts(affected.text)[attempt - 1]!));
      assert.equal(await f.c.whenSettled(), true);
      assert.equal(f.c.sourceStatistics.stats().globalUnsettledJobs, 0);
      await clock.advance(59999);
      assert.equal(attempts(affected.text).length, attempt, 'each new failure establishes its own full remaining interval');
      await clock.advance(1);
      assert.equal(attempts(affected.text).length, attempt + 1, 'repeated failures cannot exhaust a small lifetime retry allowance');
    }
    assert.equal(peer.closes, 0); assert.equal(acquisitions, 1);
    peer.answerSource(peer.calls.indexOf(attempts(affected.text)[3]!));
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.sourceWork.status(affected.key)!.exact, true);
    if (unproven) assert.equal(f.c.sourceWork.workStatus(affected.key).fallbackEligible, false,
      'later native success cannot erase earlier shared execution history');
    await clock.advance(60000);
    f.c.sourcePump.flush(); await settle();
    assert.equal(attempts(affected.text).length, 4, 'successful unchanged work must stop retrying');
    assert.equal(attempts(sibling.text).length, 1);
  });
}


test('general native recovery: loss without useful work closes the route and waits for actual demand before acquisition', async () => {
  const clock = new Clock(), first = new Peer(), next = new Peer();
  let acquisitions = 0;
  const f = fixture({ provider: { clock,
    tryShared: async () => ++acquisitions === 1 ? first : next,
    acquireOwned: async () => { throw new Error('fixture expects the shared route to return'); },
  } });
  await f.c.start();
  assert.equal(acquisitions, 1);
  first.end('lost'); await settle();
  assert.equal(first.closes, 1, 'absence of card interest must not postpone connection cleanup');
  assert.equal(acquisitions, 1, 'an enabled but idle client has no useful card work to recover');
  await clock.advance(120000);
  assert.equal(acquisitions, 1, 'elapsed time without useful demand cannot start failure recovery');
  const input = { key: 'first-useful-after-loss', version: 1, text: 'const useful = 1;', complete: true };
  assert.equal(f.c.sourceWork.observe(input), true);
  f.c.sourcePump.flush(); await settle();
  assert.equal(acquisitions, 2, 'the first useful recovery is immediate even after an idle interval');
  const index = next.calls.findIndex(call => call.request.op === 'highlight');
  assert.equal(index >= 0, true);
  assert.equal(next.calls[index]!.request.sources[0].text, input.text);
  next.answerSource(index);
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.status(input.key)!.exact, true);
});


for (const observation of ['equal alias', 'changed input'] as const) {
  test(`general native recovery: evicted ${observation} preserves the remaining failure cooldown without delaying admitted text`, async () => {
    const clock = new Clock(), peer = new Peer();
    const f = fixture({ provider: { clock, tryShared: async () => peer,
      acquireOwned: async () => { throw new Error('fixture must keep its functioning shared route'); } },
      source: { retention: { maxBytes: 64 * 1024 } },
    });
    await f.c.start();
    const execution = f.c.cardSource;
    assert.ok(execution instanceof SourceExecution);
    const input = { key: 'evicted-retry', version: 1, text: 'const current = 1;', complete: true };
    assert.equal(f.c.sourceWork.observe(input), true); f.c.sourcePump.flush();
    peer.fault(1, 'busy');
    assert.equal(await f.c.whenSettled(), true);
    await clock.advance(1000);
    const funding = execution.geometryFunding()!;
    const pressure = funding.grant(funding.budget.limit);
    assert.equal(pressure !== undefined, true, 'bounded public funding must actually evict the unpinned input');
    assert.equal(f.c.sourceWork.borrowSource(input.key), undefined);
    pressure!.close();
    assert.equal(execution.retryEvicted(input.key), true);
    const latest = { ...input, version: 2, text: observation === 'equal alias' ? input.text : 'const changed = 2;' };
    assert.equal(f.c.sourceWork.observe(latest), true);
    assert.equal(f.c.sourceWork.borrowSource(input.key)!.text, latest.text, 'latest input is admitted before the native-color opportunity');
    f.c.sourcePump.flush(); await settle();
    const sources = () => peer.calls.filter(call => call.request.op === 'highlight');
    assert.equal(sources().length, 1, 'eviction or readmission cannot erase the unexpired failure cooldown');
    await clock.advance(58999);
    assert.equal(sources().length, 1);
    await clock.advance(1);
    assert.equal(sources().length, 2, 'readmission must preserve the original deadline, not start another whole minute');
    const retry = sources()[1]!;
    assert.equal(retry.request.sources[0].text, latest.text);
    assert.equal(retry.request.sources[0].source_version, latest.version);
    peer.answerSource(peer.calls.indexOf(retry));
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.sourceWork.status(input.key)!.exact, true);
    assert.equal(peer.closes, 0);
  });
}

for (const missing of [false, true]) {
  test(`general native recovery: unavailable STYLE-only ${missing ? 'miss reconnects' : 'cache hit publishes locally'} without reparsing SOURCE`, async () => {
    const clock = new Clock(), first = new Peer(), next = new Peer();
    let acquisitions = 0;
    const f = fixture({ onChange: undefined, provider: {
      clock,
      tryShared: async () => { acquisitions++; return acquisitions === 1 ? first : next; },
      acquireOwned: async () => { throw new Error('fixture owned provider unavailable'); },
    } });
    const input = { key: 'retained-style-only', version: 1, text: 'const retained = 1;', complete: true };
    const initial = compactSelection(1, 'retained-style', 'A');
    await f.c.start();
    assert.equal(f.c.cardSource.setStyleSelection(initial), true);
    assert.equal(f.c.sourceWork.observe(input), true); f.c.sourcePump.flush();
    const source = first.calls.findIndex(call => call.request.op === 'highlight');
    assert.equal(source >= 0, true); first.answerSource(source); await settle();
    const style = first.calls.findIndex(call => call.request.op === 'styles.resolve');
    assert.equal(style >= 0, true); first.answerStyle(style);
    assert.equal(await f.c.whenSettled(), true);
    const generation = f.c.sourceWork.borrowSource(input.key)!.generation;
    assert.equal(f.c.sourceWork.displayBasis(input.key)!.palette, initial.palette);
    first.end('uncertain'); await settle(); await settle();
    assert.equal(first.closes, 1, 'idle connection cleanup does not depend on presentation callbacks');
    assert.equal(acquisitions, 1, 'satisfied retained source and styles do not sustain failure acquisition');
    const selection = compactSelection(2, 'retained-style', missing ? 'B' : 'A');
    assert.equal(f.c.cardSource.setStyleSelection(selection), true);
    f.c.sourcePump.flush(); await settle();
    if (missing) {
      if (!next.calls.some(call => call.request.op === 'styles.resolve')) {
        assert.equal(clock.timers.size > 0, true, 'actual missing styles over retained scopes need an automatic useful recovery opportunity');
        const at = Math.min(...[...clock.timers.values()].map(timer => timer.at));
        await clock.advance(Math.max(0, at - clock.now())); await settle();
      }
      const resolve = next.calls.findIndex(call => call.request.op === 'styles.resolve');
      assert.equal(resolve >= 0, true, 'STYLE-only demand reconnects without another observation, terminal callback or presenter');
      next.answerStyle(resolve);
    } else {
      assert.equal(f.c.sourceWork.displayBasis(input.key)!.palette, selection.palette, 'cached expressions publish the changed local bindings while disconnected');
      await clock.advance(180000);
      assert.equal(acquisitions, 1, 'lack of a ready provider alone cannot manufacture missing work');
      assert.equal(next.calls.length, 0);
    }
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.sourceWork.borrowSource(input.key)!.generation, generation);
    assert.equal(f.c.sourceWork.displayBasis(input.key)!.palette, selection.palette);
    assert.equal(first.calls.filter(call => call.request.op === 'highlight').length, 1);
    assert.equal(next.calls.filter(call => call.request.op === 'highlight').length, 0, 'reconnection reuses complete parsed scopes');
    assert.equal(next.calls.filter(call => call.request.op === 'styles.resolve').length, missing ? 1 : 0);
    const calls = first.calls.length + next.calls.length, stats = f.c.sourceStatistics.stats();
    for (let frame = 0; frame < 8; frame++) {
      f.c.sourcePump.flush(); f.c.sourceWork.status(input.key); f.c.sourceWork.workStatus(input.key);
      assert.equal(await f.c.whenSettled(), true);
    }
    const warm = f.c.sourceStatistics.stats();
    assert.equal(first.calls.length + next.calls.length, calls);
    assert.equal(warm.styleContextVisits, stats.styleContextVisits, 'warm reads/visits do not repeat the missing-style derivation');
    assert.equal(warm.preparedBytes, stats.preparedBytes);
    assert.equal(warm.decodedBytes, stats.decodedBytes);
  });
}

for (const [failure, code, execution] of [
  ['invalid STYLE body', undefined, undefined],
  ['busy', 'busy', 'not_started'],
  ['queue_expired', 'queue_expired', 'not_started'],
  ['data_limit (started)', 'data_limit', 'started'],
  ['data_limit (not_started)', 'data_limit', 'not_started'],
] as const) {
  const retryable = failure !== 'data_limit (not_started)';
  test(retryable ? `general native recovery: coalesced ${failure} keeps the actual failure deadline across a late owner visit and local rebinding`
    : 'general native recovery: coalesced preflight data_limit waits for changed rules without a timed retry', async () => {
    const clock = new Clock(), peer = new Peer(); let acquisitions = 0;
    const f = fixture({ provider: {
      clock,
      tryShared: async () => { acquisitions++; return peer; },
      acquireOwned: async () => { throw new Error('fixture owned provider unavailable'); },
    } });
    await f.c.start();
    const selection = compactSelection(1, 'coalesced-retry', 'same-rules');
    assert.equal(f.c.cardSource.setStyleSelection(selection), true);
    const inputs = ['older', 'newer'].map(key => ({ key, version: 1, text: `const ${key} = 1;`, complete: true }));
    const preparations = inputs.map(input => ({ keys: new Set([input.key]), prepare() { f.c.sourceWork.observe(input); } }));
    const groups = preparations.map(preparation => {
      const group = f.c.cardSource.registerPreparation(preparation);
      assert.equal(group !== undefined, true); f.c.cardSource.queuePreparation(group!); return group!;
    });
    f.c.sourcePump.flush(); await settle();
    const sources = peer.calls.map((call, index) => ({ call, index })).filter(({ call }) => call.request.op === 'highlight');
    assert.equal(sources.length, 2);
    for (const { index } of sources) peer.answerSource(index);
    await settle();
    const styles = () => peer.calls.map((call, index) => ({ call, index })).filter(({ call }) => call.request.op === 'styles.resolve');
    assert.equal(styles().length, 1, 'overlapping missing contexts use one actual held STYLE request');
    const generations = inputs.map(input => f.c.sourceWork.borrowSource(input.key)!.generation);
    f.c.cardSource.pausePreparation(groups[0]!);
    const answerFailure = (index: number) => {
      const call = peer.calls[index]!;
      if (failure === 'invalid STYLE body') call.resolve({ v: 4, ticket: call.request.ticket, instance: 'instance', assets: 'assets', status: 'ok', body: { kind: 'invalid' } });
      else peer.fault(index, code!, execution);
    };
    await clock.advance(5000);
    answerFailure(styles()[0]!.index); await settle();
    assert.equal(await f.c.whenSettled(), true, 'a future retry opportunity is not held physical work');
    for (const input of inputs) {
      assert.equal(f.c.sourceWork.status(input.key)!.exact, true);
      assert.equal(f.c.sourceWork.workStatus(input.key).execution, 'acknowledged', 'STYLE failure does not corrupt SOURCE acknowledgement');
    }
    await clock.advance(30000);
    const rebound = compactSelection(2, 'coalesced-retry', 'same-rules');
    assert.equal(f.c.cardSource.setStyleSelection(rebound), true);
    f.c.cardSource.queuePreparation(groups[0]!, true); f.c.sourcePump.flush(); await settle();
    assert.equal(styles().length, 1, 'late coalescer observation and local bindings cannot bypass the shared generic deadline');
    await clock.advance(29999); f.c.sourcePump.flush(); await settle();
    assert.equal(styles().length, 1);
    assert.equal(peer.closes, 0); assert.equal(acquisitions, 1);
    if (!retryable) {
      await clock.advance(180001); f.c.sourcePump.flush(); await settle();
      assert.equal(styles().length, 1, 'a fixed preflight refusal does not become a periodic resource-pressure retry');
      assert.equal(peer.closes, 0); assert.equal(acquisitions, 1);
      assert.equal(f.c.cardSource.setStyleSelection(compactSelection(3, 'coalesced-retry', 'changed-rules')), true);
      f.c.sourcePump.flush(); await settle();
      assert.equal(styles().length, 2, 'a genuinely different generic input can be resolved after the preflight refusal');
      peer.answerStyle(styles()[1]!.index);
      assert.equal(await f.c.whenSettled(), true);
      assert.equal(peer.calls.filter(call => call.request.op === 'highlight').length, 2);
      assert.equal(preparations.every(preparation => preparation.keys.size === 1), true);
      return;
    }
    await clock.advance(1); await settle();
    assert.equal(styles().length, 2, 'all owners share sixty seconds from the actual failure, not from their later visit');
    assert.equal(peer.calls.filter(call => call.request.op === 'highlight').length, 2, 'STYLE retry never reparses either source');
    assert.equal(peer.closes, 0); assert.equal(acquisitions, 1);
    for (let attempt = 2; attempt <= 3; attempt++) {
      answerFailure(styles()[attempt - 1]!.index);
      assert.equal(await f.c.whenSettled(), true);
      await clock.advance(59999);
      assert.equal(styles().length, attempt, 'a repeated shared failure cannot resend early');
      await clock.advance(1);
      assert.equal(styles().length, attempt + 1, 'useful shared STYLE retries remain available after repeated failure');
    }
    assert.equal(peer.closes, 0); assert.equal(acquisitions, 1);
    peer.answerStyle(styles()[3]!.index);
    assert.equal(await f.c.whenSettled(), true);
    for (let index = 0; index < inputs.length; index++) {
      assert.equal(f.c.cardSource.groupPresentation(groups[index]!)!.palette, rebound.palette, 'both owners publish the recovered latest binding without another cooldown');
      assert.equal(f.c.sourceWork.borrowSource(inputs[index]!.key)!.generation, generations[index]);
    }
    const calls = peer.calls.length;
    await clock.advance(180000);
    for (let frame = 0; frame < 8; frame++) { f.c.sourcePump.flush(); assert.equal(await f.c.whenSettled(), true); }
    assert.equal(peer.calls.length, calls, 'successful shared resolution ends the repeating opportunity');
    assert.equal(preparations.every(preparation => preparation.keys.size === 1), true, 'weak preparations stay strongly owned through recovered publication');
  });
}

for (const stranded of [false, true]) {
  test(`general native recovery: ${stranded ? 'unaddressable' : 'known live'} stream capacity ${stranded ? 'recovers after peers settle' : 'waits for its ordinary close without retiring the route'}`, async () => {
    class OneLeasePeer extends Peer {
      override answerMetadata(index: number) {
        const reply = descriptor(this.calls[index]!.request.ticket);
        reply.body.limits.leases_per_route = 1;
        this.calls[index]!.resolve(reply);
      }
    }
    const clock = new Clock(), first = new OneLeasePeer(), next = new OneLeasePeer(); let acquisitions = 0;
    const f = fixture({ onChange: undefined, provider: {
      clock,
      tryShared: async () => { acquisitions++; return acquisitions === 1 ? first : next; },
      acquireOwned: async () => { throw new Error('fixture owned provider unavailable'); },
    } });
    function answerOpen(peer: Peer, index: number) {
      const call = peer.calls[index]!, r = call.request, s = r.sources[0], bytes = Buffer.byteLength(s.text);
      assert.equal(r.op, 'stream.open');
      call.resolve({ v: 4, ticket: r.ticket, instance: 'instance', assets: 'assets', status: 'ok', body: {
        kind: 'source', vocabulary: descriptor(r.ticket).body.vocabulary.fingerprint, sources: [{
          key: s.key, generation: s.generation, source_version: s.source_version,
          revision: 1, replace_from: 0, source_bytes: bytes, committed_bytes: 0, complete: false,
          lease: `capacity-lease-${index}`, contexts: [[0, 1]], runs: [bytes, 1],
          counters: { committed_line_calls: 0, committed_line_bytes: 0, tail_calls: 1, tail_bytes: bytes },
        }] } });
    }
    await f.c.start();
    assert.equal(f.c.snapshot().provider.description!.limits.leases_per_route, 1, 'protocol-legal lower-cap fixture, not a native-default claim');
    const initial = { key: 'first-stream', version: 1, text: 'echo first', language: 'bash', complete: false };
    const finite = { key: 'finite-peer', version: 1, text: 'const finite = 1;', complete: true };
    const waiting = { key: 'waiting-stream', version: 1, text: 'echo waiting', language: 'bash', complete: false };
    assert.equal(f.c.sourceWork.observe(initial), true); f.c.sourcePump.flush();
    const open = first.calls.findIndex(call => call.request.op === 'stream.open'); assert.equal(open >= 0, true);
    assert.equal(f.c.sourceWork.observe(finite), true); f.c.sourcePump.flush();
    const held = first.calls.findIndex(call => call.request.op === 'highlight'); assert.equal(held >= 0, true);
    if (stranded) first.calls[open]!.resolve({ v: 4, ticket: first.calls[open]!.request.ticket, instance: 'instance', assets: 'assets', status: 'ok', body: { kind: 'invalid' } });
    else answerOpen(first, open);
    await settle();
    assert.equal(f.c.sourceStatistics.stats().remoteLeases, 1);
    assert.equal(f.c.sourceStatistics.stats().unsettledJobs, 1, 'finite peer is still physically held');
    if (!stranded) { assert.equal(f.c.sourceWork.observe(waiting), true); f.c.sourcePump.flush(); }
    await clock.advance(60000);
    assert.equal(first.closes, 0, 'no cleanup escalation may abort an in-flight finite SOURCE peer');
    assert.equal(acquisitions, 1); assert.equal(first.calls[held]!.options?.signal?.aborted, false);
    first.answerSource(held); await settle(); await settle();
    assert.equal(f.c.sourceWork.status(finite.key)!.exact, true, 'the unrelated finite reply must remain usable');
    if (!stranded) {
      await clock.advance(180000); f.c.sourcePump.flush(); await settle();
      assert.equal(first.closes, 0, 'known stream holders are normal finite-capacity contention, not all-unaddressable debt');
      assert.equal(acquisitions, 1);
      f.c.cardSource.remove(initial.key); f.c.sourcePump.flush(); await settle();
      const close = first.calls.findIndex(call => call.request.op === 'stream.close'); assert.equal(close >= 0, true);
      assert.equal(first.closes, 0, 'an addressable queued close must be allowed to settle normally');
      first.calls[close]!.resolve({ v: 4, ticket: first.calls[close]!.request.ticket, instance: 'instance', assets: 'assets', status: 'ok', body: { kind: 'closed' } });
      await settle();
      const admitted = first.calls.findIndex((call, index) => index > open && call.request.op === 'stream.open');
      assert.equal(admitted >= 0, true); answerOpen(first, admitted);
    } else {
      if (!next.calls.some(call => call.request.op === 'stream.open') && clock.timers.size > 0) {
        const at = Math.min(...[...clock.timers.values()].map(timer => timer.at));
        await clock.advance(Math.max(0, at - clock.now())); await settle();
      }
      const admitted = next.calls.findIndex(call => call.request.op === 'stream.open');
      assert.equal(admitted >= 0, true, 'fully unaddressable exhausted quota must get ordinary useful recovery, not a credit wait with no producer');
      assert.equal(first.closes, 1); assert.equal(acquisitions, 2);
      for (let index = 0; index < next.calls.length; index++) if (next.calls[index]!.request.op === 'stream.open') answerOpen(next, index);
      assert.equal(f.c.sourceWork.workStatus(initial.key).fallbackEligible, false, 'namespace retirement does not erase earlier shared uncertainty');
      assert.equal(next.calls.filter(call => call.request.op === 'highlight').length, 0, 'complete peer scopes need no reparse after cleanup');
    }
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.sourceWork.status(stranded ? initial.key : waiting.key)!.exact, true);
    assert.equal(f.c.sourceWork.status(finite.key)!.exact, true);
    if (stranded) assert.equal(f.c.sourceWork.workStatus(initial.key).fallbackEligible, false);
    else { assert.equal(first.closes, 0); assert.equal(acquisitions, 1); }
  });
}

for (const execution of ['not_started', 'started'] as const) {
  test(`worker availability: validated SOURCE ${execution} retires only its connection and recovers useful work`, async () => {
    const clock = new Clock(), peer = new Peer(), replacement = new Peer(), otherPeer = new Peer();
    let acquisitions = 0;
    const reported: unknown[] = [];
    const f = fixture({ provider: { clock, tryShared: async () => ++acquisitions === 1 ? peer : replacement, acquireOwned: async () => new Peer() },
      diagnostic: (level, _area, _explanation, fields) => { if (level === 'ERROR' && fields?.code === 'worker_gone') reported.push(fields.execution); } }, new Store(), peer);
    const other = fixture({}, new Store(), otherPeer);
    await f.c.start(); await other.c.start();
    const input = { key: 'failed-worker-source', version: 1, text: 'fn affected() {}', language: 'rust', complete: true };
    other.c.sourceWork.observe({ ...input, key: 'independent-worker-source', text: 'fn independent() {}' }); other.c.sourcePump.flush();
    const otherIndex = otherPeer.calls.findIndex(call => call.request.op === 'highlight');
    assert.equal(otherIndex >= 0, true);
    f.c.sourceWork.observe(input); f.c.sourcePump.flush();
    const index = peer.calls.findIndex(call => call.request.op === 'highlight'); assert.equal(index >= 0, true);
    peer.fault(index, 'worker_gone', execution); await settle();
    assert.equal(reported.includes(execution), true, 'preserve the actual typed error and execution diagnostic');
    assert.equal(otherPeer.closes, 0); assert.equal(otherPeer.calls[otherIndex]!.options?.signal?.aborted, false);
    assert.equal(peer.closes, 1, 'validated worker unavailability retires our route even without a transport-end notice');
    await clock.advance(60000);
    assert.equal(acquisitions, 2);
    const retried = replacement.calls.findIndex(call => call.request.op === 'highlight'); assert.equal(retried >= 0, true);
    assert.equal(otherPeer.closes, 0); assert.equal(otherPeer.calls[otherIndex]!.options?.signal?.aborted, false);
    otherPeer.answerSource(otherIndex); replacement.answerSource(retried);
    assert.equal(await other.c.whenSettled(), true); assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.sourceWork.status(input.key)!.exact, true);
    if (execution === 'started') assert.equal(f.c.sourceLifecycle.workStatus(input.key).execution, 'unknown', 'native recovery cannot erase prior shared execution uncertainty');
    const calls = replacement.calls.length;
    await clock.advance(120000); f.c.sourcePump.flush(); assert.equal(await f.c.whenSettled(), true);
    assert.equal(replacement.calls.length, calls); assert.equal(acquisitions, 2); assert.equal(otherPeer.closes, 0);
  });

  test(`worker availability: validated STYLE ${execution} recovers missing styles without SOURCE replay`, async () => {
    const clock = new Clock(), peer = new Peer(), replacement = new Peer(); let acquisitions = 0;
    const f = fixture({ provider: { clock, tryShared: async () => ++acquisitions === 1 ? peer : replacement, acquireOwned: async () => new Peer() } }, new Store(), peer);
    await f.c.start();
    const input = { key: 'failed-worker-style', version: 1, text: 'fn styled() {}', language: 'rust', complete: true };
    const preparation = { keys: new Set([input.key]), prepare() { f.c.sourceWork.observe(input); }, needsRefresh: () => false, acceptsSelection: () => true };
    const group = f.c.cardSource.registerPreparation(preparation)!;
    f.c.cardSource.queuePreparation(group); f.c.sourcePump.flush();
    const source = peer.calls.findIndex(call => call.request.op === 'highlight'); assert.equal(source >= 0, true);
    peer.answerSource(source); assert.equal(await f.c.whenSettled(), true);
    const generation = f.c.sourceWork.borrowSource(input.key)!.generation;
    const selected = compactSelection(1); f.c.cardSource.setStyleSelection(selected); f.c.sourcePump.flush();
    const style = peer.calls.findIndex(call => call.request.op === 'styles.resolve'); assert.equal(style >= 0, true);
    peer.fault(style, 'worker_gone', execution); await settle();
    assert.equal(peer.closes, 1, 'STYLE worker failure has provider availability authority but no SOURCE outcome authority');
    await clock.advance(60000); assert.equal(acquisitions, 2);
    assert.equal(replacement.calls.filter(call => call.request.op === 'highlight' || call.request.op.startsWith('stream.')).length, 0);
    const retry = replacement.calls.findIndex(call => call.request.op === 'styles.resolve'); assert.equal(retry >= 0, true);
    replacement.answerStyle(retry); assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.cardSource.groupPresentation(group)!.palette, selected.palette);
    assert.equal(f.c.sourceWork.borrowSource(input.key)!.generation, generation);
    assert.equal(f.c.sourceWork.status(input.key)!.exact, true);
    const calls = replacement.calls.length;
    await clock.advance(120000); f.c.sourcePump.flush(); assert.equal(await f.c.whenSettled(), true);
    assert.equal(replacement.calls.length, calls); assert.equal(acquisitions, 2);
    assert.equal(preparation.keys.has(input.key), true);
  });

  test(`worker availability: validated CLOSE ${execution} retires an unusable idle route without useless reacquisition`, async () => {
    const clock = new Clock(), peer = new Peer(); let acquisitions = 0;
    const f = fixture({ provider: { clock, tryShared: async () => { acquisitions++; return peer; }, acquireOwned: async () => new Peer() } }, new Store(), peer);
    await f.c.start();
    const input = { key: 'failed-worker-close', version: 1, text: 'echo x', language: 'bash', complete: false };
    f.c.sourceWork.observe(input); f.c.sourcePump.flush();
    const open = peer.calls.findIndex(call => call.request.op === 'stream.open'); assert.equal(open >= 0, true);
    const r = peer.calls[open]!.request, source = r.sources[0], bytes = Buffer.byteLength(source.text);
    peer.calls[open]!.resolve({ v: 4, ticket: r.ticket, instance: 'instance', assets: 'assets', status: 'ok', body: {
      kind: 'source', vocabulary: descriptor(r.ticket).body.vocabulary.fingerprint, sources: [{ key: source.key, generation: source.generation,
        source_version: source.source_version, revision: 1, replace_from: 0, source_bytes: bytes, committed_bytes: 0, complete: false,
        lease: 'failed-worker-close-lease', contexts: [[0, 1]], runs: [bytes, 1],
        counters: { committed_line_calls: 0, committed_line_bytes: 0, tail_calls: 1, tail_bytes: bytes } }] } });
    assert.equal(await f.c.whenSettled(), true);
    f.c.cardSource.remove(input.key); f.c.sourcePump.flush();
    const close = peer.calls.findIndex(call => call.request.op === 'stream.close'); assert.equal(close >= 0, true);
    peer.fault(close, 'worker_gone', execution); await settle();
    assert.equal(peer.closes, 1, 'connection cleanup does not require surviving card demand');
    assert.equal(await f.c.whenSettled(), true);
    await clock.advance(120000); assert.equal(await f.c.whenSettled(), true);
    assert.equal(acquisitions, 1, 'no removed card can cause automatic replacement acquisition');
    assert.equal(f.c.sourceWork.status(input.key), undefined);
    assert.equal(f.c.sourceStatistics.stats().globalUnsettledJobs, 0);
  });
}

for (const rejection of ['uncorrelated native fault', 'local message'] as const) {
  test(`worker availability: ${rejection} cannot retire a functioning provider`, async () => {
    const peer = new Peer(), f = fixture({}, new Store(), peer); await f.c.start();
    const input = { key: 'non-authoritative-worker-fault', version: 1, text: 'fn safe() {}', complete: true };
    f.c.sourceWork.observe(input); f.c.sourcePump.flush();
    const index = peer.calls.findIndex(call => call.request.op === 'highlight'); assert.equal(index >= 0, true);
    if (rejection === 'local message') peer.calls[index]!.reject(new Error('worker_gone'));
    else peer.calls[index]!.resolve({ v: 4, ticket: 'wrong-ticket', instance: 'instance', assets: 'assets', status: 'error', error: { code: 'worker_gone', execution: 'started' } });
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(peer.closes, 0); assert.equal(f.c.snapshot().provider.availability, 'ready');
    assert.equal(f.c.sourceLifecycle.workStatus(input.key).fallbackEligible, false);
  });
}

test('worker availability: a delayed fault from a deliberately stopped generation cannot retire its replacement', async () => {
  class DelayedPeer extends Peer {
    override close() { this.closes++; this.end('closed'); return this.exit; }
  }
  const peer = new DelayedPeer(), replacement = new Peer(); let acquisitions = 0;
  const f = fixture({ provider: { tryShared: async () => ++acquisitions === 1 ? peer : replacement, acquireOwned: async () => new Peer() } }, new Store(), peer);
  await f.c.start();
  const input = { key: 'old-worker-fault', version: 1, text: 'fn resumed() {}', complete: true };
  f.c.sourceWork.observe(input); f.c.sourcePump.flush();
  const old = peer.calls.findIndex(call => call.request.op === 'highlight'); assert.equal(old >= 0, true);
  const waiting = f.c.whenSettled(); f.c.suspend(); assert.equal(await waiting, false);
  await f.c.resume(); const generation = f.c.snapshot().provider.generation;
  assert.equal(f.c.snapshot().provider.availability, 'ready'); assert.equal(acquisitions, 2);
  peer.fault(old, 'worker_gone', 'started'); await settle();
  assert.equal(replacement.closes, 0); assert.equal(f.c.snapshot().provider.generation, generation);
  f.c.sourceWork.observe(input); f.c.sourcePump.flush();
  for (const [index, call] of replacement.calls.entries()) if (call.request.op === 'highlight') replacement.answerSource(index);
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(replacement.closes, 0); assert.equal(acquisitions, 2);
});

test('a real prepared Pi card retains native acquisition interest after startup failed before its first SOURCE', async () => {
  initTheme('system', false);
  const theme = getThemeByName('system')!, paletteInputs = new PaletteInputOwner(), clock = new Clock(); setThemeInstance(theme);
  let available = false, cards: CardSources<object> | undefined, classifications = 0, sharedAttempts = 0;
  const f = fixture({ provider: { clock,
    async tryShared() { sharedAttempts++; return available ? f.peer : undefined; },
    async acquireOwned() { throw new Error('fixture owned provider unavailable'); } },
    initialTheme: { kind: 'pi', variant: 'dark' },
    onChange() { if (cards) cards.metadataChanged(paletteInputs.palette(theme, f.c.snapshot().effective!)); },
    onSourceChange(keys, groups) { cards?.sourceChanged(keys, groups); }
  });
  try {
    await f.c.start();
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.snapshot().provider.availability, 'unavailable');
    const palette = paletteInputs.palette(theme, f.c.snapshot().effective!), owner = {};
    const currentCards = cards = new CardSources(f.c, {
      preparePaletteInput: (selection, revision, mode, funding, usePiFallback) => paletteInputs.prepare(theme, selection, revision, mode, funding, usePiFallback),
      classify(text) { classifications++; return highlightCode(text, 'typescript'); },
      invalidate() {}, requestRender() {}
    });
    const text = 'const firstUsefulCard = 1;';
    const reader = fileToolReaderFixture({ name: 'write', args: { path: 'first.ts', content: text }, result: {} });
    const input = { kind: 'file' as const, reader, diagnostics: reader.diagnostics('full'),
      revision: 1, sourceRevision: 1, serviceRevision: 1, palette, mode: 'truecolor' as const };
    assert.equal(cards.updateDisplay(owner, input), true); cards.useful(owner, input.revision);
    assert.equal(await f.c.whenSettled(), true);
    assert.ok(classifications > 0, 'the existing real Pi classifier prepared the first useful card');
    const key = cards.identities(owner)[0]?.key;
    assert.ok(key);
    const readPaint = () => {
      const ranges: { from: number; to: number; ansi: string }[] = [];
      let origin: 'owned' | 'pi' | undefined;
      assert.ok(currentCards.visit(owner, (display, paint) => {
        assert.equal(display.kind, 'file');
        assert.ok(display.rows.some(row => row.region?.text === text));
        origin = paint.origin;
        assert.equal(paint.ranges(key)?.((from, to, style) => ranges.push({ from, to, ansi: style.open })), true);
      }));
      return { origin, ranges };
    };
    const nativeInk = '38;2;17;42;73m', piPaint = readPaint();
    assert.equal(piPaint.origin, 'pi');
    assert.ok(piPaint.ranges.some(({ to, from }) => to > from));
    assert.ok(piPaint.ranges.every(({ ansi }) => !ansi.includes(nativeInk)), 'the native control color is absent from the real Pi fallback');
    assert.equal(f.c.sourceStatistics.stats().sourceRecords, 1, 'useful preparation admits native input before readiness');
    const retained = f.c.sourceWork.borrowSource(key);
    assert.ok(retained); assert.equal(retained.text, text);
    assert.equal(f.c.sourceWork.status(key)?.acknowledgedVersion, undefined, 'admission is not native execution');
    assert.equal(f.c.sourceWork.workStatus(key).fallbackEligible, true, 'never-ready input does not veto the eligible Pi path');
    assert.equal(f.peer.calls.length, 0);
    const before = sharedAttempts;
    available = true;
    assert.ok(clock.timers.size > 0, 'admitted native demand survives the real Pi preparation without an executed SOURCE');
    const at = Math.min(...[...clock.timers.values()].map(timer => timer.at));
    assert.equal(Number.isFinite(at), true); await clock.advance(Math.max(0, at - clock.now())); await settle();
    assert.ok(sharedAttempts > before);
    const sources = f.peer.calls.filter(call => call.request.op === 'highlight');
    assert.equal(sources.length, 1, 'the same actual card, without terminal callbacks or text changes, reacquires SOURCE');
    const [source] = sources, submitted = source.request.sources;
    assert.equal(submitted.length, 1);
    assert.equal(submitted[0].text, text); assert.equal(submitted[0].source_version, retained.version);
    f.peer.answerSource(f.peer.calls.indexOf(source)); await settle();
    const style = f.peer.calls.find(call => call.request.op === 'styles.resolve'); assert.ok(style);
    const request = style.request;
    assert.equal(Object.hasOwn(request, 'text'), false); assert.equal(Object.hasOwn(request, 'sources'), false);
    style.resolve({ v: 4, ticket: request.ticket, instance: 'instance', assets: 'assets', status: 'ok', body: {
      kind: 'styles', vocabulary: request.vocabulary, rules: fingerprintRules(request.rules),
      styles: [{ foreground: { kind: 'rgb', r: 17, g: 42, b: 73 }, background: { kind: 'inherit' }, attributes: 0, attribute_mask: 0 }],
      indices: request.contexts.map(() => 1),
    } });
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.sourceWork.status(key)?.exact, true);
    assert.equal(f.c.sourceWork.status(key)?.acknowledgedVersion, retained.version);
    assert.equal(cards.identities(owner)[0]?.key, key);
    const recovered = readPaint();
    assert.deepEqual(recovered.ranges.map(({ from, to, ansi }) => [from, to, ansi.includes(nativeInk)]),
      [[0, Buffer.byteLength(text), true]], 'the same card publishes the compiled native range, not retained Pi paint');
    const calls = f.peer.calls.length, classified = classifications;
    cards.useful(owner, input.revision); await settle();
    assert.deepEqual(readPaint(), recovered);
    assert.equal(f.peer.calls.length, calls); assert.equal(classifications, classified);
  } finally { cards?.dispose(); paletteInputs.dispose(); }
});

for (const withdrawn of [false, true]) test(`general native recovery: late exit of an unpublished owned candidate ${withdrawn ? 'does not acquire for withdrawn work' : 'wakes useful work without a generation receipt'}`, async () => {
  const clock = new Clock(), rejected = new Peer(), replacement = new Peer(), exit = deferred<void>();
  rejected.holdMetadata = true; rejected.exit = exit.promise;
  let acquisitions = 0;
  const f = fixture({ provider: { clock, tryShared: async () => undefined,
    acquireOwned: async () => ++acquisitions === 1 ? rejected : replacement } });
  try {
    const startup = f.c.start(); await settle();
    assert.equal(acquisitions, 1); assert.equal(rejected.calls[0]?.request.op, 'describe');
    await clock.advance(PROVIDER_LIMITS.controlMs);
    assert.equal(rejected.closes, 1, 'failed negotiation must begin actual cleanup');
    await clock.advance(PROVIDER_LIMITS.closeMs); await startup;
    assert.equal(f.c.snapshot().provider.availability, 'unavailable');
    assert.equal(f.c.snapshot().provider.reason, 'unproved_exit');
    assert.equal(f.c.snapshot().provider.description, undefined, 'the old candidate was never published');
    const input = { key: 'after-unpublished-exit', version: 1, text: 'const useful = 1;', complete: true };
    assert.equal(f.c.sourceWork.observe(input), true); f.c.sourcePump.flush(); await settle();
    await clock.advance(60000);
    assert.equal(acquisitions, 1, 'a bounded close timeout and elapsed recovery time are not actual exit');
    assert.equal(replacement.calls.length, 0);
    assert.equal(clock.timers.size, 0, 'cleanup-blocked work waits for actual completion, not a timer chain');
    if (withdrawn) f.c.cardSource.remove(input.key);
    exit.resolve(); await settle(); await settle();
    assert.equal(acquisitions, withdrawn ? 1 : 2,
      'actual unpublished cleanup must wake useful reconciliation, not blindly start an acquisition');
    if (withdrawn) {
      assert.equal(await f.c.whenSettled(), true);
      await clock.advance(120000);
      assert.equal(acquisitions, 1); assert.equal(replacement.calls.length, 0);
    } else {
      const source = replacement.calls.findIndex(call => call.request.op === 'highlight');
      assert.ok(source >= 0, 'no published-generation receipt, input update or UI refresh drives this recovery');
      assert.equal(replacement.calls[source]!.request.sources[0].text, input.text);
      replacement.answerSource(source);
      assert.equal(await f.c.whenSettled(), true);
      assert.equal(f.c.sourceWork.status(input.key)?.exact, true);
      const requests = replacement.calls.length;
      await clock.advance(120000); f.c.sourcePump.flush(); await settle();
      assert.equal(replacement.calls.length, requests, 'ready unchanged work stops recovery');
    }
  } finally { exit.resolve(); }
});

test('service recovery preserves its start interval across useful success and skips missed rounds', async () => {
  const clock = new Clock(), peers: Peer[] = [], sharedAt: number[] = [];
  const f = fixture({ provider: { clock, tryShared: async () => {
    const peer = new Peer(); peers.push(peer); sharedAt.push(clock.now()); return peer;
  }, acquireOwned: async () => { throw new Error('shared fixture must remain available'); } } });
  await f.c.start();
  assert.deepEqual(sharedAt, [0], 'initial selection is not a failure cycle');
  f.c.sourceWork.observe(demand(f.c, 'before-first-loss')); f.c.sourcePump.flush();
  assert.equal(peers[0]!.calls.at(-1)!.request.op, 'highlight');
  peers[0]!.end('lost'); await settle(); await settle();
  assert.deepEqual(sharedAt, [0, 0], 'first failure cycle can start immediately');
  f.c.cardSource.remove('before-first-loss');
  const successInput = { ...demand(f.c, 'successful-replacement'), text: 'const successful = 1;' };
  f.c.sourceWork.observe(successInput); f.c.sourcePump.flush();
  const successful = peers[1]!.calls.findIndex(call => call.request.op === 'highlight' && call.request.sources[0].text === successInput.text);
  assert.ok(successful >= 0);
  for (let index = 0; index < peers[1]!.calls.length; index++) {
    if (peers[1]!.calls[index]!.request.op === 'highlight') peers[1]!.answerSource(index);
  }
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.status('successful-replacement')?.exact, true, 'actual SOURCE succeeds before another loss');
  f.c.cardSource.remove('successful-replacement');
  await clock.advance(1000);
  f.c.sourceWork.observe(demand(f.c, 'next-independent-loss')); f.c.sourcePump.flush();
  assert.equal(peers[1]!.calls.at(-1)!.request.op, 'highlight');
  peers[1]!.end('lost'); await settle(); await settle();
  assert.deepEqual(sharedAt, [0, 0], 'useful success and a fresh key cannot reset the failure-cycle start interval');
  await clock.advance(58999);
  assert.deepEqual(sharedAt, [0, 0]);
  await clock.advance(1); await settle();
  assert.deepEqual(sharedAt, [0, 0, 60000]);
  assert.equal(peers[2]!.calls.at(-1)!.request.op, 'highlight');
  await clock.advance(1);
  peers[2]!.end('lost'); await settle(); await settle();
  assert.deepEqual(sharedAt, [0, 0, 60000]);
  await clock.advance(300000); await settle();
  assert.deepEqual(sharedAt, [0, 0, 60000, 360001], 'late timer delivery admits one cycle at actual time, not missed slots');
  await clock.advance(0);
  assert.equal(sharedAt.length, 4, 'there is no immediate catch-up cycle');
  const current = peers[3]!;
  assert.equal(current.calls.filter(call => call.request.op === 'highlight').length, 1);
  current.answerSource(current.calls.findIndex(call => call.request.op === 'highlight'));
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.status('next-independent-loss')?.exact, true);
  assert.equal(clock.timers.size, 0, 'no delayed useful work remains');
  await clock.advance(120000);
  assert.equal(sharedAt.length, 4);
});

test('service recovery retains its failure interval across ordinary terminal activation', async () => {
  const clock = new Clock(), peers: Peer[] = [], sharedAt: number[] = [];
  const f = fixture({ provider: { clock, tryShared: async () => {
    const peer = new Peer(); peers.push(peer); sharedAt.push(clock.now()); return peer;
  }, acquireOwned: async () => { throw new Error('shared fixture must remain available'); } } });
  await f.c.start();
  f.c.sourceWork.observe(demand(f.c, 'before-stop-loss')); f.c.sourcePump.flush();
  peers[0]!.end('lost'); await settle(); await settle();
  assert.deepEqual(sharedAt, [0, 0]);
  f.c.cardSource.remove('before-stop-loss');
  f.c.sourceWork.observe(demand(f.c, 'during-stop')); f.c.sourcePump.flush();
  assert.equal(peers[1]!.calls.at(-1)!.request.op, 'highlight');
  await clock.advance(1000);
  const waiting = f.c.whenSettled();
  f.c.suspend();
  assert.equal(await waiting, false);
  await clock.advance(1000);
  await f.c.resume(); await settle();
  assert.deepEqual(sharedAt, [0, 0, 2000], 'normal lifecycle activation is allowed independently of failure-cycle pacing');
  f.c.cardSource.remove('during-stop');
  f.c.sourceWork.observe(demand(f.c, 'after-stop-loss')); f.c.sourcePump.flush();
  assert.equal(peers[2]!.calls.at(-1)!.request.op, 'highlight');
  peers[2]!.end('lost'); await settle(); await settle();
  assert.deepEqual(sharedAt, [0, 0, 2000], 'successful ordinary activation must not erase the earlier failure deadline');
  await clock.advance(57999);
  assert.deepEqual(sharedAt, [0, 0, 2000]);
  await clock.advance(1); await settle();
  assert.deepEqual(sharedAt, [0, 0, 2000, 60000]);
  const current = peers[3]!;
  assert.equal(current.calls.filter(call => call.request.op === 'highlight').length, 1);
  current.answerSource(current.calls.findIndex(call => call.request.op === 'highlight'));
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.status('after-stop-loss')?.exact, true);
  assert.equal(clock.timers.size, 0);
});

test('service recovery outlives the former owned restart cap without useful success', async () => {
  const clock = new Clock(), peers: Peer[] = [], ownedAt: number[] = [];
  let shared = 0;
  const f = fixture({ provider: { clock, tryShared: async () => { shared++; return undefined; }, acquireOwned: async () => {
    const peer = new Peer(); peers.push(peer); ownedAt.push(clock.now()); return peer;
  } } });
  await f.c.start();
  assert.equal(shared, 1);
  assert.deepEqual(ownedAt, [0]);
  for (let loss = 0; loss < 4; loss++) {
    if (loss) await clock.advance(60000);
    const peer = peers[loss]!;
    assert.equal(f.c.sourceWork.observe({ key: 'persistent-owned-loss', version: loss + 1, text: `const wanted = ${loss};`, complete: true }), true);
    f.c.sourcePump.flush();
    assert.equal(peer.calls.some(call => call.request.op === 'highlight'), true, 'actual useful SOURCE precedes each independent loss');
    peer.end('lost'); await settle(); await settle();
    assert.equal(peer.closes, 1);
    assert.equal(ownedAt.length, loss + 2, 'each due useful cycle remains available without a lifetime restart stop');
    assert.equal(ownedAt.at(-1), clock.now());
    assert.equal(shared, 1, 'an owned-loss cycle keeps its existing owned-only selection strategy');
  }
  assert.deepEqual(ownedAt, [0, 0, 60000, 120000, 180000]);
  const current = peers.at(-1)!;
  assert.equal(current.calls.filter(call => call.request.op === 'highlight').length, 1);
  current.answerSource(current.calls.findIndex(call => call.request.op === 'highlight'));
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.status('persistent-owned-loss')?.exact, true);
  assert.equal(clock.timers.size, 0);
});

for (const failure of ['busy', 'invalid SOURCE body'] as const) {
  test(`SOURCE delay lifetime: effective Off resets ${failure} without deadline-only retention`, async () => {
    const clock = new Clock(), first = new Peer(), next = new Peer(); let acquisitions = 0;
    const f = fixture({ provider: { clock,
      tryShared: async () => ++acquisitions === 1 ? first : next,
      acquireOwned: async () => { throw new Error('shared fixture remains available'); } } });
    const input = { key: 'off-delay', version: 1, text: 'const current = 1;', complete: true };
    await f.c.start();
    assert.equal(f.c.sourceWork.observe(input), true); f.c.sourcePump.flush();
    const failed = first.calls.findIndex(call => call.request.op === 'highlight'); assert.ok(failed >= 0);
    if (failure === 'busy') first.fault(failed, 'busy');
    else {
      const reply = first.sourceReply(failed); reply.body.sources[0]!.runs = [0, 1];
      first.calls[failed]!.resolve(reply);
    }
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.sourceWork.workStatus(input.key).fallbackEligible, failure === 'busy');
    await clock.advance(1000);
    await f.c.setEnabled(false);
    assert.equal(first.closes, 1);
    assert.equal(clock.timers.size, 0, 'Off retains no delayed execution wake');
    assert.equal(f.c.sourceStatistics.stats().retention.retainedBytes, 0);
    assert.equal(f.c.sourceStatistics.stats().sourceRecords, failure === 'busy' ? 0 : 1,
      'only independent execution history may retain the source record');
    assert.equal(f.c.sourceWork.workStatus(input.key).fallbackEligible, failure === 'busy');
    await f.c.setEnabled(true);
    assert.equal(f.c.sourceWork.observe(input), true); f.c.sourcePump.flush(); await settle();
    assert.equal(clock.now(), 1000, 'no minute has elapsed across effective Off/On');
    assert.equal(acquisitions, 2);
    const retry = next.calls.findIndex(call => call.request.op === 'highlight');
    assert.ok(retry >= 0, 'both a deleted and a retained source may retry immediately after On');
    assert.equal(next.calls[retry]!.request.sources[0].text, input.text);
    next.answerSource(retry); await settle();
    nativeStyles(f.c); await settle();
    const style = next.calls.findIndex(call => call.request.op === 'styles.resolve'); assert.ok(style >= 0);
    next.answerStyle(style);
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.sourceWork.status(input.key)?.exact, true);
    assert.equal(f.c.sourceWork.workStatus(input.key).fallbackEligible, failure === 'busy',
      'the delay reset and later success cannot erase shared uncertainty');
    const calls = next.calls.length;
    await clock.advance(120000); f.c.sourcePump.flush(); await settle();
    assert.equal(next.calls.length, calls); assert.equal(next.closes, 0);
  });
}

for (const [code, execution] of [['busy', 'not_started'], ['data_limit', 'started']] as const) {
  test(`SOURCE delay lifetime: actual owned stop and provider replacement preserve ${code} ${execution} cooldown`, async () => {
    const clock = new Clock(), first = new Peer(), next = new Peer(); let acquisitions = 0;
    const f = fixture({ provider: { clock, tryShared: async () => undefined,
      acquireOwned: async () => ++acquisitions === 1 ? first : next } });
    const input = { key: 'provider-delay', version: 1, text: 'const current = 1;', complete: true };
    await f.c.start();
    assert.equal(f.c.snapshot().provider.kind, 'owned');
    assert.equal(f.c.sourceWork.observe(input), true); f.c.sourcePump.flush();
    const failed = first.calls.findIndex(call => call.request.op === 'highlight'); assert.ok(failed >= 0);
    await clock.advance(5000); first.fault(failed, code, execution);
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.sourceWork.workStatus(input.key).execution, execution);
    await clock.advance(1000);
    first.end('lost'); await settle(); await settle();
    assert.equal(first.closes, 1); assert.equal(acquisitions, 2);
    assert.equal(f.c.snapshot().provider.availability, 'ready');
    assert.equal(f.c.sourceWork.workStatus(input.key).execution, 'not_started',
      'actual owned cleanup may end the old execution barrier independently of the delay');
    assert.equal(f.c.sourceWork.observe(input), true); f.c.sourcePump.flush(); await settle();
    const sources = () => next.calls.filter(call => call.request.op === 'highlight');
    assert.equal(sources().length, 0, 'equal reobservation and a truthful stopped receipt cannot reset the existing delay');
    await clock.advance(58999);
    assert.equal(sources().length, 0);
    await clock.advance(1);
    assert.equal(clock.now(), 65000); assert.equal(sources().length, 1,
      'retry uses the original failure deadline, not the new connection time');
    assert.equal(sources()[0]!.request.sources[0].text, input.text);
    next.answerSource(next.calls.indexOf(sources()[0]!));
    assert.equal(await f.c.whenSettled(), true);
    assert.equal(f.c.sourceWork.status(input.key)?.exact, true);
    await clock.advance(120000); f.c.sourcePump.flush(); await settle();
    assert.equal(sources().length, 1); assert.equal(next.closes, 0); assert.equal(acquisitions, 2);
  });
}

test('service recovery scope: known optional absence keeps useful minute retries without a permanent stop', async () => {
  const clock = new Clock(); let owned = 0;
  const f = fixture({ provider: { clock, tryShared: async () => undefined,
    acquireOwned: async () => { owned++; throw new ExpectedOwnedUnavailable(); } } });
  await f.c.start(); assert.equal(owned, 1); assert.equal(f.c.snapshot().provider.reason, 'optional_unavailable');
  assert.equal(f.c.sourceWork.observe({ key: 'absent-native', version: 1, text: 'x', complete: true }), true);
  f.c.sourcePump.flush(); await settle(); await settle();
  assert.equal(owned, 2, 'known optional absence is not a permanent stop for useful native demand');
  assert.equal(await f.c.whenSettled(), true, 'a future opportunity is not current joined work');
  for (let round = 0; round < 3; round++) {
    await clock.advance(59999); assert.equal(owned, round + 2);
    await clock.advance(1); assert.equal(owned, round + 3);
    assert.equal(f.c.sourceStatistics.stats().dispatches, 0);
  }
  f.c.cardSource.remove('absent-native'); await clock.advance(120000);
  assert.equal(owned, 5, 'withdrawn native interest cannot keep attempting acquisition');
});

test('service recovery scope: explicit native Off/On preserves a charged service deadline across useful success', async () => {
  const clock = new Clock(), peers = [new Peer(), new Peer(), new Peer()]; let owned = 0;
  const f = fixture({ provider: { clock, tryShared: async () => undefined,
    acquireOwned: async () => peers[owned++]! } });
  await f.c.start(); assert.equal(owned, 1);
  assert.equal(f.c.sourceWork.observe({ key: 'lost-route', version: 1, text: 'x', complete: true }), true);
  f.c.sourcePump.flush(); await settle();
  assert.equal(peers[0]!.calls.filter(call => call.request.op === 'highlight').length, 1);
  peers[0]!.end('lost'); await settle(); await settle(); f.c.sourcePump.flush(); await settle();
  assert.equal(owned, 2, 'the first useful automatic service cycle starts immediately');
  assert.equal(f.c.sourceWork.observe({ key: 'useful-success', version: 1, text: 'y', complete: true }), true);
  f.c.sourcePump.flush(); await settle();
  for (const [index, call] of peers[1]!.calls.entries()) if (call.request.op === 'highlight') peers[1]!.answerSource(index);
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.workStatus('useful-success').execution, 'acknowledged');
  await clock.advance(10000); await f.c.setEnabled(false); await f.c.setEnabled(true);
  assert.equal(f.c.sourceWork.observe({ key: 'after-on', version: 1, text: 'z', complete: true }), true);
  f.c.sourcePump.flush(); await settle(); await settle();
  assert.equal(owned, 2, 'explicit On waits the remaining service interval instead of erasing its deadline');
  assert.equal(await f.c.whenSettled(), true, 'rate-deferred On does not join a minute-long pending operation');
  await clock.advance(49999); assert.equal(owned, 2);
  await clock.advance(1); assert.equal(owned, 3, 'the existing useful opportunity admits ordinary acquisition exactly when due');
  assert.equal(peers[0]!.closes, 1); assert.equal(peers[1]!.closes, 1);
});


for (const lossAfterReturn of [1000, 45000]) test(`normal terminal return: immediate activation ${lossAfterReturn === 1000 ? 'preserves the old failure deadline' : 'does not start a new service minute'}`, async () => {
  const clock = new Clock(), peers = Array.from({ length: 4 }, () => new Peer()); let owned = 0;
  const f = fixture({ provider: { clock, tryShared: async () => undefined,
    acquireOwned: async () => peers[owned++]! } });
  const answerSources = (peer: Peer) => {
    for (const [index, call] of peer.calls.entries()) if (call.request.op === 'highlight') peer.answerSource(index);
  };
  await f.c.start();
  assert.equal(f.c.sourceWork.observe({ key: 'first-loss', version: 1, text: 'x', complete: true }), true);
  f.c.sourcePump.flush(); await settle();
  assert.equal(peers[0]!.calls.filter(call => call.request.op === 'highlight').length, 1);
  peers[0]!.end('lost'); await settle(); await settle();
  assert.equal(owned, 2, 'the first useful automatic recovery starts immediately');
  assert.equal(f.c.sourceWork.observe({ key: 'before-stop', version: 1, text: 'y', complete: true }), true);
  f.c.sourcePump.flush(); await settle(); answerSources(peers[1]!);
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.workStatus('before-stop').execution, 'acknowledged');
  await clock.advance(15000);
  assert.equal(f.c.sourceWork.observe({ key: 'held-at-stop', version: 1, text: 'z', complete: true }), true);
  f.c.sourcePump.flush(); await settle();
  assert.ok(peers[1]!.calls.some(call => call.request.op === 'highlight' && call.request.sources[0].text === 'z'));
  const waiting = f.c.whenSettled(); f.c.suspend();
  assert.equal(await waiting, false);
  assert.equal(peers[1]!.closes, 1, 'ordinary terminal stop closes this working connection');
  await f.c.resume(); await settle(); await settle();
  assert.equal(clock.now(), 15000);
  assert.equal(owned, 3, 'ordinary terminal return does not wait for the prior service deadline');
  f.c.sourcePump.flush(); await settle(); answerSources(peers[2]!);
  assert.equal(await f.c.whenSettled(), true);
  await clock.advance(lossAfterReturn);
  assert.equal(f.c.sourceWork.observe({ key: 'later-failure', version: 1, text: 'later', complete: true }), true);
  f.c.sourcePump.flush(); await settle();
  assert.ok(peers[2]!.calls.some(call => call.request.op === 'highlight' && call.request.sources[0].text === 'later'));
  peers[2]!.end('lost'); await settle(); await settle(); f.c.sourcePump.flush(); await settle();
  if (lossAfterReturn === 1000) {
    assert.equal(owned, 3, 'normal return cannot erase the old automatic-recovery deadline');
    await clock.advance(43999); assert.equal(owned, 3);
    await clock.advance(1);
  }
  assert.equal(clock.now(), 60000);
  assert.equal(owned, 4, 'the next failure cycle is due at the original deadline, not a minute after terminal return');
  f.c.sourcePump.flush(); await settle(); answerSources(peers[3]!);
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.status('later-failure')?.exact, true);
  assert.equal(f.c.sourceStatistics.stats().transientBytes, 0);
});


test('interrupted failure acquisition: terminal return waits the charged deadline and starts a newly charged cycle', async () => {
  const clock = new Clock(), first = new Peer(), late = new Peer(), next = new Peer(), final = new Peer();
  const acquiring = deferred<Peer>(); let owned = 0;
  const f = fixture({ provider: { clock, tryShared: async () => undefined,
    acquireOwned: async () => ++owned === 1 ? first : owned === 2 ? acquiring.promise : owned === 3 ? next : final } });
  const answerSources = (peer: Peer) => {
    for (const [index, call] of peer.calls.entries()) if (call.request.op === 'highlight') peer.answerSource(index);
  };
  await f.c.start();
  assert.equal(f.c.sourceWork.observe({ key: 'held-recovery', version: 1, text: 'first', complete: true }), true);
  f.c.sourcePump.flush(); await settle();
  assert.equal(first.calls.filter(call => call.request.op === 'highlight').length, 1);
  first.end('lost'); await settle(); await settle();
  assert.equal(owned, 2, 'the first automatic cycle has actually entered its held factory at t0');
  assert.equal(clock.now(), 0);
  await clock.advance(5000);
  f.c.suspend(); assert.equal(await f.c.whenSettled(), false);
  acquiring.resolve(late); await settle(); await settle();
  assert.equal(late.closes, 1, 'the interrupted unpublished candidate is really closed, not adopted');
  await clock.advance(3000);
  await f.c.resume(); await settle(); await settle();
  assert.equal(clock.now(), 8000);
  assert.equal(owned, 2, 'a cancelled failure cycle cannot become uncharged healthy-route activation');
  await clock.advance(51999); assert.equal(owned, 2);
  await clock.advance(1); await settle(); await settle();
  assert.equal(clock.now(), 60000); assert.equal(owned, 3);
  assert.equal(f.c.sourceWork.observe({ key: 'due-proof', version: 1, text: 'ready', complete: true }), true);
  f.c.sourcePump.flush(); await settle(); answerSources(next);
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.status('due-proof')?.exact, true);
  await clock.advance(1);
  assert.equal(f.c.sourceWork.observe({ key: 'subsequent-loss', version: 1, text: 'later', complete: true }), true);
  f.c.sourcePump.flush(); await settle();
  assert.ok(next.calls.some(call => call.request.op === 'highlight' && call.request.sources[0].text === 'later'));
  next.end('lost'); await settle(); await settle();
  assert.equal(owned, 3, 'the cycle at60000 charged its own next deadline; this is not a free old-cycle continuation');
  await clock.advance(59998); assert.equal(owned, 3);
  await clock.advance(1); await settle(); await settle();
  assert.equal(clock.now(), 120000); assert.equal(owned, 4);
  f.c.sourcePump.flush(); await settle(); answerSources(final);
  assert.equal(await f.c.whenSettled(), true);
  assert.equal(f.c.sourceWork.status('subsequent-loss')?.exact, true);
  assert.equal(f.c.sourceStatistics.stats().transientBytes, 0);
});
