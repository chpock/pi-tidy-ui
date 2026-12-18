import '../../../fixtures/test-guard.mjs';
import { isDeferredStockEditComponent, isDeferredStockFileCall, isDeferredStockFilePair } from '../../../../src/host/pi/lazy-native-renderers.ts';
import { hostCells, hasHostInk } from '../../../fixtures/terminal/host-cells.ts';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { Box, Container, Text } from '@earendil-works/pi-tui';
import { VERSION, createBashToolDefinition, createEditToolDefinition } from '@earendil-works/pi-coding-agent';
import { resolvePublicFileToolDefinition } from '../../../fixtures/contracts/sdk-contract-support.ts';
import { SourceExecution } from '../../../../src/highlighting/source-execution.ts';
import { SEMANTIC_PROTOCOL_VERSION as PROTOCOL_VERSION } from '../../../../src/occipital/wire/semantic-protocol.ts';
import { fingerprintRules } from '../../../../src/occipital/wire/style-rules.ts';
import { CardSources } from '../../../../src/syntax/cards.ts';
import { observeSyntaxLocalWork } from '../../../fixtures/syntax/syntax-local-work.ts';
import { bashCardFixture as renderBashCard } from '../../../fixtures/presentation/prepared-card.ts';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TextJournal } from '../../../../src/diagnostics/debug-log.ts';
import type { DiagnosticFields, DiagnosticSink } from '../../../../src/diagnostics/diagnostics.ts';
import { ToolExecutionComponent, nativeToolRender, themes, description, fixture, settled, plain, counts, sourceCounts, written, answer, roundTwoStyleReply, disposeHostFixtures } from './support/host-fixture.ts';

afterEach(disposeHostFixtures);

function watchConsumer(f: ReturnType<typeof fixture>) {
  const useful = CardSources.prototype.useful, prepare = CardSources.prototype.prepare;
  let demands = 0, preparationVisits = 0;
  CardSources.prototype.useful = function (...args) { demands++; return useful.apply(this, args); };
  CardSources.prototype.prepare = function (ticket) {
    preparationVisits++; assert.equal(f.env.depth, 0, 'no preparation visit in render'); return prepare.call(this, ticket);
  };
  return { counts: () => [demands, preparationVisits, ...counts(f)],
    restore() { CardSources.prototype.useful = useful; CardSources.prototype.prepare = prepare; } };
}

test('host Bash duplicate and same-object source events coalesce; argsComplete finalizes without execution or duplicate redraw', async () => {
  const f = fixture(true), args = { command: 'x', description: 'first', workdir: '.' }, tool = f.tool('bash', args);
  args.command = 'pre'; tool.updateArgs(args); args.command = 'x\n'; tool.updateArgs(args);
  await settled(); assert.equal(f.calls.length, 0, 'pre-first-demand events do not start work');
  f.render(tool); await settled(); assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]!.request.op, 'stream.open');
  const before = sourceCounts(f);
  tool.updateArgs({ ...args }); f.render(tool); f.document();
  args.description = 'second'; args.workdir = '/tmp'; tool.updateArgs(args); f.render(tool);
  tool.updateResult({ content: [{ type: 'text', text: 'stdout' }] }, true); f.render(tool);
  await settled(); assert.deepEqual(sourceCounts(f), before);
  const requests = f.ui.requests; assert.equal(tool.setArgsComplete(), undefined);
  assert.equal(f.ui.requests, requests + 1, 'original setter owns sole synchronous redraw');
  assert.equal(tool.getRenderContext().argsComplete, true); assert.equal(tool.isPartial, true);
  assert.equal(tool.executionStarted, false, 'source completion is independent of process execution');
  tool.markExecutionStarted(); f.render(tool);
  await settled(); assert.equal(f.calls.length, 1);
  answer(f, 0, 'x\n', false); await settled();
  assert.equal(f.calls.length, 2); assert.equal(f.calls[1]!.request.append, ''); assert.equal(f.calls[1]!.request.final, true);
  answer(f, 1, 'x\n'); await settled();
  assert.ok(await hasHostInk(f.render(tool), themes.theme, 'syntaxKeyword', 'x'));
  args.command = 'y'; tool.updateArgs(args); f.render(tool); await settled();
  assert.equal(f.env.pi.length, 0); assert.ok(f.env.observes > before[1]!);
});

test('same-object image invalidation relinquishes a previously owned file card to the native renderer', async () => {
  const f = fixture(), tool = written(f, 'IMAGE_GUARD_SOURCE');
  f.render(tool); await settled();
  const owned = plain(f.render(tool)); assert.ok(owned.some(row => row.includes('← Wrote')));
  const native = plain(nativeToolRender.call(tool, 60));
  tool.result!.content.push({ type: 'image' }); tool.invalidate();
  assert.deepEqual(plain(f.render(tool)), native);
});

test('host hidden/self-empty/image/compact/native/expanded files never authorize work; stock edit probe exemption remains', async () => {
  const f = fixture(false, false, { cards: ['write'] }), watch = watchConsumer(f);
  try {
    const hidden = written(f, 'h'); hidden.hideComponent = true;
    const expanded = written(f, 'e'); expanded.setExpanded(true);
    const image = written(f, 'i'); image.result.content.push({ type: 'image' });
    const malformed = written(f, 'm'); malformed.updateResult({ content: [], details: { diff: 'bad' } }, false);
    const partial = f.tool('write', { path: 'a.ts', content: 'partial' });
    const empty = f.tool('bash', { command: 'empty' }, { name: 'bash', renderShell: 'self', renderCall: () => new Text('', 0, 0), renderResult: () => new Text('', 0, 0) });
    for (const tool of [hidden, expanded, image, malformed, partial, empty]) f.render(tool);
    await settled(); assert.deepEqual(watch.counts().filter((_v, i) => i !== 5), [0, 0, 0, 0, 0, 0]);
    const stock = f.tool('edit', { path: 'a.ts', oldText: 'x', newText: 'y' }, createEditToolDefinition('/tmp'));
    stock.updateResult({ content: [], details: { diff: '-1 x\n+1 y' } }, false);
    f.render(stock); await settled(); assert.deepEqual(f.env.pi, ['x', 'y']);
  } finally { watch.restore(); }
});

test('host pause preserves held-work veto; remove/clear/restore release source ownership and queued work', async () => {
  const f = fixture(true), tool = written(f, 'x'); f.render(tool); await settled();
  const key = f.env.keys[0]!;
  tool.hideComponent = true; f.render(tool);
  f.env.enabled = false; f.sources.setEnabled(false); f.adapter.syntaxMetadataChanged(); await settled();
  assert.equal(f.sources.workStatus(key).fallbackEligible, false); assert.equal(f.env.pi.length, 0);
  f.sources.ownedStopped(1); await settled(); assert.equal(f.env.pi.length, 0);
  tool.hideComponent = false; f.render(tool); await settled(); assert.deepEqual(f.env.pi, ['x']);
  f.ui.removeChild(tool); assert.equal(f.sources.pi.borrowPiSource(key), undefined);
  const pending = written(f, 'pending'); f.render(pending); f.ui.clear(); await settled(); assert.deepEqual(f.env.pi, ['x']);
  const live = written(f, 'live'); f.render(live); await settled(); assert.equal(f.sources.stats().piSourceRecords, 1);
  f.adapter.restore(); assert.equal(f.sources.stats().piSourceRecords, 0);
  const before = counts(f); f.adapter.syntaxSourceChanged([key]); f.adapter.syntaxMetadataChanged(); await settled(); assert.deepEqual(counts(f), before);
});

test('host reentrant classification removal cannot publish source or resurrect a node', async () => {
  const f = fixture(), tool = written(f, 'x');
  const capture = f.sources.pi.capturePiSource.bind(f.sources.pi);
  f.sources.pi.capturePiSource = (...args) => { f.ui.removeChild(tool); return capture(...args); };
  f.render(tool); await settled(); assert.equal(f.sources.stats().piSourceRecords, 0);
  assert.equal(f.adapter.cacheStats().entries, 0);
});

async function firstOwner(f: ReturnType<typeof fixture>) {
  const group = new Container(), tool = written(f, 'first');
  // Deliberate public-tree disappearance without patched removal: weak ownership must still collect.
  f.ui.children.splice(f.ui.children.indexOf(tool), 1); group.addChild(tool); f.ui.addChild(group);
  f.render(tool); await settled();
  const key = f.env.keys[0]!;
  f.ui.children.splice(f.ui.children.indexOf(group), 1);
  return { weak: new WeakRef(tool), group: new WeakRef(group), key };
}

test('host first active native source installer collects with adapter/controller/pending peer live', { skip: !global.gc }, async () => {
  const f = fixture(true), first = await firstOwner(f), peer = written(f, 'peer'); f.render(peer); await settled();
  assert.equal(f.calls.length, 2); assert.ok(f.sources.borrowSource(first.key));
  let collected = false;
  for (let i = 0; i < 40; i++) { await settled(); global.gc!(); await settled(); if (!first.weak.deref() && !first.group.deref()) { collected = true; break; } }
  assert.equal(collected, true); await settled(); assert.equal(f.sources.borrowSource(first.key), undefined);
  assert.equal(f.sources.stats().sourceRecords, 1); assert.equal(f.env.pi.length, 0);
});

test('host useful tickets count owned full/preview renders, not measurement, mouse or native visits', async () => {
  const f = fixture(), file = written(f, 'x'), shell = f.tool('bash', { command: 'x' });
  const useful = CardSources.prototype.useful;
  let demands = 0;
  CardSources.prototype.useful = function (...args) { demands++; assert.equal(f.env.depth, 1); return useful.apply(this, args); };
  try {
    file.setExpanded(true); f.render(file); assert.equal(demands, 1, 'the owned full file is a rendered presentation');
    file.setExpanded(false); f.render(file); assert.equal(demands, 2, 'the bounded preview is also a rendered presentation');
    f.render(shell); assert.equal(demands, 3);
    file.handleMouse({ type: 'move', width: 60, height: 8, x: 0, y: 0 });
    assert.equal(demands, 3, 'mouse movement is not a useful render');
    nativeToolRender.call(file, 60); assert.equal(demands, 3, 'direct native rendering is not a card demand');
    f.render(shell, 0); assert.equal(demands, 3);
    file.hideComponent = true; f.render(file); assert.equal(demands, 3);
  } finally { CardSources.prototype.useful = useful; }
  await settled(); assert.equal(f.env.pi.length, 0, 'paused owners cancel pending preparation');
});

test('host palette generations and same-object file metadata mutate only current source, never stdout/diagnostics', async () => {
  const f = fixture(), tool = written(f, 'const x = 1;');
  f.render(tool); await settled(); assert.equal(f.env.pi.length, 1);
  const before = sourceCounts(f);
  tool.updateArgs({ ...tool.args }); tool.updateResult({ ...tool.result, isError: undefined, details: { diagnostics: [] } }, false);
  f.render(tool); await settled(); assert.deepEqual(sourceCounts(f), before);
  f.env.palette++; f.render(tool); await settled(); assert.equal(f.env.pi.length, 2);
  tool.args.content = 'const y = 2;'; tool.updateArgs(tool.args); f.render(tool); await settled();
  assert.deepEqual(f.env.pi, ['const x = 1;', 'const x = 1;', 'const y = 2;']);
  tool.result.details = { diff: '+1 const z = 3;' }; tool.updateResult(tool.result, false); f.render(tool); await settled();
  assert.equal(f.env.pi.at(-1), 'const z = 3;');
});

test('host explicit compact/native overrides never admit file or Bash source work', async () => {
  for (const options of [{ compact: ['write', 'bash'] }, { cards: ['write', 'bash'] }]) {
    const f = fixture(true, false, options), file = written(f, 'x'), shell = f.tool('bash', { command: 'x' });
    f.render(file); f.render(shell); await settled();
    assert.deepEqual(counts(f).slice(0, 3), [0, 0, 0]); assert.equal(f.calls.length, 0);
    f.adapter.restore();
  }
});

test('P0 host unsupported temporary diff without intervening render preserves same-key veto until actual ownedStopped', async () => {
  const f = fixture(true), tool = written(f, 'x');
  f.render(tool); await settled();
  const key = f.env.keys[0]!;
  assert.equal(f.calls.length, 1); assert.equal(f.sources.stats().globalUnsettledJobs, 1);
  assert.equal(f.sources.workStatus(key).fallbackEligible, false);
  // Completion queues deferred preparation, but no frame probes the unsupported diff.
  tool.updateResult({ content: [], isError: false, details: { diff: 'bad' } }, false);
  await settled();
  assert.equal(f.sources.workStatus(key).fallbackEligible, false, 'old job evidence survives unsupported presentation');
  f.env.enabled = false; f.sources.setEnabled(false); f.adapter.syntaxMetadataChanged(); await settled();
  tool.updateResult({ content: [], isError: false }, false); f.render(tool); await settled();
  assert.equal(f.env.pi.length, 0, 'no duplicate Pi BEFORE ownedStopped authority');
  assert.deepEqual(f.env.capturedKeys, []);
  assert.equal(f.calls.length, 1); assert.equal(f.sources.stats().globalUnsettledJobs, 1);
  assert.equal(f.sources.workStatus(key).fallbackEligible, false);
  f.sources.ownedStopped(1); await settled(); f.render(tool); await settled();
  assert.deepEqual(f.env.pi, ['x']); assert.deepEqual(f.env.capturedKeys, [key]);
  const before = counts(f); f.render(tool); await settled(); assert.deepEqual(counts(f), before);
});

test('P0 host supplied source becomes invalid at deferred boundary without render and keeps original held key', async () => {
  const f = fixture(true), tool = written(f, 'x'); f.render(tool); await settled();
  const key = f.env.keys[0]!;
  tool.updateArgs({ path: 'a.ts', content: 'y' });
  tool.args.content = undefined; // The queued visit must read this current native argument, not a retained packet.
  await settled();
  assert.equal(f.calls.length, 1); assert.equal(f.sources.workStatus(key).fallbackEligible, false);
  f.env.enabled = false; f.sources.setEnabled(false); f.adapter.syntaxMetadataChanged(); await settled();
  tool.updateArgs({ path: 'a.ts', content: 'x' }); f.render(tool); await settled();
  assert.equal(f.env.pi.length, 0, 'deferred-invalid input must not manufacture a new fallback key');
  assert.equal(f.sources.stats().globalUnsettledJobs, 1); assert.deepEqual(f.env.capturedKeys, []);
  f.sources.ownedStopped(1); await settled();
  assert.deepEqual(f.env.pi, ['x']); assert.deepEqual(f.env.capturedKeys, [key]);
});

test('P1 host fixture installs actual self-empty renderer identities and denies every useful/preparation event', async () => {
  const f = fixture(true), watch = watchConsumer(f);
  try {
    const definition = { name: 'bash', renderShell: 'self', renderCall: () => new Text('', 0, 0), renderResult: () => new Text('', 0, 0) };
    const tool = f.tool('bash', { command: 'x' }, definition);
    assert.equal(tool.getCallRenderer(), definition.renderCall);
    assert.equal(tool.getResultRenderer(), definition.renderResult);
    assert.equal(tool.getRenderShell(), 'self'); assert.equal(tool.hideComponent, false);
    assert.deepEqual(nativeToolRender.call(tool, 60), [], 'actual native rows are empty, not just hideComponent');
    const before = watch.counts();
    assert.deepEqual(f.render(tool), []); f.document(); await settled();
    assert.deepEqual(watch.counts(), before);
    assert.deepEqual(before.filter((_v, i) => i !== 5), [0, 0, 0, 0, 0, 0]);
    assert.deepEqual(f.env.keys, []); assert.deepEqual(f.env.capturedKeys, []);
  } finally { watch.restore(); }
});

test('P1 injected stock edit is the actual stock self-shell Box and skips all native visibility probes', async t => {
  const native = t.mock.method(ToolExecutionComponent.prototype, 'render');
  const nativeBoxRender = t.mock.method(Box.prototype, 'render');
  const f = fixture(), watch = watchConsumer(f);
  try {
    const definition = createEditToolDefinition('/tmp');
    const resolved = resolvePublicFileToolDefinition('edit', definition, '/tmp') as typeof definition;
    const tool = f.tool('edit', { path: 'a.ts', oldText: 'x', newText: 'y' }, definition);
    assert.equal(isDeferredStockFileCall(tool.getCallRenderer()), true);
    assert.equal(isDeferredStockFilePair(tool.getCallRenderer(), tool.getResultRenderer()), true);
    assert.equal(isDeferredStockFilePair(resolved.renderCall, resolved.renderResult), true);
    assert.equal(tool.getRenderShell(), 'self'); assert.equal(tool.hideComponent, false);
    assert.ok(isDeferredStockEditComponent(tool.callRendererComponent), 'the host stores a lazy edit delegate, not an eager native Box');
    assert.ok(nativeToolRender.call(tool, 60).length > 0, 'native invocation materializes visible stock output');
    assert.ok(nativeBoxRender.mock.calls.some(call => call.this instanceof Box), 'deferred stock rendering invokes the actual native Box');
    tool.updateResult({ content: [], details: { diff: '-1 x\n+1 y' } }, false);
    f.render(tool); await settled();
    assert.deepEqual(f.env.pi, ['x', 'y']);
    assert.deepEqual(watch.counts().filter((_v, i) => i !== 5), [1, 1, 2, 2, 2, 0]);
    const prepared = watch.counts();
    await settled(); // Finish the one-shot host-yield barrier before warm measurements.
    assert.deepEqual(watch.counts(), prepared, 'an empty controller continuation does not revisit card preparation');
    const before = sourceCounts(f);
    for (const width of [24, 60, 121]) {
      f.render(tool, width); await settled();
      assert.match(plain(f.render(tool, width)).join('\n'), /Edited/u, 'the current geometry renders the same classified file');
    }
    tool.handleMouse({ type: 'move', width: 121, height: 8, x: 0, y: 0 });
    await settled(); assert.deepEqual(sourceCounts(f), before, 'width and split changes add no classification, capture, observation or native RPC for unchanged fragments');
    assert.equal(native.mock.calls.length, 0, 'injected stock Box exception does not discard native renders');
  } finally { watch.restore(); f.adapter.restore(); }
});

// Full presentation reinstallation deliberately ends its source-owner incarnation.
// A rare repeat is accepted; ordinary warm frames and same-adapter off remain strict.
test('a non-owning outer host wrapper delegates mouse without rendering the inner owner', async t => {
  const first = fixture(), tool = written(first, 'const MOUSE_OWNER = 1;');
  tool.setExpanded(true); first.render(tool); await settled();
  const firstMouse = ToolExecutionComponent.prototype.handleMouse;
  const previousRender = t.mock.method(ToolExecutionComponent.prototype, 'render');
  const useful = CardSources.prototype.useful; let usefulCalls = 0;
  CardSources.prototype.useful = function (...args) { usefulCalls++; return useful.apply(this, args); };
  const second = fixture(); second.tool('read', { path: 'outer-root-trigger.ts' });
  try {
    assert.notEqual(ToolExecutionComponent.prototype.handleMouse, firstMouse, 'the second adapter adds the outer mouse wrapper');
    previousRender.mock.resetCalls();
    assert.equal(tool.handleMouse({ type: 'move', width: 60, height: 8, x: 0, y: 0 }), undefined);
    await settled();
    assert.equal(previousRender.mock.calls.length, 0, 'the outer non-owner does not render through the inner adapter');
    assert.equal(usefulCalls, 0, 'delegated mouse movement does not create file preparation demand');
  } finally {
    second.adapter.restore(); previousRender.mock.restore();
    CardSources.prototype.useful = useful; first.adapter.restore();
  }
});

test('host full reinstall may repeat file highlighting with an old native request unsettled, then remains warm and rejects its late colors', async () => {
  const f = fixture(true), tool = written(f, 'x');
  const args = JSON.stringify(tool.args), result = JSON.stringify(tool.result);
  f.render(tool); await settled();
  assert.equal(f.calls.length, 1); assert.deepEqual(f.env.pi, []);
  const oldKey = f.env.keys[0]!;
  f.env.enabled = false; f.sources.setEnabled(false);
  f.reinstall();
  const cold = f.render(tool);
  assert.deepEqual(f.env.pi, [], 'reinstall does not classify inside render');
  await settled();
  assert.equal(f.sources.stats().globalUnsettledJobs, 1);
  assert.equal(f.sources.workStatus(oldKey).fallbackEligible, false, 'old work is not fabricated as stopped');
  assert.deepEqual(f.env.pi, ['x'], 'one repeated classification is allowed for the new adapter');
  assert.equal(f.calls.length, 1, 'reinstallation did not send another native request while disabled');
  const newKey = f.env.capturedKeys[0]!;
  assert.notEqual(newKey, oldKey);
  const warm = f.render(tool), before = counts(f);
  assert.match(plain(cold).join('\n'), /Preparing file preview/u);
  assert.match(plain(warm).join('\n'), /1 x/u);
  for (const width of [24, 60, 121, 60]) { f.render(tool, width); await settled(); f.render(tool, width); }
  f.document(); await settled(); assert.deepEqual(counts(f), before);
  answer(f, 0, 'x'); await settled();
  assert.equal(f.sources.stats().globalUnsettledJobs, 0);
  assert.equal(f.sources.status(oldKey), undefined);
  assert.deepEqual(f.render(tool), warm, 'old-owner native colors cannot replace the current Pi result');
  await settled(); assert.deepEqual(counts(f), before);
  assert.equal(JSON.stringify(tool.args), args); assert.equal(JSON.stringify(tool.result), result);
});

test('host full reinstall keeps Bash fallback toolTitle without any Pi classification', async () => {
  const f = fixture(true), tool = f.tool('bash', { command: 'x' });
  f.render(tool); await settled(); assert.equal(f.calls.length, 1);
  f.env.enabled = false; f.sources.setEnabled(false); f.reinstall();
  const cold = f.render(tool); await settled();
  assert.equal(f.sources.stats().globalUnsettledJobs, 1);
  assert.deepEqual(f.env.pi, []); assert.equal(f.env.captures, 0);
  const warm = f.render(tool), before = counts(f);
  assert.deepEqual(warm, cold);
  answer(f, 0, 'x', false); await settled();
  assert.deepEqual(f.render(tool), warm);
  await settled(); assert.deepEqual(counts(f), before);
  assert.deepEqual(f.env.pi, []); assert.equal(f.env.captures, 0);
});

for (const held of [false, true]) test(`host incomplete Bash terminal error retires ${held ? 'pending' : 'settled'} source and does not readmit on warm frames`, async () => {
  const f = fixture(true), tool = f.tool('bash', { command: 'x\n' });
  f.render(tool); await settled(); assert.equal(f.calls.length, 1);
  if (!held) { answer(f, 0, 'x\n', false); await settled(); assert.equal(f.sources.stats().remoteLeases, 1); }
  const peer = written(f, 'y'); f.render(peer); await settled();
  assert.equal(f.calls[1]!.request.op, 'highlight'); answer(f, 1, 'y'); await settled();
  const peerRows = f.render(peer), peerBuilds = f.adapter.cacheStats().builds;
  tool.updateResult({ content: [{ type: 'text', text: 'Operation aborted' }], isError: true }, false);
  assert.equal(tool.getRenderContext().argsComplete, false, 'abort does not simulate argument finalization');
  assert.equal(tool.executionStarted, false);
  assert.equal(f.sources.stats().sourceRecords, 2, 'the retired source keeps one budgeted display/work-authority record beside the peer');
  if (held) {
    assert.equal(f.calls.length, 2); assert.equal(f.sources.stats().unsettledJobs, 1, 'cancel is not physical completion');
    answer(f, 0, 'x\n', false);
  }
  await settled(); assert.equal(f.calls.length, 3); assert.equal(f.calls[2]!.request.op, 'stream.close');
  const close = f.calls[2]!;
  close.resolve({ v: PROTOCOL_VERSION, ticket: close.request.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: { kind: 'closed' } });
  await settled();
  assert.equal(f.sources.stats().remoteLeases, 0); assert.equal(f.sources.stats().pendingCloses, 0);
  assert.equal(f.sources.stats().unsettledJobs, 0); assert.equal(f.sources.stats().retention.entries, held ? 1 : 2,
    'settled colors remain charged; an aborted pending result cannot publish late colors');
  assert.deepEqual(f.render(peer), peerRows); assert.equal(f.adapter.cacheStats().builds, peerBuilds, 'peer layout remains warm');
  const before = counts(f);
  for (const width of [24, 60, 100]) f.render(tool, width);
  f.document(); tool.invalidate(); f.render(tool); await settled();
  assert.deepEqual(counts(f), before, 'aborted source is not reopened by rows or invalidation');
  assert.equal(f.env.pi.length, 0); assert.equal(f.sources.stats().sourceRecords, 2);
});

test('host partial Bash errors do not retire forming args and completed argument errors preserve cached syntax', async () => {
  const f = fixture(true), tool = f.tool('bash', { command: 'x\n' });
  f.render(tool); await settled(); answer(f, 0, 'x\n', false); await settled();
  tool.updateResult({ content: [{ type: 'text', text: 'partial error' }], isError: true }, true);
  f.render(tool); await settled();
  assert.equal(f.sources.stats().sourceRecords, 1); assert.equal(f.sources.stats().remoteLeases, 1);
  assert.equal(f.calls.length, 1, `partial result is not terminal argument abandonment: ${JSON.stringify(f.calls.map(call => ({ op: call.request.op, final: call.request.final })))}`);
  tool.setArgsComplete(); await settled(); assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1]!.request.op, 'stream.append'); assert.equal(f.calls[1]!.request.final, true);
  answer(f, 1, 'x\n'); await settled(); assert.equal(f.sources.stats().remoteLeases, 0);
  tool.updateResult({ content: [{ type: 'text', text: 'execution error' }], isError: true }, false);
  f.render(tool); await settled();
  assert.equal(f.sources.stats().sourceRecords, 1); assert.equal(f.sources.stats().retention.entries, 1);
  assert.equal(f.calls.length, 2, 'completed args retain syntax on execution failure');
  assert.ok(await hasHostInk(f.render(tool), themes.theme, 'syntaxKeyword', 'x'));
  assert.equal(f.env.pi.length, 0);
});

test('logging actual SDK final paint separates cached plain Pi, waiting file, native result and neutral Bash without extra warm work or I/O', async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'tidy-logging-host-'));
  const journal = new TextJournal({ session: 'actual-sdk', cwd: root, reason: 'startup', extension: '0.0.0', pi: VERSION }, { root });
  t.after(async () => { await journal.close('test'); await fs.rm(root, { recursive: true, force: true }); });
  await journal.ready;
  const f = fixture(false, false, { diagnostic: journal.sink });
  f.env.plainPi = true;
  const text = 'const PRIVATE_FILE_BODY = 17;', shell = 'printf PRIVATE_SHELL_BODY\n';
  const file = written(f, text, 'probe.unknown'), bash = f.tool('bash', { command: shell });
  const args = JSON.stringify(file.args), result = JSON.stringify(file.result);
  f.document(); await settled(); const initial = f.document(); await journal.flush();
  const before = { counts: counts(f), builds: f.adapter.cacheStats().builds, logger: journal.status() };
  assert.equal(before.counts[0], 1); assert.equal(before.counts[4], 0);
  assert.ok(before.logger.records > 0); assert.ok(before.logger.writes > 0);
  for (let i = 0; i < 100; i++) assert.deepEqual(f.document(), initial);
  await settled(); await journal.flush();
  assert.deepEqual(counts(f), before.counts); assert.equal(f.adapter.cacheStats().builds, before.builds);
  for (const key of ['records', 'writes', 'scans', 'rotations', 'pendingBytes', 'inFlightBytes', 'timer'] as const)
    assert.equal(journal.status()[key], before.logger[key], key);
  let body = await fs.readFile(journal.status().path, 'utf8');
  assert.match(body, /call=host-write.*selected=plain-pi/); assert.match(body, /Pi returned plain text/);
  assert.match(body, /call=host-bash.*selected=toolTitle/);
  assert.equal(body.includes(text), false); assert.equal(body.includes(shell), false); assert.equal(body.includes('text=saved'), false);
  f.env.ready = true; f.adapter.syntaxMetadataChanged(); await settled();
  assert.equal(f.calls.length, 2); assert.equal(f.env.pi.length, 1, 'Bash and the cached file start native without another Pi classification');
  const cachedFile = f.calls.findIndex(call => call.request.op === 'highlight'); assert.ok(cachedFile >= 0);
  answer(f, cachedFile, text); await settled();
  f.document(); const heldFile = written(f, 'const PRIVATE_HELD_BODY = 18;');
  f.document(); await settled(); assert.equal(f.calls.length, 3);
  const waiting = f.render(heldFile); await journal.flush();
  body = await fs.readFile(journal.status().path, 'utf8');
  assert.match(body, /Native work is queued, unsettled or uncertain; full text shown without duplicate Pi classification/);
  assert.equal(f.env.pi.length, 1); assert.equal(body.includes('PRIVATE_HELD_BODY'), false);
  const shellCall = f.calls.findIndex(call => call.request.op === 'stream.open'); assert.ok(shellCall >= 0);
  answer(f, shellCall, shell, false); answer(f, 2, 'const PRIVATE_HELD_BODY = 18;'); await settled();
  const native = f.render(heldFile); assert.deepEqual(plain(native), plain(waiting)); assert.notDeepEqual(native, waiting);
  f.document(); await journal.flush(); body = await fs.readFile(journal.status().path, 'utf8');
  assert.match(body, /call=host-write.*selected=exact-native/); assert.match(body, /call=host-bash.*selected=historical-native-prefix/);
  const workBeforeWidth = counts(f);
  for (const width of [60, 60, 100, 100, 60]) f.document(width);
  await settled(); await journal.flush(); assert.deepEqual(counts(f), workBeforeWidth);
  const widthBaseline = journal.status(); const builds = f.adapter.cacheStats().builds;
  for (let i = 0; i < 100; i++) f.document(60);
  await settled(); await journal.flush(); assert.equal(f.adapter.cacheStats().builds, builds);
  assert.equal(journal.status().records, widthBaseline.records); assert.equal(journal.status().writes, widthBaseline.writes);
  assert.equal(JSON.stringify(file.args), args); assert.equal(JSON.stringify(file.result), result);
  assert.deepEqual(bash.args, { command: shell });
});

test('logging observer failure cannot change SDK rendering, fallback or native dispatch', async () => {
  const f = fixture(false, false, { diagnostic: () => { throw Error('untrusted diagnostic observer'); } });
  const tool = written(f, 'const x=1;'); const cold = f.render(tool); await settled();
  const fallback = f.render(tool);
  assert.match(plain(cold).join('\n'), /Preparing file preview/u);
  assert.match(plain(fallback).join('\n'), /const x=1;/u); assert.equal(f.env.pi.length, 1);
  const before = counts(f); for (let i = 0; i < 50; i++) f.document(); await settled(); assert.deepEqual(counts(f), before);
  f.env.ready = true; f.adapter.syntaxMetadataChanged(); await settled(); assert.equal(f.calls.length, 1);
  answer(f, 0, 'const x=1;'); await settled(); assert.deepEqual(plain(f.render(tool)), plain(fallback));
  assert.equal(f.env.pi.length, 1); assert.equal(f.sources.status(f.env.keys.at(-1)!)?.exact, true);
});

function firstDiagnosticOwner(f: ReturnType<typeof fixture>) {
  const node = written(f, 'const first=1;'); f.render(node); return new WeakRef(node);
}

test('logging keeps primitive decisions only; active first SDK installer still collects with peer and logger alive', { skip: !global.gc }, async () => {
  assert.equal(typeof global.gc, 'function', 'ownership control requires --expose-gc');
  const root = await fs.mkdtemp(join(tmpdir(), 'tidy-log-first-owner-'));
  const journal = new TextJournal({ session: 'actual-sdk-gc', cwd: '/tmp', reason: 'test', extension: '0.0.0', pi: VERSION }, { root });
  try {
    await journal.ready;
    const packets: { area: string; explanation: string; fields?: DiagnosticFields }[] = [];
    const diagnostic: DiagnosticSink = (level, area, explanation, fields) => {
      for (const value of Object.values(fields ?? {})) assert.ok(value === null || ['undefined', 'string', 'number', 'boolean'].includes(typeof value));
      packets.push({ area, explanation, fields }); journal.sink(level, area, explanation, fields);
    };
    const f = fixture(false, false, { diagnostic }), first = firstDiagnosticOwner(f);
    await settled(); f.render(written(f, 'const peer=2;')); await settled(); f.ui.clear(); f.render(written(f, 'const live=3;')); await settled();
    await journal.flush(); assert.ok(packets.some(packet => packet.area === 'syntax')); assert.ok(journal.status().writes > 0);
    for (let i = 0; i < 40; i++) { await settled(); global.gc!(); await settled(); }
    assert.equal(first.deref(), undefined); assert.equal(f.adapter.active, true); assert.ok(packets.length > 0);
    assert.equal(journal.status().state, 'active');
  } finally { await journal.close('quit'); await fs.rm(root, { recursive: true, force: true }); }
});

test('logging stream contract: held no-newline Bash retains historical provisional colors without claiming current-source proof', async () => {
  const records: { explanation: string; fields?: DiagnosticFields }[] = [];
  const f = fixture(true, false, { diagnostic: (_level, _area, explanation, fields) => records.push({ explanation, fields }) });
  const bash = f.tool('bash', { command: 'echo a' }); f.render(bash); await settled();
  assert.equal(f.calls.length, 1); answer(f, 0, 'echo a', false, 0); await settled(); f.render(bash);
  bash.updateArgs({ command: 'echo ab' }); f.render(bash); await settled(); const rows = f.render(bash);
  assert.equal(f.calls.length, 2); assert.equal(f.sources.status(f.env.keys.at(-1)!)?.committedBytes, 0);
  assert.ok(await hasHostInk(rows, themes.theme, 'syntaxKeyword', 'echo a'), 'historical provisional colors survive the append');
  assert.ok(await hasHostInk(rows, themes.theme, 'toolTitle', 'b'), 'new characters are neutral');
  assert.equal(f.env.pi.length, 0);
  const painted = records.findLast(record => record.fields?.selected === 'historical-native-prefix');
  assert.ok(painted, 'historical provisional colors are distinct from current-source proof');
  assert.match(painted.explanation, /historical-prefix.*not parser authority/);
  const before = counts(f), builds = f.adapter.cacheStats().builds, length = records.length;
  for (let i = 0; i < 100; i++) assert.deepEqual(f.render(bash), rows);
  assert.deepEqual(counts(f), before); assert.equal(f.adapter.cacheStats().builds, builds); assert.equal(records.length, length);
  assert.equal(records.some(record => record.explanation.includes('prepared native coloring')), false);
});

test('stream contract: equal-text finalization completes native authority without a body rebuild or adapter redraw', async () => {
  const diagnostics: unknown[] = [];
  const f = fixture(true, false, { diagnostic: (...event) => diagnostics.push(event) }), text = 'echo done', tool = f.tool('bash', { command: text });
  f.render(tool); await settled(); answer(f, 0, text, false, 0); await settled();
  const painted = f.render(tool), builds = f.adapter.cacheStats().builds;
  const originalRequests = f.ui.requests; tool.setArgsComplete();
  assert.equal(f.ui.requests, originalRequests + 1, 'Original public completion setter still owns its redraw');
  assert.deepEqual(f.render(tool), painted);
  await settled(); assert.equal(f.calls[1]!.request.append, ''); assert.equal(f.calls[1]!.request.final, true);
  const requests = f.ui.requests; answer(f, 1, text, true); await settled();
  assert.deepEqual(f.render(tool), painted);
  assert.equal(f.adapter.cacheStats().builds, builds, 'Lifecycle completion without display effect retains the body');
  assert.equal(f.ui.requests, requests, 'Native completion notice without display effect adds no adapter redraw');
  assert.equal(f.sources.stats().unsettledJobs, 0); assert.equal(f.sources.stats().remoteLeases, 0, JSON.stringify(diagnostics));
  assert.equal(f.env.pi.length, 0);
});

test('stream contract: aborted still-displayed command retains colors without reopening native work', async () => {
  const f = fixture(true), text = 'echo "unfinished', tool = f.tool('bash', { command: text });
  f.render(tool); await settled(); answer(f, 0, text, false, 0); await settled(); f.render(tool);
  const rawArgs = JSON.stringify(tool.args);
  tool.updateResult({ content: [{ type: 'text', text: 'WebSocket closed 1000' }], isError: true }, false);
  const rows = f.render(tool);
  assert.ok(await hasHostInk(rows, themes.theme, 'syntaxKeyword', text), 'Formation failure does not erase retained colors');
  assert.ok(plain(rows).join('\n').includes('[error: incomplete tool call]'));
  assert.equal(plain(rows).join('\n').includes('execution failed'), false);
  assert.equal(JSON.stringify(tool.args), rawArgs); assert.equal(tool.executionStarted, false); assert.equal(tool.argsComplete, false);
  assert.equal(f.calls[1]!.request.op, 'stream.close');
  const r = f.calls[1]!.request;
  f.calls[1]!.resolve({ v: PROTOCOL_VERSION, ticket: r.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: { kind: 'closed' } });
  await settled();
  const before = counts(f), builds = f.adapter.cacheStats().builds, styles = f.env.styleRequests.length;
  assert.ok(await hasHostInk(f.render(tool, 60), themes.theme, 'syntaxKeyword', text));
  assert.deepEqual(f.render(tool, 0), []); await settled(); assert.deepEqual(counts(f), before);
  assert.deepEqual(f.render(tool, 60), rows);
  const resumedBuilds = f.adapter.cacheStats().builds, requests = f.ui.requests;
  await settled();
  // A real pause resumes through the current source identity, not classifier work.
  assert.deepEqual(sourceCounts(f), before.filter((_v, index) => index !== 3));
  const resumeReads = counts(f)[3]! - before[3]!;
  assert.ok(resumeReads >= 0 && resumeReads <= 3, 'one useful resume has at most the existing three in-memory freshness checks');
  assert.equal(f.env.styleRequests.length, styles); assert.equal(f.adapter.cacheStats().builds, resumedBuilds); assert.equal(f.ui.requests, requests);
  const resumed = counts(f);
  for (const width of [24, 100]) {
    assert.ok(await hasHostInk(f.render(tool, width), themes.theme, 'syntaxKeyword', text)); await settled();
  }
  assert.deepEqual(counts(f), resumed); assert.equal(f.sources.stats().remoteLeases, 0);
  f.render(tool, 100); const warmBuilds = f.adapter.cacheStats().builds;
  for (let i = 0; i < 100; i++) f.render(tool, 100);
  await settled(); assert.deepEqual(counts(f), resumed); assert.equal(f.adapter.cacheStats().builds, warmBuilds);
  assert.ok(warmBuilds > builds, 'Only changed width rebuilt the display');
  f.ui.removeChild(tool); assert.equal(f.sources.stats().sourceRecords, 0); assert.equal(f.adapter.cacheStats().entries, 0);
  f.sources.dispose(); assert.equal(f.sources.stats().retention.retainedBytes, 0, 'root-owned Pi bindings release with the caller-owned root');
});

test('stream contract: formation, live execution, persisted execution and unknown failure labels use phase evidence', () => {
  const error = { content: [{ type: 'text', text: 'unchanged producer diagnostic' }], isError: true };
  const f = fixture(), forming = f.tool('bash', { command: 'echo unfinished' });
  forming.updateResult(error, false);
  assert.ok(plain(f.render(forming)).join('\n').includes('[error: incomplete tool call]'));
  const executing = f.tool('bash', { command: 'echo failed' }); executing.markExecutionStarted(); executing.updateResult(error, false);
  assert.ok(plain(f.render(executing)).join('\n').includes('[error: execution failed]'), 'positive execution evidence takes precedence over a default incomplete flag');
  const replay = f.tool('bash', { command: 'echo failed' }); replay.updateResult({ ...error, role: 'toolResult' }, false);
  assert.ok(plain(f.render(replay)).join('\n').includes('[error: execution failed]'), 'reconstructed SDK flags cannot overwrite a persisted execution result');
  const unknown = renderBashCard({ args: { command: 'echo unknown' }, expanded: false, isPartial: false, result: error }, undefined, 100, themes.theme);
  assert.ok(plain(unknown.rows).join('\n').includes('[error: tool call failed]'));
  assert.equal(JSON.stringify(forming.result), JSON.stringify(error)); assert.equal(JSON.stringify(executing.result), JSON.stringify(error));
});

test('stream contract: identical lifecycle callbacks are counted but not logged per callback', async () => {
  const records: { area: string; explanation: string; fields?: DiagnosticFields }[] = [];
  const f = fixture(false, false, { diagnostic: (_level, area, explanation, fields) => records.push({ area, explanation, fields }) });
  const tool = f.tool('bash', { command: 'echo same' }); tool.updateArgs({ command: 'echo same' }); f.render(tool); await settled();
  const length = records.length, before = counts(f), builds = f.adapter.cacheStats().builds;
  for (let i = 0; i < 100; i++) { tool.updateArgs({ command: 'echo same' }); f.render(tool); }
  await settled();
  assert.equal(records.length, length, 'unchanged source and phase add no lifecycle or decision records');
  assert.deepEqual(counts(f), before); assert.equal(f.adapter.cacheStats().builds, builds);
  f.adapter.logSnapshot();
  const summary = records.findLast(record => record.explanation.includes('Native lifecycle callback counters'));
  assert.ok(summary); assert.equal(summary.fields?.callbacks, 101); assert.equal(summary.fields?.phaseChanges, 1);
  tool.markExecutionStarted();
  assert.equal(records.filter(record => record.explanation.includes('Native tool phase changed')).length, 2);
});

test('stream contract: persisted execution error is a finite replay source, not abandoned argument formation', async () => {
  const f = fixture(true), text = 'echo saved failure', tool = f.tool('bash', { command: text });
  tool.updateResult({ role: 'toolResult', content: [{ type: 'text', text: 'saved diagnostic' }], isError: true }, false);
  f.render(tool); await settled();
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0]!.request.op, 'highlight');
  answer(f, 0, text, true); await settled();
  assert.equal(f.sources.stats().remoteLeases, 0); assert.equal(f.sources.stats().unsettledJobs, 0);
  assert.equal(f.sources.status(f.env.keys[0]!)?.exact, true);
  assert.ok(plain(f.render(tool)).join('\n').includes('[error: execution failed]'));
});

test('stream review F2: shell-file correction then provider recovery cannot paint display-only history as current coverage', async () => {
  const f = fixture(true), tool = written(f, 'if', 'a.sh');
  f.render(tool); await settled(); answer(f, 0, 'if', true); await settled(); f.render(tool);
  tool.updateArgs({ path: 'a.sh', content: 'zz' }); f.render(tool); await settled();
  assert.equal(f.calls.length, 2); f.env.generation = 2; f.adapter.syntaxMetadataChanged(); await settled();
  const rows = f.render(tool);
  assert.equal(await hasHostInk(rows, themes.theme, 'syntaxKeyword', 'zz'), false);
  assert.equal(f.env.pi.length, 0, 'unsettled native work still forbids duplicate Pi parsing');
  assert.ok(plain(rows).join('\n').includes('zz'), 'the complete latest shell-file text remains visible');
});

test('stream review F3: frozen semantic display survives zero width without thawing work', async () => {
  const f = fixture(true), text = 'echo retained', tool = f.tool('bash', { command: text });
  f.render(tool); await settled(); answer(f, 0, text, false, 0); await settled(); f.render(tool);
  tool.updateResult({ content: [{ type: 'text', text: 'interrupted' }], isError: true }, false); f.render(tool);
  const request = f.calls[1]!.request;
  f.calls[1]!.resolve({ v: PROTOCOL_VERSION, ticket: request.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: { kind: 'closed' } }); await settled();
  const before = counts(f), stamp = f.sources.displayStamp(f.env.keys[0]!), styles = f.env.styleRequests.length;
  const raw = JSON.stringify([tool.args, tool.result, tool.getRenderContext()]);
  assert.deepEqual(f.render(tool, 0), []); await settled(); assert.deepEqual(counts(f), before);
  assert.ok(await hasHostInk(f.render(tool, 60), themes.theme, 'syntaxKeyword', text));
  const builds = f.adapter.cacheStats().builds, requests = f.ui.requests;
  await settled();
  assert.deepEqual(sourceCounts(f), before.filter((_v, index) => index !== 3));
  const resumeReads = counts(f)[3]! - before[3]!;
  assert.ok(resumeReads >= 0 && resumeReads <= 3, 'one useful resume has at most the existing three in-memory freshness checks');
  assert.equal(f.env.styleRequests.length, styles); assert.equal(f.adapter.cacheStats().builds, builds); assert.equal(f.ui.requests, requests);
  const resumed = counts(f);
  for (const width of [24, 60, 100, 60]) assert.ok(await hasHostInk(f.render(tool, width), themes.theme, 'syntaxKeyword', text));
  for (let i = 0; i < 100; i++) f.render(tool, 60);
  await settled(); assert.deepEqual(counts(f), resumed);
  assert.equal(f.sources.displayStamp(f.env.keys[0]!), stamp); assert.equal(JSON.stringify([tool.args, tool.result, tool.getRenderContext()]), raw);
  assert.equal(f.sources.stats().remoteLeases, 0);
});

for (const beforeAttach of [false, true]) test(`host restored interrupted Bash classifies once without execution (${beforeAttach ? 'prebuilt' : 'attached then finalized'})`, async () => {
  const f = fixture(true), text = ": 'saved unfinished", args = { command: text };
  let tool: InstanceType<typeof ToolExecutionComponent>;
  if (beforeAttach) {
    tool = new ToolExecutionComponent('bash', 'restored-bash', args, undefined, undefined, f.ui, '/tmp');
    tool.updateResult({ content: [{ type: 'text', text: 'WebSocket closed 1000' }], isError: true }, false);
    f.ui.addChild(tool);
  } else {
    tool = f.tool('bash', args, undefined, true);
    tool.updateResult({ content: [{ type: 'text', text: 'WebSocket closed 1000' }], isError: true }, false);
  }
  const raw = JSON.stringify([tool.args, tool.result, tool.getRenderContext()]);
  const cold = f.render(tool); assert.ok(plain(cold).some(row => row.includes('[error: incomplete tool call]')));
  await settled(); assert.equal(f.calls.length, 1, 'one new-owner static coloring request, not resurrected live work');
  assert.equal(f.calls[0]!.request.op, 'highlight', 'the saved snapshot is finite, not complete Bash arguments');
  const submitted = (f.calls[0]!.request.sources as Record<string, unknown>[])[0]!;
  assert.equal(submitted.text, text);
  answer(f, 0, text); await settled();
  assert.ok(await hasHostInk(f.render(tool), themes.theme, 'syntaxKeyword', text));
  assert.equal(f.sources.stats().remoteLeases, 0);
  const before = counts(f);
  for (const width of [24, 60, 100, 60]) { f.render(tool, width); f.document(width); }
  for (let i = 0; i < 100; i++) f.render(tool);
  await settled(); assert.deepEqual(counts(f), before); assert.deepEqual(f.env.pi, []);
  assert.equal(JSON.stringify([tool.args, tool.result, tool.getRenderContext()]), raw);
  assert.equal(tool.argsComplete, false); assert.equal(tool.executionStarted, false);
});

test('host live formation abort before its first frame admits no static recoloring', async () => {
  const f = fixture(true), tool = f.tool('bash', { command: ": 'still live" });
  tool.updateResult({ content: [{ type: 'text', text: 'Operation aborted' }], isError: true }, false);
  f.render(tool); await settled(); assert.equal(f.calls.length, 0); assert.equal(f.env.observes, 0);
  for (const width of [60, 24, 100]) f.render(tool, width);
  await settled(); assert.equal(f.calls.length, 0); assert.deepEqual(f.env.pi, []);
});

test('host restored interrupted Bash waits for provider readiness once, never invokes Pi', async () => {
  const f = fixture(false), text = ": 'saved", tool = f.tool('bash', { command: text }, undefined, true);
  tool.updateResult({ content: [{ type: 'text', text: 'Operation aborted' }], isError: true }, false);
  const cold = f.render(tool); await settled(); assert.equal(f.calls.length, 0); assert.equal(f.env.pi.length, 0);
  f.env.ready = true; f.adapter.syntaxMetadataChanged(); await settled();
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0]!.request.op, 'highlight'); answer(f, 0, text); await settled();
  const warm = f.render(tool); assert.deepEqual(plain(warm), plain(cold)); assert.notDeepEqual(warm, cold);
  assert.equal(f.sources.stats().remoteLeases, 0); const before = counts(f);
  for (let i = 0; i < 100; i++) f.render(tool);
  await settled(); assert.deepEqual(counts(f), before); assert.deepEqual(f.env.pi, []);
});

for (const episode of ['startup', 'reconnection'] as const) test(`host online wait: both restored Bash cards color after late ${episode}`, async () => {
  const reconnecting = episode === 'reconnection';
  const dispatched: { source: string; provider: number }[] = [];
  const f = fixture(reconnecting, false, { diagnostic: (_level, _area, event, fields) => {
    if (event === 'Native job dispatched' && fields?.operation === 'highlight'
      && typeof fields.source === 'string' && typeof fields.provider === 'number') {
      dispatched.push({ source: fields.source, provider: fields.provider });
    }
  } });
  const firstText = ": 'saved unfinished", secondText = 'echo saved success';
  const first = f.tool('bash', { command: firstText }, undefined, true);
  first.updateResult({ content: [{ type: 'text', text: 'WebSocket closed 1000' }], isError: true }, false);
  const second = f.tool('bash', { command: secondText }, undefined, true);
  second.setArgsComplete(); second.updateResult({ content: [{ type: 'text', text: 'saved success' }], isError: false }, false);
  const raw = JSON.stringify([first.args, first.result, first.getRenderContext(), second.args, second.result, second.getRenderContext()]);
  const cold = [f.render(first), f.render(second)]; await settled();
  const requests = (start: number) => f.calls.slice(start).map(({ request }) => {
    assert.equal(request.op, 'highlight');
    const sources = request.sources as { text: string; source_version: number }[];
    assert.equal(sources.length, 1);
    return sources[0]!;
  });
  const byText = (start: number) => requests(start).map(({ text, source_version }) => [text, source_version] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  const initial = byText(0), keys = [...new Set(f.env.keys)];
  if (reconnecting) {
    assert.deepEqual(initial.map(([text]) => text).sort(), [firstText, secondText].sort(), 'both restored owners already have SOURCE on the ready route');
    assert.equal(keys.length, 2);
    assert.ok(keys.every(key => f.sources.status(key)?.availability === 'ready'));
    assert.equal(f.sources.stats().globalUnsettledJobs, 2);
    assert.deepEqual(new Set(dispatched.map(job => job.source)), new Set(keys));
    assert.deepEqual(dispatched.map(job => job.provider), [f.env.generation, f.env.generation]);
    const lost = f.env.generation;
    f.env.ready = false; f.adapter.syntaxMetadataChanged(); await settled();
    f.sources.ownedStopped(lost);
    for (const [index, { text }] of requests(0).entries()) answer(f, index, text);
    await settled();
    assert.equal(f.calls.length, 2, 'the lost route cannot accept a replacement SOURCE');
    assert.equal(f.sources.stats().globalUnsettledJobs, 0, 'old requests have settled');
    assert.ok(keys.every(key => {
      const status = f.sources.status(key);
      return status?.availability === 'initializing' && !status.exact;
    }), 'late replies from the lost route do not become current');
    assert.equal(f.env.styleRequests.length, 0);
    f.env.generation++;
  } else {
    assert.deepEqual(initial, [], 'startup has no previously ready route');
  }
  assert.deepEqual(f.env.pi, []);
  const beforeReady = f.calls.length;
  f.env.ready = true; f.adapter.syntaxMetadataChanged(); await settled();
  const resumed = byText(beforeReady);
  assert.deepEqual(resumed.map(([text]) => text).sort(), [firstText, secondText].sort(), 'non-last restored demand is not forgotten');
  const currentJobs = dispatched.slice(beforeReady);
  assert.deepEqual(currentJobs.map(job => job.provider), [f.env.generation, f.env.generation]);
  if (reconnecting) {
    assert.deepEqual(resumed, initial, 'the replacement executes the same retained source versions');
    assert.deepEqual(new Set(currentJobs.map(job => job.source)), new Set(keys));
    assert.notEqual(currentJobs[0]?.provider, dispatched[0]?.provider, 'both owners use the replacement route');
  }
  for (const [index, { text }] of requests(beforeReady).entries()) answer(f, beforeReady + index, text);
  await settled();
  assert.ok(currentJobs.every(({ source }) => f.sources.status(source)?.exact === true));
  const colored = [f.render(first), f.render(second)];
  assert.deepEqual(colored.map(plain), cold.map(plain));
  assert.ok(await hasHostInk(colored[0]!, themes.theme, 'syntaxKeyword', firstText));
  assert.ok(await hasHostInk(colored[1]!, themes.theme, 'syntaxKeyword', secondText));
  const before = counts(f), styleRequests = f.env.styleRequests.length;
  for (const width of [24, 60, 100, 60]) f.document(width);
  for (let i = 0; i < 100; i++) { f.render(first); f.render(second); }
  await settled(); assert.deepEqual(counts(f), before); assert.deepEqual(f.env.pi, []);
  assert.equal(f.env.styleRequests.length, styleRequests);
  assert.equal(JSON.stringify([first.args, first.result, first.getRenderContext(), second.args, second.result, second.getRenderContext()]), raw);
  assert.equal(first.argsComplete, false); assert.equal(first.executionStarted, false); assert.equal(f.sources.stats().remoteLeases, 0);
});

test('prepared host palette refresh is weakly guarded after restore and the external source root remains caller owned', async () => {
  const f = fixture(), tool = written(f, 'const callerOwned=1;');
  f.render(tool); await settled(); f.render(tool);
  const dispose = f.sources.dispose.bind(f.sources); let disposals = 0;
  f.sources.dispose = () => { disposals++; dispose(); };
  f.env.palette++; f.render(tool);
  f.adapter.restore(); f.env.poisonPi = true;
  await settled();
  assert.equal(disposals, 0, 'adapter restoration never disposes its supplied client root');
  assert.equal(f.sources.pi.capturePiSource('caller-after-restore', 1, 'const usable=2;', 'typescript'), true);
  assert.equal(f.adapter.active, false);
});

test('review F1: actual SDK refused FILE revision admits no native work until identical callback is accepted', async () => {
  const f = fixture(true), tool = written(f, 'SOURCE_A');
  f.render(tool); await settled(); answer(f, 0, 'SOURCE_A'); await settled(); f.render(tool);
  const budget = f.sources.geometryFunding()!.budget, stats = budget.stats(), bytes = stats.limit - stats.retainedBytes - stats.outstandingPeakBytes;
  const grant = budget.reserve(bytes)!; assert.ok(grant); const held = grant.consume(bytes); grant.close();
  const before = sourceCounts(f);
  try {
    tool.updateArgs({ path: 'a.ts', content: 'SOURCE_B' }); f.render(tool); await settled();
    assert.deepEqual(sourceCounts(f), before, 'unaccepted display may not observe, capture, classify or dispatch source work');
  } finally { held.release(); }
  assert.doesNotMatch(plain(f.render(tool)).join('\n'), /SOURCE_A/, 'released credit cannot revive the previous custom body');
  tool.updateArgs(tool.args); assert.match(plain(f.render(tool)).join('\n'), /SOURCE_B/); await settled();
  assert.equal(f.calls.length, 2); assert.equal((f.calls[1]!.request.sources as { text: string }[])[0]!.text, 'SOURCE_B');
  assert.equal(f.env.pi.length, 0, 'refusal/recovery never grants a duplicate Pi classifier');
  answer(f, 1, 'SOURCE_B'); await settled(); const warm = sourceCounts(f);
  tool.invalidate(); f.render(tool); await settled(); assert.deepEqual(sourceCounts(f), warm);
  f.ui.removeChild(tool); assert.equal(f.adapter.cacheStats().entries, 0);
  tool.invalidate(); assert.equal(f.adapter.cacheStats().entries, 0, 'detached callbacks cannot restore ownership');
});

function answerPausedHostStyle(f: ReturnType<typeof fixture>) {
  const held = f.styleCalls.at(-1)!; assert.ok(held);
  const q = held.request;
  held.resolve({ v: PROTOCOL_VERSION, ticket: q.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: {
    kind: 'styles', vocabulary: q.vocabulary, rules: fingerprintRules(q.rules),
    styles: [{ foreground: { kind: 'binding', slot: 1 }, background: { kind: 'inherit' }, attributes: 0, attribute_mask: 0 }],
    indices: q.contexts.map(() => 1) } });
}

for (const pause of ['zero-width', 'hidden'] as const)
  test(`C19 pause fix SDK host ${pause} prevents a pending common STYLE result from publishing until useful resumption`, async () => {
    const f = fixture(true), text = 'echo retained', tool = f.tool('bash', { command: text });
    f.env.holdStyles = true;
    f.render(tool); await settled(); answer(f, 0, text, false, 0); await settled();
    const key = f.env.keys[0]!, before = sourceCounts(f), beforeStamp = f.sources.displayStamp(key), beforeLeases = f.sources.stats().remoteLeases;
    assert.equal(f.styleCalls.length, 1); assert.equal(f.sources.stats().unsettledJobs, 1);
    if (pause === 'hidden') tool.hideComponent = true;
    assert.deepEqual(f.render(tool, pause === 'zero-width' ? 0 : 60), []);
    answerPausedHostStyle(f); await settled();
    assert.equal(f.sources.displayStamp(key), beforeStamp, 'STYLE settling while paused cannot publish a partial semantic replacement');
    assert.equal(f.sources.stats().unsettledJobs, 0);
    assert.equal(f.env.styleRequests.length, 1);
    tool.hideComponent = false; f.env.holdStyles = false;
    assert.ok(f.render(tool).length > 0, 'first useful frame admits the retained semantic result');
    await settled();
    assert.equal(f.env.styleRequests.length, 1, 'resumption reuses settled common STYLE');
    assert.ok(f.sources.displayBasis(key));
    assert.deepEqual(sourceCounts(f), before);
    assert.equal(f.sources.stats().remoteLeases, beforeLeases, 'visibility pause and resumption preserve the active Pi-owned lease');
    assert.equal(f.sources.stats().pendingCloses, 0);
  });

for (const kind of ['bash', 'write', 'edit'] as const) test(`host renderer transfer: ready ${kind} retains native paint and measured text without SOURCE or STYLE`, async () => {
  const f = fixture(true, false, {}, undefined, true);
   f.env.selected = { kind: 'theme', id: 'monokai', variant: 'dark' }; f.adapter.syntaxMetadataChanged();
  const tool = kind === 'write' ? written(f, 'const TRANSFER_MARK = 1;')
    : f.tool(kind, kind === 'bash' ? { command: 'echo TRANSFER_MARK' }
      : { path: 'transfer.ts', oldText: 'const TRANSFER_OLD = 1;', newText: 'const TRANSFER_NEW = 2;' });
  if (kind === 'bash') tool.setArgsComplete();
  if (kind !== 'write') tool.updateResult({ content: [{ type: 'text', text: 'done' }], isError: false,
    ...(kind === 'edit' ? { details: { diff: '-1 const TRANSFER_OLD = 1;\n+1 const TRANSFER_NEW = 2;' } } : {}) }, false);
  f.document(); await settled();
  const segments = kind === 'edit' ? 2 : 1;
  for (let i = 0; i < segments; i++) {
    assert.ok(f.calls[i]); answer(f, i, (f.calls[i]!.request.sources as { text: string }[])[0]!.text); await settled();
  }
  const expected = f.document(), before = sourceCounts(f), styles = f.env.styleRequests.length;
  const marker = kind === 'edit' ? 'TRANSFER_NEW' : 'TRANSFER_MARK';
  assert.ok(plain(expected).join('\n').includes(marker), 'owned palette card content is ready before moving');
  const counters = watchConsumer(f);
  try {
    for (let i = 0; i < 3; i++) {
      f.replaceRenderer();
      assert.deepEqual(f.document(), expected, 'the synchronous first transcript frame preserves exact ANSI');
      await settled();
      assert.deepEqual(f.document(), expected);
      assert.deepEqual(sourceCounts(f), before, 'moving unchanged owners must not observe or capture new sources');
      assert.equal(f.env.styleRequests.length, styles, 'the already-ready palette and styles survive the move');
    }
    const warm = counters.counts().slice(1); f.document(); f.document(); await settled();
    assert.deepEqual(counters.counts().slice(1), warm, 'subsequent warm frames do no further preparation');
  } finally { counters.restore(); }
});

test('host renderer transfer: a genuinely cleared root blocks already-queued work and releases held owners', async () => {
  const f = fixture(true, false, {}, undefined, true);
  const tool = written(f, 'const TRANSFER_CLEAR = 1;');
  f.render(tool); f.ui.clear(); await settled();
  assert.equal(f.calls.length, 0, 'the earlier queued pump cannot dispatch a detached source');
  assert.equal(f.env.styleRequests.length, 0);
  assert.equal(f.sources.stats().sourceRecords, 0); assert.equal(f.adapter.cacheStats().entries, 0);
  assert.equal(f.sources.stats().retention.entries, 0);
  tool.invalidate(); f.render(tool); await settled();
  assert.equal(f.sources.stats().sourceRecords, 0, 'detached invalidation must not recreate source records');
  assert.equal(f.adapter.cacheStats().entries, 0, 'rendering a detached owner must not memoize a new card layout');
});

test('host renderer transfer: restore before deferred root retirement releases everything and never resurrects it', async () => {
  const f = fixture(false, false, {}, undefined, true), tool = written(f, 'const TRANSFER_RESTORE = 1;');
  f.render(tool); await settled(); assert.equal(f.env.pi.length, 1);
  f.ui.clear(); f.adapter.restore();
  assert.equal(f.adapter.cacheStats().entries, 0); assert.equal(f.sources.stats().piSourceRecords, 0);
  const before = counts(f); await settled();
  assert.deepEqual(counts(f), before); assert.equal(f.sources.stats().retention.entries, 0);
  f.sources.dispose(); assert.equal(f.sources.stats().retention.retainedBytes, 0);
});

test('host renderer transfer: changed text is prepared instead of reusing the old semantic source demand', async () => {
  const f = fixture(true, false, {}, undefined, true), tool = written(f, 'const TRANSFER_BEFORE = 1;');
   f.env.selected = { kind: 'theme', id: 'nord', variant: 'light' }; f.adapter.syntaxMetadataChanged();
  f.document(); await settled(); answer(f, 0, 'const TRANSFER_BEFORE = 1;'); await settled(); f.document();
  f.ui.clear(); tool.updateArgs({ path: 'a.ts', content: 'const TRANSFER_AFTER = 2;' }); f.ui.addChild(tool);
  const pending = plain(f.document()).join('\n');
  assert.match(pending, /Preparing file preview/u, 'reattachment first shows the honest pending state');
  await settled();
  const current = plain(f.document()).join('\n');
  assert.ok(current.includes('TRANSFER_AFTER'), `reattached card must show changed source, got:\n${current}`);
  assert.equal(current.includes('TRANSFER_BEFORE'), false, `reattached card must not retain stale source, got:\n${current}`);
  await settled(); assert.equal(f.calls.length, 2);
  assert.equal((f.calls[1]!.request.sources as { text: string }[])[0]!.text, 'const TRANSFER_AFTER = 2;');
});

test('host renderer transfer: retiring an old subtree preserves a descendant already moved to the live root', async () => {
  const f = fixture(false, false, {}, undefined, true), a = written(f, 'const TRANSFER_A = 1;'), b = written(f, 'const TRANSFER_B = 2;');
  const branch = new Container(); f.ui.clear(); branch.addChild(a); branch.addChild(b); f.ui.addChild(branch);
  f.document(); await settled(); const before = f.render(a), key = f.env.capturedKeys[f.env.pi.indexOf('const TRANSFER_A = 1;')]!, calls = f.env.pi.length;
  f.ui.clear(); f.ui.addChild(a); await settled();
  assert.deepEqual(f.render(a), before); assert.equal(f.sources.stats().piSourceRecords, 1);
  assert.ok(f.sources.pi.borrowPiSource(key)); assert.equal(f.env.pi.length, calls);
  branch.removeChild(a); assert.deepEqual(f.render(a), before);
  f.ui.removeChild(a); assert.equal(f.sources.stats().piSourceRecords, 0, 'ordinary removal remains synchronous');
});

async function weakRendererClear(f: ReturnType<typeof fixture>) {
  const tool = written(f, 'const TRANSFER_GC = 1;'); f.render(tool); await settled();
  const original = globalThis.queueMicrotask, pending: (() => void)[] = [];
  globalThis.queueMicrotask = callback => pending.push(callback);
  try { f.ui.clear(); } finally { globalThis.queueMicrotask = original; }
  assert.equal(pending.length, 1, 'one pending retirement callback for the renderer clear');
  return { weak: new WeakRef(tool), pending };
}

test('host renderer transfer: pending retirement does not retain the removed first owner', async () => {
  assert.ok(global.gc, 'prepared GC execution is required');
  const f = fixture(false, false, {}, undefined, true), old = await weakRendererClear(f);
  let collected = false;
  for (let i = 0; i < 40; i++) { await settled(); global.gc!(); await settled(); if (!old.weak.deref()) { collected = true; break; } }
  assert.equal(collected, true, 'a live retirement callback must not keep source/card/owner data alive');
  for (const callback of old.pending) callback();
  await settled(); assert.equal(f.sources.stats().piSourceRecords, 0); assert.equal(f.adapter.cacheStats().entries, 0);
});

for (const interrupt of [true, false]) test(`syntax host: previously requested STYLE success after live interruption ${interrupt ? 'applies valid v4 colors' : '(control: live card publishes v4)'}`, async () => {
  const f = fixture(true), tool = f.tool('bash', { command: 'echo a' });
  f.render(tool); await settled(); answer(f, 0, 'echo a', false, 0); await settled();
  const initialRows = f.render(tool), initialCells = await hostCells(initialRows);
  const initialE = initialCells.flat().find(cell => cell.text === 'e')?.fg;
  assert.notEqual(initialE, undefined); assert.ok(await hasHostInk(initialRows, themes.theme, 'syntaxKeyword', 'echo a'), 'V1 ready display');
  const key = f.env.keys[0]!, v1 = f.sources.displayBasis(key)!;
  f.env.holdStyles = true;
  tool.updateArgs({ command: 'echo a b' }); f.render(tool); await settled();
  const append = f.calls[1]!, r = append.request; assert.equal(r.op, 'stream.append');
  append.resolve({ v: PROTOCOL_VERSION, ticket: r.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: {
    kind: 'source', vocabulary: description.vocabulary.fingerprint, sources: [{ key: r.key, generation: r.generation, source_version: r.source_version,
      revision: (r.base_revision as number) + 1, replace_from: 0, source_bytes: 8, committed_bytes: 0, complete: false, lease: 'lease',
      contexts: [[0, 1], [0, 2]], runs: [6, 1, 2, 2], counters: { committed_line_calls: 0, committed_line_bytes: 0, tail_calls: 1, tail_bytes: 8 } }] } });
  await settled(); assert.equal(f.styleCalls.length, 1, 'V2 STYLE dispatched and held');
  if (interrupt) {
    tool.updateResult({ content: [{ type: 'text', text: 'interrupted' }], isError: true }, false); f.render(tool); await settled();
    for (const call of f.calls.slice(2)) if (call.request.op === 'stream.close')
      call.resolve({ v: PROTOCOL_VERSION, ticket: call.request.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: { kind: 'closed' } });
    await settled();
  }
  f.env.holdStyles = false;
  const held = f.styleCalls[0]!; held.resolve(roundTwoStyleReply(held.request)); await settled();
  f.render(tool); await settled(); f.render(tool); await settled();
  const after = f.sources.displayBasis(key);
  assert.ok(after && after.version > v1.version, 'valid V2 colors publish both before and after interruption');
  let shown = ''; after.visit(text => { shown = text; }); assert.equal(shown, 'echo a b');
  const finalRows = f.render(tool), finalCells = await hostCells(finalRows);
  assert.ok(plain(finalRows).join('\n').includes('echo a b'));
  assert.ok(finalCells.some(row => row.some(cell => cell.text === 'e' && cell.fg === initialE)), 'the unchanged V1 expression keeps its prior published style');
  assert.ok(finalCells.some(row => row.some(cell => cell.text === 'b' && cell.fg === ((17 << 16) | (34 << 8) | 51))),
    'the new V2 expression receives its completed literal STYLE ink, including after interruption');
  if (interrupt) { const requests = f.calls.length; for (let i = 0; i < 5; i++) f.render(tool); await settled(); assert.equal(f.calls.length, requests, 'interruption never resumes SOURCE or lease work'); }
});

test('host native completion precedes delayed Bash prefix adoption; only adopted frames are warm', { timeout: 12000 }, async t => {
  let requested!: () => void, delivered!: () => void;
  const sourceRequested = new Promise<void>(resolve => { requested = resolve; });
  const notificationHeld = new Promise<void>(resolve => { delivered = resolve; });
  const f = fixture(true, false, { diagnostic: (_level, _area, explanation, fields) => {
    if (explanation === 'Native job dispatched' && fields?.operation === 'highlight') requested();
  } });
  const command = "printf 'USER_BASH_OUTPUT\\n'", tool = f.tool('bash', { command }, undefined, true);
  tool.setArgsComplete(); tool.updateResult({ content: [{ type: 'text', text: 'USER_BASH_OUTPUT' }], isError: false }, false);
  const observer = observeSyntaxLocalWork(), notify = f.sources.notifyChange;
  let release: (() => void) | undefined, held = false;
  t.mock.method(f.sources, 'notifyChange', function(this: SourceExecution, epoch: number) {
    // Retain one real presentation notification after native SOURCE/STYLE settle.
    if (!held && f.env.styleRequests.length > 0 && this.stats().globalUnsettledJobs === 0) {
      held = true; release = () => notify.call(this, epoch); delivered(); return;
    }
    return notify.call(this, epoch);
  });
  try {
    f.render(tool); await sourceRequested;
    assert.equal(f.calls.length, 1); answer(f, 0, command);
    await notificationHeld;
    assert.equal(f.sources.stats().globalUnsettledJobs, 0, 'the old backend-only readiness condition has completed');
    const early = observer.snapshot(), source = sourceCounts(f);
    assert.equal(early.prefixScalarReads, 0, 'the real local completion is still held');
    assert.ok(release); const resume = release; release = undefined; resume();
    const adopted = observer.snapshot();
    assert.equal(adopted.prefixScalarReads - early.prefixScalarReads, 2 * command.length,
      'one first proof reads both identical ASCII strings once, explaining a possible +54 after an early baseline');
    assert.ok(await hasHostInk(f.render(tool), themes.theme, 'syntaxKeyword', command));
    for (const width of [60, 100, 100]) f.document(width);
    assert.deepEqual(observer.snapshot(), adopted, 'actual width-only frames repeat no adopted prefix proof');
    assert.deepEqual(sourceCounts(f), source, 'adoption and warm frames admit no new source or Pi work');
    console.log(JSON.stringify({ delayedPrefixAdoption: { early, adopted, nativeJobs: 0, proofCalls: 1 } }));
  } finally { release?.(); observer.restore(); }
});

test('completion boundary: held native notification includes actual Bash prefix adoption', { timeout: 12000 }, async t => {
  let requested!: () => void, held!: () => void;
  const sourceRequested = new Promise<void>(resolve => { requested = resolve; });
  const notificationHeld = new Promise<void>(resolve => { held = resolve; });
  const f = fixture(true, false, { diagnostic: (_level, _area, explanation, fields) => {
    if (explanation === 'Native job dispatched' && fields?.operation === 'highlight') requested();
  } });
  const command = "printf 'SETTLED_BASH_OUTPUT\\n'", tool = f.tool('bash', { command }, undefined, true);
  tool.setArgsComplete(); tool.updateResult({ content: [{ type: 'text', text: 'SETTLED_BASH_OUTPUT' }], isError: false }, false);
  const observer = observeSyntaxLocalWork(text => text.includes('SETTLED_BASH_OUTPUT')), notify = f.sources.notifyChange;
  let release: (() => void) | undefined, retained = false, completed = false;
  t.mock.method(f.sources, 'notifyChange', function(this: SourceExecution, epoch: number) {
    if (!retained && f.env.styleRequests.length > 0 && this.stats().globalUnsettledJobs === 0) {
      retained = true; release = () => notify.call(this, epoch); held(); return;
    }
    return notify.call(this, epoch);
  });
  try {
    f.render(tool); await sourceRequested;
    const completion = f.sources.whenSettled();
    assert.equal(f.sources.whenSettled() === completion, true, 'one shared pending completion per owner');
    void completion.then(() => { completed = true; });
    answer(f, 0, command); await notificationHeld; await turn();
    assert.equal(f.sources.stats().globalUnsettledJobs, 0);
    assert.equal(observer.snapshot().prefixScalarReads, 0, 'application remains held after native settlement');
    assert.equal(completed, false, 'zero native jobs cannot acknowledge pending delivery');
    assert.ok(release); const resume = release; release = undefined; resume();
    assert.equal(await completion, true);
    assert.equal(observer.snapshot().prefixScalarReads, 2 * command.length, 'completion follows the actual first prefix proof');
    assert.ok(await hasHostInk(f.render(tool), themes.theme, 'syntaxKeyword', command));
    const warm = observer.snapshot(); f.document(100); f.document(60);
    assert.deepEqual(observer.snapshot(), warm);
  } finally { release?.(); observer.restore(); }
});

test('a retained detached Bash renders natively without disabling the live adapter', async () => {
  const f = fixture();
  const detached = f.tool('bash', { command: 'printf DETACHED_BASH_COMMAND' }, createBashToolDefinition('/tmp'));
  detached.setArgsComplete();
  detached.updateResult({ content: [{ type: 'text', text: 'DETACHED_BASH_RESULT' }], isError: false }, false);
  f.render(detached); await settled();
  const attachedRows = plain(f.render(detached)).join('\n');
  assert.equal(detached.hideComponent, false, 'the real completed Bash is visible');
  assert.ok(attachedRows.includes('DETACHED_BASH_COMMAND') && attachedRows.includes('┃'), 'the removed card is owned before removal');
  const sibling = written(f, 'const LIVE_SIBLING_AFTER_DETACH = 1;');
  sibling.setExpanded(true); f.render(sibling); await settled();
  assert.ok(plain(f.render(sibling)).some(row => row.startsWith(' ┃')), 'the sibling starts in owned presentation');
  const native = plain(nativeToolRender.call(detached, 60));
  f.ui.removeChild(detached); await settled();
  assert.equal(f.ui.children.includes(detached), false, 'the public Container removal detached this owner');
  const requests = f.ui.requests;
  assert.deepEqual(plain(f.render(detached)), native, 'the retained former component keeps its complete native rows');
  assert.equal(f.ui.requests, requests, 'a detached render requests no recovery or failure frame');
  assert.equal(f.adapter.reason, undefined, 'the cleanup boundary is not a compatibility failure');
  assert.equal(f.adapter.active, true, 'a legitimate detached render must not disable the adapter');
  const live = plain(f.render(sibling)).join('\n');
  assert.ok(live.includes('LIVE_SIBLING_AFTER_DETACH') && live.includes('┃'), 'the mounted sibling remains owned');
});
