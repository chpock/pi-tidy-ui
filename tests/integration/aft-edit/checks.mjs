import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { compare, normalize } from './compare.mjs';
import { exercise } from './session.mjs';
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
compare(input('HG1'), normalize(raw));
raw.details.classifications[0].backup_id = 123;
assert.throws(() => compare(input('HG1'), normalize(raw)), /backup_id/);
assert.equal(normalize({ details: { diff: '+1 op-123-abcd1234 backup-123' } }).details.diff, '+1 op-123-abcd1234 backup-123');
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

const cwd = '/work/concrete';
const run = async (row, actual, project = cwd, mutatedRoot) => {
  const folder = mkdtempSync(join(tmpdir(), 'edit-root-check-'));
  let prepared;
  let sdkRoot;
  try {
    await exercise({ id: 'root-check', stage: 'execute', setup: {}, after: {}, ...row, folder }, {
      prepareArguments(args) {
        prepared = structuredClone(args);
        if (Array.isArray(args.edits)) args.edits[0].oldString = 'SDK changed its copy';
        return args;
      },
      execute(_id, _input, _signal, _update, ctx) {
        sdkRoot = ctx.cwd;
        if (mutatedRoot !== undefined) ctx.cwd = mutatedRoot;
        if (Object.hasOwn(actual, 'error')) throw Error(actual.error);
        return actual;
      },
    }, project, (_, call) => call.arguments, []);
    assert.equal(sdkRoot, project);
    return prepared;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

test('Default binds only the leading target path and preserves literal user data across roots', async () => {
  const edits = [{ oldString: 'old /project/needle', newString: 'new "/project/payload" \\f' }];
  const fields = { edits, symbol: '/project/symbol', content: '/project/content', '/project/key': '/project/value' };
  const row = { mode: 'default', args: { path: '/project/dir/project/a.txt', ...fields }, result: {} };
  const original = structuredClone(row);
  for (const project of [cwd, '/work/with-$&-\\-"']) {
    const sent = await run(row, {}, project);
    assert.deepEqual(sent, { path: `${project}/dir/project/a.txt`, ...fields });
    assert.deepEqual(row, original);
  }
});

test('The result expectation uses the original root even if the SDK changes its context', async () => {
  const resultAt = root => ({ details: { classifications: [{ requested_path: `${root}/a.txt` }] } });
  const row = { mode: 'default', args: { path: '/project/a.txt' }, result: resultAt('/project') };
  await assert.rejects(run(row, resultAt('/project'), cwd, '/project'), /details\.classifications\.0\.requested_path/);
  await run(row, resultAt(cwd), cwd, '/project');
  assert.equal((await run(row, resultAt(cwd))).path, `${cwd}/a.txt`);
});

test('Malformed and non-target argument fields stay literal', async () => {
  for (const [mode, args] of [
    ['default', { path: ['/project/a'], patch: '[/project/a#AB12]' }],
    ['default', { path: 'relative/project/a' }],
    ['hashline', { patch: { line: '[/project/a#AB12]' }, path: '/project/a' }],
    ['hashline', { patch: null }],
    ['default', {}],
  ]) {
    assert.deepEqual(await run({ mode, args, result: {} }, {}), args);
  }
});

for (const [name, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  test(`Hashline binds only complete target lines (${name})`, async () => {
    const body = [
      'PUT 1:', '+[/project/payload#BEEF]', ' [/project/indented#BEEF]', '[/project/bad#123]',
      '[/project/trailing#1234] ', 'text\u2028[/project/embedded#1234]',
      'junk\r[/project/not-a-new-line#1234]',
    ];
    const args = { patch: ['[/project/a\\b\u2029c#Fa09]', ...body, '[/project/nested/project/end#0Bcd]'].join(eol) };
    const sent = await run({ mode: 'hashline', args, result: {} }, {});
    assert.equal(sent.patch, [`[${cwd}/a\\b\u2029c#Fa09]`, ...body, `[${cwd}/nested/project/end#0Bcd]`].join(eol));
  });
}

test('Persisted keys, arbitrary fields and near-prefix paths are not rebased', async () => {
  const result = { [`${cwd}/key`]: '/project/value', path: `${cwd}/a`, other: `${cwd}-neighbor/a`, nil: null };
  await run({ mode: 'default', args: {}, result }, { ...result, unsaved: undefined });
});

test('Only exact classification, final-tag and aggregate move heading lines bind', async () => {
  const reportBody = `+primary /project/old: user text\r\n [${cwd}/old#Fa09]\r\n[/project/old#BAD1]\r\n`;
  const diffBody = `+1 /project/old → new (+1/-0)\r\n 2 ${cwd}/old\r\n/project/old → new (+1/-1)`;
  const result = {
    content: [{ type: 'text', text: `mv_source /project/old: moved /project/literal\r\n[/project/old#Fa09]\r\n${reportBody}` },
      { type: 'image', text: '[/project/old#Fa09]' }],
    details: {
      classifications: [{ requested_path: '/project/old', role: 'mv_source', final_tag: 'Fa09' }],
      files: [{ path: 'new', sourcePath: '/project/old', additions: 1, deletions: 0, diff: '/project/old → new (+1/-0)' }],
      diff: `/project/old → new (+1/-0)\r\n${diffBody}`,
    },
  };
  const actual = structuredClone(result);
  actual.content[0].text = `mv_source ${cwd}/old: moved /project/literal\r\n[${cwd}/old#Fa09]\r\n${reportBody}`;
  actual.details.classifications[0].requested_path = `${cwd}/old`;
  actual.details.files[0].sourcePath = `${cwd}/old`;
  actual.details.diff = `${cwd}/old → new (+1/-0)\r\n${diffBody}`;
  await run({ mode: 'hashline', args: {}, result }, actual);
});

const move = catalogue.contracts.get('HG5');
const moved = input('HG5');
moved.content[0].text = [
  '2 of 2 files applied', `primary ${cwd}/HG5/a.txt: applied (applied)`, `[${cwd}/HG5/a.txt#83C9]`,
  'mv_destination HG5/out.txt: applied (applied)', '[HG5/out.txt#133A]',
  `mv_source ${cwd}/HG5/b.txt: applied (applied)`, 'source path removed; no final tag', 'op_id: op-123-abcd1234',
].join('\n');
moved.details.diff = `HG5/a.txt (+1/-1)\n-1 one\n+1 X\n 2 two\n 3 three\n${cwd}/HG5/b.txt → HG5/out.txt (+0/-0)`;
moved.details.classifications[0].requested_path = `${cwd}/HG5/a.txt`;
moved.details.classifications[2].requested_path = `${cwd}/HG5/b.txt`;
moved.details.files[1].sourcePath = `${cwd}/HG5/b.txt`;
const moveCheck = { mode: move.mode, args: move.args, result: move.result };
test('HG5 accepts all concrete paths', () => run(moveCheck, moved));
for (const [field, corrupt] of [
  [/details\.files\.1\.sourcePath/, result => { result.details.files[1].sourcePath = '/project/HG5/b.txt'; }],
  [/details\.classifications\.2\.requested_path/, result => { result.details.classifications[2].requested_path = '/project/HG5/b.txt'; }],
  [/content\.0\.text/, result => { result.content[0].text = result.content[0].text.replace(`mv_source ${cwd}/`, 'mv_source /project/'); }],
]) {
  test(`HG5 rejects one placeholder in ${field.source}`, async () => {
    const invalid = structuredClone(moved);
    corrupt(invalid);
    await assert.rejects(run(moveCheck, invalid), field);
  });
}

for (const [name, before, after = ''] of [
  ['missing file', 'file not found: '],
  ['missing symbol', "symbol 'miss' not found in /project/lookalike ' not found in "],
  ['unmatched glob', "edit_match: no files matched glob '", "'"],
  ['missing search text', `edit_match: 'missing "/project/needle" \\n' not found in any files matching '/project/lookalike' again' not found in any files matching '`, "'"],
  ['rollback', 'edit_match (glob): replacement would leave 1 of 2 file(s) syntax-invalid; rolled back. Affected: '],
]) {
  const result = { error: `${before}/project/file/project/a.txt${after}` };
  const row = { mode: 'default', args: {}, result };
  test(`${name} diagnostic preserves quoted input and binds its final path`, () =>
    run(row, { error: `${before}${cwd}/file/project/a.txt${after}` }));
  test(`${name} diagnostic rejects a literal placeholder and a neighboring root`, async () => {
    await assert.rejects(run(row, result), /execute\.result\.error/);
    await assert.rejects(run(row, { error: `${before}${cwd}-neighbor/file/project/a.txt${after}` }), /execute\.result\.error/);
  });
}

test('Missing-search-text comparison rejects a changed echo even when the path and disk are correct', async () => {
  const result = { error: `edit_match: 'absent /project/literal' not found in any files matching '/project/*.txt'` };
  await assert.rejects(run({ mode: 'default', args: {}, result }, {
    error: `edit_match: 'absent ${cwd}/literal' not found in any files matching '${cwd}/*.txt'`,
  }), /execute\.result\.error/);
});

test('Unrecognized diagnostics and an unmatched terminal delimiter remain literal', async () => {
  for (const error of [
    `other error: ${cwd}/a`,
    "edit_match: no files matched glob '/project/a' trailing text",
    "edit_match: 'absent' not found in any files matching '/project/lookalike' again' not found in any files matching 'relative/*.txt'",
  ]) {
    const result = { error };
    await run({ mode: 'default', args: {}, result }, result);
  }
});
