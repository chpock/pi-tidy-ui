import '../../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { childEnv, readInputs } from '../../../../../scripts/test/context.mjs';

const inputs = readInputs();
const version = inputs.pi.version;
// Do not infer the expectation from a runtime export: its disappearance must fail nightly.
const [major, minor] = version.split('.').map(Number);
assert.ok(Number.isInteger(major) && Number.isInteger(minor));
const expectParser = major > 1 || (major === 1 && minor >= 5);
const scenario = `Pi ${version} bundled Responses → edit`;
let report;

before(() => {
  const directory = mkdtempSync(join(tmpdir(), 'hashline-'));
  try {
    const output = join(directory, 'result.json');
    // Pi resolves bundled virtual modules for a TS entry. Plain Node imports can load a different parser.
    const driver = join(directory, 'stream.ts');
    const fixture = path => JSON.stringify(join(inputs.pi.root, 'tests/fixtures', path));
    writeFileSync(driver, `import * as ai from '@earendil-works/pi-ai';
      import * as pi from '@earendil-works/pi-coding-agent';
      import * as support from ${fixture('contracts/sdk-contract-support.ts')};
      import run from ${fixture('pi-drivers/hashline-stream.mjs')};
      export default () => run({ ai, pi, support });`);
    const result = spawnSync(process.execPath, ['--expose-gc', inputs.pi.cli, '--no-extensions', '--no-context-files',
      '--no-skills', '--no-session', '--no-tools', '-e', driver, '-p', 'offline'], {
      cwd: directory, encoding: 'utf8', timeout: 30000,
      env: childEnv(directory, { TIDY_TEST_CONTEXT_READY: '1', HASHLINE_REPORT: output }, inputs),
    });
    if (result.error) throw result.error;
    assert.ok(existsSync(output), `${scenario}: missing observation: ${result.stderr.slice(-1200)}`);
    report = JSON.parse(readFileSync(output, 'utf8'));
    assert.equal(result.status, 0, report.failure ?? scenario);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

function requireSignals(rows) {
  assert.deepEqual(rows.slice(0, 3).map(r => r.changes), [['set'], ['append'], ['set']],
    `${scenario}: parser evidence missing or stale (unexpected fallback)`);
}

test(`${scenario}: host delivers growth, replacement and final correction`, () => {
  const values = rows => rows.map(row => [row.path, row.units]);
  assert.deepEqual(values(report.host), [['one.ts', 200], ['one.ts', 210], ['two.ts', 210], ['end.ts', 210]]);
  assert.deepEqual(values(report.disconnected), values(report.host));
  if (expectParser) requireSignals(report.host);
  else assert.ok(report.host.every(row => row.changes === undefined));
});

test(`${scenario}: sibling update exposes a corrected path before message completion`, () => {
  assert.equal(report.sibling, '← edit end.ts');
});

test(`${scenario}: copying the same values must fail the fast-path gate`, () => {
  assert.ok(report.disconnected.every(row => row.changes === undefined));
  assert.throws(() => requireSignals(report.disconnected), /unexpected fallback/);
});

if (expectParser) test(`${scenario}: losing the reset signal cannot masquerade as continuation`, () => {
  const rows = structuredClone(report.host);
  rows[2].changes = ['append'];
  assert.throws(() => requireSignals(rows), /unexpected fallback/);
});

function checkGrowth(row, fast) {
  assert.deepEqual(row.work, [{ parsed: 10, compared: fast ? 0 : 200, continued: fast ? 'parser' : 'prefix' }],
    `${scenario}: 200 → 210 must use ${fast ? 'parser, not silent fallback' : 'bounded prefix verification'}`);
}

test(`${scenario}: matching labels cannot excuse prefix work on the fast path`, () => {
  const row = { label: '← edit one.ts', work: [{ parsed: 10, compared: 200, continued: 'prefix' }] };
  checkGrowth(row, false);
  assert.throws(() => checkGrowth(row, true), /silent fallback/);
  row.work[0].continued = 'parser';
  assert.throws(() => checkGrowth(row, true), /silent fallback/);
});

test(`Pi ${version} bundled Bedrock → edit: unmarked growth and replacement remain correct`, () => {
  const [from, to, replaced] = report.bedrockHost;
  assert.deepEqual([from.units, to.units, replaced.path], [200, 210, 'two.ts']);
  // Bedrock is currently bundled separately. Shared identity in a future build is fine if the evidence works.
  const marked = Array.isArray(to.changes);
  if (marked) requireSignals(report.bedrockHost);
  checkGrowth(report.bedrock[1], marked);
  checkGrowth(report.bedrockCopy[1], false);
  for (const rows of [report.bedrock, report.bedrockCopy])
    assert.deepEqual(rows.map(row => row.label), ['← edit one.ts', '← edit one.ts', '← edit two.ts', '← edit two.ts']);
});

test(`${scenario}: unchanged label survives a body update, warm paint and resize`, () => {
  const [first, growth] = report.normal;
  assert.deepEqual(first.preparation, ['build']);
  assert.deepEqual(first.firstPaint, ['wrap']);
  assert.deepEqual(growth.preparation, []);
  assert.deepEqual(growth.firstPaint, []);
  assert.deepEqual(growth.warmPaint, []);
  assert.deepEqual(growth.resize, ['wrap', 'wrap']);
});

for (const mode of ['normal', 'copied']) {
  const fast = expectParser && mode === 'normal';
  test(`${scenario}: ${mode} unfinished header grows without rescanning`, () => {
    const row = report[mode === 'normal' ? 'header' : 'headerCopy'][1];
    assert.equal(row.units, 210);
    checkGrowth(row, fast);
    assert.equal(row.label, `← edit ${'one.ts'.padEnd(199, 'a')}abcdefghij`);
  });
  test(`${scenario}: ${mode} ${fast ? 'parser' : 'prefix'} work on genuine growth`, () => {
    const rows = report[mode];
    assert.equal(rows.length, 4);
    checkGrowth(rows[1], fast);
    if (mode === 'copied') assert.throws(() => checkGrowth(rows[1], true), /silent fallback/);
    assert.equal(rows[2].work.reduce((n, w) => n + w.parsed, 0), 210, 'replacement needs a fresh read');
    assert.equal(rows[3].work.reduce((n, w) => n + w.parsed, 0), 210, 'read the corrected final value once');
  });
  test(`${scenario}: ${mode} replacement and final correction change the label`, () => {
    assert.deepEqual(report[mode].map(row => row.label), ['← edit one.ts', '← edit one.ts', '← edit two.ts', '← edit end.ts']);
  });
}

if (expectParser) test(`${scenario}: the packaged work probe detects a corrupted replacement signal`, () => {
  const replacement = rows => assert.equal(rows[2].label, '← edit two.ts', 'replacement must update the label');
  replacement(report.normal);
  checkGrowth(report.lostReset[1], true);
  assert.equal(report.lostReset[2].path, 'two.ts');
  assert.throws(() => replacement(report.lostReset), /replacement must update/);
});

if (expectParser) test(`${scenario}: snapshot identity survives buffered and interleaved delivery`, () => {
  const { initial, sibling, unchanged, buffered, revisited, resumed, extra, mutation, stampedMutation } = report.delivery;
  assert.equal(initial.label, '← edit name');
  assert.equal(sibling.label, '← edit other');
  assert.equal(unchanged.label, initial.label);
  assert.equal(unchanged.work.reduce((sum, item) => sum + item.parsed + item.compared, 0), 0);
  assert.equal(buffered.label, '← edit name#literal');
  assert.deepEqual(buffered.work, [{ parsed: 14, compared: 0, continued: 'parser' }]);
  assert.equal(revisited.label, initial.label);
  assert.equal(resumed.label, buffered.label);
  assert.match(extra.label, /^← edit \[preview=false,/u);
  assert.equal(mutation.label, '← edit after_');
  assert.equal(stampedMutation.label, '← edit after_');
  assert.deepEqual(stampedMutation.work, [{ parsed: 7, compared: 0, continued: 'reset' }]);
});

if (expectParser) test(`${scenario}: doubling growth doubles parsing, never prefix work on the fast path`, () => {
  const { fast, prefix } = report.delivery;
  for (const [index, count] of [40, 80].entries()) {
    const expected = { parsed: count * 10, compared: 0, label: '← edit one.ts' };
    assert.deepEqual(fast[index], expected);
    assert.deepEqual(prefix[index], { ...expected, compared: 200 * count + 10 * count * (count - 1) / 2 });
  }
});
