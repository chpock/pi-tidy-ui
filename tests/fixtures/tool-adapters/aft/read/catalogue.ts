import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

export type ReadMode = 'default' | 'hashline';
export type ReadSeed = string | { line: string; repeats: number } | { prefix: string; repeatChar: string; repeatCount: number; suffix: string };
export type ReadResult = {
  content: { type: string; text?: string }[];
  details?: Record<string, unknown>;
  structuredContent?: unknown;
  isError?: boolean;
};
export type ReadContract = {
  kind: 'contract';
  id: string;
  mode: ReadMode;
  family: string;
  stage: 'prepare' | 'schema' | 'execute';
  seed: { files: Record<string, ReadSeed> };
  args: Record<string, unknown>;
  result?: ReadResult;
  error?: string;
  sourceSha256: Record<string, string>;
};
export type ReadSynthetic = {
  kind: 'synthetic';
  id: string;
  reason: string;
  mode: ReadMode;
  args: Record<string, unknown>;
  result: { content: { type: string; text?: string }[]; details: Record<string, unknown> };
};

function updateRepeatedSeed(hash: ReturnType<typeof createHash>, value: string, repeats: number) {
  assert.ok(Number.isSafeInteger(repeats) && repeats >= 0, 'seed repeat count must be a nonnegative safe integer');
  if (value.length === 0 || repeats === 0) return;
  const repeatsPerChunk = Math.max(1, Math.floor((1024 * 1024) / Buffer.byteLength(value)));
  const chunkRepeats = Math.min(repeats, repeatsPerChunk);
  const chunk = value.repeat(chunkRepeats);
  for (let remaining = repeats; remaining > 0;) {
    const count = Math.min(remaining, chunkRepeats);
    hash.update(count === chunkRepeats ? chunk : value.repeat(count));
    remaining -= count;
  }
}

// Keep compact repeated test seeds compact while verifying them in bounded chunks.
export function hashReadSeed(seed: ReadSeed): string {
  const hash = createHash('sha256');
  if (typeof seed === 'string') hash.update(seed);
  else if ('line' in seed) updateRepeatedSeed(hash, seed.line, seed.repeats);
  else {
    hash.update(seed.prefix);
    updateRepeatedSeed(hash, seed.repeatChar, seed.repeatCount);
    hash.update(seed.suffix);
  }
  return hash.digest('hex');
}

const sourceHashDeferredToOfflineControl = new Set(['D-scan-before-range', 'H-scan-before-range']);

export function loadCatalogue(root = new URL('./', import.meta.url)) {
  const read = (name: string) => JSON.parse(readFileSync(new URL(name, root), 'utf8')) as any;
  const index = read('index.json') as {
    baseline: { aft: string; pi: string };
    identity: { engine: string; adapter: string };
    caseCount: number;
    byMode: Record<ReadMode, number>;
  };
  assert.ok(index.baseline?.aft && index.baseline?.pi);
  assert.match(index.identity?.engine ?? '', /^[0-9a-f]{64}$/u);
  assert.match(index.identity?.adapter ?? '', /^[0-9a-f]{64}$/u);
  const inventory = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter(name => name.endsWith('.json')).map(name => name.replaceAll('\\', '/'));
  assert.deepEqual(inventory.sort(), ['catalogue/read.json', 'index.json', 'synthetic.json']);

  const rows = read('catalogue/read.json') as ReadContract[];
  assert.ok(Array.isArray(rows) && rows.length === index.caseCount && rows.length > 0);
  const contracts = new Map<string, ReadContract>();
  const folders = new Set<string>();
  const byMode: Record<ReadMode, number> = { default: 0, hashline: 0 };
  for (const row of rows) {
    assert.equal(row.kind, 'contract', row.id);
    assert.match(row.id, /^[DH]-[a-z0-9-]+$/u);
    assert.ok(!contracts.has(row.id), `duplicate ${row.id}`);
    assert.ok(row.mode === 'default' || row.mode === 'hashline', row.id);
    assert.equal(row.mode, row.id.startsWith('H-') ? 'hashline' : 'default', row.id);
    assert.ok(row.stage === 'prepare' || row.stage === 'schema' || row.stage === 'execute', row.id);
    assert.ok(row.family && row.seed?.files && row.args && row.sourceSha256, row.id);
    assert.ok(typeof row.args.path === 'string' && row.args.path.startsWith(`case-${row.id}/`), row.id);
    assert.notEqual(Object.hasOwn(row, 'result'), Object.hasOwn(row, 'error'), row.id);
    if (row.result) {
      assert.ok(Array.isArray(row.result.content), row.id);
      assert.ok(row.result.details && typeof row.result.details === 'object', row.id);
    } else assert.ok(typeof row.error === 'string', row.id);
    assert.deepEqual(Object.keys(row.sourceSha256).sort(), Object.keys(row.seed.files).sort(), row.id);
    const largeScanSeed = sourceHashDeferredToOfflineControl.has(row.id);
    for (const [name, seed] of Object.entries(row.seed.files)) {
      assert.match(row.sourceSha256[name] ?? '', /^[0-9a-f]{64}$/u, `${row.id}: missing source digest for ${name}`);
      if (largeScanSeed) {
        assert.ok(typeof seed === 'object' && seed !== null && 'line' in seed, `${row.id}: large scan seed is not repeated compactly`);
        assert.equal(Buffer.byteLength(seed.line), 1024, `${row.id}: large scan seed line length drifted`);
        assert.equal(seed.repeats, 102400, `${row.id}: large scan seed repeat count drifted`);
      } else assert.equal(hashReadSeed(seed), row.sourceSha256[name], `${row.id}: source seed changed for ${name}`);
    }
    const folder = row.args.path.split('/')[0]!;
    assert.ok(!folders.has(folder), `duplicate project folder ${folder}`);
    folders.add(folder);
    byMode[row.mode]++;
    contracts.set(row.id, row);
  }
  assert.deepEqual(byMode, index.byMode);

  const synthetic = new Map<string, ReadSynthetic>();
  for (const row of read('synthetic.json') as ReadSynthetic[]) {
    assert.equal(row.kind, 'synthetic', row.id);
    assert.ok(row.id && row.reason.trim() && row.args && row.result?.details && Array.isArray(row.result.content));
    assert.ok(!contracts.has(row.id) && !synthetic.has(row.id), `duplicate synthetic ${row.id}`);
    synthetic.set(row.id, row);
  }
  assert.ok(synthetic.size > 0);
  return { baseline: index.baseline, identity: index.identity, contracts, synthetic, byMode };
}
