import '../../../fixtures/test-guard.mjs';
import { hostCells, hasHostInk } from '../../../fixtures/terminal/host-cells.ts';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import { Box, Text } from '@earendil-works/pi-tui';
import { highlightCode, getLanguageFromPath, createBashToolDefinition, createEditToolDefinition, createReadToolDefinition, createWriteToolDefinition } from '@earendil-works/pi-coding-agent';
import { installTidyUi, type TidyUiController } from '../../../../src/index.ts';
import { resolvePublicFileToolDefinition } from '../../../fixtures/contracts/sdk-contract-support.ts';
import { SEMANTIC_PROTOCOL_VERSION as PROTOCOL_VERSION } from '../../../../src/occipital/wire/semantic-protocol.ts';
import { palettePreference } from '../../../fixtures/syntax/palettes/palette-preference.ts';
import { CardSources } from '../../../../src/syntax/cards.ts';
import { DeferredRenderer } from '../../../../src/host/pi/lazy-native-renderers.ts';
import { sampleOwnedPalette } from '../../../../src/themes/owned-palette.ts';
import { observeSyntaxLocalWork } from '../../../fixtures/syntax/syntax-local-work.ts';
import { CardLayout } from '../../../../src/rendering/card-layout.ts';
import { DataCharge } from '../../../../src/resources/data-budget.ts';
import { bashCardFixture as renderBashCard } from '../../../fixtures/presentation/prepared-card.ts';
import { fileCardFixture as renderFileCard } from '../../../fixtures/presentation/prepared-card.ts';
import * as fs from 'node:fs/promises';
import nodeFs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { nativeToolRender, themes, description, fixture, settled, plain, counts, sourceCounts, written, answer, roundTwoStyleReply, disposeHostFixtures } from './support/host-fixture.ts';

afterEach(disposeHostFixtures);

test('a user-only reminder still obtains its owned foreground when Pi stops before palette preparation', async () => {
  const { UserMessageComponent } = await import('../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/components/user-message.js');
  const f = fixture();
  f.env.selected = palettePreference('github-dark'); f.adapter.syntaxMetadataChanged();
  f.ui.addChild(new UserMessageComponent('<system-reminder>\nUSER_ONLY_REMINDER\n</system-reminder>'));
  f.document(); f.sources.suspend(); await turn();
  f.sources.resume(); f.document(); await turn();
  const rows = f.document(), plain = rows.map(stripVTControlCharacters), y = plain.findIndex(row => row.includes('USER_ONLY_REMINDER'));
  const rgb = JSON.parse(await fs.readFile(new URL('../../../../src/themes/palettes/github-dark.json', import.meta.url), 'utf8')).roles.reminder.foreground;
  assert.ok(y >= 0); assert.equal((await hostCells(rows))[y]![plain[y]!.indexOf('USER_ONLY_REMINDER')]!.fg, Number.parseInt(rgb.slice(1), 16));
  assert.equal(f.calls.length, 0); assert.equal(f.env.pi.length, 0);
});

test('changed palette metadata requests a frame for a Follow Pi user-only reminder but repeated metadata does not', async () => {
  const { UserMessageComponent } = await import('../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/components/user-message.js');
  const f = fixture(); f.ui.addChild(new UserMessageComponent('<system-reminder>\nUSER_ONLY_REMINDER\n</system-reminder>'));
  f.document(); await settled();
  const before = f.ui.requests;
  f.env.selected = palettePreference('github-dark'); f.adapter.syntaxMetadataChanged();
  assert.equal(f.ui.requests, before + 1, 'a change must wake an idle terminal without any tool card');
  f.adapter.syntaxMetadataChanged(); assert.equal(f.ui.requests, before + 1);
});

function observeLazyFileCallbacks(tool: object) {
  const calls = { call: 0, result: 0 };
  for (const [slot, field] of [['call', 'callRendererComponent'], ['result', 'resultRendererComponent']] as const) {
    const component = Reflect.get(tool, field);
    assert.ok(component instanceof DeferredRenderer, `current Pi ${slot} slot is the owned deferred stock wrapper`);
    assert.equal(typeof Reflect.get(component, 'invoke'), 'function', `current Pi ${slot} wrapper has a live stock callback`);
  }
  const materialize = DeferredRenderer.prototype.materialize;
  const observed = function(this: DeferredRenderer) {
    const slot = this === Reflect.get(tool, 'callRendererComponent') ? 'call'
      : this === Reflect.get(tool, 'resultRendererComponent') ? 'result' : undefined;
    if (slot && !Reflect.get(this, 'disposed') && !Reflect.get(this, 'component') && typeof Reflect.get(this, 'invoke') === 'function') calls[slot]++;
    return materialize.call(this);
  };
  DeferredRenderer.prototype.materialize = observed;
  return { calls, restore() { if (DeferredRenderer.prototype.materialize === observed) DeferredRenderer.prototype.materialize = materialize; } };
}

function paintFundingProbe(f: ReturnType<typeof fixture>, refusal: 'palette' | 'paint' = 'paint') {
  const originalFunding = f.sources.geometryFunding;
  const boundFunding = originalFunding.bind(f.sources);
  const originalRefresh = Reflect.get(CardSources.prototype, 'refreshPaint');
  const originalReconcile = Reflect.get(CardSources.prototype, 'reconcileSelection');
  assert.equal(typeof originalRefresh, 'function'); assert.equal(typeof originalReconcile, 'function');
  let paintDepth = 0, paletteDepth = 0, displayDepth = 0, stage: 'refused' | 'palette-only' | 'recovery' | 'allowed' = 'refused';
  let deniedPreparationBytes = 0, deniedLogicalBytes = 0;
  const originalUpdate = CardSources.prototype.updateDisplay;
  const observedUpdate = function(this: CardSources<object>, ...args: Parameters<typeof originalUpdate>) {
    displayDepth++; try { return originalUpdate.apply(this, args); } finally { displayDepth--; }
  };
  CardSources.prototype.updateDisplay = observedUpdate;
  f.sources.geometryFunding = group => {
    const available = boundFunding(group);
    if (!available) return undefined;
    return { budget: available.budget, grant(bytes: number) {
      if ((stage === 'recovery' || stage === 'palette-only') && displayDepth > 0 && paintDepth === 0 && paletteDepth === 0) { deniedLogicalBytes += bytes; return undefined; }
      if (stage === 'palette-only' && paintDepth > 0 && bytes > 16 * 1024
        || stage === 'refused' && (refusal === 'palette' ? paletteDepth > 0 : paintDepth > 0 && bytes > 16 * 1024)) {
        deniedPreparationBytes += bytes; return undefined;
      }
      return available.grant(bytes);
    } };
  };
  const observedRefresh = function(this: CardSources<object>, ...args: unknown[]) {
    paintDepth++;
    try { return Reflect.apply(originalRefresh, this, args); } finally { paintDepth--; }
  };
  const observedReconcile = function(this: CardSources<object>, ...args: unknown[]) {
    paletteDepth++;
    try { return Reflect.apply(originalReconcile, this, args); } finally { paletteDepth--; }
  };
  Reflect.set(CardSources.prototype, 'refreshPaint', observedRefresh);
  Reflect.set(CardSources.prototype, 'reconcileSelection', observedReconcile);
  return {
    paletteOnly() { stage = 'palette-only'; }, recover() { stage = 'recovery'; }, allow() { stage = 'allowed'; },
    snapshot() { return { deniedPreparationBytes, deniedLogicalBytes }; },
    restore() {
      if (Reflect.get(CardSources.prototype, 'refreshPaint') === observedRefresh) Reflect.set(CardSources.prototype, 'refreshPaint', originalRefresh);
      if (Reflect.get(CardSources.prototype, 'reconcileSelection') === observedReconcile) Reflect.set(CardSources.prototype, 'reconcileSelection', originalReconcile);
      if (CardSources.prototype.updateDisplay === observedUpdate) CardSources.prototype.updateDisplay = originalUpdate;
      f.sources.geometryFunding = originalFunding;
    },
  };
}

function fileCardOracle<T extends object>(tool: T, ...args: Parameters<typeof renderFileCard> extends [unknown, ...infer Rest] ? Rest : never) {
  const copy = Object.assign(Object.create(Object.getPrototypeOf(tool)), tool);
  return renderFileCard(copy, ...args);
}

function fault(f: ReturnType<typeof fixture>, index: number) {
  const call = f.calls[index]!;
  call.resolve({ v: PROTOCOL_VERSION, ticket: call.request.ticket, instance: 'daemon', assets: 'assets', status: 'error', error: { code: 'busy', execution: 'not_started' } });
}

function revealClick(tool: ReturnType<ReturnType<typeof fixture>['tool']>, rows: readonly string[], width = 80) {
  const y = rows[0] === '' ? 1 : 0;
  return tool.handleMouse({ type: 'click', button: 'left', x: 5, y, screenX: 5, screenY: y, width, height: rows.length });
}

function answerRevealSources(f: ReturnType<typeof fixture>, start: number) {
  for (let index = start; index < f.calls.length; index++) {
    const request = f.calls[index]!.request as { sources: { text: string }[] };
    answer(f, index, request.sources[0]!.text);
  }
}

test('file reveal: live Write stays compact until current native styles without painting a neutral body', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(true);
  f.adapter.beginFileTurn();
  const text = Array.from({ length: 20 }, (_, row) => `const reveal_row_${row} = ${row};`).join('\n');
  const tool = f.tool('write', { path: 'reveal.ts', content: text });
  f.render(tool, 80);
  f.adapter.completeFileCall(tool.toolCallId);
  tool.updateResult({ content: [{ type: 'text', text: 'saved' }], isError: false }, false);
  f.env.holdStyles = true;
  const builds = f.adapter.cacheStats().cards.builds;
  const held = f.render(tool, 80);
  await settled();
  assert.equal(f.calls.length, 1, 'SOURCE starts while the summary is held');
  assert.doesNotMatch(plain(held).join('\n'), /reveal_row_|Preparing/u);
  assert.equal(held.length, 1);
  answerRevealSources(f, 0);
  await settled();
  assert.equal(f.styleCalls.length, 1);
  assert.deepEqual(f.render(tool, 80), held, 'SOURCE alone must not expose neutral rows');
  assert.equal(f.adapter.cacheStats().cards.builds, builds);
  const style = f.styleCalls[0]!;
  style.resolve(roundTwoStyleReply(style.request)); await settled();
  const shown = f.render(tool, 80).join('\n');
  assert.match(shown, /reveal_row_19/u);
  assert.match(shown, /\x1b\[38;2;17;34;51m/u);
  assert.equal(f.adapter.cacheStats().cards.builds, builds + 1);
  assert.equal(f.calls.length, 1);
});

test('file reveal: a live Edit does not publish either side before the complete diff is styled', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(true);
  f.adapter.beginFileTurn();
  const tool = f.tool('edit', { path: 'paired.ts', oldText: 'const REMOVE_REVEAL = 1;', newText: 'const ADD_REVEAL = 2;' });
  f.render(tool, 121);
  f.adapter.completeFileCall(tool.toolCallId);
  tool.updateResult({ content: [{ type: 'text', text: 'saved' }], isError: false,
    details: { diff: '-1 const REMOVE_REVEAL = 1;\n+1 const ADD_REVEAL = 2;' } }, false);
  const summary = f.render(tool, 121);
  await settled(); assert.equal(f.calls.length, 2);
  const first = f.calls[0]!.request as { sources: { text: string }[] };
  answer(f, 0, first.sources[0]!.text); await settled();
  assert.deepEqual(f.render(tool, 121), summary);
  assert.doesNotMatch(plain(summary).join('\n'), /REMOVE_REVEAL|ADD_REVEAL/u);
  answerRevealSources(f, 1); await settled();
  const ready = f.render(tool, 121).join('\n');
  assert.match(ready, /REMOVE_REVEAL.*ADD_REVEAL/u);
  assert.equal(f.adapter.cacheStats().cards.builds, 1);
});

test('file reveal: live expanded Read goes from summary to styled text; restore does not wait', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(true);
  const definition = createReadToolDefinition('/tmp');
  const live = f.tool('read', { path: 'live-read.ts' }, definition);
  const result = { content: [{ type: 'text' as const, text: 'const read_body = true;' }], isError: false };
  live.markExecutionStarted(); live.setExpanded(true); f.render(live, 80);
  live.updateResult(result, false);
  assert.doesNotMatch(plain(f.render(live, 80)).join('\n'), /read_body|Preparing/u);
  await settled(); assert.equal(f.calls.length, 1);
  answerRevealSources(f, 0); await settled();
  assert.match(plain(f.render(live, 80)).join('\n'), /read_body/u);
  const saved = f.tool('read', { path: 'saved-read.ts' }, definition, true);
  saved.updateResult(result, false); saved.setExpanded(true); await settled();
  assert.match(plain(f.render(saved, 80)).join('\n'), /read_body/u);
});

test('file reveal: a Read click keeps its normal summary through 149 ms and exposes current text at 150 ms', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(true), tool = f.tool('read', { path: 'reveal-read.ts' }, createReadToolDefinition('/tmp'));
  tool.updateResult({ content: [{ type: 'text', text: 'const visible_after_deadline = true;' }], isError: false }, false);
  const compact = f.render(tool, 80);
  assert.equal(revealClick(tool, compact)?.handled, true);
  assert.deepEqual(f.render(tool, 80), compact);
  await settled();
  assert.equal(f.calls.length, 1, 'waiting does not delay native preparation');
  t.mock.timers.tick(149);
  assert.deepEqual(f.render(tool, 80), compact);
  const requests = f.ui.requests;
  t.mock.timers.tick(1);
  assert.equal(f.ui.requests, requests + 1, 'expiry requests a frame without user input');
  assert.match(plain(f.render(tool, 80)).join('\n'), /visible_after_deadline/u);
  answerRevealSources(f, 0); await settled();
  assert.equal(f.calls.length, 1, 'expiry does not cancel or restart work');
});

test('file reveal: Native Off wakes the first live view even before any useful source visit', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(true);
  f.adapter.beginFileTurn();
  const tool = f.tool('write', { path: 'disable-reveal.ts', content: 'const reveal_after_disable = true;' });
  f.render(tool, 80);
  f.adapter.completeFileCall(tool.toolCallId);
  tool.updateResult({ content: [{ type: 'text', text: 'saved' }], isError: false }, false);
  const requests = f.ui.requests;
  f.env.enabled = false;
  f.sources.setEnabled(false);
  f.adapter.syntaxMetadataChanged();
  await settled();
  assert.ok(f.ui.requests > requests, 'the preference transition itself schedules release');
  assert.match(plain(f.render(tool, 80)).join('\n'), /reveal_after_disable/u);
  assert.equal(f.calls.length, 0);
});

test('file reveal: a color-mode change does not reuse the old paid predecessor rows', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(true);
  f.env.terminalMode = 'truecolor';
  const tool = written(f, Array.from({ length: 24 }, (_, row) => `const mode_row_${row} = ${row};`).join('\n'));
  f.render(tool, 80); await settled();
  answerRevealSources(f, 0); await settled();
  const preview = f.render(tool, 80);
  assert.equal(revealClick(tool, preview)?.handled, true);
  assert.deepEqual(f.render(tool, 80), preview);
  f.env.terminalMode = '256color';
  assert.match(plain(f.render(tool, 80)).join('\n'), /mode_row_23/u, 'obsolete terminal color mode cannot keep the hold alive');
});

test('file reveal: a Write click keeps the prior funded rows in both directions and accepts a second click', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(true);
  const text = Array.from({ length: 24 }, (_, row) => `const switch_row_${row} = ${row};`).join('\n');
  const tool = written(f, text, 'switch.ts');
  f.render(tool, 80); await settled();
  answerRevealSources(f, 0); await settled();
  const preview = f.render(tool, 80);
  assert.doesNotMatch(plain(preview).join('\n'), /switch_row_23/u);
  assert.equal(revealClick(tool, preview)?.handled, true);
  assert.deepEqual(f.render(tool, 80), preview, 'opening keeps exactly the published preview');
  await settled();
  assert.equal(f.calls.length, 2);
  t.mock.timers.tick(150);
  const full = f.render(tool, 80);
  assert.match(plain(full).join('\n'), /switch_row_23/u);
  assert.equal(revealClick(tool, full)?.handled, true);
  assert.deepEqual(f.render(tool, 80), full, 'closing keeps the published full view for the same bounded wait');
  t.mock.timers.tick(149);
  assert.equal(revealClick(tool, full)?.handled, true, 'second click uses the still-displayed hit area');
  const requests = f.ui.requests;
  t.mock.timers.tick(1);
  assert.equal(f.ui.requests, requests + 1, 'reversal does not restart the original deadline');
  assert.match(plain(f.render(tool, 80)).join('\n'), /switch_row_23/u, 'late work cannot reopen the cancelled switch');
});

test('host cold file is exact plain then public Pi colors; warmed render/width/padding/output events do zero work', async () => {
  const f = fixture(), tool = written(f, 'const n = 1;\n\t// comment');
  tool.setExpanded(true);
  const result = JSON.stringify(tool.result), args = JSON.stringify(tool.args);
  const cold = f.render(tool);
  const expectedCold = fileCardOracle(tool, '/tmp', 60, themes.theme)!;
  assert.deepEqual(plain(cold), plain(expectedCold.rows));
  assert.deepEqual(f.env.pi, []); await settled();
  assert.deepEqual(f.env.pi, ['const n = 1;\n\t// comment']);
  const warm = f.render(tool);
  assert.deepEqual(plain(warm), plain(cold)); assert.notDeepEqual(warm, cold);
  const before = counts(f);
  for (const width of [60, 121, 24]) { f.env.padding = width === 24 ? 0 : 1; f.render(tool, width); }
  f.document(); f.document();
  tool.invalidate(); f.render(tool, 60); tool.updateResult({ ...tool.result, content: [{ type: 'text', text: 'stdout-only' }] }, false); f.render(tool);
  await settled(); assert.deepEqual(counts(f), before);
  assert.equal(JSON.stringify(tool.args), args); assert.equal(result, JSON.stringify({ content: [{ type: 'text', text: 'saved' }], isError: false }));
});

test('a refused Bash replacement shows current compact arguments, not stale prepared rows', async () => {
  const f = fixture(true), previous = "printf 'BASH_OLD_COMMAND'", latest = "printf 'BASH_NEW_COMMAND'";
  const tool = f.tool('bash', { command: previous }, createBashToolDefinition('/tmp'));
  tool.setArgsComplete();
  tool.updateResult({ content: [{ type: 'text', text: 'BASH_OLD_OUTPUT' }], isError: false }, false);
  f.render(tool); await settled();
  assert.equal(f.calls.length, 1, 'the initial command is admitted once'); answer(f, 0, previous); await settled();
  const originalVisit = CardSources.prototype.visit; let acceptedPriorDisplays = 0;
  CardSources.prototype.visit = function (owner, consume) {
    return originalVisit.call(this, owner, (display, paint) => { if (display.kind === 'bash') acceptedPriorDisplays++; consume(display, paint); });
  };
  let warm: string[];
  try { warm = f.render(tool); } finally { CardSources.prototype.visit = originalVisit; }
  assert.ok(acceptedPriorDisplays > 0, 'the prior prepared display has a ready paint accepted by CardSources.visit before replacement');
  assert.ok(plain(warm).join('\n').includes(previous) && plain(warm).join('\n').includes('BASH_OLD_OUTPUT'), `the admitted display contains its old current command and result: ${plain(warm).join(' | ')}`);
  const funding = f.sources.geometryFunding;
  let denied = 0;
  f.sources.geometryFunding = () => { denied++; return undefined; };
  try {
    tool.updateArgs({ command: latest });
    tool.updateResult({ content: [{ type: 'text', text: 'BASH_NEW_OUTPUT' }], isError: false }, false);
  } finally { f.sources.geometryFunding = funding; }
  assert.ok(denied > 0, 'the replacement attempt reaches the real geometry-funding boundary and is refused');
  assert.ok(f.sources.geometryFunding(), 'the old retained display would remain fundable to a stale borrower');
  const current = plain(f.render(tool)).join('\n');
  assert.match(current, /⚙ bash/u);
  assert.ok(current.includes('BASH_NEW_COMMAND'), `compact fallback shows latest Bash arguments: ${current}`);
  assert.ok(!current.includes('BASH_OLD_COMMAND') && !current.includes('BASH_OLD_OUTPUT'), `stale prepared rows must not replace current output: ${current}`);
  assert.equal(tool.result.content[0].text, 'BASH_NEW_OUTPUT', 'compact presentation preserves the full current saved result');
  tool.updateArgs({ ...tool.args });
  const recovered = plain(f.render(tool)).join('\n');
  assert.ok(recovered.includes('┃') && recovered.includes('BASH_NEW_COMMAND') && recovered.includes('BASH_NEW_OUTPUT'), 'ordinary input preparation restores the complete latest card');
});

for (const refusal of ['palette', 'paint'] as const) test(`accepted read source with refused first ${refusal} stays bounded and recovers without stock callbacks`, async () => {
  const f = fixture(false, false, {}, undefined, false, true);
  f.env.enabled = false; await f.sources.setEnabled(false);
  f.env.selected = { kind: 'theme', id: 'gruvbox', variant: 'dark' }; f.adapter.syntaxMetadataChanged(); await settled();
  const marker = 'F2_PAINT_REFUSAL_READ_SOURCE', resultText = `const ${marker} = 1;`;
  const work = observeSyntaxLocalWork(text => text.includes(marker)), probe = paintFundingProbe(f, refusal);
  const updateDisplay = CardSources.prototype.updateDisplay;
  let acceptedFullInputs = 0, denyLayout = false, target: object | undefined;
  let basis: { revision: number; display: unknown; charge: unknown } | undefined;
  const geometryFunding = f.sources.geometryFunding;
  f.sources.geometryFunding = group => {
    const funding = geometryFunding.call(f.sources, group);
    return funding && { budget: funding.budget, grant: bytes => denyLayout && f.env.depth > 0 ? undefined : funding.grant(bytes) };
  };
  CardSources.prototype.updateDisplay = function (owner, input) {
    const accepted = updateDisplay.call(this, owner, input);
    if (accepted && owner === target && input.kind === 'file' && input.viewMode === 'full') {
      acceptedFullInputs++;
      const current = (Reflect.get(this, 'states') as WeakMap<object, { display: unknown; ticket?: { descriptorCharge?: DataCharge } }>).get(owner)!;
      const charge = current.ticket?.descriptorCharge;
      assert.ok(charge instanceof DataCharge && charge.bytes > 0, 'the logical display has a real accepted descriptor charge');
      if (!basis) basis = { revision: input.revision, display: current.display, charge };
      else {
        assert.equal(input.revision, basis.revision, 'paint retry keeps its accepted input revision');
        assert.equal(current.display === basis.display, true, 'paint retry retains the exact logical display');
        assert.equal(charge === basis.charge, true, 'paint retry retains the logical charge');
      }
    }
    return accepted;
  };
  let native: ReturnType<typeof observeLazyFileCallbacks> | undefined;
  try {
    const tool = f.tool('read', { path: 'paint-retry.txt' }, createReadToolDefinition('/tmp')); target = tool;
    tool.updateResult({ content: [{ type: 'text', text: resultText }], isError: false }, false);
    const beforeRefusalRequests = f.ui.requests;
    tool.setExpanded(true); await settled();
    native = observeLazyFileCallbacks(tool);
    const refused = plain(f.render(tool, 60)).join('\n'); await settled();
    const stableRequests = f.ui.requests;
    const sourceWork = () => ({ ...work.snapshot(), requests: f.calls.length, pi: f.env.pi.length, observes: f.env.observes, styles: f.env.styleRequests.length });
    const stableWork = sourceWork();
    assert.equal(f.ui.requests, beforeRefusalRequests + 1, 'the first actual refusal requests one status frame');
    assert.ok(acceptedFullInputs > 0, 'the logical saved read was accepted despite refusal');
    assert.ok(probe.snapshot().deniedPreparationBytes > 0, `the actual ${refusal} grant was denied`);
    assert.match(refused, /unavailable within the current\s+preparation\s+or\s+paint\s+budget/u);
    assert.ok(!refused.includes(marker), 'unpainted text is not exposed through a plain fallback');
    assert.deepEqual(native.calls, { call: 0, result: 0 });
    for (let i = 0; i < 3; i++) { f.render(tool, 60); await settled(); }
    assert.equal(f.ui.requests, stableRequests, 'unchanged refusal cannot create a frame loop');
    assert.deepEqual(sourceWork(), stableWork, 'repeated refusal does no source or measurement work');

    if (refusal === 'palette') {
      probe.paletteOnly(); f.render(tool, 60); await settled();
      assert.match(plain(f.render(tool, 60)).join('\n'), /unavailable within the current\s+preparation\s+or\s+paint\s+budget/u);
      assert.equal(f.ui.requests, stableRequests, 'palette-only recovery does not announce usable paint');
      assert.deepEqual(sourceWork(), stableWork, 'partially recovered paint preserves source work');
    }
    probe.recover(); denyLayout = true;
    f.render(tool, 60); await settled();
    assert.equal(f.ui.requests, stableRequests + 1, 'first usable paint requests one recovery frame');
    const geometryRefused = plain(f.render(tool, 60)).join('\n'); await settled();
    assert.match(geometryRefused, /unavailable within the current\s+preparation or geometry budget/u);
    for (let i = 0; i < 3; i++) { f.render(tool, 60); await settled(); }
    assert.equal(f.ui.requests, stableRequests + 1, 'continued geometry refusal does not rearm the refusal notification');
    denyLayout = false;
    const recovered = plain(f.render(tool, 60)).join('\n'); await settled();
    assert.ok(recovered.includes(resultText), `same expanded read recovers from saved data: ${recovered}`);
    assert.equal(probe.snapshot().deniedLogicalBytes, 0, 'recovery requests no duplicate logical construction grant');
    assert.deepEqual(sourceWork(), stableWork, 'recovery does not remeasure or request source/style work');
    assert.deepEqual(native.calls, { call: 0, result: 0 });

    const stock = fixture(false, false, { cards: ['read'] });
    const stockTool = stock.tool('read', { path: 'paint-retry.txt' }, createReadToolDefinition('/tmp'));
    stockTool.updateResult({ content: [{ type: 'text', text: resultText }], isError: false }, false); stockTool.setExpanded(true); await settled();
    const positive = observeLazyFileCallbacks(stockTool);
    try {
      stock.render(stockTool, 60);
      assert.ok(positive.calls.call > 0 && positive.calls.result > 0, 'native control invokes both current stock callbacks');
    } finally { positive.restore(); stock.adapter.restore(); }
  } finally {
    denyLayout = false; probe.allow();
    CardSources.prototype.updateDisplay = updateDisplay;
    probe.restore(); native?.restore(); work.restore();
  }
});

test('a read replacement during paint refusal recovers the latest saved result', async () => {
  const f = fixture(false, false, {}, undefined, false, true);
  f.env.enabled = false; await f.sources.setEnabled(false);
  f.env.selected = { kind: 'theme', id: 'gruvbox', variant: 'dark' }; f.adapter.syntaxMetadataChanged(); await settled();
  const previous = 'const READ_BEFORE_PAINT_REFUSAL = 1;', latest = 'const READ_REPLACED_DURING_REFUSAL = 2;';
  const probe = paintFundingProbe(f, 'paint'), updateDisplay = CardSources.prototype.updateDisplay;
  let target: object | undefined, acceptedInputs = 0;
  CardSources.prototype.updateDisplay = function (owner, input) {
    const accepted = updateDisplay.call(this, owner, input);
    if (accepted && owner === target && input.kind === 'file') acceptedInputs++;
    return accepted;
  };
  let native: ReturnType<typeof observeLazyFileCallbacks> | undefined;
  try {
    const tool = f.tool('read', { path: 'paint-replacement.txt' }, createReadToolDefinition('/tmp')); target = tool;
    tool.updateResult({ content: [{ type: 'text', text: previous }], isError: false }, false);
    tool.setExpanded(true); await settled();
    native = observeLazyFileCallbacks(tool);
    const refused = plain(f.render(tool, 60)).join('\n'); await settled();
    assert.ok(acceptedInputs > 0, 'the first saved input was logically accepted');
    assert.ok(probe.snapshot().deniedPreparationBytes > 0, 'actual compiled paint funding was refused');
    assert.match(refused, /unavailable within the current\s+preparation\s+or\s+paint\s+budget/u);
    const beforeReplacement = acceptedInputs;
    const replacement = { content: [{ type: 'text' as const, text: latest }], isError: false };
    tool.updateResult(replacement, false);
    const savedReplacement = tool.result;
    f.render(tool, 60); await settled();
    assert.ok(acceptedInputs > beforeReplacement, 'the replacement reaches real logical admission while paint is refused');
    assert.match(plain(f.render(tool, 60)).join('\n'), /unavailable within the current\s+preparation\s+or\s+paint\s+budget/u);
    probe.recover(); f.render(tool, 60); await settled();
    const recovered = plain(f.render(tool, 60)).join('\n');
    assert.ok(recovered.includes(latest), `recovery must show the current saved result: ${recovered}`);
    assert.ok(!recovered.includes(previous), 'the obsolete accepted input must not reappear');
    assert.equal(tool.expanded, true, 'replacement and recovery do not toggle expansion');
    assert.equal(tool.result === savedReplacement, true, 'recovery does not replace the host result');
    assert.deepEqual(tool.result?.content, replacement.content, 'the saved replacement text remains exact');
    assert.equal(probe.snapshot().deniedLogicalBytes, 0, 'paint recovery does not construct the accepted replacement again');
    assert.deepEqual(native.calls, { call: 0, result: 0 });
    probe.allow();
    const stockRows = plain(nativeToolRender.call(tool, 60)).join('\n');
    assert.ok(stockRows.includes(latest), 'the same current generation has a real native saved-result positive');
    assert.ok(native.calls.call > 0 && native.calls.result > 0, 'both replacement-generation stock callbacks are observable');
  } finally {
    probe.allow(); CardSources.prototype.updateDisplay = updateDisplay;
    probe.restore(); native?.restore();
  }
});

test('host completed Follow Pi Bash card keeps its custom presentation after native Off', async () => {
  const f = fixture(true), tool = f.tool('bash', { command: 'x' }); tool.setArgsComplete();
  f.render(tool); await settled(); assert.equal(f.calls.length, 1);
  answer(f, 0, 'x'); await settled();
  assert.ok(await hasHostInk(f.render(tool), themes.theme, 'syntaxKeyword', 'x'), 'native classification was displayed');
  f.env.enabled = false; f.sources.setEnabled(false); f.adapter.syntaxMetadataChanged(); await settled();
  const rows = f.render(tool);
  assert.deepEqual(plain(rows), plain(renderBashCard(tool, undefined, 60, themes.theme).rows), 'Off removes classification, not the custom Bash card');
  assert.equal(await hasHostInk(rows, themes.theme, 'syntaxKeyword', 'x'), false);
  assert.equal(f.env.pi.length, 0);
});

for (const extra of [true, false]) test(`host frozen Bash recolors its retained display ${extra ? 'when a newer parsed context never published' : '(control: no newer context)'}`, async () => {
  const f = fixture(true), tool = f.tool('bash', { command: 'echo a' });
  f.render(tool); await settled(); answer(f, 0, 'echo a', false, 0); await settled();
  assert.ok(await hasHostInk(f.render(tool), themes.theme, 'syntaxKeyword', 'echo a'), 'V1 ready display');
  const key = f.env.keys[0]!;
  // V2 parses one additional context whose STYLE remains unpublished.
  f.env.holdStyles = true;
  tool.updateArgs({ command: 'echo a b' }); f.render(tool); await settled();
  const append = f.calls[1]!, r = append.request; assert.equal(r.op, 'stream.append');
  append.resolve({ v: PROTOCOL_VERSION, ticket: r.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: {
    kind: 'source', vocabulary: description.vocabulary.fingerprint, sources: [{ key: r.key, generation: r.generation, source_version: r.source_version,
      revision: (r.base_revision as number) + 1, replace_from: 0, source_bytes: 8, committed_bytes: 0, complete: false, lease: 'lease',
      contexts: extra ? [[0, 1], [0, 2]] : [[0, 1]], runs: extra ? [6, 1, 2, 2] : [8, 1], counters: { committed_line_calls: 0, committed_line_bytes: 0, tail_calls: 1, tail_bytes: 8 } }] } });
  await settled(); assert.equal(f.styleCalls.length, extra ? 1 : 0, 'only a new V2 context needs held STYLE');
  // Live interruption freezes the retained V1 display.
  tool.updateResult({ content: [{ type: 'text', text: 'interrupted' }], isError: true }, false); f.render(tool); await settled();
  for (const call of f.calls.slice(2)) if (call.request.op === 'stream.close')
    call.resolve({ v: PROTOCOL_VERSION, ticket: call.request.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: { kind: 'closed' } });
  await settled();
  const sources = f.calls.length, styleRequests = f.env.styleRequests.length;
  f.env.holdStyles = false;
  f.env.selected = { kind: 'theme', id: 'gruvbox', variant: 'dark' }; f.adapter.syntaxMetadataChanged(); await settled();
  f.render(tool); await settled(); f.render(tool); await settled();
  assert.equal(f.calls.length, sources, 'recoloring frozen scopes needs no SOURCE');
  assert.equal(f.env.styleRequests.length, styleRequests, 'palette changes do not dispatch another generic STYLE request');
  assert.equal(f.sources.displayBasis(key)?.palette, 'theme:gruvbox-dark:owned-palette-v5:gruvbox-dark:truecolor', 'frozen display publishes the selected palette identity');
});

for (const occupied of [true, false]) test(`host rollback to a cached owned palette ${occupied ? 'does not wait for both occupied DATA credits' : '(control: free credits)'}`, async () => {
  const f = fixture(true), first = { id: 'gruvbox-dark' }, second = { id: 'nord-dark' };
  const select = async (theme: typeof first) => { f.env.selected = palettePreference(theme.id); f.adapter.syntaxMetadataChanged(); await settled(); };
  await select(first);
  const tool = written(f, 'const rollback = 1;'); f.render(tool); await settled();
  answer(f, 0, 'const rollback = 1;'); await settled(); f.render(tool); await settled();
  const key = f.env.keys[0]!;
  assert.equal(f.sources.displayBasis(key)?.palette, `theme:${first.id}:owned-palette-v5:${first.id}:truecolor`);
  await select(second); f.render(tool); await settled();
  f.render(tool); await settled();
  assert.equal(f.sources.displayBasis(key)?.palette, `theme:${second.id}:owned-palette-v5:${second.id}:truecolor`);
  if (occupied) {
    for (const command of ['echo held-one', 'echo held-two']) { const held = f.tool('bash', { command }); held.setArgsComplete(); f.render(held); }
    await settled(); assert.equal(f.calls.length, 3, 'both physical DATA credits are held by unrelated source work');
  }
  const styles = f.env.styleRequests.length, sources = f.calls.length;
  await select(first); f.render(tool); await settled(); f.render(tool); await settled();
  assert.equal(f.env.styleRequests.length, styles, 'the revisited theme is fully cached');
  assert.equal(f.calls.length, sources);
  assert.equal(f.sources.displayBasis(key)?.palette, `theme:${first.id}:owned-palette-v5:${first.id}:truecolor`, 'cached rollback publishes before unrelated work settles');
});

test('host Bash fallback stays full-command toolTitle with zero Pi during startup off and no-start', async () => {
  for (const mode of ['startup', 'off', 'no-start'] as const) {
    const f = fixture(mode === 'no-start');
    if (mode === 'off') { f.env.enabled = false; f.sources.setEnabled(false); f.adapter.syntaxMetadataChanged(); }
    const tool = f.tool('bash', { command: 'a\tb\nc' }); tool.setArgsComplete();
    const cold = f.render(tool); await settled();
    if (mode === 'no-start') { fault(f, 0); await settled(); }
    assert.deepEqual(f.render(tool), cold);
    assert.deepEqual(plain(cold), plain(renderBashCard(tool, undefined, 60, themes.theme).rows));
    assert.equal(f.env.pi.length, 0); assert.equal(f.sources.stats().piSourceRecords, 0);
    const expected = (await hostCells([themes.theme.fg('toolTitle', 'a')]))[0]![0]!;
    const glyphs = (await hostCells(cold)).flat().filter(cell => /^[abc]$/u.test(cell.text));
    assert.equal(glyphs.map(cell => cell.text).join(''), 'abc', `${mode}: both command lines`);
    for (const { text, fg, fgMode } of glyphs) {
      assert.deepEqual([fg, fgMode], [expected.fg, expected.fgMode], `${mode}: toolTitle for ${text}`);
    }
    f.adapter.restore();
  }
});

test('host keyed notices retire only affected layout while metadata upgrades every useful file owner', async () => {
  const f = fixture(), a = written(f, 'a'), b = written(f, 'b');
  f.render(a); f.render(b); await settled(); f.render(a); f.render(b);
  const before = f.adapter.cacheStats();
  f.env.ready = true; f.adapter.syntaxMetadataChanged(); await settled();
  assert.equal(f.calls.length, 2); assert.deepEqual(f.calls.map(call => (call.request.sources as { text: string }[])[0]!.text), ['b', 'a']);
  f.render(b); const built = f.adapter.cacheStats().builds;
  answer(f, 0, 'b'); await settled();
  assert.equal(f.adapter.cacheStats().entries, before.entries, 'atomic repaint retains the accepted detached entry until replacement');
  f.render(a); assert.equal(f.adapter.cacheStats().builds, built, 'peer layout remains warm');
  f.render(b); assert.equal(f.adapter.cacheStats().builds, built + 1);
  answer(f, 1, 'a'); await settled();
  f.render(b); assert.equal(f.adapter.cacheStats().builds, built + 1, 'the already completed peer remains warm');
  f.render(a); assert.equal(f.adapter.cacheStats().builds, built + 2, 'the older file publishes its own semantic result');
  assert.equal(f.calls.length, 2, 'each file receives SOURCE once');
  assert.equal(f.env.pi.length, 2);
});

test('host preserves public Pi keyword color and applies toolOutput to a glyph with only Pi bold', async () => {
  const text = 'unclassified + 1;\nconst x = "s";';
  const f = fixture(); f.env.boldPi = true;
  const tool = written(f, text);
  tool.setExpanded(true);
  f.render(tool); await settled();
  const expected = fileCardOracle(tool, '/tmp', 60, themes.theme, (code, path) => highlightCode(code, getLanguageFromPath(path)))!;
  const rows = f.render(tool);
  assert.deepEqual(plain(rows), plain(expected.rows));
  assert.ok(await hasHostInk(rows, themes.theme, 'syntaxKeyword', 'const', true));

  const bare = fixture(); bare.env.boldPi = true; bare.env.plainPi = true;
  const bareTool = written(bare, text); bareTool.setExpanded(true);
  bare.render(bareTool); await settled();
  assert.deepEqual(bare.env.pi, [text]);
  const neutral = (await hostCells([themes.theme.fg('toolOutput', 'u')]))[0]![0]!;
  const token = 'unclassified';
  const cells = (await hostCells(bare.render(bareTool))).flatMap(row => {
    const x = row.map(cell => cell.text).join('').indexOf(token);
    return x < 0 ? [] : row.slice(x, x + token.length);
  });
  assert.equal(cells.map(cell => cell.text).join(''), token);
  for (const { text: glyph, fg, fgMode, bold } of cells) {
    assert.deepEqual([fg, fgMode, bold], [neutral.fg, neutral.fgMode, true], `neutral bold on ${glyph}`);
  }
});

test('host default classifier uses explicit public file language outside render and no-client adapter is unchanged', async () => {
  const text = 'const value = 1;', f = fixture(false, true), tool = written(f, text);
  tool.setExpanded(true);
  const cold = f.render(tool); await settled();
  assert.equal(f.env.captures, 1); const warm = f.render(tool);
  assert.deepEqual(plain(warm), plain(cold)); assert.ok(await hasHostInk(warm, themes.theme, 'syntaxKeyword', 'const'));
  f.adapter.restore();
  const native = installTidyUi(f.ui, () => themes.theme);
  try {
    assert.equal(native.active, true, native.reason);
    tool.render(60); await settled();
    assert.deepEqual(plain(tool.render(60)), plain(fileCardOracle(tool, '/tmp', 60, themes.theme,
      (code, path) => highlightCode(code, getLanguageFromPath(path)))!.rows));
    assert.equal(await hasHostInk(tool.render(60), themes.theme, 'syntaxKeyword', 'const'), true);
    const rows = await hostCells(tool.render(60));
    const sourceRow = rows.find(row => row.map(cell => cell.text).join('').includes(text));
    assert.ok(sourceRow, 'rendered source occupies a single visible row');
    const start = sourceRow.map(cell => cell.text).join('').indexOf(text);
    const [source] = await hostCells(highlightCode(text, 'typescript'));
    const neutral = (await hostCells([themes.theme.fg('toolOutput', 'x')]))[0]?.[0];
    assert.ok(source && neutral);
    for (let i = 0; i < text.length; i++) {
      const expected = source[i]!;
      if (!expected.text.trim()) continue;
      const actual: typeof expected = sourceRow[start + i]!;
      const wanted = expected.fgMode === 0 ? neutral : expected;
      assert.equal(actual.text, expected.text, `source cell ${i}`);
      assert.deepEqual([actual.fgMode, actual.fg], [wanted.fgMode, wanted.fg],
        `source cell ${i}: preserve explicit Pi foreground; otherwise use the card role`);
    }
    native.syntaxMetadataChanged(); native.syntaxSourceChanged([]);
    assert.deepEqual(f.env.pi, []);
  } finally { native.restore(); }
});

test('host native complete-line prefix remains colored while appended tail waits; exact geometry/model bytes stay unchanged', async () => {
  const f = fixture(true), args = { command: 'x\r\n' }, tool = f.tool('bash', args);
  f.render(tool); await settled(); answer(f, 0, 'x\n', false); await settled();
  args.command = 'x\r\n\ty 👩‍💻 é'; tool.updateArgs(args); const immediate = f.render(tool); await settled();
  assert.equal(f.calls.length, 2); assert.equal(f.calls[1]!.request.op, 'stream.append');
  const rows = f.render(tool);
  assert.deepEqual(plain(rows), plain(immediate));
  assert.ok(await hasHostInk(rows, themes.theme, 'syntaxKeyword', 'x'));
  assert.ok(await hasHostInk(rows, themes.theme, 'toolTitle', '        y 👩‍💻 é'));
  assert.deepEqual(plain(rows), plain(renderBashCard(tool, undefined, 60, themes.theme).rows));
  const before = counts(f);
  for (const width of [24, 60, 121]) f.render(tool, width);
  await settled(); assert.deepEqual(counts(f), before);
  assert.equal(tool.args, args); assert.equal(tool.args.command, 'x\r\n\ty 👩‍💻 é'); assert.equal(f.env.pi.length, 0);
});

test('stream contract: first changed frame keeps the provisional prefix and preparation/wait adds no identical rebuild', async () => {
  const f = fixture(true), base = 'echo "old', current = `${base} new`;
  const tool = f.tool('bash', { command: base });
  f.render(tool); const coldBuilds = f.adapter.cacheStats().builds, coldRequests = f.ui.requests;
  await settled();
  f.render(tool);
  assert.equal(f.adapter.cacheStats().builds, coldBuilds, 'Waiting preparation does not rebuild its identical neutral command');
  assert.equal(f.ui.requests, coldRequests, 'Waiting preparation adds no adapter request');
  answer(f, 0, base, false, 0); await settled(); f.render(tool);
  tool.updateArgs({ command: current });
  const first = f.render(tool);
  assert.ok(await hasHostInk(first, themes.theme, 'syntaxKeyword', base), 'Colors survive on the first frame before deferred source preparation');
  assert.ok(await hasHostInk(first, themes.theme, 'toolTitle', ' new'), 'Latest appended text is visible immediately and initially neutral');
  const builds = f.adapter.cacheStats().builds, requests = f.ui.requests;
  await settled();
  assert.deepEqual(f.render(tool), first);
  assert.equal(f.adapter.cacheStats().builds, builds, 'Held native reply/preparation cannot rebuild unchanged painted rows');
  assert.equal(f.ui.requests, requests);
  assert.equal(f.calls.length, 2); assert.equal(f.calls[1]!.request.op, 'stream.append');
  const before = counts(f);
  for (let i = 0; i < 100; i++) assert.deepEqual(f.render(tool), first);
  await settled(); assert.deepEqual(counts(f), before); assert.equal(f.adapter.cacheStats().builds, builds);
  assert.equal(f.env.pi.length, 0);
});

for (const frozen of [false, true]) test(`stream review F1: ${frozen ? 'frozen' : 'active'} Bash keeps ready colors through metadata loss and theme previews but releases on off`, async () => {
  const f = fixture(true), text = 'echo prefix', tool = f.tool('bash', { command: text });
  f.render(tool); await settled(); answer(f, 0, text, false, 0); await settled(); f.render(tool);
  if (frozen) {
    tool.updateResult({ content: [{ type: 'text', text: 'upstream interrupted' }], isError: true }, false);
    f.render(tool); await settled(); const request = f.calls[1]!.request;
    f.calls[1]!.resolve({ v: PROTOCOL_VERSION, ticket: request.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: { kind: 'closed' } });
    await settled();
  }
  const before = f.calls.length, stamp = f.sources.displayStamp(f.env.keys[0]!);
  f.env.ready = false; f.adapter.syntaxMetadataChanged();
  assert.ok(await hasHostInk(f.render(tool), themes.theme, 'syntaxKeyword', text), 'first metadata-loss frame retains styles');
  await settled(); assert.ok(await hasHostInk(f.render(tool), themes.theme, 'syntaxKeyword', text));
  f.env.ready = true; f.adapter.syntaxMetadataChanged(); await settled();
  assert.ok(await hasHostInk(f.render(tool, 100), themes.theme, 'syntaxKeyword', text));
  assert.equal(f.calls.length, before); assert.equal(f.sources.displayStamp(f.env.keys[0]!), stamp); assert.equal(f.env.pi.length, 0);
  f.env.ready = false; f.env.selected = { kind: 'theme', id: 'different', variant: 'dark' }; f.adapter.syntaxMetadataChanged();
  assert.equal(await hasHostInk(f.render(tool), themes.theme, 'syntaxKeyword', text), true, 'pending preference does not erase the last ready display');
  f.env.ready = true; f.env.selected = { kind: 'pi', variant: 'dark' }; f.adapter.syntaxMetadataChanged(); await settled();
  assert.ok(await hasHostInk(f.render(tool), themes.theme, 'syntaxKeyword', text));
  f.env.enabled = false; f.sources.setEnabled(false); f.adapter.syntaxMetadataChanged(); await settled();
  assert.equal(await hasHostInk(f.render(tool), themes.theme, 'syntaxKeyword', text), false);
  assert.equal(f.sources.displayBasis(f.env.keys[0]!), undefined, 'semantic source display is released; funded card geometry is separate');
});

test('stream review F5: frozen Bash keeps its colors after actual parser eviction without resuming work', async () => {
  const maxBytes = 1 << 20, f = fixture(true, false, {}, { maxBytes }), text = 'echo retained', tool = f.tool('bash', { command: text });
  f.render(tool); await settled(); answer(f, 0, text, false, 0); await settled(); f.render(tool);
  const key = f.env.keys[0]!;
  tool.updateResult({ content: [{ type: 'text', text: 'interrupted' }], isError: true }, false); f.render(tool);
  const request = f.calls[1]!.request;
  f.calls[1]!.resolve({ v: PROTOCOL_VERSION, ticket: request.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: { kind: 'closed' } }); await settled();
  f.render(tool, 0); assert.ok(await hasHostInk(f.render(tool, 60), themes.theme, 'syntaxKeyword', text));
  const requests = f.ui.requests, releases = f.adapter.cacheStats().releases, calls = f.calls.length;
  const free = maxBytes - f.sources.stats().retention.retainedBytes;
  const grant = f.sources.geometryFunding()!.grant(free)!;
  const unrelated = grant.consume(free); grant.close();
  try {
    assert.equal(f.sources.observe({ key: 'pressure-peer', version: 1, text: 'x', language: 'bash', complete: true }), true);
  } finally { unrelated.release(); }
  assert.equal(f.sources.displayBasis(key), undefined, 'genuine pool pressure released the frozen basis');
  f.sources.flush(); await settled();
  assert.equal(f.ui.requests, requests, 'dropping parser data does not repaint an unchanged card');
  assert.equal(f.calls.length, calls + 1); assert.equal(f.calls.at(-1)!.request.op, 'highlight', 'only the unrelated peer is admitted');
  const rows = f.render(tool, 60); assert.ok(await hasHostInk(rows, themes.theme, 'syntaxKeyword', text));
  assert.equal(f.adapter.cacheStats().releases, releases, 'the same-width ready layout is still valid');
  assert.ok(await hasHostInk(f.render(tool, 24), themes.theme, 'syntaxKeyword', text), 'new width uses the same accepted coverage');
  await settled(); assert.equal(f.calls.length, calls + 1); assert.equal(f.env.pi.length, 0); assert.equal(f.sources.stats().remoteLeases, 0);
});

for (const kind of ['write', 'edit'] as const) test(`host ${kind} palette switch rematerializes retained semantic rows locally at unchanged width`, async () => {
  const f = fixture(true);
  f.env.selected = { kind: 'theme', id: 'gruvbox', variant: 'dark' }; f.adapter.syntaxMetadataChanged();
  const tools = Array.from({ length: 4 }, (_, i) => {
    if (kind === 'write') return written(f, `const host${i}=1;`);
    const tool = f.tool('edit', { path: `host${i}.ts`, oldText: `const old${i}=1;`, newText: `const next${i}=2;` });
    tool.updateResult({ content: [{ type: 'text', text: 'edited' }], details: { diff: `-1 const old${i}=1;\n+1 const next${i}=2;` }, isError: false }, false);
    return tool;
  });
  f.document(); await settled();
  for (let i = 0; i < tools.length * (kind === 'edit' ? 2 : 1); i++) {
    const call = f.calls[i]; assert.ok(call);
    answer(f, i, (call.request.sources as { text: string }[])[0]!.text); await settled();
  }
  const first = tools[0]!, before = f.render(first), firstKey = f.env.keys[0]!;
  const oldPalette = f.sources.displayBasis(firstKey)?.palette;
  f.env.holdStyles = true;
   f.env.selected = { kind: 'theme', id: 'gruvbox', variant: 'light' }; f.adapter.syntaxMetadataChanged();
   await settled(); // Palette bytes and cached expressions are prepared outside render.
   const countsBefore = counts(f), styleRequests = f.env.styleRequests.length, sourceCalls = f.calls.length;
  const immediate = f.render(first);
  assert.notDeepEqual(immediate, before, 'a funded local palette change rematerializes ready semantic rows immediately');
  assert.notEqual(f.sources.displayBasis(firstKey)?.palette, oldPalette);
  assert.deepEqual(counts(f), countsBefore, 'palette-only rematerialization does no work in render');
  assert.equal(f.env.styleRequests.length, styleRequests, 'generic STYLE data is independent of palette identity');
  assert.equal(f.calls.length, sourceCalls, 'retained source is not parsed again for a local palette switch');
  await settled(); await settled();
  assert.deepEqual(f.render(first), immediate, 'the locally ready palette remains stable on the next frame');
  assert.equal(f.env.pi.length, 0);
});

function assertReturnedPreview(before: string[], full: string[], after: string[], message: string) {
  const heading = /← (?:Wrote|Edited) a\.ts/u;
  const title = before.find(row => heading.test(row));
  assert.ok(title, 'cold preview already has its validated heading');
  assert.equal(title, full.find(row => heading.test(row)), 'full view uses the same heading');
  assert.deepEqual(after, before, message);
}

test('file expansion: a preview parse finishing before the next render cannot start STYLE', async () => {
  const f = fixture(true);
  const preview = Array.from({ length: 10 }, (_, i) => `const x${i} = ${i};`).join('\n');
  const full = `${preview}\nconst end = 11;`;
  const tool = written(f, full);
  f.render(tool); await settled();
  const inputs = () => f.calls.map(call => (call.request.sources as { text: string }[])[0]!.text);
  assert.deepEqual(inputs(), [preview]);

  tool.setExpanded(true);
  answer(f, 0, preview); await settled();
  assert.equal(f.env.styleRequests.length, 0);
  assert.deepEqual(inputs(), [preview], 'selection alone must not parse the full file');

  f.render(tool); await settled();
  assert.deepEqual(inputs(), [preview, full]);
  answer(f, 1, full); await settled();
  assert.equal(f.env.styleRequests.length, 1);
  assert.match(plain(f.render(tool)).join('\n'), /const end = 11;/);
});

test('file expansion: freed credit before the next render cannot dispatch the queued Edit preview side', async () => {
  const f = fixture(true);
  // Leave one slot for Edit. Its preview includes the last deletion but not the last addition.
  const held = written(f, '// already running');
  f.render(held); await settled();
  const lines = Array.from({ length: 18 }, (_, i) => `const x${i} = ${i};`);
  const oldText = lines.join('\n'), middle = lines.slice(1, -1);
  const first = 'const y = 0;', last = 'const z = 17;';
  const newText = [first, ...middle, last].join('\n');
  const diff = [`-1 ${lines[0]}`, `+1 ${first}`, ...middle.map((line, i) => ` ${i + 2} ${line}`),
    `-18 ${lines[17]}`, `+18 ${last}`].join('\n');
  const tool = f.tool('edit', { path: 'b.ts', oldText, newText });
  tool.updateResult({ content: [{ type: 'text', text: 'saved' }], details: { diff }, isError: false }, false);
  f.render(tool); await settled();
  const inputs = () => f.calls.slice(1).map(call => (call.request.sources as { text: string }[])[0]!.text);
  assert.equal(f.env.observes, 3, 'the neighbor and both Edit sides were admitted');
  assert.deepEqual(inputs(), [oldText]);

  tool.setExpanded(true);
  answer(f, 1, oldText); await settled();
  assert.deepEqual(inputs(), [oldText], 'the new side of the old preview is no longer useful');

  f.render(tool); await settled();
  assert.deepEqual(inputs(), [oldText, newText], 'reuse the unchanged side and parse only the complete new side');
  answer(f, 2, newText); await settled();
  assert.equal(f.env.styleRequests.length, 1);
  assert.match(plain(f.render(tool)).join('\n'), /const z = 17;/);
  answer(f, 0, '// already running'); await settled();
  assert.equal(f.sources.stats().globalUnsettledJobs, 0);
});

for (const kind of ['write', 'edit'] as const) test(`theme burst: ${kind} preview→full→preview preserves cached Pi colors`, async t => {
  const f = fixture();
  const tool = kind === 'write' ? written(f, 'const n = 1') : f.tool('edit', { path: 'a.ts', oldText: 'const n = 1', newText: 'const n = 2' });
  if (kind === 'edit') tool.updateResult({ content: [{ type: 'text', text: 'saved' }], details: { diff: '-1 const n = 1\n+1 const n = 2' }, isError: false }, false);
  f.render(tool); await settled();
  const before = f.render(tool), classifications = f.env.pi.length, sourceCalls = f.calls.length;
  assert.ok(await hasHostInk(before, themes.theme, 'syntaxKeyword', 'const'), 'the starting preview has Pi paint');
  tool.setExpanded(true); f.render(tool); await settled();
  const full = f.render(tool);
  assert.ok(await hasHostInk(full, themes.theme, 'syntaxKeyword', 'const'), 'full owned view keeps prepared Pi paint');
  assert.match(plain(full).join('\n'), /const n = 1/);
  tool.setExpanded(false); f.render(tool); await settled();
  assertReturnedPreview(before, full, f.render(tool), 'the preview body returns to its exact cached ANSI');
  assert.equal(f.env.pi.length, classifications, 'the mode round trip cannot repeat Pi classification');
  assert.equal(f.calls.length, sourceCalls, 'the mode round trip cannot dispatch source work');
});

for (const kind of ['write', 'edit'] as const) test(`theme burst: ${kind} preview→full→preview keeps cached paint while unrelated jobs remain held`, async t => {
  const f = fixture(true);
  const tool = kind === 'write' ? written(f, 'const n = 1') : f.tool('edit', { path: 'a.ts', oldText: 'const n = 1', newText: 'const n = 2' });
  if (kind === 'edit') tool.updateResult({ content: [{ type: 'text', text: 'saved' }], details: { diff: '-1 const n = 1\n+1 const n = 2' }, isError: false }, false);
  f.render(tool); await settled();
  for (let i = 0; i < f.calls.length; i++) answer(f, i, (f.calls[i]!.request.sources as { text: string }[])[0]!.text, true);
  await settled(); const before = f.render(tool);
  f.render(f.tool('bash', { command: 'echo held B' })); f.render(f.tool('bash', { command: 'echo held C' })); await settled();
  assert.equal(f.sources.stats().globalUnsettledJobs, 2); const dispatched = f.calls.length, pi = f.env.pi.length;
  assert.ok(await hasHostInk(before, themes.theme, 'syntaxKeyword', 'const'), 'the starting preview has prepared paint');
  tool.setExpanded(true); f.render(tool); await settled();
  const full = f.render(tool);
  assert.ok(await hasHostInk(full, themes.theme, 'syntaxKeyword', 'const'), 'full view uses retained local paint while jobs are held');
  assert.match(plain(full).join('\n'), kind === 'write' ? /const n = 1/ : /const n = 1[\s\S]*const n = 2/);
  tool.setExpanded(false); f.render(tool); await settled(); await settled();
  assertReturnedPreview(before, full, f.render(tool), 'the preview body returns to exact paint without waiting for unrelated native credit');
  assert.equal(f.calls.length, dispatched); assert.equal(f.env.pi.length, pi); assert.equal(f.sources.stats().globalUnsettledJobs, 2);
});

for (const kind of ['write', 'edit'] as const) test(`theme burst: ${kind} owned palette preview→full→preview keeps binding paint while unrelated jobs remain held`, async () => {
  const f = fixture(true);
  f.env.selected = { kind: 'theme', id: 'catppuccin', variant: 'dark' }; f.adapter.syntaxMetadataChanged(); await settled();
  const tool = kind === 'write' ? written(f, 'const n = 1') : f.tool('edit', { path: 'a.ts', oldText: 'const n = 1', newText: 'const n = 2' });
  if (kind === 'edit') tool.updateResult({ content: [{ type: 'text', text: 'saved' }], details: { diff: '-1 const n = 1\n+1 const n = 2' }, isError: false }, false);
  f.render(tool); await settled();
  for (let i = 0; i < f.calls.length; i++) answer(f, i, (f.calls[i]!.request.sources as { text: string }[])[0]!.text, true);
  await settled(); const before = f.render(tool);
  assert.match(plain(before).join('\n'), /const n = 1/);
  const selected = sampleOwnedPalette('catppuccin-dark', 'truecolor');
  const binding = selected.bindings[3]!.ink, plainCode = selected.roles.code.foreground;
  if (binding.kind !== 'rgb' || plainCode.kind !== 'rgb') throw new Error('expected owned RGB inputs');
  const bindingFg = (binding.r << 16) | (binding.g << 8) | binding.b;
  const plainCodeFg = (plainCode.r << 16) | (plainCode.g << 8) | plainCode.b;
  const hasKeywordInk = async (rows: string[]) => (await hostCells(rows)).some(row => row.some(cell => cell.text === 'c' && cell.fg === bindingFg));
  assert.notEqual(bindingFg, plainCodeFg, 'the selected keyword binding is distinct from neutral code foreground');
  assert.ok(await hasKeywordInk(before), 'the owned palette baseline uses the exact selected keyword binding RGB, not neutral code ink');
  f.render(f.tool('bash', { command: 'echo held B' })); f.render(f.tool('bash', { command: 'echo held C' })); await settled();
  assert.equal(f.sources.stats().globalUnsettledJobs, 2);
  const dispatched = f.calls.length, pi = f.env.pi.length, styleRequests = f.env.styleRequests.length;
  tool.setExpanded(true); f.render(tool); await settled();
  const full = f.render(tool);
  assert.match(plain(full).join('\n'), kind === 'write' ? /const n = 1/ : /const n = 1[\s\S]*const n = 2/);
  assert.ok(await hasKeywordInk(full), 'the full owned card keeps the exact selected keyword binding RGB, not neutral code ink');
  tool.setExpanded(false); f.render(tool); await settled(); await settled();
  assertReturnedPreview(before, full, f.render(tool), 'the preview body returns to exact owned-palette ANSI');
  assert.equal(f.calls.length, dispatched, 'mode round trip dispatches no additional SOURCE');
  assert.equal(f.env.pi.length, pi, 'owned mode round trip does not invoke Pi classification');
  assert.equal(f.env.styleRequests.length, styleRequests, 'mode round trip adds no STYLE work');
  assert.equal(f.sources.stats().globalUnsettledJobs, 2, 'unrelated source jobs remain held through the round trip');
});

test('external owner establishes a Pi fallback baseline after owned-asset failure and refreshes it once on color change', async t => {
  const openSync = nodeFs.openSync.bind(nodeFs);
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); themes.setTheme('dark', false); });
  themes.setTheme('dark', false);
  t.mock.method(nodeFs, 'openSync', (...args: Parameters<typeof nodeFs.openSync>) => {
    const [path] = args;
    if (String(path).endsWith('/gruvbox-dark.json')) throw new Error('controlled known-palette read failure');
    return openSync(...args);
  });
  syncBuiltinESMExports();
  const f = fixture(false, false, {}, undefined, false, true);
  f.env.selected = { kind: 'theme', id: 'gruvbox', variant: 'dark' }; f.adapter.syntaxMetadataChanged();
  const tool = written(f, 'const externalPaletteFallback = 1;');
  const controller = f.adapter as TidyUiController & { refreshPreparedPalette(node: object, token: object): void };
  const refresh = controller.refreshPreparedPalette; let refreshVisits = 0;
  controller.refreshPreparedPalette = (node, token) => { refreshVisits++; refresh.call(controller, node, token); };
  try {
    f.render(tool); await settled(); const initial = f.render(tool); await settled();
    assert.equal(f.sources.displayBasis(f.env.keys[0]!), undefined, 'failed local input leaves no semantic group');
    assert.equal(f.env.pi.length, 1, 'the no-group card uses one local Pi classification');
    assert.ok(await hasHostInk(initial, themes.theme, 'syntaxKeyword', 'const'), 'the no-group fallback uses Pi code ink');
    const before = counts(f), styleRequests = f.env.styleRequests.length, prepared = refreshVisits;
    for (let i = 0; i < 100; i++) f.render(tool);
    await settled(); assert.equal(refreshVisits, prepared, 'a warm Pi fallback has a recorded public-color identity and schedules no deferred refresh');
    assert.deepEqual(counts(f), before, 'warm Pi fallback performs no source work');
    assert.equal(f.env.styleRequests.length, styleRequests, 'warm Pi fallback performs no STYLE work');
    themes.setTheme('light', false); f.env.palette++; f.adapter.syntaxMetadataChanged();
    f.render(tool); await settled(); const recolored = f.render(tool); await settled();
    assert.notDeepEqual(recolored, initial, 'Pi-origin fallback adopts the changed public palette');
    assert.ok(await hasHostInk(recolored, themes.theme, 'syntaxKeyword', 'const'));
    const afterRefresh = refreshVisits;
    assert.equal(afterRefresh, prepared + 1, 'one current-color refresh is deferred outside the cold owner render');
    assert.equal(f.env.pi.length, before[0]! + 1, 'one Pi classification is regenerated for the new public colors');
    assert.equal(f.env.captures, before[2]! + 1, 'the same source text is recaptured once into the local Pi projection');
    assert.equal(f.calls.length, before[4], 'a palette refresh sends no Occipital SOURCE');
    assert.equal(f.env.styleRequests.length, styleRequests, 'a palette refresh sends no generic STYLE');
    for (let i = 0; i < 100; i++) f.render(tool);
    await settled(); assert.equal(refreshVisits, afterRefresh, 'warm frames do not repeat deferred refresh');
    assert.equal(f.env.pi.length, before[0]! + 1, 'warm frames do not reclassify the cached fallback text');
    assert.equal(f.env.captures, before[2]! + 1, 'warm frames do not recapture the fallback source');
    assert.equal(f.calls.length, before[4], 'warm frames send no Occipital SOURCE');
    assert.equal(f.env.styleRequests.length, styleRequests, 'warm frames send no generic STYLE');
  } finally { controller.refreshPreparedPalette = refresh; }
});

test('collected prior Pi colors still trigger retained-card recolor without new SOURCE', async () => {
  const f = fixture(true), tool = written(f, 'const COLLECTED_PI_COLORS = true;');
  const original = CardSources.prototype.updateDisplay;
  let updates = 0, inRender = false, updatesInRender = 0;
  CardSources.prototype.updateDisplay = function(node, input) {
    if (node === tool) { updates++; if (inRender) updatesInRender++; }
    return original.call(this, node, input);
  };
  try {
    f.render(tool); await settled();
    for (let i = 0; i < f.calls.length; i++) {
      if (f.calls[i]!.request.op === 'highlight') answer(f, i, 'const COLLECTED_PI_COLORS = true;');
    }
    await settled();
    const ready = f.render(tool); await settled();
    const previousTheme = themes.getThemeByName('dark');
    assert.ok(previousTheme && await hasHostInk(ready, previousTheme, 'syntaxKeyword', 'const'));
    const beforeSources = f.calls.length, beforeStyles = f.env.styleRequests.length;
    const priorColors = f.weakCurrentPiColors();
    const replacement = themes.getThemeByName('light');
    assert.ok(replacement, 'the SDK provides a real replacement Theme instance');
    themes.setThemeInstance(replacement);
    f.env.palette++; f.currentPiColors();
    const gc = (globalThis as typeof globalThis & { gc?: () => void }).gc;
    assert.equal(typeof gc, 'function', 'this harness exposes bounded explicit GC');
    let colorsCollected = false;
    for (let i = 0; i < 12 && !colorsCollected; i++) {
      await turn(); gc!(); await turn();
      colorsCollected = priorColors.deref() === undefined;
    }
    assert.equal(colorsCollected, true, 'the replaced public color map is actually collected while its tool owner remains live');
    const beforeDeferred = updates;
    inRender = true; try { f.render(tool); } finally { inRender = false; }
    assert.equal(updatesInRender, 0, 'collected weak color identity does not rebuild presentation on render');
    await settled();
    const recolored = f.render(tool);
    assert.ok(await hasHostInk(recolored, replacement, 'syntaxKeyword', 'const'), 'retained semantic rows adopt current public colors');
    assert.equal(updates, beforeDeferred + 1, 'one outside-render refresh repairs the dead weak baseline');
    assert.equal(f.calls.length, beforeSources, 'color-map replacement dispatches no new SOURCE');
    assert.equal(f.env.styleRequests.length, beforeStyles, 'color-map replacement dispatches no generic STYLE');
  } finally { CardSources.prototype.updateDisplay = original; themes.initTheme('dark', false); }
});

for (const separated of [true, false]) test(`prepared host paints ${separated ? 'an owned Bash reminder' : 'a Bash reminder lookalike as owned output'} and removes it on output replacement`, async () => {
  const f = fixture(true);
  f.env.selected = { kind: 'theme', id: 'catppuccin', variant: 'dark' }; f.adapter.syntaxMetadataChanged();
  const tool = f.tool('bash', { command: 'echo native', description: 'description', workdir: '/tmp' });
  const reminder = 'REMINDER_BODY';
  const result = ['stdout', ...(separated ? [''] : []), '<system-reminder>', reminder, '</system-reminder>'].join('\n');
  tool.setArgsComplete(); tool.updateResult({ content: [{ type: 'text', text: result }], isError: false }, false);
  const first = f.render(tool); await settled();
  for (let i = 0; i < f.calls.length; i++) { const q = f.calls[i]!.request; if (q.op === 'highlight') answer(f, i, 'echo native'); }
  await settled();
  const ready = f.render(tool), baseline = counts(f), builds = f.adapter.cacheStats().builds;
  assert.deepEqual(plain(first), plain(ready));
  f.env.poisonPi = true;
  for (let i = 0; i < 100; i++) assert.deepEqual(f.render(tool), ready);
  assert.deepEqual(counts(f), baseline); assert.equal(f.adapter.cacheStats().builds, builds);
  for (const width of [24, 121, 60]) f.render(tool, width);
  tool.updateResult({ content: [{ type: 'text', text: 'new stdout' }], isError: false }, false);
  const changed = f.render(tool), changedText = plain(changed).join('\n');
  assert.match(changedText, /new stdout/u);
  assert.doesNotMatch(changedText, /REMINDER_BODY|<\/?system-reminder>/u);

  const selected = sampleOwnedPalette('catppuccin-dark', 'truecolor');
  const role = separated ? 'reminder' : 'output', ink = selected.roles[role].foreground;
  assert.notDeepEqual(selected.roles.reminder.foreground, selected.roles.output.foreground, 'fixture distinguishes reminder ink from output ink');
  if (ink.kind !== 'rgb') throw new Error(`expected owned RGB ${role} foreground`);
  const expected = (await hostCells([`\x1b[38;2;${ink.r};${ink.g};${ink.b}mR`]))[0]![0]!;
  const readyCells = await hostCells(ready);
  for (const text of ['<system-reminder>', reminder, '</system-reminder>']) {
    const marker = readyCells.flatMap(row => {
      const x = row.map(cell => cell.text).join('').indexOf(text);
      return x < 0 ? [] : row.slice(x, x + text.length);
    });
    assert.equal(marker.map(cell => cell.text).join(''), text);
    for (const { fg, fgMode } of marker) {
      assert.deepEqual([fg, fgMode], [expected.fg, expected.fgMode], `owned ${role} foreground for ${text}`);
    }
  }
  const cells = await hostCells(changed);
  const background = selected.roles.panel.background, binding = selected.bindings[3]!.ink;
  if (background.kind !== 'rgb' || binding.kind !== 'rgb') throw new Error('expected owned RGB inputs');
  const expectedBg = (background.r << 16) | (background.g << 8) | background.b;
  const expectedFg = (binding.r << 16) | (binding.g << 8) | binding.b;
  for (const row of cells) for (let x = 0; x < row.length; x++) {
    const cell = row[x]!;
    if (x === 0 || x === row.length - 1 || x === 1) assert.equal(cell.bg, -1, 'exterior and stripe retain terminal default');
    else assert.equal(cell.bg, expectedBg, 'all card regions use the selected owned surface');
  }
  assert.ok(cells.some(row => row.some(cell => cell.text === 'e' && cell.fg === expectedFg)), 'semantic binding uses the selected owned palette');
  assert.equal(f.env.pi.length, 0);
});

test('prepared host outer refusal and throw release provisional candidates without publishing or leaking funded rows', async () => {
  const f = fixture(), tool = written(f, 'const retained=1;');
  tool.setExpanded(true); f.render(tool); await settled(); const accepted = f.render(tool);
  const visit = CardSources.prototype.visit;
  let refuse = true;
  CardSources.prototype.visit = function(owner, consume) {
    const result = visit.call(this, owner, consume);
    if (refuse) return false;
    return result;
  };
  try {
    const before = f.sources.stats().retention.retainedBytes;
    const acceptedStats = f.adapter.cacheStats(), cardBuilds = acceptedStats.cards.builds, ordinaryBuilds = acceptedStats.ordinary.builds;
    for (let i = 0; i < 4; i++) f.render(tool, 24);
    const deniedStats = f.adapter.cacheStats();
    assert.equal(f.sources.stats().retention.retainedBytes, before);
    assert.equal(deniedStats.cards.builds, cardBuilds, 'denial does not adopt a provisional prepared card');
    assert.equal(deniedStats.ordinary.builds, ordinaryBuilds + 1, 'one bounded ordinary fallback is built for the denied width');
    for (let i = 0; i < 4; i++) f.render(tool, 24);
    assert.equal(f.adapter.cacheStats().ordinary.builds, deniedStats.ordinary.builds, 'warm denied-width fallback is reused');
    refuse = false; assert.deepEqual(f.render(tool, 60), accepted, 'outer refusal preserves the accepted detached cache without publishing wrong-width rows');
    assert.notDeepEqual(f.render(tool, 24), accepted);
  } finally { CardSources.prototype.visit = visit; }
  CardSources.prototype.visit = function(owner, consume) { visit.call(this, owner, consume); throw new Error('controlled outer throw'); };
  try {
    f.render(tool, 40);
    assert.equal(f.adapter.active, false, 'unexpected errors retain the existing fail-and-restore lifecycle');
    assert.equal(f.adapter.cacheStats().entries, 0);
  } finally { CardSources.prototype.visit = visit; }
});

for (const [base, current, grapheme] of [['e', 'é tail', 'é'], ['👩', '👩‍💻 tail', '👩‍💻']]) test(`prepared host first-scalar historical prefix owns the whole ${grapheme} grapheme before append usefulness`, async () => {
  const f = fixture(true), tool = f.tool('bash', { command: base });
  f.render(tool); await settled(); answer(f, 0, base!, false, 0); await settled(); f.render(tool);
  tool.updateArgs({ command: current });
  const first = f.render(tool);
  assert.equal(await hasHostInk(first, themes.theme, 'syntaxKeyword', grapheme!), true);
  assert.equal(await hasHostInk(first, themes.theme, 'toolTitle', 'tail'), true);
  assert.match(plain(first).join('\n'), new RegExp(grapheme!));
  await settled(); const before = counts(f);
  for (const width of [24, 100, 60]) f.render(tool, width);
  assert.deepEqual(counts(f), before);
  tool.updateArgs({ command: `x${current!.slice(base!.length)}` });
  const corrected = f.render(tool);
  assert.equal(await hasHostInk(corrected, themes.theme, 'syntaxKeyword', 'x'), false, 'different first scalar invalidates historical coverage');
  assert.equal(f.env.pi.length, 0);
});

test('prepared host output-only and identical-output callbacks never remeasure unchanged command and resize reuses measurements', async () => {
  const f = fixture(), tool = f.tool('bash', { command: 'UNIQUE_COMMAND_MEASUREMENT αβ' });
  f.render(tool); await settled();
  const segment = Intl.Segmenter.prototype.segment; let command = 0, output = 0;
  Intl.Segmenter.prototype.segment = function(text) { if (text.startsWith('UNIQUE_COMMAND_MEASUREMENT')) command++; if (text.startsWith('NEW_OUTPUT')) output++; return segment.call(this, text); };
  try {
    tool.updateResult({ content: [{ type: 'text', text: 'NEW_OUTPUT' }] }, true);
    assert.equal(output, 1, 'service measurement happens in the update hook, not render');
    for (const width of [24, 100, 60]) f.render(tool, width);
    assert.equal(command, 0); assert.equal(output, 1);
    tool.updateResult({ content: [{ type: 'text', text: 'NEW_OUTPUT' }] }, true); f.render(tool);
    assert.equal(command, 0); assert.equal(output, 1, 'identical output is not a display revision');
  } finally { Intl.Segmenter.prototype.segment = segment; }
});

test('prepared host streamed Bash argument ending in a high surrogate does not throw from the native update', async () => {
  const f = fixture(), tool = f.tool('bash', { command: 'echo ' });
  f.render(tool); await settled();
  assert.doesNotThrow(() => tool.updateArgs({ command: 'echo \ud83d' }), 'a transient incomplete pair is ordinary streaming input');
  assert.equal(f.adapter.active, true);
  tool.updateArgs({ command: 'echo \ud83d\ude00' });
  assert.match(plain(f.render(tool)).join('\n'), /echo 😀/u);
});

test('prepared host warm framed file frames return the retained body rows directly', async () => {
  const f = fixture(), tool = written(f, 'const warmRows = 1;\n');
  f.render(tool); await settled();
  const first = f.render(tool), second = f.render(tool);
  assert.ok(first.length > 0 && first[0] !== '', 'first transcript card needs no outside separator');
  assert.equal(second === first, true, 'unchanged frames reuse the retained body rows instead of copying them');
});

test('prepared host collapsed Bash output measures only its displayed preview rows and expands the complete output', async () => {
  const f = fixture(), tool = f.tool('bash', { command: 'seq 200' });
  f.render(tool); await settled();
  const segment = Intl.Segmenter.prototype.segment; let measured = 0;
  Intl.Segmenter.prototype.segment = function(text) { if (text.startsWith('OUTPUT_ROW_')) measured++; return segment.call(this, text); };
  try {
    const text = Array.from({ length: 200 }, (_, i) => `OUTPUT_ROW_${i}`).join('\n');
    tool.updateResult({ content: [{ type: 'text', text }] }, true);
    const rows = plain(f.render(tool));
    assert.equal(tool.expanded, false);
    assert.ok(rows.filter(row => row.includes('OUTPUT_ROW_')).length <= 11, 'collapsed preview displays at most eleven output rows');
    assert.ok(rows.some(row => row.includes('OUTPUT_ROW_0')) && !rows.some(row => row.includes('OUTPUT_ROW_199')));
    assert.ok(rows.some(row => row.includes('Click to expand')));
    assert.ok(measured <= 11, `measured ${measured} output rows for a collapsed preview of at most eleven`);
    tool.setExpanded(true);
    const expanded = plain(f.render(tool));
    assert.equal(expanded.filter(row => row.includes('OUTPUT_ROW_')).length, 200);
    assert.ok(expanded.some(row => row.includes('OUTPUT_ROW_199')));
    const prepared = measured;
    for (const width of [24, 100, 60]) f.render(tool, width);
    assert.equal(measured, prepared, 'expanded warm and width changes reuse measurements');
  } finally { Intl.Segmenter.prototype.segment = segment; }
});

test('prepared host streamed Bash argument appends never remeasure the unchanged command prefix', async () => {
  const marker = 'UNIQUE_APPEND_MEASUREMENT ', f = fixture(), tool = f.tool('bash', { command: marker });
  f.render(tool); await settled();
  const segment = Intl.Segmenter.prototype.segment; let units = 0, calls = 0;
  // Count every actual input during these synchronous lifecycle callbacks: a
  // suffix-only implementation intentionally never receives the full marker.
  Intl.Segmenter.prototype.segment = function(text) { calls++; units += text.length; return segment.call(this, text); };
  let command = marker;
  try {
    // Ordinary streamed generation: 64 complete-line appends, no intervening render.
    for (let i = 0; i < 64; i++) { command += `echo chunk_${String(i).padStart(3, '0')} >> /tmp/out.log\n`; tool.updateArgs({ command }); }
  } finally { Intl.Segmenter.prototype.segment = segment; }
  const appended = command.length - marker.length;
  assert.ok(calls > 0, 'appends reach lifecycle display preparation');
  // Appended text plus a bounded re-segmented boundary per append; a whole-prefix
  // remeasurement grows quadratically with the number of appends.
  assert.ok(units <= 2 * appended + 64 * 16, `segmented ${units} UTF-16 units for ${appended} appended units in ${calls} measurements`);
  console.log(JSON.stringify({ streamedAppendSegmentation: { appended, units, calls } }));
  const correction = 'CORRECTED_APPEND ' + command.slice(marker.length);
  tool.updateArgs({ command: correction });
  const corrected = plain(f.render(tool)).join('\n');
  assert.ok(corrected.includes('CORRECTED_APPEND') && corrected.includes('chunk_063'));
  assert.equal(tool.args.command, correction, 'display optimization never rewrites tool input');
  assert.equal(f.env.pi.length, 0, 'Bash never falls through to Pi classification');
});

test('prepared host full-mode same-object diagnostic mutation changes service rows without reparsing file source', async () => {
  const f = fixture(), text = 'const diagnosticSource=1;', tool = written(f, text);
  tool.setExpanded(true);
  const diagnostics = [{ severity: 'error', message: 'first diagnostic', line: 1 }];
  tool.updateResult({ ...tool.result, details: { diagnostics } }, false);
  f.render(tool); await settled(); assert.match(plain(f.render(tool)).join('\n'), /first diagnostic/);
  const before = f.env.pi.length;
  diagnostics[0]!.message = 'replacement diagnostic';
  tool.updateResult(tool.result, false);
  const rows = plain(f.render(tool)).join('\n');
  assert.match(rows, /replacement diagnostic/); assert.doesNotMatch(rows, /first diagnostic/);
  await settled(); assert.equal(f.env.pi.length, before);
});

for (const selection of ['owned palette', 'Follow Pi'] as const) test(`C19 SDK host recolors live interrupted Bash for ${selection} without reopening SOURCE`, async t => {
  t.after(() => themes.setTheme('dark'));
  const f = fixture(true), text = 'echo retained', tool = f.tool('bash', { command: text });
  f.render(tool); await settled(); answer(f, 0, text, false, 0); await settled();
  assert.ok(await hasHostInk(f.render(tool), themes.theme, 'syntaxKeyword', text));
  tool.updateArgs({ command: `${text} NEW` });
  tool.updateResult({ content: [{ type: 'text', text: 'interrupted' }], isError: true }, false);
  f.render(tool); await settled();
  const close = f.calls.find(c => c.request.op === 'stream.close')!; assert.ok(close);
  close.resolve({ v: PROTOCOL_VERSION, ticket: close.request.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: { kind: 'closed' } }); await settled();
  const before = sourceCounts(f), raw = JSON.stringify([tool.args, tool.result, tool.getRenderContext()]);
  const styleRequests = f.env.styleRequests.length;
  if (selection === 'owned palette') {
    f.env.selected = { kind: 'theme', id: 'tokyonight', variant: 'dark' }; f.adapter.syntaxMetadataChanged();
  } else { themes.setTheme('light'); f.env.palette++; f.render(tool); }
  await settled();
  assert.equal(f.env.styleRequests.length, styleRequests, 'palette changes rebind retained common expressions locally');
  const rows = f.render(tool);
  if (selection === 'Follow Pi') assert.ok(await hasHostInk(rows, themes.theme, 'syntaxKeyword', text), 'retained scopes adopt current Pi ink');
  else {
    const owned = sampleOwnedPalette('tokyonight-dark', themes.theme.getColorMode());
    assert.ok(Object.values(owned.compiledRoles).some(role => role.open.length > 0 && rows.some(row => row.includes(role.open))),
      'the real installer renders with the selected locally owned palette without an external prep callback');
  }
  assert.match(plain(rows).join('\n'), /echo retained NEW/); assert.match(plain(rows).join('\n'), /incomplete tool call/);
  if (selection === 'Follow Pi') assert.ok(await hasHostInk(rows, themes.theme, 'toolTitle', 'NEW'), 'unparsed suffix is not historical scope coverage');
  assert.deepEqual(sourceCounts(f), before); assert.equal(JSON.stringify([tool.args, tool.result, tool.getRenderContext()]), raw);
  assert.equal(f.sources.stats().remoteLeases, 0); assert.deepEqual(f.env.pi, []);
  if (selection === 'Follow Pi') {
    tool.updateArgs({ command: 'different NEW' }); const corrected = f.render(tool); await settled();
    assert.ok(await hasHostInk(corrected, themes.theme, 'toolTitle', 'different NEW'), 'only the current matching prefix may borrow retained scopes');
    assert.deepEqual(sourceCounts(f), before);
  }
});

test('host bounded file classification retains full visible suffix and exact tool data', async () => {
  const f = fixture(), prefix = 'x'.repeat(8191) + '\n', text = prefix + 'UNCLASSIFIED_TAIL';
  const tool = written(f, text), saved = JSON.stringify({ args: tool.args, result: tool.result });
  tool.setExpanded(true);
  f.render(tool, 8300); await settled();
  assert.equal(f.env.pi.length, 1); assert.equal(f.env.pi[0]!.length, prefix.length);
  const rows = plain(f.render(tool, 8300));
  assert.ok(rows.some(row => row.includes('UNCLASSIFIED_TAIL')));
  assert.equal(JSON.stringify({ args: tool.args, result: tool.result }), saved);
  tool.updateArgs({ path: 'a.ts', content: prefix + 'CHANGED_TAIL' }); f.render(tool, 8300); await settled();
  assert.equal(f.env.pi.length, 1); assert.ok(plain(f.render(tool, 8300)).some(row => row.includes('CHANGED_TAIL')));
});

test('prepared host unchanged file frames do no geometry dependency reads or per-row charge borrows', async () => {
  const f = fixture(), tool = written(f, Array.from({ length: 80 }, (_, i) => `const item${i} = ${i};`).join('\n'));
  f.render(tool); await settled();
  const first = f.render(tool), valid = Object.getOwnPropertyDescriptor(CardLayout.prototype, 'isValid')!;
  const retain = DataCharge.prototype.retain, release = DataCharge.prototype.release;
  let dependencies = 0, retains = 0, releases = 0;
  Object.defineProperty(CardLayout.prototype, 'isValid', { ...valid, get() { dependencies++; return valid.get!.call(this); } });
  DataCharge.prototype.retain = function() { retains++; return retain.call(this); };
  DataCharge.prototype.release = function() { releases++; return release.call(this); };
  let same = true;
  try { for (let i = 0; i < 10; i++) same = (f.render(tool) === first) && same; }
  finally { Object.defineProperty(CardLayout.prototype, 'isValid', valid); DataCharge.prototype.retain = retain; DataCharge.prototype.release = release; }
  assert.equal(dependencies, 0, 'unchanged geometry identity requires no dependency walk');
  assert.ok(retains < 300 && releases < 300, 'row-charge work must not scale with the retained body');
  assert.equal(same, true);
  console.log(JSON.stringify({ warmPreparedRows: { rows: first.length, frames: 10, dependencies, retains, releases, same } }));
});

test('prepared host rapid collapsed output updates bound both logical sections before full expansion without source work', async () => {
  const f = fixture(), args = { command: 'UNIQUE_COLLAPSED_COMMAND' }, tool = f.tool('bash', args);
  const terminal = { rows: 24 }; Object.assign(f.ui, { terminal });
  tool.setArgsComplete(); f.render(tool); await settled();
  const segment = Intl.Segmenter.prototype.segment;
  let output = 0, reminder = 0, command = 0;
  Intl.Segmenter.prototype.segment = function(text) {
    if (text.startsWith('OUTPUT_ROW_')) output++;
    if (text.startsWith('REMINDER_ROW_')) reminder++;
    if (text.startsWith(args.command)) command++;
    return segment.call(this, text);
  };
  const before = sourceCounts(f), originalArgs = JSON.stringify(tool.args);
  let saved = '';
  try {
    for (let update = 0; update < 6; update++) {
      saved = [...Array.from({ length: 200 }, (_, i) => `OUTPUT_ROW_${i}_${update}`), '', '<system-reminder>',
        ...Array.from({ length: 200 }, (_, i) => `REMINDER_ROW_${i}_${update}`), '</system-reminder>'].join('\n');
      const a = output, b = reminder;
      tool.updateResult({ content: [{ type: 'text', text: saved }] }, false);
      assert.ok(output - a <= 11 && reminder - b <= 11, `update ${update}: measured ${output - a} output/${reminder - b} reminder rows`);
      const rows = plain(f.render(tool));
      assert.ok(rows.some(row => row.includes(`OUTPUT_ROW_0_${update}`)) && rows.some(row => row.includes(`REMINDER_ROW_0_${update}`)));
      assert.equal(rows.filter(row => row.includes('Click to expand')).length, 2);
      assert.ok(!rows.some(row => row.includes('ROW_199_')));
      assert.equal(tool.result.content[0].text, saved, 'service preparation must not rewrite the original result');
    }
    const collapsed = [output, reminder];
    for (const width of [24, 100, 60]) f.render(tool, width);
    for (const height of [12, 40, 24]) { terminal.rows = height; f.document(); }
    assert.deepEqual([output, reminder], collapsed, 'warm, width and height-only document frames prepare no new service measurements');
    tool.setExpanded(true);
    const expanded = plain(f.render(tool));
    assert.ok(expanded.some(row => row.includes('OUTPUT_ROW_199_5')) && expanded.some(row => row.includes('REMINDER_ROW_199_5')));
    assert.equal(expanded.filter(row => row.includes('OUTPUT_ROW_')).length, 200);
    assert.equal(expanded.filter(row => row.includes('REMINDER_ROW_')).length, 200);
    const full = [output, reminder];
    tool.setExpanded(false); f.render(tool); tool.setExpanded(false); f.render(tool);
    assert.deepEqual([output, reminder], full, 'collapse reuses retained preview measurements');
    tool.setExpanded(true); f.render(tool);
    assert.equal(command, 0); assert.equal(JSON.stringify(tool.args), originalArgs);
    assert.equal(tool.result.content[0].text, saved);
    console.log(JSON.stringify({ collapsedServicePreparation: { updates: 6, collapsed, expanded: full, command } }));
  } finally { Intl.Segmenter.prototype.segment = segment; }
  await settled(); assert.deepEqual(sourceCounts(f), before);
});

for (const [label, initial, completed] of [
  ['modifier', '👍\ud83c', '👍🏽'], ['regional indicator', '🇦\ud83c', '🇦🇧'], ['ZWJ', '👩\u200d\ud83d', '👩‍💻'],
] as const) test(`review R1: actual host surrogate-completed ${label} renders like one complete command`, async () => {
  const f = fixture(), streamed = f.tool('bash', { command: initial });
  f.render(streamed, 9); await settled();
  streamed.updateArgs({ command: completed });
  const actual = plain(f.render(streamed, 9)).filter(row => row !== '');
  const reference = f.tool('bash', { command: completed });
  const expected = plain(f.render(reference, 9)).filter(row => row !== '');
  assert.deepEqual(actual, expected, 'streaming must not wrap or paint within the completed grapheme');
  assert.equal(streamed.args.command, completed); assert.equal(f.env.pi.length, 0);
});

for (const occupied of [true, false]) test(`syntax host: cached Follow Pi rollback from native ${occupied ? 'with both DATA credits occupied' : '(control: free credits)'}`, async () => {
   const f = fixture(true), owned = 'gruvbox-dark';
  const tool = written(f, 'const rollback = 1;'); f.render(tool); await settled();
  answer(f, 0, 'const rollback = 1;'); await settled(); f.render(tool); await settled();
  const key = f.env.keys[0]!;
  assert.equal(f.sources.displayBasis(key)?.palette, 'pi:1:truecolor', 'initial Follow Pi display');
  const initialRows = f.render(tool);
   f.env.selected = palettePreference(owned); f.adapter.syntaxMetadataChanged(); await settled();
  f.render(tool); await settled(); f.render(tool); await settled();
  assert.equal(f.sources.displayBasis(key)?.palette, `theme:${owned}:owned-palette-v5:${owned}:truecolor`, 'owned palette display');
  if (occupied) {
    for (const command of ['echo held-one', 'echo held-two']) { const held = f.tool('bash', { command }); held.setArgsComplete(); f.render(held); }
    await settled(); assert.equal(f.calls.length, 3, 'both physical DATA credits held by unrelated SOURCE');
  }
  const styles = f.env.styleRequests.length, sources = f.calls.length;
  f.env.selected = { kind: 'pi', variant: 'dark' }; f.adapter.syntaxMetadataChanged(); await settled();
  f.render(tool); await settled(); f.render(tool); await settled();
  assert.equal(f.env.styleRequests.length, styles, 'Follow Pi styles are cached');
  assert.equal(f.calls.length, sources);
   assert.match(f.sources.displayBasis(key)?.palette ?? '', /^pi:/, 'cached Follow Pi rollback publishes before unrelated work settles');
  assert.deepEqual(f.render(tool), initialRows, 'actual card restores exact Follow Pi text, colors and attributes');
  const warm = counts(f); for (let i = 0; i < 10; i++) f.render(tool); await settled();
  assert.deepEqual(counts(f), warm, 'cached rollback does not repeat source or classifier work on warm frames');
});

test('compatible third-party file renderers keep file cards while self-shell visibility stays native-owned', async () => {
  const f = fixture(true);
  const args = { path: '/tmp/foreign-write.ts', content: 'const foreign = 1;\n' };
  const result = { content: [{ type: 'text' as const, text: 'FOREIGN_RESULT' }], isError: false };
  let selfCall = 0, selfResult = 0, mixedResult = 0;
  const selfDefinition = {
    ...createWriteToolDefinition('/tmp'),
    renderShell: 'self' as const,
    renderCall: (_args: unknown, _theme: unknown) => { selfCall++; return new Text('FOREIGN_CALL', 0, 0); },
    renderResult: (_result: unknown) => { selfResult++; return new Text('FOREIGN_RESULT', 0, 0); },
  } as ToolDefinition;
  const self = f.tool('write', args, selfDefinition);
  self.updateResult(result, false);
  self.setExpanded(true);
  const selfRows = plain(f.render(self, 80)).join('\n');
  assert.match(selfRows, /← Wrote foreign-write\.ts/u);
  assert.match(selfRows, /foreign/iu);
  assert.equal(self.getCallRenderer(), selfDefinition.renderCall, 'foreign call callback stays installed');
  assert.equal(self.getResultRenderer(), selfDefinition.renderResult, 'foreign result callback stays installed');
  assert.ok(selfCall > 0 && selfResult > 0, 'actual-width self visibility uses the foreign renderer callbacks');

  const lazy = resolvePublicFileToolDefinition('write', createWriteToolDefinition('/tmp')) as ToolDefinition;
  const foreignResult = (_result: unknown) => { mixedResult++; return new Text('MIXED_FOREIGN_RESULT', 0, 0); };
  const mixedDefinition = { ...lazy, renderResult: foreignResult } as ToolDefinition;
  const mixed = f.tool('write', { path: '/tmp/mixed-write.ts', content: 'const mixed = 1;\n' }, mixedDefinition);
  mixed.updateResult(result, false);
  const deferredCall = mixed.callRendererComponent as unknown as { render(width: number): string[]; component?: { render(width: number): string[] } };
  deferredCall.render(80);
  const nativeCall = deferredCall.component;
  assert.ok(nativeCall, 'the mixed pair can retain its already materialized stock call component');
  let nativeCallRenders = 0;
  const renderNativeCall = nativeCall.render.bind(nativeCall);
  nativeCall.render = (width) => { nativeCallRenders++; return renderNativeCall(width); };
  const mixedCallsBeforePresentation = mixedResult;
  f.render(mixed, 80); await settled();
  const mixedRows = plain(f.render(mixed, 80)).join('\n');
  assert.match(mixedRows, /← Wrote mixed-write\.ts/u, 'a mixed stock/third-party pair retains the compatible preview');
  assert.match(mixedRows, /1 const mixed = 1;/u, 'the bounded source rows remain visible');
  assert.equal(mixed.getResultRenderer(), foreignResult, 'mixed-pair callback is not wrapped or removed');
  assert.equal(mixedResult, mixedCallsBeforePresentation, 'the custom file card does not add foreign result-render work');
  deferredCall.render(80);
  assert.equal(nativeCallRenders, 1, 'presenting a mixed pair does not evict its already materialized stock half');

  let boxCall = 0, boxResult = 0;
  const boxDefinition = {
    ...createWriteToolDefinition('/tmp'),
    renderCall: (_args: unknown, _theme: unknown) => { boxCall++; const box = new Box(); box.addChild(new Text('BOX_CALL', 0, 0)); return box; },
    renderResult: (_result: unknown) => { boxResult++; const box = new Box(); box.addChild(new Text('BOX_RESULT', 0, 0)); return box; },
  } as ToolDefinition;
  const box = f.tool('write', { path: '/tmp/box-write.ts', content: 'const boxed = 2;\n' }, boxDefinition);
  box.updateResult(result, false); box.setExpanded(true);
  const callbacksBeforePresentation = [boxCall, boxResult];
  const boxRows = plain(f.render(box, 80)).join('\n');
  assert.match(boxRows, /← Wrote box-write\.ts/u, 'a third-party Box renderer keeps the compatible full file card');
  assert.match(boxRows, /boxed/u);
  assert.equal(box.getCallRenderer(), boxDefinition.renderCall);
  assert.equal(box.getResultRenderer(), boxDefinition.renderResult);
  assert.deepEqual([boxCall, boxResult], callbacksBeforePresentation, 'custom Box presentation adds no foreign renderer work');

  const hiddenDefinition = {
    ...createWriteToolDefinition('/tmp'),
    renderShell: 'self' as const,
    renderCall: (_args: unknown, _theme: unknown) => new Text('', 0, 0),
    renderResult: (_result: unknown) => new Text('', 0, 0),
  } as ToolDefinition;
  const hidden = f.tool('write', { path: '/tmp/hidden-foreign.ts', content: 'const hidden = 1;\n' }, hiddenDefinition);
  hidden.updateResult(result, false);
  hidden.setExpanded(true);
  assert.deepEqual(f.render(hidden, 80), [], 'an empty self renderer remains hidden rather than being replaced by a custom card');
});

test('native and hidden file successes consume rolling recency without changing their presentation', async () => {
  const f = fixture(false, false, { cards: ['edit'] });
  try {
    f.adapter.beginFileTurn();
    const entries: ReturnType<typeof f.tool>[] = [];
    const stringField = (tool: ReturnType<typeof f.tool>, name: string) => {
      const value = Reflect.get(tool, name);
      if (typeof value !== 'string') throw new TypeError(`Expected ${name} to be a string`);
      return value;
    };
    for (let i = 0; i < 9; i++) entries.push(f.tool('write', { path: `window-${i}.ts`,
      content: Array.from({ length: 12 }, (_, row) => `const window_${i}_row_${row} = ${i};`).join('\n') }));
    const native = f.tool('edit', { path: 'window-native.ts', edits: [{ oldText: 'before', newText: 'after' }] });
    entries.push(native);
    for (const tool of entries) f.render(tool, 80);
    for (const tool of [...entries].reverse()) f.adapter.completeFileCall(stringField(tool, 'toolCallId'));
    for (const tool of [...entries].reverse()) {
      const result = stringField(tool, 'toolName') === 'write'
        ? { content: [{ type: 'text' as const, text: 'saved' }], isError: false }
        : { content: [{ type: 'text' as const, text: 'saved' }], isError: false, details: { diff: '-1 before\n+1 after' } };
      tool.updateResult(result, false);
    }
    const nativeBefore = f.render(native, 80);

    const hidden = f.tool('write', { path: 'window-hidden.ts', content: 'const hidden = true;' });
    f.render(hidden, 80);
    hidden.updateResult({ content: [{ type: 'text', text: 'saved' }], isError: false }, false);
    hidden.hideComponent = true;
    f.ui.removeChild(hidden);
    f.adapter.completeFileCall(stringField(hidden, 'toolCallId'));
    f.ui.addChild(hidden);
    const hiddenBefore = f.render(hidden, 80);

    const newest = f.tool('write', { path: 'window-newest.ts', content: 'const newest = true;' });
    f.render(newest, 80);
    f.adapter.completeFileCall(stringField(newest, 'toolCallId'));
    newest.updateResult({ content: [{ type: 'text', text: 'saved' }], isError: false }, false);
    f.adapter.finishFileTurn();

    assert.deepEqual(f.render(native, 80), nativeBefore, 'native override output remains native across window accounting');
    assert.deepEqual(f.render(hidden, 80), hiddenBefore, 'hidden file output remains hidden across window accounting');
    hidden.hideComponent = false;
    const nextTurn = f.tool('write', { path: 'window-next-turn.ts', content: 'const next_turn = true;' });
    f.adapter.beginFileTurn(); f.render(nextTurn, 80); f.adapter.completeFileCall(nextTurn.toolCallId);
    nextTurn.updateResult({ content: [{ type: 'text', text: 'saved' }], isError: false }, false); f.adapter.finishFileTurn();
    const automatic = [...entries.slice(0, 9), hidden, newest, nextTurn];
    automatic.forEach(tool => f.render(tool, 80));
    await settled();
    const views = automatic.map(tool => plain(f.render(tool, 80)).join('\n'));
    for (const index of [0, 1, 2]) {
      assert.match(views[index]!, new RegExp(`Wrote window-${index}\\.ts`), 'demotion preserves the known heading');
      assert.doesNotMatch(views[index]!, new RegExp(`window_${index}_row_11`), `older successful write ${index} must be demoted by all later calls`);
    }
    for (const index of [3, 4, 5, 6, 7, 8, 9, 10, 11]) assert.match(views[index]!, /Wrote window-/,
      `classified heading for the remaining visible writes: ${index}`);
    for (const index of [3, 4, 5, 6, 7, 8]) assert.match(views[index]!, new RegExp(`window_${index}_row_11`),
      `a saved write inside the latest-ten window retains its full body: ${index}`);
  } finally { f.adapter.restore(); }
});

test('target refusal leaves the warm sibling presentation cache built on its own visit', async () => {
  const f = fixture(true);
  const originalUpdate = CardSources.prototype.updateDisplay;
  let sibling: ReturnType<typeof f.tool> | undefined, target: ReturnType<typeof f.tool> | undefined;
  let denyTarget = false, siblingUpdates = 0;
  CardSources.prototype.updateDisplay = function(owner, input) {
    if (owner === sibling) siblingUpdates++;
    if (owner === target && denyTarget) return false;
    return originalUpdate.call(this, owner, input);
  };
  const result = { content: [{ type: 'text' as const, text: 'saved' }], isError: false };
  try {
    sibling = f.tool('write', { path: '/tmp/warm-sibling.ts', content: Array.from({ length: 14 }, (_, index) => `const warm_sibling_row_${index} = ${index};`).join('\n') }, createWriteToolDefinition('/tmp'));
    sibling.updateResult(result, false); sibling.setExpanded(true);
    f.render(sibling, 80); await settled();
    const warmRows = plain(f.render(sibling, 80)).join('\n');
    assert.match(warmRows, /warm_sibling_row_13/u, 'the unrelated sibling has an admitted full tail before target refusal');
    const warmedBuilds = f.adapter.cacheStats().builds;

    target = f.tool('write', { path: '/tmp/refused-target.ts', content: 'const refused_target = 2;\n' }, createWriteToolDefinition('/tmp'));
    denyTarget = true;
    target.updateResult(result, false); target.setExpanded(true); await settled();
    const refusalRows = plain(f.render(target, 80)).join('\n');
    assert.match(refusalRows, /budget/u, 'the target receives a controlled normal construction refusal');

    const buildsBeforeSiblingVisit = f.adapter.cacheStats().builds;
    assert.ok(buildsBeforeSiblingVisit >= warmedBuilds, 'target refusal may build or release only its own presentation');
    siblingUpdates = 0;
    const before = f.adapter.cacheStats().builds;
    const siblingAfter = plain(f.render(sibling, 80)).join('\n');
    const after = f.adapter.cacheStats().builds;
    assert.match(siblingAfter, /warm_sibling/u, 'the sibling retains its full rows after target refusal');
    assert.equal(siblingUpdates, 0, 'the sibling-only render does not re-admit its saved source');
    assert.equal(after, before, 'the sibling-only render does not rebuild its warm layout after target notification');
  } finally {
    CardSources.prototype.updateDisplay = originalUpdate;
    f.adapter.restore();
  }
});

for (const kind of ['write', 'edit'] as const) for (const refusal of ['palette', 'paint'] as const)
test(`supported collapsed ${kind} preview reports refused ${refusal} and recovers without expansion`, async () => {
  const f = fixture(false, false, {}, undefined, false, true);
  f.env.enabled = false; await f.sources.setEnabled(false);
  f.env.selected = { kind: 'theme', id: 'gruvbox', variant: 'dark' }; f.adapter.syntaxMetadataChanged(); await settled();
  const marker = `F2_PAINT_REFUSAL_${kind}_PREVIEW`, content = `const ${marker} = 1;`;
  const work = observeSyntaxLocalWork(text => text.includes(marker)), probe = paintFundingProbe(f, refusal);
  const geometryFunding = f.sources.geometryFunding; let denyLayout = false;
  f.sources.geometryFunding = group => {
    const funding = geometryFunding.call(f.sources, group);
    return funding && { budget: funding.budget, grant: bytes => denyLayout && f.env.depth > 0 ? undefined : funding.grant(bytes) };
  };
  const updateDisplay = CardSources.prototype.updateDisplay; let acceptedPreviewInputs = 0;
  CardSources.prototype.updateDisplay = function (owner, input) {
    const accepted = updateDisplay.call(this, owner, input);
    if (accepted && input.kind === 'file' && input.viewMode === 'preview') acceptedPreviewInputs++;
    return accepted;
  };
  try {
    const tool = f.tool(kind, kind === 'write' ? { path: 'preview-retry.ts', content }
      : { path: 'preview-retry.ts', oldText: 'old', newText: content },
      kind === 'write' ? createWriteToolDefinition('/tmp') : createEditToolDefinition('/tmp'), true);
    tool.updateResult({ content: [{ type: 'text', text: 'saved' }], isError: false,
      ...(kind === 'edit' ? { details: { diff: `@@ -1 +1 @@\n-old\n+${content}` } } : {}) }, false);
    f.render(tool, 60); await settled();
    const refused = plain(f.render(tool, 60)).join('\n');
    assert.ok(acceptedPreviewInputs > 0, 'CardSources accepted the supported collapsed preview');
    assert.ok(probe.snapshot().deniedPreparationBytes > 0, `the actual preview ${refusal} grant was refused`);
    assert.match(refused, /unavailable within the current\s+preparation\s+or\s+paint\s+budget/u);
    assert.ok(!refused.includes(marker), 'unpainted preview source is not exposed through a fallback');
    const before = { ...work.snapshot(), requests: f.calls.length, styles: f.env.styleRequests.length };
    const requests = f.ui.requests;
    for (let i = 0; i < 3; i++) { f.render(tool, 60); await settled(); }
    assert.equal(f.ui.requests, requests, 'refused previews do not create a frame loop');
    probe.recover(); denyLayout = true; f.render(tool, 60); await settled();
    assert.equal(f.ui.requests, requests + 1, 'preview paint recovery requests one frame');
    assert.match(plain(f.render(tool, 60)).join('\n'), /unavailable within the current\s+geometry\s+budget/u);
    for (let i = 0; i < 3; i++) { f.render(tool, 60); await settled(); }
    assert.equal(f.ui.requests, requests + 1, 'continued preview geometry refusal does not rearm status frames');
    denyLayout = false;
    const recovered = plain(f.render(tool, 60)).join('\n'); await settled();
    assert.ok(recovered.includes(marker), `same collapsed preview recovers without expansion: ${recovered}`);
    assert.equal(probe.snapshot().deniedLogicalBytes, 0, 'preview recovery requests no duplicate logical grant');
    assert.deepEqual({ ...work.snapshot(), requests: f.calls.length, styles: f.env.styleRequests.length }, before,
      'preview paint recovery does not remeasure or request SOURCE/STYLE');
  } finally {
    denyLayout = false; probe.allow(); CardSources.prototype.updateDisplay = updateDisplay;
    probe.restore(); work.restore();
  }
});

test('same-source palette updates reuse the charged file descriptor under construction pressure', async () => {
  const f = fixture(false, false, {}, undefined, false, true);
  f.env.enabled = false; await f.sources.setEnabled(false);
  f.env.selected = { kind: 'theme', id: 'gruvbox', variant: 'dark' }; f.adapter.syntaxMetadataChanged(); await settled();
  const marker = 'RETAINED_DESCRIPTOR_PALETTE', text = `const ${marker} = 1;`;
  const tool = f.tool('read', { path: 'retained-descriptor.txt' }, createReadToolDefinition('/tmp'));
  tool.updateResult({ content: [{ type: 'text', text }], isError: false }, false); tool.setExpanded(true);
  f.render(tool); await settled();
  assert.ok(plain(f.render(tool)).join('\n').includes(text), 'a full display is already funded');
  const work = observeSyntaxLocalWork(source => source.includes(marker)), probe = paintFundingProbe(f);
  const updateDisplay = CardSources.prototype.updateDisplay; let updates = 0;
  CardSources.prototype.updateDisplay = function (owner, input) { updates++; return updateDisplay.call(this, owner, input); };
  try {
    probe.recover();
    f.env.selected = { kind: 'theme', id: 'nord', variant: 'dark' }; f.adapter.syntaxMetadataChanged();
    tool.invalidate(); await settled();
    f.render(tool); await settled();
    const rows = plain(f.render(tool)).join('\n');
    assert.ok(updates > 0, 'the palette change reaches the actual update boundary');
    assert.ok(rows.includes(text), `the accepted body survives with no duplicate descriptor funds: ${rows}`);
    assert.equal(probe.snapshot().deniedLogicalBytes, 0, 'same-source palette update reuses its descriptor charge');
    assert.equal(work.snapshot().sourceSegments, 0, 'palette replacement retains source row measurements');
  } finally {
    CardSources.prototype.updateDisplay = updateDisplay; probe.allow(); probe.restore(); work.restore();
  }
});

for (const refusal of ['palette', 'paint'] as const) test(`bash transition: refused first ${refusal} keeps compact arguments until ordinary recovery`, async () => {
  const f = fixture(false, false, {}, undefined, false, true);
  f.env.selected = { kind: 'theme', id: 'gruvbox', variant: 'dark' }; f.adapter.syntaxMetadataChanged();
  const probe = paintFundingProbe(f, refusal);
  try {
    const tool = f.tool('bash', { command: 'echo BASH_PAINT_TRANSITION' }, createBashToolDefinition('/tmp'));
    tool.setExpanded(true);
    assert.ok(probe.snapshot().deniedPreparationBytes > 0, 'a real card palette/paint reservation is refused');
    const fallback = plain(f.render(tool)).join('\n');
    assert.match(fallback, /⚙ bash/u); assert.match(fallback, /BASH_PAINT_TRANSITION/u);
    assert.doesNotMatch(fallback, /┃/u);
    const work = counts(f), requests = f.ui.requests;
    for (let index = 0; index < 4; index++) f.render(tool);
    assert.deepEqual(counts(f), work, 'compact frames do not retry source preparation');
    assert.equal(f.ui.requests, requests, 'compact refusal does not create a repaint loop');
    probe.allow(); tool.updateArgs({ ...tool.args, description: 'RECOVERED_PAINT' });
    const recovered = plain(f.render(tool)).join('\n');
    assert.match(recovered, /┃/u); assert.match(recovered, /BASH_PAINT_TRANSITION/u);
    assert.match(recovered, /RECOVERED_PAINT/u);
    assert.equal(f.env.pi.length, 0, 'Bash does not use the Pi classifier while switching presentation');
  } finally { probe.allow(); probe.restore(); }
});

test('bash transition: refused geometry uses compact spacing and recovers without source work', async () => {
  const f = fixture(), tool = f.tool('bash', { command: 'echo GEOMETRY_TRANSITION' }, createBashToolDefinition('/tmp'));
  const next = f.tool('grep', { pattern: 'AFTER_BASH' });
  const funding = f.sources.geometryFunding;
  let denied = 0, blocked = true;
  f.sources.geometryFunding = group => {
    const available = funding.call(f.sources, group);
    return available && { budget: available.budget, grant(bytes) {
      if (blocked && f.env.depth > 0) { denied++; return undefined; }
      return available.grant(bytes);
    } };
  };
  try {
    assert.match(plain(f.render(tool)).join('\n'), /⚙ bash/u);
    assert.ok(denied > 0, 'the frame actually fails geometry admission');
    assert.notEqual(f.render(next)[0], '', 'the rendered compact predecessor contributes no framed gap');
    const before = sourceCounts(f);
    blocked = false;
    const recovered = plain(f.render(tool)).join('\n');
    assert.match(recovered, /┃/u); assert.match(recovered, /GEOMETRY_TRANSITION/u);
    assert.equal(f.render(next)[0], '', 'the recovered frame contributes the ordinary separator');
    assert.deepEqual(sourceCounts(f), before, 'layout recovery does not prepare or classify source again');
  } finally { f.sources.geometryFunding = funding; }
});

for (const expanded of [false, true]) test(`bash transition: executing compact refusal shares the spinner and retires on frame takeover (${expanded})`, t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  t.mock.method(performance, 'now', () => Date.now());
  const f = fixture(false), tool = f.tool('bash', { command: 'echo SPINNER_TRANSITION' }, createBashToolDefinition('/tmp'));
  tool.markExecutionStarted(); tool.setExpanded(expanded);
  const funding = f.sources.geometryFunding;
  let blocked = true;
  f.sources.geometryFunding = group => {
    const available = funding.call(f.sources, group);
    return available && { budget: available.budget, grant(bytes: number) {
      return blocked && f.env.depth > 0 ? undefined : available.grant(bytes);
    } };
  };
  try {
    const glyph = () => plain(f.document()).find(row => row.includes(' bash '))?.[1];
    assert.match(glyph() ?? '', /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/u, 'executing compact Bash uses the existing spinner, not a static gear');
    const builds = f.adapter.cacheStats().builds, requests = f.ui.requests, work = sourceCounts(f), seen = new Set<string>();
    for (let index = 0; index < 6; index++) {
      t.mock.timers.tick(80); seen.add(glyph() ?? '');
    }
    assert.ok(seen.size > 2, 'native document visits advance the shared spinner phase');
    assert.equal(f.adapter.cacheStats().builds, builds, 'warm spinner frames reuse the summary body');
    assert.equal(f.ui.requests, requests, 'regular document visits suppress extra fallback requests');
    assert.deepEqual(sourceCounts(f), work, 'spinner frames repeat no source preparation');
    blocked = false;
    assert.match(plain(f.document()).join('\n'), /┃.*SPINNER_TRANSITION/u);
    assert.equal(f.adapter.cacheStats().byKind.summary.entries, 0, 'the full frame releases its interim summary');
    const after = f.ui.requests;
    t.mock.timers.tick(1000);
    assert.equal(f.ui.requests, after, 'a running full Bash frame leaves no compact spinner deadline');
  } finally { f.sources.geometryFunding = funding; f.adapter.restore(); }
});

for (const palette of ['owned', 'pi'] as const) for (const kind of ['write', 'edit', 'read'] as const)
  for (const firstRepaint of ['before', 'after'] as const)
  test(`host native Off settles with the published ${palette} ${kind} source (first visit ${firstRepaint} local preparation)`, async () => {
    const f = fixture(true), content = '// OFF_FILE_SOURCE\nconst x=1;';
    if (palette === 'owned') { f.env.selected = palettePreference('github-dark'); f.adapter.syntaxMetadataChanged(); }
    const tool = kind === 'write' ? written(f, content) : f.tool(kind, kind === 'edit'
      ? { path: 'a.ts', oldText: content, newText: content.replace('x=1', 'x=2') } : { path: 'a.ts' });
    if (kind !== 'write') tool.updateResult({ content: [{ type: 'text', text: content }], isError: false,
      ...(kind === 'edit' ? { details: { diff: ' 1 // OFF_FILE_SOURCE\n-2 const x=1;\n+2 const x=2;' } } : {}) }, false);
    if (kind === 'read') tool.setExpanded(true);
    f.render(tool); await settled(); assert.ok(f.calls.length > 0);
    for (let index = 0; index < f.calls.length; index++) {
      const source = (f.calls[index]!.request.sources as { text: string }[])[0]!;
      answer(f, index, source.text); await settled();
    }
    assert.match(plain(f.render(tool)).join('\n'), /OFF_FILE_SOURCE/u);
    const before = sourceCounts(f);
    f.env.enabled = false; f.sources.setEnabled(false); f.adapter.syntaxMetadataChanged();
    if (firstRepaint === 'after') await settled();
    f.render(tool); await settled();
    assert.match(plain(f.render(tool)).join('\n'), /OFF_FILE_SOURCE/u);
    assert.equal(f.calls.length, before[3]); assert.equal(f.env.observes, before[1]);
    if (palette === 'owned') assert.deepEqual(sourceCounts(f), before);
    const warm = sourceCounts(f), requests = f.ui.requests;
    for (let frame = 0; frame < 4; frame++) { f.render(tool); await settled(); }
    assert.deepEqual(sourceCounts(f), warm, 'settled native-Off frames repeat no source or Pi work');
    assert.equal(f.ui.requests, requests, 'settled native-Off frames do not request another frame');
  });
