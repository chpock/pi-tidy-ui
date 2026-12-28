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

let default074: Record<string, Contract['result']> | undefined;

export function savedDefault074(id: string) {
  // The isolated producer imports this module without mounting the UI replay archives.
  default074 ??= JSON.parse(readFileSync(new URL('../edit-history-0740.json', import.meta.url), 'utf8')).results;
  const row = contracts.get(id), result = default074?.[id];
  assert.ok(row?.mode === 'default' && result, `${id}: missing saved AFT 0.74.0 Default response`);
  return structuredClone({ args: row.args, ...result });
}

let replayResults: Record<string, Contract['result']> | undefined;

function savedResult(id: string) {
  replayResults ??= JSON.parse(readFileSync(new URL('../edit-history-0733.json', import.meta.url), 'utf8')).results;
  return replayResults?.[id];
}

export function historicalResponse(id: string) {
  const result = savedResult(id);
  assert.ok(result, `${id}: missing saved AFT 0.73.3 response`);
  const args = contracts.get(id)?.args;
  assert.ok(typeof args?.patch === 'string', `${id}: expected recorded Hashline arguments`);
  const { details, content } = result;
  assert.ok(details && Array.isArray(details.files) && content, `${id}: expected a saved Hashline file response`);
  const fileDetails: Record<string, unknown> & { files: readonly unknown[] } = { ...details, files: details.files };
  return structuredClone({ args: { ...args, patch: args.patch }, details: fileDetails, content });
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

// Pin replay provenance so a missing saved response cannot switch a test to the current producer.
const stoppedHistory = {
  A14: ['a14:D-dest', 'a14:M-dest', 'a14:MD-dest', 'a14:DE-dest', 'a14:EMD-dest', 'a14:MDMDMDMD-dest'],
  A15: ['a15:L-dest', 'a15:DL-dest', 'a15:LE-dest', 'a15:EL-dest', 'a15:D-dest', 'a15:M-dest',
    'a15:M-unlink', 'a15:MDMDMDMDL-dest'],
  A16: ['a16:N-dest', 'a16:NN-dest', 'a16:NE-dest', 'a16:EN-dest', 'a16:ND-dest', 'a16:MN-dest',
    'a16:NNNNNNNE-dest', 'a16:NL-dest', 'a16:LN-dest', 'a16-zero:D-unlink', 'a16-zero:M-write',
    'a16-zero:M-unlink', 'a16-zero:NDM-write', 'a16-zero:NDM-unlink', 'a16-zero:N-unlink'],
  A17partial: ['a17-io:edit-existing', 'a17-io:edit-sourceExisting', 'a17-io:same-existing', 'a17-io:same-sourceExisting'],
  A18: ['a18:existing', 'a18:sourceExisting'],
};

export function stoppedReplayGroup<T>(name: keyof typeof stoppedHistory): T {
  const expectedHistory = new Set(stoppedHistory[name]);
  const rows = fixtureGroup<T>(name, id => {
    const input = expectedHistory.delete(id) ? historicalResponse(id) : contract(id);
    assert.equal(input.details?.partial, true, `${id}: expected a stopped result`);
    return input;
  });
  assert.equal(expectedHistory.size, 0, `${name}: missing fixture group members: ${[...expectedHistory].join(', ')}`);
  return rows;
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
