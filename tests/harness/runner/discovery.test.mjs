import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import childProcess, { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { pathToFileURL } from 'node:url';
import { discoverEntries, featurePlan, resolveSelection } from '../../../scripts/test/catalog.mjs';
import { childEnv, readInputs } from '../../../scripts/test/context.mjs';
import { execute } from '../../../scripts/test/run.mjs';
import { sha256 } from '../../integration/aft-inputs.mjs';
import { stagePreparedAdapter } from '../../cli/tool-presentation/tool-adapters/aft/edit/prepared-adapter.mjs';
import { readClosedTraffic } from '../../cli/tool-presentation/tool-adapters/aft/edit/closed-journal.mjs';
import { readClosedJournal } from '../../fixtures/terminal/closed-journal.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'discovery-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const add = (file, body = '') => {
    const path = join(root, 'tests', file);
    mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, body);
  };
  return { root, add };
}

test('new structural Node and CLI cases execute without registration and propagate failure', t => {
  const { root, add } = fixture(t), inputs = readInputs();
  const guard = pathToFileURL(join(inputs.pi.root, 'tests/fixtures/test-guard.mjs')).href;
  for (const [file, name] of [['product/bash/new.test.mjs', 'new-node'], ['cli/bash/new.cli.test.mjs', 'new-cli']]) {
    add(file, `import ${JSON.stringify(guard)}; import test from 'node:test'; test(${JSON.stringify(name)}, () => { throw new Error('AUTO_DISCOVERED_FAILURE'); });`);
    const selection = resolveSelection(root, { suite: file.startsWith('cli/') ? 'cli' : 'product' });
    assert.deepEqual(selection.files, [file]);
    const result = spawnSync(inputs.node.path, ['--import', pathToFileURL(join(inputs.pi.root, 'scripts/test/bootstrap.mjs')).href, '--expose-gc', '--test', '--test-reporter=tap', ...selection.files.map(name => join(root, 'tests', name))], {
      cwd: inputs.pi.root, env: childEnv(join(root, name), { TIDY_TEST_INPUTS: inputs.inputsPath, TIDY_TEST_CONTEXT_READY: '1' }, inputs), encoding: 'utf8', timeout: 15000,
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, new RegExp('not ok \\d+ - ' + name));
    assert.match(result.stdout, /AUTO_DISCOVERED_FAILURE/);
  }
});

test('shared integrations run as Node files outside SDK baselines and physical partitions', t => {
  const { root, add } = fixture(t);
  const shared = 'integration/shared/syntax/new.test.mjs', physical = 'cli/shared/syntax/new.cli.test.mjs';
  for (const file of [shared, physical, 'integration/native/native.test.ts', 'product/bash/new.test.ts', 'cli/editor/editor.cli.test.mjs']) add(file);
  const selection = resolveSelection(root, { suite: 'shared' });
  assert.deepEqual(selection.files, [shared]);
  assert.deepEqual(selection.requirements, ['native', 'shared']);
  assert.deepEqual(resolveSelection(root, { files: shared }).requirements, ['native', 'shared']);
  for (const suite of ['unit', 'compatibility', 'daemon-regression', 'native', 'cli-compatibility']) {
    const plan = resolveSelection(root, { suite });
    assert.ok(!plan.requirements.includes('shared'), suite);
    assert.ok(!plan.files.includes(shared), suite);
  }
  assert.deepEqual(resolveSelection(root, { suite: 'syntax-terminal' }).files, [physical]);
  assert.deepEqual(resolveSelection(root, { suite: 'cli' }).files, ['cli/editor/editor.cli.test.mjs', physical]);
  for (const feature of ['syntax', 'shared']) {
    const plan = featurePlan([feature], { root, baseline: false });
    assert.deepEqual(plan.node, [shared]);
    assert.deepEqual(plan.cli, [physical]);
    assert.deepEqual(plan.requirements, ['native', 'shared']);
  }
});

test('directory roles exclude support and share factory contracts without a per-file registry', t => {
  const { root, add } = fixture(t);
  for (const file of ['product/bash/new.test.ts', 'product/native/syntax/factory.test.mjs', 'integration/native/helper.test.ts', 'integration/profile/profile.test.mjs', 'harness/check.test.mjs', 'harness/delivery/staging.test.mjs', 'harness/delivery/package.test.mjs', 'native-build/cargo.test.mjs', 'fixtures/not-executable.test.mjs', 'helpers/support.test.ts', 'support/unused.test.mjs', 'product/bash/fixtures/nested.test.ts']) add(file);
  const entries = discoverEntries(root);
  assert.equal(entries.some(entry => /support|unused|not-executable|nested/.test(entry.file)), false);
  assert.deepEqual(resolveSelection(root, { suite: 'product' }).files, ['product/bash/new.test.ts', 'product/native/syntax/factory.test.mjs']);
  assert.deepEqual(resolveSelection(root, { suite: 'native' }).requirements, ['native']);
  assert.deepEqual(resolveSelection(root, { suite: 'compatibility' }).files, ['integration/native/helper.test.ts', 'integration/profile/profile.test.mjs', 'product/bash/new.test.ts', 'product/native/syntax/factory.test.mjs']);
  assert.deepEqual(resolveSelection(root, { suite: 'native-release' }).files, ['harness/delivery/package.test.mjs', 'harness/delivery/staging.test.mjs']);
  assert.equal(resolveSelection(root, { suite: 'unit' }).files.some(file => /^(?:delivery|native-build)\/|^harness\/delivery\//.test(file)), false);
  add('product/bash/another.test.mjs');
  assert.ok(featurePlan(['bash'], { root, baseline: false }).node.includes('product/bash/another.test.mjs'));
});

test('local files accept relative paths and unique basenames but reject ambiguity duplicates and unknowns', t => {
  const { root, add } = fixture(t);
  add('product/bash/unique.test.ts'); add('product/bash/same.test.mjs'); add('harness/same.test.mjs');
  assert.deepEqual(resolveSelection(root, { files: 'unique.test.ts' }).files, ['product/bash/unique.test.ts']);
  assert.deepEqual(resolveSelection(root, { files: 'harness/same.test.mjs' }).files, ['harness/same.test.mjs']);
  for (const files of ['same.test.mjs', 'missing.test.ts', '../unique.test.ts', 'unique.test.ts,product/bash/unique.test.ts']) assert.throws(() => resolveSelection(root, { files }));
});

test('four CLI shards are deterministic exhaustive disjoint and automatically include additions', t => {
  const { root, add } = fixture(t);
  const files = ['cli/bash/a.test.mjs', 'cli/footer/b.test.ts', 'cli/native/syntax/c.test.mjs', 'cli/shared/d.test.ts', 'cli/profile/e.test.mjs', 'cli/editor/f.test.mjs'];
  files.toReversed().forEach(file => add(file));
  const partitions = () => [1, 2, 3, 4].map(index => resolveSelection(root, { suite: 'cli', shard: index + '/4' }));
  const assertPartitions = () => {
    const full = resolveSelection(root, { suite: 'cli' }).files, plans = partitions();
    assert.deepEqual(plans.flatMap(plan => plan.files).sort(), full);
    assert.equal(new Set(plans.flatMap(plan => plan.files)).size, full.length);
    plans.forEach((plan, index) => {
      assert.deepEqual(plan.files, full.filter((_, position) => position % 4 === index));
      assert.deepEqual(plan.completeSelection, full);
      assert.deepEqual(plan.shard, { index: index + 1, total: 4 });
    });
  };
  assertPartitions(); add('cli/bash/newly-added.test.mjs'); assertPartitions();
});

test('sharding refuses narrowed non-CLI invalid and empty selections', t => {
  const { root, add } = fixture(t); add('cli/bash/a.test.mjs'); add('product/bash/a.test.ts');
  for (const shard of ['', '0/4', '5/4', '1/0', '-1/4', '1.5/4', '1', '01/4', '2/4']) assert.throws(() => resolveSelection(root, { suite: 'cli', shard }));
  for (const options of [{ suite: 'unit' }, { suite: 'terminal' }, { files: 'a.test.mjs' }, { groups: 'bash' }, { layer: 'cli' }, { pattern: '' }, { skip: '' }]) assert.throws(() => resolveSelection(root, { suite: 'cli', ...options, shard: '1/1' }));
});

test('generic runner records the full CLI selection and assigned shard before required-input failure', async t => {
  const { root } = fixture(t), original = readInputs();
  const inputs = join(root, 'inputs.json'), output = join(root, 'report.json');
  writeFileSync(inputs, JSON.stringify({ ...original, native: undefined }));
  const shard = [1, 2, 3, 4].map(index => index + '/4').find(shard => {
    const requirements = resolveSelection(original.pi.root, { suite: 'cli', shard }).requirements;
    return requirements.includes('native') && !requirements.includes('integration');
  });
  assert.ok(shard, 'a complete CLI shard retains native controls without adding unrelated profile admission requirements');
  const selection = resolveSelection(original.pi.root, { suite: 'cli', shard });
  await assert.rejects(execute({ inputs, suite: 'cli', shard, output }), /Missing required same-source Occipital build/);
  const report = JSON.parse(readFileSync(output, 'utf8'));
  assert.equal(report.status, 'setup-failed');
  assert.deepEqual(report.completeSelection, selection.completeSelection);
  assert.deepEqual(report.selected, selection.files);
  assert.deepEqual(report.shard, { ...selection.shard, selected: selection.files });
  assert.equal(report.selection.shard, shard);
  assert.deepEqual(report.cases, []);
});

test('generic runner rejects native-build metadata selections before spawning a Pi child', async t => {
  const { root } = fixture(t), inputs = readInputs(), output = join(root, 'report.json');
  const files = resolveSelection(inputs.pi.root, { suite: 'rust-harness' }).files;
  assert.ok(files.length > 0);
  const spawn = childProcess.spawn; let spawned = 0;
  childProcess.spawn = () => { spawned++; throw new Error('Unexpected Pi child'); }; syncBuiltinESMExports();
  try {
    for (const options of [{ suite: 'rust-harness' }, { files: files[0] }]) {
      await assert.rejects(execute({ inputs: inputs.inputsPath, output, ...options }), /Native-build controls require scripts\/test\/native-build\/native-harness\.mjs/);
      const report = JSON.parse(readFileSync(output, 'utf8'));
      assert.equal(report.status, 'setup-failed'); assert.deepEqual(report.cases, []);
      assert.ok(report.selected.every(file => file.startsWith('native-build/')));
    }
    assert.equal(spawned, 0);
    assert.deepEqual(resolveSelection(inputs.pi.root, { files: 'footer.sdk.test.ts' }).requirements, []);
  } finally { childProcess.spawn = spawn; syncBuiltinESMExports(); }
});
const aftTerminalSuite = 'aft-edit-terminal';
const aftTerminalFile = 'cli/tool-presentation/tool-adapters/aft/edit/terminal.mjs';

test('AFT Edit terminal suite selects only the dedicated entry without changing existing coverage', t => {
  const { root, add } = fixture(t);
  for (const file of ['cli/editor/a.test.mjs', 'cli/lifecycle/smoke/b.test.mjs',
    'cli/edit/c.test.mjs', 'cli/bash/d.test.mjs', 'product/edit/e.test.ts']) add(file);
  const existing = [{ suite: 'cli' }, { suite: 'cli-compatibility' }, { suite: 'terminal' },
    { suite: 'groups', groups: 'edit', layer: 'cli' },
    ...['1/4', '2/4', '3/4', '4/4'].map(shard => ({ suite: 'cli', shard }))];
  const selections = () => existing.map(options => resolveSelection(root, { ...options, platform: 'linux' }));
  const before = selections(), feature = featurePlan(['edit'], { root, platform: 'linux' });
  add(aftTerminalFile);
  assert.deepEqual(selections(), before);
  assert.deepEqual(featurePlan(['edit'], { root, platform: 'linux' }), feature);
  assert.throws(() => resolveSelection(root, { files: aftTerminalFile }), /Unknown selected test/);
  const selected = resolveSelection(root, { suite: aftTerminalSuite, platform: 'linux', arch: 'x64' });
  assert.deepEqual(selected.files, [aftTerminalFile]);
  assert.deepEqual(selected.layers, ['cli']);
  assert.deepEqual(selected.requirements, []);
});

test('AFT Edit terminal suite rejects alternate selections and unsupported hosts', t => {
  const { root, add } = fixture(t);
  add(aftTerminalFile);
  const options = { suite: aftTerminalSuite, platform: 'linux', arch: 'x64' };
  for (const alternative of [{ files: aftTerminalFile }, { groups: 'edit' }, { layer: 'cli' },
    { pattern: '' }, { skip: '' }, { shard: '1/1' }]) {
    assert.throws(() => resolveSelection(root, { ...options, ...alternative }), /fixed.*without filters or shards/i);
  }
  for (const host of [{ platform: 'darwin' }, { platform: 'win32' }, { arch: 'arm64' }]) {
    assert.throws(() => resolveSelection(root, { ...options, ...host }), /Linux x64/);
  }
});

test('AFT Edit terminal runner rejects nonisolated and parallel requests before spawning', async t => {
  const { root } = fixture(t), inputs = readInputs();
  const output = join(root, 'report.json');
  const spawn = childProcess.spawn; let spawned = 0;
  childProcess.spawn = () => { spawned++; throw new Error('Unexpected test child'); }; syncBuiltinESMExports();
  try {
    for (const [options, message] of [
      [{ jobs: '1' }, /requires --network-isolated/],
      [{ jobs: '2', 'network-isolated': true }, /requires one file worker/],
    ]) {
      await assert.rejects(execute({ inputs: inputs.inputsPath, suite: aftTerminalSuite, output, ...options }), message);
      const report = JSON.parse(readFileSync(output, 'utf8'));
      assert.equal(report.status, 'setup-failed');
      assert.deepEqual(report.cases, []);
      assert.equal(report.steps, undefined);
    }
    assert.equal(spawned, 0);
  } finally { childProcess.spawn = spawn; syncBuiltinESMExports(); }
});

if (process.platform === 'linux') test('AFT Edit terminal stages unchanged archive bytes and refuses missing, wrong or escaped diff before PTY', t => {
  const { root } = fixture(t), runs = join(root, 'runs'), modules = join(realpathSync(root), 'prepared-modules');
  mkdirSync(runs); mkdirSync(modules);
  const manifest = Buffer.from('{"name":"@cortexkit/aft-pi","type":"module","dependencies":{"diff":"^8.0.4"}}\n');
  const bundle = Buffer.from('throw new Error("fixture is resolved only, never imported");\n');
  const stage = () => stagePreparedAdapter(runs, { manifest, bundle, modules, actual: { identity: { adapter: sha256(bundle) } } });
  assert.throws(stage, /missing the AFT adapter dependency diff/);
  assert.deepEqual(readdirSync(runs), []);
  const diff = join(modules, 'diff'), linked = join(root, 'escaped');
  const prepareDiff = (directory, version) => {
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: 'diff', version, main: 'index.js' }));
    writeFileSync(join(directory, 'index.js'), 'throw new Error("resolver must not evaluate this package");');
  };
  for (const version of ['8.0.3', '8.0.4-rc.1', '9.0.0']) {
    prepareDiff(diff, version);
    assert.throws(stage, /incompatible diff.*requires \^8\.0\.4/);
    assert.deepEqual(readdirSync(runs), []);
  }
  rmSync(diff, { recursive: true });
  prepareDiff(linked, '8.0.4'); symlinkSync(linked, diff);
  assert.throws(stage, /diff resolved outside the prepared Pi graph/);
  assert.deepEqual(readdirSync(runs), []);
  rmSync(diff); prepareDiff(diff, '8.0.4');
  const staged = stage();
  assert.equal(staged.diff, '8.0.4');
  for (const [file, bytes] of [[staged.entry, bundle], [join(staged.root, 'package.json'), manifest]]) {
    assert.ok(lstatSync(file).isFile());
    assert.equal(readFileSync(file).equals(bytes), true);
  }
  assert.equal(readlinkSync(join(staged.root, 'node_modules')), modules);
});

test('Closed terminal journaling validates all rows and retains AFT Edit traffic filtering', t => {
  const { root } = fixture(t), journal = join(root, 'events.jsonl');
  const read = () => readClosedTraffic(root);
  const start = '{"type":"start","sharedContainer":true}\n';
  assert.throws(read, /Cannot read the closed terminal journal/);
  for (const [data, reason] of [
    ['', /Empty or truncated/], [start.trimEnd(), /Empty or truncated/],
    [start + '{"type":"provider_error"}', /Empty or truncated/],
    [start + '{"type":\n', /Invalid closed terminal journal record 2/],
    [start + 'null\n', /Invalid closed terminal journal record 2/],
    [start + '[{"type":"call"}]\n', /Invalid closed terminal journal record 2/],
    [start + '{"type":""}\n', /Invalid closed terminal journal record 2/],
    ['{"type":"terminal_size"}\n', /missing the isolated Pi start receipt/],
    ['{"type":"start","sharedContainer":false}\n', /missing the isolated Pi start receipt/],
    [start + start, /missing the isolated Pi start receipt/],
    [Buffer.from([0xff, 0x0a]), /Cannot read the closed terminal journal/],
  ]) {
    writeFileSync(journal, data);
    assert.throws(read, reason);
  }
  writeFileSync(journal, start + '{"type":"terminal_size"}\n');
  assert.deepEqual(read(), []);
  writeFileSync(journal, start + [
    '{"type":"terminal_size"}', '{"type":"call"}', '{"type":"result"}', '{"type":"model_context"}',
    '{"type":"unsafe_call_blocked"}', '{"type":"provider_error","error":"late failure"}',
  ].join('\n') + '\n');
  assert.deepEqual(readClosedJournal(root).map(event => event.type),
    ['start', 'terminal_size', 'call', 'result', 'model_context', 'unsafe_call_blocked', 'provider_error']);
  assert.deepEqual(read().map(event => event.type), ['call', 'result', 'model_context', 'provider_error']);
});

test('tests outside structural categories fail instead of silently disappearing', t => {
  const { root, add } = fixture(t);
  add('unclassified/new.test.mjs');
  assert.throws(() => discoverEntries(root), /Unknown test category/);
});


test('physical compatibility includes every nested editor/smoke test, not unrelated CLI or similarly named folders', t => {
  const {root,add} = fixture(t);
  const expected = ['cli/editor/a.test.mjs','cli/editor/nested/b.test.ts','cli/lifecycle/smoke/c.test.mjs','cli/lifecycle/smoke/nested/d.test.mjs'];
  for (const file of [...expected,'cli/bash/other.test.mjs','cli/editorial/other.test.ts','cli/lifecycle/other/smoke/other.test.mjs','product/editor/sdk.test.ts','cli/editor/fixtures/not-a-test.test.mjs']) add(file);
  const before = resolveSelection(root,{suite:'cli'});
  const selected = resolveSelection(root,{suite:'cli-compatibility'});
  assert.deepEqual(selected.files,expected);
  assert.deepEqual(selected.completeSelection,before.files);
  assert.deepEqual(selected.requirements,[]);
  assert.deepEqual(selected.layers,['cli']);
  assert.equal(selected.coverage,'compatibility');
  add('cli/editor/nested/added.test.mjs');add('cli/lifecycle/smoke/added.test.ts');
  const next = resolveSelection(root,{suite:'cli-compatibility'});
  assert.deepEqual(next.files,[...expected,'cli/editor/nested/added.test.mjs','cli/lifecycle/smoke/added.test.ts'].sort());
  assert.equal(new Set(next.files).size,next.files.length);
  assert.ok(before.files.every(file=>resolveSelection(root,{suite:'cli'}).files.includes(file)));
});

test('physical compatibility rejects every narrowing argument and empty structural coverage', t => {
  const {root,add} = fixture(t);
  add('cli/bash/unrelated.test.mjs');
  assert.throws(()=>resolveSelection(root,{suite:'cli-compatibility'}),/Empty test selection/);
  add('cli/editor/eligible.test.mjs');
  for (const extra of [{files:'eligible.test.mjs'},{groups:'editor'},{layer:'cli'},{pattern:''},{pattern:'eligible'},{skip:''},{skip:'never'},{shard:'1/1'}]) {
    assert.throws(()=>resolveSelection(root,{suite:'cli-compatibility',...extra}),/compatibility.*(?:complete|fixed|filter|narrow|shard)/i);
  }
});

test('physical compatibility runner records the full-suite boundary and propagates controlled child assertion failure', async t => {
  const {root,add} = fixture(t), inputs = readInputs();
  const guard = pathToFileURL(join(inputs.pi.root,'tests/fixtures/test-guard.mjs')).href;
  add('cli/editor/failure.test.mjs',`import ${JSON.stringify(guard)};import test from 'node:test';test('compatibility child fails',()=>{throw Error('COMPATIBILITY_FAILURE_CONTROL');});`);
  const selected = resolveSelection(inputs.pi.root,{suite:'cli-compatibility'});
  const output = join(root,'report.json'), spawn = childProcess.spawn;
  let starts = 0;
  childProcess.spawn = (command,args,options) => {
    starts++;
    assert.equal(command,inputs.node.path);
    if (!args.includes('--test')) return spawn(command,args,options);
    assert.deepEqual(args.slice(-selected.files.length),selected.files.map(file=>join(inputs.pi.root,'tests',file)));
    return spawn(command,[...args.slice(0,-selected.files.length),join(root,'tests/cli/editor/failure.test.mjs')],options);
  };
  syncBuiltinESMExports();
  try {
    const result = await execute({inputs:inputs.inputsPath,suite:'cli-compatibility',output});
    assert.equal(starts,2);
    assert.deepEqual(result.steps.map(step=>step.status),['passed','failed']);
    assert.equal(result.status,'failed');assert.equal(result.exitCode,1);
    assert.deepEqual(result.selected,selected.files);
    assert.equal(result.coverage,'compatibility');
    assert.deepEqual(result.completeSelection,resolveSelection(inputs.pi.root,{suite:'cli'}).files);
    assert.equal(result.counts.fail,1);assert.equal(result.counts.skipped,0);
    assert.equal(result.cases.some(item=>item.name==='compatibility child fails'&&item.status==='failed'),true);
  } finally { childProcess.spawn=spawn;syncBuiltinESMExports(); }
});
