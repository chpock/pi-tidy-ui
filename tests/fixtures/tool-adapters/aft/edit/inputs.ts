import assert from 'node:assert/strict';
import { loadCatalogue } from './catalogue.ts';

const { contracts, synthetic } = loadCatalogue();
export const captures = {
  cwd: '/project',
  cases: [...contracts.values()].flatMap(({ id, label, args, result }) => {
    if (label === undefined) return [];
    assert.ok(typeof args.patch === 'string');
    return [{ id, label, patch: args.patch, error: result.error }];
  }),
};

export function contract(id: string) {
  const row = contracts.get(id);
  assert.ok(row, `unknown AFT edit fixture: ${id}`);
  return structuredClone({ args: row.args, ...row.result });
}

export function detailsFor(id: string): Record<string, unknown> & { files: unknown[] } {
  const { details } = contract(id);
  assert.ok(details && Array.isArray(details.files), `${id}: expected a file result`);
  return { ...details, files: details.files };
}

export function historical(id: string) {
  const row = synthetic.get(id);
  assert.ok(row, `unknown historical fixture: ${id}`);
  return structuredClone(row.details);
}

// These projections keep UI expectations separate from the producer data. Mutations stay local to a test.
export function group<T>(name: string, view: 'response' | 'details' | 'patch' = 'response'): T {
  const rows: Record<string, unknown> = {};
  for (const row of contracts.values()) {
    if (!row.groups?.includes(name)) continue;
    const id = row.alias ?? row.folder;
    assert.ok(!Object.hasOwn(rows, id), `${name}: duplicate ${id}`);
    const input = contract(row.id);
    rows[id] = view === 'details' ? input.details : view === 'patch' ? { patch: input.args.patch, details: input.details } : input;
  }
  assert.ok(Object.keys(rows).length, `unknown fixture group: ${name}`);
  return rows as T;
}

// Model a shared budget overrun without inventing new operations or another producer capture.
export function omitted(id: string) {
  const input = contract(id === 'probe' ? 'b05:move' : id);
  assert.ok(input.details && typeof input.args.patch === 'string');
  const details = input.details;
  if (id !== 'probe') {
    delete details.diff;
    delete details.firstChangedLine;
    details.diffPreviewOmitted = true;
    assert.ok(Array.isArray(details.files));
    for (const file of details.files) delete file.diff;
  }
  return { patch: input.args.patch, details };
}
