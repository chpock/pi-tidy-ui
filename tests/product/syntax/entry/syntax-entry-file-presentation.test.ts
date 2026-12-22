import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Container, Image, Spacer, Text, getCapabilities, setCapabilities, type Component } from '@earendil-works/pi-tui';
import { cardGeometry } from '../../../../src/rendering/frame/card-frame.ts';
import { visibleWidth } from '@earendil-works/pi-tui';
import { hasHostInk } from '../../../fixtures/terminal/host-cells.ts';
import { createEditToolDefinition, createReadToolDefinition, createWriteToolDefinition, ToolExecutionComponent, type ToolRenderers } from '@earendil-works/pi-coding-agent';
import { type TidyUiRuntimeOptions } from '../../../../src/index.ts';
import { SourceExecution } from '../../../../src/highlighting/source-execution.ts';
import { CardSources } from '../../../../src/syntax/cards.ts';
import { createLazyNativeRendererResolver, DeferredRenderer, isDeferredStockFilePair } from '../../../../src/host/pi/lazy-native-renderers.ts';
import { dist, themes, UI, plainRows, fixture, rendererSet, writeSource, editToolDefinition, readOwner, writeOwner, editOwner, liveToolCallId, completeLiveFile, completeLiveRead, completeLiveWrite, clickFile, settled, observeNativeRendererCalls, assertNativeRendererCold, stopEntryFixtures } from './support/entry-fixture.ts';

afterEach(stopEntryFixtures);

function clickFileSummary(tool: ToolExecutionComponent) {
  return clickFile(tool, 0) ?? clickFile(tool, 1);
}

function observeNextRequest(root: UI) {
  const original = root.requestRender.bind(root), restore = () => { root.requestRender = original; };
  const ready = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => { restore(); reject(new Error('native edit preflight did not request its owning host render')); }, 1000);
    root.requestRender = function () { original(); clearTimeout(timeout); restore(); resolve(); };
  });
  return { ready, restore };
}

function weakDeferredInner(wrapper: object): WeakRef<object> {
  const inner = Reflect.get(wrapper, 'component') ?? Reflect.get(wrapper, 'inner') ?? (Reflect.get(wrapper, 'children') as Component[] | undefined)?.[0];
  assert.ok(inner && typeof Reflect.get(inner, 'render') === 'function', `capture the materialized native child from ${Reflect.get(wrapper, 'constructor')?.name} with keys ${Reflect.ownKeys(wrapper).join(',')}`);
  return new WeakRef(inner as object);
}

test('expanded read uses saved text, keeps stock callbacks cold, and retains Pi fallbacks', async () => {
  const preparations: unknown[] = [];
  const h = fixture('tui', false, undefined, undefined, receipt => preparations.push(receipt));
  try {
    await h.ready; await h.start();
    const args = { path: 'read-saved-text.ts', offset: 41 }, callbacks = { call: 0, result: 0 };
    const owner = readOwner(h, 'read-saved-text', args, callbacks), native = observeNativeRendererCalls(owner, callbacks);
    owner.setArgsComplete();
    const result = { content: [{ type: 'text' as const, text: 'const READ_SAVED_SENTINEL = 41;\nconst secondLine = READ_SAVED_SENTINEL + 1;\n[Showing lines 41-42 of 100. Use offset=43 to continue.]' }], isError: false };
    owner.updateResult(result, false);  native.install();

    const collapsed = plainRows(owner.render(80));
    assert.match(collapsed, /→ read read-saved-text\.ts \[offset=41\]/u, 'active collapsed read uses the existing owned compact summary');
    assert.doesNotMatch(collapsed, /READ_SAVED_SENTINEL/u);
    assert.equal(preparations.length, 0, 'collapsed read does not prepare or classify saved result text');
    assert.equal(native.calls.result, 0, 'the owned compact read does not render Pi result components');
    assert.deepEqual(callbacks, { call: 0, result: 0 }, 'owned compact read invokes neither stock renderer callback');

    h.root.selection = true;
    assert.equal(clickFileSummary(owner)?.handled, undefined, 'active terminal selection prevents compact read toggling');
    assert.equal(Reflect.get(owner, 'expanded'), false, 'selection leaves compact read state unchanged');
    h.root.selection = false;
    assert.equal(clickFileSummary(owner)?.handled, true, 'the compact read summary is a click target');
    assert.equal(Reflect.get(owner, 'expanded'), true, 'clicking the read summary opens the owned full card');
     native.install();
    await settled();
    const expanded = plainRows(owner.render(80));
    assert.match(expanded, /→ Read/u);
    assert.match(expanded, /41.*READ_SAVED_SENTINEL/u);
    assert.match(expanded, /42.*secondLine/u);
    assert.match(expanded, /\[Showing lines 41-42 of 100\. Use offset=43 to continue\.\]/u);
    assert.doesNotMatch(expanded, /^\s*(?:\+|-) /mu, 'read uses a single plain-code pane, not a diff');
    assert.equal(Reflect.get(owner, 'args'), args, 'rendering retains the exact saved arguments');
    assert.equal(Reflect.get(owner, 'result'), result, 'rendering retains the exact saved tool result');
    assert.equal(preparations.some(value => (value as { phase?: unknown }).phase === 'updated'), true,
      'expanded read prepares its saved body through CardSources');
    assert.equal(native.calls.result, 0, 'the expanded owned read does not render Pi result components');
    assert.deepEqual(callbacks, { call: 0, result: 0 }, 'owned expanded read invokes neither stock renderer callback');

    assert.equal(clickFile(owner, 2)?.handled, true, 'clicking the full read card collapses it');
    assert.equal(Reflect.get(owner, 'expanded'), false);
     native.install();
    await settled();
    const collapsedAgain = plainRows(owner.render(80));
    assert.match(collapsedAgain, /→ read read-saved-text\.ts \[offset=41\]/u);
    assert.doesNotMatch(collapsedAgain, /READ_SAVED_SENTINEL/u, 'collapse hides the full presentation');

    await h.appearance(false);
    owner.setExpanded(true);  native.install();
    const offRows = owner.render(80).join('\n');
    assert.match(offRows, /READ_SAVED_SENTINEL/u, 'Appearance Off retains Pi saved-result presentation');
    assert.ok(native.calls.result > 0, 'Appearance Off is a positive native result-render control');
    assert.ok(callbacks.call > 0 && callbacks.result > 0, `Appearance Off positively invokes both stock callbacks: ${JSON.stringify(callbacks)}`);
  } finally { await h.stop(); }
});

test('read shows the saved image capability warning without treating it as source', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const owner = readOwner(h, 'image-model-notice', { path: 'saved-pixel.png' });
    owner.setArgsComplete();
    const result = { content: [{ type: 'text' as const, text: 'Read image file [image/png]' }], isError: false,
      details: { imageUnsupportedByModel: 'previous-text-model' } };
    owner.updateResult(result, false);
    const warning = /does not support images; it saw a placeholder instead/u;
    assert.match(plainRows(owner.render(100)), warning);
    owner.setExpanded(true);
    await settled();
    const rows = owner.render(100).map(row => plainRows([row]));
    assert.ok(rows.some(row => /1.*Read image file/u.test(row)), 'saved text still uses the numbered pane');
    assert.equal(rows.filter(row => warning.test(row)).length, 1, 'the expanded warning is separate and appears once');
    assert.ok(rows.every(row => !warning.test(row) || !/\b1\b/u.test(row)), 'the warning is not another source line');
    assert.equal(Reflect.get(owner, 'result') === result, true, 'display must not rewrite the saved tool result');
    assert.equal(result.content[0]?.text, 'Read image file [image/png]');
    for (const details of [undefined, { imageUnsupportedByModel: 3 }, { imageUnsupportedByModel: '   ' }]) {
      owner.setExpanded(false);
      owner.updateResult({ ...result, details }, false);
      assert.doesNotMatch(plainRows(owner.render(100)), warning);
      owner.setExpanded(true);
      await settled();
      assert.doesNotMatch(plainRows(owner.render(100)), warning);
    }
  } finally { await h.stop(); }
});

test('pending and failed read cards stay owned when saved arguments have no path', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const pendingCalls = { call: 0, result: 0 }, pending = readOwner(h, 'read-no-path-pending', {}, pendingCalls);
    pending.setArgsComplete(); pending.setExpanded(true); await settled();
    const pendingRows = plainRows(pending.render(80));
    assert.ok(pendingRows.includes('→ Read') && pendingRows.includes('Waiting for file content.'));
    assert.deepEqual(pendingCalls, { call: 0, result: 0 });

    const errorCalls = { call: 0, result: 0 }, failed = readOwner(h, 'read-no-path-error', {}, errorCalls);
    failed.setArgsComplete(); failed.updateResult({ content: [{ type: 'text', text: 'READ_ERROR_WITHOUT_PATH' }], isError: true }, false);
    failed.setExpanded(true); await settled();
    const failedRows = plainRows(failed.render(80));
    assert.ok(failedRows.includes('→ Read') && failedRows.includes('READ_ERROR_WITHOUT_PATH'));
    assert.deepEqual(errorCalls, { call: 0, result: 0 }, 'a final error without a path cannot escape through stock renderers');
  } finally { await h.stop(); }
});

test('expanded pending read keeps its bounded waiting detail without invoking stock callbacks', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const callbacks = { call: 0, result: 0 }, owner = readOwner(h, 'read-pending', { path: 'pending-read.ts' }, callbacks);
    owner.setArgsComplete(); owner.setExpanded(true); await settled();
    const rows = plainRows(owner.render(80));
    assert.match(rows, /→ Read/u);
    assert.match(rows, /Waiting for file content\./u);
    assert.deepEqual(callbacks, { call: 0, result: 0 });
  } finally { await h.stop(); }
});

test('expanded read failures show saved error text while stock callbacks stay cold', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const args = { offset: 23 };
    const callbacks = { call: 0, result: 0 }, owner = readOwner(h, 'read-error', args, callbacks), native = observeNativeRendererCalls(owner, callbacks); owner.setArgsComplete();
    const result = { content: [{ type: 'text' as const, text: 'READ_ERROR_BODY\nREAD_ERROR_STACK' }], isError: true };
    owner.updateResult(result, false);
    assert.doesNotMatch(owner.render(80).join('\n'), /READ_ERROR_BODY|READ_ERROR_STACK/u);
    native.install();
    assert.equal(native.calls.result, 0, 'collapsed read error does not render Pi result components');
    owner.setExpanded(true);  native.install(); await settled();
    const rows = plainRows(owner.render(80));
    assert.match(rows, /→ Read/u); assert.match(rows, /READ_ERROR_BODY/u); assert.match(rows, /READ_ERROR_STACK/u);
    assert.equal(Reflect.get(owner, 'args'), args); assert.equal(Reflect.get(owner, 'result'), result);
    assert.equal(native.calls.result, 0, 'expanded read error does not render Pi result components');
    assert.equal(native.calls.call, 0, 'expanded read error does not render Pi call components');
    assert.deepEqual(callbacks, { call: 0, result: 0 }, 'owned read error invokes neither stock renderer callback');
  } finally { await h.stop(); }
});

test('expanded text-only read does not borrow Pi constructor spacers', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const owner = readOwner(h, 'read-text-only-spacer', { path: 'plain.ts' });
    owner.setArgsComplete(); owner.updateResult({ content: [{ type: 'text', text: 'const PLAIN_READ = true;' }], isError: false }, false); owner.setExpanded(true);
    const spacer = owner.children.find((child): child is Spacer => child instanceof Spacer);
    assert.ok(spacer, 'Pi supplies the constructor spacer in its public child list');
    let spacerCalls = 0;
    Reflect.set(spacer, 'render', () => { spacerCalls++; return ['READ_CONSTRUCTOR_SPACER']; });
    const rows = plainRows(owner.render(80));
    assert.match(rows, /const PLAIN_READ = true;/u);
    assert.doesNotMatch(rows, /READ_CONSTRUCTOR_SPACER/u, 'text-only read output excludes the constructor spacer');
    assert.equal(spacerCalls, 0, 'a text-only expanded read does not borrow the unrelated constructor spacer');
  } finally { await h.stop(); }
});

for (const failed of [false, true]) test(`expanded ${failed ? 'failed' : 'successful'} read reuses public Pi image children as unpadded protocol rows`, async () => {
  const previous = getCapabilities(); setCapabilities({ ...previous, images: 'kitty' });
  const h = fixture();
  try {
    await h.ready; await h.start();
    h.root.addChild(new Text('preceding visible row\nsecond visible row'));
    const callbacks = { call: 0, result: 0 }, owner = readOwner(h, 'read-image', { path: 'photo.png', offset: 1 }, callbacks), native = observeNativeRendererCalls(owner, callbacks);
    owner.setShowImages(true); owner.setImageWidthCells(30);
    owner.updateResult({ content: [
      { type: 'text', text: 'Read image: photo.png' },
      { type: 'image', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pWQAAAAASUVORK5CYII=', mimeType: 'image/png' },
    ], isError: failed }, false);
    const initialImages = owner.children.filter((child): child is Image => child instanceof Image);
    assert.equal(initialImages.length, 1, 'the SDK owns and supplies the public image child');
    const renderedWidths: number[] = [], nativeRows: string[][] = [], observedImages = new WeakSet<Image>();
    const observeImage = (image: Image) => {
      if (observedImages.has(image)) return;
      observedImages.add(image);
      const originalRender = image.render.bind(image) as (width: number) => string[];
      image.render = width => { renderedWidths.push(width); const rows = originalRender(width); nativeRows.push(rows); return rows; };
    };
    observeImage(initialImages[0]!);
    owner.render(80); native.install();
    assert.equal(renderedWidths.length, 0, 'collapsed read does not paint its image child');
    assert.deepEqual(callbacks, { call: 0, result: 0 }, 'owned image read does not invoke Pi text callbacks');
    owner.setExpanded(true);
    const images = owner.children.filter((child): child is Image => child instanceof Image);
    const spacers = owner.children.filter((child): child is Spacer => child instanceof Spacer);
    assert.equal(images.length, 1, 'expansion uses one current public image child');
    for (const image of images) observeImage(image);
    assert.ok(spacers.length > 0, 'the SDK supplies public reservation spacers around the image');
    const image = images[0]!;
    const imageIndex = owner.children.indexOf(image), imageSpacer = owner.children[imageIndex - 1];
    assert.ok(imageSpacer instanceof Spacer, 'Pi inserts the image reservation spacer immediately before its public Image child');
    const constructorSpacer = spacers.find(spacer => owner.children.indexOf(spacer) < imageIndex - 1);
    assert.ok(constructorSpacer, 'Pi also supplies an unrelated constructor spacer before the image block');
    const spacerRows = new Map<Spacer, readonly string[]>(), spacerCalls = new Map<Spacer, number>();
    for (const spacer of spacers) {
      const reservation = spacer.render(cardGeometry(80).contentWidth);
      spacerRows.set(spacer, reservation); spacerCalls.set(spacer, 0);
      Reflect.set(spacer, 'render', () => { spacerCalls.set(spacer, spacerCalls.get(spacer)! + 1); return reservation; });
    }
    const rows = owner.render(80);
    const geometry = cardGeometry(80);
    assert.deepEqual(renderedWidths, [geometry.contentWidth], 'the existing Image renders only at useful inner width');
    assert.equal(spacerCalls.get(imageSpacer), 1, 'the image block borrows its own immediately preceding reservation spacer');
    assert.equal(spacerCalls.get(constructorSpacer), 0, 'the unrelated Pi constructor spacer is not added to the card');
    assert.deepEqual(callbacks, { call: 0, result: 0 }, 'expanded image read remains in our saved-text presentation');
    const imageProtocolRows = nativeRows[0]!.filter(row => row.includes('\x1b_G') || row.includes('\x1b]1337;File='));
    assert.ok(nativeRows[0]!.length > 1, 'the fixture exercises a multi-row native image block');
    assert.ok(imageProtocolRows.length > 0, 'Pi produces a native Kitty or iTerm image protocol row');
    const prefix = `\x1b[0m\x1b[${geometry.contentX}C`;
    const expectedImageBlock = [...spacerRows.get(imageSpacer)!, ...nativeRows[0]!.map(row => !row ? ''
      : row.includes('\x1b_G') || row.includes('\x1b]1337;File=') ? prefix + row : row)];
    const firstProtocolInBlock = expectedImageBlock.findIndex(row => row.includes(prefix) && (row.includes('\x1b_G') || row.includes('\x1b]1337;File=')));
    const firstProtocolInOutput = rows.findIndex(row => row.includes(prefix) && (row.includes('\x1b_G') || row.includes('\x1b]1337;File=')));
    assert.ok(firstProtocolInBlock >= 0 && firstProtocolInOutput >= firstProtocolInBlock, 'the image protocol block is present in the card');
    const blockStart = firstProtocolInOutput - firstProtocolInBlock;
    assert.deepEqual(rows.slice(blockStart, blockStart + expectedImageBlock.length), expectedImageBlock,
      'image reservation rows, protocol continuations and surrounding order exactly match the current Pi child block');
    assert.ok(spacerRows.get(imageSpacer)!.length > 0 && spacerRows.get(imageSpacer)!.every(row => row === ''), 'the image reservation consists of literal empty rows');
    const imageProtocolRow = rows.findIndex(row => row.includes(prefix) && (row.includes('\x1b_G') || row.includes('\x1b]1337;File=')));
    const imageEvent = (y: number, height = rows.length, x = geometry.contentX) => owner.handleMouse({ type: 'click', button: 'left', x, y,
      screenX: x, screenY: y, width: 80, height, shift: false, alt: false, ctrl: false });
    assert.ok(imageProtocolRow >= 0, 'the owned output exposes the image row coordinate for hit testing');
    assert.equal(imageEvent(imageProtocolRow)?.handled, undefined, 'opaque protocol image rows are not hit-test targets');
    assert.equal(Reflect.get(owner, 'expanded'), true, 'clicking an image row cannot collapse the read');
    const plainFallbackImage = image.render;
    Reflect.set(image, 'render', () => ['plain image fallback']);
    const fallbackRows = plainRows(owner.render(80));
    assert.ok(fallbackRows.includes(`${' '.repeat(geometry.contentX)}plain image fallback`),
      'non-protocol image fallback aligns with the content column without framing');
    Reflect.set(image, 'render', plainFallbackImage);
    const interactiveRows = owner.render(80);
    assert.equal(interactiveRows[0], '', 'a multi-row predecessor contributes the ordinary nonzero separator');
    const textRow = interactiveRows.findIndex(row => row.includes('Read image: photo.png'));
    assert.ok(textRow >= 0);
    assert.equal(imageEvent(textRow, interactiveRows.length)?.handled, true, 'ordinary saved text rows remain clickable');
    assert.equal(Reflect.get(owner, 'expanded'), false, 'clicking saved text collapses the read');
    owner.setExpanded(true);
    const expandedRows = owner.render(80), bottomPaddingY = expandedRows.length - 1;
    assert.equal(imageEvent(0, expandedRows.length)?.handled, undefined, 'the nonzero predecessor separator is not a border hit');
    assert.equal(imageEvent(bottomPaddingY, expandedRows.length, 0)?.handled, undefined, 'exterior margin rows remain outside the hit target');
    assert.equal(Reflect.get(owner, 'expanded'), true);
    h.root.selection = true;
    assert.equal(imageEvent(bottomPaddingY, expandedRows.length)?.handled, undefined, 'active selection suppresses bottom-border toggling');
    assert.equal(Reflect.get(owner, 'expanded'), true);
    h.root.selection = false;
    assert.equal(imageEvent(bottomPaddingY, expandedRows.length)?.handled, true,
      'the actual final framed padding row remains clickable after the opaque image block and predecessor gap');
    assert.equal(Reflect.get(owner, 'expanded'), false, 'the bottom border collapses the expanded read');
    owner.setExpanded(true);
    const beforeZero = renderedWidths.length;
    assert.equal(cardGeometry(0).contentWidth, 0, 'the test width has no usable image content columns');
    owner.render(0);
    assert.equal(renderedWidths.length, beforeZero, 'zero usable content width never calls Image.render');
    owner.setShowImages(false);
    const hiddenImageRows = plainRows(owner.render(80));
    assert.equal(owner.children.filter(child => child instanceof Image).length, 0, 'Pi may rebuild the current image children when images are hidden');
    assert.match(hiddenImageRows, /Read image: photo\.png/u, 'saved textual context remains visible when images are hidden');
    assert.equal(hiddenImageRows.includes('\x1b_G') || hiddenImageRows.includes('\x1b]1337;File='), false);
    owner.setShowImages(true);
    owner.setImageWidthCells(35);
    assert.equal(owner.children.filter(child => child instanceof Image).length, 1, 'the rebuilt Pi display supplies one image child, not a duplicate');
    const rebuiltImage = owner.children.find((child): child is Image => child instanceof Image)!;
    Reflect.set(rebuiltImage, 'render', (imageWidth: number) => { renderedWidths.push(imageWidth); return []; });
    owner.render(80);
    assert.equal(renderedWidths.at(-1), cardGeometry(80).contentWidth, 'the current image child after both public setters is observed on the next expanded frame');
    owner.setExpanded(false); const beforeCollapse = renderedWidths.length; owner.render(80);
    assert.equal(renderedWidths.length, beforeCollapse, 'collapsed image is not rendered');
  } finally { await h.stop(); setCapabilities(previous); }
});

test('hidden foreign self-rendered reads preserve visible predecessor spacing before the next card', async () => {
  const preparations: unknown[] = [], h = fixture('tui', false, undefined, undefined, receipt => preparations.push(receipt));
  try {
    await h.ready; await h.start();
    h.root.addChild(new Text('visible predecessor'));
    const stock = createReadToolDefinition('/tmp');
    const foreign = { ...stock, renderShell: 'self' as const,
      renderCall: () => new Container(), renderResult: () => new Container() };
    const hidden = new ToolExecutionComponent('read', 'foreign-empty-read', { path: 'short.ts' }, undefined,
      foreign, h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(hidden);
    hidden.updateResult({ content: [{ type: 'text', text: 'hidden foreign content' }], isError: false }, false);
    assert.deepEqual(hidden.render(120), [], 'an empty foreign self shell remains genuinely hidden when collapsed');

    const next = readOwner(h, 'after-hidden-read', { path: 'next.ts' });
    next.updateResult({ content: [{ type: 'text', text: 'const NEXT_READ = true;' }], isError: false }, false);
    const compactAfterHidden = next.render(120);
    assert.equal(compactAfterHidden[0], '', 'a one-row compact successor preserves the preceding visible-message separator');

    hidden.setExpanded(true);
    assert.deepEqual(hidden.render(120), [], 'an empty foreign self shell remains genuinely hidden when expanded');
    assert.equal(next.render(120)[0], '', 'a hidden expanded read does not replace preceding-visible geometry');
    assert.equal(preparations.some(value => (value as { phase?: unknown; call?: unknown }).phase === 'updated' &&
      (value as { call?: unknown }).call === 'foreign-empty-read'), false, 'a hidden foreign shell does not admit read preparation');
  } finally { await h.stop(); }
});

test('an empty collapsed foreign Read shell contributes no rows or sibling spacing', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start(); h.root.addChild(new Text('visible predecessor'));
    const stock = createReadToolDefinition('/tmp');
    const foreign = { ...stock, renderShell: 'self' as const,
      renderCall: () => new Container(), renderResult: () => new Container() };
    const expected = readOwner(h, 'visible-predecessor-next-read', { path: 'next.ts' });
    expected.updateResult({ content: [{ type: 'text', text: 'const NEXT_READ = true;' }], isError: false }, false);
    const expectedRows = expected.render(120);
    h.root.removeChild(expected);

    const hidden = new ToolExecutionComponent('read', 'collapsed-empty-read', { path: 'short.ts' }, undefined,
      foreign, h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(hidden);
    hidden.updateResult({ content: [{ type: 'text', text: 'hidden foreign content' }], isError: false }, false);
    assert.deepEqual(hidden.render(120), [], 'an empty foreign self shell remains genuinely hidden when collapsed');
    const next = readOwner(h, 'after-collapsed-hidden-read', { path: 'next.ts' });
    next.updateResult({ content: [{ type: 'text', text: 'const NEXT_READ = true;' }], isError: false }, false);
    assert.deepEqual(next.render(120), expectedRows, 'the collapsed hidden foreign summary adds no extra row or phantom spacing');
  } finally { await h.stop(); }
});

test('an expanded foreign Read shell that becomes empty contributes no full-card separator', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start(); h.root.addChild(new Text('visible predecessor'));
    const compactBefore = readOwner(h, 'compact-before-hidden-read', { path: 'compact-before.ts' });
    compactBefore.updateResult({ content: [{ type: 'text', text: 'const COMPACT_BEFORE = true;' }], isError: false }, false);
    compactBefore.render(100);
    const call = new Container(), result = new Container();
    call.addChild(new Text('foreign call')); result.addChild(new Text('foreign result'));
    const stock = createReadToolDefinition('/tmp');
    const foreign = { ...stock, renderShell: 'self' as const, renderCall: () => call, renderResult: () => result };
    const hidden = new ToolExecutionComponent('read', 'expanded-empty-read', { path: 'hidden.ts' }, undefined,
      foreign, h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(hidden);
    hidden.updateResult({ content: [{ type: 'text', text: 'const HIDDEN_FULL_READ = true;' }], isError: false }, false);
    hidden.render(100); hidden.setExpanded(true); await settled();
    assert.match(hidden.render(100).join('\\n'), /HIDDEN_FULL_READ/u, 'the foreign read first becomes a genuinely prepared full card');
    call.clear(); result.clear();
    const next = readOwner(h, 'after-expanded-hidden-read', { path: 'next-expanded.ts' });
    next.updateResult({ content: [{ type: 'text', text: 'const NEXT_EXPANDED_READ = true;' }], isError: false }, false);
    const rows = next.render(100);
    assert.notEqual(rows[0], '', 'an empty previously prepared foreign shell contributes no full-card separator');
  } finally { await h.stop(); }
});

test('read is excluded from the write/edit rolling automatic-full window', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const writes = Array.from({ length: 10 }, (_, index) => writeOwner(h, `read-window-${index}`, writeSource(`read_window_${index}`)));
    for (const owner of writes) completeLiveWrite(h, owner);
    const read = readOwner(h, 'read-window-read');
    completeLiveRead(h, read, { content: [{ type: 'text', text: 'const READ_WINDOW_ONLY = true;' }], isError: false });
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    const assertWriteWindow = () => {
      for (const [index, owner] of writes.entries())
        assert.match(owner.render(100).join('\n'), new RegExp(`read_window_${index}_row_13`), `Read does not displace Write ${index + 1} from the ten automatic slots`);
    };
    assertWriteWindow();
    assert.doesNotMatch(plainRows(read.render(100)), /READ_WINDOW_ONLY/u, 'read stays a collapsed summary at width 100');
    assert.doesNotMatch(plainRows(read.render(80)), /READ_WINDOW_ONLY/u, 'read stays a collapsed summary by default');
    assert.equal(clickFileSummary(read)?.handled, true, 'the final nonempty Read is expandable');
    await settled();
    assert.match(plainRows(read.render(80)), /41.*READ_WINDOW_ONLY/u, 'expansion displays the completed Read body');
    assertWriteWindow();
  } finally { await h.stop(); }
});

test('compact read policy keeps its precedence when native and compact flags both name read', async () => {
  const h = fixture(); h.setFlag('tidy-ui-compact', 'read'); h.setFlag('tidy-ui-card', 'read');
  try {
    await h.ready; await h.start();
    const callbacks = { call: 0, result: 0 }, owner = readOwner(h, 'read-compact-native-priority', { path: 'priority.ts' }, callbacks);
    owner.updateResult({ content: [{ type: 'text', text: 'const READ_PRIORITY = true;' }], isError: false }, false);
    const collapsed = plainRows(owner.render(80));
    assert.match(collapsed, /→ read priority\.ts/u, 'compact mode remains visible ahead of the native full-card override');
    assert.doesNotMatch(collapsed, /READ_PRIORITY/u);
    assert.deepEqual(callbacks, { call: 0, result: 0 });
    owner.setExpanded(true);
    const expanded = plainRows(owner.render(80));
    assert.match(expanded, /→ Read/u, 'combined flags still allow the manual owned full view');
    assert.match(expanded, /READ_PRIORITY/u, 'the explicit compact setting does not force the expanded body back to summary');
    assert.deepEqual(callbacks, { call: 0, result: 0 }, 'expanded combined-flag read still owns both stock callbacks');
  } finally { await h.stop(); }
});

test('explicit native read override keeps Pi renderers', async () => {
  const h = fixture(); h.setFlag('tidy-ui-card', 'read');
  try {
    await h.ready; await h.start();
    const callbacks = { call: 0, result: 0 }, owner = readOwner(h, 'read-native-override', { path: 'read-native-override.ts', offset: 41 }, callbacks);
    const native = observeNativeRendererCalls(owner, callbacks);
    owner.updateResult({ content: [{ type: 'text', text: 'const READ_NATIVE_OVERRIDE = true;' }], isError: false }, false);
    owner.setExpanded(true); native.install();
    const rows = plainRows(owner.render(80));
    assert.match(rows, /READ_NATIVE_OVERRIDE/u);
    assert.match(rows, /read read-native-override\.ts/u, 'explicit override keeps the stock read call presentation');
    assert.ok(callbacks.call > 0 && callbacks.result > 0, `explicit override invokes the native renderer callbacks: ${JSON.stringify(callbacks)}`);
  } finally { await h.stop(); }
});
test('explicit native read override keeps confirmed empty AFT results in Pi', async () => {
  const h = fixture(); h.setFlag('tidy-ui-card', 'read');
  try {
    await h.ready; await h.start();
    const callbacks = { call: 0, result: 0 }, owner = readOwner(h, 'empty-read-native-override', { path: 'empty-read-native-override.ts' }, callbacks);
    const native = observeNativeRendererCalls(owner, callbacks);
    owner.updateResult({ content: [{ type: 'text', text: '' }], isError: false, details: {
      success: true, content: '', complete: true, total_lines: 0, lines_read: 0, start_line: 1, end_line: 1,
      truncated: false, byte_size: 0,
    } }, false);
    owner.setExpanded(true); native.install();
    const rows = plainRows(owner.render(80));
    assert.doesNotMatch(rows, /\[empty file\]/u, 'the explicit native override keeps the empty result in Pi');
    assert.match(rows, /read empty-read-native-override\.ts/u, 'the native read retains normal argument formatting');
    assert.ok(callbacks.call > 0 && callbacks.result > 0, `native callbacks remain active: ${JSON.stringify(callbacks)}`);
  } finally { await h.stop(); }
});

test('public renderer resolver is installed before session use and wraps only exact stock write/edit pairs', async () => {
  const h = fixture();
  try {
    await h.ready;
    assert.equal(h.rendererResolvers.length, 1);
    assert.equal(h.counts.constructed, 0);
    const resolver = h.rendererResolvers[0]!;
    const write = createWriteToolDefinition('/tmp'), edit = createEditToolDefinition('/tmp');
    const stock: Record<'write' | 'edit', ToolRenderers> = { write: rendererSet(write), edit: rendererSet(edit) };
    for (const name of ['write', 'edit'] as const) {
      const base = stock[name], wrapped = resolver(name, () => base);
      assert.ok(wrapped);
      assert.equal(wrapped.renderShell, base.renderShell);
      assert.notEqual(wrapped.renderCall, base.renderCall);
      assert.notEqual(wrapped.renderResult, base.renderResult);
    }
    const foreignCall = (() => { throw new Error('foreign renderer must not be wrapped'); }) as NonNullable<ToolRenderers['renderCall']>;
    const foreign = { ...stock.write, renderCall: foreignCall };
    assert.equal(resolver('write', () => foreign), foreign);
    const mixed = { ...stock.edit, renderResult: foreignCall as unknown as NonNullable<ToolRenderers['renderResult']> };
    assert.equal(resolver('edit', () => mixed), mixed);
    assert.equal(resolver('bash', () => stock.write), stock.write);
    await h.start();
    assert.equal(h.counts.constructed, 1, 'renderer boundary is ready before session-driven syntax construction');
  } finally { await h.stop(); }
});

test('complete deferred stock pair proof rejects absent and foreign callbacks', () => {
  const stock = rendererSet(createWriteToolDefinition('/tmp'));
  const pair = createLazyNativeRendererResolver()('write', () => stock)!;
  const foreign = () => new Text('foreign');
  for (const [call, result, expected] of [
    [pair.renderCall, pair.renderResult, true], [pair.renderCall, undefined, false],
    [foreign, undefined, false], [foreign, pair.renderResult, false],
    [pair.renderCall, foreign, false], [undefined, undefined, false],
  ] as const) assert.equal(isDeferredStockFilePair(call, result), expected, 'membership requires both registered callbacks');
});

test('stock write/edit callbacks remain lazy through component updates and prepare only on native render', async () => {
  const h = fixture(), editRoot = await fs.mkdtemp(join(tmpdir(), 'tidy-ui-native-edit-')), editPath = join(editRoot, 'file.ts');
  await fs.writeFile(editPath, 'const value = 1;\n');
  let nativeStyleCalls = 0;
  const themeKey = Symbol.for('@earendil-works/pi-coding-agent:theme');
  const activeTheme = (globalThis as Record<PropertyKey, any>)[themeKey];
  assert.ok(activeTheme);
  const descriptor = Object.getOwnPropertyDescriptor(activeTheme, 'fg');
  const originalFg = activeTheme.fg.bind(activeTheme);
  Object.defineProperty(activeTheme, 'fg', { configurable: true, writable: true,
    value: (...args: Parameters<typeof themes.theme.fg>) => { nativeStyleCalls++; return originalFg(...args); } });
  try {
    await h.ready;
    const resolver = h.rendererResolvers[0]!;
    const write = createWriteToolDefinition('/tmp'), edit = createEditToolDefinition('/tmp');
    const resolved = (name: 'write' | 'edit', base: typeof write | typeof edit) => {
      const stock = rendererSet(base);
      return { ...base, ...(resolver(name, () => stock) ?? stock) } as typeof base;
    };
    const make = (name: 'write' | 'edit', id: string, args: Record<string, unknown>, definition: typeof write | typeof edit) =>
      new ToolExecutionComponent(name, id, args, undefined, resolved(name, definition), h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');

    const writeTool = make('write', 'lazy-write', { path: '/tmp/lazy-write.ts', content: 'const latest = 2;\n' }, write);
    const editTool = make('edit', 'lazy-edit', { path: editPath, oldText: '1', newText: '2' }, edit);
    const editState = (Reflect.get(editTool, 'getRenderContext') as () => { state: Record<string, unknown> }).call(editTool).state;
    const foreignCallComponent = new Container(); foreignCallComponent.addChild(new Text('host-owned state'));
    editState.callComponent = foreignCallComponent;
    assert.equal(nativeStyleCalls, 0, 'construction invokes no stock call renderer');
    writeTool.updateArgs({ path: '/tmp/lazy-write.ts', content: 'const streamed = 3;\n' });
    editTool.updateArgs({ path: editPath, oldText: '1', newText: '2' });
    writeTool.markExecutionStarted(); editTool.markExecutionStarted();
    writeTool.setArgsComplete(); editTool.setArgsComplete();
    writeTool.invalidate(); editTool.invalidate();
    assert.equal(nativeStyleCalls, 0, 'argument streaming and invalidation stay lazy');

    const editPreviewWait = observeNextRequest(h.root);
    const writeCallRows = writeTool.render(80), editCallRows = editTool.render(80);
    assert.ok(nativeStyleCalls > 0, 'native call display materializes the stock callbacks');
    assert.ok(writeCallRows.join('\n').includes('lazy-write.ts') && writeCallRows.join('\n').includes('streamed'));
    assert.ok(editCallRows.join('\n').includes('file.ts'));
    const nativeWriteInnerRef = weakDeferredInner(Reflect.get(writeTool, 'callRendererComponent') as object);
    const nativeEditInnerRef = weakDeferredInner(Reflect.get(editTool, 'callRendererComponent') as object);
    await editPreviewWait.ready;
    editPreviewWait.restore();
    const nativeWriteInner = nativeWriteInnerRef.deref(), nativeEditInner = nativeEditInnerRef.deref();
    assert.ok(nativeWriteInner && nativeEditInner);
    assert.ok(Reflect.get(nativeEditInner, 'preview'), 'native edit preflight completes on a real temporary file');
    const callPrepared = nativeStyleCalls;
    writeTool.updateArgs({ path: '/tmp/lazy-write.ts', content: 'const updated = 4;\n' });
    assert.equal(nativeStyleCalls, callPrepared, 'write callback replacement remains lazy before render');
    const updatedWriteRows = writeTool.render(80);
    assert.equal(weakDeferredInner(Reflect.get(writeTool, 'callRendererComponent') as object).deref(), nativeWriteInner,
      'native write retains its component/cache when Pi replaces the callback');
    assert.ok(updatedWriteRows.join('\n').includes('updated'));
    const beforeEditUpdate = nativeStyleCalls;
    editTool.updateArgs({ path: editPath, oldText: '1', newText: '3' });
    assert.equal(nativeStyleCalls, beforeEditUpdate, 'native callback replacement remains lazy before render');
    const updatedEditWait = observeNextRequest(h.root);
    const updatedEditRows = editTool.render(80);
    assert.equal(weakDeferredInner(Reflect.get(editTool, 'callRendererComponent') as object).deref(), nativeEditInner,
      'edit keeps the stock call component and preflight state across callback replacement');
    assert.ok(updatedEditRows.join('\n').includes('file.ts'));
    await updatedEditWait.ready;
    updatedEditWait.restore();
    assert.ok(Reflect.get(nativeEditInner, 'preview'), 'updated edit settles its own preview in the reused native component');
    const settledEditRequests = h.root.requests;
    editTool.render(80);
    await settled();
    assert.equal(h.root.requests, settledEditRequests, 'a later native paint reuses the completed edit preview without restarting preflight');
    const completedDiff = '--- a/file.ts\n+++ b/file.ts\n@@\n-const value = 3;\n+const value = RESULT-DIFF-VALUE;\n';
    editTool.updateResult({ content: [], details: { diff: completedDiff }, isError: false }, false);
    const completedEditRows = editTool.render(80).join('\n');
    assert.ok(completedEditRows.includes('RESULT-DIFF-VALUE'), `the first completed edit frame includes its accepted result diff: ${completedEditRows}`);
    assert.equal(editState.callComponent, foreignCallComponent);
    assert.equal(foreignCallComponent.children.length, 1, 'the stock edit renderer never adopts inherited host component state');
    assert.ok(foreignCallComponent.render(80).join('\n').includes('host-owned state'));
    const beforeResultUpdate = nativeStyleCalls;
    writeTool.updateResult({ content: [{ type: 'text', text: 'write failed deliberately' }], isError: true });
    editTool.updateResult({ content: [{ type: 'text', text: 'edit failed deliberately' }], isError: true });
    assert.equal(nativeStyleCalls, beforeResultUpdate, 'result updates also stay lazy');

    const writeRows = writeTool.render(80), editRows = editTool.render(80);
    assert.ok(nativeStyleCalls > beforeResultUpdate, 'native result display materializes result callbacks');
    assert.ok(writeRows.join('\n').includes('write failed deliberately'));
    assert.ok(editRows.join('\n').includes('edit failed deliberately'), `native edit result rows: ${JSON.stringify(editRows)}`);
    const prepared = nativeStyleCalls;
    writeTool.render(80); editTool.render(80);
    assert.equal(nativeStyleCalls, prepared, 'unchanged native frames reuse materialized components');
  } finally {
    if (descriptor) Object.defineProperty(activeTheme, 'fg', descriptor);
    else delete activeTheme.fg;
    await h.stop();
    await fs.rm(editRoot, { recursive: true, force: true });
  }
});

test('same toolCallId in HTML export and a live TUI component keeps distinct lazy-renderer owners', async () => {
  const h = fixture(); let nativeStyleCalls = 0;
  const themeKey = Symbol.for('@earendil-works/pi-coding-agent:theme');
  const activeTheme = (globalThis as Record<PropertyKey, any>)[themeKey];
  assert.ok(activeTheme);
  const descriptor = Object.getOwnPropertyDescriptor(activeTheme, 'fg');
  const originalFg = activeTheme.fg.bind(activeTheme);
  Object.defineProperty(activeTheme, 'fg', { configurable: true, writable: true,
    value: (...args: Parameters<typeof themes.theme.fg>) => { nativeStyleCalls++; return originalFg(...args); } });
  try {
    await h.ready;
    const base = createWriteToolDefinition('/tmp'), stock = rendererSet(base), resolver = h.rendererResolvers[0]!;
    const wrapped = resolver('write', () => stock)!;
    const args = { path: '/tmp/shared-owner.ts', content: 'const owner = "live";\n' };
    const live = new ToolExecutionComponent('write', 'same-owner-id', args, undefined, wrapped,
      h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    live.updateResult({ content: [{ type: 'text', text: 'write result for separate export state' }], isError: false });
    h.root.addChild(live);
    const liveRows = live.render(80);
    assert.ok(liveRows.join('\n').includes('shared-owner.ts'));
    const afterLive = nativeStyleCalls;
    assert.ok(afterLive > 0, 'the live TUI renderer is materialized');

    const { createToolHtmlRenderer } = await import(pathToFileURL(resolve(dist, 'core/export-html/tool-renderer.js')).href);
    const html = createToolHtmlRenderer({
      getToolRenderers(name: string) {
        return name === 'write' ? resolver('write', () => rendererSet(createWriteToolDefinition('/tmp'))) : undefined;
      }, theme: themes.theme, cwd: '/tmp', width: 80,
    });
    const call = html.renderCall('same-owner-id', 'write', args);
    const result = html.renderResult('same-owner-id', 'write', [{ type: 'text', text: 'separate HTML result' }], undefined, true);
    assert.ok(call?.includes('shared-owner.ts'));
    assert.ok(result?.expanded?.includes('separate HTML result'));
    assert.ok(nativeStyleCalls > afterLive, 'the real HTML exporter invokes its own stock callbacks');
    const afterHtml = nativeStyleCalls;
    live.render(80);
    assert.equal(nativeStyleCalls, afterHtml, 'HTML export with a matching id does not evict the live TUI renderer');
  } finally {
    if (descriptor) Object.defineProperty(activeTheme, 'fg', descriptor);
    else delete activeTheme.fg;
    await h.stop();
  }
});

test('same read toolCallId in HTML export and the live TUI keeps separate lazy-renderer owners', async () => {
  const h = fixture(); let nativeStyleCalls = 0;
  const themeKey = Symbol.for('@earendil-works/pi-coding-agent:theme');
  const activeTheme = (globalThis as Record<PropertyKey, any>)[themeKey];
  assert.ok(activeTheme);
  const descriptor = Object.getOwnPropertyDescriptor(activeTheme, 'fg');
  const originalFg = activeTheme.fg.bind(activeTheme);
  Object.defineProperty(activeTheme, 'fg', { configurable: true, writable: true,
    value: (...args: Parameters<typeof themes.theme.fg>) => { nativeStyleCalls++; return originalFg(...args); } });
  try {
    await h.ready;
    const resolver = h.rendererResolvers[0]!;
    const wrapped = resolver('read', () => rendererSet(createReadToolDefinition('/tmp')))!;
    const args = { path: '/tmp/shared-read-owner.ts' };
    const live = new ToolExecutionComponent('read', 'same-read-owner-id', args, undefined, wrapped,
      h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    live.updateResult({ content: [{ type: 'text', text: 'const savedReadOwner = "live";\n' }], isError: false });
    live.setExpanded(true);
    h.root.addChild(live);
    const liveRows = live.render(80);
    assert.ok(liveRows.join('\n').includes('savedReadOwner'));
    const afterLive = nativeStyleCalls;

    const { createToolHtmlRenderer } = await import(pathToFileURL(resolve(dist, 'core/export-html/tool-renderer.js')).href);
    const html = createToolHtmlRenderer({
      getToolRenderers(name: string) {
        return name === 'read' ? resolver('read', () => rendererSet(createReadToolDefinition('/tmp'))) : undefined;
      }, theme: themes.theme, cwd: '/tmp', width: 80,
    });
    const call = html.renderCall('same-read-owner-id', 'read', args);
    const result = html.renderResult('same-read-owner-id', 'read', [{ type: 'text', text: 'separate HTML read result' }], undefined, true);
    assert.ok(call?.includes('shared-read-owner.ts'));
    assert.ok(result?.expanded?.includes('separate HTML read result'));
    assert.ok(nativeStyleCalls > afterLive, 'the real HTML exporter invokes its own stock read callbacks');
    const afterHtml = nativeStyleCalls;
    const liveAgain = live.render(80);
    assert.ok(liveAgain.join('\n').includes('savedReadOwner'));
    assert.ok(!liveAgain.join('\n').includes('separate HTML read result'));
    assert.equal(nativeStyleCalls, afterHtml, 'HTML export with a matching read id neither evicts nor revives the live renderer');
  } finally {
    if (descriptor) Object.defineProperty(activeTheme, 'fg', descriptor);
    else delete activeTheme.fg;
    await h.stop();
  }
});

test('identical accepted Edit and Write views ignore repeated clicks without switching or preparing', async () => {
  let preparations = 0;
  const h = fixture('tui', false, undefined, undefined, () => { preparations++; });
  try {
    await h.ready; await h.start();
    const write = writeOwner(h, 'equal-write', 'const shortWrite = 1;\n');
    const edit = editOwner(h, 'equal-edit');
    write.updateResult({ content: [], isError: false }, false);
    edit.updateResult({ content: [], isError: false, details: { diff: '-1 beforeShortEdit\n+1 afterShortEdit' } }, false);
    for (const expanded of [false, true]) {
      write.setExpanded(expanded); edit.setExpanded(expanded);
      h.root.render(80); await settled(); h.root.render(80);
      const rows = plainRows(h.root.render(80));
      assert.match(rows, /shortWrite/u); assert.match(rows, /afterShortEdit/u);
      const before = { preparations, requests: h.root.requests };
      for (let i = 0; i < 10; i++) {
        assert.equal(clickFile(write)?.handled, undefined, `Write click ${i} in expanded=${expanded}`);
        assert.equal(clickFile(edit)?.handled, undefined, `Edit click ${i} in expanded=${expanded}`);
      }
      await settled();
      assert.deepEqual({ preparations, requests: h.root.requests }, before);
      assert.equal(plainRows(h.root.render(80)), rows);
    }
    // A resize and a result replacement both invalidate an earlier match.
    edit.setExpanded(false);
    const diff = `-1 before\n+1 ${'newValue'.repeat(18)}`;
    edit.updateResult({ content: [], isError: false, details: { diff } }, false);
    h.root.render(80); await settled(); h.root.render(80);
    assert.equal(clickFile(edit)?.handled, undefined, 'the longer line still fits at 80 columns');
    h.root.render(17); await settled(); h.root.render(17);
    assert.match(plainRows(edit.render(17)), /Click/u, 'the narrow terminal shows the clipped expand hint');
    assert.equal(clickFile(edit, 2, 17)?.handled, true, 'the alternate view must remain accessible at a narrower width');
    await settled();
    assert.doesNotMatch(plainRows(edit.render(17)), /Click/u);
  } finally { await h.stop(); }
});

test('identical Edit views stay inert when the diff has undisplayed leading and trailing context', async () => {
  let preparations = 0;
  const h = fixture('tui', false, undefined, undefined, () => { preparations++; });
  try {
    await h.ready; await h.start();
    const edit = editOwner(h, 'equal-edit-with-hidden-context');
    edit.updateResult({ content: [], isError: false, details: { diff: [
      ' 10 /* HIDDEN_OPENER', ' 11 lead_a', ' 12 lead_b', ' 13 lead_c', '-14 shortBefore', '+14 shortAfter',
      ' 15 tail_a', ' 16 tail_b', ' 17 tail_c', ' 18 HIDDEN_CLOSER */',
    ].join('\n') } }, false);
    let expected: string | undefined;
    for (const expanded of [false, true]) {
      edit.setExpanded(expanded);
      h.root.render(152); await settled();
      const rows = plainRows(edit.render(152));
      assert.match(rows, /lead_a[\s\S]*shortAfter[\s\S]*tail_c/u);
      assert.doesNotMatch(rows, /HIDDEN_OPENER|HIDDEN_CLOSER|Click to expand/u);
      expected ??= rows;
      assert.equal(rows, expected, 'both modes show the same rows before the clicks');
      const before = { preparations, requests: h.root.requests };
      for (let i = 0; i < 5; i++) assert.equal(clickFile(edit, 2, 152)?.handled, undefined, `equal views, expanded=${expanded}`);
      await settled();
      assert.deepEqual({ preparations, requests: h.root.requests }, before, 'the ignored click schedules no work or redraw');
    }
  } finally { await h.stop(); }
});

test('a layout with all diff rows visible does not suppress the click when preview context exceeds its byte limit', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const edit = editOwner(h, 'edit-context-above-preview-limit');
    // This hidden source line exceeds 64 KiB in UTF-8, but not in UTF-16. It
    // cannot change wrapping because it is outside the three shown lead rows.
    edit.updateResult({ content: [], isError: false, details: { diff: [
      ` 1 ${'界'.repeat(22 * 1024)}`, ' 2 lead_a', ' 3 lead_b', ' 4 lead_c', '-5 shortBefore', '+5 shortAfter',
    ].join('\r\n') } }, false);
    for (const expanded of [false, true]) {
      edit.setExpanded(expanded); h.root.render(152); await settled();
      const rows = plainRows(edit.render(152));
      assert.match(rows, /lead_a[\s\S]*shortBefore[\s\S]*shortAfter/u);
      assert.doesNotMatch(rows, /界|Click to expand/u, 'all projected rows fit; only the syntax context differs');
      assert.equal(clickFile(edit, 2, 152)?.handled, true, `context without a common proof, expanded=${expanded}`);
      await settled();
    }
  } finally { await h.stop(); }
});

test('a short Edit preview still opens when the full view has different diagnostics', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const edit = editOwner(h, 'short-edit-diagnostic');
    edit.updateResult({ content: [], isError: false, details: {
      patch: '@@ -1 +1 @@\n-before\n+after', diagnostics: Array.from({ length: 5 }, (_, index) => ({
        severity: 'error', line: index + 1, message: `problem ${index + 1}`,
      })),
    } }, false);
    h.root.render(80); await settled(); h.root.render(80);
    const preview = plainRows(edit.render(80));
    assert.match(preview, /Error \[4\]: problem 4/u);
    assert.match(preview, /… 1 more error/u);
    assert.doesNotMatch(preview, /problem 5/u);
    assert.equal(clickFile(edit)?.handled, true);
    await settled();
    assert.match(plainRows(edit.render(80)), /Error \[5\]: problem 5/u);
    assert.equal(clickFile(edit)?.handled, true);

    // An ignored warning cannot make two otherwise identical views different.
    const result = { content: [], isError: false, details: { patch: '@@ -1 +1 @@\n-before\n+after',
      diagnostics: [] as { severity: string; message: string }[] } };
    edit.updateResult(result, false); edit.setExpanded(true);
    h.root.render(80); await settled(); h.root.render(80);
    assert.equal(clickFile(edit)?.handled, undefined, 'the same card without diagnostics needs no switch');
    result.details.diagnostics.push({ severity: 'warning', message: 'only the notice changes' });
    edit.updateResult(result, false);
    h.root.render(80); await settled(); h.root.render(80);
    assert.equal(clickFile(edit)?.handled, undefined);
    assert.doesNotMatch(plainRows(edit.render(80)), /only the notice changes|Diagnostics available/u);
  } finally { await h.stop(); }
});

test('custom argument updates preserve native batching and keep retained stock leaves current', async t => {
  const h = fixture();
  try {
    await h.ready;
    const native = writeOwner(h, 'native-argument-baseline', 'const initial = 0;');
    const prototype = Object.getPrototypeOf(native) as { updateDisplay(...args: unknown[]): unknown };
    const originalUpdate = prototype.updateDisplay, updates = new WeakMap<object, number>();
    t.mock.method(prototype, 'updateDisplay', function(this: ToolExecutionComponent, ...args: unknown[]) {
      updates.set(this, (updates.get(this) ?? 0) + 1);
      return originalUpdate.apply(this, args);
    });
    const nativeBefore = updates.get(native) ?? 0;
    native.updateArgs({ path: 'native-argument-baseline.ts', content: 'const next = 1;' });
    const nativeDelta = (updates.get(native) ?? 0) - nativeBefore;
    h.root.clear();

    await h.start();
    const tool = writeOwner(h, 'current-argument-owner', 'const initial = 0;');
    completeLiveWrite(h, tool); h.root.render(80); await settled();
    const before = updates.get(tool) ?? 0;
    let nativePreparations = 0;
    const materialize = DeferredRenderer.prototype.materialize;
    t.mock.method(DeferredRenderer.prototype, 'materialize', function(this: DeferredRenderer) {
      if (Reflect.get(this, 'invoke') && !Reflect.get(this, 'disposed') && !Reflect.get(this, 'component')) nativePreparations++;
      materialize.call(this);
    });
    for (let i = 1; i <= 3; i++) tool.updateArgs({ path: `current-argument-${i}.ts`, content: `const latest_${i} = ${i};` });
    const customDelta = (updates.get(tool) ?? 0) - before;
    assert.equal(customDelta, nativeDelta * 3, 'the adapter adds no native composition to the SDK update contract');
    h.root.render(80); await settled();
    assert.match(tool.render(80).join('\n'), /latest_3/u);
    const customPreparations = nativePreparations;
    assert.equal(customPreparations, 0, 'custom frames never materialize either stock slot');

    const retainedCall = Reflect.get(tool, 'callRendererComponent') as Component;
    const retainedResult = Reflect.get(tool, 'resultRendererComponent') as Component;
    const currentNative = retainedCall.render(80).join('\n');
    assert.match(currentNative, /current-argument-3\.ts/u);
    assert.match(currentNative, /latest_3/u, 'a retained lazy leaf uses current arguments without a native host flush');
    assert.deepEqual(retainedResult.render(80), []);
    assert.equal(nativePreparations, 2, 'genuine native access prepares the shared call/result pair once');
    console.log(JSON.stringify({ borrowedArguments: { nativeCompositionPerUpdate: nativeDelta, compositionsForThreeCustomUpdates: customDelta,
      customPreparations, preparationsAfterNativeAccess: nativePreparations } }));
  } finally { await h.stop(); }
});

test('a retained stock leaf receives a malformed argument update before a native frame', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const tool = writeOwner(h, 'previous-stock-path', 'const previous_stock_source = 1;');
    completeLiveWrite(h, tool); h.root.render(80); await settled();
    assert.match(tool.render(80).join('\n'), /previous_stock_source/u);
    tool.updateArgs([]);
    const leaf = Reflect.get(tool, 'callRendererComponent') as Component;
    const rows = leaf.render(80).join('\n');
    assert.ok(rows.trim().length > 0);
    assert.doesNotMatch(rows, /previous-stock-path|previous_stock_source/u);
  } finally { await h.stop(); }
});

for (const replaceCall of [false, true]) test(`removing a stock result renderer excludes the retained owner from argument synchronization${replaceCall ? ' with a foreign call' : ''}`, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const stock = rendererSet(createWriteToolDefinition('/tmp'));
    const definition: ToolRenderers = { ...stock, ...h.rendererResolvers[0]!('write', () => stock) };
    const tool = new ToolExecutionComponent('write', 'incomplete-stock-pair',
      { path: 'incomplete-stock-pair.ts', content: 'const callback_generation_before = 1;' }, undefined, definition,
      h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(tool); completeLiveWrite(h, tool); h.root.render(80); await settled();
    const previousCall = Reflect.get(tool, 'callRendererComponent');
    if (replaceCall) {
      const call = definition.renderCall!;
      definition.renderCall = (args, theme, context) => call(args, theme, context);
    }
    Reflect.deleteProperty(definition, 'renderResult');
    tool.updateArgs({ path: 'incomplete-stock-pair.ts', content: 'const callback_generation_after = 2;' });
    h.root.render(80); await settled();
    const currentCall = Reflect.get(tool, 'callRendererComponent') as Component;
    const nativeRows = currentCall.render(80).join('\n');
    const expected = currentCall === previousCall ? /callback_generation_before/u : /callback_generation_after/u;
    assert.match(nativeRows, expected, 'an incomplete pair changes arguments only through an actual native callback generation');
  } finally { await h.stop(); }
});

test('custom preview takeover releases superseded native children while the host retains its old layout', { skip: !global.gc }, async () => {
  const preparations: Parameters<NonNullable<TidyUiRuntimeOptions['cardPreparation']>>[0][] = [];
  const h = fixture('tui', false, {
    async load() { return { ok: true, themePreference: { kind: 'theme', id: 'gruvbox', variant: 'dark' }, nativeHighlightingEnabled: false }; },
    async update() { return { ok: true }; },
  }, { appearanceEnabled: true, loggingEnabled: false }, event => preparations.push(event));
  try {
    await h.ready;
    const base = createWriteToolDefinition('/tmp'), resolver = h.rendererResolvers[0]!;
    const wrapped = resolver('write', () => rendererSet(base))!;
    const tool = new ToolExecutionComponent('write', 'replacement-release-id',
      { path: '/tmp/before.ts', content: 'const before = true;\n' }, undefined, wrapped,
      h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(tool);
    tool.setArgsComplete();
    tool.setExpanded(false);
    assert.ok(h.root.render(80).join('\n').includes('before.ts'));
    const oldWrapper = Reflect.get(tool, 'callRendererComponent') as object;
    const oldInnerRef = weakDeferredInner(oldWrapper);

    tool.updateArgs({ path: '/tmp/after.ts', content: 'const after = true;\n' });
    const latestNativeCall = h.root.render(80).join('\n');
    const updatedWrapper = Reflect.get(tool, 'callRendererComponent') as object;
    assert.notEqual(updatedWrapper, oldWrapper, 'Pi replaces the callback by the next native argument-update frame');
    assert.ok(latestNativeCall.includes('after.ts'), `current native file preview: ${latestNativeCall}`);
    assert.equal(weakDeferredInner(updatedWrapper).deref(), oldInnerRef.deref(), 'native callback replacement reuses the stock write component while rendering remains native');
    tool.updateResult({ content: [{ type: 'text', text: 'written' }], isError: false }, false);
    h.root.render(80);
    const nativeCallBeforeAttachRef = weakDeferredInner(Reflect.get(tool, 'callRendererComponent') as object);
    const nativeResultBeforeAttachRef = weakDeferredInner(Reflect.get(tool, 'resultRendererComponent') as object);
    const nativeSuccessfulResultRows = (Reflect.get(tool, 'resultRendererComponent') as Component).render(80);
    assert.deepEqual(nativeSuccessfulResultRows, [], 'Pi 1.0.1 write renderer intentionally presents no body for successful results');
    assert.ok(nativeResultBeforeAttachRef.deref(), 'the successful native result callback materializes its real component');

    await h.start();
    await h.appearance(false);
    tool.setExpanded(true);
    assert.ok(h.root.render(80).join('\n').includes('after.ts'), 'disabled appearance reaches the complete stock native call');
    const currentNativeCallRef = weakDeferredInner(Reflect.get(tool, 'callRendererComponent') as object);
    const currentNativeResultRef = weakDeferredInner(Reflect.get(tool, 'resultRendererComponent') as object);
    assert.equal(currentNativeCallRef.deref(), nativeCallBeforeAttachRef.deref(), 'native attachment reuses the latest stock write call component');
    assert.equal(currentNativeResultRef.deref(), nativeResultBeforeAttachRef.deref(), 'native attachment reuses the current stock result component');
    let retainedNativeCall = currentNativeCallRef.deref();
    let retainedNativeResult = currentNativeResultRef.deref();
    await h.appearance(true);
    tool.setExpanded(false);
    const currentCallWrapper = Reflect.get(tool, 'callRendererComponent') as object;
    const currentResultWrapper = Reflect.get(tool, 'resultRendererComponent') as object;
    assert.equal(currentNativeCallRef.deref(), retainedNativeCall, 'the live owner preserves its native call component through callback replacement');
    assert.equal(currentNativeResultRef.deref(), retainedNativeResult, 'the live owner preserves native result cache through callback replacement');
    const currentCallWrapperRef = new WeakRef(currentCallWrapper);
    const currentResultWrapperRef = new WeakRef(currentResultWrapper);
    const currentCallInnerRef = new WeakRef(retainedNativeCall!);
    const currentResultInnerRef = new WeakRef(retainedNativeResult!);
    const originalUpdateDisplay = Reflect.get(tool, 'updateDisplay') as (...args: unknown[]) => unknown;
    let displayUpdates = 0;
    Reflect.set(tool, 'updateDisplay', function (this: ToolExecutionComponent, ...args: unknown[]) {
      displayUpdates++;
      return originalUpdateDisplay.apply(this, args);
    });

    h.root.render(80);
    await settled();
    const preview = h.root.render(80).join('\n');
    assert.ok(preview.includes('after.ts'), `current custom file preview: ${preview}`);
    assert.ok(preparations.some(event => event.tool === 'write' && event.phase === 'prepared'),
      `the registered renderer selected a prepared custom file presentation: ${JSON.stringify({ preparations, counts: h.counts })}`);
    assert.equal(h.root.children.includes(tool), true, 'the live host component remains attached during release');
    assert.equal(displayUpdates, 0, 'custom takeover does not request a Pi display update');
    assert.equal(Reflect.get(tool, 'callRendererComponent'), currentCallWrapper, 'custom takeover does not regenerate the current call wrapper');
    assert.equal(Reflect.get(tool, 'resultRendererComponent'), currentResultWrapper, 'custom takeover does not regenerate the current result wrapper');
    assert.ok(currentCallWrapperRef.deref() && currentResultWrapperRef.deref(), 'the live Pi layout retains the current deferred leaves during takeover');
    retainedNativeCall = undefined; retainedNativeResult = undefined;

    for (let attempt = 0; attempt < 40 && (currentCallInnerRef.deref() || currentResultInnerRef.deref()); attempt++) { await turn(); global.gc!(); await turn(); }
    assert.equal(currentCallInnerRef.deref(), undefined, 'custom takeover releases the native call cache while the live host retains its deferred leaf');
    assert.equal(currentResultInnerRef.deref(), undefined, 'custom takeover releases the native result cache while the live host retains its deferred leaf');

    await h.appearance(false);
    displayUpdates = 0;
    Reflect.set(tool, 'expanded', true);
    const fallback = h.root.render(80).join('\n');
    assert.equal(displayUpdates, 0, 'native fallback render is reached without updateDisplay');
    assert.ok(fallback.includes('after.ts'), `native fallback rematerializes current source without updateDisplay: ${fallback}`);
    const fallbackResult = Reflect.get(tool, 'resultRendererComponent') as Component;
    assert.deepEqual(fallbackResult.render(80), nativeSuccessfulResultRows, 'native fallback preserves Pi’s exact empty presentation for a successful write result');
    assert.ok(weakDeferredInner(fallbackResult).deref(), 'native fallback rematerializes the current result callback without updateDisplay');
  } finally { await h.stop(); }
});

test('native renderer failures use bounded reported fallbacks and recover on the next callback generation', async () => {
  const h = fixture('tui', false, undefined, { appearanceEnabled: true, loggingEnabled: false });
  try {
    await h.ready;
    await h.start();
    const base = createWriteToolDefinition('/tmp'), resolver = h.rendererResolvers[0]!;
    const context = { toolCallId: 'bounded-failure-id', state: {}, argsComplete: true, isPartial: false, expanded: false, isError: true, cwd: '/tmp' } as Parameters<NonNullable<ToolRenderers['renderCall']>>[2];
    const failingTheme = new Proxy(themes.theme, { get(target, key, receiver) {
      if (key === 'fg') return () => { throw new Error('PRIVATE_RENDERER_EXCEPTION'); };
      return Reflect.get(target, key, receiver);
    } });
    const wrapped = resolver('write', () => rendererSet(base))!;
    const callRows = wrapped.renderCall!({ path: `/tmp/${'p'.repeat(5000)}.ts`, content: 'PRIVATE_CALL_CONTENT' }, failingTheme, context).render(80);
    const resultRows = wrapped.renderResult!({ content: [{ type: 'text', text: `PRIVATE_RESULT_${'r'.repeat(5000)}` }], details: undefined },
      { expanded: false, isPartial: false }, failingTheme, context).render(80);
    assert.match(callRows.join('\n'), /Native write preview unavailable/u);
    assert.match(resultRows.join('\n'), /Native file result unavailable/u);
    assert.ok(callRows.join('\n').length < 1000 && resultRows.join('\n').length < 1000);
    assert.doesNotMatch(`${callRows.join('\n')}\n${resultRows.join('\n')}\n${h.notices.join('\n')}`, /PRIVATE_/u);
    await settled();
    await h.page('Status & troubleshooting');
    assert.match(h.view, /Problems detected/u);
    assert.match(h.view, /appearance.*native_renderer/u);

    const recovered = resolver('write', () => rendererSet(base))!;
    const recoveredCall = recovered.renderCall!({ path: '/tmp/recovered.ts', content: 'const recovered = true;\n' }, themes.theme, context).render(80).join('\n');
    const recoveredResult = recovered.renderResult!({ content: [{ type: 'text', text: 'recovered native result' }], details: undefined },
      { expanded: false, isPartial: false }, themes.theme, context).render(80).join('\n');
    assert.match(recoveredCall, /recovered\.ts/u);
    assert.match(recoveredResult, /recovered native result/u);
    await h.page('Status & troubleshooting');
    assert.match(h.view, /No active runtime errors/u);

    const readBase = createReadToolDefinition('/tmp');
    const readContext = { ...context, toolCallId: 'bounded-read-failure-id', state: {}, args: { path: '/tmp/read.ts' } } as Parameters<NonNullable<ToolRenderers['renderResult']>>[3];
    const wrappedRead = resolver('read', () => rendererSet(readBase))!;
    const readRows = wrappedRead.renderResult!({ content: [{ type: 'text', text: 'PRIVATE_READ_RESULT' }], details: undefined },
      { expanded: false, isPartial: false }, failingTheme, readContext).render(80).join('\n');
    assert.match(readRows, /Native file result unavailable/u);
    assert.doesNotMatch(readRows, /PRIVATE_READ_RESULT|PRIVATE_RENDERER_EXCEPTION/u);
    await settled();
    await h.page('Status & troubleshooting');
    assert.match(h.view, /appearance.*native_renderer/u, 'read callback failures use the existing native renderer diagnostic reporter');
  } finally { await h.stop(); }
});

test('zero-width owned successful, pending, error, and expanded files never materialize stock renderers', async () => {
  const h = fixture(), stockRender = ToolExecutionComponent.prototype.render; await h.start();
  const pending = writeOwner(h, 'zero-pending', writeSource('pending'));
  assert.deepEqual(pending.render(0), []);
  assertNativeRendererCold(pending, 'call', 'zero-width pending preview');
  pending.setExpanded(true);
  assert.deepEqual(pending.render(0), []);
  assertNativeRendererCold(pending, 'call', 'zero-width expanded pending preview');

  const failed = writeOwner(h, 'zero-error', writeSource('error'));
  failed.updateResult({ content: [{ type: 'text', text: 'failure detail' }], isError: true }, false);
  failed.setExpanded(true);
  assert.deepEqual(failed.render(0), []);
  assertNativeRendererCold(failed, 'call', 'zero-width expanded error call');
  assertNativeRendererCold(failed, 'result', 'zero-width expanded error result');

  const succeeded = writeOwner(h, 'zero-success', writeSource('success'));
  completeLiveWrite(h, succeeded);
  assert.deepEqual(succeeded.render(0), []);
  assertNativeRendererCold(succeeded, 'call', 'zero-width successful preview call');
  assertNativeRendererCold(succeeded, 'result', 'zero-width successful preview result');
  succeeded.setExpanded(true);
  assert.deepEqual(succeeded.render(0), []);
  assertNativeRendererCold(succeeded, 'call', 'zero-width successful full call');
  assertNativeRendererCold(succeeded, 'result', 'zero-width successful full result');

  h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
  const denied = writeOwner(h, 'preview-funding-denied', writeSource('denied'));
  completeLiveWrite(h, denied);
  assert.ok(denied.render(80).length > 0, 'positive-width precondition prepares the original complete owner');
  const geometryFunding = SourceExecution.prototype.geometryFunding; let deniedCalls = 0;
  SourceExecution.prototype.geometryFunding = () => { deniedCalls++; return undefined; };
  try {
    assert.deepEqual(clickFile(denied), { handled: true }, 'the file card switches from full to bounded preview');
    const fallback = denied.render(80).join('\n');
    assert.match(fallback, /File preview unavailable within the current geometry budget/u, 'an unprepared bounded layout refuses closed instead of retaining the earlier full display');
    assert.match(fallback, /Click to expand/u);
    assert.doesNotMatch(fallback, /denied_row_13/u, 'geometry refusal never falls through to native full source');
    assertNativeRendererCold(denied, 'call', 'unfunded owned preview remains custom');
    assertNativeRendererCold(denied, 'result', 'unfunded owned preview remains custom');
    assert.ok(deniedCalls > 0);
  } finally { SourceExecution.prototype.geometryFunding = geometryFunding; }

  const control = writeOwner(h, 'zero-native-control', writeSource('native'));
  const nativeRows = stockRender.call(control, 80);
  assert.ok(nativeRows.some(row => row.includes('native_row_0')), 'positive stock-path control proves this fixture would materialize source at useful width');

  const missingPath = writeOwner(h, 'zero-missing-path-native', writeSource('missing_path'));
  missingPath.updateArgs({ content: writeSource('missing_path'), path: undefined }); completeLiveWrite(h, missingPath);
  missingPath.render(0);
  const nativeCall = Reflect.get(missingPath, 'callRendererComponent') as object;
  const nativeOwner = Reflect.get(nativeCall, 'owner') as object;
  assert.ok(Reflect.get(nativeCall, 'component') || Reflect.get(nativeOwner, 'callInner'),
    'successful missing-path fallback remains genuinely native even at zero width');
});

test('zero-width predecessor spacing never materializes owned pending, error, or unfunded file renderers', async () => {
  const stockRender = ToolExecutionComponent.prototype.render;
  for (const kind of ['pending', 'error', 'unfunded'] as const) {
    const h = fixture(); await h.start();
    try {
      const previous = writeOwner(h, `zero-predecessor-${kind}`, writeSource(`predecessor_${kind}`));
      if (kind === 'error') previous.updateResult({ content: [{ type: 'text', text: 'failure' }], isError: true }, false);
      else if (kind === 'unfunded') {
        completeLiveWrite(h, previous);
        const geometryFunding = SourceExecution.prototype.geometryFunding;
        SourceExecution.prototype.geometryFunding = () => undefined;
        try { previous.render(80); } finally { SourceExecution.prototype.geometryFunding = geometryFunding; }
      }
      previous.setExpanded(true);
      const follower = new ToolExecutionComponent('probe', `zero-predecessor-${kind}-follower`, {}, undefined, undefined,
        h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
      h.root.addChild(follower); follower.setExpanded(true);
      follower.render(0);
      assertNativeRendererCold(previous, 'call', `zero-width sibling spacing after ${kind} file`);
      if (kind !== 'pending') assertNativeRendererCold(previous, 'result', `zero-width sibling spacing after ${kind} file`);
      const nativeControl = stockRender.call(previous, 80);
      if (kind === 'error') assert.ok(nativeControl.some(row => row.includes('failure')));
      else assert.ok(nativeControl.some(row => row.includes(`predecessor_${kind}_row_0`)));
    } finally { await h.stop(); }
  }
});

test('only the latest ten live successful file cards remain automatically full after each turn', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const restored = writeOwner(h, 'restored-history', writeSource('restored_history'));
    restored.updateResult({ content: [], isError: false }, false);
    assert.ok(!restored.render(80).join('\n').includes('restored_history_row_13'), 'restored history starts with the bounded preview');

    const retained: ToolExecutionComponent[] = [], successful: ToolExecutionComponent[] = [];
    let next = 0;
    const batch = (count: number) => {
      h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
      const current = Array.from({ length: count }, () => writeOwner(h, `live_${next}`, writeSource(`live_${next++}`)));
      for (const tool of [...current].reverse()) completeLiveWrite(h, tool);
      const previousWindow = new Set(successful.slice(-10));
      for (const tool of [...current, ...previousWindow]) {
        const full = tool.render(80).join('\n').includes(`live_${liveToolCallId(tool).slice('live_'.length)}_row_13`);
        assert.equal(full, previousWindow.has(tool) || current.includes(tool), 'prior window and current-turn successes stay full until turn_end');
      }
      h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
      retained.push(...current); successful.push(...current);
      const newest = new Set(successful.slice(-10));
      for (const tool of retained) {
        const marker = `live_${liveToolCallId(tool).slice('live_'.length)}_row_13`, full = tool.render(80).join('\n').includes(marker);
        assert.equal(full, newest.has(tool), `automatic full choice follows first-seen live component order across turns, not completion order: owner=${liveToolCallId(tool)}, expected=${newest.has(tool)}, retained=${retained.map(liveToolCallId).join(',')}, root=${(h.root.children as Component[]).filter((value): value is ToolExecutionComponent => value instanceof ToolExecutionComponent).map(liveToolCallId).join(',')}`);
      }
      assert.equal(retained.filter(tool => tool.render(80).join('\n').includes(`live_${liveToolCallId(tool).slice('live_'.length)}_row_13`)).length,
        Math.min(10, successful.length), `after ${count} current calls the rolling live window contains ${Math.min(10, successful.length)} successes`);
    };
    await batch(9); await batch(2); await batch(11);
  } finally { await h.stop(); }
});

test('a wide mixed Edit preview pairs both sides, shows the overflow hint and keeps stock renderers cold', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const long = (tag: string) => `const ${tag} = "${tag.repeat(180)}";`;
    const patch = ['@@ -1,14 +1,14 @@', ' context_before', `-${long('removed')}`, `+${long('added')}`,
      ...Array.from({ length: 12 }, (_, index) => ` context_${index}`)].join('\n');
    const tool = new ToolExecutionComponent('edit', 'wide-mixed-preview', { path: 'wide-mixed.ts', oldText: '', newText: '' }, undefined,
      editToolDefinition(h), h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(tool); tool.setArgsComplete();
    tool.updateResult({ content: [], isError: false, details: { patch } }, false);
    h.root.render(160); await settled();
    const rows = h.root.render(160), output = rows.join('\n');
    assert.ok(rows.some(row => row.includes('removed') && row.includes('added')), 'the old and new changes occupy the same split row');
    assert.ok(output.includes('Click to expand'), `the common overflow marker stays visible beside the preview note:\n${output}`);
    assertNativeRendererCold(tool, 'call', 'wide preview does not construct the stock edit/preflight renderer');
    assertNativeRendererCold(tool, 'result', 'wide preview does not construct the stock result renderer');
  } finally { await h.stop(); }
});

test('expanded failed file tools use a Bash-style error frame without proposed source', async () => {
  const h = fixture();
  try {
    await h.start();
    const owners = [readOwner(h, 'framed-read-error'), writeOwner(h, 'framed-write-error', 'PROPOSED_WRITE_SOURCE'),
      editOwner(h, 'framed-edit-error')];
    for (const owner of owners) {
      owner.setArgsComplete(); owner.markExecutionStarted();
      owner.updateResult({ content: [{ type: 'text', text: 'EACCES: permission denied\r  detail 界é' },
        { type: 'text', text: 'ERROR_TAIL' }], isError: true }, false);
      assert.doesNotMatch(plainRows(owner.render(80)), /┃|EACCES|ERROR_TAIL/u, 'a failed call starts compact');
      const args = Reflect.get(owner, 'args') as Record<string, unknown>;
      let proposalReads = 0;
      for (const key of ['content', 'edits', 'oldText', 'newText']) {
        const value = args[key];
        Object.defineProperty(args, key, { configurable: true, get() { proposalReads++; return value; } });
      }
      owner.setExpanded(true);
      const rows = owner.render(80), text = plainRows(rows);
      assert.match(text, /┃/u, 'explicit expansion uses the shared card frame');
      assert.ok(rows.every(row => !row || plainRows([row]).startsWith(' ┃')), 'the expanded frame replaces the compact summary, without an outside duplicate title');
      assert.match(text, /EACCES: permission denied/u);
      assert.ok(rows.some(row => plainRows([row]).includes('┃   detail 界é')), 'standalone CR becomes a newline and preserves error indentation');
      assert.match(text, /ERROR_TAIL/u, 'every saved text part is visible');
      assert.match(text, /\[error: tool call failed\]/u);
      assert.doesNotMatch(text, /PROPOSED_WRITE_SOURCE|Original file content|Requested replacement|Tool error:|Requested file content/u);
      assert.equal(await hasHostInk(rows, themes.theme, 'error', '┃'), true, 'the stripe uses the error foreground');
      assert.equal(await hasHostInk(rows, themes.theme, 'error', '[error:'), true, 'the separate status uses the error foreground');
      assert.equal(await hasHostInk(rows, themes.theme, 'toolOutput', 'EACCES'), true, 'error output remains readable, not entirely red');
      assert.equal(await hasHostInk(rows, themes.theme, 'muted', owner === owners[0] ? 'Read' : owner === owners[1] ? 'Write' : 'Edit'), true);
      for (const width of [1, 2, 5, 24, 80]) {
        const narrow = owner.render(width);
        assert.ok(narrow.every(row => visibleWidth(row) <= width), `error frame fits width ${width}`);
      }
      assertNativeRendererCold(owner, 'call', 'owned error cards never materialize stock call callbacks');
      assertNativeRendererCold(owner, 'result', 'owned error cards never materialize stock result callbacks');
      owner.setExpanded(false);
      assert.doesNotMatch(plainRows(owner.render(80)), /┃|EACCES|ERROR_TAIL/u, 'collapse returns to the compact failure');
      owner.setExpanded(true);
      assert.match(plainRows(owner.render(80)), /ERROR_TAIL/u, 're-expansion restores the complete error');
      assert.equal(proposalReads, 0, 'error preparation and drawing do not read proposed source fields');
    }
  } finally { await h.stop(); }
});

test('expanded error headings retain the compact path budget instead of preparing unbounded arguments', async () => {
  const h = fixture();
  try {
    await h.start();
    const path = `${'long-path/'.repeat(1500)}UNBOUNDED_PATH_TAIL`;
    const owner = writeOwner(h, 'bounded-error-heading', '');
    owner.updateArgs({ path, content: 'UNAPPLIED' });
    owner.updateResult({ content: [{ type: 'text', text: 'SAVED_ERROR' }], isError: true }, false);
    owner.setExpanded(true);
    const text = plainRows(owner.render(80));
    assert.match(text, /SAVED_ERROR/u);
    assert.match(text, /…/u, 'the bounded path remains visibly abbreviated');
    assert.doesNotMatch(text, /UNBOUNDED_PATH_TAIL/u, 'failed title formatting retains the existing compact argument budget');
    assert.equal((Reflect.get(owner, 'args') as { path: string }).path, path, 'the original path remains in tool data');
  } finally { await h.stop(); }
});

test('empty and pathless file failures retain one no-details message inside an error frame', async () => {
  const h = fixture();
  try {
    await h.start();
    const owners = [readOwner(h, 'empty-read-error', {}), writeOwner(h, 'empty-write-error', ''), editOwner(h, 'empty-edit-error')];
    for (const owner of owners) {
      owner.updateArgs({});
      owner.updateResult({ content: [], isError: true }, false);
      owner.setExpanded(true);
      const text = plainRows(owner.render(80));
      assert.match(text, /┃/u);
      assert.equal(text.split('The tool reported an error without text details.').length - 1, 1, 'the empty-error note is not duplicated');
      assert.match(text, /\[error: tool call failed\]/u, 'status does not infer an execution cause from absent live flags');
      assert.ok(!h.notices.length, 'a missing path cannot disable the adapter');
    }
  } finally { await h.stop(); }
});

test('pending edit details are bounded while final failures show complete errors without reading proposals', async () => {
  const h = fixture();
  try {
    await h.start();
    const pending = editOwner(h, 'pending-edit-array');
    pending.updateArgs({ path: 'pending-edit-array.ts', edits: [
      { oldText: 'BEFORE_EDIT_1', newText: 'AFTER_EDIT_1' },
      { oldText: 'BEFORE_EDIT_2', newText: 'AFTER_EDIT_2' },
    ] });
    pending.markExecutionStarted(); pending.setExpanded(true);
    const pendingRows = pending.render(100).join('\n');
    for (const text of ['Original file content (edit 1):', 'BEFORE_EDIT_1', 'Requested replacement (edit 1):', 'AFTER_EDIT_1',
      'Original file content (edit 2):', 'BEFORE_EDIT_2', 'Requested replacement (edit 2):', 'AFTER_EDIT_2']) assert.ok(pendingRows.includes(text), text);

    const partial = editOwner(h, 'pending-partial-edit-array');
    partial.updateArgs({ path: 'partial-edit.ts', edits: [{ oldText: 'KNOWN_PARTIAL_OLD' }] });
    partial.markExecutionStarted(); partial.setExpanded(true);
    const partialRows = partial.render(80).join('\n');
    assert.ok(partialRows.includes('KNOWN_PARTIAL_OLD'), 'an available field from a streaming edit entry is shown');
    assert.doesNotMatch(partialRows, /additional file content is omitted/, 'an unarrived field is not presented as truncated source');

    const many: unknown[] = [{ oldText: Array.from({ length: 12 }, (_, i) => `bounded_before_row_${i}`).join('\n'), newText: 'NOT_NEEDED_AFTER_ROW_LIMIT' },
      ...Array.from({ length: 20 }, () => ({ oldText: 'NOT_READ_LATER_EDIT', newText: 'NOT_READ_LATER_EDIT' }))];
    const indexed: number[] = [];
    const edits = new Proxy(many, { get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/u.test(key)) indexed.push(Number(key));
      return Reflect.get(target, key, receiver);
    } });
    const oversized = editOwner(h, 'pending-oversized-edit-array');
    oversized.updateArgs({ path: 'oversized-edit.ts', edits }); oversized.markExecutionStarted(); oversized.setExpanded(true);
    const boundedRows = oversized.render(100).join('\n');
    assert.ok(boundedRows.includes('bounded_before_row_0') && !boundedRows.includes('NOT_NEEDED_AFTER_ROW_LIMIT'));
    assert.match(boundedRows, /additional file content is omitted/, 'actual row/entry truncation is still reported');
    assert.deepEqual(indexed, [0], 'the pending builder stops at the shared row bound without reading later edits');

    const mixed = editOwner(h, 'pending-edit-array-wins');
    mixed.updateArgs({ path: 'array-wins.ts', oldText: 'LEGACY_OLD', newText: 'LEGACY_NEW',
      edits: [{ oldText: 'ARRAY_OLD', newText: 'ARRAY_NEW' }] });
    mixed.markExecutionStarted(); mixed.setExpanded(true);
    const mixedRows = mixed.render(80).join('\n');
    assert.ok(mixedRows.includes('ARRAY_OLD') && mixedRows.includes('ARRAY_NEW'));
    assert.ok(!mixedRows.includes('LEGACY_OLD') && !mixedRows.includes('LEGACY_NEW'), 'an edits array takes precedence over legacy top-level fields');

    const failed = editOwner(h, 'failed-edit-array');
    failed.updateArgs({ path: 'failed-edit-array.ts', edits: [
      { oldText: 'FAILED_BEFORE_1', newText: 'FAILED_AFTER_1' },
      { oldText: 'FAILED_BEFORE_2', newText: 'FAILED_AFTER_2' },
    ] });
    failed.updateResult({ content: [{ type: 'text', text: 'EDIT_FAILED' }], isError: true }, false); failed.setExpanded(true);
    const failedRows = failed.render(100).join('\n');
    assert.match(failedRows, /EDIT_FAILED/u);
    assert.doesNotMatch(failedRows, /FAILED_BEFORE_|FAILED_AFTER_/u, 'failed edits show the error, not unapplied proposals');

    const finalEntries: unknown[] = Array.from({ length: 12 }, (_, index) => ({
      oldText: `FINAL_ERROR_OLD_${index}`, newText: `FINAL_ERROR_NEW_${index}`,
    }));
    const finalReads: number[] = [];
    const finalEdits = new Proxy(finalEntries, { get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/u.test(key)) finalReads.push(Number(key));
      return Reflect.get(target, key, receiver);
    } });
    const finalErrorRows = Array.from({ length: 12 }, (_, index) => `FINAL_ERROR_ROW_${index}_${'x'.repeat(700)}`).join('\n');
    const finalErrorTail = 'FINAL_ERROR_TAIL';
    const fullFailure = editOwner(h, 'full-final-edit-array');
    fullFailure.updateArgs({ path: 'full-final-edit-array.ts', edits: finalEdits });
    fullFailure.updateResult({ content: [{ type: 'text', text: `${finalErrorRows}\n${finalErrorTail}` }], isError: true }, false);
    fullFailure.setExpanded(true);
    const fullFailureRows = fullFailure.render(100).join('\n');
    for (let index = 0; index < finalEntries.length; index++) {
      assert.ok(!fullFailureRows.includes(`FINAL_ERROR_OLD_${index}`) && !fullFailureRows.includes(`FINAL_ERROR_NEW_${index}`), 'failed edits do not display unapplied source');
      assert.ok(fullFailureRows.includes(`FINAL_ERROR_ROW_${index}_`), `all saved error rows remain available: ${index}`);
    }
    assert.ok(finalErrorRows.length > 8192 && finalErrorRows.split('\n').length > 10);
    assert.ok(fullFailureRows.includes(finalErrorTail), 'the error suffix beyond both pending-preview limits remains visible when funded');
    assert.deepEqual(finalReads, [], 'error preparation does not traverse the proposed edits');

    const requestTail = 'WRITE_REQUEST_TAIL', writeErrorTail = 'WRITE_ERROR_TAIL';
    const writeFailure = writeOwner(h, 'full-final-write-error', `${'r'.repeat(8300)}${requestTail}`);
    writeFailure.updateResult({ content: [{ type: 'text', text: `${'e'.repeat(8300)}${writeErrorTail}` }], isError: true }, false);
    writeFailure.setExpanded(true);
    const writeFailureRows = writeFailure.render(100).join('\n');
    assert.ok(!writeFailureRows.includes(requestTail), 'failed writes do not display submitted content');
    assert.ok(writeFailureRows.includes(writeErrorTail), 'funded final write errors retain all saved error text');
  } finally { await h.stop(); }
});

test('Ctrl+O and selection-safe clicks use owned file views; pending and failed details never invoke stock renderers', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const old = writeOwner(h, 'manual_old', writeSource('manual_old'));
    old.updateResult({ content: [], isError: false }, false);
    assert.ok(!old.render(80).join('\n').includes('manual_old_row_13'));
    old.setExpanded(true);
    assert.ok(old.render(80).join('\n').includes('manual_old_row_13'), 'global Ctrl+O selects our full view');
    h.root.selection = true;
    assert.equal(clickFile(old), undefined, 'mouse selection remains native and unchanged');
    assert.ok(old.render(80).join('\n').includes('manual_old_row_13'));
    h.root.selection = false;
    assert.equal(clickFile(old)?.handled, true);
    assert.ok(!old.render(80).join('\n').includes('manual_old_row_13'), 'a direct click overrides global expansion for this owner');
    old.setExpanded(false);
    assert.ok(!old.render(80).join('\n').includes('manual_old_row_13'), 'clearing Ctrl+O restores the stored per-card choice');
    assert.equal(clickFile(old)?.handled, true);
    assert.ok(old.render(80).join('\n').includes('manual_old_row_13'));

    const pendingSource = writeSource('pending_live');
    const pending = writeOwner(h, 'pending-live', pendingSource);
    pending.markExecutionStarted(); pending.setExpanded(true);
    const pendingSuccessor = writeOwner(h, 'pending-successor', writeSource('pending_successor'));
    completeLiveWrite(h, pendingSuccessor);
    h.root.render(80);
    assertNativeRendererCold(pending, 'call', 'spacing for a following tool keeps expanded pending details on the owned path');
    const pendingRows = pending.render(80).join('\n');
    assert.ok(pendingRows.includes('pending_live_row_0') && !pendingRows.includes('pending_live_row_13'), 'expanded streaming input stays bounded');
    pending.updateArgs({ path: 'pending-live.ts', content: `${pendingSource}const pending_hidden_suffix = 1;\n` });
    assert.ok(!pending.render(80).join('\n').includes('pending_hidden_suffix'), 'growing hidden input is not disclosed by expansion');
    assertNativeRendererCold(pending, 'call', 'custom pending details do not build a stock call component');
    assert.equal(Reflect.get(pending, 'resultRendererComponent'), undefined, 'Pi has not created a stock result callback while the tool is still pending');
    pending.setExpanded(false);

    const errorBody = 'const failed_detail_row_0 = true;\nconst failed_detail_row_1 = true;';
    const failed = writeOwner(h, 'failed-summary', '');
    const errorContent = [{ type: 'text' as const, text: errorBody }];
    const errorResult = { content: errorContent, isError: true };
    let rejectContentRead = false;
    Object.defineProperty(errorResult, 'content', { configurable: true, get() {
      if (rejectContentRead) throw new Error('error details were reread during render');
      return errorContent;
    } });
    failed.updateResult(errorResult, false);
    const failedSuccessor = writeOwner(h, 'failed-successor', writeSource('failed_successor'));
    completeLiveWrite(h, failedSuccessor);
    h.root.render(80);
    assertNativeRendererCold(failed, 'call', 'spacing for a following tool keeps failed details on the owned path');
    rejectContentRead = true;
    let collapsed: readonly string[] = [];
    assert.doesNotThrow(() => { collapsed = failed.render(80); }, 'collapsed error preview does not traverse result text');
    assert.ok(!collapsed.join('\n').includes('failed_detail_row_0'), 'failed result begins as a compact summary');
    rejectContentRead = false;
    assert.equal(clickFile(failed, 1)?.handled, true, `clicking the failed summary opens owned error details: ${JSON.stringify(failed.render(80))}`);
    rejectContentRead = true;
    let expanded: readonly string[] = [];
    assert.doesNotThrow(() => { expanded = failed.render(80); }, 'expanded rows render the detail measured at the cold click boundary');
    rejectContentRead = false;
    assert.ok(expanded.join('\n').includes('failed_detail_row_1'), 'expanded final error keeps its complete saved rows within the shared bound');
    assertNativeRendererCold(failed, 'call', 'custom failed details do not build a stock call component');
    assertNativeRendererCold(failed, 'result', 'custom failed details do not build a stock result component');
  } finally { await h.stop(); }
});

test('following-tool spacing never invokes native rows for owned pending, failed or refused-preview files', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const pending = writeOwner(h, 'neighbor-pending', writeSource('neighbor_pending'));
    pending.setExpanded(true);
    const afterPending = writeOwner(h, 'after-pending', writeSource('after_pending'));
    assert.doesNotThrow(() => afterPending.render(80));
    assertNativeRendererCold(pending, 'call', 'following-tool spacing treats expanded pending as an owned summary');

    const pathless = writeOwner(h, 'neighbor-pathless-pending', writeSource('pathless_pending'));
    pathless.updateArgs({ content: writeSource('pathless_pending'), path: undefined }); pathless.setExpanded(true);
    const afterPathless = writeOwner(h, 'after-pathless-pending', writeSource('after_pathless_pending'));
    assert.doesNotThrow(() => afterPathless.render(80));
    assertNativeRendererCold(pathless, 'call', 'an expanded pending file without a path remains on the owned renderer even for sibling spacing');

    const failed = writeOwner(h, 'neighbor-failed', writeSource('neighbor_failed'));
    failed.updateResult({ content: [{ type: 'text', text: 'bounded failure detail' }], isError: true }, false);
    failed.setExpanded(true);
    const afterFailed = writeOwner(h, 'after-failed', writeSource('after_failed'));
    assert.doesNotThrow(() => afterFailed.render(80));
    assertNativeRendererCold(failed, 'call', 'following-tool spacing treats expanded error as an owned summary');
    assertNativeRendererCold(failed, 'result', 'following-tool spacing does not construct the native error component');

    const refused = writeOwner(h, 'neighbor-refused-preview', writeSource('neighbor_refused'));
    refused.updateResult({ content: [], isError: false }, false);
    refused.render(80); await settled();
    assert.match(refused.render(80).join('\n'), /neighbor_refused_row_0/u, 'the owned preview is prepared at useful width');
    const afterRefused = writeOwner(h, 'after-refused', writeSource('after_refused'));
    const originalFunding = SourceExecution.prototype.geometryFunding; let refusals = 0;
    SourceExecution.prototype.geometryFunding = () => { refusals++; return undefined; };
    try {
      refused.render(81); await settled();
      const refusedRows = refused.render(81);
      assert.match(refusedRows.join('\n'), /File preview unavailable/u, 'a preparation refusal keeps an owned limitation');
      assert.ok(refusals > 0, 'the current file layout actually encounters the funding refusal');
      assert.doesNotThrow(() => afterRefused.render(81), 'sibling spacing remains safe after a file layout refuses funding');
      assertNativeRendererCold(refused, 'call', 'following-tool spacing keeps refused preview data on the owned path');
      assertNativeRendererCold(refused, 'result', 'following-tool spacing does not build the refused preview result renderer');
    } finally { SourceExecution.prototype.geometryFunding = originalFunding; }
  } finally { await h.stop(); }
});

test('a rejected AFT diff keeps the owned preview height for sibling spacing', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const unsupported = editOwner(h, 'neighbor-unsupported-preview');
    unsupported.updateResult({ content: [], isError: false, details: { patch: { invalid: true } } }, false);
    unsupported.render(80); await settled();
    const ownRows = unsupported.render(80);
    assert.match(plainRows(ownRows), /Diff unavailable: unsupported format\./u);
    assert.ok(ownRows.length > 1, 'the unavailable preview has more than the ordinary one-row summary');
    assertNativeRendererCold(unsupported, 'call', 'an unsupported preview remains custom-presented');
    assertNativeRendererCold(unsupported, 'result', 'presenting unsupported preview metadata does not materialize stock details');

    const after = writeOwner(h, 'after-unsupported-preview', writeSource('after_unsupported_preview'));
    const following = after.render(80);
    assert.equal(following[0], '', 'following-tool spacing uses the rendered unavailable fallback height');
    assertNativeRendererCold(unsupported, 'call', 'measuring an unsupported preview does not materialize stock edit output');
    assertNativeRendererCold(unsupported, 'result', 'sibling spacing does not materialize stock edit output');
  } finally { await h.stop(); }
});

test('accepted unsupported full metadata retains native fallback when paint publication is unavailable', async () => {
  const h = fixture(); await h.start();
  const tool = writeOwner(h, 'unsupported-without-paint', writeSource('unsupported_without_paint'));
  tool.markExecutionStarted();
  const result = { content: [], isError: false, details: { patch: 'malformed full patch metadata' } };
  h.events.get('tool_execution_end')!({ type: 'tool_execution_end', toolCallId: liveToolCallId(tool), toolName: 'write', result, isError: false }, h.ctx);
  tool.updateResult(result, false); tool.setExpanded(true);
  const visit = CardSources.prototype.visit;
  CardSources.prototype.visit = function () { return false; };
  try {
    const rows = tool.render(80).join('\n');
    assert.match(rows, /unsupported_without_paint_row_0/u, 'accepted unsupported metadata delegates to the unchanged native full renderer without requiring palette paint');
    assert.doesNotMatch(rows, /Full file view unavailable/u, 'known unsupported data is not mistaken for a funding refusal');
  } finally { CardSources.prototype.visit = visit; await h.stop(); }
});

test('unsupported full file metadata reuses exact current native leaves across preview and fallback', { skip: !global.gc }, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const tool = writeOwner(h, 'unsupported-full-native', writeSource('unsupported_full'));
    tool.updateResult({ content: [], isError: false, details: { patch: 'unsupported saved patch metadata' } }, false);
    const callWrapper = Reflect.get(tool, 'callRendererComponent') as Component;
    const resultWrapper = Reflect.get(tool, 'resultRendererComponent') as Component;
    const firstNativeCall = callWrapper.render(80);
    const firstNativeResult = resultWrapper.render(80);
    assert.ok(firstNativeCall.join('\n').includes('unsupported-full-native.ts'), 'direct native baseline uses the live file args');
    const oldCallInner = weakDeferredInner(callWrapper), oldResultInner = weakDeferredInner(resultWrapper);
    const nativeUpdateDisplay = Reflect.get(tool, 'updateDisplay') as (...args: unknown[]) => unknown;
    let displayUpdates = 0;
    Reflect.set(tool, 'updateDisplay', function (this: ToolExecutionComponent, ...args: unknown[]) {
      displayUpdates++; return nativeUpdateDisplay.apply(this, args);
    });

    tool.render(80); await settled();
    const preview = tool.render(80).join('\n');
    assert.match(preview, /No saved file change details are available; expand for full validation/, 'unsupported bounded preview explains that the saved change is unavailable');
    assert.equal(Reflect.get(tool, 'callRendererComponent'), callWrapper, 'custom preview keeps the current native call leaf');
    assert.equal(Reflect.get(tool, 'resultRendererComponent'), resultWrapper, 'custom preview keeps the current native result leaf');
    for (let attempt = 0; attempt < 40 && (oldCallInner.deref() || oldResultInner.deref()); attempt++) { await turn(); global.gc!(); await turn(); }
    assert.equal(oldCallInner.deref(), undefined, 'custom ownership retires the exact previous native call materialization');
    assert.equal(oldResultInner.deref(), undefined, 'custom ownership retires the exact previous native result materialization');

    assert.equal(clickFile(tool, 1)?.handled, true, 'the owned refusal summary can enter the explicit full view');
    const full = tool.render(80).join('\n');
    assert.match(full, /unsupported-full-native\.ts/, 'unsupported full metadata delegates back to the stock heading rather than inventing unavailable content');
    assert.equal(displayUpdates, 0, 'returning to the permitted native fallback does not regenerate current callbacks');
    assert.equal(Reflect.get(tool, 'callRendererComponent'), callWrapper, 'the exact current native call leaf is reused for fallback');
    assert.equal(Reflect.get(tool, 'resultRendererComponent'), resultWrapper, 'the exact current native result leaf is reused for fallback');
    assert.ok(weakDeferredInner(callWrapper).deref(), 'stock call state rematerializes from the current lazy callback');
    assert.deepEqual(resultWrapper.render(80), firstNativeResult, 'native result fallback matches the direct stock baseline');
  } finally { await h.stop(); }
});

test('entry batches full live file previews and keeps only the latest ten in host component order', async () => {
  const h = fixture();
  try {
    await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const source = (tag: string) => Array.from({ length: 14 }, (_, index) => `const ${tag}_row_${index} = ${index};`).join('\n');
    const tools = Array.from({ length: 11 }, (_, index) => writeOwner(h, `window-${index}`, source(`window_${index}`)));
    for (const tool of tools) h.root.render(100);
    for (const tool of [...tools].reverse()) completeLiveWrite(h, tool);
    for (const [index, tool] of tools.entries()) assert.match(tool.render(100).join('\n'), new RegExp(`window_${index}_row_13`), 'successful owners stay full during the live turn');

    const beforeEnd = h.root.requests;
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.equal(h.root.requests, beforeEnd + 1, 'the one end-of-turn window change requests one repaint');
    assert.doesNotMatch(tools[0]!.render(100).join('\n'), /window_0_row_13/, 'the oldest completed owner returns to its bounded preview');
    assert.match(tools[0]!.render(100).join('\n'), /window_0_row_9/);
    for (let index = 1; index < tools.length; index++) assert.match(tools[index]!.render(100).join('\n'), new RegExp(`window_${index}_row_13`));

    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const nextTurn = writeOwner(h, 'window-next-turn', source('window_next_turn'));
    h.root.render(100); completeLiveWrite(h, nextTurn);
    const beforeNextEnd = h.root.requests;
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.equal(h.root.requests, beforeNextEnd + 1, 'the next turn boundary publishes one rolling-window change');
    for (const index of [0, 1]) assert.doesNotMatch(tools[index]!.render(100).join('\n'), new RegExp(`window_${index}_row_13`));
    for (const index of [2, 3, 4, 5, 6, 7, 8, 9, 10]) assert.match(tools[index]!.render(100).join('\n'), new RegExp(`window_${index}_row_13`));
    assert.match(nextTurn.render(100).join('\n'), /window_next_turn_row_13/);
  } finally { await h.stop(); }
});

test('attached successful hidden and native file calls consume the automatic presentation window', async () => {
  const h = fixture(); h.setFlag('tidy-ui-card', 'edit');
  try {
    await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const earlier = Array.from({ length: 10 }, (_, index) => {
      const tool = writeOwner(h, `recency-before-${index}`, writeSource(`recency_before_${index}`));
      completeLiveWrite(h, tool); return tool;
    });
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    for (const [index, tool] of earlier.entries()) assert.match(tool.render(100).join('\n'), new RegExp(`recency_before_${index}_row_13`));

    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const recent = Array.from({ length: 10 }, (_, index) => index % 2 === 0 ?
      { tool: editOwner(h, `recency-native-${index}`), hidden: false } :
      { tool: writeOwner(h, `recency-hidden-${index}`, writeSource(`recency_hidden_${index}`)), hidden: true });
    for (const { tool } of [...recent].reverse()) completeLiveFile(h, tool);
    for (const { tool, hidden } of recent) if (hidden) assert.equal(Reflect.set(tool, 'hideComponent', true), true);
    const native = recent.find(entry => !entry.hidden)!.tool;
    const nativeBefore = native.render(80);
    for (const { tool, hidden } of recent) {
      if (hidden) assert.deepEqual(tool.render(80), [], 'a hidden attached success remains hidden');
      else assert.ok(tool.render(80).length > 0, 'an explicit native edit remains in Pi’s renderer');
    }
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.deepEqual(native.render(80), nativeBefore, 'counting a native success does not replace its native presentation');
    for (const [index, tool] of earlier.entries()) {
      const rows = tool.render(100).join('\n');
      assert.doesNotMatch(rows, new RegExp(`recency_before_${index}_row_13`), 'native and hidden successes both displace older automatic cards');
      assert.match(rows, new RegExp(`recency_before_${index}_row_9`), 'displaced cards retain their bounded source prefix');
    }
  } finally { await h.stop(); }
});

test('pending file details stay bounded; final error expansion shows saved text rather than requested source', async () => {
  const h = fixture();
  try {
    await h.start();
    const pending = writeOwner(h, 'pending-detail', Array.from({ length: 14 }, (_, index) => `pending_${index}`).join('\n'));
    let rows = pending.render(80).join('\n');
    assert.doesNotMatch(rows, /pending_0/, 'collapsed pending cards expose only the compact summary');
    h.root.selection = true; assert.equal(clickFile(pending, 1), undefined, 'selection-safe clicks do not change the stored view'); h.root.selection = false;
    assert.equal(clickFile(pending, 1), undefined, 'pending details are not mouse-expanded');
    pending.setExpanded(true);
    rows = pending.render(80).join('\n');
    assert.match(rows, /pending_8/); assert.doesNotMatch(rows, /pending_9/, 'labels count toward the explicit ten-row pending bound');

    const error = writeOwner(h, 'error-detail', 'const later = true;');
    error.markExecutionStarted();
    const details = Array.from({ length: 14 }, (_, index) => `failure_detail_${index}`).join('\n');
    error.updateResult({ content: [{ type: 'text', text: details }], isError: true }, false);
    rows = error.render(80).join('\n'); assert.doesNotMatch(rows, /const later = true|failure_detail_/, 'collapsed errors do not disclose requested or returned file text');
    assert.equal(clickFileSummary(error)?.handled, true, 'the compact error summary has an explicit expansion target');
    rows = error.render(80).join('\n'); assert.doesNotMatch(rows, /const later = true|Requested file content/);
    for (let index = 0; index < 14; index++) assert.ok(rows.includes(`failure_detail_${index}`), `funded final-error details preserve saved row ${index}`);
    assert.doesNotMatch(rows, /additional file content is omitted/, 'final errors use ordinary full-detail funding, not pending preview bounds');
    assert.equal(clickFileSummary(error)?.handled, true, 'the expanded error can be collapsed again');
    rows = error.render(80).join('\n'); assert.doesNotMatch(rows, /failure_detail_0/);

    const editError = new ToolExecutionComponent('edit', 'edit-error-details', { path: 'edit-error.ts', oldText: 'ORIGINAL_REQUEST', newText: 'REQUESTED_REPLACEMENT' }, undefined,
      editToolDefinition(h), h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(editError); editError.setArgsComplete();
    editError.updateResult({ content: [{ type: 'text', text: 'EDIT_ERROR_TEXT' }], isError: true }, false);
    rows = editError.render(80).join('\n');
    assert.doesNotMatch(rows, /ORIGINAL_REQUEST|REQUESTED_REPLACEMENT|EDIT_ERROR_TEXT/, 'collapsed edit errors hide the complete old/new request and result text');
    assert.equal(clickFileSummary(editError)?.handled, true);
    rows = editError.render(80).join('\n');
    assert.doesNotMatch(rows, /ORIGINAL_REQUEST|REQUESTED_REPLACEMENT/); assert.match(rows, /EDIT_ERROR_TEXT/);

    error.updateResult({ content: [], isError: false }, false);
    rows = error.render(80).join('\n'); assert.match(rows, /later/); assert.doesNotMatch(rows, /failure_detail_0/, 'successful recovery replaces the error body on the same owner');
  } finally { await h.stop(); }
});

test('an unreadable AFT diff does not change sibling spacing to native layout', async () => {
  const h = fixture();
  try {
    await h.start();
    const unsupported = editOwner(h, 'unsupported-spacing-edit');
    unsupported.updateArgs({ path: 'unsupported-spacing.ts', oldText: 'before', newText: 'after' });
    unsupported.updateResult({ content: [], isError: false, details: { patch: 3 } }, false);
    const successor = writeOwner(h, 'unsupported-spacing-successor', writeSource('unsupported_spacing_successor'));
    completeLiveWrite(h, successor);
    h.root.render(80); await settled();
    assertNativeRendererCold(unsupported, 'call', 'an accepted unsupported preview uses the same owned fallback for spacing as for display');
    assertNativeRendererCold(unsupported, 'result', 'spacing cannot materialize the unsupported edit result renderer');
    const unsupportedRows = unsupported.render(80).map(row => row.replace(/\x1b\[[0-9;]*m/gu, ''));
    assert.match(unsupportedRows.join('\n'), /Diff unavailable: unsupported format\./u);
    assert.ok(unsupportedRows.length > 1, 'the unavailable preview has more than its one-line title');
    const rootRows = h.root.render(80).map(row => row.replace(/\x1b\[[0-9;]*m/gu, ''));
    const successorIndex = rootRows.findIndex(row => row.includes('unsupported-spacing-successor.ts'));
    assert.ok(successorIndex >= 0, 'successor exposes its own path');
    const detailIndex = rootRows.findIndex(row => row.includes('Diff unavailable: unsupported format.'));
    const separatorIndex = rootRows.findIndex((row, index) => index > detailIndex && index < successorIndex && row === '');
    assert.ok(detailIndex >= 0 && separatorIndex > detailIndex && separatorIndex < successorIndex,
      'spacing measures the same multi-row owned fallback that the unsupported predecessor renders');
    assert.ok(rootRows.join('\n').includes('unsupported_spacing_successor_row_0'));
  } finally { await h.stop(); }
});
