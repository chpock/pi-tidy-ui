import '../../../fixtures/test-guard.mjs';
import { PiFallbackCoordinator } from '../../../../src/highlighting/pi-fallback.ts';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import { Text, colorToHex, type Component, type TerminalColorMode } from '@earendil-works/pi-tui';
import { Theme, createReadToolDefinition, ToolExecutionComponent } from '@earendil-works/pi-coding-agent';
import { type TidyUiRuntimeOptions } from '../../../../src/index.ts';
import { SourceExecution } from '../../../../src/highlighting/source-execution.ts';
import { CardSources } from '../../../../src/syntax/cards.ts';
import type { CardDisplayInput } from '../../../../src/cards/display-input.ts';
import { SyntaxRuntime } from '../../../../src/application/syntax-runtime.ts';
import { samplePiCardPalette } from '../../../../src/syntax/pi-palette.ts';
import { DeferredRenderer } from '../../../../src/host/pi/lazy-native-renderers.ts';
import { sampleOwnedPalette } from '../../../../src/themes/owned-palette.ts';
import { themes, UI, plainRows, fixture, writeSource, writeToolDefinition, editToolDefinition, readOwner, writeOwner, editOwner, liveToolCallId, completeLiveFile, completeLiveRead, completeLiveWrite, clickFile, settled, observeNativeRendererCalls, assertNativeRendererCold, stopEntryFixtures } from './support/entry-fixture.ts';
import { loadCatalogue, type ReadContract, type ReadSynthetic } from '../../../fixtures/tool-adapters/aft/read/catalogue.ts';

afterEach(stopEntryFixtures);
const readCatalogue = loadCatalogue();
function readContract(id: string): ReadContract {
  const row = readCatalogue.contracts.get(id);
  assert.ok(row, `missing captured read ${id}`);
  return row;
}
function readSynthetic(id: string): ReadSynthetic {
  const row = readCatalogue.synthetic.get(id);
  assert.ok(row, `missing synthetic read ${id}`);
  return row;
}
function savedReadResult(row: ReadContract | ReadSynthetic) {
  if (row.result) return { content: row.result.content, ...(row.result.details ? { details: row.result.details } : {}),
    isError: 'isError' in row.result ? row.result.isError ?? false : false };
  assert.ok('error' in row && typeof row.error === 'string', row.id);
  return { content: [{ type: 'text', text: row.error }], isError: true };
}

function completeLiveEdit(h: ReturnType<typeof fixture>, tool: ToolExecutionComponent) {
  completeLiveFile(h, tool, { content: [], isError: false, details: { diff: '@@ -1 +1 @@\n-before\n+after' } });
}

test('read source updates and result invalidation prepare only current saved text', async () => {
  const preparations: unknown[] = [];
  const h = fixture('tui', false, undefined, undefined, receipt => preparations.push(receipt));
  try {
    await h.ready; await h.start();
    const callbacks = { call: 0, result: 0 }, owner = readOwner(h, 'read-refresh', { path: 'read-refresh.ts', offset: 7 }, callbacks), native = observeNativeRendererCalls(owner, callbacks);
    owner.setArgsComplete();
    const result = { content: [{ type: 'text' as const, text: 'const READ_VERSION_A = 1;' }], isError: false };
    owner.updateResult(result, false);  native.install(); owner.setExpanded(true); await settled();
    assert.match(owner.render(100).join('\n'), /7.*READ_VERSION_A/u);
    const preparedA = preparations.filter(value => (value as { phase?: unknown }).phase === 'updated').length;
    assert.ok(preparedA > 0, 'the initial expanded result is prepared');

    owner.updateResult({ content: [{ type: 'text' as const, text: 'const READ_VERSION_B = 2;' }], isError: false }, false);
     native.install(); await settled();
    const bRows = owner.render(100).join('\n');
    assert.match(bRows, /7.*READ_VERSION_B/u);
    assert.doesNotMatch(bRows, /READ_VERSION_A/u, 'same-path result replacement never revives old text');
    const preparedB = preparations.filter(value => (value as { phase?: unknown }).phase === 'updated').length;
    assert.equal(preparedB, preparedA + 1, 'one changed saved result creates one source update');

    const beforeUnchangedInvalidation = preparations.filter(value => (value as { phase?: unknown }).phase === 'updated').length;
    owner.invalidate(); native.install(); await settled();
    const unchangedRows = owner.render(100).join('\n');
    assert.match(unchangedRows, /7.*READ_VERSION_B/u);
    assert.doesNotMatch(unchangedRows, /READ_VERSION_A/u);
    assert.equal(preparations.filter(value => (value as { phase?: unknown }).phase === 'updated').length, beforeUnchangedInvalidation,
      'ordinary invalidation with unchanged saved result text reuses the read source token');
    const beforeWarm = preparations.length;
    owner.render(100); owner.render(58);
    assert.equal(preparations.length, beforeWarm, 'warm and width-only renders do not reprepare SOURCE');

    const currentResult = Reflect.get(owner, 'result') as { content: { type: string; text?: string }[] };
    currentResult.content[0]!.text = 'const READ_VERSION_C = 3;';
    owner.invalidate();  native.install(); await settled();
    const cRows = owner.render(100).join('\n');
    assert.match(cRows, /7.*READ_VERSION_C/u);
    assert.doesNotMatch(cRows, /READ_VERSION_A|READ_VERSION_B/u, 'native invalidation reads mutated saved result text');
    const preparedC = preparations.filter(value => (value as { phase?: unknown }).phase === 'updated').length;
    assert.equal(preparedC, preparedB + 1, 'same-object text mutation creates one new source update');

    owner.setExpanded(false);  await settled(); owner.render(80);
    owner.updateResult({ content: [{ type: 'text' as const, text: 'const READ_HIDDEN_D = 4;' }], isError: false }, false);
     native.install(); await settled(); owner.setExpanded(true);  native.install(); await settled();
    const dRows = owner.render(100).join('\n');
    assert.match(dRows, /7.*READ_HIDDEN_D/u);
    assert.doesNotMatch(dRows, /READ_VERSION_A|READ_VERSION_B|READ_VERSION_C/u, 'hidden updates cannot revive prior sources');
  } finally { await h.stop(); }
});

test('AFT read metadata-only invalidation refreshes source numbering and preserves literal stock fallback', async t => {
  const call = 'aft-read-metadata';
  let updates = 0;
  const h = fixture('tui', false, undefined, undefined, event => {
    if (event.phase === 'updated' && event.call === call) updates++;
  });
  try {
    await h.ready; await h.start();
    const owner = readOwner(h, call, { path: 'saved.md', startLine: '41', offset: 900 });
    const text = '41: ## Saved heading\n42: original source';
    const details: Record<string, unknown> = { success: true, content: text, text, start_line: 41, end_line: 42, lines_read: 2, total_lines: 42 };
    owner.setArgsComplete(); owner.updateResult({ content: [{ type: 'text', text }], details, isError: false }, false);
    owner.setExpanded(true); await settled();
    const first = plainRows(owner.render(100));
    assert.match(first, /┃\s+41\s+## Saved heading/u);
    assert.doesNotMatch(first, /41: ## Saved heading/u);

    details.success = false; owner.invalidate(); await settled();
    const literal = plainRows(owner.render(100));
    assert.match(literal, /┃\s+900\s+41: ## Saved heading/u, 'the same saved text with invalidated metadata is not decoded using stale coordinates');
    details.success = true; owner.invalidate(); await settled();
    details.content = 'UNRELATED_METADATA_CONTENT'; owner.invalidate(); await settled();
    assert.match(plainRows(owner.render(100)), /┃\s+900\s+41: ## Saved heading/u, 'content-correlation changes alone invalidate decoded source');
    details.content = text; owner.invalidate(); await settled();
    assert.match(plainRows(owner.render(100)), /┃\s+41\s+## Saved heading/u);
    details.start_line = 42; details.end_line = 43; owner.invalidate(); await settled();
    assert.match(plainRows(owner.render(100)), /┃\s+900\s+41: ## Saved heading/u, 'coordinate-only changes must be validated against current saved prefixes');
    details.start_line = 41; details.end_line = 42; owner.invalidate(); await settled();
    details.lines_read = 1; details.end_line = 41; owner.invalidate(); await settled();
    assert.match(plainRows(owner.render(100)), /┃\s+900\s+41: ## Saved heading/u, 'a coherent count/range change cannot reuse a previously decoded full block');
    details.lines_read = 2; details.end_line = 42; owner.invalidate(); await settled();
    const restored = plainRows(owner.render(100));
    assert.match(restored, /┃\s+41\s+## Saved heading/u);
    assert.doesNotMatch(restored, /41: ## Saved heading/u);
    const savedResult = Reflect.get(owner, 'result') as { content: { type: string; text?: string }[] };
    const hashlineText = '[/project/saved.md#1a2b]\n41: ## Saved heading\n42: original source';
    details.hashline_tag = '1a2b'; details.requested_path = '/project/saved.md';
    details.content = hashlineText; details.text = hashlineText; savedResult.content[0]!.text = hashlineText;
    const beforeHashline = updates; owner.invalidate(); await settled();
    const decoded = plainRows(owner.render(100));
    assert.match(decoded, /┃\s+41\s+## Saved heading/u);
    assert.doesNotMatch(decoded, /\/project\/saved\.md#1a2b|41: ## Saved heading/u);
    const afterDecode = updates;
    assert.ok(afterDecode > beforeHashline, 'a Hashline header and body enter the prepared source identity');

    details.hashline_tag = '2b3c'; owner.invalidate(); await settled();
    const mismatched = plainRows(owner.render(100));
    assert.match(mismatched, /900.*\/project\/saved\.md#1a2b/u, 'a mismatching tag does not authorize header removal');
    assert.ok(updates > afterDecode, 'tag-only metadata mutation invalidates decoded source');
    details.hashline_tag = '1a2b'; owner.invalidate(); await settled();
    const hashlineRestored = plainRows(owner.render(100));
    assert.match(hashlineRestored, /┃\s+41\s+## Saved heading/u);
    assert.doesNotMatch(hashlineRestored, /\/project\/saved\.md#1a2b|41: ## Saved heading/u);
    const beforeTotalInvalidation = updates;
    details.total_lines = 1; owner.invalidate(); await settled();
    const inconsistentTotal = plainRows(owner.render(100));
    assert.match(inconsistentTotal, /900.*\/project\/saved\.md#1a2b/u, 'a row beyond total_lines remains literal');
    assert.doesNotMatch(inconsistentTotal, /┃\s+41\s+## Saved heading/u);
    const afterTotalInvalidation = updates;
    t.diagnostic(`total_lines preparation: ${JSON.stringify({ before: beforeTotalInvalidation, after: afterTotalInvalidation })}`);
    assert.ok(afterTotalInvalidation > beforeTotalInvalidation, 'invalidating total_lines prepares this Read again');
    details.total_lines = 42; owner.invalidate(); await settled();
    const totalRestored = plainRows(owner.render(100));
    assert.match(totalRestored, /┃\s+41\s+## Saved heading/u);
    assert.doesNotMatch(totalRestored, /\/project\/saved\.md#1a2b|41: ## Saved heading/u);

    const count = updates;
    owner.invalidate(); await settled(); owner.render(100); owner.render(58);
    assert.equal(updates, count, 'unchanged valid metadata, warm frames and width changes retain prepared source');
  } finally { await h.stop(); }
});
test('captured empty and blank AFT reads keep distinct SDK presentations', async t => {
  for (const id of ['D-empty', 'H-empty', 'D-empty-range', 'H-empty-range']) await t.test(id, async () => {
    const baseTheme = themes.theme, originalFg = baseTheme.fg;
    const foregroundCalls: { role: Parameters<typeof baseTheme.fg>[0]; text: string }[] = [], preparations: unknown[] = [];
    const theme = Object.create(baseTheme) as typeof baseTheme;
    theme.fg = function (role: Parameters<typeof originalFg>[0], text: string) {
      foregroundCalls.push({ role, text }); return originalFg.call(this, role, text);
    };
    const h = fixture('tui', false, undefined, undefined, value => preparations.push(value));
    Object.assign(h.ctx.ui, { theme });
    const updated = () => preparations.filter(value => (value as { phase?: unknown }).phase === 'updated').length;
    const syntaxCalls = () => [h.counts.shared, h.counts.owned];
    try {
      await h.ready; await h.start(); await settled();
      const startupSyntaxCalls = syntaxCalls();
      const row = readContract(id), owner = readOwner(h, `sdk-${id}`, row.args);
      completeLiveRead(h, owner, savedReadResult(row)); await settled();
      assert.deepEqual(syntaxCalls(), startupSyntaxCalls, `${id}: empty result update does no additional syntax work`);
      const compactRows = owner.render(100), compact = plainRows(compactRows);
      await settled();
      assert.deepEqual(syntaxCalls(), startupSyntaxCalls, `${id}: empty summary does no additional syntax work`);
      assert.equal(updated(), 0, `${id}: the empty summary does not prepare a body`);
      const parameters = id.endsWith('range') ? ' [offset=4, limit=1]' : '';
      assert.equal(compact.trim(), `→ read ${String(row.args.path)}${parameters} [empty file]`, `${id}: normal read arguments and only the empty suffix`);
      assert.ok(foregroundCalls.some(call => call.role === 'muted' && call.text === ' [empty file]'),
        `${id}: the empty-file suffix is styled with Pi's muted role`);
      assert.doesNotMatch(compact, /Click to expand|#[0-9a-f]{4}/iu, `${id}: no body or Hashline header`);
      assert.match(plainRows(owner.render(34)), /\[empty\s+file\]/u, `${id}: keep the suffix through summary wrapping`);
      assert.deepEqual(owner.render(100), compactRows, `${id}: warm summary keeps the cached suffix and style`);
      const beforeExpand = updated();
      assert.equal(clickFile(owner), undefined, `${id}: summary click is inert`);
      assert.equal(Reflect.get(owner, 'expanded'), false, `${id}: clicking does not expand the read`);
      owner.setExpanded(true); await settled();
      assert.equal(plainRows(owner.render(100)), compact, `${id}: expanded history still shows only the summary`);
      assert.equal(updated(), beforeExpand, `${id}: opening the summary does not prepare a body`);
      assert.deepEqual(syntaxCalls(), startupSyntaxCalls, `${id}: summary expansion performs no additional syntax work`);
    } finally { await h.stop(); }
  });
  for (const id of ['D-blank', 'H-blank']) await t.test(id, async () => {
    const h = fixture();
    try {
      await h.ready; await h.start();
      const row = readContract(id), owner = readOwner(h, `sdk-${id}`, row.args);
      completeLiveRead(h, owner, savedReadResult(row)); owner.setExpanded(true); await settled();
      const output = plainRows(owner.render(100));
      assert.match(output, /→ Read\b/u, `${id}: pi-tidy-ui owns the read rows`);
      assert.doesNotMatch(output, /\[empty file\]/u, `${id}: a real blank row is not an empty file`);
      assert.match(output, /^[ \t]*┃[ \t]+1[ \t]*$/mu, `${id}: preserve the owned blank source gutter`);
    } finally { await h.stop(); }
  });
});
test('same-object AFT read updates remove and restore the empty summary', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const row = readContract('D-empty'), owner = readOwner(h, 'sdk-empty-same-object', row.args);
    const result = structuredClone(savedReadResult(row)) as {
      content: { type: string; text?: string }[]; isError: boolean; details: Record<string, unknown>;
    };
    completeLiveRead(h, owner, result);
    const summary = () => plainRows(owner.render(100));
    assert.match(summary(), /\[empty file\]/u);

    const details = result.details, savedText = result.content[0]!;
    const body = '1: const updated = true;\n';
    savedText.text = body; details.content = body; details.text = body;
    details.lines_read = 1; details.total_lines = 1; details.byte_size = body.length;
    owner.updateResult(result, false);
    assert.doesNotMatch(summary(), /\[empty file\]/u, 'the updated nonempty result has no retained empty suffix');

    savedText.text = ''; details.content = ''; details.text = '';
    details.lines_read = 0; details.total_lines = 0; details.byte_size = 0;
    owner.updateResult(result, false);
    assert.match(summary(), /\[empty file\]/u, 'the same result object can become a confirmed empty read again');
  } finally { await h.stop(); }
});
test('Hashline empty-file summaries require explicit false truncation evidence', async t => {
  for (const id of ['H-empty-missing-truncated', 'H-empty-truncated-string']) await t.test(id, async () => {
    const h = fixture();
    try {
      await h.ready; await h.start();
      const row = readSynthetic(id), owner = readOwner(h, `sdk-${id}`, row.args);
      completeLiveRead(h, owner, savedReadResult(row));
      const compact = plainRows(owner.render(100));
      assert.match(compact, /→ read\b/u, `${id}: pi-tidy-ui owns the read rows`);
      assert.doesNotMatch(compact, /\[empty file\]/u, `${id}: missing or non-boolean state is not proof`);
      owner.setExpanded(true); await settled();
      const expanded = plainRows(owner.render(100));
      assert.match(expanded, /→ Read\b/u, `${id}: expanded result remains in the owned renderer`);
      assert.doesNotMatch(expanded, /\[empty file\]/u, `${id}: do not hide malformed saved data`);
      const savedText = row.result.content.find(part => part.type === 'text')?.text;
      assert.ok(savedText, `${id}: persisted Hashline text exists`);
      const savedHeader = savedText.split('\n')[0]!;
      assert.ok(expanded.includes(savedHeader), `${id}: preserve the exact literal Hashline header`);
    } finally { await h.stop(); }
  });
});
test('structuredContent never replaces saved AFT read presentation data', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const saved = readContract('H-span'), savedResult = savedReadResult(saved);
    const conflict = readSynthetic('H-conflicting-structured-content');
    const structuredContent = Reflect.get(conflict.result, 'structuredContent');
    assert.equal(structuredContent, 'conflicting source must not replace saved reply');
    const plainOwner = readOwner(h, 'sdk-saved-read', saved.args), conflictOwner = readOwner(h, 'sdk-structured-read', saved.args);
    completeLiveRead(h, plainOwner, savedResult);
    completeLiveRead(h, conflictOwner, { ...savedResult, structuredContent });
    plainOwner.setExpanded(true); conflictOwner.setExpanded(true); await settled();
    const plain = plainRows(plainOwner.render(100)), conflictRows = plainRows(conflictOwner.render(100));
    assert.match(plain, /→ Read\b/u, 'saved result is rendered by pi-tidy-ui');
    assert.match(conflictRows, /→ Read\b/u, 'conflicting result is rendered by pi-tidy-ui');
    const sourcePresentation = (rows: string) => rows.split('\n').filter(line =>
      /Read case-H-span\/source\.ts|foo\(\);|bar\(\);/u.test(line));
    assert.deepEqual(sourcePresentation(conflictRows), sourcePresentation(plain),
      'structuredContent does not affect the saved result presentation');
    for (const output of [plain, conflictRows]) {
      assert.match(output, /┃\s+3\s+foo\(\);/u);
      assert.match(output, /┃\s+4\s+bar\(\);/u);
      assert.doesNotMatch(output, /conflicting source must not replace saved reply|\/project\/case-H-span/u);
    }
  } finally { await h.stop(); }
});
test('captured AFT errors and directory listings preserve Pi result state', async t => {
  for (const id of ['D-beyond-eof', 'H-beyond-eof']) await t.test(id, async () => {
    const h = fixture();
    try {
      await h.ready; await h.start();
      const row = readContract(id), owner = readOwner(h, `sdk-${id}`, row.args);
      completeLiveRead(h, owner, savedReadResult(row)); owner.setExpanded(true); await settled();
      const output = plainRows(owner.render(100));
      assert.match(output, /→ Read\b/u, `${id}: pi-tidy-ui owns the error rows`);
      assert.match(output, /\[error: tool call failed\]/u, `${id}: Pi error status is retained`);
      assert.match(output, /invalid_range/u, `${id}: saved Pi error text is shown`);
      assert.doesNotMatch(output, /\[empty file\]|\[read output truncated/u);
    } finally { await h.stop(); }
  });
  for (const id of ['D-directory', 'H-directory']) await t.test(id, async () => {
    const h = fixture();
    try {
      await h.ready; await h.start();
      const row = readContract(id), owner = readOwner(h, `sdk-${id}`, row.args);
      completeLiveRead(h, owner, savedReadResult(row)); owner.setExpanded(true); await settled();
      const output = plainRows(owner.render(100));
      assert.match(output, /→ Read\b/u, `${id}: pi-tidy-ui owns the directory rows`);
      assert.match(output, /entry\.txt/u, `${id}: saved directory entry is shown`);
      assert.doesNotMatch(output, /\[error:|\[empty file\]|\[read output truncated/u);
    } finally { await h.stop(); }
  });
});



test('compatible foreign self-rendered read defers cold source preparation outside render', async () => {
  const h = fixture();
  const updateDisplay = CardSources.prototype.updateDisplay;
  let inRender = false, renderStackUpdates = 0, updates = 0;
  CardSources.prototype.updateDisplay = function(owner, input) {
    updates++; if (inRender) renderStackUpdates++;
    return updateDisplay.call(this, owner, input);
  };
  try {
    await h.ready; await h.start();
    const stock = createReadToolDefinition('/tmp'), calls = { call: 0, result: 0 };
    const foreign = { ...stock, renderShell: 'self' as const,
      renderCall: () => { calls.call++; return new Text('foreign read call'); },
      renderResult: () => { calls.result++; return new Text('foreign read result'); } };
    const owner = new ToolExecutionComponent('read', 'foreign-visible-read', { path: 'foreign.ts', offset: 7 }, undefined,
      foreign, h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(owner);
    owner.updateResult({ content: [{ type: 'text', text: 'const FOREIGN_READ_BODY = true;' }], isError: false }, false);
    owner.setExpanded(true);
    inRender = true;
    const initialRows = plainRows(owner.render(100));
    inRender = false;
    assert.equal(renderStackUpdates, 0, 'first visible foreign frame never calls CardSources.updateDisplay synchronously');
    assert.equal(updates, 0, 'cold display construction waits until after the component render returns');
    assert.doesNotMatch(initialRows, /FOREIGN_READ_BODY/u, 'unprepared saved body is not copied through a render fallback');

    const following = readOwner(h, 'following-foreign-read', { path: 'following.ts' });
    following.updateResult({ content: [{ type: 'text', text: 'const FOLLOWING_READ = true;' }], isError: false }, false);
    updates = 0; renderStackUpdates = 0; inRender = true;
    const predecessorMeasuredRows = plainRows(following.render(100));
    inRender = false;
    assert.match(predecessorMeasuredRows, /following\.ts/u, 'the following compact read itself remains visible');
    assert.equal(renderStackUpdates, 0, 'previousLayout/fileMeasure never admits the cold preceding read during render');
    assert.equal(updates, 0, 'predecessor geometry observes no cold source preparation');

    await turn(); await settled();
    assert.ok(updates > 0, 'the existing owner work path admits deferred preparation after visibility discovery');
    const rows = plainRows(owner.render(100));
    assert.match(rows, /→ Read/u);
    assert.match(rows, /7.*FOREIGN_READ_BODY/u, 'the compatible foreign read displays only the saved result text');
    assert.equal(renderStackUpdates, 0, 'the post-render admission remains outside every render stack');
    assert.ok(calls.call > 0 && calls.result > 0, 'visibility probing uses the foreign renderer callbacks without replacing them');
  } finally { CardSources.prototype.updateDisplay = updateDisplay; await h.stop(); }
});

test('a hidden successor changes syntax identity only if the excerpt includes its preceding LF', async () => {
  const accepted = new Set<string>();
  const h = fixture('tui', false, undefined, undefined, event => { if (event.phase === 'updated') accepted.add(event.update); });
  try {
    await h.ready; await h.start();
    const edit = editOwner(h, 'edit-successor-identity');
    const diff = `-1 OLD_${'x'.repeat(3000)}\n+1 NEW_ROW`;
    const update = async (value: string) => {
      edit.updateResult({ content: [], isError: false, details: { diff: value } }, false);
      h.root.render(121); await settled();
      const view = plainRows(edit.render(121));
      assert.match(view, /NEW_ROW[\s\S]*Click to expand/u);
      assert.doesNotMatch(view, /HIDDEN_SUCCESSOR/u);
    };
    await update(diff);
    const initial = accepted.size; assert.ok(initial > 0);
    await update(`${diff}\n-2 HIDDEN_SUCCESSOR`);
    assert.equal(accepted.size, initial, 'a partial old line cannot admit the LF, so its hidden successor changes no syntax input');
    await update(`${diff}\n-2 HIDDEN_SUCCESSOR\n+2 HIDDEN_SUCCESSOR`);
    assert.equal(accepted.size, initial + 1, 'the complete new row must now include its proven LF');
  } finally { await h.stop(); }
});

test('file preview host identity ignores hidden suffixes and follows changed source metadata', async () => {
  const preparations: Parameters<NonNullable<TidyUiRuntimeOptions['cardPreparation']>>[0][] = [];
  const h = fixture('tui', false, undefined, undefined, event => preparations.push(event));
  try {
    await h.ready; await h.start();
    const source = writeSource('identity');
    const tool = writeOwner(h, 'file-source-identity', source);
    tool.setArgsComplete();
    tool.updateResult({ content: [], isError: false }, false);
    h.root.render(120); await settled();
    assert.equal((clickFile(tool, 2) as { handled?: boolean } | undefined)?.handled, true, 'select the user-owned full view from the default preview');
    assert.equal((clickFile(tool, 2) as { handled?: boolean } | undefined)?.handled, true, 'return to the bounded preview before testing identity');
    await settled();
    const sourceIdentities = () => new Set(preparations.filter(event => event.phase === 'updated').map(event => event.update)).size;
    const initialUpdates = sourceIdentities();
    assert.ok(initialUpdates > 0, 'the initial file source was accepted');

    let reads = 0, rejectWarmRead = false;
    const boundedInput: Record<string, unknown> = { path: 'file-source-identity.ts' };
    Object.defineProperty(boundedInput, 'content', { get() {
      if (rejectWarmRead) throw new Error('warm file preview reread the saved source');
      reads++; return `${source}\n${'hidden suffix '.repeat(1000)}`;
    } });
    tool.updateArgs(boundedInput); h.root.render(120); await settled();
    assert.equal(sourceIdentities(), initialUpdates, 'a new args object with only hidden suffix changes reuses the bounded preview');
    tool.updateResult({ content: [], isError: false }, false); h.root.render(120); await settled();
    reads = 0; rejectWarmRead = true;
    try {
      for (const width of [120, 120, 72, 72]) h.root.render(width);
      assert.equal(reads, 0, 'same-prefix args/result replacement refreshes the raw guard before width-only warm frames');
    } finally { rejectWarmRead = false; }
    assert.equal(sourceIdentities(), initialUpdates, 'hidden-only args and result replacements do not rebuild file source');

    tool.updateArgs({ path: 'file-source-identity.ts', content: `${source.replace('identity_row_0', 'visible_change')}\n${'hidden suffix '.repeat(1000)}` });
    h.root.render(120); await settled();
    assert.equal(sourceIdentities(), initialUpdates + 1, 'a visible preview-prefix change is adopted');
    assert.ok(h.root.render(120).join('\n').includes('visible_change'));

    const patch = '@@ -1,1 +1,1 @@\n-const old_saved_value = 0;\n+const selected_patch_value = 1;';
    tool.updateResult({ content: [], isError: false, details: { patch,
      diff: '@@ -1,1 +1,1 @@\n-const old_diff_value = 0;\n+const ignored_diff_value = 1;' } }, false);
    h.root.render(120); await settled();
    assert.equal(sourceIdentities(), initialUpdates + 2, 'a new result object carrying selected saved-patch metadata changes the source identity');
    let output = h.root.render(120).join('\n');
    assert.ok(output.includes('selected_patch_value'), `saved patch wins over its alternate diff: ${output}`);
    assert.ok(!output.includes('ignored_diff_value'));

    const replacementPatch = '@@ -1,1 +1,1 @@\n-const previous_saved_value = 0;\n+const latest_saved_value = 2;';
    tool.updateResult({ content: [], isError: false, details: { patch: replacementPatch } }, false);
    h.root.render(120); await settled();
    assert.equal(sourceIdentities(), initialUpdates + 3, 'a same-args changed saved patch refreshes its visible source');
    output = h.root.render(120).join('\n');
    assert.ok(output.includes('latest_saved_value'), `latest saved diff is prepared: ${output}`);
    assert.ok(!output.includes('selected_patch_value'));

    tool.updateResult({ content: [], isError: false, details: { patch, truncated: true, noOp: true } }, false);
    h.root.render(120); await settled();
    output = h.root.render(120).join('\n');
    assert.ok(output.includes('visible_change'), `truncated output returns to the supplied content: ${output}`);
    assert.ok(!output.includes('selected_patch_value'));
    assert.ok(output.includes('[diff unavailable]'));
    assert.ok(output.includes('visible_change'));
  } finally { await h.stop(); }
});

test('warm bounded file renders do not reread, segment or reclassify saved source', async (t) => {
  const preparations: Parameters<NonNullable<TidyUiRuntimeOptions['cardPreparation']>>[0][] = [];
  const h = fixture('tui', false, undefined, undefined, event => preparations.push(event));
  let segmentationCalls = 0, segmentedUnits = 0;
  const segment = Intl.Segmenter.prototype.segment;
  try {
    await h.ready; await h.start();
    t.mock.method(Intl.Segmenter.prototype, 'segment', function (this: Intl.Segmenter, text: string) {
      if (!text.includes('warm_row_')) return segment.call(this, text);
      segmentationCalls++;
      const iterator = segment.call(this, text);
      return { [Symbol.iterator]: function* () { for (const item of iterator) { segmentedUnits++; yield item; } } };
    });
    const content = writeSource('warm'), args: Record<string, unknown> = { path: 'warm-file.ts' };
    let reads = 0;
    Object.defineProperty(args, 'content', { enumerable: true, get() { reads++; return content; } });
    const definition = writeToolDefinition(h);
    const tool = new ToolExecutionComponent('write', 'warm-file-preview', args,
      undefined, definition, h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(tool);
    tool.setArgsComplete(); tool.updateResult({ content: [], isError: false }, false);
    h.root.render(120); await settled();
    assert.ok(reads > 0, 'cold admission reads the bounded source');
    const syntaxUpdates = () => new Set(preparations.filter(event => event.phase === 'updated').map(event => event.update)).size;
    const coldSourceUpdates = syntaxUpdates();
    assert.ok(segmentationCalls > 0 && segmentedUnits > 0, 'cold prepared rows are measured from segmented source glyphs');
    reads = 0; segmentationCalls = 0; segmentedUnits = 0;
    h.root.render(120);
    h.root.render(72); await settled();
    assert.match(h.root.render(72).join('\n'), /warm_row_0/u, 'the resized preview is accepted');
    assert.equal(reads, 0, 'same-width and resized warm frames reuse the bounded source snapshot');
    assert.equal(segmentationCalls, 0, 'warm and resized frames do not construct another measurement');
    assert.equal(segmentedUnits, 0, 'warm and resized frames do not segment source glyphs');
    assert.equal(syntaxUpdates(), coldSourceUpdates, 'warm and resized frames do not reclassify the file source');

    const lines = content.split('\n');
    const replacement = [...lines.slice(0, 10), ...Array.from({ length: 4 }, (_, i) => `const changed_hidden_tail_${i} = ${i};`), ''].join('\n');
    const nextArgs: Record<string, unknown> = { path: 'warm-file.ts' }; let nextReads = 0;
    Object.defineProperty(nextArgs, 'content', { enumerable: true, get() { nextReads++; return replacement; } });
    tool.updateArgs(nextArgs as never); await settled();
    assert.ok(nextReads > 0, 'hidden-suffix replacement refreshes the current bounded raw-source guard');
    assert.equal(syntaxUpdates(), coldSourceUpdates, 'same selected prefix keeps its source identity');
    reads = 0; nextReads = 0; segmentationCalls = 0; segmentedUnits = 0;
    h.root.render(120); await settled(); h.root.render(120); h.root.render(72); await settled(); h.root.render(72);
    assert.equal(nextReads, 0, 'warm frames do not reread the replacement argument');
    assert.equal(segmentationCalls, 0, 'warm frames after hidden-only argument replacement do not create new measurement');
    assert.equal(segmentedUnits, 0, 'warm frames after hidden-only argument replacement do no grapheme work');

    tool.updateResult({ content: [], isError: false, details: { diagnostics: [] } }, false); await settled();
    assert.ok(nextReads > 0, 'result replacement refreshes the weak source input guard once');
    nextReads = 0; segmentationCalls = 0; segmentedUnits = 0;
    h.root.render(120); await settled(); h.root.render(120); h.root.render(72); await settled(); h.root.render(72);
    assert.equal(nextReads, 0, 'warm frames do not reread the refreshed result-backed source guard');
    assert.equal(segmentationCalls, 0, 'result-only hidden replacement performs no repeated measurement');
    assert.equal(segmentedUnits, 0, 'result-only hidden replacement performs no repeated segmentation');
  } finally { await h.stop(); }
});

test('an ineligible streamed file update is re-adopted from the same source identity when complete again', async () => {
  const preparations: ({ phase: string; call: string } & Record<string, unknown>)[] = [];
  const h = fixture('tui', false, undefined, undefined, event => preparations.push(event));
  try {
    await h.ready; await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const source = writeSource('reattach'), tool = writeOwner(h, 'reattach-file', source);
    completeLiveWrite(h, tool); h.root.render(120); await settled();
    const before = preparations.filter(event => event.phase === 'updated' && event.call === 'reattach-file').length;
    tool.updateArgs({ content: source } as unknown as Parameters<typeof tool.updateArgs>[0]);
    h.root.render(120); await settled();
    tool.updateArgs({ path: 'reattach.ts', content: source });
    h.root.render(120); await settled();
    const after = preparations.filter(event => event.phase === 'updated' && event.call === 'reattach-file').length;
    assert.ok(after > before, 'the same owner/source identity must be prepared again after an ineligible interval');
    assert.match(tool.render(120).join(String.fromCharCode(10)), /reattach_row_13/, 'the previously applied file returns to its full successful view');
  } finally { await h.stop(); }
});

test('hidden-only argument replacement refreshes warm source cache without rescanning the saved content', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const prefix = 'x'.repeat(8192);
    const makeArgs = (suffix: string, count: { reads: number }) => {
      const args: Record<string, unknown> = { path: 'hidden-argument.ts' };
      Object.defineProperty(args, 'content', { enumerable: true, get() { count.reads++; return `${prefix}${suffix}`; } });
      return args;
    };
    const firstReads = { reads: 0 }, nextReads = { reads: 0 };
    const tool = new ToolExecutionComponent('write', 'hidden-argument-preview', makeArgs('-first', firstReads), undefined,
      writeToolDefinition(h), h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(tool); tool.setArgsComplete(); tool.updateResult({ content: [], isError: false }, false);
    h.root.render(120); await settled();
    firstReads.reads = 0;
    tool.updateArgs(makeArgs('-second-hidden-suffix', nextReads)); await settled();
    assert.ok(nextReads.reads > 0, 'the changed args callback computes its bounded preview window');
    nextReads.reads = 0;
    for (const width of [120, 120, 72, 72]) h.root.render(width);
    assert.equal(nextReads.reads, 0, 'warm frames and resizes reuse the refreshed same-prefix source snapshot');

    tool.updateResult({ content: [], isError: false, details: { diagnostics: [] } }, false); await settled();
    assert.ok(nextReads.reads > 0, 'a result-only host update also refreshes the selected source snapshot once');
    nextReads.reads = 0;
    for (const width of [120, 120, 72, 72]) h.root.render(width);
    assert.equal(nextReads.reads, 0, 'the new result reference does not make subsequent frames reread unchanged file content');
  } finally { await h.stop(); }
});

test('hidden-only saved patch result replacement refreshes warm source cache without re-reading it', async () => {
  const preparations: ({ phase: string; call: string } & Record<string, unknown>)[] = [];
  const h = fixture('tui', false, undefined, undefined, event => preparations.push(event));
  try {
    await h.ready; await h.start();
    const newline = String.fromCharCode(10);
    const prefix = ['@@ -1,19 +1,19 @@', '-const old_value = 0;', '+const selected_value = 1;', ...Array.from({ length: 18 }, (_, i) => ` context_${i}`)].join(newline);
    const changedPrefix = ['@@ -1,19 +1,19 @@', '-const old_value = 0;', '+const selected_value = 2;', ...Array.from({ length: 18 }, (_, i) => ` context_${i}`)].join(newline);
    const makeResult = (suffix: string, count: { reads: number }, source = prefix) => {
      const details: Record<string, unknown> = {};
      Object.defineProperty(details, 'patch', { enumerable: true, get() { count.reads++; return `${source}${newline}@@ -30 +30 @@${newline} context_${suffix}`; } });
      return { content: [], isError: false, details };
    };
    const firstReads = { reads: 0 }, nextReads = { reads: 0 }, args = { path: 'hidden-result.ts', oldText: '', newText: '' };
    const tool = new ToolExecutionComponent('edit', 'hidden-result-preview', args, undefined,
      editToolDefinition(h), h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(tool); tool.setArgsComplete(); tool.updateResult(makeResult('hidden-first', firstReads), false); h.root.render(120); await settled();
    firstReads.reads = 0;
    tool.updateResult(makeResult('hidden-next', nextReads), false); await settled();
    assert.ok(nextReads.reads > 0, 'the changed result callback updates its bounded source guard');
    assert.ok(preparations.some(event => event.phase === 'updated' && event.call === 'hidden-result-preview'), 'the edit source was prepared before warm checks');
    nextReads.reads = 0;
    for (const width of [120, 120, 72, 72]) h.root.render(width);
    assert.equal(nextReads.reads, 0, 'warm frames and resize reuse the new result reference when the selected patch is unchanged');

    const beforeVisibleChange = preparations.filter(event => event.phase === 'updated' && event.call === 'hidden-result-preview').length;
    nextReads.reads = 0;
    tool.updateResult(makeResult('visible-change', nextReads, changedPrefix), false); await settled();
    assert.ok(nextReads.reads > 0, 'the source snapshot inspects the visible replacement prefix');
    assert.ok(preparations.filter(event => event.phase === 'updated' && event.call === 'hidden-result-preview').length > beforeVisibleChange,
      'a changed row inside the selected patch prefix receives new source identity');
    tool.render(120); await settled();
    const visibleRows = plainRows(tool.render(120));
    assert.match(visibleRows, /selected_value = 2/u);
    assert.doesNotMatch(visibleRows, /selected_value = 1/u, 'visible selected-source changes cannot reuse stale prepared rows');
  } finally { await h.stop(); }
});

test('same-prefix argument and patch replacement releases old raw guards while owners stay live', { skip: !global.gc }, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const selectedRows = Array.from({ length: 10 }, (_, i) => `const selected_row_${i} = ${i};`);
    const writeSourceWithTail = (tail: string) => [...selectedRows, tail, tail, tail].join('\n');
    const oldSource = writeSourceWithTail('const old_write_tail = 1;');
    const newSource = writeSourceWithTail('const new_write_tail = 2;');
    const [oldRows, newRows] = [oldSource, newSource].map(source => source.split('\n'));
    for (const rows of [oldRows, newRows]) {
      assert.deepEqual(rows.slice(0, 10), selectedRows, 'both Write inputs start with ten identical physical rows');
      assert.equal(rows.length, 13, 'each input has three further physical rows');
    }
    assert.notDeepEqual(newRows.slice(10), oldRows.slice(10), 'the hidden Write tails differ');
    const write = writeOwner(h, 'raw-guard-write', oldSource);
    write.setArgsComplete(); write.updateResult({ content: [], isError: false }, false); h.root.render(120); await settled();
    const beforePreview = plainRows(write.render(120));
    for (const row of selectedRows) assert.ok(beforePreview.includes(row), `the Write preview displays ${row}`);
    assert.doesNotMatch(beforePreview, /(?:old|new)_write_tail/u, 'the preview does not display the differing tail');
    let oldArgs: object | undefined = Reflect.get(write, 'args') as object;
    const oldArgsRef = new WeakRef(oldArgs);
    write.updateArgs({ path: 'raw-guard-write.ts', content: newSource });
    h.root.render(120); await settled(); oldArgs = undefined;
    assert.equal(plainRows(write.render(120)), beforePreview, 'the replacement preserves the visible Write preview');

    const patch = (tail: string) => ['@@ -1,18 +1,18 @@', '-const old = 0;', '+const next = 1;',
      ...Array.from({ length: 17 }, (_, i) => ` context_${i}${i >= 7 ? tail : ''}`)].join('\n');
    const edit = new ToolExecutionComponent('edit', 'raw-guard-edit', { path: 'raw-guard-edit.ts', oldText: '', newText: '' }, undefined,
      editToolDefinition(h), h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(edit); edit.setArgsComplete();
    let oldResult: object | undefined = { content: [], isError: false, details: { patch: patch('_old') } };
    edit.updateResult(oldResult as never, false); h.root.render(120); await settled();
    const oldResultRef = new WeakRef(oldResult);
    edit.updateResult({ content: [], isError: false, details: { patch: patch('_new') } }, false);
    h.root.render(120); await settled(); oldResult = undefined;

    for (let attempt = 0; attempt < 40 && (oldArgsRef.deref() || oldResultRef.deref()); attempt++) {
      await turn(); global.gc!(); await turn();
    }
    assert.equal(oldArgsRef.deref() === undefined, true, 'same-preview argument replacement refreshes its weak raw-source guard');
    assert.equal(oldResultRef.deref() === undefined, true, 'same-preview saved-patch replacement refreshes its weak raw-source guard');
    assert.equal(h.root.children.includes(write), true, 'the write owner remains attached');
    assert.equal(h.root.children.includes(edit), true, 'the edit owner remains attached');
    assert.equal(plainRows(write.render(120)), beforePreview, 'the live Write still renders after collection');
  } finally { await h.stop(); }
});

test('full write tracks the content fallback when saved patch metadata contains only context', async () => {
  const preparations: ({ phase: string; call: string } & Record<string, unknown>)[] = [];
  const h = fixture('tui', false, undefined, undefined, event => preparations.push(event));
  try {
    await h.ready; await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const first = writeSource('fallback_first'), tool = writeOwner(h, 'full-content-fallback', first);
    tool.markExecutionStarted();
    const result = { content: [], isError: false, details: { patch: '@@ -1,1 +1,1 @@\n context_only' } };
    h.events.get('tool_execution_end')!({ type: 'tool_execution_end', toolCallId: liveToolCallId(tool), toolName: 'write', result, isError: false }, h.ctx);
    tool.updateResult(result, false); h.root.render(120); await settled();
    assert.ok(tool.render(120).some(row => row.includes('fallback_first_row_0')), 'valid context-only saved metadata falls back to supplied write content');
    const before = preparations.filter(event => event.phase === 'updated' && event.call === 'full-content-fallback').length;
    const next = writeSource('fallback_next'); tool.updateArgs({ path: 'full-content-fallback.ts', content: next }); tool.setArgsComplete();
    h.root.render(120); await settled();
    assert.ok(preparations.filter(event => event.phase === 'updated' && event.call === 'full-content-fallback').length > before,
      'full-mode identity includes possible fallback content even when the selected saved patch is unchanged');
    assert.ok(tool.render(120).some(row => row.includes('fallback_next_row_0')), 'new full-mode fallback content replaces the old code display');
  } finally { await h.stop(); }
});

test('ineligible file ownership releases superseded argument and result snapshots', { skip: !global.gc }, async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const tool = writeOwner(h, 'ineligible-source-release', writeSource('before_ineligible'));
    completeLiveWrite(h, tool);
    h.root.render(80); await settled();
    let oldArgs: object | undefined = Reflect.get(tool, 'args') as object;
    let oldResult: object | undefined = Reflect.get(tool, 'result') as object;
    const oldArgsRef = new WeakRef(oldArgs), oldResultRef = new WeakRef(oldResult);

    tool.updateResult({ content: [{ type: 'text', text: 'failed' }], isError: true }, false);
    tool.updateArgs({ path: 'after.ts', content: 'const after = true;\\n' });
    h.root.render(80); await settled();
    oldArgs = undefined; oldResult = undefined;
    for (let attempt = 0; attempt < 40 && (oldArgsRef.deref() || oldResultRef.deref()); attempt++) {
      await turn(); global.gc!(); await turn();
    }
    assert.equal(oldArgsRef.deref(), undefined, 'the live host keeps the replacement args, not the previous full input snapshot');
    assert.equal(oldResultRef.deref(), undefined, 'ineligible state keeps no previous result object solely as an identity key');
    assert.equal(h.root.children.includes(tool), true, 'the host owner stays alive while obsolete input objects are collected');
  } finally { await h.stop(); }
});

test('entry uses prepared file path and preserves actual SDK args/results on warm and resized frames', async () => {
  const h = fixture();
  const tool = new ToolExecutionComponent('write', 'entry-write', { path: 'tiny.ts', content: 'const x=1;' }, undefined,
    writeToolDefinition(h), h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
  tool.setArgsComplete(); tool.updateResult({ content: [{ type: 'text', text: 'written' }], isError: false }, false); h.root.addChild(tool);
  const args = JSON.stringify(Reflect.get(tool, 'args')), result = JSON.stringify(Reflect.get(tool, 'result'));
  const original = PiFallbackCoordinator.prototype.adoptPiFlat;
  let stores = 0, inRender = false, storesInRender = 0;
  PiFallbackCoordinator.prototype.adoptPiFlat = function (...parameters) {
    stores++; if (inRender) storesInRender++;
    return original.apply(this, parameters);
  };
  const render = (width: number) => { inRender = true; try { return h.root.render(width); } finally { inRender = false; } };
  try {
    await h.start(); render(80); assert.equal(stores, 0); await settled(); const before = { ...h.counts };
    assert.equal(stores, 1, 'one prepared public Pi bridge, not the legacy render classifier');
    for (const width of [80, 60, 100, 80]) render(width);
    await settled(); assert.deepEqual(h.counts, before); assert.equal(stores, 1); assert.equal(storesInRender, 0);
    assert.equal(JSON.stringify(Reflect.get(tool, 'args')), args); assert.equal(JSON.stringify(Reflect.get(tool, 'result')), result);
  } finally { PiFallbackCoordinator.prototype.adoptPiFlat = original; }
});

test('entry projects trusted terminal backgrounds into prepared Pi input without replacing public foreground bindings', async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'tidy-entry-colors-')), path = join(directory, 'theme.json');
  const backgrounds = new Set(['selectedBg', 'searchMatchBg', 'userMessageBg', 'customMessageBg', 'toolPendingBg', 'toolSuccessBg', 'toolErrorBg']);
  const fg: Record<string, string> = {}, bg: Record<string, string> = {}, stock: Theme = themes.getThemeByName('dark')!;
  for (const [role, color] of Object.entries(stock.colors))
    (backgrounds.has(role) ? bg : fg)[role] = colorToHex(color);
  Object.assign(fg, { text: '', toolOutput: '#eeeeee', dim: '', muted: '', toolDiffAdded: '#00ff00', toolDiffRemoved: '#ff0000' });
  for (const role of Object.keys(fg)) if (role.startsWith('syntax')) fg[role] = '#eeeeee';
  Object.assign(bg, { toolPendingBg: '', toolSuccessBg: '#2d4935', toolErrorBg: '#492d35' });
  themes.setTerminalColors({ foreground: { r: 229, g: 229, b: 231 }, background: { r: 10, g: 11, b: 12 } });
  const original = SyntaxRuntime.prototype.preparePaletteInput, originalVisit = CardSources.prototype.visit;
  const preparedPaints: { mode: string; opens: readonly string[] }[] = [];
  CardSources.prototype.visit = function (this: CardSources<object>, owner: object, consume) {
    return originalVisit.call(this, owner, (display, paint) => {
      preparedPaints.push({ mode: paint.mode, opens: Object.values(paint.roles).map(style => style.open) }); consume(display, paint);
    });
  } as typeof CardSources.prototype.visit;
  try {
    for (const [background, mode] of [['#123456', 'truecolor'], ['#0a0b0c', 'truecolor'], ['#123456', '256color']] as const) {
      await fs.writeFile(path, JSON.stringify({ colors: { text: '#eeeeee' }, export: { pageBg: background } }));
      const h = fixture('tui', false, { async load() { return { ok: true, themePreference: { kind: 'pi', variant: 'dark' }, terminalColorsEnabled: true }; },
        async update() { return { ok: true }; } }), theme = new Theme(fg as never, bg as never, mode, { name: 'entry-colors', sourcePath: path, dim: ['dim', 'muted'] });
      Object.assign(h.ctx.ui, { theme });
      Object.assign(h.root, { terminalColorSchemeNotificationsEnabled: false, terminal: { start() {}, stop() {}, write() {} } });
      const nativeColors = theme.colors, nativePrefix = theme.getBgAnsi('toolPendingBg');
      const tool = new ToolExecutionComponent('write', 'entry-colors-write', { path: 'tiny.txt', content: 'TRUSTED_COLOR' }, undefined,
        writeToolDefinition(h), h.root as never, '/tmp');
      tool.setArgsComplete(); tool.updateResult({ content: [{ type: 'text', text: 'written' }], isError: false }, false); h.root.addChild(tool);
      const samples: { roles: ReturnType<typeof samplePiCardPalette>; mode: string; foregrounds: string[] }[] = [];
      SyntaxRuntime.prototype.preparePaletteInput = function (palette, input, revision, mode, funding) {
        if (palette.kind === 'pi' && input) samples.push({ roles: samplePiCardPalette(input, mode), mode,
          foregrounds: (['toolOutput', 'dim', 'muted'] as const).map(role => input.getFgAnsi(role)) });
        return original.call(this, palette, input, revision, mode, funding);
      };
      try {
        await h.start(); await settled(); h.root.render(80); await settled();
        const rows = h.root.render(80);
        assert.ok(rows.some(row => row.includes('TRUSTED_COLOR'))); assert.ok(samples.length > 0);
        const sample = samples.at(-1)!;
        const explicit = new Theme(fg as never, { ...bg, toolPendingBg: background } as never, mode, { dim: ['dim', 'muted'] });
        const expected = samplePiCardPalette(explicit, mode);
        assert.deepEqual(sample.roles.panel.background, expected.panel.background, 'known default must not be mistaken for an unknown terminal default');
        assert.equal(sample.roles.panel.background.kind, mode === 'truecolor' ? 'rgb' : 'indexed');
        const readyPaints = preparedPaints.filter(paint => paint.mode === mode);
        assert.ok(readyPaints.length > 0, 'the installed card published its final compiled paint');
        if (mode === '256color') assert.ok(readyPaints.every(paint => paint.opens.every(open => !/\x1b\[(?:38|48);2;/.test(open))),
          'compiled card roles follow the current public mode, independent of Pi UI chrome');
        assert.equal(sample.roles.prompt.foreground.kind, 'terminal-default');
        assert.equal(sample.roles.prompt.attributes, 8, 'raw faint must not be reapplied to an already blended RGB');
        assert.equal(sample.mode, theme.getColorMode());
        assert.deepEqual(sample.foregrounds, (['toolOutput', 'dim', 'muted'] as const).map(role => theme.getFgAnsi(role)));
        assert.deepEqual(sample.roles.addedCode.background, expected.addedCode.background, 'known equal-default and explicit background derive the same tint');
        if (background === '#123456' && mode === 'truecolor') {
          assert.deepEqual(sample.roles.panel.background, { kind: 'rgb', r: 18, g: 52, b: 86 }, 'the declared concrete background is projected exactly');
          assert.notDeepEqual(sample.roles.addedCode.background, sample.roles.panel.background, 'known foreground constraints still admit a structural tint');
        }
        const before = samples.length;
        for (const width of [80, 60, 100, 80]) h.root.render(width);
        await settled(); assert.equal(samples.length, before, 'warm/resize never resample the public Pi bindings');
        assert.equal(theme.colors, nativeColors); assert.equal(theme.getBgAnsi('toolPendingBg'), nativePrefix);
        assert.equal(nativePrefix, '\x1b[49m'); assert.equal(colorToHex(theme.colors.toolPendingBg), '#0a0b0c');
      } finally { await h.stop(); }
    }
  } finally {
    SyntaxRuntime.prototype.preparePaletteInput = original; CardSources.prototype.visit = originalVisit; themes.setTerminalColors({});
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('entry paints a saved owned palette from its installer-local input owner without a Pi preparation callback', async () => {
  const h = fixture('tui', false, { async load() { return { ok: true, themePreference: { kind: 'theme', id: 'gruvbox', variant: 'dark' }, nativeHighlightingEnabled: false }; },
    async update() { return { ok: true }; } });
  const tool = new ToolExecutionComponent('write', 'entry-owned-write', { path: 'owned.ts', content: 'const ownedInput = 1;' }, undefined,
    writeToolDefinition(h), h.root as never, '/tmp');
  tool.setArgsComplete(); tool.updateResult({ content: [{ type: 'text', text: 'written' }], isError: false }, false); h.root.addChild(tool);
  const expected = sampleOwnedPalette('gruvbox-dark', themes.theme.getColorMode()).compiledRoles.code.open;
  try {
    await h.start(); h.root.render(80); await settled();
    const rows = h.root.render(80);
    assert.ok(rows.some(row => row.includes('const ownedInput = 1;')));
    assert.ok(rows.some(row => row.includes(expected)), 'the actual installed card paints from its local owned-palette input owner');
    assert.equal(h.counts.shared, 0); assert.equal(h.counts.owned, 0, 'Native Off still paints the selected local palette');
  } finally { await h.stop(); }
});

test('valid full file preparation refusal stays custom and retries without changing expansion', async () => {
  const h = fixture(); await h.start();
  const tool = writeOwner(h, 'full-preparation-refusal', writeSource('preparation_refusal'));
  tool.setExpanded(true);
  const geometryFunding = SourceExecution.prototype.geometryFunding; let refusals = 0;
  SourceExecution.prototype.geometryFunding = function () { refusals++; return undefined; };
  try {
    completeLiveWrite(h, tool);
    const rows = tool.render(80).join('\n');
    assertNativeRendererCold(tool, 'call', 'valid full preparation refusal');
    assertNativeRendererCold(tool, 'result', 'valid full preparation refusal');
    assert.match(rows.replace(/\x1b\[[0-9;]*m/gu, '').replace(/\s+/gu, ' '), /Full file view unavailable within the current preparation or geometry budget/u);
    assert.doesNotMatch(rows, /preparation_refusal_row_13/u);
    assert.equal(Reflect.get(tool, 'expanded'), true, 'a funding refusal preserves Pi’s requested full mode');
    assert.ok(refusals > 0, 'the full-card preparation encountered the controlled refusal');
  } finally { SourceExecution.prototype.geometryFunding = geometryFunding; }
  tool.render(80);
  await settled();
  const recovered = tool.render(80).join('\n');
  assert.match(recovered, /preparation_refusal_row_13/u, 'an eligible cold visit retries the same full card after funding returns');
  assertNativeRendererCold(tool, 'call', 'recovered full card remains custom');
  assertNativeRendererCold(tool, 'result', 'recovered full card remains custom');
});

test('valid retained full file retries refused geometry without re-preparing its source', async () => {
  const h = fixture();
  const originalFunding = SourceExecution.prototype.geometryFunding;
  const originalUpdate = CardSources.prototype.updateDisplay;
  let fileUpdates = 0, geometryAttempts = 0, grantAttempts = 0;
  try {
    await h.start();
    const tool = writeOwner(h, 'full-geometry-refusal', writeSource('geometry_refusal'));
    completeLiveWrite(h, tool); tool.setExpanded(true);
    assert.match(tool.render(80).join('\n'), /geometry_refusal_row_13/u, 'the full-card precondition is accepted and visible');
    assertNativeRendererCold(tool, 'call', 'full geometry precondition');
    assertNativeRendererCold(tool, 'result', 'full geometry precondition');
    const assertDeniedFrameRetries = (width: number, attempts: () => number, label: string) => {
      for (let frame = 1; frame <= 4; frame++) {
        const beforeFrame = attempts();
        tool.render(width);
        assert.ok(attempts() > beforeFrame, `${label}: denied frame ${frame} retries`);
      }
    };

    CardSources.prototype.updateDisplay = function (...args) {
      if (args[1].kind === 'file') fileUpdates++;
      return Reflect.apply(originalUpdate, this, args);
    };
    SourceExecution.prototype.geometryFunding = function () { geometryAttempts++; return undefined; };
    let rows = tool.render(100).join('\n');
    assert.match(rows, /Full file view unavailable within the current preparation or geometry budget/u);
    assert.doesNotMatch(rows, /geometry_refusal_row_13/u);
    assert.equal(Reflect.get(tool, 'expanded'), true, 'geometry refusal preserves Pi’s requested full mode');
    assertNativeRendererCold(tool, 'call', 'valid full geometry refusal');
    assertNativeRendererCold(tool, 'result', 'valid full geometry refusal');
    const updatesAfterRefusal = fileUpdates;
    assertDeniedFrameRetries(100, () => geometryAttempts, 'geometry funding');
    assert.equal(fileUpdates, updatesAfterRefusal, 'repeated geometry refusal does not rebuild the accepted full source');

    SourceExecution.prototype.geometryFunding = originalFunding;
    rows = tool.render(100).join('\n');
    assert.match(rows, /geometry_refusal_row_13/u, 'the retained full source recovers when geometry funding returns');
    assert.equal(fileUpdates, updatesAfterRefusal, 'geometry recovery reuses the retained full source');
    assertNativeRendererCold(tool, 'call', 'recovered full layout remains custom');
    assertNativeRendererCold(tool, 'result', 'recovered full layout remains custom');

    SourceExecution.prototype.geometryFunding = function (...args) {
      const funding = Reflect.apply(originalFunding, this, args);
      return funding && { budget: funding.budget, grant: () => { grantAttempts++; return undefined; } };
    };
    rows = tool.render(101).join('\n');
    assert.match(rows, /Full file view unavailable within the current preparation or geometry budget/u);
    assertNativeRendererCold(tool, 'call', 'valid full geometry-grant refusal');
    assertNativeRendererCold(tool, 'result', 'valid full geometry-grant refusal');
    const updatesAfterPaintRefusal = fileUpdates;
    assertDeniedFrameRetries(101, () => grantAttempts, 'geometry grant');
    assert.equal(fileUpdates, updatesAfterPaintRefusal, 'geometry-grant refusal does not discard or re-prepare the accepted full source');

    SourceExecution.prototype.geometryFunding = originalFunding;
    rows = tool.render(101).join('\n');
    assert.match(rows, /geometry_refusal_row_13/u, 'the same full source recovers after ordinary geometry funding returns');
    assert.equal(fileUpdates, updatesAfterPaintRefusal, 'layout recovery reuses the retained full source');
  } finally {
    SourceExecution.prototype.geometryFunding = originalFunding;
    CardSources.prototype.updateDisplay = originalUpdate;
    await h.stop();
  }
});

test('valid full file cards stay owned across preparation and geometry refusal, then retry cold', async () => {
  const h = fixture(); const originalFunding = SourceExecution.prototype.geometryFunding;
  try {
    await h.start();
    const tool = writeOwner(h, 'funded-full-retry', writeSource('funded_full_retry'));
    completeLiveWrite(h, tool);

    SourceExecution.prototype.geometryFunding = () => undefined;
    tool.setExpanded(true);
    let rows = tool.render(80).join('\n');
    assert.match(rows, /Full file view unavailable/);
    assert.doesNotMatch(rows, /funded_full_retry_row_13/);
    assertNativeRendererCold(tool, 'call', 'valid full preparation refusal remains on the owned path');
    assertNativeRendererCold(tool, 'result', 'valid full preparation refusal never constructs stock result output');

    SourceExecution.prototype.geometryFunding = originalFunding;
    tool.render(80); await settled();
    rows = tool.render(80).join('\n');
    assert.match(rows, /funded_full_retry_row_13/, 'ordinary later render retries the same requested full mode');
    assertNativeRendererCold(tool, 'call', 'successful cold retry remains custom');

    SourceExecution.prototype.geometryFunding = function(...args) {
      const funding = originalFunding.apply(this, args);
      return funding && { budget: funding.budget, grant: () => undefined };
    };
    rows = tool.render(81).join('\n');
    assert.match(rows, /Full file view unavailable/);
    assert.doesNotMatch(rows, /funded_full_retry_row_13/);
    assertNativeRendererCold(tool, 'call', 'valid full layout refusal does not fall through to the stock renderer');
    assertNativeRendererCold(tool, 'result', 'valid full layout refusal does not construct native result rows');

    SourceExecution.prototype.geometryFunding = originalFunding;
    rows = tool.render(81).join('\n');
    assert.match(rows, /funded_full_retry_row_13/, 'later geometry admission restores the full owned view');
  } finally { SourceExecution.prototype.geometryFunding = originalFunding; await h.stop(); }
});

test('expanded final error details refuse unbudgeted untrusted text without retaining a copied body', async () => {
  const h = fixture();
  const originalFunding = SourceExecution.prototype.geometryFunding;
  let refusals = 0, budget: import('../../../../src/resources/data-budget.ts').DataBudget | undefined, retainedBefore: number | undefined;
  try {
    await h.start();
    const error = writeOwner(h, 'large-error-details', 'small request');
    error.markExecutionStarted();
    const marker = 'UNFUNDED_ERROR_TAIL';
    const body = `${'x'.repeat(2 * 1024 * 1024)}${marker}`;
    error.updateResult({ content: [{ type: 'text', text: body }], isError: true }, false);
    SourceExecution.prototype.geometryFunding = function(...args) {
      const funding = originalFunding.apply(this, args);
      if (!funding) return funding;
      budget = funding.budget; retainedBefore ??= budget.stats().retainedBytes;
      return { budget, grant: () => { refusals++; return undefined; } };
    };
    assert.equal(clickFile(error, 0)?.handled, true);
    const rows = error.render(80).join('\n');
    assert.ok(refusals > 0, 'expanded full details actually encounter a denied reservation');
    assert.match(rows, /File details are unavailable within the current geometry budget/);
    assert.match(rows, /┃/u, 'budget refusal retains the same owned error panel');
    assert.match(rows, /\[error: tool call failed\]/u, 'budget refusal does not remove the known error status');
    assert.doesNotMatch(rows, new RegExp(marker), 'an unfunded full error body never reaches the card');
    assert.equal(budget?.stats().retainedBytes, retainedBefore, 'a refused detail keeps neither copied text nor measurement charges');
    SourceExecution.prototype.geometryFunding = originalFunding;
    error.updateResult({ content: [{ type: 'text', text: 'recovered error detail' }], isError: true }, false);
    assert.match(error.render(80).join('\n'), /recovered error detail/, 'a later funded error update prepares the new current detail');
  } finally { SourceExecution.prototype.geometryFunding = originalFunding; await h.stop(); }
});

test('a malformed argument update releases funded file details while the failed edit stays attached', async () => {
  const h = fixture();
  const original = SourceExecution.prototype.geometryFunding;
  let budget: import('../../../../src/resources/data-budget.ts').DataBudget | undefined, base: number | undefined;
  try {
    await h.start();
    const tool = editOwner(h, 'invalidated-error-detail');
    tool.updateResult({ content: [{ type: 'text', text: 'Repeated error detail. '.repeat(80) }], isError: true }, false);
    SourceExecution.prototype.geometryFunding = function (...args) {
      const funding = original.apply(this, args);
      if (funding) { budget = funding.budget; base ??= budget.stats().retainedBytes; }
      return funding;
    };
    tool.setExpanded(true);
    assert.match(tool.render(80).join('\n'), /Repeated error detail/u);
    assert.ok(budget !== undefined && base !== undefined && budget.stats().retainedBytes > base);
    tool.updateArgs(null);
    assert.equal(budget.stats().retainedBytes, base);
    assert.ok(h.root.children.includes(tool));
  } finally { SourceExecution.prototype.geometryFunding = original; await h.stop(); }
});

test('expanded error details use actual measurement funding without the pending-preview limits', async () => {
  const h = fixture();
  const originalFunding = SourceExecution.prototype.geometryFunding;
  const largestSingleGrant = 1024 * 1024;
  const grants: number[] = [];
  let budget: import('../../../../src/resources/data-budget.ts').DataBudget | undefined;
  SourceExecution.prototype.geometryFunding = function (...args) {
    const funding = originalFunding.apply(this, args);
    if (!funding) return funding;
    budget = funding.budget;
    return { budget: funding.budget, grant(bytes: number) {
      grants.push(bytes);
      return bytes > largestSingleGrant ? undefined : funding.grant(bytes);
    } };
  };
  try {
    await h.start();
    const error = writeOwner(h, 'repetitive-error-details', 'request');
    const longErrorText = Array.from({ length: 7 }, (_, index) => `${'x'.repeat(650)}${index === 6 ? 'LOW_GLYPH_DETAIL_TAIL' : `detail_${index}`}`).join('\n');
    error.updateResult({ content: [{ type: 'text', text: longErrorText }], isError: true }, false);
    assert.equal(clickFile(error, 0)?.handled, true);
    const rows = error.render(80).join('\n');
    assert.match(rows, /LOW_GLYPH_DETAIL_TAIL/, 'complete saved error rows remain available under ordinary geometry grants');
    assert.ok(grants.length > 1, 'construction scratch, retained text and measured glyph storage use ordinary independent grants');
    assert.ok(grants.every(bytes => bytes <= largestSingleGrant), `no single reservation exceeds the existing 1 MiB operation budget: ${JSON.stringify(grants)}`);
    const admittedTextUnits = longErrorText.length;
    assert.ok((budget?.stats().retainedBytes ?? 0) > admittedTextUnits * 2, 'the retained complete error text has a separate charged measurement while the owner is alive');
    assert.equal(budget?.stats().outstandingPeakBytes, 0, 'completed detail preparation leaves no outstanding synthetic grant');
    const lineError = writeOwner(h, 'newline-error-details', 'request');
    const newlineTail = 'LINE_BREAK_DETAIL_TAIL';
    lineError.updateResult({ content: [{ type: 'text', text: `${'\n'.repeat(1500)}${newlineTail}` }], isError: true }, false);
    assert.equal(clickFile(lineError, 1)?.handled, true, 'newline-dense error details enter the owned full view');
    const lineRows = lineError.render(80).join('\n');
    assert.ok(lineRows.includes(newlineTail), 'funded final error text is not cut at the pending-preview physical-row ceiling');
    assert.doesNotMatch(lineRows, /additional file content is omitted/u);
    assert.doesNotMatch(lineRows, /File details are unavailable within the current geometry budget/u, 'the full detail was funded rather than refused');
  } finally { SourceExecution.prototype.geometryFunding = originalFunding; await h.stop(); }
});

test('collected expanded error owners release their funded details without a turn-wide sweep', { skip: !global.gc }, async () => {
  const h = fixture();
  const originalFunding = SourceExecution.prototype.geometryFunding;
  let retainedBytes: (() => number) | undefined;
  SourceExecution.prototype.geometryFunding = function (...args) {
    const funding = originalFunding.apply(this, args);
    if (funding) retainedBytes = () => funding.budget.stats().retainedBytes;
    return funding;
  };
  let owner: ToolExecutionComponent | undefined;
  try {
    await h.ready; await h.start();
    owner = writeOwner(h, 'orphan-error-details', 'requested body');
    owner.updateResult({ content: [{ type: 'text', text: 'saved error detail row' }], isError: true }, false);
    owner.setExpanded(true);
    const bytes = retainedBytes?.();
    assert.ok(bytes && bytes > 0, 'the deliberate full error detail owns funded text and measurement storage');
    const weak = new WeakRef(owner);
    const index = h.root.children.indexOf(owner);
    assert.notEqual(index, -1);
    h.root.children.splice(index, 1);
    owner = undefined;
    for (let attempt = 0; attempt < 40 && (weak.deref() || (retainedBytes?.() ?? bytes) >= bytes); attempt++) {
      await turn(); global.gc!(); await turn();
    }
    assert.equal(weak.deref(), undefined, 'the host can abandon a whole transcript owner without retaining it');
    assert.ok((retainedBytes?.() ?? bytes) < bytes, 'the weak-owner cleanup releases the detached funded measurement without scanning all records at turn_end');
  } finally {
    SourceExecution.prototype.geometryFunding = originalFunding;
    await h.stop();
  }
});

test('pending full details reuse funded measurement when replacement input changes only beyond the bounded prefix', async () => {
  const h = fixture();
  try {
    await h.start();
    const source = Array.from({ length: 12 }, (_, index) => `pending_line_${index}`).join('\n');
    const pending = writeOwner(h, 'pending-measurement', source);
    assert.equal(clickFile(pending, 1), undefined, 'pending details require explicit host expansion');
    pending.setExpanded(true);
    assert.match(pending.render(80).join('\n'), /pending_line_8/);

    const geometryFunding = SourceExecution.prototype.geometryFunding; const grants: number[] = [];
    SourceExecution.prototype.geometryFunding = function(...args) {
      const funding = geometryFunding.apply(this, args);
      return funding && { budget: funding.budget, grant: (bytes: number) => { grants.push(bytes); return funding.grant(bytes); } };
    };
    try {
      const beforeArgs = grants.length;
      pending.updateArgs({ path: 'pending-measurement.ts', content: `${source.slice(0, source.lastIndexOf('\n'))}\nreplacement_hidden_line` });
      await settled();
      assert.equal(grants.length, beforeArgs, 'a hidden-only argument suffix keeps the existing bounded pending text and measurement');
      const beforeResult = grants.length;
      pending.updateResult({ content: [{ type: 'text', text: `unchanged result prefix\n${'hidden result suffix '.repeat(100)}` }], isError: false }, true);
      await settled();
      assert.equal(grants.length, beforeResult, 'a hidden-only partial-result suffix keeps the existing bounded pending text and measurement');
      const beforeWarm = grants.length;
      pending.render(79); pending.render(70);
      assert.ok(grants.slice(beforeWarm).every(bytes => bytes < 10_000), `width-only reflow uses geometry-sized grants, not source-sized remeasurement grants: ${JSON.stringify(grants.slice(beforeWarm))}`);
      assertNativeRendererCold(pending, 'call', 'pending details retain the owned path after hidden replacement');
    } finally { SourceExecution.prototype.geometryFunding = geometryFunding; }
  } finally { await h.stop(); }
});

test('owned-palette mode drift schedules current refresh outside render without changing source identity', async () => {
  const h = fixture('tui', false, undefined, undefined, undefined, { kind: 'theme', id: 'gruvbox', variant: 'dark' });
  const theme = themes.getThemeByName('dark') as Theme & { getColorMode(): TerminalColorMode } | undefined;
  assert.ok(theme, 'the SDK returns a real public theme instance for this mode-change control');
  themes.setThemeInstance(theme);
  const descriptor = Object.getOwnPropertyDescriptor(theme, 'getColorMode');
  let mode = theme.getColorMode();
  Object.defineProperty(theme, 'getColorMode', { configurable: true, value: () => mode });
  const original = CardSources.prototype.updateDisplay;
  const inputs: CardDisplayInput[] = [];
  let inRender = false, updatesInRender = 0;
  CardSources.prototype.updateDisplay = function(node, input) {
    if (inRender) updatesInRender++;
    inputs.push(input);
    return original.call(this, node, input);
  };
  try {
    await h.ready; await h.start();
    const owner = writeOwner(h, 'owned-mode-deferred', 'const OWNED_MODE_REFRESH = true;');
    completeLiveWrite(h, owner); owner.setExpanded(true); owner.render(80); await settled();
    const first = inputs.at(-1);
    assert.equal(first?.kind, 'file'); if (first?.kind !== 'file') return;
    const sourceRevision = first.sourceRevision;
    mode = mode === 'truecolor' ? '256color' : 'truecolor';
    assert.equal(theme.getColorMode(), mode, 'the public Theme getter observes the changed mode before the render probe');
    inRender = true; owner.render(80); inRender = false;
    assert.equal(updatesInRender, 0, 'an already-applied owned palette never rebuilds rows or measurements on the render stack');
    await settled();
    const refreshed = inputs.at(-1);
    assert.equal(refreshed?.kind, 'file'); if (refreshed?.kind !== 'file') return;
    assert.equal(refreshed.mode, mode, 'the deferred drain re-reads current public color mode rather than a captured value');
    assert.equal(refreshed.sourceRevision, sourceRevision, 'mode-only refresh keeps the accepted source revision');
    const calls = inputs.length;
    owner.render(80); owner.render(100); await settled();
    assert.equal(inputs.length, calls, 'warm and width-only frames do not repeat display preparation');
  } finally {
    CardSources.prototype.updateDisplay = original;
    if (descriptor) Object.defineProperty(theme, 'getColorMode', descriptor);
    else Reflect.deleteProperty(theme, 'getColorMode');
    themes.initTheme('dark', false);
    await h.stop();
  }
});

test('cold expanded write and edit preparation leaves the render stack and recovers at the same expansion', async () => {
  const originalUpdate = CardSources.prototype.updateDisplay;
  for (const kind of ['write', 'edit'] as const) {
    const h = fixture(); let inRender = false, updatesInRender = 0, updatesOutsideRender = 0, siblingUpdates = 0, denyTarget = false;
    let sibling: ToolExecutionComponent | undefined, target: ToolExecutionComponent | undefined;
    CardSources.prototype.updateDisplay = function (owner, input) {
      if (inRender) updatesInRender++; else updatesOutsideRender++;
      if (owner === sibling) siblingUpdates++;
      if (owner === target && denyTarget) return false;
      return originalUpdate.call(this, owner, input);
    };
    try {
      await h.start();
      sibling = writeOwner(h, `warm-sibling-${kind}`, writeSource(`warm_sibling_${kind}`));
      completeLiveWrite(h, sibling); sibling.setExpanded(true); sibling.render(80); await settled();
      const siblingRows = sibling.render(80);
      assert.ok(siblingRows.join('\n').includes(`warm_sibling_${kind}_row_13`), `the unrelated sibling has an admitted full display before target refusal; rows:\n${siblingRows.join('\n')}`);
      updatesOutsideRender = 0; siblingUpdates = 0;
      const owner = kind === 'write' ? writeOwner(h, `deferred-${kind}`, writeSource(`deferred_${kind}`)) : editOwner(h, `deferred-${kind}`);
      h.root.removeChild(owner);
      owner.setExpanded(true);
      if (kind === 'edit') completeLiveEdit(h, owner); else completeLiveWrite(h, owner);
      Reflect.set(owner, 'hideComponent', true);
      h.root.addChild(owner);
      assert.equal(Reflect.get(owner, 'hideComponent'), true, `${kind} remains genuinely hidden after Pi updates its result`);
      assert.equal(updatesOutsideRender, 0, `${kind} has not attempted source admission while detached`);
      target = owner; denyTarget = true;
      const args = Reflect.get(owner, 'args'), result = Reflect.get(owner, 'result');
      owner.render(80);
      assert.equal(updatesOutsideRender, 0, `${kind} hidden detached-to-attached render still does not admit content`);
      Reflect.set(owner, 'hideComponent', false);

      inRender = true;
      try { owner.render(80); } finally { inRender = false; }
      const pendingRows = owner.render(80).join('\n');
      assert.match(pendingRows, /Preparing full file view/u, `${kind} distinguishes pending admission from a real funding refusal`);
      assert.doesNotMatch(pendingRows, /unavailable within the current .* budget/u);
      assert.equal(updatesInRender, 0, `${kind} cold source/display admission does not run inside its render call`);
      const framesBeforeDrain = h.root.requests;
      await settled();
      assert.ok(updatesOutsideRender > 0, `${kind} admission drains outside render`);
      assert.equal(siblingUpdates, 0, `${kind} refused outcome does not invalidate or re-admit a warm unrelated sibling`);
      const firstRequestedFrame = h.root.requests;
      assert.equal(firstRequestedFrame, framesBeforeDrain + 1, `${kind} first refusal requests exactly one ordinary status frame`);
      const attemptsBeforeRepeat = updatesOutsideRender, stableFrames = h.root.requests;
      for (let i = 0; i < 3; i++) { owner.render(80); await settled(); }
      assert.ok(updatesOutsideRender - attemptsBeforeRepeat <= 3, `${kind} repeated denied frames remain bounded to explicit attempts`);
      assert.equal(h.root.requests, stableFrames, `${kind} unchanged refusal does not create a self-sustaining frame loop`);
      assert.equal(siblingUpdates, 0, `${kind} target-only notification leaves the warm sibling cache untouched`);
      const siblingTail = sibling.render(80).join('\n');
      assert.ok(siblingTail.includes(`warm_sibling_${kind}_row_13`), `${kind} target refusal leaves the warm sibling's saved full rows available`);
      assert.equal(siblingUpdates, 0, `${kind} sibling-only render does not re-admit its source`);

      denyTarget = false;
      inRender = true;
      try { owner.render(80); } finally { inRender = false; }
      assert.equal(updatesInRender, 0, `${kind} funding recovery remains deferred`);
      await settled();
      const rows = owner.render(80).join('\n');
      assert.ok(rows.includes(kind === 'write' ? 'deferred_write_row_13' : 'after'), `${kind} saved full text recovers without changing expansion`);
      assert.equal(Reflect.get(owner, 'expanded'), true);
      assert.equal(Reflect.get(owner, 'args'), args); assert.equal(Reflect.get(owner, 'result'), result);
      const warmUpdates = updatesOutsideRender;
      inRender = true;
      try { owner.render(80); owner.render(100); } finally { inRender = false; }
      await settled();
      assert.equal(updatesOutsideRender, warmUpdates, `${kind} warm and width-only visits reuse current preparation`);
      assert.equal(updatesInRender, 0);
      assert.equal(siblingUpdates, 0);
    } finally {
      CardSources.prototype.updateDisplay = originalUpdate;
      await h.stop();
    }
  }
});

test('predecessor measurement defers cold full write and edit preparation', async () => {
  const originalUpdate = CardSources.prototype.updateDisplay;
  for (const kind of ['write', 'edit'] as const) {
    const h = fixture(); let inRender = false, updatesInRender = 0, updatesOutsideRender = 0;
    CardSources.prototype.updateDisplay = function (owner, input) {
      if (inRender) updatesInRender++; else updatesOutsideRender++;
      return originalUpdate.call(this, owner, input);
    };
    try {
      await h.start();
      const predecessor = kind === 'write' ? writeOwner(h, `measure-${kind}`, writeSource(`measure_${kind}`)) : editOwner(h, `measure-${kind}`);
      h.root.removeChild(predecessor);
      predecessor.setExpanded(true);
      if (kind === 'edit') completeLiveEdit(h, predecessor); else completeLiveWrite(h, predecessor);
      Reflect.set(predecessor, 'hideComponent', true);
      h.root.addChild(predecessor);
      assert.equal(Reflect.get(predecessor, 'hideComponent'), true);
      assert.equal(updatesOutsideRender, 0, `${kind} predecessor has not been admitted before sibling measurement`);
      const follower = readOwner(h, `measure-follower-${kind}`);
      completeLiveFile(h, follower);
      const originalArgs = Reflect.get(predecessor, 'args'), originalResult = Reflect.get(predecessor, 'result');
      Reflect.set(predecessor, 'hideComponent', false);

      inRender = true;
      let rows: readonly string[];
      try { rows = follower.render(80); } finally { inRender = false; }
      assert.ok(rows.length > 0, 'the following compact read remains visible');
      assert.equal(updatesInRender, 0, `${kind} predecessor measurement does not construct source/display rows inside the follower render`);
      await settled();
      assert.ok(updatesOutsideRender > 0, `${kind} predecessor admission drains after render`);
      const rendered = predecessor.render(80).join('\n');
      assert.ok(rendered.includes(kind === 'write' ? 'measure_write_row_13' : 'after'), `${kind} predecessor becomes available after deferred preparation`);
      assert.equal(Reflect.get(predecessor, 'args'), originalArgs); assert.equal(Reflect.get(predecessor, 'result'), originalResult);
      const warmUpdates = updatesOutsideRender;
      follower.render(80); predecessor.render(80); await settled();
      assert.equal(updatesOutsideRender, warmUpdates, `${kind} warm predecessor measurement does not repeat source/display admission`);
      assert.equal(updatesInRender, 0);
    } finally {
      CardSources.prototype.updateDisplay = originalUpdate;
      await h.stop();
    }
  }
});

test('queued palette refresh rechecks lifecycle and preserves the current token', async () => {
  const h = fixture('tui', false, undefined, undefined, undefined, { kind: 'theme', id: 'gruvbox', variant: 'dark' });
  const theme = themes.getThemeByName('dark') as Theme & { getColorMode(): TerminalColorMode } | undefined;
  assert.ok(theme, 'the SDK returns a real public Theme instance for deferred-token checks');
  themes.setThemeInstance(theme);
  const descriptor = Object.getOwnPropertyDescriptor(theme, 'getColorMode');
  let mode = theme.getColorMode();
  Object.defineProperty(theme, 'getColorMode', { configurable: true, value: () => mode });
  const original = CardSources.prototype.updateDisplay;
  const inputs: (Pick<CardDisplayInput, 'kind' | 'mode' | 'sourceRevision'> & {
    viewMode?: Extract<CardDisplayInput, { kind: 'file' }>['viewMode']; accepted: boolean;
  })[] = [];
  let observedOwner: ToolExecutionComponent | undefined;
  CardSources.prototype.updateDisplay = function (...args) {
    const [node, input] = args;
    const accepted = original.apply(this, args);
    if (node === observedOwner) {
      const { kind, mode, sourceRevision } = input;
      inputs.push({ kind, mode, sourceRevision, viewMode: input.kind === 'file' ? input.viewMode : undefined, accepted });
    }
    return accepted;
  };
  let stopped = false;
  try {
    await h.ready; await h.start();
    const owner = observedOwner = writeOwner(h, 'queued-refresh-lifecycle', 'const QUEUED_REFRESH_LIFECYCLE = true;');
    completeLiveWrite(h, owner); owner.setExpanded(true); owner.render(80); await settled();

    const otherMode = (current: TerminalColorMode): TerminalColorMode => current === '256color' ? 'truecolor' : '256color';
    const requireAcceptedFile = (label: string) => {
      const latest = inputs.at(-1);
      assert.ok(latest?.kind === 'file' && latest.accepted, `${label}: current file input is accepted`);
      return latest;
    };
    const requireFull = (label: string) => {
      const latest = requireAcceptedFile(label);
      assert.ok(latest.viewMode === 'full' && latest.mode === mode, `${label}: accepted full input uses ${mode}`);
      return latest;
    };
    const queueChange = (next: TerminalColorMode, label: string) => {
      const prior = requireFull(label);
      assert.notEqual(next, prior.mode, `${label}: the requested mode differs from the accepted mode`);
      mode = next;
      const before = inputs.length;
      owner.render(80);
      assert.equal(inputs.length, before, `${label}: mode drift is not prepared in render`);
      return { before, prior };
    };
    const refreshWhileEligible = async (next: TerminalColorMode, label: string) => {
      const { before, prior } = queueChange(next, label);
      await settled();
      assert.ok(inputs.length > before, `${label}: an eligible owner drains the mode change`);
      assert.equal(requireFull(label).sourceRevision, prior.sourceRevision, `${label}: mode-only refresh keeps the source revision`);
    };
    requireFull('initial display');

    for (const transition of ['hide', 'detach', 'zero-width', 'collapse', 'stop'] as const) {
      const initialMode = mode, next = otherMode(initialMode);
      await refreshWhileEligible(next, `${transition} control`);
      await refreshWhileEligible(initialMode, `${transition} control reset`);
      if (transition === 'collapse') assert.equal(Reflect.get(owner, 'expanded'), true, 'collapse begins with an expanded card');
      const { before: beforeSchedule } = queueChange(next, transition);
      if (transition === 'stop') {
        await h.stop(); stopped = true;
        await settled();
        assert.equal(inputs.length, beforeSchedule, 'quiescing invalidates a queued refresh before it can prepare');
        break;
      }
      if (transition === 'hide') Reflect.set(owner, 'hideComponent', true);
      else if (transition === 'detach') h.root.removeChild(owner);
      else if (transition === 'zero-width') owner.render(0);
      else owner.setExpanded(false);
      await settled();
      const retirementUpdates = inputs.slice(beforeSchedule);
      if (transition === 'collapse') {
        assert.equal(Reflect.get(owner, 'expanded'), false, 'collapse ends with a collapsed card');
        const obsolete = retirementUpdates.filter(input => input.kind !== 'file' || input.viewMode !== 'preview' || input.mode !== next);
        assert.deepEqual(obsolete, [], 'collapse permits only its current preview, never a stale full or unrelated input');
        owner.setExpanded(true);
      } else {
        assert.deepEqual(retirementUpdates, [], `${transition}: obsolete refresh adds no preparation during or after retirement`);
        if (transition === 'hide') Reflect.set(owner, 'hideComponent', false);
        else if (transition === 'detach') h.root.addChild(owner);
      }

      mode = otherMode(requireAcceptedFile(`${transition} before recovery`).mode);
      const beforeCurrent = inputs.length;
      owner.render(80);
      await settled();
      assert.ok(inputs.length > beforeCurrent, `${transition}: a later valid current token still refreshes the changed mode`);
      requireFull(`${transition} recovery`);
    }
  } finally {
    CardSources.prototype.updateDisplay = original;
    if (descriptor) Object.defineProperty(theme, 'getColorMode', descriptor);
    else Reflect.deleteProperty(theme, 'getColorMode');
    themes.initTheme('dark', false);
    if (!stopped) await h.stop();
  }
});

test('file preview host refreshes raw shebang validity with unchanged cleaned text and keeps warm reads cold', async () => {
  const preparations: Parameters<NonNullable<TidyUiRuntimeOptions['cardPreparation']>>[0][] = [];
  const h = fixture('tui', false, undefined, undefined, event => preparations.push(event));
  try {
    await h.ready; await h.start();
    const id = 'raw-preview-hint', content = `#!/usr/bin/python3\n${writeSource('raw_hint')}`;
    const tool = writeOwner(h, id, content);
    tool.setArgsComplete(); tool.updateResult({ content: [], isError: false }, false);
    h.root.render(120); await settled();
    assert.equal((clickFile(tool, 2) as { handled?: boolean } | undefined)?.handled, true);
    assert.equal((clickFile(tool, 2) as { handled?: boolean } | undefined)?.handled, true);
    await settled();
    const updates = () => new Set(preparations.filter(event => event.phase === 'updated').map(event => event.update)).size;
    const initial = updates(); assert.ok(initial > 0, 'the real host accepted the initial source');
    const controlled = `\u001b[31m${content}`;
    tool.updateArgs({ path: `${id}.ts`, content: controlled });
    h.root.render(120); await settled();
    assert.equal(updates(), initial + 1, 'a raw first-row validity change cannot reuse a stale grammar selection');

    let reads = 0, rejectReads = false;
    const replacement = { path: `${id}.ts`, get content() {
      if (rejectReads) throw new Error('warm preview reread its original source');
      reads++; return `${controlled}\n${'hidden suffix '.repeat(1000)}`;
    } };
    tool.updateArgs(replacement); h.root.render(120); await settled();
    assert.equal(updates(), initial + 1, 'the same raw selected prefix ignores a new hidden suffix');
    assert.ok(reads > 0, 'the replacement input was genuinely observed');
    reads = 0; rejectReads = true;
    try { for (const width of [120, 120, 72, 72, 120]) h.root.render(width); }
    finally { rejectReads = false; }
    assert.equal(reads, 0, 'warm frames and real width changes reuse the accepted input');

    tool.updateArgs({ path: `${id}.ts`, content }); h.root.render(120); await settled();
    assert.equal(updates(), initial + 2, 'restoring the valid original first row refreshes the selector again');
  } finally { await h.stop(); }
});

test('expanded error details reuse their measured saved text across warm frames and resize, then release on removal', async (t) => {
  const h = fixture();
  const originalFunding = SourceExecution.prototype.geometryFunding, segment = Intl.Segmenter.prototype.segment;
  let budget: import('../../../../src/resources/data-budget.ts').DataBudget | undefined, sourceReads = 0, bodySegments = 0;
  try {
    await h.ready; await h.start();
    t.mock.method(SourceExecution.prototype, 'geometryFunding', function (this: SourceExecution, ...args: Parameters<SourceExecution['geometryFunding']>) {
      const funding = originalFunding.apply(this, args);
      if (funding) budget = funding.budget;
      return funding;
    });
    t.mock.method(Intl.Segmenter.prototype, 'segment', function (this: Intl.Segmenter, text: string) {
      if (text.includes('MEASURED_ERROR_SOURCE')) bodySegments++;
      return segment.call(this, text);
    });
    const owner = writeOwner(h, 'measured-error-lifetime', 'UNAPPLIED_PROPOSAL');
    const content = [{ type: 'text' as const, text: 'MEASURED_ERROR_SOURCE\t界é\nSAVED_ERROR_TAIL' }];
    const result = { content, isError: true };
    Object.defineProperty(result, 'content', { configurable: true, get() { sourceReads++; return content; } });
    owner.updateResult(result, false); owner.setExpanded(true);
    const cold = plainRows(owner.render(80)); await settled();
    assert.match(cold, /MEASURED_ERROR_SOURCE/u); assert.match(cold, /SAVED_ERROR_TAIL/u);
    assert.ok(sourceReads > 0, 'cold preparation reads the actual saved error');
    assert.ok(bodySegments > 0, 'cold preparation measures the saved error glyphs');
    assert.ok(budget && budget.stats().retainedBytes > 0, 'the actual shared budget owns the retained error text and measurement');
    const retained = budget.stats().retainedBytes;
    sourceReads = 0; bodySegments = 0;
    for (const width of [80, 80, 61, 36, 80]) assert.match(plainRows(owner.render(width)), /SAVED_ERROR_TAIL/u);
    assert.equal(sourceReads, 0, 'unchanged and resized visits do not revisit saved source');
    assert.equal(bodySegments, 0, 'width-only reflow does not measure the saved body again');
    assert.equal(budget.stats().retainedBytes, retained, 'width history does not accumulate retained detail geometry');
    assert.equal(budget.stats().outstandingPeakBytes, 0);
    h.root.removeChild(owner);
    assert.ok(budget.stats().retainedBytes < retained, 'removal releases the held detail while the caller still owns the component');
    assert.equal(budget.stats().outstandingPeakBytes, 0);
  } finally { await h.stop(); }
});

test('same-reference final-error updates refresh owned file details through the existing host lifecycle', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const owner = writeOwner(h, 'same-reference-error', 'UNAPPLIED_PROPOSAL');
    const result = { content: [{ type: 'text' as const, text: 'PREVIOUS_SAVED_ERROR' }], isError: true };
    owner.updateResult(result, false); owner.setExpanded(true);
    assert.match(plainRows(owner.render(80)), /PREVIOUS_SAVED_ERROR/u);
    assert.equal(Reflect.get(owner, 'result') === result, true, 'the real SDK retains this result identity');
    result.content[0]!.text = 'CURRENT_SAVED_ERROR';
    owner.updateResult(result, false);
    const current = plainRows(owner.render(80));
    assert.match(current, /CURRENT_SAVED_ERROR/u, 'the update callback invalidates content even when the native result identity is reused');
    assert.doesNotMatch(current, /PREVIOUS_SAVED_ERROR|UNAPPLIED_PROPOSAL/u);
  } finally { await h.stop(); }
});

test('same-reference pending input refreshes visible details but reuses an unchanged bounded prefix', async (t) => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const source = ['PREVIOUS_PENDING_SOURCE', ...Array.from({ length: 12 }, (_, index) => `pending_stable_${index}`)].join('\n');
    const owner = writeOwner(h, 'same-reference-pending', source);
    const args = Reflect.get(owner, 'args') as { path: string; content: string };
    owner.setExpanded(true);
    assert.match(plainRows(owner.render(80)), /PREVIOUS_PENDING_SOURCE/u);
    args.content = source.replace('PREVIOUS_PENDING_SOURCE', 'CURRENT_PENDING_SOURCE');
    owner.updateArgs(args);
    assert.equal(Reflect.get(owner, 'args') === args, true, 'the real SDK retains this argument identity');
    const current = plainRows(owner.render(80));
    assert.match(current, /CURRENT_PENDING_SOURCE/u);
    assert.doesNotMatch(current, /PREVIOUS_PENDING_SOURCE/u);

    const originalFunding = SourceExecution.prototype.geometryFunding; let grants = 0;
    t.mock.method(SourceExecution.prototype, 'geometryFunding', function (this: SourceExecution, ...values: Parameters<SourceExecution['geometryFunding']>) {
      const funding = originalFunding.apply(this, values);
      return funding && { budget: funding.budget, grant: (bytes: number) => { grants++; return funding.grant(bytes); } };
    });
    args.content = `${args.content.slice(0, args.content.lastIndexOf('\n'))}\nCHANGED_HIDDEN_PENDING_SUFFIX`;
    owner.updateArgs(args); await settled();
    assert.equal(grants, 0, 'a same-object hidden-only change keeps the existing bounded text and measurement');
    const hidden = plainRows(owner.render(80));
    assert.match(hidden, /CURRENT_PENDING_SOURCE/u);
    assert.doesNotMatch(hidden, /CHANGED_HIDDEN_PENDING_SUFFIX/u);
  } finally { await h.stop(); }
});

test('same-reference partial-to-error completion replaces pending proposals with only the final saved error', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const owner = writeOwner(h, 'same-reference-failure-phase', 'UNAPPLIED_PENDING_PROPOSAL');
    const result = { content: [{ type: 'text' as const, text: 'PARTIAL_TOOL_RESULT' }], isError: false };
    owner.updateResult(result, true); owner.setExpanded(true);
    assert.match(plainRows(owner.render(80)), /UNAPPLIED_PENDING_PROPOSAL/u, 'pending expansion deliberately shows its bounded request');
    result.isError = true; result.content[0]!.text = 'FINAL_SAVED_ERROR';
    owner.updateResult(result, false);
    const completed = plainRows(owner.render(80));
    assert.match(completed, /FINAL_SAVED_ERROR/u);
    assert.match(completed, /\[error: tool call failed\]/u);
    assert.doesNotMatch(completed, /UNAPPLIED_PENDING_PROPOSAL|PARTIAL_TOOL_RESULT|Requested file content/u,
      'final failure details do not reuse the pending request body even when the result identity is unchanged');
  } finally { await h.stop(); }
});

test('same-reference pending edit fields refresh after an argument update', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const owner = editOwner(h, 'same-reference-pending-edit');
    const args = { path: 'same-reference-pending-edit.ts', edits: [{ oldText: 'ORIGINAL_EDIT_SOURCE', newText: 'PREVIOUS_PENDING_EDIT' }] };
    owner.updateArgs(args); owner.setExpanded(true);
    assert.match(plainRows(owner.render(80)), /PREVIOUS_PENDING_EDIT/u);
    args.edits[0]!.newText = 'CURRENT_PENDING_EDIT'; owner.updateArgs(args);
    const current = plainRows(owner.render(80));
    assert.match(current, /ORIGINAL_EDIT_SOURCE/u); assert.match(current, /CURRENT_PENDING_EDIT/u);
    assert.doesNotMatch(current, /PREVIOUS_PENDING_EDIT/u);
  } finally { await h.stop(); }
});

test('argument completion refreshes pending fields already mutated in the same input object', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const owner = writeOwner(h, 'same-reference-complete-args', 'PREVIOUS_INCOMPLETE_INPUT');
    owner.setExpanded(true);
    assert.match(plainRows(owner.render(80)), /PREVIOUS_INCOMPLETE_INPUT/u);
    const args = Reflect.get(owner, 'args') as { content: string };
    args.content = 'CURRENT_COMPLETED_INPUT'; owner.setArgsComplete();
    const current = plainRows(owner.render(80));
    assert.match(current, /CURRENT_COMPLETED_INPUT/u); assert.doesNotMatch(current, /PREVIOUS_INCOMPLETE_INPUT/u);
  } finally { await h.stop(); }
});

test('same-reference read error updates retain the existing lifecycle invalidation behavior', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    const owner = readOwner(h, 'same-reference-read-error');
    const result = { content: [{ type: 'text' as const, text: 'PREVIOUS_READ_ERROR' }], isError: true };
    owner.updateResult(result, false); owner.setExpanded(true);
    assert.match(plainRows(owner.render(80)), /PREVIOUS_READ_ERROR/u);
    result.content[0]!.text = 'CURRENT_READ_ERROR'; owner.updateResult(result, false);
    const current = plainRows(owner.render(80));
    assert.match(current, /CURRENT_READ_ERROR/u); assert.doesNotMatch(current, /PREVIOUS_READ_ERROR/u);
  } finally { await h.stop(); }
});

test('AFT Hashline compact verification retries outside render and follows the same SDK result', async t => {
  const h = fixture(), geometryFunding = SourceExecution.prototype.geometryFunding, segment = Intl.Segmenter.prototype.segment;
  const row = readContract('H-capstart'), result = structuredClone(savedReadResult(row));
  assert.ok(!result.isError && typeof result.details?.content === 'string', 'captured H-capstart result is successful');
  const originalContent = result.details.content, details = result.details;
  const header = originalContent.split('\n', 1)[0]!, source = 'c'.repeat(24);
  const anyWarning = /\[read output truncated(?::[^\]]+)?\]/u;
  const counts = { refusedFunding: 0, denied: 0, acceptedBytes: 0, renderGrants: 0, measuredSource: 0 };
  const phases: Record<string, typeof counts> = {};
  let refusal: 'no-funding' | 'grant-denied' | undefined, inRender = false;
  let budget: NonNullable<ReturnType<typeof geometryFunding>>['budget'] | undefined;
  const take = (name: string) => {
    const work = phases[name] = { ...counts };
    for (const key of Object.keys(counts) as (keyof typeof counts)[]) counts[key] = 0;
    return work;
  };
  try {
    await h.ready; await h.start(); await settled();
    const owner = readOwner(h, 'hashline-capstart-funded-verification', row.args);
    const render = (width = 120) => {
      inRender = true;
      try { return plainRows(owner.render(width)); } finally { inRender = false; }
    };
    t.mock.method(SourceExecution.prototype, 'geometryFunding', function(this: SourceExecution, ...args: Parameters<typeof geometryFunding>) {
      if (refusal === 'no-funding') { counts.refusedFunding++; return undefined; }
      const funding = geometryFunding.apply(this, args);
      if (!funding) return undefined;
      budget = funding.budget;
      return { budget: funding.budget, grant(bytes: number) {
        if (inRender) counts.renderGrants++;
        if (refusal === 'grant-denied') { counts.denied++; return undefined; }
        const grant = funding.grant(bytes);
        if (grant) counts.acceptedBytes += bytes;
        return grant;
      } };
    });
    t.mock.method(Intl.Segmenter.prototype, 'segment', function(this: Intl.Segmenter, text: string) {
      if (text.includes(source)) counts.measuredSource++;
      return segment.call(this, text);
    });

    refusal = 'no-funding'; completeLiveRead(h, owner, result); await settled();
    const noFunding = render(), noFundingWork = take('no funding');
    refusal = 'grant-denied'; owner.updateResult(result, false); await settled();
    const denied = render(), deniedWork = take('grant denied');
    refusal = undefined; owner.updateResult(result, false); await settled();
    const recovered = render(), recovery = take('recovery');
    const recoveryOutstanding = budget?.stats().outstandingPeakBytes;

    details.content = 'MUTATED_AFT_DETAILS_ONLY'; owner.invalidate(); await settled();
    const mutated = render(), mutation = take('mutation');
    owner.setExpanded(true); await settled(); render(); await settled();
    const mutatedFull = render(); take('literal expansion');
    owner.setExpanded(false); await settled(); take('collapse');

    details.content = originalContent; owner.invalidate(); await settled();
    const restored = render(), restoration = take('restoration');
    owner.setExpanded(true); await settled(); take('expand callback');
    render(); await settled(); const full = render(); take('cold expanded renders');
    for (const width of [120, 72, 72, 120]) render(width);
    await settled(); const warm = take('warm and resize');
    owner.setExpanded(false); await settled(); take('second collapse');
    owner.updateResult(result, false); await settled();
    const unchanged = render(), unchangedWork = take('unchanged collapsed update');

    t.diagnostic(`AFT SDK work phases: ${JSON.stringify(phases)}`);
    await t.test('a refused candidate has no warning until a successful cold retry', () => {
      assert.equal(Reflect.get(owner, 'result') === result, true, 'the real SDK keeps the same saved result');
      assert.doesNotMatch(noFunding, anyWarning);
      assert.doesNotMatch(denied, anyWarning);
      assert.ok(noFundingWork.refusedFunding > 0, 'candidate reached unavailable funding');
      assert.ok(deniedWork.denied > 0, 'candidate reached a refused grant');
      assert.match(recovered, /\[read output truncated\]/u);
      assert.ok(recovery.acceptedBytes > 0, 'cold retry received real funding');
      assert.equal(recoveryOutstanding, 0, 'cold verification closes its scratch grant');
      for (const work of [noFundingWork, deniedWork, recovery]) assert.equal(work.renderGrants, 0, 'compact render never requests verification funding');
    });
    await t.test('invalidating and restoring only metadata invalidates the compact outcome', () => {
      assert.doesNotMatch(mutated, anyWarning);
      assert.equal(anyWarning.test(mutatedFull), false, 'expanded result has no stale warning');
      assert.equal(mutatedFull.includes(header) && mutatedFull.includes(source), true, 'the expanded fallback keeps the literal saved result');
      assert.match(restored, /\[read output truncated\]/u);
      assert.ok(restoration.acceptedBytes > 0, 'restored evidence uses fresh funding');
      for (const work of [mutation, restoration]) assert.equal(work.renderGrants, 0, 'revalidation stays outside compact render');
    });
    await t.test('cold expansion measures source; warm and unchanged compact visits do not repeat work', () => {
      assert.equal(full.includes(source), true, 'the cold expansion displays the actual saved body');
      assert.ok(phases['expand callback']!.measuredSource + phases['cold expanded renders']!.measuredSource > 0,
        'one cold body measures real source glyphs');
      assert.equal(warm.measuredSource, 0, 'resize can fund reflow but does not measure source glyphs again');
      assert.equal(unchangedWork.renderGrants, 0, 'unchanged compact render does not request verification funding');
      assert.equal(unchangedWork.acceptedBytes, 0, 'unchanged collapsed update reuses the verification outcome');
      assert.equal(unchangedWork.measuredSource, 0, 'unchanged collapsed update does not prepare a body');
    });
    await t.test('restored warning carries the full reason when expanded and short label when collapsed', () => {
      assert.equal(full.includes('[read output truncated: output size limit reached]'), true, 'expanded view shows the verified reason');
      assert.match(unchanged, /\[read output truncated\]/u);
    });
  } finally { await h.stop(); }
});

test('AFT read restored while the terminal is paused verifies after resume', async t => {
  const h = fixture(), terminal = { start() {}, stop() {}, write(_data: string) {} };
  Object.assign(h.root, { terminal, terminalColorSchemeNotificationsEnabled: false, queryTerminalColors: async () => ({}) });
  const geometryFunding = SourceExecution.prototype.geometryFunding;
  let grantedBytes = 0, inRender = false, grantsInRender = 0;
  try {
    await h.ready; await h.start({ type: 'session_start', reason: 'resume' }); await settled();
    t.mock.method(SourceExecution.prototype, 'geometryFunding', function(this: SourceExecution, ...args: Parameters<typeof geometryFunding>) {
      const funding = geometryFunding.apply(this, args);
      return funding && { budget: funding.budget, grant(bytes: number) {
        if (inRender) grantsInRender++;
        const grant = funding.grant(bytes);
        if (grant) grantedBytes += bytes;
        return grant;
      } };
    });
    terminal.stop(); await settled();
    const row = readContract('H-large');
    const owner = new ToolExecutionComponent('read', 'restored-hashline-read', row.args, undefined, createReadToolDefinition('/tmp'),
      h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    owner.setArgsComplete(); owner.updateResult(savedReadResult(row), false);
    h.root.addChild(owner); await settled();
    const render = () => {
      inRender = true;
      try { return plainRows(h.root.render(120)); } finally { inRender = false; }
    };
    const paused = render(); await settled();
    const pausedBytes = grantedBytes;
    terminal.start(); render(); await settled();
    const resumed = render(); await settled();
    t.diagnostic(`restored compact read funding: ${JSON.stringify({ pausedBytes, grantedBytes, grantsInRender })}`);
    assert.doesNotMatch(paused, /\[read output truncated\]/u);
    assert.equal(pausedBytes, 0, 'the paused attach does no funded verification');
    assert.equal(grantsInRender, 0, 'restored compact rendering does not fund verification');
    assert.match(resumed, /\[read output truncated\]/u, 'resuming verifies the stored result without another tool update');
    assert.ok(grantedBytes > 0, 'deferred verification used the existing budget');
  } finally { await h.stop(); }
});

test('AFT Hashline verifies a saved notice across text parts and releases its identity on detach', async t => {
  const h = fixture(), geometryFunding = SourceExecution.prototype.geometryFunding;
  const row = readContract('H-capstart'), result = structuredClone(savedReadResult(row));
  assert.ok(result.details && typeof result.details.content === 'string');
  const saved = result.content[0]!.text!;
  const boundary = saved.indexOf('\n... (output truncated');
  assert.ok(boundary > 0);
  const body = saved.slice(0, boundary), notice = saved.slice(boundary + 1);
  result.details.content = body;
  result.content.splice(0, 1, { type: 'text', text: body }, { type: 'text', text: notice });
  let accepted = 0, budget: NonNullable<ReturnType<typeof geometryFunding>>['budget'] | undefined;
  try {
    await h.ready; await h.start(); await settled();
    t.mock.method(SourceExecution.prototype, 'geometryFunding', function(this: SourceExecution, ...args: Parameters<typeof geometryFunding>) {
      const funding = geometryFunding.apply(this, args);
      if (!funding) return undefined;
      budget = funding.budget;
      return { budget, grant: (bytes: number) => {
        const grant = funding.grant(bytes);
        if (grant) accepted++;
        return grant;
      } };
    });
    const owner = readOwner(h, 'multipart-hashline-warning', row.args);
    completeLiveRead(h, owner, result); await settled();
    const compact = () => plainRows(owner.render(120));
    assert.match(compact(), /\[read output truncated\]/u);
    assert.ok(budget && accepted > 0, 'multipart verification uses a real grant');
    const retained = budget.stats().retainedBytes, initiallyAccepted = accepted;
    assert.equal(budget.stats().outstandingPeakBytes, 0);

    owner.invalidate(); await settled();
    assert.match(compact(), /\[read output truncated\]/u);
    assert.equal(accepted, initiallyAccepted, 'unchanged multipart identity reuses the outcome');
    assert.equal(budget.stats().retainedBytes, retained);

    result.content[1]!.text = notice.replace('81-2000', '82-2000');
    owner.invalidate(); await settled();
    assert.doesNotMatch(compact(), /\[read output truncated\]/u, 'changed text part cannot keep a stale warning');
    result.content[1]!.text = notice;
    owner.invalidate(); await settled();
    assert.match(compact(), /\[read output truncated\]/u);
    assert.ok(accepted > initiallyAccepted, 'restoration verifies the changed result');
    assert.equal(budget.stats().retainedBytes, retained, 'replacement does not accumulate retained identities');
    h.root.removeChild(owner);
    assert.equal(budget.stats().retainedBytes, 0, 'detach releases the retained identity in the otherwise empty budget');
    assert.equal(budget.stats().outstandingPeakBytes, 0);
    const afterDetach = budget.stats().retainedBytes;
    h.root.addChild(owner); await settled();
    assert.match(compact(), /\[read output truncated\]/u);
    assert.equal(budget.stats().retainedBytes, retained, 'reattach acquires only the current identity');
    await h.stop();
    assert.equal(budget.stats().retainedBytes, 0, 'session reset releases the retained identity');
    assert.equal(budget.stats().outstandingPeakBytes, 0);
    t.diagnostic(`multipart warning grants=${accepted}, retained bytes=${retained}, after detach=${afterDetach}, after reset=${budget.stats().retainedBytes}`);
  } finally { await h.stop(); }
});

test('invalid SDK read arguments discard the verified warning and restoring them verifies the same result again', async t => {
  for (const [label, invalid] of [['null', null], ['array', []]] as const) await t.test(label, async sub => {
    const width = 120;
    const row = readContract('H-capstart'), result = structuredClone(savedReadResult(row));
    const saved = result.content[0]!.text!, boundary = saved.indexOf('\n... (output truncated');
    assert.ok(result.details && boundary > 0);
    const body = saved.slice(0, boundary), notice = saved.slice(boundary + 1);
    result.details.content = body;
    result.content.splice(0, 1, { type: 'text', text: body }, { type: 'text', text: notice });
    const stockRoot = new UI();
    const stock = new ToolExecutionComponent('read', `stock-invalid-${label}`, row.args, undefined, createReadToolDefinition('/tmp'),
      stockRoot as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    stockRoot.addChild(stock);
    stock.setArgsComplete(); stock.markExecutionStarted(); stock.updateResult(structuredClone(result), false);
    stock.updateArgs(invalid); await settled();
    const stockRows = stock.render(width);

    const h = fixture(), geometryFunding = SourceExecution.prototype.geometryFunding;
    const materialize = DeferredRenderer.prototype.materialize;
    const restorePaint = new Map<Component, PropertyDescriptor | undefined>();
    let nativeResultPaints = 0;
    let grants = 0, budget: NonNullable<ReturnType<typeof geometryFunding>>['budget'] | undefined;
    try {
      await h.ready; await h.start(); await settled();
      sub.mock.method(SourceExecution.prototype, 'geometryFunding', function(this: SourceExecution, ...args: Parameters<typeof geometryFunding>) {
        const funding = geometryFunding.apply(this, args);
        return funding && { budget: funding.budget, grant(bytes: number) {
          const grant = funding.grant(bytes);
          if (grant) { budget = funding.budget; grants++; }
          return grant;
        } };
      });
      const owner = readOwner(h, `aft-warning-invalid-${label}`, row.args);
      const render = () => plainRows(owner.render(width));
      completeLiveRead(h, owner, result); await settled();
      DeferredRenderer.prototype.materialize = function() {
        materialize.call(this);
        // Pi can replace the result wrapper during the frame. Count the current inner result's paint, not its creation.
        if (this !== Reflect.get(owner, 'resultRendererComponent')) return;
        const inner: Component | undefined = Reflect.get(this, 'component');
        if (!inner || restorePaint.has(inner)) return;
        const paint = inner.render;
        restorePaint.set(inner, Object.getOwnPropertyDescriptor(inner, 'render'));
        inner.render = function(width) { nativeResultPaints++; return paint.call(this, width); };
      };
      const warning = /\[read output truncated\]/u;
      assert.match(render(), warning, 'the valid SDK card verified the saved warning');
      assert.equal(nativeResultPaints, 0, 'the owned compact summary does not paint Pi results');
      assert.ok(budget && grants > 0, 'multipart verification used funded storage');
      const initialGrants = grants, retained = budget.stats().retainedBytes;
      assert.ok(retained > 0, 'the warning retains the multipart evidence charge');

      owner.updateArgs(invalid); await settled();
      const rejected = owner.render(width), invalidRetained = budget.stats().retainedBytes;
      assert.deepEqual(rejected, stockRows, 'the first invalid frame matches unmodified stock Pi');
      assert.doesNotMatch(plainRows(rejected), warning, 'no stale warning on invalid arguments');
      assert.equal(nativeResultPaints, 1, 'the first invalid frame paints the native result');
      assert.equal(invalidRetained, 0, 'invalid arguments release the old warning evidence');
      assert.equal(grants, initialGrants, 'invalid arguments do not fund new verification');

      owner.updateArgs(row.args); await settled();
      assert.equal(Reflect.get(owner, 'result') === result, true, 'only the arguments changed');
      assert.match(render(), warning, 'valid arguments recover the verified warning');
      assert.ok(grants > initialGrants, 'recovery verifies again rather than restoring stale authority');
      assert.equal(budget.stats().retainedBytes, retained, 'only current warning evidence is retained');
      assert.equal(budget.stats().outstandingPeakBytes, 0, 'the scratch grant closes');
      sub.diagnostic(`invalid ${label}: first native result paints=1, initial grants=${initialGrants}, recovered grants=${grants}, retained=${retained}, invalid retained=${invalidRetained}`);
    } finally {
      DeferredRenderer.prototype.materialize = materialize;
      for (const [inner, descriptor] of restorePaint) {
        if (descriptor) Object.defineProperty(inner, 'render', descriptor);
        else Reflect.deleteProperty(inner, 'render');
      }
      await h.stop();
    }
  });
});

test('reentrant saved-result replacement cannot publish the old AFT warning or keep its scratch', async t => {
  const h = fixture(), geometryFunding = SourceExecution.prototype.geometryFunding;
  const row = readContract('H-large'), result = savedReadResult(row);
  const replacement = { content: [{ type: 'text', text: 'CURRENT_STOCK_RESULT' }], isError: false };
  let superseded = 0, budget: NonNullable<ReturnType<typeof geometryFunding>>['budget'] | undefined;
  try {
    await h.ready; await h.start(); await settled();
    const owner = readOwner(h, 'superseded-aft-warning', row.args);
    t.mock.method(SourceExecution.prototype, 'geometryFunding', function(this: SourceExecution, ...args: Parameters<typeof geometryFunding>) {
      const funding = geometryFunding.apply(this, args);
      return funding && { budget: funding.budget, grant(bytes: number) {
        const grant = funding.grant(bytes);
        if (grant && !superseded) {
          superseded++;
          budget = funding.budget;
          owner.updateResult(replacement, false);
        }
        return grant;
      } };
    });
    completeLiveRead(h, owner, result); await settled();
    const compact = plainRows(owner.render(120));
    assert.equal(superseded, 1, 'replacement occurred inside the real verification grant');
    assert.equal(Reflect.get(owner, 'result') === replacement, true);
    assert.doesNotMatch(compact, /\[read output truncated\]/u);
    assert.equal(budget?.stats().outstandingPeakBytes, 0, 'the obsolete attempt closes its scratch grant');
  } finally { await h.stop(); }
});

for (const outcome of ['reject', 'throw', 'update'] as const) {
  test(`entry ready rows remain provisional when the outer card visit must ${outcome}`, async () => {
    const h = fixture();
    const visit = CardSources.prototype.visit;
    try {
      await h.ready; await h.start();
      const owner = writeOwner(h, `ready-visit-${outcome}`, writeSource('PROVISIONAL_READY'));
      completeLiveFile(h, owner); owner.setExpanded(true);
      h.root.render(100); await settled();
      const ready = owner.render(100);
      assert.match(plainRows(ready), /PROVISIONAL_READY_row_0/u);
      let callbacks = 0, updatedVisit: boolean | undefined;
      CardSources.prototype.visit = function (node, consume) {
        if (outcome === 'update' && callbacks) return visit.call(this, node, consume);
        const accepted = visit.call(this, node, (display, paint) => {
          callbacks++; consume(display, paint);
          if (outcome === 'throw') throw new Error('provisional ready visit interrupted');
          if (outcome === 'update') owner.updateArgs({ path: 'current.ts', content: writeSource('REENTERED_CURRENT') });
        });
        if (outcome === 'update') { updatedVisit = accepted; return accepted; }
        return false;
      };
      const rejected = owner.render(outcome === 'update' ? 96 : 100);
      assert.ok(callbacks > 0, 'the real paid display reached the callback before rejection');
      assert.notDeepEqual(rejected, ready, 'callback completion alone cannot authorize returning retained rows');
      CardSources.prototype.visit = visit;
      if (outcome === 'update') {
        assert.equal(updatedVisit, false, 'the real source update revokes the provisional reflow');
        assert.doesNotMatch(plainRows(rejected), /PROVISIONAL_READY_row_0/u);
        await settled();
        assert.match(plainRows(owner.render(96)), /REENTERED_CURRENT_row_0/u);
      } else if (outcome === 'reject') assert.deepEqual(owner.render(100), ready, 'a rejected borrow preserves paid rows for a later accepted visit');
      else assert.notDeepEqual(owner.render(100), ready, 'a thrown visitor retains the existing native-hook failure policy');
    } finally { CardSources.prototype.visit = visit; await h.stop(); }
  });
}
