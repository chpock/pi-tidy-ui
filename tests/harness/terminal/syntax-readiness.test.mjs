import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as syntax from '../../fixtures/syntax/syntax-cli-support.mjs';

const run = '582078a4-23f4-4f54-9fc1-9e07c2337be7';
const secret = '/private/UNSAFE_READINESS_CANARY';
const attempt = { driverRun: run, session: 'startup', attempt: 2, brokerAttempt: 1, transport: 1 };
const failedSample = () => ({
  controller: 1, client: { provider: { availability: 'unavailable', reason: 'optional_unavailable', generation: 2,
    description: { path: secret }, kind: undefined }, effective: { fingerprint: secret }, lastIssue: secret },
  source: { globalUnsettledJobs: 0, text: secret },
  counts: { acquisitions: 2, describeReplies: 0, downloads: 0, secret },
  broker: { ownedAttempts: 1, candidatesRejected: 2, controls: 0 },
  ownedStartup: { ...attempt, failure: {stage:'acquire', code:secret, cancelled:false},
    factoryFailure: {code:secret, cancelled:false, integrity:'downloaded-content', cacheDigestMismatch:true} },
  brokerStartupFailure: { attempt: 1, stage:'describe', reason:'ended', code:secret, end:'uncertain', privateField:secret },
  transports: [{ childState: 'exited', pid: 6713, spawnFailure: { phase: 'error', code: 'EAGAIN' } },
    { childState: 'exited', spawnCount: 0, spawnFailure: { phase: 'throw', code: 'ETXTBSY', error: secret }, retirementTrigger:'reply-protocol' },
    ...Array.from({length: 20}, () => ({ path: secret }))],
});

function terminalWithSample(sample) {
  const captures = [];
  const receipt = { id: 3, generation: 1, frames: 4, secret };
  return { captures, async captureSettled(name, options) { captures.push([name, options]); return { sample, receipt }; } };
}

test('a failed syntax readiness assertion reports only the original receipt and safe fields for its own attempt', async () => {
  const terminal = terminalWithSample(failedSample()), reports = [];
  await assert.rejects(syntax.syntaxReady(terminal, (label, value) => reports.push({label,value})),
    { code: 'ERR_ASSERTION', message: 'startup: completed syntax result' });
  assert.deepEqual(terminal.captures, [['startup', { screen: false }]]);
  assert.equal(reports.length, 1);
  const [{label,value}] = reports;
  assert.equal(label, 'syntax-startup');
  assert.deepEqual(value.receipt, { id: 3, generation: 1, frames: 4 });
  assert.deepEqual(value.readiness, { providerReady: false, effectiveTheme: true, unsettledSourceJobs: 0 });
  assert.equal(value.provider.generation, 2);
  assert.equal(value.ownedStartup.session, 'startup'); assert.equal(value.ownedStartup.driverRun, run);
  assert.equal(value.ownedStartup.attempt, 2);
  assert.deepEqual(value.ownedStartup.transport.spawnFailure, {phase:'throw', code:'ETXTBSY'});
  assert.equal(value.ownedStartup.transport.pidAssigned, false);
  assert.equal(value.ownedStartup.transport.retirementTrigger, 'reply-protocol');
  assert.deepEqual(value.ownedStartup.factoryFailure, {code:'unknown', cancelled:false, integrity:'downloaded-content', cacheDigestMismatch:true});
  assert.deepEqual(value.ownedStartup.brokerFailure, {stage:'describe', reason:'ended', code:'unknown', end:'uncertain'});
  assert.equal(value.counters.controls, 0); assert.equal(value.counters.describeReplies, 0);
  assert.doesNotMatch(JSON.stringify(value), /UNSAFE_READINESS_CANARY|6713|EAGAIN|lastIssue|description/);
  assert.ok(Buffer.byteLength(JSON.stringify(value)) <= 2048);
});

test('direct settled checks report the failed capture once without promoting a later phase to startup', async () => {
  const terminal = terminalWithSample(failedSample()), reports = [];
  const name = 'later-UNSAFE_READINESS_CANARY';
  let checks = 0;
  await assert.rejects(syntax.settledStats(terminal, name, sample => {
    checks++;
    return sample.client.provider.availability === 'ready' && sample.counts.downloads === 0;
  }, (label, value) => reports.push({ label, value })), { code: 'ERR_ASSERTION', message: `${name}: completed syntax result` });
  assert.deepEqual(terminal.captures, [[name, { screen: false }]]);
  assert.equal(checks, 1);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].label, 'syntax-settled-result');
  assert.equal(reports[0].value.receipt.id, 3);
  assert.doesNotMatch(JSON.stringify(reports), /UNSAFE_READINESS_CANARY/);
});

test('a broker failure from another attempt is not attributed to the current fixture attempt', async () => {
  const cases = [undefined, { attempt: 2, stage:'factory', reason:'deadline' }];
  for (const brokerStartupFailure of cases) {
    const terminal = terminalWithSample({ ...failedSample(), brokerStartupFailure }), reports = [];
    await assert.rejects(syntax.syntaxReady(terminal, (_label, value) => reports.push(value)), { code: 'ERR_ASSERTION' });
    assert.equal(reports.length, 1);
    assert.equal(reports[0].ownedStartup.brokerFailure, null);
  }
});

test('syntax diagnostics project only a safe exit status for a child-exit trigger', async () => {
  for (const [trigger, status, expected] of [
    ['child-exit', { code: 7, privateField: secret }, { code: 7 }],
    ['child-exit', { signal: 'SIGTERM', privateField: secret }, { signal: 'SIGTERM' }],
    ['child-exit', { code: Infinity, signal: secret }, null],
    ['stdout-eof', { signal: 'SIGTERM' }, null],
  ]) {
    const sample = failedSample(), reports = [];
    sample.transports[1] = { childState: 'exited', retirementTrigger: trigger, childExit: status };
    await assert.rejects(syntax.syntaxReady(terminalWithSample(sample), (_label, value) => reports.push(value)),
      { code: 'ERR_ASSERTION' });
    assert.deepEqual(reports[0].ownedStartup.transport.childExit, expected);
    assert.doesNotMatch(JSON.stringify(reports), /UNSAFE_READINESS_CANARY/);
  }
});

test('settled syntax failure distinguishes absent terms and leaves a healthy capture quiet', async () => {
  const reports = [], report = (label, value) => reports.push({label,value});
  const noOwner = terminalWithSample({client: undefined, source: undefined, ownedStartup: { driverRun: secret, session: secret } });
  await assert.rejects(syntax.syntaxReady(noOwner, report), { code: 'ERR_ASSERTION', message: 'startup: completed syntax result' });
  assert.deepEqual(reports[0]?.value.readiness, { providerReady: null, effectiveTheme: null, unsettledSourceJobs: null });
  assert.doesNotMatch(JSON.stringify(reports), /UNSAFE_READINESS_CANARY/);
  const ok = terminalWithSample({ node: syntax.inputs.node.version, counts: { describeReplies: 1, downloads: 0 },
    client: {provider: {availability: 'ready'}, effective: {}}, source: {globalUnsettledJobs: 0} });
  assert.ok(await syntax.syntaxReady(ok, report));
  assert.equal(reports.length, 1);
  assert.deepEqual(ok.captures, [['startup', { screen: false }]]);
});

test('startup reports the same settled capture when an additional startup invariant fails', async () => {
  const ready = { node: syntax.inputs.node.version, counts: { describeReplies: 1, downloads: 0 },
    client: { provider: { availability: 'ready' }, effective: {} }, source: { globalUnsettledJobs: 0 } };
  for (const [sample, actual, expected] of [
    [{ ...ready, node: 'v0.0.0' }, 'v0.0.0', ready.node],
    [{ ...ready, counts: { ...ready.counts, describeReplies: 2 } }, 2, 1],
    [{ ...ready, counts: { ...ready.counts, downloads: 1 } }, 1, 0],
  ]) {
    const terminal = terminalWithSample(sample), reports = [];
    await assert.rejects(syntax.syntaxReady(terminal, (label, value) => reports.push({ label, value })),
      { code: 'ERR_ASSERTION', actual, expected });
    assert.deepEqual(terminal.captures, [['startup', { screen: false }]]);
    assert.equal(reports.length, 1);
    assert.equal(reports[0].label, 'syntax-startup');
    assert.equal(reports[0].value.receipt.id, 3);
    assert.deepEqual(reports[0].value.readiness, { providerReady: true, effectiveTheme: true, unsettledSourceJobs: 0 });
  }
});

test('syntax cleanup leaves readiness primary and includes post-close spawn evidence without secondary error text', async t => {
  const output = mkdtempSync(join(tmpdir(), 'syntax-cleanup-evidence-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const reports = [], order = [], primary = new Error('primary syntax assertion');
  const terminal = { output, close() {
    order.push('close');
    writeFileSync(join(output, 'syntax-spawn-failures.jsonl'), JSON.stringify({driverRun:run, session:'startup', attempt:2,
      phase:'throw', code:'ETXTBSY', privateField:secret}) + '\n');
    throw Object.assign(new Error(secret), {code:'EIO'});
  }, dispose() { order.push('dispose'); } };
  assert.equal(typeof syntax.withSyntaxTerminal, 'function');
  await assert.rejects(syntax.withSyntaxTerminal(terminal, () => { throw primary; },
    (label,value) => reports.push({label,value})), error => error === primary);
  assert.deepEqual(order, ['close','dispose']);
  assert.equal(reports.length, 1);
  const [{label,value}] = reports;
  assert.equal(label, 'syntax-cleanup');
  assert.deepEqual(value.failures, [{stage:'close', code:'EIO'}]);
  assert.deepEqual(value.spawnFailures, [{driverRun:run, session:'startup', attempt:2, phase:'throw', code:'ETXTBSY'}]);
  assert.doesNotMatch(JSON.stringify(value), /UNSAFE_READINESS_CANARY/);
  const cleanupOnly = new Error('cleanup only');
  await assert.rejects(syntax.withSyntaxTerminal({ output, close() { throw cleanupOnly; }, dispose() {} }, () => 1), error => error === cleanupOnly);
});
