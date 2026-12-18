import '../../../fixtures/test-guard.mjs';
import { installControllerProjection, installProjection } from '../../../fixtures/syntax/pi-projection.ts';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { SourceExecution } from '../../../../src/highlighting/source-execution.ts';
import { SemanticRetentionPool } from '../../../../src/highlighting/storage/semantic-retention.ts';
import type { ProviderSnapshot } from '../../../../src/occipital/provider.ts';
import { OCCIPITAL_LIMITS } from '../../../../src/occipital/limits.ts';
import { DataBudget } from '../../../../src/resources/data-budget.ts';

class Unavailable {
  calls = 0;
  snapshot(): ProviderSnapshot { return { generation: 1, availability: 'unavailable', reason: 'optional_unavailable', initialShared: false }; }
  isReady() { return false; }
  async recover() { assert.fail('Pi-only peer has no acquisition lifecycle'); }
  async workerUnavailable() { assert.fail('Pi-only peer has no worker'); }
  async exhaustedRoute() { assert.fail('Pi-only peer has no route'); }
  classificationAccepted() { return false; }
  request(): Promise<unknown> { this.calls++; return Promise.reject(new Error('unexpected dispatch')); }
}
const owners = new Set<SourceExecution>();
function fixture(options: ConstructorParameters<typeof SourceExecution>[1] = {}) {
  const host = new Unavailable();
  const budget = options.retention?.budget ?? new DataBudget(options.retention?.maxBytes ?? OCCIPITAL_LIMITS.retainedBytes);
  const source = new SourceExecution(host, { ...options, retention: { ...options.retention, budget } }); owners.add(source);
  return { host, source, budget };
}
function bridge(source: SourceExecution, key: string, version: number, palette: number) {
  const ranges: number[][] = [], projection = source.pi.piProjection(key, version, palette);
  const available = projection?.visitRanges((...range) => ranges.push(range)) ?? false;
  return { available, ranges };
}
function hasProjection(source: SourceExecution, key: string, version: number, palette: number) { return source.pi.piProjection(key, version, palette) !== undefined; }
function store(source: SourceExecution, budget: DataBudget, key: string, palette: number, lines: readonly string[]) {
  const capture = source.pi.borrowPiSource(key)!;
  return installControllerProjection(source, budget, key, capture.generation, capture.version, capture.text, palette, lines);
}
afterEach(() => {
  for (const source of owners) {
    source.dispose();
    assert.equal(source.stats().retention.entries, 0);
    assert.equal(source.stats().bookkeepingBytes, 0);
    assert.equal(source.stats().globalUnsettledJobs, 0);
  }
  owners.clear();
});

test('Pi bridge captures and exact rows work with native classification disabled, without RPC', () => {
  const { host, source, budget } = fixture(); source.setEnabled(false);
  const text = '\tconst x = 1;\n';
  assert.equal(source.pi.capturePiSource('card', 1, text, 'typescript'), true);
  const capture = source.pi.borrowPiSource('card')!;
  assert.equal(capture.text, text); assert.equal(capture.utf8Bytes, Buffer.byteLength(text));
  assert.equal(capture.language, 'typescript'); assert.equal(capture.version, 1);
  assert.equal(store(source, budget, 'card', 7, ['\t\x1b[31mconst\x1b[39m x = 1;', '']), true);
  assert.deepEqual(bridge(source, 'card', 1, 7), { available: true, ranges: [[0, 1, 0], [1, 6, 1], [6, text.length, 0]] });
  assert.equal(source.status('card'), undefined);
  source.flush(); assert.equal(host.calls, 0); assert.equal(source.stats().preparedBytes, 0);
  assert.equal(source.stats().piSourceRecords, 1); assert.ok(source.stats().retention.bridgeBytes > 0);
});

test('Pi capture accepts inclusive UTF8 identifier bounds and Unicode format characters', () => {
  const { host, source } = fixture();
  for (const key of ['x'.repeat(64), 'é'.repeat(32), '😀'.repeat(16), 'a\u200d']) {
    for (const language of ['x'.repeat(128), 'é'.repeat(64), '😀'.repeat(32), 'a\u200d']) {
      assert.equal(source.pi.capturePiSource(key, 1, 'x', language), true);
      assert.equal(source.pi.borrowPiSource(key)?.language, language);
    }
  }
  assert.equal(source.stats().piSourceRecords, 4);
  assert.equal(host.calls, 0);
});

for (const [label, value] of [
  ['empty', ''], ['ASCII byte overflow', 'x'.repeat(65)], ['multibyte byte overflow', 'é'.repeat(33)],
  ['astral byte overflow', '😀'.repeat(17)], ['C1 control', 'a\u0085'],
  ['unpaired high surrogate', 'a\ud800'], ['unpaired low surrogate', 'a\udc00'],
  ['non-string', 42], ['boxed string', new String('card')],
] as const) {
  test(`Pi capture rejects ${label} keys before retaining data`, () => {
    const { host, source } = fixture(), before = source.stats();
    assert.throws(() => source.pi.capturePiSource(value as string, 1, 'x', 'text'), /invalid Pi source/);
    assert.deepEqual(source.stats(), before);
    assert.equal(host.calls, 0);
  });
}

for (const [label, value] of [
  ['empty', ''], ['ASCII byte overflow', 'x'.repeat(129)], ['multibyte byte overflow', 'é'.repeat(65)],
  ['astral byte overflow', '😀'.repeat(33)], ['C1 control', 'a\u0085'],
  ['unpaired high surrogate', 'a\ud800'], ['unpaired low surrogate', 'a\udc00'],
  ['non-string', 42], ['boxed string', new String('card')],
] as const) {
  test(`Pi capture rejects ${label} languages before retaining data`, () => {
    const { host, source } = fixture(), before = source.stats();
    assert.throws(() => source.pi.capturePiSource('card', 1, 'x', value as string), /invalid Pi source/);
    assert.deepEqual(source.stats(), before);
    assert.equal(host.calls, 0);
  });
}

test('warm Pi source and bridge visits use cached UTF8 and copy no rows', () => {
  const { source, budget } = fixture(); const text = 'é😀\n';
  source.pi.capturePiSource('warm', 1, text, 'javascript'); store(source, budget, 'warm', 2, [text.slice(0, -1), '']);
  const before = source.stats(), byteLength = Buffer.byteLength; let measured = 0;
  Buffer.byteLength = function(value: Parameters<typeof byteLength>[0], encoding?: Parameters<typeof byteLength>[1]) {
    if (value === text) measured++;
    return byteLength(value, encoding);
  };
  try {
    for (let i = 0; i < 100; i++) {
      assert.equal(source.pi.capturePiSource('warm', 1, text, 'javascript'), true);
      assert.equal(source.pi.borrowPiSource('warm')!.utf8Bytes, 7);
      assert.equal(bridge(source, 'warm', 1, 2).available, true);
    }
  } finally { Buffer.byteLength = byteLength; }
  assert.equal(measured, 0); assert.deepEqual(source.stats(), before);
});

test('Pi snapshots and native snapshots share the same byte pool and removal owner', () => {
  const { host, source, budget } = fixture({ retention: { maxBytes: 8192 } });
  const text = 'let x;';
  source.pi.capturePiSource('same', 1, text, 'typescript'); store(source, budget, 'same', 1, [text]);
  source.observe({ key: 'same', version: 1, text, path: 'a.ts', language: 'typescript', complete: true });
  const held = source.stats();
  assert.equal(held.retention.entries, 2); assert.equal(held.sourceRecords, 1); assert.equal(held.piSourceRecords, 1);
  assert.ok(held.retention.bridgeBytes > 0 && held.retention.retainedBytes <= 8192);
  source.remove('same'); assert.equal(source.stats().retention.entries, 0);
  assert.equal(source.stats().piSourceRecords, 0); assert.equal(source.stats().sourceRecords, 0);
  assert.equal(source.stats().bookkeepingBytes, 128); assert.equal(host.calls, 0);
});

test('language, palette and incarnation authority reject stale Pi results', () => {
  const { source, budget } = fixture(); const text = 'x';
  const red = ['\x1b[31mx\x1b[39m'], green = ['\x1b[32mx\x1b[39m'];
  assert.equal(source.pi.capturePiSource('identity', 1, text, 'javascript'), true);
  const first = source.pi.borrowPiSource('identity');
  assert.ok(first, 'capture initial JavaScript source');
  const install = (capture: typeof first, palette: number, rows: readonly string[]) =>
    installControllerProjection(source, budget, 'identity', capture.generation, capture.version, capture.text, palette, rows);
  assert.equal(install(first, 1, red), true);
  assert.equal(bridge(source, 'identity', 1, 2).available, false);
  assert.equal(install(first, 2, green), true);
  assert.equal(bridge(source, 'identity', 1, 1).available, false);
  const current = source.pi.piProjection('identity', 1, 2);
  assert.ok(current);
  const before = budget.stats();
  const assertCurrent = () => {
    assert.equal(source.pi.piProjection('identity', 1, 2)?.revision, current.revision);
    assert.deepEqual(bridge(source, 'identity', 1, 2), { available: true, ranges: [[0, 1, 0]] });
    assert.deepEqual(budget.stats(), before);
  };
  assert.equal(install(first, 2, ['wrong']), false, 'reject malformed rows with current authority');
  assertCurrent();
  assert.equal(install(first, 1, red), false, 'reject an older palette with valid rows');
  assertCurrent();

  assert.equal(source.pi.capturePiSource('identity', 1, text, 'bash'), true);
  const changed = source.pi.borrowPiSource('identity');
  assert.ok(changed, 'capture source after language change');
  assert.notEqual(changed.generation, first.generation);
  assert.equal(install(first, 2, red), false, 'reject the prior language generation with valid rows');
  assert.equal(bridge(source, 'identity', 1, 2).available, false);
  assert.equal(install(changed, 2, green), true);

  source.remove('identity');
  assert.equal(source.pi.capturePiSource('identity', 1, text, 'bash'), true);
  const recreated = source.pi.borrowPiSource('identity');
  assert.ok(recreated, 'capture source after removal');
  assert.notEqual(recreated.generation, first.generation, 'do not reuse the first generation after removal');
  assert.notEqual(recreated.generation, changed.generation, 'do not reuse the last generation after removal');
  assert.equal(install(first, 2, red), false, 'reject the first incarnation after removal with valid rows');
  assert.equal(install(changed, 2, red), false, 'reject a removed incarnation with valid rows');
  assert.equal(bridge(source, 'identity', 1, 2).available, false);
  assert.equal(install(recreated, 2, green), true);
});

test('changed text retires colors; equal text aliases later source versions without recoloring', () => {
  const { source, budget } = fixture();
  source.pi.capturePiSource('changing', 1, 'old', 'bash'); store(source, budget, 'changing', 3, ['old']);
  const old = source.pi.borrowPiSource('changing')!;
  source.pi.capturePiSource('changing', 2, 'new', 'bash');
  assert.equal(bridge(source, 'changing', 2, 3).available, false);
  assert.equal(installControllerProjection(source, budget, 'changing', old.generation, 1, old.text, 3, ['old']), false);
  store(source, budget, 'changing', 3, ['new']); const heldBytes = source.stats().retention.bridgeBytes;
  const install = SemanticRetentionPool.prototype.adoptPiFlat; let replacements = 0;
  SemanticRetentionPool.prototype.adoptPiFlat = function(...args) { replacements++; return install.apply(this, args); };
  try { source.pi.capturePiSource('changing', 3, 'new', 'bash'); } finally { SemanticRetentionPool.prototype.adoptPiFlat = install; }
  assert.equal(replacements, 0, 'an equal-text alias never reinstalls/copies Pi rows');
  assert.deepEqual(bridge(source, 'changing', 3, 3), { available: true, ranges: [[0, 3, 0]] });
  assert.equal(source.stats().retention.bridgeBytes, heldBytes);
  assert.throws(() => source.pi.capturePiSource('changing', 2, 'new', 'bash'), /non-monotonic/);
});

test('ordinary byte pressure releases Pi rows and does not retry an unchanged capture', () => {
  const { source, budget } = fixture({ retention: { maxBytes: 8192 } });
  source.pi.capturePiSource('pressure', 1, 'x'.repeat(100), 'bash'); assert.ok(store(source, budget, 'pressure', 1, ['x'.repeat(100)]));
  assert.ok(source.pi.borrowPiSource('pressure')); assert.ok(source.pi.piProjection('pressure', 1, 1));
  source.observe({ key: 'large', version: 1, text: 'y'.repeat(3500), language: 'text', complete: true });
  assert.equal(source.pi.borrowPiSource('pressure'), undefined);
  assert.equal(bridge(source, 'pressure', 1, 1).available, false);
  const held = source.stats();
  for (let i = 0; i < 20; i++) assert.equal(source.pi.capturePiSource('pressure', 1, 'x'.repeat(100), 'bash'), false);
  assert.deepEqual(source.stats(), held);
  assert.equal(source.pi.capturePiSource('pressure', 2, 'x'.repeat(100), 'bash'), true);
  assert.ok(source.stats().retention.retainedBytes <= 8192);
});

test('bridge-only lifetime closes while native work is disabled; disposal forbids resurrection', () => {
  const { source, budget } = fixture(); source.setEnabled(false);
  source.pi.capturePiSource('disabled', 1, 'x'); store(source, budget, 'disabled', 0, ['x']);
  source.setEnabled(false); assert.equal(bridge(source, 'disabled', 1, 0).available, true);
  source.dispose(); assert.equal(source.stats().piSourceRecords, 0); assert.equal(source.stats().retention.entries, 0);
  assert.equal(source.pi.capturePiSource('disabled', 1, 'x'), false); assert.equal(source.pi.borrowPiSource('disabled'), undefined);
  assert.equal(bridge(source, 'disabled', 1, 0).available, false);
});

test('reentrant removal stops a Pi row visit and rejects its provisional result', () => {
  const { source, budget } = fixture(); source.pi.capturePiSource('remove', 1, 'x\ny'); store(source, budget, 'remove', 1, ['x', '\x1b[31my']);
  const seen: number[] = [];
  const available = source.pi.piProjection('remove', 1, 1)!.visitRanges((start) => { seen.push(start); source.remove('remove'); });
  assert.equal(available, false); assert.deepEqual(seen, [0]); assert.equal(source.stats().retention.entries, 0);
});

test('a rejected replacement drops the prior Pi allocation instead of leaving unowned rows', () => {
  const { source, budget } = fixture({ retention: { maxBytes: 8192 } });
  source.pi.capturePiSource('replacement', 1, 'old');
  const old = source.pi.borrowPiSource('replacement')!;
  installControllerProjection(source, budget, 'replacement', old.generation, 1, old.text, 1, ['old']);
  assert.equal(source.pi.capturePiSource('replacement', 2, 'y'.repeat(4000)), false);
  assert.equal(source.stats().retention.entries, 0);
  assert.equal(source.stats().retention.retainedBytes, 0);
  assert.equal(source.pi.borrowPiSource('replacement'), undefined);
  assert.equal(installControllerProjection(source, budget, 'replacement', old.generation, 1, old.text, 1, ['old']), false);
  source.remove('replacement');
  assert.equal(source.stats().bookkeepingBytes, 128);
  source.dispose();
});

function capturedPiOwner() {
  const budget = new DataBudget(OCCIPITAL_LIMITS.retainedBytes);
  const source = new SourceExecution(new Unavailable(), { retention: { budget } });
  source.pi.capturePiSource('first', 1, 'first\n', 'bash');
  store(source, budget, 'first', 1, ['first', '']);
  return { weak: new WeakRef(source), capture: source.pi.borrowPiSource('first')! };
}

test('first Pi owner collects with a borrowed primitive capture and a second live owner', async () => {
  assert.equal(typeof global.gc, 'function');
  const { source, budget } = fixture();
  source.pi.capturePiSource('second', 1, 'second', 'bash'); store(source, budget, 'second', 1, ['second']);
  const { weak, capture } = capturedPiOwner();
  let collected = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    await new Promise<void>(resolve => setImmediate(resolve));
    global.gc!();
    await new Promise<void>(resolve => setImmediate(resolve));
    if (weak.deref() === undefined) { collected = true; break; }
  }
  assert.equal(collected, true);
  assert.equal(capture.text, 'first\n');
  assert.deepEqual(bridge(source, 'second', 1, 1), { available: true, ranges: [[0, 6, 0]] });
});

test('bookkeeping refusal of a changed source revokes the old Pi capture before returning false', () => {
  const { source, budget } = fixture({ maxBookkeepingBytes: 1280 });
  assert.equal(source.pi.capturePiSource('card', 1, 'old'), true);
  const old = source.pi.borrowPiSource('card')!;
  assert.equal(store(source, budget, 'card', 1, ['old']), true);
  assert.equal(source.pi.capturePiSource('card', 2, 'new', 'x'.repeat(128)), false);
  assert.equal(source.pi.borrowPiSource('card'), undefined);
  assert.equal(bridge(source, 'card', 1, 1).available, false);
  assert.equal(installControllerProjection(source, budget, 'card', old.generation, old.version, old.text, 1, ['old']), false);
  assert.equal(source.stats().retention.entries, 0);
  const held = source.stats();
  for (let attempt = 0; attempt < 20; attempt++) assert.equal(source.pi.capturePiSource('card', 2, 'new', 'x'.repeat(128)), false);
  assert.deepEqual(source.stats(), held);
  assert.equal(source.pi.capturePiSource('card', 3, 'new'), true);
  assert.equal(source.pi.borrowPiSource('card')!.text, 'new');
});

test('native projection borrows its current logical snapshot without a second source/bridge allocation', () => {
  const { source, host } = fixture();
  const text = 'é\t😀\n';
  assert.equal(source.observe({ key: 'native', version: 1, text, path: 'a.ts', language: 'typescript',
    complete: false }), true);
  const before = source.stats(), measure = Buffer.byteLength; let measured = 0;
  Buffer.byteLength = function(value: Parameters<typeof measure>[0], encoding?: Parameters<typeof measure>[1]) {
    if (value === text) measured++;
    return measure(value, encoding);
  };
  try {
    const first = source.borrowSource('native')!;
    assert.equal(first.text, text); assert.equal(first.utf8Bytes, 8);
    assert.equal(first.path, 'a.ts'); assert.equal(first.language, 'typescript');
    for (let visit = 0; visit < 100; visit++) assert.deepEqual(source.borrowSource('native'), first);
    Reflect.set(first, 'text', 'caller mutation');
    assert.equal(source.borrowSource('native')!.text, text);
  } finally { Buffer.byteLength = measure; }
  assert.equal(measured, 0); assert.deepEqual(source.stats(), before);
  assert.equal(source.stats().retention.entries, 1); assert.equal(source.stats().piSourceRecords, 0);
  assert.equal(host.calls, 0);
  source.observe({ key: 'native', version: 2, text, path: 'a.ts', language: 'typescript', complete: true });
  assert.equal(source.borrowSource('native')!.version, 2);
  source.remove('native'); assert.equal(source.borrowSource('native'), undefined);
});

test('Pi bridge readiness is a constant primitive query with version/palette and alias authority', () => {
  const { source, budget } = fixture();
  assert.equal(hasProjection(source, 'a', 1, 1), false);
  assert.ok(source.pi.capturePiSource('a', 1, 'one'));
  const capture = source.pi.borrowPiSource('a')!;
  assert.equal(hasProjection(source, 'a', 1, 1), false);
  assert.ok(installControllerProjection(source, budget, 'a', capture.generation, 1, capture.text, 1, ['one']));
  const before = source.stats(), piProjection = source.pi.piProjection.bind(source.pi);
  source.pi.piProjection = (...args) => {
    const reader = piProjection(...args);
    return reader && { ...reader, visitRanges() { throw new Error('readiness walked ranges'); }, visitStyles() { throw new Error('readiness walked styles'); } };
  };
  try { for (let index = 0; index < 100; index++) assert.equal(hasProjection(source, 'a', 1, 1), true); }
  finally { source.pi.piProjection = piProjection; }
  assert.deepEqual(source.stats(), before);
  assert.equal(hasProjection(source, 'a', 2, 1), false);
  assert.equal(hasProjection(source, 'a', 1, 2), false);
  assert.ok(source.pi.capturePiSource('a', 2, 'one'));
  assert.equal(hasProjection(source, 'a', 2, 1), true);
  assert.ok(source.pi.capturePiSource('a', 2, 'one', 'bash'));
  assert.equal(hasProjection(source, 'a', 2, 1), false);
  source.pi.remove('a');
  assert.equal(hasProjection(source, 'a', 2, 1), false);
});


test('canonical Pi classifier failure is exact, aliases equal text, and differs from admission refusal', () => {
  const { source } = fixture(); source.setEnabled(false);
  source.pi.capturePiSource('failure', 1, 'x', 'bash');
  const capture = source.pi.borrowPiSource('failure')!;
  assert.equal(source.pi.piFailure('failure', 1, 1), undefined);
  assert.equal(source.pi.recordPiFailure('failure', capture.generation, 1, 1, 'threw'), true);
  assert.equal(source.pi.piFailure('failure', 1, 1), 'threw');
  assert.equal(hasProjection(source, 'failure', 1, 1), false);
  source.pi.capturePiSource('failure', 2, 'x', 'bash');
  assert.equal(source.pi.piFailure('failure', 2, 1), 'threw');
  assert.equal(source.pi.piFailure('failure', 2, 2), undefined);
  assert.equal(source.pi.recordPiFailure('failure', capture.generation, 1, 2, 'invalid_rows'), false, 'stale version rejected');
  assert.equal(source.pi.recordPiFailure('failure', capture.generation, 2, 2, 'invalid_rows'), true);
  assert.equal(source.pi.piFailure('failure', 2, 2), 'invalid_rows');
  assert.equal(source.pi.recordPiFailure('failure', capture.generation, 2, 1, 'threw'), false, 'reentrant older palette rejected');
  source.pi.capturePiSource('failure', 3, 'y', 'bash');
  assert.equal(source.pi.piFailure('failure', 3, 2), undefined);
  assert.equal(source.pi.recordPiFailure('failure', capture.generation, 3, 2, 'threw'), false, 'old incarnation rejected');
  const changed = source.pi.borrowPiSource('failure')!;
  source.pi.recordPiFailure('failure', changed.generation, 3, 2, 'threw');
  source.pi.capturePiSource('failure', 3, 'y', 'rust');
  assert.equal(source.pi.piFailure('failure', 3, 2), undefined);
  const current = source.pi.borrowPiSource('failure')!;
  source.remove('failure'); source.pi.capturePiSource('failure', 1, 'y', 'rust');
  assert.equal(source.pi.recordPiFailure('failure', current.generation, 1, 2, 'threw'), false);
  assert.equal(source.stats().retention.bridgeBytes, 0, 'failure stores no dummy rows');
  const refused = fixture({ retention: { maxBytes: 1 } }).source;
  assert.equal(refused.pi.capturePiSource('no-room', 1, 'x'), false);
  assert.equal(refused.pi.piFailure('no-room', 1, 2), undefined);
});

test('Pi readiness and visits bypass accounting/source comparisons and retain real LRU behavior', () => {
  const { source, budget } = fixture(); source.pi.capturePiSource('ready', 1, 'x'); store(source, budget, 'ready', 1, ['x']);
  const status = SemanticRetentionPool.prototype.status;
  SemanticRetentionPool.prototype.status = () => { throw Error('accounting path invoked'); };
  try {
    assert.equal(hasProjection(source, 'ready', 1, 1), true);
    assert.deepEqual(bridge(source, 'ready', 1, 1), { available: true, ranges: [[0, 1, 0]] });
  } finally { SemanticRetentionPool.prototype.status = status; }
  const storage = SemanticRetentionPool.create({ maxBytes: 3800 }), { pool } = storage;
  const first = pool.admit('first', 1, 'x').generation!;
  assert.ok(installProjection(storage, first, 1, 'x').accepted);
  const second = pool.admit('second', 1, 'y').generation!;
  assert.ok(pool.status(first)); assert.ok(pool.status(second), 'both LRU competitors are live before eviction');
  assert.equal(pool.bridgeVersion(first), 1);
  pool.admit('third', 1, 'z');
  assert.ok(pool.status(first)); assert.equal(pool.status(second), undefined);
});


test('reentrant Pi outcomes cannot replace an already-current failure or valid same-palette bridge', () => {
  const { source, budget } = fixture(); source.pi.capturePiSource('reentrant', 1, 'x', 'bash');
  const capture = source.pi.borrowPiSource('reentrant')!;
  assert.equal(source.pi.recordPiFailure('reentrant', capture.generation, 1, 1, 'invalid_rows'), true);
  assert.equal(installControllerProjection(source, budget, 'reentrant', capture.generation, 1, 'x', 1, ['x']), false);
  assert.equal(installControllerProjection(source, budget, 'reentrant', capture.generation, 1, 'x', 2, ['x']), true);
  assert.equal(source.pi.recordPiFailure('reentrant', capture.generation, 1, 2, 'threw'), false);
  assert.equal(hasProjection(source, 'reentrant', 1, 2), true);
  assert.equal(source.pi.recordPiFailure('reentrant', capture.generation, 1, 1, 'threw'), false);
});
