import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { compare, normalize } from './compare.mjs';
import { hashReadSeed, loadCatalogue } from '../../../tests/fixtures/tool-adapters/aft/read/catalogue.ts';

const catalogue = loadCatalogue();
const rows = [...catalogue.contracts.values()];

assert.equal(catalogue.contracts.size, 46);
assert.deepEqual(catalogue.byMode, { default: 23, hashline: 23 });
for (const row of rows) {
  for (const [name, seed] of Object.entries(row.seed.files)) {
    assert.equal(hashReadSeed(seed), row.sourceSha256[name], `${row.id}: offline source hash changed for ${name}`);
  }
}
const input = id => structuredClone(catalogue.contracts.get(id));
const result = id => input(id).result;

function writeCatalogue(root, records = rows) {
  mkdirSync(join(root, 'catalogue'), { recursive: true });
  writeFileSync(join(root, 'index.json'), JSON.stringify({
    baseline: catalogue.baseline,
    identity: catalogue.identity,
    caseCount: rows.length,
    byMode: catalogue.byMode,
  }));
  writeFileSync(join(root, 'synthetic.json'), JSON.stringify([...catalogue.synthetic.values()]));
  writeFileSync(join(root, 'catalogue/read.json'), JSON.stringify(records));
}

function withCatalogue(records, check) {
  const root = mkdtempSync(join(tmpdir(), 'aft-read-catalogue-'));
  try {
    writeCatalogue(root, records);
    return check(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const expectedHashline = result('H-full');
const rebased = structuredClone(expectedHashline);
const expectedPath = rebased.details.requested_path;
const actualRoot = '/private/aft-read-check';
const actualPath = `${actualRoot}/case-H-full/source.ts`;
const tag = rebased.details.hashline_tag;
const expectedHeader = `[${expectedPath}#${tag}]`;
const actualHeader = `[${actualPath}#${tag}]`;
rebased.details.requested_path = actualPath;
for (const key of ['content', 'text']) rebased.details[key] = rebased.details[key].replace(expectedHeader, actualHeader);
rebased.content[0].text = rebased.content[0].text.replace(expectedHeader, actualHeader);
compare(expectedHashline, normalize(rebased, actualRoot), 'Hashline reserved-root normalization');

const rootPrefix = normalize({ details: { requested_path: `${actualRoot}-neighbor/file` } }, actualRoot);
assert.equal(rootPrefix.details.requested_path, `${actualRoot}-neighbor/file`, 'root normalization does not rewrite a path prefix');
const wrongHeader = structuredClone(rebased);
wrongHeader.content[0].text = wrongHeader.content[0].text.replace(actualHeader, '[/other/project#' + tag + ']');
assert.throws(() => compare(expectedHashline, normalize(wrongHeader, actualRoot)), /content\[0\]\.text/u,
  'a header unrelated to the returned path is not normalized away');

const lostField = structuredClone(expectedHashline);
delete lostField.details.hashline_tag;
assert.throws(() => compare(expectedHashline, lostField), /details\.hashline_tag: missing/u);
const changedWhitespace = structuredClone(expectedHashline);
changedWhitespace.content[0].text = changedWhitespace.content[0].text.replace('1:#!/usr/bin/env node', '1: #!/usr/bin/env node');
assert.throws(() => compare(expectedHashline, changedWhitespace), /content\[0\]\.text/u);
const changedTag = structuredClone(expectedHashline);
changedTag.details.hashline_tag = 'ffff';
assert.throws(() => compare(expectedHashline, changedTag), /details\.hashline_tag/u);
const changedHeader = structuredClone(expectedHashline);
changedHeader.details.content = changedHeader.details.content.replace(expectedHeader, '[/project/other.ts#' + tag + ']');
assert.throws(() => compare(expectedHashline, changedHeader), /details\.content/u);
const changedNotice = structuredClone(result('H-capstart'));
changedNotice.content[0].text = changedNotice.content[0].text.replace('lines 81-2000 are not addressable', 'lines 82-2000 are not addressable');
assert.throws(() => compare(result('H-capstart'), changedNotice), /content\[0\]\.text/u);

const beyondEof = 'invalid_range: startLine 4 is past the end of the file (3 lines); no lines selected. Use a start line between 1 and 3.';
assert.equal(input('D-beyond-eof').error, beyondEof);
assert.equal(input('H-beyond-eof').error, beyondEof);
const emptyRange = result('H-empty-range');
assert.ok(!Object.hasOwn(emptyRange.details, 'hashline_tag'));
assert.equal(emptyRange.details.hashline_tag_unavailable_reason, 'requested range is empty');
assert.equal(emptyRange.details.requested_path, '/project/case-H-empty-range/empty.txt');
const emptyRangeWithTag = structuredClone(emptyRange);
emptyRangeWithTag.details.hashline_tag = '1a2b';
assert.throws(() => compare(emptyRange, emptyRangeWithTag), /details\.hashline_tag: unexpected/u);
const emptyRangeWithoutPath = structuredClone(emptyRange);
delete emptyRangeWithoutPath.details.requested_path;
assert.throws(() => compare(emptyRange, emptyRangeWithoutPath), /details\.requested_path: missing/u);
const emptyRangeWithWrongReason = structuredClone(emptyRange);
emptyRangeWithWrongReason.details.hashline_tag_unavailable_reason = 'file too large';
assert.throws(() => compare(emptyRange, emptyRangeWithWrongReason), /hashline_tag_unavailable_reason/u);

const scanText = 'shown 0 of at least 51200 examined lines (scan budget before requested range; 52428800 bytes scanned) · narrow: earlier startLine or smaller file';
const snapshotReason = 'file is too large for a snapshot (104857600 > 67108864 bytes)';
const scanGap = 'line or response scan budget; narrow: earlier startLine, smaller range';
for (const id of ['D-scan-before-range', 'H-scan-before-range']) {
  const scan = result(id), details = scan.details;
  assert.deepEqual([
    details.lines_read, details.start_line, details.end_line, details.complete, details.truncated,
    details.scan_bytes_examined, details.byte_size, details.scan_gap,
  ], [0, 101000, 101000, false, true, 52428800, 104857600, scanGap], id);
}
assert.equal(result('D-scan-before-range').details.content, scanText);
const scan = result('H-scan-before-range');
const taglessScanText = `${scanText}[hashline tag unavailable: ${snapshotReason}]\n`;
assert.ok(!Object.hasOwn(scan.details, 'hashline_tag'));
assert.equal(scan.details.requested_path, '/project/case-H-scan-before-range/large.txt');
assert.equal(scan.details.hashline_tag_unavailable_reason, snapshotReason);
assert.equal(scan.details.content, taglessScanText);
assert.equal(scan.details.text, taglessScanText);
assert.equal(scan.content[0]?.text, taglessScanText);
assert.equal(scan.structuredContent, taglessScanText);

withCatalogue(rows.filter(row => row.id !== 'H-capstart'), root => {
  assert.throws(() => loadCatalogue(pathToFileURL(`${root}/`)), 'a missing recorded contract fails inventory counts');
});
withCatalogue([...rows.filter(row => row.id !== 'D-span'), input('D-full')], root => {
  assert.throws(() => loadCatalogue(pathToFileURL(`${root}/`)), /duplicate D-full/u, 'a duplicate recorded ID is rejected');
});
withCatalogue(rows.map(row => {
  if (row.id !== 'H-full') return row;
  const changed = structuredClone(row);
  changed.seed.files['source.ts'] += ' ';
  return changed;
}), root => {
  assert.throws(() => loadCatalogue(pathToFileURL(`${root}/`)), /source seed changed/u,
    'whitespace drift in a captured source seed is rejected');
});
withCatalogue(rows, root => {
  writeFileSync(join(root, 'catalogue/extra.json'), '[]');
  assert.throws(() => loadCatalogue(pathToFileURL(`${root}/`)), /extra\.json/u, 'unlisted fixture files fail inventory checks');
});

console.log(`Offline AFT read contract controls passed (${catalogue.contracts.size} real cases, ${catalogue.synthetic.size} synthetic controls)`);
