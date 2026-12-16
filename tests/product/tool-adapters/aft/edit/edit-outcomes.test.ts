import '../../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { hashlineEditEnvelope, decodeHashlineEdit } from '../../../../../src/tool-adapters/aft/edit-outcomes.ts';
import { contract, detailsFor } from '../../../../fixtures/tool-adapters/aft/edit/inputs.ts';
import { applied, foldedUnixPathDetails } from '../../../../fixtures/tool-adapters/aft/edit/group.ts';
import { loadCatalogue } from '../../../../fixtures/tool-adapters/aft/edit/catalogue.ts';
import type { ToolCallSnapshot } from '../../../../../src/tool-adapters/contracts.ts';

function call(id: string, details: Record<string, unknown>, overrides: Partial<ToolCallSnapshot> = {}): ToolCallSnapshot {
  return { name: 'edit', id, args: contract(id).args, result: { details }, partial: false, expanded: false,
    executionStarted: true, argsComplete: true, resultFailed: false, hasResult: true, ...overrides };
}
function decode(id: string, details = detailsFor(id) as Record<string, unknown>, cwd = '/project') {
  const candidate = hashlineEditEnvelope(call(id, details));
  assert.ok(candidate);
  const facts = decodeHashlineEdit(candidate, cwd);
  assert.ok(facts);
  return facts;
}

test('G08 / A29 use returned order and classify identical minus rows by effect evidence', () => {
  const details = detailsFor('HG2');
  details.files.reverse();
  const files = details.files as Array<{ path: string; diff: string }>;
  const facts = decode('HG2', details);
  assert.deepEqual(facts.operations.map(({ action, path }) => [action, path]), [['delete', files[0]!.path], ['edit', files[1]!.path]]);
  assert.equal(facts.operations[1]?.action === 'edit' && facts.operations[1].diff, files[1]!.diff);
});

test('A12 identifies a written destination and failed source removal without a file list', () => {
  const details: Record<string, unknown> = detailsFor('HF3');
  delete details.files;
  const facts = decode('HF3', details);
  assert.equal(facts.state, 'stopped');
  assert.deepEqual(facts.operations, []);
  assert.deepEqual(facts.state === 'stopped' && facts.stop,
    { action: 'move', path: '/project/HF3/ro/a.txt', destination: 'HF3/b.txt', reason: 'source-removal' });
});

test('A22 / A28 do not assign an action to multiple rows with one matching classification', () => {
  assert.equal(decode('a22:delete', foldedUnixPathDetails('a22:delete')).state, 'unknown');
  assert.equal(decode('a22:delete').operations.filter(row => row.action === 'delete').length, 2);
});

test('A25 incomplete classification does not erase independently matched work', () => {
  const details = detailsFor('HG2');
  details.classifications = [applied('/project/HG2/b.txt', 'primary', true)];
  const facts = decode('HG2', details);
  assert.equal(facts.state, 'complete');
  assert.equal(facts.state === 'complete' && facts.unknownOperations, true);
  assert.deepEqual(facts.operations.map(({ action, path }) => [action, path]), [['delete', 'HG2/b.txt']]);
});

test('A21 takes precedence over A26 even after independently applied work', () => {
  const details = detailsFor('HG2');
  assert.equal(decode('HG2', { ...details, files: [] }).state, 'unavailable');
  assert.equal(decode('HG2', { ...details, files: [], partial: true }).state, 'unknown');
  assert.equal(decode('HG2', { ...details, files: [], rolledBack: true }).state, 'unknown');
});

test('format admission is independent of the request grammar only with strong saved evidence', () => {
  const details = detailsFor('HR1');
  for (const overrides of [{ partial: true }, { resultFailed: true }, { name: 'write' }]) {
    assert.equal(hashlineEditEnvelope(call('HR1', details, overrides)), undefined);
  }
  const foreign = { args: { patch: '--- a/a.txt\n+++ b/a.txt', extra: true } };
  assert.equal(hashlineEditEnvelope(call('HR1', { diff: 'text', additions: 2 }, foreign)), undefined);
  const strong = hashlineEditEnvelope(call('HR1', details, foreign));
  assert.ok(strong);
  assert.equal(decodeHashlineEdit(strong, '/project')?.operations[0]?.action, 'delete');
});

test('A21 an identified failed operation contradicts an explicit completion claim', () => {
  for (const id of ['HF2', 'HF3']) {
    const details = detailsFor(id);
    assert.equal(decode(id, details).state, 'stopped', id);
    assert.equal(decode(id, { ...details, complete: true, partial: false }).state, 'unknown', id);
  }
});

test('A26 recognized saved outcome cannot fall back to its aggregate diff when files is missing', () => {
  const details: Record<string, unknown> = detailsFor('HR1');
  const args = { path: 'HR1/a.txt' };
  for (const damaged of [[], null, undefined]) {
    if (damaged === undefined) delete details.files;
    else details.files = damaged;
    const envelope = hashlineEditEnvelope(call('HR1', details, { args }));
    assert.ok(envelope, 'recognize the saved classifications and status without Hashline arguments');
    assert.equal(decodeHashlineEdit(envelope, '/project')?.state, 'unavailable');
  }
});

test('A29 unmatched file path does not erase an independently identified stop', () => {
  const details = detailsFor('HF2');
  const baseline = decode('HF2', details);
  assert.ok(baseline.state === 'stopped' && baseline.stop);
  const facts = decode('HF2', { ...details, files: [{ path: 'HF2/other.txt' }] });
  assert.equal(facts.state, 'stopped');
  assert.deepEqual(facts.stop, baseline.stop);
  assert.equal(facts.operations.length, 0, 'do not attach the unmatched diff to an operation');
});

test('A28 colliding complete and incomplete move evidence cannot attribute a completed move', () => {
  const details = detailsFor('HF3');
  const baseline = decode('HF3', details);
  assert.ok(baseline.state === 'stopped' && baseline.stop);
  const dest = applied('HF3/b.txt', 'mv_destination', false);
  const source = applied('HF3/ro/a.txt', 'mv_source', true);
  assert.ok(Array.isArray(details.classifications));
  const facts = decode('HF3', { ...details, files: [{ path: 'HF3/b.txt', sourcePath: 'HF3/ro/a.txt' }],
    classifications: [dest, source, ...details.classifications] });
  assert.equal(facts.state, 'stopped');
  assert.deepEqual(facts.stop, baseline.stop);
  assert.equal(facts.operations.length, 0, 'the colliding result does not establish a completed move');
});

test('baseline operation envelopes keep the saved file order and identify partial stops', () => {
  const uncovered: string[] = [];
  let checked = 0;
  for (const { id, mode, result } of loadCatalogue().contracts.values()) {
    const details = result.details;
    if (mode !== 'hashline' || !details || !Array.isArray(details.files)) continue;
    const facts = decode(id, details);
    const stopped = details.partial === true;
    if (facts.state !== (stopped ? 'stopped' : 'complete') || (facts.state === 'stopped' && !facts.stop)) {
      uncovered.push(`${id}: ${facts.state}${stopped ? `, ${details.stop_reason}` : ''}`); continue;
    }
    const returned = details.files.slice(0, facts.state === 'stopped' && facts.stop?.reason === 'source-removal' ? -1 : undefined);
    const ordered = facts.operations.map(e => e.action === 'move' ? e.destination : e.path);
    if (ordered.length !== returned.length || !ordered.every((path, i) => path === returned[i]?.path)) uncovered.push(`${id}: file order`);
    checked++;
  }
  assert.ok(checked > 300, `only ${checked} selected catalogue entries`);
  assert.deepEqual(uncovered, []);
});

test('the current producer can remove a destination and then move to it in one request', () => {
  const facts = decode('v074:replace');
  assert.equal(facts.state, 'complete');
  assert.deepEqual(facts.operations, [
    { action: 'delete', path: 'replace/b.txt' },
    { action: 'move', path: '/project/replace/a.txt', destination: 'replace/b.txt' },
  ]);
});

for (const [id, completed, omitted] of [
  ['dest-mixed', ['edit', 'move', 'delete'], false],
  ['dest-omitted', ['move', 'delete', 'move', 'delete', 'move', 'delete', 'move', 'delete', 'edit'], true],
  ['dest-unchanged', ['unchanged', 'edit'], false],
] as const) test(`an absent destination can still stop a partial ${id} request`, () => {
  const facts = decode(`v074:${id}`);
  assert.equal(facts.state, 'stopped');
  assert.deepEqual(facts.stop, { action: 'move', path: `/project/${id}/source.txt`, destination: `${id}/ro/absent.txt`, reason: 'destination-write' });
  assert.deepEqual(facts.operations.map(operation => operation.action), completed);
  assert.equal(facts.diffOmitted, omitted);
});
