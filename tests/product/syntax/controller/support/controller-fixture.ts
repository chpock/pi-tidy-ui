import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { SourceExecution } from '../../../../../src/highlighting/source-execution.ts';
import type { SourceDemand } from '../../../../../src/highlighting/source-ports.ts';
import { decodeSemanticDescription, SEMANTIC_PROTOCOL_VERSION as PROTOCOL_VERSION } from '../../../../../src/occipital/wire/semantic-protocol.ts';
import { semanticDescriptor } from '../../../../fixtures/native/semantic-provider.ts';
import { SemanticRetentionPool } from '../../../../../src/highlighting/storage/semantic-retention.ts';
import { fingerprintRules } from '../../../../../src/occipital/wire/style-rules.ts';
import type { ProviderSnapshot } from '../../../../../src/occipital/provider.ts';

const fingerprint = 'a'.repeat(64);
const description = decodeSemanticDescription(semanticDescriptor('describe', 'daemon'), 'describe');
// Node isolates the test files, so each suite drains only its own tracked fixtures.
const fixtureHosts = new Set<Host>();
const fixtureControllers = new Set<SourceExecution>();
type Call = { request: Record<string, any>; signal?: AbortSignal; deadlineMs?: number; resolve: (value: unknown) => void; reject: (error: unknown) => void };
class Host {
  constructor() { fixtureHosts.add(this); }
  generation = 1;
  ready = true;
  description = { ...description, limits: { ...description.limits } };
  calls: Call[] = [];
  acceptedClassifications: number[] = [];
  classificationAccepted(generation: number) { this.acceptedClassifications.push(generation); return this.isReady(generation); }
  streams = new Map<string, { text: string; revision: number; committed: number; lease: string }>();
  snapshot(): ProviderSnapshot { return { availability: this.ready ? 'ready' : 'initializing', reason: this.ready ? 'ready' : 'initializing', generation: this.generation, initialShared: false, kind: 'owned', description: this.ready ? this.description : undefined }; }
  isReady(generation: number) { return this.ready && generation === this.generation; }
  async recover() { assert.fail('manual source peer has no acquisition lifecycle'); }
  async workerUnavailable() { assert.fail('manual source peer has no worker lifecycle'); }
  async exhaustedRoute() { assert.fail('manual source peer must not exhaust its route'); }
  request(_generation: number, request: Record<string, unknown>, options?: { signal?: AbortSignal; deadlineMs?: number }) {
    return new Promise<unknown>((resolve, reject) => this.calls.push({ request, signal: options?.signal, deadlineMs: options?.deadlineMs, resolve, reject }));
  }
  answer(index: number) {
    const c = this.calls[index]!, r = c.request;
    if (r.op === 'stream.close') { this.streams.delete(r.key); c.resolve({ v: PROTOCOL_VERSION, ticket: r.ticket, instance: description.instance, assets: description.assets, status: 'ok', body: { kind: 'closed' } }); return; }
    const s = r.sources?.[0] ?? r, prior = this.streams.get(s.key);
    const text = r.op === 'stream.append' ? prior!.text + r.append : s.text;
    const complete = r.op === 'highlight' || r.final === true;
    const revision = r.op === 'stream.append' ? prior!.revision + 1 : 1;
    const replace_from = r.op === 'stream.append' ? prior!.committed : 0;
    const source_bytes = Buffer.byteLength(text);
    const committed_bytes = complete ? source_bytes : Buffer.byteLength(text.slice(0, text.lastIndexOf('\n') + 1));
    const lease = prior?.lease ?? `lease-${index}`;
    if (!complete) this.streams.set(s.key, { text, revision, committed: committed_bytes, lease });
    else this.streams.delete(s.key);
    const result = { key: s.key, generation: s.generation, source_version: s.source_version,
      revision, replace_from, source_bytes, committed_bytes, complete, ...(r.op !== 'highlight' ? { lease } : {}),
      contexts: source_bytes > replace_from ? [[0, 1]] : [], runs: source_bytes > replace_from ? [source_bytes - replace_from, 1] : [],
      counters: { committed_line_calls: 0, committed_line_bytes: 0, tail_calls: 0, tail_bytes: 0 } };
    c.resolve({ v: PROTOCOL_VERSION, ticket: r.ticket, instance: description.instance, assets: description.assets, status: 'ok', body: { kind: 'source', vocabulary: this.description.vocabulary.fingerprint, sources: [result] } });
  }
  style(index: number, red = 80) {
    const call = this.calls[index]!, r = call.request;
    assert.equal(r.op, 'styles.resolve');
    const style = { foreground: { kind: 'rgb', r: red, g: 120, b: 160 },
      background: { kind: 'rgb', r: 10, g: 20, b: 30 }, attributes: 0, attribute_mask: 31 };
    call.resolve({ v: PROTOCOL_VERSION, ticket: r.ticket, instance: description.instance, assets: description.assets,
      status: 'ok', body: { kind: 'styles', vocabulary: r.vocabulary,
        rules: fingerprintRules(r.rules), styles: [style], indices: r.contexts.map(() => 1) } });
  }
  fault(index: number, code: string, execution = 'not_started') {
    const r = this.calls[index]!.request;
    this.calls[index]!.resolve({ v: PROTOCOL_VERSION, ticket: r.ticket, instance: description.instance, assets: description.assets, status: 'error', error: { code, execution } });
  }
}
function demand(text: string, version = 1, complete = false, key = 'source'): SourceDemand {
  return { key, version, text, language: 'bash', complete };
}
function fixture(options: ConstructorParameters<typeof SourceExecution>[1] = { deadlineMs: 1000 }) {
  const host = new Host(), controller = new SourceExecution(host, options);
  fixtureControllers.add(controller);
  return { host, controller };
}
// Source-only controls inspect canonical semantics, never claim these are ready colors.
function semanticPool(controller: SourceExecution): SemanticRetentionPool {
  const pool = Reflect.get(controller, 'pool'); assert.ok(pool instanceof SemanticRetentionPool); return pool;
}
function ranges(controller: SourceExecution, key = 'source') {
  const pool = semanticPool(controller), status = controller.status(key);
  if (!status?.classificationVersion) return [];
  const states = Reflect.get(controller, 'states'); assert.ok(states instanceof Map);
  const state = states.get(key), current = status.generation === undefined ? undefined : pool.status(status.generation);
  const generation = current?.sourceVersion === undefined ? state?.previous : status.generation;
  if (typeof generation !== 'number') return [];
  const limit = status.exact ? pool.status(generation)!.sourceBytes : status.committedBytes;
  const rows: (number | boolean)[][] = [];
  pool.visitRanges(generation, (a, b, context) => { if (a < limit) rows.push([a, Math.min(b, limit), context !== undefined]); });
  return rows;
}
async function settle() { await turn(); }
class Clock {
  time = 0; next = 0;
  timers = new Map<number, { at: number; callback(): void }>();
  now() { return this.time; }
  setTimeout(callback: () => void, ms: number) {
    const id = ++this.next; this.timers.set(id, { at: this.time + ms, callback });
    return { cancel: () => { this.timers.delete(id); }, unref() {} };
  }
  async advance(ms: number) {
    this.time += ms;
    for (const [id, timer] of [...this.timers]) if (timer.at <= this.time) { this.timers.delete(id); timer.callback(); }
    await settle();
  }
}
export async function disposeControllerFixtures() {
  for (const controller of fixtureControllers) controller.dispose();
  // Synthetic hosts deliberately hold promises; every terminal fixture outcome
  // must release module-global credit before the next independent test.
  for (let turnIndex = 0; turnIndex < 10; turnIndex++) {
    for (const host of fixtureHosts) for (const call of host.calls) call.resolve({});
    await settle();
  }
  for (const controller of fixtureControllers) {
    assert.equal(controller.stats().globalUnsettledJobs, 0);
    assert.equal(controller.stats().bookkeepingBytes, 0); assert.equal(controller.stats().sourceRecords, 0);
  }
  fixtureControllers.clear(); fixtureHosts.clear();
}

export { fingerprint, description, fixtureControllers, Host, demand, fixture, semanticPool, ranges, settle, Clock };
export type { Call };
