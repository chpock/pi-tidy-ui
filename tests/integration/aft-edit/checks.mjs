import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compare, normalize } from './compare.mjs';
import { loadCatalogue } from '../../../tests/fixtures/tool-adapters/aft/edit/catalogue.ts';
import { applied } from '../../../tests/fixtures/tool-adapters/aft/edit/group.ts';

const catalogue = loadCatalogue();
const input = id => structuredClone(catalogue.contracts.get(id).result);
for (const id of ['HC2', 'HR1', 'HM1']) {
  for (const record of input(id).details.classifications) {
    const partial = applied(record.requested_path, record.role, record.remove_file);
    for (const [key, value] of Object.entries(partial)) assert.equal(record[key], value, `${id}.${key}`);
  }
}
const same = input('HC2');
assert.equal(same.details.diff, input('HR1').details.diff);
assert.equal(same.details.classifications[0].remove_file, false);
assert.equal(input('HR1').details.classifications[0].remove_file, true);
const changed = input('HC2');
changed.details.classifications[0].remove_file = true;
assert.throws(() => compare(same, changed), /remove_file/);
const reordered = input('HG1');
reordered.details.files.reverse();
assert.throws(() => compare(input('HG1'), reordered), /files/);
assert.throws(() => compare({}, { extra: true }), /extra/);
assert.throws(() => compare({ field: null }, {}), /field/);
assert.throws(() => compare({ file: 'empty' }, {}), /file/);
const raw = input('HG1');
raw.details.classifications[0].backup_id = 'backup-123';
raw.content[0].text = raw.content[0].text.replace('op-<id>', 'op-123-abcd1234');
compare(input('HG1'), normalize(raw, '/tmp/root'));
raw.details.classifications[0].backup_id = 123;
assert.throws(() => compare(input('HG1'), normalize(raw, '/tmp/root')), /backup_id/);
assert.equal(normalize({ details: { diff: '+1 op-123-abcd1234 backup-123' } }, '/tmp/root').details.diff, '+1 op-123-abcd1234 backup-123');
compare({ path: '/project/a', other: '/tmp/rooted/b' }, normalize({ path: '/tmp/root/a', other: '/tmp/rooted/b' }, '/tmp/root'));
const prefix = 'x'.repeat(2000);
assert.throws(() => compare(prefix + 'left', prefix + 'right'), /offset 2000: .*left.*right/);
const fixture = catalogue.contracts.get('HC2');
assert.ok(Object.hasOwn(fixture.after, 'a.txt'));
assert.ok(!Object.hasOwn(catalogue.contracts.get('HR1').after, 'a.txt'));
const root = mkdtempSync(join(tmpdir(), 'catalogue-'));
try {
  const read = () => loadCatalogue(pathToFileURL(root + '/'));
  const save = (name, data) => writeFileSync(join(root, name + '.json'), JSON.stringify(data));
  mkdirSync(join(root, 'catalogue'));
  save('index', { baseline: catalogue.baseline, batches: { corpus: 1 } });
  save('synthetic', []);
  save('catalogue/corpus', [fixture]);
  assert.equal(read().contracts.size, 1);
  save('catalogue/corpus', [{ ...fixture, label: undefined }]);
  assert.throws(read, /missing request label/);
  save('catalogue/corpus', [{ ...fixture, kind: undefined }]);
  assert.throws(read, /HC2/);
  save('catalogue/corpus', []);
  assert.throws(read, /corpus/);
  save('catalogue/corpus', [fixture]);
  save('synthetic', [{ ...fixture, kind: 'synthetic', reason: 'duplicate', details: {} }]);
  assert.throws(read);
  save('synthetic', []);
  mkdirSync(join(root, 'unlisted'));
  save('unlisted/extra', [fixture]);
  assert.throws(read, /unlisted/);
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log('Offline AFT contract controls passed');
