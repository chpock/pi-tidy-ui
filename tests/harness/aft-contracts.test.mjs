import '../fixtures/test-guard.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {acquireAftArchive, assessAftRun} from '../integration/aft-contracts.mjs';
import {loadAftBaseline} from '../integration/aft-inputs.mjs';
import {loadCatalogue as loadRead} from '../fixtures/tool-adapters/aft/read/catalogue.ts';
import {loadCatalogue as loadEdit} from '../fixtures/tool-adapters/aft/edit/catalogue.ts';

const readIndex = JSON.parse(readFileSync(new URL('../fixtures/tool-adapters/aft/read/index.json', import.meta.url)));
const editIndex = JSON.parse(readFileSync(new URL('../fixtures/tool-adapters/aft/edit/index.json', import.meta.url)));
function scratch(t) {
  const root = mkdtempSync(join(tmpdir(), 'aft-contracts-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  return root;
}

test('the pinned AFT pair must agree across both checked-in catalogues', t => {
  const root = scratch(t);
  const save = (name, index) => {
    const parent = join(root, 'tool-adapters', 'aft', name);
    mkdirSync(parent, {recursive:true});
    writeFileSync(join(parent, 'index.json'), JSON.stringify(index));
  };
  const from = pathToFileURL(root + '/');
  save('read', readIndex);
  save('edit', editIndex);
  assert.deepEqual(loadAftBaseline(from), {...readIndex.baseline, identity:readIndex.identity});
  for (const baseline of [{...editIndex.baseline, pi:'8.9.1'}, {...editIndex.baseline, aft:'8.9.1'}]) {
    save('edit', {...editIndex, baseline});
    assert.throws(() => loadAftBaseline(from), /catalogue baselines/);
  }
});

for (const [tool, load] of [['read', loadRead], ['edit', loadEdit]]) {
  test(`AFT ${tool} completion requires every observed contract ID and the admitted inputs`, () => {
    const selection = {mode:'baseline', ...readIndex.baseline, identity:readIndex.identity};
    const {mode, pi, aft, identity} = selection;
    const executedIds = [...load().contracts.keys()];
    const summary = {tool, mode, actual:{pi, aft, identity}, executed:executedIds.length, executedIds, failed:0};
    assert.deepEqual(assessAftRun(tool, summary, selection, 0), {complete:true, passed:true});
    assert.deepEqual(assessAftRun(tool, summary, selection, 1), {complete:true, passed:false});
    const divergence = {...summary, failed:1, firstFailure:{phase:'case', id:executedIds[0]}};
    assert.deepEqual(assessAftRun(tool, divergence, selection, 1), {complete:true, passed:false});
    assert.deepEqual(assessAftRun(tool, divergence, selection, 0), {complete:true, passed:false});
    for (const invalid of [
      null,
      {...summary, mode:'compatibility'},
      {...summary, actual:{pi:'1.0.1', aft, identity}},
      {...summary, actual:{pi, aft, identity:{...identity, engine:'1'.repeat(64)}}},
      {...summary, executedIds:executedIds.slice(1)},
      {...summary, executedIds:[executedIds[1], ...executedIds.slice(1)]},
      {...summary, executedIds:['unrelated', ...executedIds.slice(1)]},
    ]) assert.deepEqual(assessAftRun(tool, invalid, selection, 0), {complete:false, passed:false});
  });
}

test('AFT archive acquisition reads only the exact public npm identity and checks bytes before returning', async t => {
  const name = '@cortexkit/aft-pi', engine = '@cortexkit/aft-linux-x64', version = '0.99.1';
  const exact = `https://registry.npmjs.org/@cortexkit%2Faft-pi/${version}`;
  const tarball = `https://registry.npmjs.org/${name}/-/aft-pi-${version}.tgz`;
  const bytes = Buffer.from('controlled package data');
  const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
  const record = {name, version, optionalDependencies:{[engine]:version}, dist:{tarball, integrity}};
  for (const [metadata, archive, requests, error] of [
    [record, bytes, [exact,tarball]],
    [{...record, version:'0.99.2'}, bytes, [exact], /exact npm archive declaration/],
    [{...record, optionalDependencies:{[engine]:'^0.99.1'}}, bytes, [exact], /matching Linux x64 dependency/],
    [{...record, dist:{...record.dist, tarball:'https://example.invalid/aft.tgz'}}, bytes, [exact], /exact npm archive declaration/],
    [record, Buffer.from('modified archive bytes'), [exact,tarball], /archive integrity mismatch/],
  ]) {
    const fetched = [], root = scratch(t);
    const result = acquireAftArchive(name, version, root, async (url, options) => {
      fetched.push(url);
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal instanceof AbortSignal);
      if (url === exact) return Response.json(metadata);
      assert.equal(url, tarball);
      return new Response(archive);
    });
    if (error) await assert.rejects(result, error);
    else assert.deepEqual(readFileSync((await result).archive), bytes);
    assert.deepEqual(fetched, requests);
  }
  await assert.rejects(acquireAftArchive(name, 'latest', scratch(t), () => assert.fail('Reselected AFT')), /exact AFT package identity/);
});
