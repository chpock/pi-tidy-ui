import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadCatalogue, type Contract } from './catalogue.ts';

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

let replayResults: Record<string, Contract['result']> | undefined;

function savedResult(id: string) {
  replayResults ??= JSON.parse(readFileSync(new URL('../edit-history-0733.json', import.meta.url), 'utf8')).results;
  return replayResults?.[id];
}

export function historicalResponse(id: string) {
  const { args } = contract(id);
  const result = savedResult(id);
  const details = result?.details;
  assert.ok(typeof args.patch === 'string' && details && Array.isArray(details.files) && result.content,
    `${id}: expected a saved Hashline file response`);
  const fileDetails: Record<string, unknown> & { files: readonly unknown[] } = { ...details, files: details.files };
  return structuredClone({ args: { ...args, patch: args.patch }, details: fileDetails, content: result.content });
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

function fixtureGroup<T>(name: string, project: (id: string) => unknown): T {
  const rows: Record<string, unknown> = {};
  for (const row of contracts.values()) {
    if (!row.groups?.includes(name)) continue;
    const id = row.alias ?? row.folder;
    assert.ok(!Object.hasOwn(rows, id), `${name}: duplicate ${id}`);
    rows[id] = project(row.id);
  }
  assert.ok(Object.keys(rows).length, `unknown fixture group: ${name}`);
  return rows as T;
}

// These projections keep UI expectations separate from the producer data. Mutations stay local to a test.
export function group<T>(name: string, view: 'response' | 'details' | 'patch' = 'response'): T {
  return fixtureGroup(name, id => {
    const input = contract(id);
    return view === 'details' ? input.details : view === 'patch' ? { patch: input.args.patch, details: input.details } : input;
  });
}

// Prefer recorded history where available, independently of the current producer outcome.
export function stoppedReplayGroup<T>(name: 'A14' | 'A15' | 'A16' | 'A17partial' | 'A18'): T {
  return fixtureGroup(name, id => {
    const input = savedResult(id) ? historicalResponse(id) : contract(id);
    assert.equal(input.details?.partial, true, `${id}: expected a stopped result`);
    return input;
  });
}

// Model a shared budget overrun without inventing new operations or another producer capture.
export function omitted(id: string) {
  const input = contract(id);
  assert.ok(input.details && typeof input.args.patch === 'string');
  const details = input.details;
  delete details.diff;
  delete details.firstChangedLine;
  details.diffPreviewOmitted = true;
  assert.ok(Array.isArray(details.files));
  for (const file of details.files) delete file.diff;
  return { patch: input.args.patch, details: { ...details, files: details.files } };
}
