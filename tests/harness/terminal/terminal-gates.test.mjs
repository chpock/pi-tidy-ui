import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { getEventListeners, once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { duplexPair } from 'node:stream';
import test from 'node:test';
import terminalDriver from '../../fixtures/pi-drivers/driver.ts';
import { controlGates, gate, installGateReader } from '../../fixtures/pi-drivers/driver-gates.ts';

function channel(t) {
  const [owner, driver] = duplexPair();
  const closed = once(driver, 'close');
  t.after(async () => {
    driver.destroy(); owner.destroy();
    await closed;
  });
  installGateReader(driver);
  return { owner, driver };
}

for (const prior of [false, true]) test(`streaming fixture: cancellation wins over a stale release file (already aborted: ${prior})`,
  { timeout: 5000 }, async t => {
    const { owner } = channel(t);
    const gates = controlGates(owner, assert.ifError);
    const output = mkdtempSync(join(tmpdir(), 'held-stream-'));
    t.after(() => rmSync(output, { recursive: true, force: true }));
    const previous = process.env.TIDY_UI_TEST_OUTPUT;
    process.env.TIDY_UI_TEST_OUTPUT = output;
    let stream;
    try {
      terminalDriver({
        on() {}, registerCommand() {}, registerProvider() {},
        registerTool(tool) { if (tool.name === 'tidy_ui_stream') stream = tool; },
      });
    } finally {
      if (previous === undefined) delete process.env.TIDY_UI_TEST_OUTPUT;
      else process.env.TIDY_UI_TEST_OUTPUT = previous;
    }
    const controller = new AbortController();
    const cancel = () => {
      controller.abort();
      writeFileSync(join(output, 'tool-go'), 'go');
      gates.release('tool-go');
    };
    if (prior) cancel();
    const result = stream.execute('held', {}, controller.signal);
    if (!prior) cancel();
    await assert.rejects(result, error => error === controller.signal.reason);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  });

test('terminal gates: grants persist until reset, not across names or terminal instances', { timeout: 5000 }, async t => {
  const { owner } = channel(t);
  const gates = controlGates(owner, assert.ifError);
  const [other, peer] = duplexPair();
  t.after(() => { other.destroy(); peer.destroy(); });
  controlGates(other, assert.ifError).release('both');
  gates.release('barrier');
  const seen = [];
  const wait = name => gate(name).then(() => seen.push(name));
  const a = wait('both'), b = wait('both');
  await gate('barrier');
  assert.equal(peer.readableLength, 0, 'an unused permission does not write to the child');
  assert.deepEqual(seen, []);
  gates.release('both');
  gates.reset('both'); // Already dispatched grants still belong to a and b.
  await Promise.all([a, b]);
  gates.release('both');
  await wait('both');
  gates.reset('both');
  const next = wait('both');
  await gate('barrier');
  assert.deepEqual(seen, ['both', 'both', 'both']);
  gates.release('both');
  await next;
});

test('terminal gates: cancelling one waiter leaves its neighbour pending and removes the abort listener', { timeout: 5000 }, async t => {
  const { owner } = channel(t);
  const gates = controlGates(owner, assert.ifError);
  const cancelled = new AbortController(), active = new AbortController();
  let granted = false;
  const first = gate('same', cancelled.signal);
  const second = gate('same', active.signal).then(() => { granted = true; });
  gates.release('barrier');
  await gate('barrier');
  cancelled.abort();
  await assert.rejects(first, { name: 'AbortError' });
  await gate('barrier');
  const premature = granted;
  gates.release('same');
  await second;
  assert.equal(premature, false);
  for (const controller of [cancelled, active]) assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});

test('terminal gates: cancellation before the driver resumes wins over an incoming grant', { timeout: 5000 }, async t => {
  const { owner, driver } = channel(t);
  const controller = new AbortController();
  // Run after the reader sees the grant but before a promise continuation can resume the driver.
  driver.once('data', () => controller.abort());
  const wait = gate('held', controller.signal);
  owner.write('1\n');
  await assert.rejects(wait, error => error === controller.signal.reason);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});

test('terminal gates: a late grant for an expired wait cannot release the next request, even after reload', { timeout: 5000 }, async t => {
  const { owner } = channel(t);
  const controller = new AbortController();
  let requests = '';
  owner.setEncoding('utf8').on('data', chunk => {
    requests += chunk;
    if (requests.endsWith('3 barrier\n')) owner.write('1\n3\n');
  });
  await assert.rejects(gate('same', controller.signal, 10), /gate expired: same/);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  controller.abort(); // A later abort must not withdraw another request or repeat the withdrawal.
  const reloaded = await import('../../fixtures/pi-drivers/driver-gates.ts?reload');
  let released = false;
  const current = reloaded.gate('same').then(() => { released = true; });
  await gate('barrier');
  const early = released;
  owner.write('2\n');
  await current;
  assert.equal(early, false);
  assert.equal(requests, '1 same\n-1\n2 same\n3 barrier\n');
});

for (const [suffix, failure] of [['', /channel closed/], ['1', /Incomplete/], ['2\n', /Invalid/]]) {
  test(`terminal gates: reject an unanswered wait on ${failure.source}`, { timeout: 5000 }, async t => {
    const { owner } = channel(t);
    const result = gate('held');
    owner.end(suffix);
    await assert.rejects(result, failure);
    await assert.rejects(gate('held'), /No terminal gate channel/);
  });
}

test('terminal gates: fragmented requests, cancellation and malformed input cannot grant permission', { timeout: 5000 }, async t => {
  const [owner, peer] = duplexPair();
  t.after(() => { owner.destroy(); peer.destroy(); });
  const failure = Promise.withResolvers();
  const gates = controlGates(owner, failure.resolve);
  let grants = '';
  peer.setEncoding('utf8').on('data', chunk => { grants += chunk; });
  gates.release('barrier');
  const reply = once(peer, 'data');
  peer.write('1 bo');
  peer.write('th\n-1\n2 barrier\n');
  await reply;
  gates.release('both');
  peer.write('1 both\n');
  assert.match((await failure.promise).message, /Invalid terminal gate request/);
  assert.equal(grants, '2\n');
});
