import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

export type Contract = {
  kind: 'contract'; id: string; folder: string; alias?: string; groups?: string[]; label?: string;
  mode: 'hashline' | 'default'; stage: 'prepare' | 'execute' | 'schema'; setup: Record<string, unknown>;
  args: Record<string, unknown>;
  result: { details?: Record<string, unknown>; content?: { type: string; text: string }[]; error?: string };
  after: Record<string, string>;
};

type Synthetic = { kind: 'synthetic'; id: string; reason: string; details: Record<string, unknown> };

export function loadCatalogue(root = new URL('./', import.meta.url)) {
  const read = (name: string) => JSON.parse(readFileSync(new URL(name, root), 'utf8'));
  const { baseline, batches } = read('index.json');
  const contracts = new Map<string, Contract>();
  const synthetic = new Map<string, Synthetic>();
  const sessions = new Map<string, Contract[]>();
  assert.ok(typeof baseline.aft === 'string' && baseline.aft && typeof baseline.pi === 'string' && baseline.pi);
  const inventory = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter(name => name.endsWith('.json')).map(name => name.replaceAll('\\', '/'));
  assert.deepEqual(inventory.sort(), ['index.json', 'synthetic.json', ...Object.keys(batches).map(key => `catalogue/${key}.json`)].sort());
  const folders = new Set<string>();
  for (const [batch, count] of Object.entries(batches)) {
    assert.match(batch, /^[a-z0-9-]+$/);
    const rows: Contract[] = read(`catalogue/${batch}.json`);
    assert.ok(Array.isArray(rows) && rows.length > 0 && rows.length === count, batch);
    for (const row of rows) {
      assert.equal(row.kind, 'contract', row.id);
      assert.match(row.id, /^[a-zA-Z0-9:-]+$/);
      assert.match(row.folder, /^[a-zA-Z0-9-]+$/);
      assert.ok(!contracts.has(row.id), `duplicate ${row.id}`);
      assert.ok(row.mode === 'hashline' || row.mode === 'default');
      if (batch === 'corpus' && row.mode === 'hashline') {
        assert.ok(typeof row.label === 'string' && row.label.length > 0, `${row.id}: missing request label`);
      }
      assert.ok(row.stage === 'execute' || row.stage === 'schema' || row.stage === 'prepare');
      assert.ok(row.args && row.setup.files && row.after && row.result);
      if ('error' in row.result) assert.equal(typeof row.result.error, 'string');
      else assert.ok(row.result.details && Array.isArray(row.result.content));
      const key = `${batch}/${row.mode}`;
      const session = sessions.get(key) ?? [];
      if (row.setup.requires) assert.ok(session.some(other => other.id === row.setup.requires), row.id);
      const folder = `${key}/${row.folder}`;
      assert.ok(!folders.has(folder), `duplicate project ${folder}`);
      folders.add(folder);
      session.push(row);
      sessions.set(key, session);
      contracts.set(row.id, row);
    }
  }
  assert.ok(contracts.size > 0);
  for (const row of read('synthetic.json') as Synthetic[]) {
    assert.equal(row.kind, 'synthetic', row.id);
    assert.ok(row.id && row.reason.trim() && row.details && !contracts.has(row.id) && !synthetic.has(row.id));
    synthetic.set(row.id, row);
  }
  return { baseline, contracts, synthetic, sessions };
}
