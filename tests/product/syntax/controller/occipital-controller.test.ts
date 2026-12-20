import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { AsyncLocalStorage } from 'node:async_hooks';
import { SourceExecution } from '../../../../src/highlighting/source-execution.ts';
import { CONTROLLER_LIMITS, sourceReservation } from '../../../../src/highlighting/controller-limits.ts';
import { SEMANTIC_PROTOCOL_VERSION as PROTOCOL_VERSION } from '../../../../src/occipital/wire/semantic-protocol.ts';
import { semanticDescriptor } from '../../../fixtures/native/semantic-provider.ts';
import { SemanticRetentionPool } from '../../../../src/highlighting/storage/semantic-retention.ts';
import { OCCIPITAL_LIMITS } from '../../../../src/occipital/limits.ts';
import { HIGHLIGHT_LIMITS } from '../../../../src/highlighting/limits.ts';
import { RequestFailure } from '../../../../src/occipital/request-failure.ts';
import type { ProviderSnapshot } from '../../../../src/occipital/provider.ts';
import { ProviderBroker } from '../../../../src/occipital/provider.ts';
import { awaitFixture } from '../../../fixtures/contracts/await-fixture.ts';
import { description, fixtureControllers, Host, demand, fixture, semanticPool, ranges, settle, Clock, disposeControllerFixtures, type Call } from './support/controller-fixture.ts';

afterEach(disposeControllerFixtures);

test('observe is inert; explicit flush coalesces latest; warmed observations do no preparation', async () => {
  const { host, controller: c } = fixture();
  for (let version = 1; version <= 100; version++) c.observe(demand('x'.repeat(version), version, true));
  assert.equal(host.calls.length, 0); assert.equal(c.stats().preparedBytes, 0);
  c.flush(); assert.equal(host.calls.length, 1); assert.equal(host.calls[0]!.request.sources[0].source_version, 100);
  host.answer(0); await settle();
  const before = c.stats();
  for (let i = 0; i < 100; i++) { c.observe(demand('x'.repeat(100), 100, true)); c.flush(); ranges(c); }
  assert.deepEqual(c.stats(), before); assert.equal(host.calls.length, 1); assert.equal(c.status('source')!.exact, true);
});

test('two unsettled captures, latest replacement, older useful acknowledgement then only suffix', async () => {
  const { host, controller: c } = fixture();
  c.observe(demand('a\nt', 1)); c.flush(); c.observe(demand('b\n', 1, true, 'second')); c.flush();
  assert.equal(host.calls.length, 2); const held = c.stats().transientBytes; assert.ok(held > 0 && held <= CONTROLLER_LIMITS.transientBytes);
  assert.equal(c.stats().captures, 2); assert.equal(c.stats().peakJobs, 2);
  c.observe(demand('a\ntx', 2)); c.observe(demand('a\ntxy', 3));
  c.observe(demand('third', 1, true, 'third')); c.flush(); assert.equal(host.calls.length, 2);
  host.answer(0); await settle();
  assert.equal(c.status('source')!.acknowledgedVersion, 1); assert.equal(c.status('source')!.exact, false);
  assert.deepEqual(host.acceptedClassifications, [host.generation], 'older useful parser acknowledgement is validated native success');
  assert.deepEqual(ranges(c), [[0, 2, true]]);
  assert.equal(host.calls[2]!.request.sources[0].text, 'third', 'newer source uses the free slot without waiting for older work');
  host.answer(1); await settle();
  assert.equal(host.calls[3]!.request.op, 'stream.append'); assert.equal(host.calls[3]!.request.append, 'xy');
  assert.equal(host.calls[3]!.request.base_revision, 1); assert.equal(host.calls[3]!.request.source_version, 3);
  host.answer(2); await settle(); host.answer(3); await settle();
  assert.equal(c.stats().transientBytes, 0); assert.equal(c.stats().unsettledJobs, 0);
  assert.equal(c.stats().retention.prefixCopiedBytes, 0); assert.equal(c.stats().preparedBytes, 12);
});

test('empty final suffix is dispatched once and commits tail without invented bytes', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('a\nt')); c.flush(); host.answer(0); await settle();
  c.observe(demand('a\nt', 1, true)); c.flush();
  assert.equal(host.calls[1]!.request.append, ''); assert.equal(host.calls[1]!.request.final, true);
  host.answer(1); await settle(); assert.equal(c.status('source')!.exact, true);
  assert.equal(c.status('source')!.committedBytes, 3); assert.equal(c.stats().remoteLeases, 0);
  c.observe(demand('a\nt', 1, true)); c.flush(); assert.equal(host.calls.length, 2);
});

test('restart_required preserves independently valid semantics and spaces later reconstruction starts', async () => {
  const clock = new Clock(), { host, controller: c } = fixture({ clock });
  c.observe(demand('a\nt')); c.flush(); host.answer(0); await settle();
  c.observe(demand('a\ntx', 2)); c.flush(); host.fault(1, 'restart_required'); await settle();
  assert.equal(host.calls[2]!.request.op, 'stream.close'); host.answer(2); await settle();
  const restarted = host.calls[3]!.request;
  assert.equal(restarted.op, 'stream.open'); assert.equal(restarted.sources[0].text, 'a\ntx');
  assert.notEqual(restarted.sources[0].generation, host.calls[0]!.request.sources[0].generation);
  assert.notEqual(restarted.sources[0].key, host.calls[0]!.request.sources[0].key);
  assert.deepEqual(ranges(c), [[0, 2, true]]); assert.equal(c.status('source')!.acknowledgedVersion, undefined);
  host.fault(3, 'restart_required'); await settle();
  assert.equal(c.status('source')!.execution, 'not_started');
  assert.equal(c.status('source')!.protective, false, 'paced reconstruction is not a local storage or unknown-outcome refusal');
  assert.equal(c.workStatus('source').fallbackEligible, false, 'native repair keeps its existing priority');
  for (let v = 3; v < 10; v++) { c.observe(demand('a\ntx'.padEnd(v + 3, 'x'), v)); c.flush(); }
  assert.equal(host.calls.length, 4); assert.equal(c.stats().restarts, 1);
  await clock.advance(59999); c.flush(); assert.equal(host.calls.length, 4);
  await clock.advance(1); assert.equal(host.calls.length, 5);
  assert.equal(host.calls[4]!.request.op, 'stream.open');
  assert.equal(host.calls[4]!.request.sources[0].text, 'a\ntx'.padEnd(12, 'x'));
  assert.equal(host.calls[4]!.request.sources[0].source_version, 9);
  assert.equal(c.status('source')!.acknowledgedVersion, undefined, 'a no-start opening supplied no parser checkpoint');
  assert.equal(c.stats().restarts, 2); host.answer(4); await settle();
  assert.equal(c.status('source')!.exact, true); assert.equal(c.stats().transientBytes, 0);
});

test('no-start refusal never loops unchanged work; untyped rejection stays unknown across new demands', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('echo x', 1, true)); c.flush(); host.fault(0, 'busy'); await settle();
  assert.equal(c.status('source')!.fallbackEligible, true);
  for (let i = 0; i < 10; i++) { c.observe(demand('echo x', 1, true)); c.flush(); }
  assert.equal(host.calls.length, 1);
  c.observe(demand('echo xy', 2, true)); c.flush(); host.calls[1]!.reject(new Error('anything')); await settle();
  assert.equal(c.status('source')!.execution, 'unknown'); assert.equal(c.status('source')!.fallbackEligible, false);
  c.observe(demand('echo xyz', 3, true)); c.flush(); assert.equal(host.calls.length, 3);
  assert.equal(c.workStatus('source').execution, 'unsettled'); assert.equal(c.workStatus('source').fallbackEligible, false);
  const credit = c.stats().transientBytes; assert.ok(credit > 0);
  host.generation++; c.observe(demand('echo xyz', 3, true)); c.flush(); assert.equal(host.calls.length, 3);
  assert.equal(c.stats().transientBytes, credit, 'ready re-entry cannot overlap a still-held same-key request');
  host.answer(2); await settle(); assert.equal(host.calls.length, 4); assert.deepEqual(ranges(c), []);
  assert.equal(c.workStatus('source').fallbackEligible, false);
  host.answer(3); await settle(); assert.equal(c.status('source')!.exact, true);
  assert.equal(c.workStatus('source').fallbackEligible, false, 'new Native success cannot erase old unknown execution');
});

test('rewrites and language changes retire SOURCE leases; an identical visit keeps the current generation', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('before')); c.flush(); const held = c.stats().transientBytes;
  c.observe(demand('after', 2)); c.flush();
  assert.equal(host.calls[0]!.signal!.aborted, true); assert.equal(host.calls.length, 1); assert.equal(c.stats().transientBytes, held);
  host.answer(0); await settle(); assert.equal(host.calls[1]!.request.op, 'stream.close'); host.answer(1); await settle();
  assert.equal(host.calls[2]!.request.sources[0].text, 'after'); assert.deepEqual(ranges(c), []);
  host.answer(2); await settle(); c.observe({ ...demand('after', 2), language: 'rust' }); c.flush();
  assert.deepEqual(ranges(c), []); assert.equal(host.calls[3]!.request.op, 'stream.close');
  host.answer(3); await settle(); host.answer(4); await settle();
  const generation = c.status('source')!.generation;
  c.observe({ ...demand('after', 2), language: 'rust' }); c.flush();
  assert.equal(host.calls.length, 5); assert.equal(c.status('source')!.generation, generation);
  assert.equal(c.status('source')!.exact, true); assert.equal(c.status('source')!.protective, false);
});

test('provider epoch change rejects late adoption and automatically replays current admitted demand', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('old', 1, true)); c.flush(); host.generation++;
  host.answer(0); await settle(); assert.deepEqual(ranges(c), []); assert.equal(host.calls.length, 2);
  assert.equal(c.status('source')!.exact, false); assert.deepEqual(host.acceptedClassifications, []);
  assert.equal(host.calls[1]!.request.op, 'highlight'); assert.equal(host.calls[1]!.request.sources[0].text, 'old');
  host.answer(1); await settle(); assert.equal(c.status('source')!.exact, true);
  assert.deepEqual(host.acceptedClassifications, [host.generation]);
  c.observe(demand('old', 1, true)); c.flush(); assert.equal(host.calls.length, 2, 'equal caller observation is not needed for recovery or a second parse');
});

test('pool pressure retires evicted leases, rejects late suffix, then caller re-admits fresh full source', async () => {
  const { host, controller: c } = fixture({ deadlineMs: 1000, retention: { maxBytes: 8192 } });
  c.observe(demand('a\nt')); c.flush(); host.answer(0); await settle();
  assert.equal(c.status('source')!.classificationVersion, 1); assert.equal(c.stats().remoteLeases, 1);
  assert.equal(host.calls.length, 1); assert.ok(c.stats().retention.rangeBytes > 0);
  assert.ok(c.stats().retention.retainedBytes > 3300 && c.stats().retention.retainedBytes <= 8192);
  c.observe(demand('a\ntx', 2)); c.flush(); assert.equal(host.calls[1]!.request.op, 'stream.append');
  c.observe(demand('p'.repeat(3000), 1, true, 'pressure')); c.flush();
  assert.equal(c.status('source')!.generation, undefined); assert.equal(host.calls[1]!.signal!.aborted, true);
  assert.ok(c.stats().retention.retainedBytes <= 8192);
  host.answer(1); await settle();
  assert.deepEqual(ranges(c), [], 'late suffix cannot reinstall an evicted incarnation');
  for (let i = 2; i < host.calls.length; i++) { host.answer(i); await settle(); }
  assert.equal(c.observe(demand('a\ntx', 2)), false); c.flush();
  c.retryEvicted('source'); c.observe(demand('a\ntx', 2, true)); c.flush(); const last = host.calls.at(-1)!;
  assert.equal(last.request.op, 'highlight'); assert.equal(last.request.sources[0].text, 'a\ntx');
  assert.notEqual(last.request.sources[0].generation, host.calls[0]!.request.sources[0].generation);
  last.resolve({}); await settle(); assert.equal(c.stats().retention.prefixCopiedBytes, 0);
});

test('transient admission precedes preparation, capacity waits and abort never releases a capture', async () => {
  const f = fixture({ deadlineMs: 1000, maxTransientBytes: 128 }); f.controller.observe(demand('echo x', 1, true)); f.controller.flush();
  assert.equal(f.host.calls.length, 0); assert.equal(f.controller.stats().preparedBytes, 0);
  assert.equal(f.controller.status('source')!.execution, 'not_started');
  const { host, controller: c } = fixture(); c.observe(demand('one', 1, true)); c.observe(demand('two', 1, true, 'two')); c.flush();
  const held = c.stats().transientBytes; c.dispose(); assert.equal(c.stats().transientBytes, held); assert.equal(c.stats().retention.entries, 0);
  assert.ok(host.calls.every(call => call.signal!.aborted)); host.answer(0); host.answer(1); await settle();
  assert.equal(c.stats().transientBytes, 0); assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.status('source'), undefined);
  c.observe(demand('new')); c.flush(); assert.equal(host.calls.length, 2);
});

test('malformed UTF16 waits without encoding; append preparation and decode never encode a committed prefix', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('echo \ud83d')); c.flush(); assert.equal(host.calls.length, 0);
  c.observe(demand('echo 😀\n', 2)); c.flush(); host.answer(0); await settle();
  const capture = new AsyncLocalStorage<string[]>(), original = Buffer.from, encoded: string[] = [];
  Buffer.from = ((value: unknown, ...args: any[]) => {
    if (typeof value === 'string') capture.getStore()?.push(value);
    return (original as any)(value, ...args);
  }) as typeof Buffer.from;
  try {
    const unrelatedReport = JSON.stringify({ worker: 'resource-worker', samples: [1] });
    Buffer.from(unrelatedReport);
    assert.deepEqual(encoded, []);
    await capture.run(encoded, async () => {
      for (let v = 3; v <= 12; v++) { c.observe(demand('echo 😀\n' + 'x\n'.repeat(v - 2), v)); c.flush(); host.answer(host.calls.length - 1); await settle(); }
    });
    assert.deepEqual(encoded, Array(10).fill('x\n'));
    assert.equal(c.stats().preparedBytes, Buffer.byteLength('echo 😀\n') + 20);
    assert.equal(c.stats().decodedBytes, Buffer.byteLength('echo 😀\n') + 20);
    assert.equal(c.stats().retention.prefixCopiedBytes, 0);
  } finally { Buffer.from = original; }
});

test('remote stream leases remain bounded; empty sources never launch parse work', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('', 1, true)); c.flush(); assert.equal(host.calls.length, 0); assert.equal(c.status('source')!.exact, true);
  host.description.limits.leases_per_route = 4;
  for (let i = 0; i < 5; i++) { c.observe(demand(`x${i}`, 1, false, `s${i}`)); c.flush(); }
  for (let i = 0; i < 4; i++) { host.answer(i); await settle(); }
  assert.equal(host.calls.length, 4); assert.equal(c.stats().remoteLeases, 4); assert.equal(c.status('s2')!.execution, 'not_started');
  c.remove('s0'); c.flush(); assert.equal(host.calls[4]!.request.op, 'stream.close'); host.answer(4); await settle();
  assert.equal(host.calls[5]!.request.op, 'stream.open'); assert.equal(c.stats().remoteLeases, 4);
});

test('first discarded controller collects while externally held request and second controller remain active', async () => {
  assert.ok(global.gc, 'run controller gate with --expose-gc');
  const host = new Host();
  function discarded() { const c = new SourceExecution(host, { deadlineMs: 1000 }); c.observe(demand('first', 1, true)); c.flush(); return new WeakRef(c); }
  const weak = discarded(); const second = new SourceExecution(host, { deadlineMs: 1000 }); second.observe(demand('second', 1, true)); second.flush();
  second.observe(demand('third', 1, true, 'third')); second.flush();
  assert.equal(host.calls.length, 2); assert.equal(second.stats().globalUnsettledJobs, 2);
  const held = second.stats().globalTransientBytes;
  for (let i = 0; i < 30; i++) { await turn(); global.gc!(); }
  assert.equal(weak.deref(), undefined); assert.equal(host.calls.length, 2);
  assert.equal(second.stats().globalTransientBytes, held);
  assert.equal(second.stats().globalBookkeepingBytes, second.stats().bookkeepingBytes);
  host.answer(0); await settle(); assert.equal(host.calls.length, 3);
  assert.equal(second.stats().globalUnsettledJobs, 2); assert.equal(second.stats().unsettledJobs, 2);
  host.answer(1); host.answer(2); await settle(); assert.equal(second.status('source')!.exact, true);
  assert.equal(second.status('third')!.exact, true); assert.equal(second.stats().globalTransientBytes, 0);
  second.dispose();
});


test('borrowed snapshot accessor reuses cached byte length and cannot mutate pool records', () => {
  const pool = SemanticRetentionPool.create().pool; const generation = pool.admit('snapshot', 1, '😀').generation!;
  const first = pool.borrowSnapshot(generation)!; assert.deepEqual(first, { version: 1, text: '😀', utf8Bytes: 4 });
  (first as { text: string }).text = 'changed'; assert.equal(pool.borrowSnapshot(generation)!.text, '😀');
  pool.replaceSnapshot(generation, 2, '😀é'); assert.equal(pool.borrowSnapshot(generation)!.utf8Bytes, 6);
  assert.equal(pool.borrowSnapshot(generation, 'basis')!.version, 1);
  pool.remove(generation); assert.equal(pool.borrowSnapshot(generation), undefined);
});

test('unknown obsolete outcome serializes replacement and survives eviction/re-admission on same provider', async () => {
  const { host, controller: c } = fixture({ deadlineMs: 1000, retention: { maxBytes: 4096 } });
  c.observe(demand('first')); c.flush(); const firstCredit = c.stats().transientBytes;
  c.observe(demand('rewrite', 2)); c.flush(); assert.equal(host.calls.length, 1);
  assert.equal(c.stats().transientBytes, firstCredit, 'abort does not free the held old request');
  host.calls[0]!.reject(new Error('untyped rejection after abort')); await settle();
  assert.equal(host.calls.length, 2); assert.equal(c.status('source')!.execution, 'unsettled');
  assert.equal(c.workStatus('source').fallbackEligible, false); assert.equal(c.stats().globalUnsettledJobs, 1);
  assert.equal(host.calls[1]!.request.sources[0].text, 'rewrite');
  c.observe(demand('o'.repeat(1300), 1, true, 'other')); c.flush();
  assert.equal(c.status('source')!.generation, undefined, 'pressure actually evicts the uncertain replacement');
  assert.equal(c.workStatus('source').fallbackEligible, false);
  assert.equal(host.calls.length, 3); assert.equal(host.calls[2]!.request.sources[0].text, 'o'.repeat(1300));
  host.answer(2); await settle();
  c.retryEvicted('source'); c.observe(demand('rewrite', 3)); c.flush(); assert.equal(host.calls.length, 3);
  assert.equal(c.status('source')!.fallbackEligible, false);
  host.generation++; c.observe(demand('rewrite', 3)); c.flush(); assert.equal(host.calls.length, 3);
  assert.ok(c.stats().transientBytes > 0, 'eviction, re-admission and provider changes preserve actual held credit');
  host.answer(1); await settle(); assert.equal(host.calls.length, 4);
  assert.equal(c.workStatus('source').fallbackEligible, false);
  host.answer(3); await settle(); assert.equal(c.status('source')!.exact, true);
  assert.equal(c.workStatus('source').fallbackEligible, false); assert.equal(c.stats().transientBytes, 0);
});

test('retirement close waits for same-source append settlement rather than overlapping physical jobs', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('line\ntail')); c.flush(); host.answer(0); await settle();
  c.observe(demand('line\ntails', 2)); c.flush(); c.remove('source'); c.flush();
  assert.equal(host.calls.length, 2); assert.equal(c.stats().unsettledJobs, 1); assert.equal(c.stats().pendingCloses, 1);
  host.answer(1); await settle(); assert.equal(host.calls[2]!.request.op, 'stream.close');
  host.answer(2); await settle(); assert.equal(c.stats().remoteLeases, 0); assert.equal(c.stats().transientBytes, 0);
});

test('provider replay retains exact classifications but does not transfer old parser acknowledgement', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('line\ntail')); c.flush(); host.answer(0); await settle();
  const old = ranges(c); host.generation++; c.observe(demand('line\ntail')); c.flush();
  assert.deepEqual(ranges(c), old); assert.equal(c.status('source')!.acknowledgedVersion, undefined);
  assert.equal(host.calls[1]!.request.op, 'stream.open');
  c.observe(demand('line\ntail', 1, true)); host.answer(1); await settle();
  assert.equal(host.calls[2]!.request.op, 'stream.append'); assert.equal(host.calls[2]!.request.append, '');
  host.answer(2); await settle(); assert.equal(c.status('source')!.exact, true); assert.equal(c.stats().retention.entries, 1);
});

test('previous recovery result obeys pool pressure and reset retry budget survives evictions', async () => {
  const { host, controller: c } = fixture({ deadlineMs: 1000, retention: { maxBytes: 8192 } });
  c.observe(demand('a\nt')); c.flush(); host.answer(0); await settle();
  assert.equal(c.status('source')!.classificationVersion, 1); assert.ok(c.stats().retention.rangeBytes > 0);
  c.observe(demand('a\ntx', 2)); c.flush(); host.fault(1, 'restart_required'); await settle(); host.answer(2); await settle();
  assert.deepEqual(ranges(c), [[0, 2, true]]); assert.equal(c.stats().retention.entries, 2);
  assert.equal(host.calls[3]!.request.op, 'stream.open');
  assert.equal(c.borrowSource('source')!.text, 'a\ntx', 'keep the current target newer than its borrowed historical basis');
  c.observe(demand('p'.repeat(2000), 1, true, 'pressure')); c.flush();
  assert.deepEqual(ranges(c), []); assert.equal(host.calls[3]!.signal!.aborted, false, 'evicting historical semantics does not cancel the retained current parser');
  assert.ok(c.stats().retention.retainedBytes <= 8192);
  assert.notEqual(c.status('source')!.generation, undefined, 'only historical semantics were evicted');
  host.fault(3, 'restart_required'); await settle();
  c.retryEvicted('source'); c.observe(demand('a\ntxyz', 4)); c.flush();
  assert.notEqual(c.status('source')?.execution, 'unsettled'); assert.equal(c.stats().restarts, 1);
});

test('disable drops demand, keeps unsettled accounting, and re-enable requires fresh caller observations', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('first', 1, true)); c.flush(); c.observe(demand('waiting', 2, true));
  c.setEnabled(false); const bytes = c.stats().transientBytes; assert.ok(bytes > 0); assert.equal(c.stats().retention.entries, 0);
  assert.equal(c.observe(demand('ignored', 1, true)), false); c.setEnabled(true); c.flush(); assert.equal(host.calls.length, 1);
  host.answer(0); await settle(); assert.equal(c.stats().transientBytes, 0); assert.equal(host.calls.length, 1);
  c.observe(demand('fresh', 3, true)); c.flush(); host.answer(1); await settle(); assert.equal(c.status('source')!.exact, true);
});


test('byte credit can serialize two admitted sources without preparing the waiting source early', async () => {
  const { host, controller: c } = fixture({ deadlineMs: 1000, maxTransientBytes: 50000, retention: { maxBytes: 8192 } });
  host.description.limits.request_bytes = 1024; host.description.limits.reply_bytes = 1024;
  c.observe(demand('one', 1, true)); c.observe(demand('two', 1, true, 'two')); c.flush();
  assert.equal(host.calls.length, 1); assert.equal(c.stats().preparedBytes, 3); assert.equal(c.stats().transientBytes, 46101);
  c.flush(); assert.equal(host.calls.length, 1); assert.equal(c.stats().preparedBytes, 3);
  host.answer(0); await settle(); assert.equal(host.calls.length, 2); assert.equal(c.stats().preparedBytes, 6);
  assert.equal(c.stats().transientBytes, 46101); host.answer(1); await settle();
  assert.equal(c.stats().transientBytes, 0); assert.equal(c.stats().peakJobs, 1);
});

for (const fillLastSlot of [false, true]) test(`waiting for byte credit after sizing does not displace a later text borrow (${fillLastSlot ? 'both slots now occupied' : 'one slot still free'})`, async () => {
  const { host, controller: c } = fixture({ deadlineMs: 1000, maxTransientBytes: 50000, retention: { maxBytes: 8192 } });
  host.description.limits.request_bytes = 1024; host.description.limits.reply_bytes = 1024;
  c.observe(demand('one', 1, true)); c.observe(demand('two', 1, true, 'two'));
  const waiting = c.status('source')!.generation!, running = c.status('two')!.generation!;
  const pool = semanticPool(c), peer = pool.admit('borrowed', 1, 'peer').generation!;
  c.flush();
  assert.deepEqual(host.calls.map(call => call.request.sources[0].text), ['two']);
  assert.equal(c.stats().transientBytes, 46101, 'bytes rather than a second occupied slot block the other request');
  assert.equal(pool.borrowSnapshot(peer)?.text, 'peer');
  const other = fillLastSlot ? fixture() : undefined;
  if (other) {
    other.controller.observe(demand('other', 1, true)); other.controller.flush();
    assert.equal(other.host.calls.length, 1);
  }
  c.flush();
  const { maxBytes, retainedBytes } = pool.stats();
  const pressure = pool.reserve(running, maxBytes - retainedBytes + 1); c.receipts(pressure.released);
  assert.ok(pressure.accepted); assert.deepEqual(pressure.released.map(r => r.generation), [waiting]);
  host.answer(0); other?.host.answer(0); await settle();
  assert.deepEqual(host.calls.map(call => call.request.sources[0].text), ['two']);
  assert.deepEqual(c.workStatus('source'), { version: 1, execution: 'not_started', fallbackEligible: true });
  assert.equal(c.observe(demand('one', 1, true)), false, 'ordinary polling does not re-admit the evicted input');
});

test('bad decoded reply and explicit started fault cannot enable fallback or unchanged-frame retries', async () => {
  for (const outcome of ['invalid', 'started']) {
    const { host, controller: c } = fixture(); c.observe(demand('echo x', 1, true)); c.flush();
    if (outcome === 'invalid') host.calls[0]!.resolve({ v: 1 }); else host.fault(0, 'engine_failure', 'started');
    await settle(); assert.equal(c.status('source')!.fallbackEligible, false); assert.equal(c.status('source')!.protective, true);
    assert.deepEqual(ranges(c), []);
    for (let frame = 0; frame < 10; frame++) { c.observe(demand('echo x', 1, true)); c.flush(); }
    assert.equal(host.calls.length, 1, 'unchanged frames are not a retry trigger');
    c.observe(demand('echo xy', 2, true)); c.flush(); assert.equal(host.calls.length, 2);
    assert.equal(c.workStatus('source').execution, 'unsettled'); assert.equal(c.workStatus('source').fallbackEligible, false);
    assert.deepEqual(ranges(c), []); host.answer(1); await settle(); assert.equal(c.status('source')!.exact, true);
    assert.equal(c.workStatus('source').fallbackEligible, false, 'changed Native work does not remove ordinary unknown history');
  }
});

test('provider startup/read paths stay inert, readiness flushes queued demand, absence preserves exact semantics', async () => {
  const { host, controller: c } = fixture(); host.ready = false; c.observe(demand('echo x', 1, true));
  for (let i = 0; i < 20; i++) { c.status('source'); ranges(c); c.flush(); }
  assert.equal(host.calls.length, 0); assert.equal(c.stats().preparedBytes, 0);
  assert.equal(c.status('source')!.availability, 'initializing'); assert.equal(c.status('source')!.execution, 'not_started');
  host.ready = true; c.flush(); host.answer(0); await settle(); const parsed = ranges(c);
  const generation = c.status('source')!.generation, prepared = c.stats().preparedBytes;
  host.ready = false; host.generation++; assert.equal(c.status('source')!.acknowledgedVersion, undefined);
  assert.equal(c.status('source')!.exact, true); assert.deepEqual(ranges(c), parsed); c.flush(); assert.equal(host.calls.length, 1);
  c.observe(demand('echo x', 1, true)); c.flush(); assert.equal(host.calls.length, 1);
  host.ready = true; c.flush(); await settle();
  assert.equal(host.calls.length, 1, 'compatible completed annotations do not need a ready presentation to prevent source replay');
  assert.equal(c.stats().preparedBytes, prepared); assert.equal(c.status('source')!.generation, generation);
  assert.deepEqual(ranges(c), parsed); assert.equal(c.displayBasis('source'), undefined);
  assert.equal(c.status('source')!.acknowledgedVersion, undefined, 'the new provider has not parsed this source');
  assert.deepEqual(host.acceptedClassifications, [1]);
  const before = c.stats();
  for (let i = 0; i < 30; i++) { c.observe(demand('echo x', 1, true)); c.flush(); }
  assert.deepEqual(c.stats(), before);
});

for (const change of ['assets', 'vocabulary', 'incomplete'] as const) test(`provider recovery: ${change} does not reuse incompatible or unfinished source coverage`, async () => {
  const { host, controller: c } = fixture(); const complete = change !== 'incomplete';
  const source = demand('echo x', 1, complete); c.observe(source); c.flush(); host.answer(0); await settle();
  const generation = c.status('source')!.generation, bytes = c.stats().preparedBytes;
  assert.equal(c.status('source')!.classificationVersion, 1);
  host.ready = false; host.generation++; c.observe(source); c.flush();
  if (change === 'assets') host.description = { ...host.description, assets: 'different-assets' };
  if (change === 'vocabulary') host.description = { ...host.description,
    vocabulary: { ...host.description.vocabulary, fingerprint: 'f'.repeat(64) } };
  host.ready = true; c.flush(); await settle();
  assert.equal(host.calls.length, 2, 'incompatible assets or unfinished parser state require one fresh source request');
  assert.equal(host.calls[1]!.request.op, complete ? 'highlight' : 'stream.open');
  assert.notEqual(c.status('source')!.generation, generation);
  assert.equal(c.stats().preparedBytes, bytes * 2);
  assert.equal(c.status('source')!.acknowledgedVersion, undefined);
  assert.equal(c.displayBasis('source'), undefined);
});

test('provider recovery: compatible complete semantics become local at full physical credit', async () => {
  const { host, controller: c } = fixture(); const source = demand('echo x', 1, true);
  c.observe(source); c.flush(); host.answer(0); await settle(); const generation = c.status('source')!.generation;
  host.ready = false; host.generation++; c.observe(source);
  c.observe(demand('one', 1, true, 'one')); c.observe(demand('two', 1, true, 'two'));
  host.ready = true; c.flush(); await settle();
  assert.equal(host.calls.length, 3); assert.equal(c.stats().unsettledJobs, 2);
  assert.equal(c.status('source')!.generation, generation, 'semantic reuse is local work, not capacity waiting');
  assert.equal(c.stats().preparedBytes, 12); assert.equal(c.status('source')!.acknowledgedVersion, undefined);
  assert.equal(c.displayBasis('source'), undefined);
  host.answer(1); host.answer(2); await settle();
  assert.equal(host.calls.length, 3, 'credit wake must not start a deferred duplicate parser');
  assert.equal(c.stats().unsettledJobs, 0); assert.deepEqual(host.acceptedClassifications, [1, 2, 2]);
});

test('SOURCE observation is independent of local palette selection and is not color evidence', async () => {
  const { host, controller: c } = fixture();
  c.observe(demand('echo x', 1, true)); c.flush();
  assert.equal(host.calls.length, 1); assert.equal(c.stats().preparedBytes, 6);
  assert.equal(Object.hasOwn(host.calls[0]!.request.sources[0], 'rules'), false);
  host.answer(0); await settle();
  assert.equal(c.status('source')!.exact, true); assert.equal(c.displayBasis('source'), undefined);
  assert.equal(c.workStatus('source').fallbackEligible, false, 'pending styles are not Pi classifier permission');
});

test('current temporary family holds two full64KiB source jobs with independent2MiB decoded reservations', async () => {
  const l = HIGHLIGHT_LIMITS, { host, controller: c } = fixture();
  const full = 7*l.sourceBytes + 4*OCCIPITAL_LIMITS.dataWireBytes + l.decodedBytes + 32768 + 1024;
  assert.equal(CONTROLLER_LIMITS.transientBytes, 2*full);
  const text = 'x'.repeat(l.sourceBytes);
  assert.equal(c.observe(demand(text, 1, true, 'a')), true);
  assert.equal(c.observe(demand(text, 1, true, 'b')), true); c.flush();
  assert.equal(host.calls.length, 2); assert.equal(c.stats().unsettledJobs, 2);
  assert.equal(c.stats().transientBytes, 2*full);
  assert.equal(c.observe(demand('waiting', 1, true, 'third')), true); c.flush();
  assert.equal(host.calls.length, 2, 'queued source cannot reuse either held physical slot');
  host.answer(0); await settle(); c.flush();
  assert.equal(host.calls.length, 3); assert.equal(c.stats().unsettledJobs, 2);
  host.answer(1); host.answer(2); await settle();
  assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
});

test('warm visits never traverse full source via prefix comparisons or UTF8 measurement', async () => {
  const { host, controller: c } = fixture(); const text = 'a distinctive raw source\nwith tail';
  const d = demand(text, 1, true); c.observe(d); c.flush(); host.answer(0); await settle();
  const prefix = String.prototype.startsWith, size = Buffer.byteLength; let visits = 0;
  String.prototype.startsWith = function (...args) { if (String(this) === text) visits++; return prefix.apply(this, args); };
  Buffer.byteLength = ((value: any, ...args: any[]) => { if (value === text) visits++; return (size as any)(value, ...args); }) as typeof Buffer.byteLength;
  try { for (let i = 0; i < 20; i++) { c.observe(d); c.flush(); c.status(d.key); ranges(c); } }
  finally { String.prototype.startsWith = prefix; Buffer.byteLength = size; }
  assert.equal(visits, 0); assert.equal(host.calls.length, 1);
});

test('257 tiny demands have no unrelated count eviction and removal drops all primitive refusal records', () => {
  const { controller: c } = fixture();
  for (let i = 0; i < 257; i++) assert.equal(c.observe(demand('x', 1, true, `tiny-${i}`)), true);
  assert.equal(c.stats().retention.entries, 257);
  for (let i = 0; i < 257; i++) c.remove(`tiny-${i}`);
  assert.equal(c.stats().sourceRecords, 0); assert.equal(c.stats().guardRecords, 0);
});


test('reviewed typed local no-start is current-attempt proof; foreign structure and untyped failures are unknown', async () => {
  const errors = [new RequestFailure('preflight only', 'not_started'), new RequestFailure('not_started in message'),
    { execution: 'not_started' }, new Error('no-start')];
  for (let i = 0; i < errors.length; i++) {
    const { host, controller: c } = fixture(); c.observe(demand('echo x', 1, true)); c.flush(); host.calls[0]!.reject(errors[i]); await settle();
    assert.equal(c.status('source')!.execution, i === 0 ? 'not_started' : 'unknown');
    assert.equal(c.status('source')!.fallbackEligible, i === 0);
    c.observe(demand('echo x', 1, true)); c.flush(); assert.equal(host.calls.length, 1); c.dispose();
  }
});


test('working-set pressure never evicts and resends on identical visits; explicit retry is finite', async () => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 2000 } });
  const demands = Array.from({ length: 4 }, (_, i) => demand('x', 1, true, `pressure-${i}`));
  for (const d of demands) c.observe(d); c.flush(); assert.equal(host.calls.length, 1);
  host.answer(0); await settle(); assert.equal(c.stats().retention.entries, 1);
  const before = c.stats();
  for (let visit = 0; visit < 30; visit++) for (const d of demands) { c.observe(d); c.flush(); c.status(d.key); ranges(c, d.key); }
  assert.deepEqual(c.stats(), before); assert.equal(c.stats().preparedBytes, 1);
  assert.equal(c.retryEvicted(demands[0]!.key), true); c.observe(demands[0]!); c.flush(); host.answer(1); await settle();
  assert.equal(c.retryEvicted(demands[0]!.key), false);
  for (const d of demands) c.remove(d.key);
  assert.equal(c.stats().sourceRecords, 0); assert.equal(c.stats().guardRecords, 0); assert.equal(c.stats().bookkeepingBytes, 128);
});

test('unretainable result keeps a primitive refusal without repeated source measurements or dispatch', async () => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 1500 } }); const d = demand('unretainable result', 1, true);
  c.observe(d); c.flush(); host.answer(0); await settle(); assert.equal(c.status(d.key)!.classificationVersion, undefined); assert.equal(c.workStatus(d.key).execution, 'acknowledged');
  assert.equal(c.status(d.key)!.acknowledgedVersion, undefined);
  assert.equal(c.status(d.key)!.protective, true);
  assert.equal(c.status(d.key)!.exact, false);
  assert.equal(c.status(d.key)!.execution, 'acknowledged');
  assert.equal(c.status(d.key)!.fallbackEligible, true);
  assert.equal(c.workStatus(d.key).fallbackEligible, true);
  assert.equal(c.stats().unsettledJobs, 0);
  assert.equal(c.stats().globalTransientBytes, 0);
  assert.deepEqual(host.acceptedClassifications, [host.generation], 'local retention pressure does not undo validated native success');
  const before = c.stats(), byteLength = Buffer.byteLength; let scans = 0;
  Buffer.byteLength = ((value: any, ...args: any[]) => { if (value === d.text) scans++; return (byteLength as any)(value, ...args); }) as typeof Buffer.byteLength;
  try { for (let i = 0; i < 30; i++) { c.observe(d); c.flush(); } } finally { Buffer.byteLength = byteLength; }
  assert.equal(scans, 0); assert.deepEqual(c.stats(), before); assert.equal(host.calls.length, 1);
  assert.deepEqual(host.acceptedClassifications, [host.generation]);
  c.remove(d.key); assert.equal(c.stats().guardRecords, 0); c.dispose(); assert.equal(c.stats().bookkeepingBytes, 0);
});

test('bookkeeping has byte admission, deterministic removal and no separate source count limit', () => {
  const { controller: c } = fixture({ maxBookkeepingBytes: 1400 });
  assert.equal(c.observe(demand('x', 1, true, 'first')), true);
  assert.equal(c.observe(demand('x', 1, true, 'second')), false);
  c.remove('first'); assert.equal(c.observe(demand('x', 1, true, 'second')), true);
  assert.ok(c.stats().bookkeepingBytes <= 1400); c.dispose(); assert.equal(c.stats().bookkeepingBytes, 0);
});

test('full raw path hint and exact64KiB logical line are transmitted without truncation', async () => {
  const { host, controller: c } = fixture(); const text = 'x'.repeat(HIGHLIGHT_LIMITS.sourceBytes);
  const d = { ...demand(text, 1, true), language: undefined, path: '/raw/source/example.json' };
  c.observe(d); assert.equal(host.calls.length, 0); c.flush();
  assert.deepEqual(host.calls[0]!.request.sources[0].hint, { path: d.path });
  assert.equal(host.calls[0]!.request.sources[0].text, text); host.answer(0); await settle();
  assert.equal(c.status('source')!.exact, true); assert.equal(c.stats().preparedBytes, HIGHLIGHT_LIMITS.sourceBytes);
  c.observe({ ...d, path: '/raw/source/example.rs' }); c.flush();
  assert.notEqual(host.calls[1]!.request.sources[0].generation, host.calls[0]!.request.sources[0].generation);
  assert.deepEqual(ranges(c), []); host.answer(1); await settle();
});

test('controller SOURCE frame preflight admits fitting ASCII without stringifying the structured request', async () => {
  const { host, controller: c } = fixture(); host.description.limits.request_bytes = 1024; host.description.limits.reply_bytes = 1024;
  const text = 'x'.repeat(300); const stringify = JSON.stringify; let encodes = 0;
  JSON.stringify = ((...args: any[]) => { encodes++; return (stringify as any)(...args); }) as typeof JSON.stringify;
  try { c.observe(demand(text, 1, true)); c.flush(); } finally { JSON.stringify = stringify; }
  assert.equal(encodes, 0); assert.equal(host.calls.length, 1);
  assert.ok(Buffer.byteLength(JSON.stringify(host.calls[0]!.request)) < 1024);
  assert.ok(6*Buffer.byteLength(text) > 1024); host.answer(0); await settle(); assert.equal(c.status('source')!.exact, true);
});

test('default source usefulness deadline is five minutes and no-start preserves newer waiting demand', async () => {
  const host = new Host(), c = new SourceExecution(host); fixtureControllers.add(c);
  c.observe(demand('first', 1, true)); c.flush(); assert.equal(host.calls[0]!.deadlineMs, 300000);
  c.observe(demand('first waiting', 2, true)); host.calls[0]!.reject(new RequestFailure('local preflight', 'not_started')); await settle();
  assert.equal(host.calls.length, 2); assert.equal(host.calls[1]!.request.sources[0].source_version, 2);
  host.answer(1); await settle(); c.observe(demand('first waiting', 2, true)); c.flush(); assert.equal(host.calls.length, 2);
});

test('local opening refusal frees its lease reservation; a later unknown blocks replay without provider reset', async () => {
  const { host, controller: c } = fixture(); host.description.limits.leases_per_route = 1;
  c.observe(demand('first')); c.flush(); c.observe(demand('second', 1, false, 'second')); c.flush(); assert.equal(host.calls.length, 1);
  host.calls[0]!.reject(new RequestFailure('local refusal', 'not_started')); await settle();
  assert.equal(host.calls.length, 2); assert.equal(c.stats().remoteLeases, 1); host.answer(1); await settle();
  c.observe(demand('first changed', 2)); c.remove('second'); c.flush(); host.answer(2); await settle();
  host.calls[3]!.reject(new RequestFailure('unknown')); await settle(); assert.equal(c.status('source')!.execution, 'unknown');
  c.observe(demand('first changed again', 3)); c.flush(); assert.equal(host.calls.length, 4);
  assert.equal(c.status('source')!.fallbackEligible, false); assert.equal(host.generation, 1);
});

test('reservation arithmetic uses tiny positions/facts rather than source allocation and rejects invalid arithmetic', () => {
  assert.equal(sourceReservation({ captureUnits: 32*1024*1024, replacementUnits: 3, inputUnits: 3, replacementBytes: 3,
    frameBytes: OCCIPITAL_LIMITS.wireBytes, decodedBytes: OCCIPITAL_LIMITS.retainedBytes }),
    2*(32*1024*1024 + 3 + 3) + 3 + 4*OCCIPITAL_LIMITS.wireBytes + OCCIPITAL_LIMITS.retainedBytes + 33792);
  assert.throws(() => sourceReservation({ captureUnits: -1, replacementUnits: 0, inputUnits: 0, replacementBytes: 0, frameBytes: 0, decodedBytes: 0 }));
});


test('completed tail never masquerades as stable prefix after provider replay and changed finite text', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('if', 1, true)); c.flush(); host.answer(0); await settle();
  host.generation++; c.observe(demand('if', 1, true)); c.flush(); assert.equal(host.calls.length, 1);
  assert.deepEqual(ranges(c), [[0, 2, true]]);
  c.observe(demand('iffy', 2, true)); c.flush(); assert.deepEqual(ranges(c), []);
  host.answer(1); await settle(); assert.equal(c.status('source')!.exact, true);
});

test('changed already-complete demand retires a pending one-shot instead of admitting its completed tail as prefix', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('if', 1, true)); c.flush();
  c.observe(demand('iffy', 2, true)); c.flush(); assert.equal(host.calls[0]!.signal!.aborted, true);
  host.answer(0); await settle(); assert.deepEqual(ranges(c), []); assert.equal(host.calls.length, 2);
  host.answer(1); await settle(); assert.equal(c.status('source')!.exact, true);
});

test('review F1: held physical source attempt forbids fallback for original, changed, retired and reused demand', async () => {
  for (const mode of ['original', 'changed', 'retired', 'reused']) {
    const { host, controller: c } = fixture(); c.observe(demand('a\nt')); c.flush();
    if (mode === 'changed') c.observe(demand('a\ntx', 2));
    if (mode === 'retired') c.observe({ ...demand('a\nt', 2), language: 'rust' });
    if (mode === 'reused') { c.remove('source'); c.observe(demand('new', 1, true)); }
    assert.equal(c.status('source')!.execution, 'unsettled', mode);
    assert.equal(c.status('source')!.fallbackEligible, false, mode);
    const held = c.stats().transientBytes; c.flush(); assert.equal(host.calls.length, 1);
    assert.equal(c.stats().transientBytes, held);
    host.calls[0]!.reject(new RequestFailure('explicit preflight proof', 'not_started')); await settle();
    if (mode !== 'original') {
      assert.equal(host.calls.length, 2); assert.equal(c.status('source')!.fallbackEligible, false);
      host.calls[1]!.reject(new RequestFailure('current attempt proof', 'not_started')); await settle();
    }
    assert.equal(c.status('source')!.execution, 'not_started'); assert.equal(c.status('source')!.fallbackEligible, true);
    c.dispose();
  }
});

test('review F2: real broker retire/publish preserves completed aliases without a new parser acknowledgement', async () => {
  const first = new Host(), next = new Host(); let publish!: () => void; let acquisitions = 0, closes = 0;
  const gate = new Promise<void>(resolve => { publish = resolve; });
  function transport(host: Host) {
    let endReason: 'closed' | undefined, resolveEnd!: (reason: 'closed') => void;
    const ended = new Promise<'closed'>(resolve => { resolveEnd = resolve; });
    return { ended, get endReason() { return endReason; }, request: (r: Record<string, unknown>, options?: { signal?: AbortSignal; deadlineMs?: number }) => r.op === 'describe'
      ? Promise.resolve({ v: PROTOCOL_VERSION, ticket: r.ticket, instance: description.instance, assets: description.assets, status: 'ok',
        body: semanticDescriptor(r.ticket, description.instance).body })
      : host.request(0, r, options), close: async () => { closes++; endReason = 'closed'; resolveEnd('closed'); } };
  }
  const broker = new ProviderBroker({ tryShared: async () => undefined, acquireOwned: async () => {
    if (++acquisitions === 1) return transport(first); await gate; return transport(next);
  } });
  const c = new SourceExecution(broker); fixtureControllers.add(c);
  try {
    await awaitFixture(broker.start()); const d = demand('echo x', 1, true); c.observe(d); c.flush(); first.answer(0); await settle();
    c.observe({ ...d, version: 2 }); const original = ranges(c); assert.deepEqual(original, [[0, 6, true]]);
    const generation = broker.snapshot().generation, loss = broker.provenLoss(generation);
    assert.equal(broker.snapshot().availability, 'transitioning'); assert.equal(broker.snapshot().generation, generation + 1);
    c.observe({ ...d, version: 2 }); c.flush(); assert.deepEqual(ranges(c), original);
    assert.equal(c.status('source')!.acknowledgedVersion, undefined);
    await awaitFixture(loss); assert.equal(acquisitions, 1, 'a completed alias alone is not useful recovery demand');
    assert.equal(broker.snapshot().generation, generation + 1);
    const replacement = broker.recover(); publish(); await awaitFixture(replacement);
    assert.equal(broker.snapshot().generation, generation + 2);
    c.observe({ ...d, version: 2 }); c.flush(); assert.deepEqual(ranges(c), original);
    assert.equal(c.status('source')!.exact, true); assert.equal(c.status('source')!.acknowledgedVersion, undefined);
    assert.equal(c.status('source')!.classificationVersion, 1);
    assert.equal(first.calls.length, 1); assert.equal(next.calls.length, 0); assert.equal(c.stats().dispatches, 1);
    assert.equal(c.stats().preparedBytes, 6);
  } finally { publish(); c.dispose(); await awaitFixture(broker.dispose()); }
  assert.equal(closes, 2);
});


test('review F3: identical newer snapshots before flush preserve initial work for the latest version', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('a\nt')); c.observe(demand('a\nt', 2)); c.flush();
  assert.equal(host.calls.length, 1); assert.equal(host.calls[0]!.request.sources[0].source_version, 2);
  host.answer(0); await settle(); assert.equal(c.status('source')!.exact, true); assert.equal(c.stats().preparedBytes, 3);
});

test('review F3: identical newer waiting text preserves one owed suffix after useful older acknowledgement', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('a\nt')); c.flush();
  c.observe(demand('a\ntx', 2)); c.observe(demand('a\ntx', 3)); host.answer(0); await settle();
  assert.equal(host.calls.length, 2); assert.equal(host.calls[1]!.request.append, 'x');
  assert.equal(host.calls[1]!.request.source_version, 3); assert.equal(host.calls[1]!.request.base_revision, 1);
  assert.deepEqual(ranges(c), [[0, 2, true]]); assert.equal(c.status('source')!.acknowledgedVersion, 1);
  host.answer(1); await settle(); assert.equal(c.status('source')!.exact, true); assert.equal(c.stats().preparedBytes, 4);
  assert.equal(c.stats().retention.prefixCopiedBytes, 0);
});

test('review F3: classified identical aliases retain full tail but never invent a newer remote acknowledgement', async () => {
  for (const complete of [false, true]) {
    const { host, controller: c } = fixture(); c.observe(demand('a\nt', 1, complete)); c.flush(); host.answer(0); await settle();
    const original = ranges(c), bytes = c.stats().preparedBytes;
    for (let version = 2; version <= 4; version++) {
      c.observe(demand('a\nt', version, complete)); c.flush(); assert.deepEqual(ranges(c), original);
      assert.equal(c.status('source')!.exact, true); assert.equal(c.status('source')!.version, version);
      assert.equal(c.status('source')!.acknowledgedVersion, 1); assert.equal(c.status('source')!.classificationVersion, 1);
      assert.equal(host.calls.length, 1); assert.equal(c.stats().preparedBytes, bytes);
    }
    if (!complete) {
      c.observe(demand('a\ntx', 5)); c.flush(); assert.deepEqual(ranges(c), [[0, 2, true]]);
      assert.equal(host.calls[1]!.request.append, 'x'); assert.equal(host.calls[1]!.request.base_revision, 1);
      assert.equal(host.calls[1]!.request.source_version, 5); host.answer(1); await settle();
      assert.equal(c.status('source')!.acknowledgedVersion, 5); assert.equal(c.status('source')!.exact, true);
    }
    c.dispose();
  }
});

test('review F3: repeated equal content while in flight aliases its real acknowledgement without a redundant append', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('a\nt')); c.flush(); c.observe(demand('a\nt', 2));
  host.answer(0); await settle(); assert.equal(host.calls.length, 1); assert.deepEqual(ranges(c), [[0, 2, true], [2, 3, true]]);
  assert.equal(c.status('source')!.exact, true); assert.equal(c.status('source')!.acknowledgedVersion, 1);
  c.observe(demand('a\nt', 3, true)); c.flush(); assert.equal(host.calls[1]!.request.append, '');
  assert.equal(host.calls[1]!.request.source_version, 3); assert.equal(host.calls[1]!.request.base_revision, 1);
  host.answer(1); await settle(); assert.equal(c.status('source')!.exact, true); assert.equal(c.stats().remoteLeases, 0);
  c.observe(demand('a\nt', 4, true)); c.flush(); assert.equal(host.calls.length, 2);
  assert.equal(c.status('source')!.acknowledgedVersion, 3); assert.equal(c.status('source')!.classificationVersion, 3);
});

test('review F3: equal version aliases cannot retry identical authoritative no-start work', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('a\nt')); c.flush(); c.observe(demand('a\nt', 2));
  host.fault(0, 'busy'); await settle(); assert.equal(host.calls.length, 1);
  assert.equal(c.status('source')!.execution, 'not_started'); assert.equal(c.status('source')!.fallbackEligible, true);
  for (let version = 3; version <= 8; version++) { c.observe(demand('a\nt', version)); c.flush(); }
  assert.equal(host.calls.length, 1); assert.equal(c.stats().preparedBytes, 3);
});

test('source changes notify once after two useful settlements, expose installed semantics/zero credits, and never on warm reads', async () => {
  let notices = 0; const snapshots: boolean[] = [], credits: number[][] = [];
  const { host, controller } = fixture({ onChange: () => {
    notices++; snapshots.push(controller.status('a')!.exact && controller.status('b')!.exact);
    const stats = controller.stats();
    credits.push([stats.unsettledJobs, stats.globalUnsettledJobs, stats.transientBytes, stats.globalTransientBytes]);
  } });
  controller.observe(demand('a', 1, true, 'a')); controller.observe(demand('b', 1, true, 'b')); controller.flush();
  assert.equal(notices, 0); host.answer(0); host.answer(1); await settle();
  assert.equal(notices, 1); assert.deepEqual(snapshots, [true]); assert.deepEqual(credits, [[0, 0, 0, 0]]);
  for (let i = 0; i < 10; i++) { controller.observe(demand('a', 1, true, 'a')); controller.status('a'); ranges(controller, 'a'); controller.stats(); controller.flush(); }
  await settle(); assert.equal(notices, 1); assert.equal(host.calls.length, 2);
});

test('source no-start and unknown terminal outcomes notify without inventing fallback permission', async () => {
  for (const execution of ['not_started', 'unknown'] as const) {
    let notices = 0; const { host, controller } = fixture({ onChange: () => { notices++; } });
    controller.observe(demand('tail')); controller.flush();
    host.calls[0]!.reject(new RequestFailure('fixed local reason', execution)); await settle();
    assert.equal(notices, 1); assert.equal(controller.status('source')!.fallbackEligible, execution === 'not_started');
    assert.equal(controller.stats().unsettledJobs, 0); controller.dispose();
  }
});

test('queued source notification cannot cross off/on or disposal, including stale completion after removal', async () => {
  let notices = 0; const { host, controller } = fixture({ onChange: () => { notices++; } });
  controller.observe(demand('first', 1, true)); controller.flush();
  const original = globalThis.queueMicrotask, queued: (() => void)[] = [];
  globalThis.queueMicrotask = callback => { queued.push(callback); };
  try {
    host.answer(0); await turn();
    assert.equal(controller.status('source')!.exact, true); assert.equal(notices, 0);
    controller.setEnabled(false); controller.setEnabled(true);
    while (queued.length) queued.shift()!(); assert.equal(notices, 0);
    controller.observe(demand('second', 2, true)); controller.flush(); host.answer(1); await turn();
    controller.dispose(); while (queued.length) queued.shift()!(); assert.equal(notices, 0);
  } finally { globalThis.queueMicrotask = original; }
  const other = fixture({ onChange: () => { notices++; } });
  other.controller.observe(demand('removed')); other.controller.flush(); other.controller.remove('source');
  assert.equal(other.controller.status('source'), undefined); assert.equal(notices, 0);
  other.host.answer(0); await settle(); assert.equal(notices, 0);
  // The obsolete open really created a lease: settle its required close too.
  assert.equal(other.host.calls.length, 2); assert.equal(other.host.calls[1]!.request.op, 'stream.close');
  other.host.answer(1); await settle();
  assert.equal(notices, 0); assert.equal(other.controller.stats().unsettledJobs, 0);
});

test('throwing source observer cannot prevent classification, credit release or later notifications', async () => {
  let notices = 0; const { host, controller } = fixture({ onChange: () => { notices++; throw Error('caller observer'); } });
  controller.observe(demand('one', 1, true)); controller.flush(); host.answer(0); await settle();
  assert.equal(controller.status('source')!.exact, true); assert.equal(controller.stats().unsettledJobs, 0);
  controller.observe(demand('two', 2, true)); controller.flush(); host.answer(1); await settle();
  assert.equal(controller.status('source')!.exact, true); assert.equal(notices, 2);
});

test('source observer is validated before ownership and an empty source needs no asynchronous notice', async () => {
  const host = new Host();
  assert.throws(() => new SourceExecution(host, { onChange: 1 as unknown as () => void }), /observer/);
  let notices = 0; const { controller } = fixture({ onChange: () => { notices++; } });
  controller.observe(demand('', 1, true)); controller.flush(); await settle();
  assert.equal(notices, 0); assert.equal(controller.stats().dispatches, 0);
});

function observedOwner(host: Host, onChange: () => void) {
  const controller = new SourceExecution(host, { onChange });
  controller.observe(demand('first', 1, true)); controller.flush();
  return new WeakRef(controller);
}
test('first source owner collects with its production notice externally held and another source owner active', async () => {
  assert.equal(typeof global.gc, 'function');
  let notices = 0; const firstHost = new Host(), first = observedOwner(firstHost, () => { notices++; });
  const second = fixture(); second.controller.observe(demand('still pending', 1, false, 'second')); second.controller.flush();
  const original = globalThis.queueMicrotask, queued: (() => void)[] = [];
  globalThis.queueMicrotask = callback => { queued.push(callback); };
  try { firstHost.answer(0); await turn(); assert.equal(queued.length, 2); }
  finally { globalThis.queueMicrotask = original; }
  for (let i = 0; i < 100; i++) { await turn(); global.gc!(); await turn(); if (!first.deref()) break; }
  assert.equal(first.deref(), undefined); assert.equal(second.controller.stats().unsettledJobs, 1);
  for (const callback of queued) callback();
  await settle(); assert.equal(notices, 0);
  second.host.answer(0); await settle();
  assert.equal(second.controller.status('second')!.exact, true);
});

test('obsolete source callback cannot clear newer pending notice before a second current settlement', async () => {
  let notices = 0; const exact: boolean[] = [], packets: string[][] = [];
  const { host, controller } = fixture({ onChange: keys => { notices++; packets.push([...keys]); exact.push(controller.status('b')!.exact && controller.status('c')!.exact); } });
  controller.observe(demand('first', 1, true)); controller.flush();
  const original = globalThis.queueMicrotask, queued: (() => void)[] = [];
  globalThis.queueMicrotask = callback => { queued.push(callback); };
  try {
    host.answer(0); await turn(); assert.equal(queued.length, 2);
    const oldContinuation = queued.shift()!, oldNotice = queued.shift()!;
    oldContinuation(); controller.setEnabled(false); controller.setEnabled(true);
    controller.observe(demand('second', 2, true, 'b')); controller.flush(); host.answer(1); await turn();
    assert.equal(queued.length, 2); oldNotice(); assert.equal(notices, 0);
    controller.observe(demand('third', 3, true, 'c')); controller.flush(); host.answer(2); await turn();
    assert.equal(queued.length, 3); // two continuations, still only one CURRENT notice.
    while (queued.length) queued.shift()!();
    assert.equal(notices, 1); assert.deepEqual(exact, [true]);
    assert.deepEqual(packets, [['b', 'c']], 'obsolete epoch cannot erase a current source key or deliver its old key');
  } finally { globalThis.queueMicrotask = original; }
});

test('CLOSE terminal reply releases its job without a stale source notice', async () => {
  const notices: string[][] = [];
  const { host, controller: c } = fixture({ deadlineMs: 1000, onChange: keys => notices.push([...keys]) });
  c.observe(demand('echo close\n')); c.flush();
  assert.equal(host.calls.length, 1);
  assert.equal(host.calls[0]!.request.op, 'stream.open');
  notices.length = 0;
  host.answer(0); await settle();
  assert.ok(notices.some(keys => keys.includes('source')), 'the live source observer delivers a positive change');
  assert.equal(c.stats().remoteLeases, 1);
  notices.length = 0;

  c.remove('source'); c.flush();
  assert.equal(host.calls.length, 2);
  assert.equal(host.calls[1]!.request.op, 'stream.close');
  const heldTransientBytes = c.stats().transientBytes;
  const heldGlobalTransientBytes = c.stats().globalTransientBytes;
  assert.ok(heldTransientBytes > 0);
  assert.ok(heldGlobalTransientBytes > 0);
  assert.equal(heldTransientBytes, heldGlobalTransientBytes);
  const completion = c.whenSettled();
  let completed = false; void completion.then(() => { completed = true; });
  c.flush(); await settle();
  notices.length = 0;
  assert.equal(completed, false);
  assert.equal(c.stats().unsettledJobs, 1);
  assert.equal(c.stats().globalUnsettledJobs, 1);
  assert.equal(c.stats().transientBytes, heldTransientBytes);
  assert.equal(c.stats().globalTransientBytes, heldGlobalTransientBytes);

  host.answer(1);
  assert.equal(await awaitFixture(completion), true);
  await settle();
  assert.deepEqual(notices, []);
  c.flush(); await settle();
  assert.equal(host.calls.length, 2, 'a settled CLOSE is neither repeated nor redispatched');
  const stats = c.stats();
  assert.equal(stats.unsettledJobs, 0);
  assert.equal(stats.globalUnsettledJobs, 0);
  assert.equal(stats.transientBytes, 0);
  assert.equal(stats.globalTransientBytes, 0);
  assert.equal(stats.remoteLeases, 0);
  assert.equal(stats.pendingCloses, 0);
  c.dispose();
});

test('classification success is emitted only after full source validation, never warm cached visits or stream close', async () => {
  const {host, controller:c} = fixture(); c.observe(demand('a\nt')); c.flush();
  assert.deepEqual(host.acceptedClassifications, []); host.answer(0); await settle();
  assert.deepEqual(host.acceptedClassifications, [host.generation]);
  for (let i=0; i<10; i++) { c.observe(demand('a\nt')); c.flush(); ranges(c); }
  assert.deepEqual(host.acceptedClassifications, [host.generation]); assert.equal(host.calls.length, 1);
  c.remove('source'); c.flush(); assert.equal(host.calls[1]!.request.op, 'stream.close');
  host.answer(1); await settle(); assert.deepEqual(host.acceptedClassifications, [host.generation]);
});

for (const outcome of ['malformed','wrong_coverage','wrong_vocabulary','wrong_revision','not_started','started','unknown','stale_provider','removed','disabled'] as const)
  test(`classification success is not emitted for ${outcome} source outcome`, async () => {
    const {host, controller:c} = fixture(); c.observe(demand('hello', 1, true)); c.flush();
    if (outcome==='malformed') host.calls[0]!.resolve({});
    else if (outcome==='wrong_coverage' || outcome==='wrong_vocabulary' || outcome==='wrong_revision') {
      const call = host.calls[0]!, resolve = call.resolve;
      call.resolve = (raw: any) => {
        call.resolve = resolve; // Do not intercept the common afterEach's later empty settlement.
        const chunk = raw.body.sources[0];
        if (outcome==='wrong_coverage') chunk.runs = [1, 0];
        if (outcome==='wrong_vocabulary') raw.body.vocabulary = 'b'.repeat(64);
        if (outcome==='wrong_revision') chunk.revision++;
        resolve(raw);
      };
      host.answer(0);
    }
    else if (outcome==='not_started' || outcome==='started') host.fault(0, 'busy', outcome);
    else if (outcome==='unknown') host.calls[0]!.reject(new Error('uncertain dispatched source'));
    else {
      if (outcome==='stale_provider') host.generation++;
      if (outcome==='removed') c.remove('source');
      if (outcome==='disabled') c.setEnabled(false);
      host.answer(0);
    }
    await settle(); assert.deepEqual(host.acceptedClassifications, []);
  });


test('source observer identifies only changed keys and coalesces two current completions', async () => {
  const observed: string[][] = [];
  const { host, controller } = fixture({ onChange: (keys: readonly string[] = []) => { observed.push([...keys]); } });
  controller.observe(demand('a', 1, true, 'a')); controller.observe(demand('b', 1, true, 'b')); controller.flush();
  assert.equal(observed.length, 0);
  host.answer(0); host.answer(1); await settle();
  assert.deepEqual(observed.map(keys => keys.toSorted()), [['a', 'b']]);
  const before = controller.stats();
  controller.observe(demand('a', 1, true, 'a')); controller.flush(); await settle();
  assert.deepEqual(observed.map(keys => keys.toSorted()), [['a', 'b']]); assert.deepEqual(controller.stats(), before);
});

test('queued keyed notification removes a retired source without losing its current sibling', async () => {
  const observed: string[][] = [], queued: (() => void)[] = [];
  const { host, controller } = fixture({ onChange: (keys: readonly string[] = []) => { observed.push([...keys]); } });
  const original = global.queueMicrotask; global.queueMicrotask = callback => { queued.push(callback); };
  try {
    controller.observe(demand('a', 1, true, 'a')); controller.observe(demand('b', 1, true, 'b')); controller.flush();
    host.answer(0); host.answer(1); await Promise.resolve(); await Promise.resolve();
    assert.equal(controller.status('a')!.exact, true); assert.equal(controller.status('b')!.exact, true);
    assert.ok(queued.length); controller.remove('a');
    while (queued.length) queued.shift()!();
    assert.deepEqual(observed, [['b']]);
    controller.observe(demand('new', 1, true, 'a')); controller.flush(); host.answer(2);
    await Promise.resolve(); await Promise.resolve(); controller.remove('a');
    while (queued.length) queued.shift()!();
    assert.deepEqual(observed, [['b']], 'retirement after settlement cannot paint a recycled key');
  } finally { global.queueMicrotask = original; }
});

test('keyed terminal refusal identifies the failed source but not a warm unrelated owner', async () => {
  const observed: string[][] = [];
  const { host, controller } = fixture({ onChange: (keys: readonly string[] = []) => { observed.push([...keys]); } });
  controller.observe(demand('a', 1, true, 'a')); controller.flush(); host.answer(0); await settle(); observed.length = 0;
  controller.observe(demand('b', 1, true, 'b')); controller.flush(); host.fault(1, 'busy'); await settle();
  assert.deepEqual(observed, [['b']]);
  assert.equal(controller.status('a')!.exact, true); assert.equal(controller.status('b')!.fallbackEligible, true);
});

test('a source completion observed reentrantly belongs to a fresh notification packet', async () => {
  const observed: string[][] = [];
  const { host, controller } = fixture({ onChange: (keys: readonly string[] = []) => {
    observed.push([...keys]);
    if (observed.length === 1) {
      controller.observe(demand('b', 1, true, 'b')); controller.flush(); host.answer(1);
    }
  } });
  controller.observe(demand('a', 1, true, 'a')); controller.flush(); host.answer(0); await settle();
  assert.deepEqual(observed, [['a'], ['b']]);
  assert.equal(controller.status('a')!.exact, true); assert.equal(controller.status('b')!.exact, true);
  assert.equal(controller.stats().globalUnsettledJobs, 0);
});


test('canonical work permission survives off, unknown settlement and permits unrelated fresh fallback', async () => {
  const packets: string[][] = [];
  const { host, controller: c } = fixture({ onChange: keys => packets.push([...keys]) });
  c.observe(demand('x', 1, true)); c.flush(); c.setEnabled(false);
  assert.equal(c.status('source'), undefined);
  assert.equal(c.workStatus('source').execution, 'unsettled');
  assert.equal(c.workStatus('source').fallbackEligible, false);
  assert.equal(c.workStatus('fresh').fallbackEligible, true);
  assert.equal(c.stats().retention.retainedBytes, 0);
  assert.ok(c.stats().bookkeepingBytes > 128, 'retired primitive evidence remains charged');
  host.calls[0]!.reject(new RequestFailure('unknown after cancellation')); await settle();
  assert.equal(c.workStatus('source').execution, 'unknown');
  assert.equal(c.workStatus('source').fallbackEligible, false);
  assert.deepEqual(packets, [['source']]);
  c.dispose(); assert.equal(c.stats().sourceRecords, 0); assert.equal(c.stats().bookkeepingBytes, 0);
});

test('canonical retired settlement distinguishes validated completion, no-start, malformed and started outcomes', async () => {
  for (const outcome of ['complete', 'not_started', 'malformed', 'started', 'forged', 'old_not_started'] as const) {
    const packets: string[][] = [];
    const { host, controller: c } = fixture({ onChange: keys => packets.push([...keys]) });
    c.observe(demand('x', 1, true)); c.flush(); c.setEnabled(false);
    if (outcome === 'complete') host.answer(0);
    else if (outcome === 'not_started') host.fault(0, 'busy');
    else if (outcome === 'started') host.fault(0, 'engine_failure', 'started');
    else if (outcome === 'forged') host.calls[0]!.reject({ execution: 'not_started' });
    else if (outcome === 'old_not_started') host.calls[0]!.resolve({ v: PROTOCOL_VERSION, ticket: 'old-ticket', instance: description.instance,
      assets: description.assets, status: 'error', error: { code: 'busy', execution: 'not_started' } });
    else host.calls[0]!.resolve({ status: 'ok' });
    await settle();
    assert.equal(c.workStatus('source').fallbackEligible, outcome === 'complete' || outcome === 'not_started', outcome);
    assert.equal(c.workStatus('source').execution, outcome === 'complete' ? 'acknowledged' : outcome === 'not_started' ? 'not_started' : outcome === 'started' ? 'started' : 'unknown');
    assert.deepEqual(host.acceptedClassifications, []);
    assert.deepEqual(ranges(c), []); assert.equal(c.stats().retention.entries, 0);
    assert.equal(c.stats().committedLineCalls, 0); assert.equal(c.stats().tailCalls, 0);
    assert.deepEqual(packets, [['source']]); c.dispose();
  }
});


test('terminal shared unknown survives provider changes and later no-start; pending alone is not sticky unknown', async () => {
  for (const terminalUnknown of [true, false]) {
    const { host, controller: c } = fixture();
    host.snapshot = () => ({ availability: host.ready ? 'ready' : 'initializing', reason: host.ready ? 'ready' : 'initializing',
      generation: host.generation, kind: 'shared', initialShared: true, description: host.ready ? host.description : undefined });
    c.observe(demand('x', 1, true)); c.flush();
    if (terminalUnknown) { host.calls[0]!.reject(new RequestFailure('shared unknown')); await settle(); }
    host.generation++; host.ready = false;
    c.observe(demand('x', 1, true));
    assert.equal(c.workStatus('source').fallbackEligible, false);
    if (!terminalUnknown) { host.answer(0); await settle(); assert.equal(c.workStatus('source').fallbackEligible, true); }
    host.ready = true; c.flush(); host.fault(1, 'busy'); await settle();
    assert.equal(c.workStatus('source').fallbackEligible, !terminalUnknown);
    c.ownedStopped(host.generation); assert.equal(c.workStatus('source').fallbackEligible, !terminalUnknown, 'owned reap never clears shared unknown');
    c.setEnabled(false); c.setEnabled(true);
    assert.equal(c.workStatus('source').fallbackEligible, !terminalUnknown);
    c.remove('source'); assert.equal(c.workStatus('source').fallbackEligible, true, 'explicit owner removal ends its evidence');
    assert.deepEqual(host.acceptedClassifications, []); c.dispose();
  }
});

test('matching owned-stop receipt clears old unknown SOURCE without clearing a newer unsettled job', async () => {
  const packets: string[][] = [];
  const { host, controller: c } = fixture({ onChange: keys => packets.push([...keys]) });
  c.observe(demand('x', 1, true)); c.flush(); const generation = host.generation;
  host.calls[0]!.reject(new RequestFailure('owned unknown')); await settle(); c.setEnabled(false);
  assert.equal(c.workStatus('source').fallbackEligible, false);
  c.ownedStopped(generation + 1); assert.equal(c.workStatus('source').fallbackEligible, false);
  c.ownedStopped(generation); await settle(); assert.equal(c.workStatus('source').fallbackEligible, true);
  c.setEnabled(true); host.generation++; c.observe(demand('x', 1, true)); c.flush();
  c.ownedStopped(generation); assert.equal(c.workStatus('source').execution, 'unsettled');
  assert.equal(c.workStatus('source').fallbackEligible, false);
  host.fault(1, 'busy'); await settle(); assert.equal(c.workStatus('source').fallbackEligible, true);
  assert.deepEqual(host.acceptedClassifications, []); assert.ok(packets.length >= 2);
});

function retiredCaptureOwner(host: Host) {
  const c = new SourceExecution(host); c.observe(demand('x', 1, true)); c.flush(); c.setEnabled(false);
  const job = (c as unknown as { jobs: Map<number, { source?: object }> }).jobs.values().next().value!;
  return { owner: new WeakRef(c), payload: new WeakRef(job.source!) };
}
test('first off owner GC releases necessary retired-validation payload while retained callback keeps physical credit', async () => {
  assert.equal(typeof global.gc, 'function');
  const firstHost = new Host(), first = retiredCaptureOwner(firstHost), second = fixture();
  second.controller.observe(demand('y', 1, true)); second.controller.flush();
  const credit = second.controller.stats().globalTransientBytes;
  for (let i = 0; i < 60; i++) { await turn(); global.gc!(); await turn(); }
  assert.equal(first.owner.deref(), undefined); assert.equal(first.payload.deref(), undefined);
  assert.equal(second.controller.stats().globalTransientBytes, credit);
  assert.equal(second.controller.stats().globalBookkeepingBytes, second.controller.stats().bookkeepingBytes);
  firstHost.calls[0]!.resolve({}); await settle();
  assert.equal(second.controller.stats().globalUnsettledJobs, 1);
  second.host.answer(0); await settle(); assert.equal(second.controller.stats().globalUnsettledJobs, 0);
});

test('explicit owner/key reuse rejects stale terminal authority and disposal drops validation payload without early credit release', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('x', 1, true)); c.flush();
  c.remove('source'); c.observe(demand('y', 1, true));
  assert.equal(c.workStatus('source').execution, 'unsettled');
  host.calls[0]!.reject(new RequestFailure('old owner unknown')); await settle();
  assert.equal(host.calls.length, 2); assert.equal(c.workStatus('source').execution, 'unsettled');
  host.fault(1, 'busy'); await settle(); assert.equal(c.workStatus('source').fallbackEligible, true);
  c.observe(demand('z', 2, true)); c.flush();
  const jobs = (c as unknown as { jobs: Map<number, { source?: object }> }).jobs;
  assert.ok([...jobs.values()][0]!.source);
  const credit = c.stats().transientBytes; c.dispose();
  assert.equal([...jobs.values()][0]!.source, undefined); assert.equal(c.stats().transientBytes, credit);
  host.calls[2]!.resolve({}); await settle(); assert.equal(c.stats().transientBytes, 0); assert.equal(c.stats().bookkeepingBytes, 0);
});


test('validated old completion notifies current fallback permission across provider retirement without useful credit', async () => {
  const packets: string[][] = [];
  const { host, controller: c } = fixture({ onChange: keys => packets.push([...keys]) });
  c.observe(demand('x', 1, true)); c.flush();
  host.generation++; host.ready = false; c.observe(demand('x', 1, true));
  assert.equal(c.workStatus('source').fallbackEligible, false);
  host.answer(0); await settle();
  assert.equal(c.workStatus('source').fallbackEligible, true); assert.deepEqual(packets, [['source']]);
  assert.deepEqual(host.acceptedClassifications, []); assert.deepEqual(ranges(c), []); assert.equal(host.calls.length, 1);
});

test('owned stopped pending capture drops payload and notifies off permission without early physical-credit release', async () => {
  const packets: string[][] = [];
  const { host, controller: c } = fixture({ onChange: keys => packets.push([...keys]) });
  c.observe(demand('x', 1, true)); c.flush(); c.setEnabled(false);
  const credit = c.stats().transientBytes;
  c.ownedStopped(host.generation); await settle();
  assert.equal(c.workStatus('source').fallbackEligible, true); assert.deepEqual(packets, [['source']]);
  assert.equal(c.stats().captures, 0); assert.equal(c.stats().transientBytes, credit);
  host.calls[0]!.reject(new RequestFailure('old uncertain cancellation')); await settle();
  assert.equal(c.workStatus('source').fallbackEligible, true); assert.equal(c.stats().transientBytes, 0);
  assert.deepEqual(host.acceptedClassifications, []); assert.deepEqual(packets, [['source']]);
});


test('dispose preserves only required pending-open validation capture until validated remote lease cleanup settles', async () => {
  const { host, controller: c } = fixture(); c.observe(demand('x', 1, false)); c.flush();
  const credit = c.stats().transientBytes; c.dispose();
  assert.equal(c.stats().sourceRecords, 0); assert.equal(c.stats().retention.retainedBytes, 0);
  assert.equal(c.stats().captures, 1, 'required physical cleanup capture remains under its existing credit');
  assert.equal(c.stats().transientBytes, credit); assert.equal(c.workStatus('source').fallbackEligible, false);
  host.answer(0); await settle();
  assert.equal(host.calls.length, 2); assert.equal(host.calls[1]!.request.op, 'stream.close');
  assert.deepEqual(host.acceptedClassifications, []); assert.deepEqual(ranges(c), []);
  host.answer(1); await settle(); assert.equal(c.stats().remoteLeases, 0);
  assert.equal(c.stats().captures, 0); assert.equal(c.stats().globalTransientBytes, 0); assert.equal(c.stats().bookkeepingBytes, 0);
});


test('canonical correction F1: ready dirty demand forbids Pi before explicit native flush', async () => {
  const { host, controller: c } = fixture();
  c.observe(demand('x', 1, true));
  assert.equal(host.calls.length, 0);
  assert.equal(c.workStatus('source').fallbackEligible, false);
  assert.equal(c.workStatus('fresh').fallbackEligible, true);
  c.flush(); assert.equal(host.calls.length, 1);
  assert.equal(c.workStatus('source').fallbackEligible, false);
  host.fault(0, 'busy'); await settle();
  assert.equal(c.workStatus('source').fallbackEligible, true, 'terminal no-start is not queued native demand');
  c.observe(demand('x', 1, true)); c.flush(); assert.equal(host.calls.length, 1);
});

test('canonical correction F1: native capacity wait forbids Pi until its queued job settles no-start', async () => {
  const { host, controller: c } = fixture();
  for (const key of ['first', 'second', 'third']) c.observe(demand('x', 1, true, key));
  c.flush(); assert.equal(host.calls.length, 2); assert.equal(c.stats().captures, 2);
  assert.equal(c.workStatus('first').fallbackEligible, false);
  host.answer(0); await settle();
  assert.equal(host.calls.length, 3); assert.equal(host.calls[2]!.request.sources[0].text, 'x');
  assert.equal(c.workStatus('first').fallbackEligible, false);
  host.fault(2, 'busy'); await settle(); assert.equal(c.workStatus('first').fallbackEligible, true);
  host.answer(1); await settle();
});

for (const proof of ['owned_stop', 'validated_reply', 'typed_no_start', 'local_no_start'] as const) {
  test(`canonical correction F2: reobserve unavailable provider before ${proof} initializes only current execution`, async () => {
    for (const identityChange of [false, true]) {
      const packets: string[][] = [];
      const { host, controller: c } = fixture({ onChange: keys => packets.push([...keys]) });
      c.observe(demand('x', 1, true)); c.flush(); const credit = c.stats().transientBytes;
      c.setEnabled(false); assert.equal(c.stats().retention.retainedBytes, 0);
      host.generation++; host.ready = false; c.setEnabled(true);
      c.observe({ ...demand('x', 1, true), ...(identityChange ? { language: 'rust' } : {}) });
      assert.equal(c.workStatus('source').execution, 'unsettled');
      assert.equal(c.workStatus('source').fallbackEligible, false, 'prior held attempt remains authoritative');
      assert.equal(c.stats().transientBytes, credit); assert.equal(host.calls.length, 1);
      if (proof === 'owned_stop') c.ownedStopped(1);
      else if (proof === 'validated_reply') host.answer(0);
      else if (proof === 'typed_no_start') host.fault(0, 'busy');
      else host.calls[0]!.reject(new RequestFailure('local preflight', 'not_started'));
      await settle();
      assert.equal(c.workStatus('source').execution, proof === 'validated_reply' ? 'acknowledged' : 'not_started',
        'captured execution remains truthful even though the unavailable target has no accepted semantics');
      assert.equal(c.status('source')!.acknowledgedVersion, undefined);
      assert.equal(c.status('source')!.classificationVersion, undefined); assert.equal(c.status('source')!.exact, false);
      assert.equal(c.workStatus('source').fallbackEligible, true);
      assert.deepEqual(packets, [['source']]); assert.equal(host.calls.length, 1);
      assert.deepEqual(host.acceptedClassifications, []); assert.deepEqual(ranges(c), []);
      assert.equal(c.stats().committedLineCalls, 0); assert.equal(c.stats().tailCalls, 0);
      if (proof === 'owned_stop') {
        assert.equal(c.stats().transientBytes, credit, 'reaping proof does not invent RPC settlement');
        host.calls[0]!.reject(new RequestFailure('old cancellation after reap')); await settle();
        assert.equal(c.workStatus('source').fallbackEligible, true); assert.deepEqual(packets, [['source']]);
      }
      assert.equal(c.stats().transientBytes, 0); c.dispose(); assert.equal(c.stats().bookkeepingBytes, 0);
    }
  });
}

test('canonical correction permission preserves fresh off startup unavailable and admission-refused no-start', () => {
  const { host, controller: c } = fixture();
  assert.equal(c.workStatus('fresh').fallbackEligible, true);
  host.ready = false; c.observe(demand('x', 1, true));
  assert.equal(c.workStatus('source').fallbackEligible, true, 'startup does not queue dispatchable native work');
  host.snapshot = () => ({ generation: host.generation, availability: 'unavailable', reason: 'optional_unavailable', initialShared: false });
  assert.equal(c.workStatus('source').fallbackEligible, true);
  c.setEnabled(false); assert.equal(c.workStatus('source').fallbackEligible, true); c.setEnabled(true);
  const refused = fixture({ maxTransientBytes: 128 });
  refused.controller.observe(demand('x', 1, true)); refused.controller.flush();
  assert.equal(refused.host.calls.length, 0);
  assert.equal(refused.controller.workStatus('source').fallbackEligible, true, 'local no-start admission refusal remains distinct');
});


test('canonical correction F2 guards retain old unknown evidence until exact owned proof, never shared proof', async () => {
  for (const kind of ['owned', 'shared'] as const) {
    const { host, controller: c } = fixture();
    host.snapshot = () => ({ availability: host.ready ? 'ready' : 'initializing', reason: host.ready ? 'ready' : 'initializing',
      generation: host.generation, kind, initialShared: kind === 'shared', description: host.ready ? host.description : undefined });
    c.observe(demand('x', 1, true)); c.flush();
    host.calls[0]!.reject(new RequestFailure('old terminal unknown')); await settle();
    c.setEnabled(false); host.generation++; host.ready = false; c.setEnabled(true);
    c.observe({ ...demand('x', 1, true), language: 'rust' });
    assert.equal(c.workStatus('source').execution, 'unknown'); assert.equal(c.workStatus('source').fallbackEligible, false);
    c.ownedStopped(2); assert.equal(c.workStatus('source').fallbackEligible, false, 'unrelated receipt is not old-work proof');
    c.ownedStopped(1); await settle();
    assert.equal(c.workStatus('source').fallbackEligible, kind === 'owned');
    assert.deepEqual(host.acceptedClassifications, []); assert.equal(host.calls.length, 1); c.dispose();
  }
});

for (const guard of ['transient', 'source-limit'] as const) {
  test(`local ${guard} refusal allows SOURCE fallback without a request and notifies once`, async () => {
    const notices: string[][] = [];
    const { host, controller } = fixture({ ...(guard === 'transient' ? { maxTransientBytes: 128 } : {}), onChange: keys => { notices.push([...keys]); } });
    if (guard === 'source-limit') host.description.limits.source_bytes = 1;
    controller.observe(demand('xy', 1, true));
    assert.equal(controller.workStatus('source').fallbackEligible, guard === 'source-limit', 'a local source-size refusal is known before scheduling, while transient budget waits for admission');
    controller.flush(); await settle();
    assert.equal(controller.workStatus('source').fallbackEligible, true);
    assert.deepEqual(notices, [['source']]); assert.equal(host.calls.length, 0);
    controller.flush(); await settle();
    assert.deepEqual(notices, [['source']]);
  });
}
test('local native admission after credit wake reports refusal and preserves its validated peer', async () => {
  const notices: string[] = [];
  const { host, controller } = fixture({ onChange: keys => { notices.push(...keys); } });
  controller.observe(demand('x', 1, true, 'peer')); controller.flush();
  controller.observe(demand('x', 1, true, 'busy-peer')); controller.flush();
  controller.observe(demand('xy', 1, true, 'waiting'));
  controller.flush(); assert.equal(host.calls.length, 2);
  assert.equal(controller.workStatus('waiting').fallbackEligible, false);
  host.description.limits.source_bytes = 1;
  host.answer(0); await settle();
  assert.equal(controller.workStatus('waiting').fallbackEligible, true);
  assert.equal(controller.status('peer')?.exact, true);
  assert.equal(notices.filter(key => key === 'waiting').length, 1);
  assert.equal(notices.filter(key => key === 'peer').length, 1);
  assert.equal(host.calls.length, 2);
  controller.flush(); await settle(); assert.equal(notices.filter(key => key === 'waiting').length, 1);
  host.answer(1); await settle();
  assert.equal(controller.status('busy-peer')?.exact, true);
});

for (const origin of ['deliberate retirement', 'ordinary loss'] as const) test(`queued native priority: ${origin} preserves never-dispatched fallback across reacquisition`, async () => {
  const { host, controller: c } = fixture(), original = host.snapshot.bind(host);
  let availability: 'initializing' | 'transitioning' | 'unavailable' = 'initializing';
  host.snapshot = () => ({ ...original(), kind: 'shared', ...(host.ready ? {} : { availability }) });
  c.observe(demand('held peer', 1, true, 'held-peer')); c.flush();
  c.observe(demand('queued text', 1, true, 'queued'));
  assert.equal(host.calls.length, 1, 'the second input is admitted but has never dispatched');
  assert.equal(c.workStatus('queued').execution, 'not_started');
  assert.equal(c.workStatus('queued').fallbackEligible, false, 'ready native work has its normal priority');
  const bytes = c.stats().transientBytes;
  c.suspend();
  if (origin === 'deliberate retirement') c.retireProvider(host.generation, 'suspended');
  host.ready = false; host.generation++;
  host.calls[0]!.reject(new Error(origin)); await settle();
  assert.equal(c.stats().unsettledJobs, 0);
  assert.equal(c.stats().transientBytes, 0); assert.ok(bytes > 0);
  c.resume(); await settle();
  for (const phase of ['initializing', 'transitioning'] as const) {
    availability = phase;
    assert.equal(c.workStatus('queued').execution, 'not_started');
    assert.equal(c.workStatus('queued').fallbackEligible, origin === 'ordinary loss', phase);
  }
  assert.equal(host.calls.length, 1);
  availability = 'unavailable'; c.flush();
  assert.equal(c.workStatus('queued').fallbackEligible, true, 'failed acquisition permits only this never-started input');
  assert.equal(c.workStatus('held-peer').fallbackEligible, false, 'the held shared peer has separate execution authority');
  host.ready = true; host.generation++;
  if (origin === 'ordinary loss') c.observe(demand('queued text', 1, true, 'queued'));
  c.flush();
  const queued = host.calls.findIndex(call => call.request.sources?.[0]?.text === 'queued text');
  assert.ok(queued >= 1, 'actual ready reconciliation can start the queued input');
  assert.equal(host.calls.filter(call => call.request.sources?.[0]?.text === 'queued text').length, 1);
  for (let index = 1; index < host.calls.length; index++) host.answer(index);
  assert.equal(await c.whenSettled(), true);
  assert.equal(c.status('queued')?.exact, true);
});


test('intentional shared withdrawal: unfunded observation preserves the barrier and funded readmission after payload loss ends its input scope', async () => {
  const { host, controller: c } = fixture({ maxBookkeepingBytes: 1300 });
  const original = host.snapshot.bind(host); let availability: 'initializing' | 'unavailable' = 'initializing';
  host.snapshot = () => host.ready ? { ...original(), kind: 'shared' } : { ...original(), kind: 'shared', availability };
  assert.equal(c.observe(demand('pending', 1, true)), true); c.flush();
  assert.equal(host.calls.length, 1);
  c.suspend(); c.retireProvider(host.generation, 'suspended'); host.ready = false; host.generation++;
  host.calls[0]!.reject(new Error('deliberate close')); await settle(); c.resume(); await settle();
  availability = 'unavailable'; c.flush();
  assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
  assert.equal(c.workStatus('source').execution, 'unsettled');
  assert.equal(c.workStatus('source').fallbackEligible, false, 'unavailability waives priority only, not the held-withdrawal residue');
  assert.equal(c.observe({ ...demand('pending', 2, true), path: 'x'.repeat(100) }), false);
  assert.equal(c.borrowSource('source'), undefined, 'real metadata refusal removes the old native text');
  assert.equal(c.workStatus('source').execution, 'unsettled');
  assert.equal(c.workStatus('source').fallbackEligible, false, 'unfunded observation supplies no new admitted input');
  assert.equal(c.observe(demand('pending', 3, true)), true);
  assert.equal(c.borrowSource('source')?.text, 'pending');
  assert.equal(c.workStatus('source').execution, 'not_started');
  assert.equal(c.workStatus('source').fallbackEligible, true, 'funded readmission needs no proof of inequality to end the old input scope');
  assert.equal(host.calls.length, 1, 'readmission and permission inspection dispatch no native work');
});

for (const operation of ['source', 'close'] as const) test(`physical settlement: ${operation} retains same-key exclusion during synchronous worker retirement`, async () => {
  const host = new Host(); let closes = 0;
  let endReason: 'closed' | undefined, resolveEnd!: (reason: 'closed') => void;
  const ended = new Promise<'closed'>(resolve => { resolveEnd = resolve; });
  const transport = { ended, get endReason() { return endReason; },
    request: (request: Record<string, unknown>, options?: { signal?: AbortSignal; deadlineMs?: number }) => request.op === 'describe'
      ? Promise.resolve(semanticDescriptor(request.ticket, description.instance)) : host.request(0, request, options),
    close: async () => { closes++; endReason = 'closed'; resolveEnd('closed'); for (const call of host.calls) call.reject(new RequestFailure('cleanup', 'not_started')); } };
  let c!: SourceExecution;
  const observed: { logical: number; physical: number; beforeBytes: number; afterBytes: number; callsBefore: number; callsAfter: number; fallback: boolean }[] = [];
  const broker = new ProviderBroker({ tryShared: async () => undefined, acquireOwned: async () => transport,
    onRetired(generation, origin) {
      c.retireProvider(generation, origin);
      if (origin !== 'worker_unavailable') return;
      const before = c.stats(), callsBefore = host.calls.length, fallback = c.workStatus('source').fallbackEligible;
      c.observe(demand('new current input', 2, true)); c.flush();
      observed.push({ logical: before.unsettledJobs, physical: before.globalUnsettledJobs, beforeBytes: before.transientBytes,
        afterBytes: c.stats().transientBytes, callsBefore, callsAfter: host.calls.length, fallback });
      c.suspend();
    } });
  c = new SourceExecution(broker); fixtureControllers.add(c);
  try {
    await awaitFixture(broker.start()); c.observe(demand('old input', 1, operation === 'source')); c.flush();
    if (operation === 'close') { host.answer(0); await settle(); c.remove('source'); c.flush(); }
    const fault = host.calls.length - 1;
    assert.equal(host.calls[fault]!.request.op, operation === 'source' ? 'highlight' : 'stream.close');
    host.fault(fault, 'worker_gone', 'not_started'); await settle();
    assert.equal(observed.length, 1);
    const during = observed[0]!;
    assert.equal(during.logical, 0, 'faulting operation leaves logical membership before broker retirement');
    assert.equal(during.physical, 1); assert.ok(during.beforeBytes > 0);
    assert.equal(during.callsAfter, during.callsBefore, 'same-key SOURCE cannot start before the receiver-free physical finally');
    assert.equal(during.afterBytes, during.beforeBytes, 'retirement does not create another reservation');
    if (operation === 'source') assert.equal(during.fallback, false, 'held SOURCE keeps its physical fallback veto');
    assert.equal(c.stats().globalUnsettledJobs, 0); assert.equal(c.stats().transientBytes, 0); assert.equal(closes, 1);
  } finally { c.dispose(); await awaitFixture(broker.dispose()); for (const call of host.calls) call.reject(new RequestFailure('cleanup', 'not_started')); await settle(); }
});

for (const incarnation of ['current', 'reused'] as const) test(`physical settlement: ${incarnation} key permission delivery follows physical refund on a healthy route`, async () => {
  const host = new Host(); let endReason: 'closed' | undefined, resolveEnd!: (reason: 'closed') => void;
  const ended = new Promise<'closed'>(resolve => { resolveEnd = resolve; });
  const broker = new ProviderBroker({ tryShared: async () => undefined, acquireOwned: async () => ({
    ended, get endReason() { return endReason; },
    request: (request: Record<string, unknown>, options?: { signal?: AbortSignal; deadlineMs?: number }) => request.op === 'describe'
      ? Promise.resolve(semanticDescriptor(request.ticket, description.instance)) : host.request(0, request, options),
    close: async () => { endReason = 'closed'; resolveEnd('closed'); for (const call of host.calls) call.reject(new RequestFailure('cleanup', 'not_started')); },
  }) });
  let c!: SourceExecution, reentered = false, notices = 0;
  const observations: { phase: string; logical: number; physical: number; bytes: number; execution: string }[] = [];
  const capture = (phase: string) => { const stats = c.stats(); observations.push({ phase, logical: stats.unsettledJobs,
    physical: stats.globalUnsettledJobs, bytes: stats.transientBytes, execution: c.workStatus('source').execution }); };
  c = new SourceExecution(broker, { onChange(keys) { if (keys.includes('source')) notices++; }, diagnostic(_level, _area, explanation, fields) {
    if (explanation === 'Validated native result accepted' && fields?.version === 1) {
      capture('accepted');
      if (incarnation === 'reused') { c.remove('source'); c.observe(demand('new current input', 2, true)); c.flush(); }
    }
    if (!reentered && fields?.source === 'source' && (explanation.startsWith('Fallback permission available') || explanation.startsWith('Source authority prohibits'))) {
      reentered = true; capture('permission');
      if (incarnation === 'current') c.observe(demand('new current input', 2, true));
      c.flush();
    }
  } }); fixtureControllers.add(c);
  try {
    await awaitFixture(broker.start()); c.observe(demand('old input', 1, true)); c.flush(); host.answer(0); await settle();
    assert.deepEqual(observations.map(value => value.phase), ['accepted', 'permission'], 'neither diagnostic observation may disappear');
    assert.equal(observations[0]!.logical, 1); assert.equal(observations[0]!.physical, 1);
    assert.ok(observations[0]!.bytes > 0); assert.equal(observations[0]!.execution, 'unsettled');
    assert.equal(observations[1]!.logical, 0); assert.equal(observations[1]!.physical, 0); assert.equal(observations[1]!.bytes, 0);
    assert.equal(observations[1]!.execution, incarnation === 'current' ? 'acknowledged' : 'not_started');
    assert.equal(notices, 1, 'physical permission delivery remains coalesced with the source notice');
    assert.equal(host.calls.length, 2); assert.equal(host.calls[1]!.request.sources[0].text, 'new current input');
    assert.equal(c.stats().globalUnsettledJobs, 1); assert.equal(c.stats().peakJobs, 1, 'same-key reentry cannot overlap the old reservation');
    host.answer(1); await settle(); assert.equal(await c.whenSettled(), true);
    assert.equal(c.stats().globalUnsettledJobs, 0); assert.equal(c.stats().transientBytes, 0); assert.equal(c.status('source')?.exact, true);
  } finally { c.dispose(); await awaitFixture(broker.dispose()); for (const call of host.calls) call.reject(new RequestFailure('cleanup', 'not_started')); await settle(); }
});

test('physical settlement: an exception before reply validation still returns the held job and bytes', async t => {
  const { host, controller: c } = fixture();
  c.observe(demand('held reply', 1, true)); c.flush(); await settle();
  assert.equal(host.calls.length, 1);
  const held = c.stats();
  assert.equal(held.globalUnsettledJobs, 1);
  assert.ok(held.globalTransientBytes > 0);
  const completion = c.whenSettled();
  let completed: boolean | undefined;
  void completion.then(result => { completed = result; });
  await settle();
  assert.equal(completed, undefined, 'observer is waiting for the held job');

  const isReady = host.isReady;
  let injected = 0;
  t.mock.method(host, 'isReady', (generation: number) => {
    if (!injected) { injected++; throw new Error('reply-time readiness observer failed'); }
    return isReady.call(host, generation);
  });
  host.answer(0); await settle();
  assert.equal(injected, 1, 'reply reached the fault before validation');
  const refunded = c.stats();
  assert.equal(refunded.unsettledJobs, 0);
  assert.equal(refunded.globalUnsettledJobs, 0);
  assert.equal(refunded.transientBytes, 0);
  assert.equal(refunded.globalTransientBytes, 0);
  assert.equal(c.status('source')?.acknowledgedVersion, undefined);
  assert.equal(completed, true, 'the already-waiting observer sees completed refund');
});

test('physical settlement: disposed root drains queued lease cleanup without new card work', async () => {
  const { host, controller: c } = fixture();
  for (let index = 0; index < 3; index++) {
    assert.equal(c.observe(demand(`open ${index}`, 1, false, `cleanup-${index}`)), true); c.flush(); host.answer(index); await settle();
  }
  assert.equal(c.stats().remoteLeases, 3); assert.equal(c.stats().unsettledJobs, 0);
  c.dispose();
  assert.equal(c.active, false); assert.equal(c.stats().sourceRecords, 0); assert.equal(c.stats().retention.entries, 0);
  assert.equal(c.stats().pendingCloses, 1); assert.equal(c.stats().globalUnsettledJobs, 2);
  host.answer(3); host.answer(4); await settle();
  assert.equal(host.calls.length, 6, 'physical settlement admits the third already-owed lease CLOSE after disposal');
  assert.equal(host.calls[5]!.request.op, 'stream.close'); assert.equal(c.stats().pendingCloses, 0);
  assert.equal(c.stats().dispatches, 6, 'only three SOURCE and three cleanup operations were admitted');
  host.answer(5); await settle();
  assert.equal(c.stats().globalUnsettledJobs, 0); assert.equal(c.stats().transientBytes, 0); assert.equal(c.stats().bookkeepingBytes, 0);
  assert.equal(c.observe(demand('late', 2)), false); c.flush(); assert.equal(host.calls.length, 6);
});

for (const change of ['growth before loss', 'growth after loss', 'final before loss', 'final after loss', 'rewrite', 'syntax', 'growth after loss with credit'] as const) {
  test(`parser continuation: ${change} preserves its own formation and reconstruction scope`, async () => {
    let now = 0, serial = 0;
    const timers = new Map<number, { at: number; callback(): void }>();
    const clock = { now: () => now, setTimeout(callback: () => void, ms: number) {
      const id = ++serial; timers.set(id, { at: now + ms, callback });
      return { cancel() { timers.delete(id); }, unref() {} };
    } };
    const withCredit = change.endsWith('with credit');
    const smallReservation = sourceReservation({ captureUnits: 3, replacementUnits: 3, inputUnits: 3, replacementBytes: 3,
      frameBytes: Math.min(OCCIPITAL_LIMITS.dataWireBytes, Math.max(description.limits.request_bytes, description.limits.reply_bytes)),
      decodedBytes: HIGHLIGHT_LIMITS.decodedBytes });
    assert.ok(smallReservation * 2 < CONTROLLER_LIMITS.transientBytes);
    const { host, controller: c } = fixture({ clock, ...(withCredit ? { maxTransientBytes: smallReservation * 2 } : {}) });
    const data = () => host.calls.filter(call => call.request.op !== 'stream.close');
    const answeredCloses = new Set<number>();
    async function closePending() {
      for (let index = 0; index < host.calls.length; index++) if (host.calls[index]!.request.op === 'stream.close' && !answeredCloses.has(index)) {
        answeredCloses.add(index); host.answer(index);
      }
      await settle();
    }
    async function advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.callback(); }
      await settle();
    }
    function answerLatest() { host.answer(host.calls.indexOf(data().at(-1)!)); }
    c.observe(demand('a\nt')); c.flush(); answerLatest(); await settle();
    c.observe(demand('a\ntx', 2)); c.flush(); host.fault(host.calls.indexOf(data().at(-1)!), 'restart_required'); await settle();
    assert.equal(host.calls[2]!.request.op, 'stream.close'); await closePending();
    assert.equal(data().length, 3); assert.equal(data().at(-1)!.request.op, 'stream.open');
    answerLatest(); await settle();
    assert.equal(c.status('source')?.acknowledgedVersion, 2); assert.equal(c.stats().restarts, 1);
    await advance(1000);
    c.observe(demand('a\ntxy', 3)); c.flush();
    const failed = host.calls.indexOf(data().at(-1)!); assert.equal(host.calls[failed]!.request.op, 'stream.append');
    const genuine = change === 'rewrite' || change === 'syntax';
    const latest = { ...demand(change === 'rewrite' ? 'replacement\nvalue' : change.startsWith('final') ? 'a\ntxy' : 'a\ntxyz', 4, change.startsWith('final')),
      language: change === 'syntax' ? 'python' : 'bash' };
    if (change.endsWith('before loss')) { assert.equal(c.observe(latest), true); c.flush(); }
    host.fault(failed, 'restart_required'); await settle(); await closePending();
    if (!change.endsWith('before loss')) { assert.equal(c.observe(latest), true); c.flush(); await settle(); await closePending(); }
    assert.equal(c.borrowSource('source')?.text, latest.text, 'latest admitted text is available during native repair');
    let target = latest;
    if (genuine) {
      assert.equal(data().length, 5, 'a different formation does not wait for the old continuation');
      assert.equal(data().at(-1)!.request.op, 'stream.open');
      assert.equal(data().at(-1)!.request.sources[0].text, latest.text);
      answerLatest(); await settle();
      assert.equal(c.status('source')?.acknowledgedVersion, 4); assert.equal(c.stats().restarts, 1, 'ordinary parsing is not a reconstruction start');
      target = { ...latest, text: latest.text + '\nz', version: 5 };
      assert.equal(c.observe(target), true); c.flush();
      const nextLoss = host.calls.indexOf(data().at(-1)!); assert.equal(host.calls[nextLoss]!.request.op, 'stream.append');
      host.fault(nextLoss, 'restart_required'); await settle(); await closePending();
    }
    let peer: Call | undefined;
    if (withCredit) {
      assert.equal(c.observe(demand('x', 1, true, 'credit-peer')), true); c.flush(); await settle();
      peer = data().at(-1)!; assert.equal(peer.request.sources[0].text, 'x');
    }
    const expected = (genuine ? 6 : 4) + (peer ? 1 : 0);
    assert.equal(data().length, expected, 'compatible input cannot append to a lost continuation or bypass the pending interval');
    await advance(58999); assert.equal(data().length, expected);
    await advance(1); await closePending();
    if (peer) {
      assert.equal(data().length, expected, 'held peer bytes prevent the full reconstruction after its new generation was allocated');
      assert.equal(c.stats().unsettledJobs, 1); assert.equal(c.stats().restarts, 1, 'allocation or credit wait is not a reconstruction start');
      host.answer(host.calls.indexOf(peer)); await settle();
    }
    assert.equal(data().length, expected + 1);
    assert.equal(data().at(-1)!.request.op, target.complete ? 'highlight' : 'stream.open');
    assert.equal(data().at(-1)!.request.sources[0].text, target.text);
    assert.equal(c.stats().restarts, 2, 'the same node retains its preceding reconstruction start through new formation');
    answerLatest(); assert.equal(await c.whenSettled(), true);
    assert.equal(c.status('source')?.acknowledgedVersion, target.version); assert.equal(c.status('source')?.exact, true);
    if (withCredit) {
      await advance(1000); assert.equal(c.observe({ ...target, text: target.text + '!', version: target.version + 1 }), true); c.flush();
      const nextLoss = host.calls.indexOf(data().at(-1)!); host.fault(nextLoss, 'restart_required'); await settle(); await closePending();
      const attempts = data().length;
      await advance(58999); assert.equal(data().length, attempts, 'credit-delayed reconstruction establishes its actual start deadline');
      await advance(1); await closePending(); assert.equal(data().length, attempts + 1); assert.equal(c.stats().restarts, 3);
      answerLatest(); assert.equal(await c.whenSettled(), true);
    }
    const calls = host.calls.length; c.flush(); await settle(); assert.equal(host.calls.length, calls);
    assert.equal(timers.size, 0);
  });
}


for (const settlement of ['before Off', 'after Off'] as const) test(`native lifecycle: typed no-start ${settlement} preserves fresh On admission`, async () => {
  const { host, controller: c } = fixture(), input = demand('echo same\n', 1, true);
  assert.equal(c.observe(input), true); c.flush();
  assert.deepEqual(host.calls.map(call => call.request.op), ['highlight']);
  if (settlement === 'before Off') { host.calls[0]!.reject(new RequestFailure('not sent', 'not_started')); await settle(); }
  c.setEnabled(false);
  assert.equal(c.status(input.key), undefined); assert.equal(c.stats().retention.retainedBytes, 0);
  if (settlement === 'after Off') {
    assert.equal(c.workStatus(input.key).fallbackEligible, false, 'the cancelled call still holds its physical credit');
    host.calls[0]!.reject(new RequestFailure('not sent', 'not_started')); await settle();
  }
  assert.equal(c.workStatus(input.key).execution, 'not_started');
  assert.equal(c.workStatus(input.key).fallbackEligible, true);
  assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
  c.setEnabled(true); assert.equal(c.observe(input), true);
  assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.workStatus(input.key).fallbackEligible, false, 'fresh queued SOURCE retains native priority before dispatch');
  c.flush();
  assert.deepEqual(host.calls.map(call => call.request.op), ['highlight', 'highlight'], 'retired outcome cannot suppress fresh lifecycle work');
  assert.equal(host.calls[1]!.request.sources[0].text, input.text);
  host.answer(1); await settle();
  assert.equal(c.status(input.key)!.exact, true); assert.equal(c.workStatus(input.key).execution, 'acknowledged');
  assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
});


for (const settlement of ['before Off', 'after Off'] as const) test(`native lifecycle: shared history preserves Pi veto without retaining ${settlement} no-start suppression`, async () => {
  const { host, controller: c } = fixture();
  host.snapshot = () => ({ availability: 'ready', reason: 'ready', generation: host.generation, initialShared: true,
    kind: 'shared', description: host.description });
  assert.equal(c.observe(demand('echo first\n', 1, true)), true); c.flush();
  host.calls[0]!.reject(new RequestFailure('old shared outcome unknown')); await settle();
  assert.equal(c.workStatus('source').execution, 'unknown');
  host.generation++;
  const input = demand('echo current\n', 2, true);
  assert.equal(c.observe(input), true); c.flush(); assert.equal(host.calls.length, 2);
  if (settlement === 'before Off') { host.calls[1]!.reject(new RequestFailure('not sent', 'not_started')); await settle(); }
  c.setEnabled(false);
  assert.equal(c.stats().sourceRecords, 1, 'the old shared history still requires its paid record');
  if (settlement === 'after Off') { host.calls[1]!.reject(new RequestFailure('not sent', 'not_started')); await settle(); }
  assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
  assert.equal(c.workStatus(input.key).execution, 'unknown'); assert.equal(c.workStatus(input.key).fallbackEligible, false);
  c.setEnabled(true); assert.equal(c.observe(input), true);
  assert.equal(c.workStatus(input.key).fallbackEligible, false, 're-admission cannot erase shared execution history');
  c.flush(); assert.equal(host.calls.length, 3, 'history cannot turn an old no-start into a permanent native veto');
  assert.equal(host.calls[2]!.request.op, 'highlight'); assert.equal(host.calls[2]!.request.sources[0].text, input.text);
  host.answer(2); await settle();
  assert.equal(c.status(input.key)!.exact, true); assert.equal(c.workStatus(input.key).execution, 'unknown');
  assert.equal(c.workStatus(input.key).fallbackEligible, false, 'later success does not clear old shared uncertainty');
  assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
});

test('native lifecycle: On before a retired typed no-start settles waits for physical credit then progresses', async () => {
  const { host, controller: c } = fixture(), input = demand('echo same\n', 1, true);
  assert.equal(c.observe(input), true); c.flush();
  c.setEnabled(false); c.setEnabled(true); assert.equal(c.observe(input), true); c.flush();
  assert.equal(host.calls.length, 1, 'a fresh target cannot reuse held physical credit');
  assert.equal(c.workStatus(input.key).execution, 'unsettled'); assert.equal(c.workStatus(input.key).fallbackEligible, false);
  host.calls[0]!.reject(new RequestFailure('not sent', 'not_started')); await settle(); c.flush();
  assert.equal(host.calls.length, 2); assert.equal(host.calls[1]!.request.sources[0].text, input.text);
  host.answer(1); await settle();
  assert.equal(c.status(input.key)!.exact, true); assert.equal(c.workStatus(input.key).execution, 'acknowledged');
  assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
});

test('pre-ready local SOURCE refusal stays protective through readiness and yields to admissible input', async () => {
  const { host, controller } = fixture(); host.ready = false;
  const oversized = demand('\n'.repeat(HIGHLIGHT_LIMITS.sourceLines + 1), 1, true, 'pre-ready-line-refusal');
  assert.equal(controller.observe(oversized), false);
  assert.equal(controller.status(oversized.key)?.protective, true, 'the current local line-limit refusal applies before a parser namespace exists');
  assert.equal(controller.workStatus(oversized.key).execution, 'not_started');
  assert.equal(controller.workStatus(oversized.key).fallbackEligible, true);
  assert.equal(controller.borrowSource(oversized.key), undefined);
  assert.equal(controller.observe(oversized), false); controller.flush();
  assert.equal(controller.status(oversized.key)?.protective, true); assert.equal(host.calls.length, 0);
  host.ready = true; controller.flush();
  assert.equal(controller.status(oversized.key)?.protective, true, 'readiness alone cannot erase an unchanged local policy refusal');
  assert.equal(controller.observe(oversized), false); assert.equal(controller.status(oversized.key)?.protective, true);
  assert.equal(host.calls.length, 0);
  assert.equal(controller.observe({ ...oversized, version: 2, text: 'const accepted = 1;' }), true); controller.flush();
  assert.equal(host.calls.length, 1); assert.equal(host.calls[0]!.request.op, 'highlight'); host.answer(0); await settle();
  assert.equal(await controller.whenSettled(), true);
  assert.equal(controller.status(oversized.key)?.exact, true); assert.equal(controller.status(oversized.key)?.protective, false);
  assert.equal(controller.stats().unsettledJobs, 0); assert.equal(controller.stats().transientBytes, 0);
});


test('pre-ready local SOURCE refusal reobservations do not rescan the same rejected input', async () => {
  let notices = 0;
  const { host, controller } = fixture({ onChange: () => { notices++; } }); host.ready = false;
  const input = demand('\n'.repeat(HIGHLIGHT_LIMITS.sourceLines + 1), 1, true, 'pre-ready-refusal-warm');
  assert.equal(controller.observe(input), false); await settle();
  const before = notices, charCodeAt = String.prototype.charCodeAt;
  let scans = 0;
  String.prototype.charCodeAt = function (index) { if (String(this) === input.text) scans++; return charCodeAt.call(this, index); };
  try {
    for (let i = 0; i < 10; i++) { assert.equal(controller.observe(input), false); await settle(); }
  } finally { String.prototype.charCodeAt = charCodeAt; }
  assert.equal(scans, 0, 'an unchanged already-evaluated local refusal is cheap before readiness too');
  assert.equal(notices, before, 'an unchanged local refusal requests no new frame');
  assert.equal(controller.status(input.key)?.protective, true);
  assert.equal(controller.workStatus(input.key).execution, 'not_started');
  assert.equal(controller.workStatus(input.key).fallbackEligible, true);
  assert.equal(host.calls.length, 0); assert.equal(controller.stats().unsettledJobs, 0);
});

for (const reobserve of [false, true]) test(`retained pre-ready SOURCE refused by negotiated byte limit retries on a larger-limit provider with reobservation ${reobserve}`, async () => {
  const { host, controller } = fixture(); host.ready = false;
  const input = demand('const accepted = 1;', 1, true, 'retained-negotiated-refusal');
  assert.equal(controller.observe(input), true);
  assert.equal(controller.borrowSource(input.key)?.text, input.text);
  host.description.limits.source_bytes = 4; host.ready = true;
  controller.flush(); await settle();
  assert.equal(host.calls.length, 0); assert.equal(controller.status(input.key)?.protective, true);
  assert.equal(controller.borrowSource(input.key)?.text, input.text, 'the negotiated-limit refusal retains its already-funded snapshot');
  host.generation++; host.description.limits.source_bytes = HIGHLIGHT_LIMITS.sourceBytes;
  if (reobserve) assert.equal(controller.observe(input), true);
  assert.equal(controller.borrowSource(input.key)?.text, input.text);
  controller.flush();
  assert.equal(host.calls.length, 1, 'a new ready namespace can retry the retained snapshot against its own limit');
  assert.equal(host.calls[0]!.request.op, 'highlight'); assert.equal(host.calls[0]!.request.sources[0].text, input.text);
  host.answer(0); await settle();
  assert.equal(await controller.whenSettled(), true);
  assert.equal(controller.status(input.key)?.exact, true); assert.equal(controller.status(input.key)?.protective, false);
  assert.equal(controller.stats().unsettledJobs, 0); assert.equal(controller.stats().transientBytes, 0);
});


test('snapshotless negotiated SOURCE refusal re-evaluates identical input under a larger-limit provider', async () => {
  const { host, controller } = fixture(), input = demand('const accepted = 1;', 1, true, 'snapshotless-negotiated-refusal');
  host.description.limits.source_bytes = 4;
  assert.equal(controller.observe(input), false); await settle();
  assert.equal(controller.borrowSource(input.key), undefined);
  assert.equal(controller.status(input.key)?.protective, true); assert.equal(host.calls.length, 0);
  host.generation++; host.description.limits.source_bytes = HIGHLIGHT_LIMITS.sourceBytes;
  assert.equal(controller.observe(input), true, 'the prior observation scope cannot suppress reevaluation on a new provider');
  controller.flush(); assert.equal(host.calls.length, 1);
  assert.equal(host.calls[0]!.request.sources[0].text, input.text); host.answer(0); await settle();
  assert.equal(controller.status(input.key)?.exact, true); assert.equal(controller.status(input.key)?.protective, false);
  assert.equal(controller.stats().unsettledJobs, 0); assert.equal(controller.stats().transientBytes, 0);
});

for (const initiallyReady of [false, true]) test(`storage-refused SOURCE reevaluates once on provider change and stays inert thereafter (initial ready ${initiallyReady})`, async t => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 1 } }); host.ready = initiallyReady;
  const input = demand('storage-refused-input', 1, true), pool = semanticPool(c), admit = pool.admit;
  let admissions = 0, scans = 0;
  t.mock.method(pool, 'admit', function(this: SemanticRetentionPool, ...args: Parameters<SemanticRetentionPool['admit']>) {
    admissions++; return admit.apply(this, args);
  });
  assert.equal(c.observe(input), false); assert.equal(c.stats().sourceRecords, 1); assert.equal(c.status(input.key)!.protective, true);
  const charCodeAt = String.prototype.charCodeAt;
  t.mock.method(String.prototype, 'charCodeAt', function(this: string, index: number) { if (String(this) === input.text) scans++; return charCodeAt.call(this, index); });
  const before = admissions;
  for (let index = 0; index < 10; index++) assert.equal(c.observe(input), false);
  assert.equal(scans, 0); assert.equal(admissions, before);
  host.generation++; host.ready = true;
  assert.equal(c.observe(input), false); assert.ok(scans > 0); assert.equal(admissions, before + 1);
  scans = 0;
  for (let index = 0; index < 10; index++) assert.equal(c.observe(input), false);
  assert.equal(scans, 0); assert.equal(admissions, before + 1);
  assert.equal(c.status(input.key)!.protective, true); c.flush(); assert.equal(await c.whenSettled(), true);
  assert.equal(host.calls.length, 0); assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
});

for (const ready of [false, true]) test(`retained storage rejection has evaluation scope without promoting older input (new provider ready ${ready})`, async t => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 8192 } }), pool = semanticPool(c);
  const initial = demand('a\n'), input = demand('a\n' + 'b'.repeat(8192), 2), replace = pool.replaceSnapshot;
  let replacements = 0, scans = 0, recoveries = 0;
  t.mock.method(pool, 'replaceSnapshot', function(this: SemanticRetentionPool, ...args: Parameters<SemanticRetentionPool['replaceSnapshot']>) {
    replacements++; return replace.apply(this, args);
  });
  t.mock.method(host, 'recover', async () => { recoveries++; return false; });
  const snapshot = host.snapshot.bind(host);
  t.mock.method(host, 'snapshot', (): ProviderSnapshot => ({ ...snapshot(), availability: host.ready ? 'ready' : 'unavailable', reason: host.ready ? 'ready' : 'optional_unavailable' }));
  assert.equal(c.observe(initial), true); const generation = c.status(input.key)!.generation!;
  assert.equal(c.observe(input), false); assert.equal(c.status(input.key)!.generation, generation);
  assert.equal(pool.borrowSnapshot(generation)!.text, initial.text); assert.equal(c.borrowSource(input.key), undefined);
  const charCodeAt = String.prototype.charCodeAt;
  t.mock.method(String.prototype, 'charCodeAt', function(this: string, index: number) { if (String(this) === input.text) scans++; return charCodeAt.call(this, index); });
  const before = replacements;
  for (let index = 0; index < 10; index++) c.observe(input);
  assert.equal(scans, 0); assert.equal(replacements, before);
  host.generation++; host.ready = ready;
  assert.equal(c.observe(input), false); assert.ok(scans > 0); assert.equal(replacements, before + 1);
  scans = 0;
  for (let index = 0; index < 10; index++) c.observe(input);
  assert.equal(scans, 0); assert.equal(replacements, before + 1);
  assert.equal(c.status(input.key)!.protective, true); assert.equal(pool.borrowSnapshot(generation)!.text, initial.text);
  c.flush(); await settle(); assert.equal(host.calls.length, 0); assert.equal(recoveries, 0);
  assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
});

for (const trigger of ['provider-change', 'explicit-retry'] as const) test(`refused current input cannot dispatch an older retained snapshot after ${trigger}`, async () => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 8192 } });
  const initial = demand('a\n'), input = demand('a\n' + 'b'.repeat(8192), 2);
  assert.equal(c.observe(initial), true); assert.equal(c.observe(input), false); assert.equal(c.borrowSource(input.key), undefined);
  if (trigger === 'provider-change') host.generation++;
  else { assert.equal(c.retryEvicted(input.key), true); assert.equal(c.observe(input), false); }
  c.flush(); assert.equal(host.calls.length, 0, 'an allocated older snapshot is not the refused current native input');
  const current = demand('a\nb', 3, true);
  assert.equal(c.observe(current), true); c.flush(); assert.equal(host.calls.length, 1);
  const sent = host.calls[0]!.request.sources[0]; assert.equal(sent.text, current.text); assert.equal(sent.source_version, current.version);
  host.answer(0); await settle(); assert.equal(await c.whenSettled(), true);
  assert.equal(c.status(input.key)!.exact, true); assert.equal(c.status(input.key)!.protective, false);
  assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
});

test('observation-triggered Bash restart refusal records its evaluating route without an extra warm admission', t => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 8192 } }), pool = semanticPool(c), admit = pool.admit;
  const initial = demand('a\n'), replacement = demand('c'.repeat(8192), 2);
  let admissions = 0, scans = 0;
  t.mock.method(pool, 'admit', function(this: SemanticRetentionPool, ...args: Parameters<SemanticRetentionPool['admit']>) {
    admissions++; return admit.apply(this, args);
  });
  assert.equal(c.observe(initial), true); host.generation++;
  assert.equal(c.observe(replacement), false); assert.equal(c.status(initial.key)!.protective, true);
  const before = admissions, charCodeAt = String.prototype.charCodeAt;
  t.mock.method(String.prototype, 'charCodeAt', function(this: string, index: number) { if (String(this) === replacement.text) scans++; return charCodeAt.call(this, index); });
  for (let index = 0; index < 10; index++) assert.equal(c.observe(replacement), false);
  assert.equal(scans, 0); assert.equal(admissions, before); c.flush(); assert.equal(host.calls.length, 0);
  assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
});

test('storage refusal preserves useful admission after a legitimate provider opportunity and actual budget release', async t => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 8192 } }), pool = semanticPool(c);
  const { budget } = c.geometryFunding()!;
  const input = demand('funded after release', 1, true), grant = budget.reserve(budget.limit);
  assert.equal(grant !== undefined, true);
  let admissions = 0; const admit = pool.admit;
  t.mock.method(pool, 'admit', function(this: SemanticRetentionPool, ...args: Parameters<SemanticRetentionPool['admit']>) {
    admissions++; return admit.apply(this, args);
  });
  try {
    assert.equal(c.observe(input), false); assert.equal(c.status(input.key)!.protective, true); const before = admissions;
    grant!.close();
    for (let index = 0; index < 10; index++) assert.equal(c.observe(input), false);
    assert.equal(admissions, before, 'freed budget is not permission for frame-driven admission');
    host.generation++; assert.equal(c.observe(input), true); assert.equal(admissions, before + 1);
    c.flush(); assert.equal(host.calls.length, 1); assert.equal(host.calls[0]!.request.sources[0].text, input.text);
    assert.equal(host.calls[0]!.request.sources[0].source_version, input.version);
    host.answer(0); await settle(); assert.equal(await c.whenSettled(), true);
    assert.equal(c.status(input.key)!.exact, true); assert.equal(c.status(input.key)!.protective, false);
    assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
  } finally { grant!.close(); }
});

for (const outcome of ['acknowledged', 'not_started', 'unknown'] as const) test(`refused replacement retains ${outcome} evidence without replaying its older physical request`, async () => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 8192 } });
  const initial = demand('a\n'), input = demand('a\n' + 'b'.repeat(8192), 2);
  assert.equal(c.observe(initial), true); c.flush(); assert.equal(host.calls.length, 1);
  assert.equal(c.observe(input), false); assert.equal(c.workStatus(input.key).execution, 'unsettled');
  assert.equal(c.workStatus(input.key).fallbackEligible, false);
  if (outcome === 'acknowledged') host.answer(0);
  else if (outcome === 'not_started') host.fault(0, 'invalid_language');
  else host.calls[0]!.reject(new Error('earlier response unavailable'));
  await settle(); assert.equal(c.workStatus(input.key).execution, outcome); assert.equal(c.borrowSource(input.key), undefined);
  host.generation++; c.flush(); await settle();
  assert.equal(host.calls.length, 1); assert.equal(c.status(input.key)!.version, input.version);
  assert.equal(c.workStatus(input.key).execution, outcome, 'a route change is not evidence about the old execution');
  if (outcome === 'unknown') assert.equal(c.workStatus(input.key).fallbackEligible, false);
  assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
});

for (const currentInput of [false, true]) test(`intentional retirement preserves priority only for funded current queued input (available ${currentInput})`, () => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 8192 } }), initial = demand('a\n');
  assert.equal(c.observe(initial), true);
  if (!currentInput) {
    const refused = demand(initial.text + 'b'.repeat(8192), 2);
    assert.equal(c.observe(refused), false); assert.equal(c.retryEvicted(initial.key), true); assert.equal(c.observe(refused), false);
    assert.equal(c.borrowSource(initial.key), undefined);
  }
  assert.equal(c.workStatus(initial.key).fallbackEligible, !currentInput);
  c.suspend(); c.retireProvider(host.generation, 'suspended'); host.ready = false; host.generation++; c.resume();
  assert.equal(c.workStatus(initial.key).fallbackEligible, !currentInput,
    'permission without current input cannot create priority during ordinary reacquisition');
  assert.equal(c.workStatus(initial.key).execution, 'not_started'); assert.equal(host.calls.length, 0);
  assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
});

test('intentional retirement retains real held SOURCE priority even when its newer input was refused', async () => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 8192 } }), initial = demand('a\n');
  assert.equal(c.observe(initial), true); c.flush(); assert.equal(host.calls.length, 1);
  const refused = demand(initial.text + 'b'.repeat(8192), 2);
  assert.equal(c.observe(refused), false); assert.equal(c.retryEvicted(initial.key), true); assert.equal(c.observe(refused), false);
  c.suspend(); c.retireProvider(host.generation, 'suspended'); host.ready = false; host.generation++; c.resume();
  assert.equal(c.workStatus(initial.key).fallbackEligible, false); assert.equal(c.workStatus(initial.key).execution, 'unsettled');
  assert.equal(c.stats().unsettledJobs, 1); assert.ok(c.stats().transientBytes > 0);
  host.answer(0); await settle(); assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
});

test('returning to retained text after refused growth restores its proved content interval without funding a new snapshot', async () => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 8192 } }), pool = semanticPool(c), initial = demand('a\n');
  assert.equal(c.observe(initial), true); c.flush(); host.answer(0); await settle();
  assert.equal(c.status(initial.key)!.exact, true); assert.equal(c.status(initial.key)!.classificationVersion, 1);
  const { budget } = c.geometryFunding()!, stats = budget.stats();
  const grant = budget.reserve(stats.limit - stats.retainedBytes - stats.outstandingPeakBytes);
  assert.equal(grant !== undefined, true);
  try {
    assert.equal(c.observe(demand(initial.text + 'b'.repeat(8192), 2)), false); assert.equal(c.status(initial.key)!.exact, false);
    const restored = demand(initial.text, 3);
    assert.equal(c.observe(restored), false, 'even the small version alias is genuinely refused under the held budget grant');
    const retained = pool.borrowSnapshot(c.status(initial.key)!.generation!)!;
    assert.equal(retained.text, restored.text); assert.equal(retained.version, 1);
    assert.equal(c.status(initial.key)!.exact, true, 'the already-funded matching classification still describes current text');
    assert.equal(c.status(initial.key)!.classificationVersion, 1); assert.equal(c.status(initial.key)!.version, 3);
    assert.equal(c.borrowSource(initial.key), undefined, 'current logical-version borrowing does not fabricate the unfunded alias');
    assert.equal(c.observe(restored), true, 'warm availability can use the independently proved matching retained version');
    assert.equal(host.calls.length, 1);
    grant!.close(); c.flush(); assert.equal(host.calls.length, 1, 'restoring the content fact alone needs no duplicate parse');
    assert.equal(c.observe(demand(initial.text, 4, true)), true); c.flush(); assert.equal(host.calls.length, 2);
    assert.equal(host.calls[1]!.request.op, 'stream.append'); assert.equal(host.calls[1]!.request.append, ''); assert.equal(host.calls[1]!.request.final, true);
    host.answer(1); await settle(); assert.equal(await c.whenSettled(), true);
    assert.equal(c.status(initial.key)!.exact, true); assert.equal(c.status(initial.key)!.classificationVersion, 4);
    assert.equal(c.stats().remoteLeases, 0); assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
  } finally { grant!.close(); }
});

test('a funded intervening different text is not an alias when Bash returns to earlier characters', async () => {
  const { host, controller: c } = fixture({ retention: { maxBytes: 8192 } }), initial = demand('a\n');
  assert.equal(c.observe(initial), true); c.flush(); host.answer(0); await settle();
  assert.equal(c.observe(demand('a\nb', 2)), true); assert.equal(c.status(initial.key)!.exact, false);
  c.flush(); assert.equal(host.calls[1]!.request.op, 'stream.append');
  host.answer(1); await settle(); assert.equal(c.status(initial.key)!.classificationVersion, 2); assert.equal(c.status(initial.key)!.exact, true);
  const generation = c.status(initial.key)!.generation;
  assert.equal(c.observe(demand(initial.text, 3)), true); assert.notEqual(c.status(initial.key)!.generation, generation);
  assert.equal(c.status(initial.key)!.exact, false); c.flush(); assert.equal(host.calls[2]!.request.op, 'stream.close');
  host.answer(2); await settle(); c.flush(); assert.equal(host.calls[3]!.request.op, 'stream.open');
  assert.equal(host.calls[3]!.request.sources[0].text, initial.text); assert.equal(host.calls[3]!.request.sources[0].source_version, 3);
  host.answer(3); await settle(); assert.equal(await c.whenSettled(), true); assert.equal(c.status(initial.key)!.exact, true);
  assert.equal(c.stats().unsettledJobs, 0); assert.equal(c.stats().transientBytes, 0);
});
