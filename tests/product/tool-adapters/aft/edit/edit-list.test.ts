import '../../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { formatReturnedEditPaths } from '../../../../../src/tool-adapters/aft/edit-labels.ts';

test('G09 complete names use result order even when display labels match', () => {
  assert.equal(formatReturnedEditPaths([['b b'], ['b  b'], ['/project/a', 'dir/d,e']], '/project'), '"b b", "b b", a → "dir/d,e"');
});

test('G09 the marker replaces only whole operations and the first overflow stops traversal', () => {
  const first = 'a'.repeat(4096), second = 'b'.repeat(4094);
  assert.equal(formatReturnedEditPaths([[first], [second]], '/project'), `${first}, ${second}`);
  function* paths() {
    yield [first] as const;
    yield [second] as const;
    yield ['c'] as const;
    assert.fail('Entries after the first non-fitting operation must not be inspected');
  }
  assert.equal(formatReturnedEditPaths(paths(), '/project'), `${first} … [list incomplete]`);
});

test('G09 destination and source both count before shortening', () => {
  const cwd = '/project/subdir', prefix = `${cwd}/`;
  const source = prefix.padEnd(4096, 'a'), destination = prefix.padEnd(4096, 'b');
  assert.equal(formatReturnedEditPaths([[source, destination], ['c']], cwd),
    `${source.slice(prefix.length)} → ${destination.slice(prefix.length)} … [list incomplete]`);
  assert.equal(formatReturnedEditPaths([[source, `${destination}b`]], cwd), '… [list incomplete]');
});
