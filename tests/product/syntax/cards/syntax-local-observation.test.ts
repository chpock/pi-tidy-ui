import '../../../fixtures/test-guard.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { stripVTControlCharacters } from 'node:util';
import { observeSyntaxLocalWork, observeSyntaxCards, observePiPaletteWork, createWriteCaptureGate, type WriteCaptureObservation, type SyntaxCardObservation } from '../../../fixtures/syntax/syntax-local-work.ts';
import { Container } from '@earendil-works/pi-tui';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installTidyUi } from '../../../../src/index.ts';
import { SourceExecution } from '../../../../src/highlighting/source-execution.ts';
import { DataBudget } from '../../../../src/resources/data-budget.ts';
import { measure, reflow } from '../../../../src/rendering/measured-rows.ts';
import { CardSources } from '../../../../src/syntax/cards.ts';
import { SyntaxClient } from '../../../../src/application/syntax-client.ts';
import { preparePaletteInput } from '../../../../src/syntax/pi-input.ts';
import { CARD_ROLES } from '../../../../src/appearance/card-roles.ts';
import type { SavedToolResult } from '../../../../src/tool-adapters/contracts.ts';
import { hostCells } from '../../../fixtures/terminal/host-cells.ts';
import { samplePiPalette } from '../../../../src/syntax/pi-palette.ts';
import { compileStyleAnsi } from '../../../../src/appearance/style-ansi.ts';
import { resolvePublicFileToolDefinition } from '../../../fixtures/contracts/sdk-contract-support.ts';
import { bashToolReaderFixture, fileToolReaderFixture, type ToolCallFixture } from '../../../fixtures/tool-adapters/reader-fixture.ts';

type PresentationConstructionKind = 'session' | 'observation' | 'plan';
type PresentationConstructionOptions = NonNullable<Parameters<typeof installTidyUi>[2]> & {
  presentationConstructionObserver(kind: PresentationConstructionKind): void;
};

function fileInput(call: ToolCallFixture, revision: number, sourceRevision = revision, serviceRevision = revision, palette = 1) {
  const reader = fileToolReaderFixture(call);
  return { kind: 'file' as const, reader, diagnostics: reader.diagnostics('full'), revision, sourceRevision, serviceRevision, palette, mode: 'truecolor' as const };
}
function paintAllocationBytes(ticket: Parameters<typeof CardSources.prototype.prepare>[0]) {
  const state = ticket.state.deref();
  if (!state?.paint) throw new Error('paint allocation measurement requires accepted paint');
  const { paint, slots, display } = state;
  const literals = [...paint.native.values(), ...paint.pi.values()].reduce((count, member) => count + member.literals.length, 0);
  const comment = display?.kind === 'file' && !!display.group?.explanation;
  return 4096 + (CARD_ROLES.length + Number(comment)) * 640 + literals * 2560 + slots.size * 512;
}

function writeCaptureJournal(gate: ReturnType<typeof createWriteCaptureGate>, observe: (event: WriteCaptureObservation) => void = () => {}) {
  return {
    activate: (call: string, owner: object) => gate.activate(call, owner),
    observe: (event: WriteCaptureObservation, owner: object) => { observe(event); gate.observe(event, owner); },
    retire: (call: string, owner: object) => gate.retire(call, owner),
  };
}

test('presentation construction is cold-only across warm SDK render, document, mouse, and spacing visits', async () => {
  const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
  const { ToolExecutionComponent } = await import(pathToFileURL(resolve(dist, 'modes/interactive/components/tool-execution.js')).href);
  const themes = await import(pathToFileURL(resolve(dist, 'modes/interactive/theme/theme.js')).href); themes.initTheme('dark', false);
  class UI extends Container { requestRender() {} }
  const ui = new UI(), constructions = { session: 0, observation: 0, plan: 0 };
  const snapshot = () => ({ ...constructions });
  const options: PresentationConstructionOptions = {
    presentationConstructionObserver(kind) { constructions[kind]++; },
  };
  let adapter: ReturnType<typeof installTidyUi> | undefined;
  try {
    adapter = installTidyUi(ui as unknown as Parameters<typeof installTidyUi>[0], () => themes.theme, options);
    const afterInstall = snapshot();
    const definition = resolvePublicFileToolDefinition('read', undefined, '/tmp');
    if (!definition) throw new Error('the real SDK read definition is unavailable');
    const addRead = (id: string, path: string) => {
      const owner = new ToolExecutionComponent('read', id, { path }, undefined,
        definition as ConstructorParameters<typeof ToolExecutionComponent>[4],
        ui as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
      ui.addChild(owner);
      owner.updateResult({ content: [], isError: false }, false);
      return owner;
    };

    const previous = addRead('cp7b-previous', `cp7b-removed-${'x'.repeat(110)}.txt`);
    const previousRows = previous.render(80);
    assert.ok(previousRows.length > 1, 'the real predecessor is tall enough to exercise visible spacing');
    const afterPrevious = snapshot();

    const current = addRead('cp7b-current', 'cp7b-before-update.txt');
    const currentRows = current.render(80);
    assert.equal(currentRows[0], '', 'the current SDK render includes the visible predecessor gap');
    const cold = snapshot();

    const directRows = current.render(80);
    assert.equal(directRows[0], '', 'an identical direct render preserves the same spacing');
    const documentRows = stripVTControlCharacters(ui.render(80).join('\n'));
    assert.match(documentRows, /cp7b-removed/u);
    assert.match(documentRows, /cp7b-before-update/u);
    assert.equal(current.handleMouse({ type: 'click', button: 'right', x: 0, y: 0, screenX: 0, screenY: 0,
      width: 80, height: 24, shift: false, alt: false, ctrl: false }), undefined,
    'a non-activating hit test uses the same current predecessor layout');
    current.render(80);
    assert.deepEqual(snapshot(), cold, 'warm direct/document, mouse and spacing visits construct no seam objects');

    ui.removeChild(previous);
    assert.equal(adapter.cacheStats().entries, 1, 'removal releases predecessor rows while its component is still held');
    const afterRemoval = stripVTControlCharacters(ui.render(80).join('\n'));
    assert.doesNotMatch(afterRemoval, /cp7b-removed/u, 'removed predecessor rows do not return in the document');
    current.updateArgs({ path: 'cp7b-after-update.txt' });
    const afterCurrentness = stripVTControlCharacters(current.render(80).join('\n'));
    assert.match(afterCurrentness, /cp7b-after-update/u, 'a current argument update is reflected');
    assert.doesNotMatch(afterCurrentness, /cp7b-before-update/u, 'the superseded row is not restored');
    ui.removeChild(current);
    assert.equal(adapter.cacheStats().entries, 0, 'last-owner removal immediately releases the retained layout');
    assert.doesNotMatch(stripVTControlCharacters(ui.render(80).join('\n')), /cp7b-after-update/u,
      'owner cleanup prevents retained rows from reappearing');
    assert.ok(afterPrevious.session > afterInstall.session, 'a cold real component constructs a presentation session');
    assert.ok(cold.session > afterPrevious.session, 'a second real component gets its own presentation session');
  } finally { adapter?.restore({ repaint: false }); }
});

test('a new installation observes compatible tool results updated in place while presentation was off', async () => {
  const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
  const themes = await import(pathToFileURL(resolve(dist, 'modes/interactive/theme/theme.js')).href); themes.initTheme('dark', false);
  class UI extends Container { requestRender() {} }
  class CompatibleTool extends Container {
    toolName = 'write'; toolCallId = 'presentation-image-scope';
    args = { path: '/tmp/scope.ts', content: 'const scoped = true;' };
    expanded = false; hideComponent = false; isPartial = false; executionStarted = false; argsComplete = true;
    result?: SavedToolResult;
    render(_width: number) { return ['NATIVE_IMAGE_RESULT']; }
    handleMouse() { return undefined; }
    markExecutionStarted() { this.executionStarted = true; }
    updateArgs(args: typeof this.args) { this.args = args; }
    updateResult(result: SavedToolResult, partial = false) { this.result = result; this.isPartial = partial; }
    setExpanded(value: boolean) { this.expanded = value; }
    getRenderContext() { return { cwd: '/tmp' }; }
    getRenderShell() { return 'component'; }
  }
  const ui = new UI(), owner = new CompatibleTool(); ui.addChild(owner);
  const result = { content: [{ type: 'text', text: 'saved' }] as SavedToolResult['content'], isError: false };
  let first: ReturnType<typeof installTidyUi> | undefined, second: ReturnType<typeof installTidyUi> | undefined;
  try {
    first = installTidyUi(ui as unknown as Parameters<typeof installTidyUi>[0], () => themes.theme);
    owner.updateResult(result, false); owner.render(80);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.match(stripVTControlCharacters(owner.render(80).join('\n')), /scoped/u, 'the first installation prepares the ordinary text result');
    first.restore({ repaint: false });
    result.content = [{ type: 'image' }]; owner.updateResult(result, false);
    const native = owner.render(80);
    second = installTidyUi(ui as unknown as Parameters<typeof installTidyUi>[0], () => themes.theme);
    assert.deepEqual(owner.render(80), native, 'a new installation must not retain the old text-only decision');
  } finally { second?.restore({ repaint: false }); first?.restore({ repaint: false }); }
});

test('syntax local observations count actual source measurement, not unrelated segmentation or scalar reads', () => {
  const source = 'OBSERVED_SOURCE αβ\nsecond row', budget = new DataBudget(8 * 1024 * 1024), observer = observeSyntaxLocalWork(text => text === source);
  let measured: ReturnType<typeof measure>;
  try {
    [...new Intl.Segmenter().segment(source)]; source.codePointAt(0);
    Reflect.apply(Intl.Segmenter.prototype.segment, new Intl.Segmenter(), []);
    assert.deepEqual(observer.snapshot(), { sourceSegments: 0, sourceSegmentUnits: 0, shebangFileSegments: 0, prefixScalarReads: 0 });
    measured = measure(source, budget); assert.ok(measured);
    const cold = observer.snapshot(); assert.deepEqual(cold, { sourceSegments: 1, sourceSegmentUnits: source.length, shebangFileSegments: 0, prefixScalarReads: 0 });
    for (const width of [24, 100, 60]) { const rows = reflow(measured, { mode: 'file', width }); assert.ok(rows); rows.dispose(); }
    assert.deepEqual(observer.snapshot(), cold, 'real warm reflow needs no new source measurement');
    const duplicate = measure(source, budget); assert.ok(duplicate); duplicate.dispose();
    assert.equal(observer.snapshot().sourceSegments, cold.sourceSegments + 1, 'a real redundant measurement is observable');
  } finally { measured?.dispose(); observer.restore(); }
  assert.equal(budget.stats().retainedBytes, 0);
});

test('syntax local observers restore only their still-owned operations', () => {
  const segment = Intl.Segmenter.prototype.segment, scalar = String.prototype.codePointAt, visit = CardSources.prototype.visit, update = CardSources.prototype.updateDisplay;
  const observer = observeSyntaxLocalWork();
  const observed = String.prototype.codePointAt;
  const later = function(this: string, index: number) { return observed.call(this, index); };
  const observedUpdate = CardSources.prototype.updateDisplay;
  const laterUpdate: typeof update = function(this: CardSources<object>, ...args) { return observedUpdate.apply(this, args); };
  try {
    String.prototype.codePointAt = later; CardSources.prototype.updateDisplay = laterUpdate;
    observer.restore();
    assert.equal(Intl.Segmenter.prototype.segment, segment); assert.equal(CardSources.prototype.visit, visit);
    assert.equal(String.prototype.codePointAt, later, 'do not erase a later owner');
    assert.equal(CardSources.prototype.updateDisplay, laterUpdate);
  } finally {
    if (String.prototype.codePointAt === later) String.prototype.codePointAt = scalar;
    if (CardSources.prototype.updateDisplay === laterUpdate) CardSources.prototype.updateDisplay = update;
    observer.restore();
  }
});

test('syntax card observations follow actual preparation and only outer-accepted SDK visits', async t => {
  const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
  const { ToolExecutionComponent } = await import(pathToFileURL(resolve(dist, 'modes/interactive/components/tool-execution.js')).href);
  const themes = await import(pathToFileURL(resolve(dist, 'modes/interactive/theme/theme.js')).href); themes.initTheme('dark', false);
  class UI extends Container { requestRender() {} }
  const ui = new UI(), provider = { availability: 'disabled' as const, reason: 'disabled' as const, generation: 0, initialShared: false };
  let adapter: ReturnType<typeof installTidyUi> | undefined;
  const sources = new SourceExecution({ snapshot: () => provider, isReady: () => false, classificationAccepted: () => false,
    recover: async () => assert.fail('disabled provider must not be acquired'),
    workerUnavailable: async () => assert.fail('disabled provider has no worker'),
    exhaustedRoute: async () => assert.fail('disabled provider has no route'),
    request: () => { throw Error('disabled'); } }, { onChange: (keys, groups) => adapter?.syntaxSourceChanged(keys, groups) });
  sources.setEnabled(false);
  const original = CardSources.prototype.visit, prepare = CardSources.prototype.prepare, events: SyntaxCardObservation[] = [], failure = new Error('outer visit failure');
  let ticketRef: WeakRef<Parameters<typeof prepare>[0]> | undefined;
  t.mock.method(CardSources.prototype, 'prepare', function(this: CardSources<object>, ticket: Parameters<typeof prepare>[0]) {
    ticketRef = new WeakRef(ticket); return prepare.call(this, ticket);
  });
  let outcome = 'accept', owner: WeakRef<object> | undefined, cards: WeakRef<CardSources<object>> | undefined;
  t.mock.method(CardSources.prototype, 'visit', function(this: CardSources<object>, ...args: Parameters<typeof original>) {
    owner = new WeakRef(args[0]); cards = new WeakRef(this);
    const accepted = original.apply(this, args); if (outcome === 'throw') throw failure; return outcome === 'refuse' ? false : accepted;
  });
  const observer = observeSyntaxCards(event => events.push(event));
  try {
    adapter = installTidyUi(ui, () => themes.theme, { syntax: { client: { cardSource: sources, sourceWork: sources, pi: sources.pi, sourcePump: sources, sourceStatistics: sources, snapshot: () => ({ enabled: false,
      selected: { kind: 'pi', variant: 'dark' }, standaloneVersion: 'test', provider }) }, palette: () => 1, classify: text => [text] } });
    const node = new ToolExecutionComponent('write', 'observed', { path: 'observer.ts', content: 'const observed=1;' }, undefined, resolvePublicFileToolDefinition('write', undefined, '/tmp'), ui, '/tmp');
    ui.addChild(node); node.updateResult({ content: [], isError: false }, false);
    node.render(60); for (let i = 0; i < 8; i++) await new Promise<void>(resolve => setImmediate(resolve));
    assert.ok(events.some(e => e.type === 'syntax_card_prepare' && e.kind === 'write' && e.path === 'observer.ts'));
    assert.ok(events.some(e => e.type === 'syntax_card_prepared' && e.kind === 'write'));
    const visit = CardSources.prototype.visit;
    const acceptedBefore = events.filter(e => e.type === 'syntax_card_publication').length;
    node.render(24); await Promise.resolve(); node.render(24);
    assert.ok(events.filter(e => e.type === 'syntax_card_publication').length > acceptedBefore);
    const edit = new ToolExecutionComponent('edit', 'same-path-edit', { path: 'observer.ts', oldText: 'const observed=1;', newText: 'const observed=2;' }, undefined, resolvePublicFileToolDefinition('edit', undefined, '/tmp'), ui, '/tmp');
    ui.addChild(edit); edit.updateResult({ content: [], details: { diff: '-1 const observed=1;\n+1 const observed=2;' }, isError: false }, false);
    edit.render(60);
    for (let i = 0; i < 8; i++) await new Promise<void>(resolve => setImmediate(resolve));
    node.render(24); edit.render(60);
    const written = events.findLast(e => e.type === 'syntax_card_prepared' && e.kind === 'write')!;
    const edited = events.findLast(e => e.type === 'syntax_card_prepared' && e.kind === 'edit')!;
    assert.notEqual(written.id, edited.id); assert.equal(written.path, edited.path);
    for (const prepared of [written, edited]) assert.ok(events.some(e => e.type === 'syntax_card_publication' && e.id === prepared.id && e.kind === prepared.kind && e.path === prepared.path),
      'same-path write/edit publications preserve authoritative distinct ticket identities');
    const selectedOwner = owner!.deref()!, selectedCards = cards!.deref()!;
    const preparedBefore = events.filter(e => e.type === 'syntax_card_prepared').length;
    selectedCards.prepare(ticketRef!.deref()!);
    assert.equal(events.at(-1)?.type, 'syntax_card_prepare');
    assert.equal(events.filter(e => e.type === 'syntax_card_prepared').length, preparedBefore, 'a repeated epoch bookkeeping call is not new preparation progress');
    outcome = 'refuse'; const before = events.length;
    assert.equal(selectedCards.visit(selectedOwner, () => {}), false);
    assert.equal(events.length, before, 'a callback followed by outer refusal is not publication');
    outcome = 'throw'; assert.throws(() => selectedCards.visit(selectedOwner, () => {}), error => error === failure);
    assert.equal(events.length, before, 'a callback followed by throw is not publication');
    assert.equal(CardSources.prototype.visit, visit);
    outcome = 'accept';
    assert.equal(selectedCards.visit(selectedOwner, () => observer.restore()), true);
    assert.equal(events.length, before, 'shutdown discards the provisional record and releases identity correlation');
  } finally { observer.restore(); adapter?.restore(); sources.dispose(); }
});

test('syntax local observations cover actual restored, newly demanded and backlog source measurements', () => {
  const budget = new DataBudget(8 * 1024 * 1024), observer = observeSyntaxLocalWork();
  try {
    for (const [i, source] of [": 'ONLINE_WAIT_FIRST", "printf 'USER_BASH_OUTPUT\\n'", "printf 'ORDER_CARD_7\\n'"].entries()) {
      const measured = measure(source, budget); assert.ok(measured);
      try {
        assert.equal(observer.snapshot().sourceSegments, i + 1, 'the actual new scenario source is watched');
        const before = observer.snapshot();
        const rows = reflow(measured, { mode: 'bash', width: 24 }); assert.ok(rows); rows.dispose();
        assert.deepEqual(observer.snapshot(), before);
      } finally { measured.dispose(); }
    }
  } finally { observer.restore(); }
  assert.equal(budget.stats().retainedBytes, 0);
});

test('syntax card observers preserve later preparation and visit owners', () => {
  const prepare = CardSources.prototype.prepare, visit = CardSources.prototype.visit, observer = observeSyntaxCards(() => {});
  const observedPrepare = CardSources.prototype.prepare, observedVisit = CardSources.prototype.visit;
  const laterPrepare: typeof prepare = function(this: CardSources<object>, ticket) { return observedPrepare.call(this, ticket); };
  const laterVisit: typeof visit = function(this: CardSources<object>, owner, consume) { return observedVisit.call(this, owner, consume); };
  try {
    CardSources.prototype.prepare = laterPrepare; CardSources.prototype.visit = laterVisit;
    observer.restore(); assert.equal(CardSources.prototype.prepare, laterPrepare); assert.equal(CardSources.prototype.visit, laterVisit);
  } finally {
    if (CardSources.prototype.prepare === laterPrepare) CardSources.prototype.prepare = prepare;
    if (CardSources.prototype.visit === laterVisit) CardSources.prototype.visit = visit;
    observer.restore();
  }
});

// C25C investigation probe: the dump's synchronous render and the later physical
// frame are different observations. No readiness timeout or render request is added.
test('C25C saved write cold dump precedes bounded Pi preparation and its render notice', async t => {
  const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
  const { ToolExecutionComponent } = await import(pathToFileURL(resolve(dist, 'modes/interactive/components/tool-execution.js')).href);
  const themes = await import(pathToFileURL(resolve(dist, 'modes/interactive/theme/theme.js')).href); themes.initTheme('dark', false);
  const created = ['/* write comment', 'continued write comment */', 'export const value = "界é";',
    ...Array.from({ length: 15 }, (_, i) => `const line${i + 4} = ${i + 4};`), 'const WRITE_TAIL_19 = 19;'];
  const fixtures = [
    { path: 'write-created.ts', content: 'ARGS_CREATED_MUST_NOT_REPLACE_RESULT', fixtureCase: 'created', details: { diff: created.map((line, i) => `+${i + 1} ${line}`).join('\n') } },
    { path: 'write-edited.ts', content: 'const supplied_edited = 42;', fixtureCase: 'edited', details: { diff: ' 1 const old1 = 1;\n 2 const old2 = 2;\n 3 const old3 = 3;\n 4 const old4 = 4;\n+5 const ADDED_WRITE = 5;\n 5 const tail = 6;' } },
    { path: 'write-replaced.ts', content: 'const supplied_replaced = 42;', fixtureCase: 'replaced', details: { patch: '@@ -1,2 +1,2 @@\n-const BEFORE_WRITE = 1;\n-const OLD_WRITE = 2;\n+const AFTER_WRITE = 3;\n+const NEXT_WRITE = 4;\n' } },
    { path: 'write-cleared.ts', content: '', fixtureCase: 'cleared', details: { diff: '-1 const ERASED_WRITE = 1;' } },
    { path: 'write-noop.ts', content: 'const supplied_noop = 42;', fixtureCase: 'noop', details: { diff: '', noOp: true } },
    { path: 'write-context-only.ts', content: 'const supplied_context_only = 42;', fixtureCase: 'context-only', details: { diff: ' 1 const unchanged = 1;' } },
    { path: 'write-truncated.ts', content: 'const supplied_truncated = 42;', fixtureCase: 'truncated', details: { diff: '+1 INCOMPLETE_DIFF', truncated: true } },
    { path: 'write-plain.ts', content: 'const supplied_plain = 42;', fixtureCase: 'plain', details: undefined },
  ];
  const timeline: unknown[] = [], calls: { text: string; info: { language?: string; path?: string }; styled: boolean }[] = [];
  let prepared = 0, renders = 0, complete!: () => void;
  const published = new Promise<void>(resolve => { complete = resolve; });
  class UI extends Container { requestRender() { renders++; timeline.push({ event: 'requestRender', prepared, classifications: calls.length }); if (prepared === fixtures.length) complete(); } }
  const ui = new UI();
  let adapter: ReturnType<typeof installTidyUi> | undefined;
  const client = new SyntaxClient({ standaloneVersion: '0.1.0-test', initialTheme: { kind: 'pi', variant: 'dark' }, provider: {
    tryShared: async () => undefined, acquireOwned: async () => { throw Error('offline presentation control'); },
  }, onSourceChange: (keys, groups) => {
    timeline.push({ event: 'sourceNotice', keys, groups }); adapter?.syntaxSourceChanged(keys, groups);
  }, onChange: () => adapter?.syntaxMetadataChanged() });
  await client.start();
  const sources = client.sourceWork as SourceExecution;
  const sourceChanged = client.acceptSourceChange;
  t.mock.method(client, 'acceptSourceChange', function(this: SyntaxClient, keys: readonly string[] = [], groups?: readonly number[]) {
    timeline.push({ event: 'controllerNotice', keys, groups }); return sourceChanged.call(this, keys, groups);
  });
  const original = CardSources.prototype.prepare;
  t.mock.method(CardSources.prototype, 'prepare', function(this: CardSources<object>, ticket: Parameters<typeof original>[0]) {
    original.call(this, ticket); prepared++; const owner = ticket.owner.deref();
    timeline.push({ event: 'prepared', prepared, identities: owner ? this.identities(owner) : [] });
  });
  try {
    adapter = installTidyUi(ui, () => themes.theme, { syntax: { client, palette: () => 1, classify: (text, info) => {
      const rows = themes.highlightCode(text, info.language); calls.push({ text, info, styled: rows.some((row: string) => row.includes('\x1b[')) });
      timeline.push({ event: 'classify', path: info.path, language: info.language, units: text.length }); return rows;
    } } });
    const nodes = fixtures.map(({ details, ...args }, i) => {
      const node = new ToolExecutionComponent('write', `terminal-1-${i === 7 ? 8 : i}`, args, undefined, resolvePublicFileToolDefinition('write', undefined, '/tmp'), ui, '/tmp');
      ui.addChild(node); node.updateResult({ content: [], isError: false, details }, false); return node;
    });
    const before = JSON.stringify(fixtures);
    const cold = nodes.map(node => node.render(100));
    timeline.push({ event: 'synchronousDump', prepared, classifications: calls.length, renders });
    assert.equal(calls.length, 0, 'cold dump does not synchronously invoke the classifier');
    assert.equal(prepared, 0);
    await published;
    assert.equal(prepared, fixtures.length);
    assert.ok(calls.length > 0); assert.ok(calls.every(call => call.styled));
    const first = calls.find(call => call.info.path === 'write-created.ts')!;
    assert.equal(first.text, created.slice(0, 10).join('\n'), 'collapsed saved write classifies only its accepted physical prefix');
    assert.equal(first.info.language, 'typescript');
    const coldText = stripVTControlCharacters(cold[0]!.join('\n'));
    assert.match(coldText, /Click to expand/);
    assert.doesNotMatch(coldText, /WRITE_TAIL_19/);
    const warm = nodes.map(node => node.render(100));
    const classified = calls.length;
    assert.notDeepEqual(warm[0], cold[0]);
    for (const node of nodes) node.render(100);
    assert.equal(calls.length, classified, 'settled warm render never retries a cached projection');
    assert.equal(JSON.stringify(fixtures), before);
    console.log('C25C_PROBE_BASE64 ' + Buffer.from(JSON.stringify({ timeline, calls, classifications: calls.length, prepared, renders, sourceStats: sources.stats() })).toString('base64'));
  } finally { adapter?.restore(); await client.dispose(); }
});

test('write capture readiness distinguishes neutral, valid plain, stale source/palette and rejected outer visits', async t => {
  const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
  const themes = await import(pathToFileURL(resolve(dist, 'modes/interactive/theme/theme.js')).href); themes.initTheme('dark', false);
  const events: WriteCaptureObservation[] = [], published: WriteCaptureObservation[] = [];
  const gate = createWriteCaptureGate(event => published.push(event));
  const originalVisit = CardSources.prototype.visit, originalPrepare = CardSources.prototype.prepare;
  let outcome = 'accept', ticket: WeakRef<Parameters<typeof originalPrepare>[0]> | undefined;
  t.mock.method(CardSources.prototype, 'visit', function(this: CardSources<object>, ...args: Parameters<typeof originalVisit>) {
    const accepted = originalVisit.apply(this, args);
    if (outcome === 'throw') throw new Error('rejected outer visit');
    return outcome === 'reject' ? false : accepted;
  });
  t.mock.method(CardSources.prototype, 'prepare', function(this: CardSources<object>, value: Parameters<typeof originalPrepare>[0]) {
    ticket = new WeakRef(value); return originalPrepare.call(this, value);
  });
  const observer = observeSyntaxCards(() => {}, { writeCapture: writeCaptureJournal(gate, event => events.push(event)) });
  const provider = { availability: 'disabled' as const, reason: 'disabled' as const, generation: 0, initialShared: false };
  const sources = new SourceExecution({ snapshot: () => provider, isReady: () => false, classificationAccepted: () => false,
    recover: async () => assert.fail('disabled provider must not be acquired'),
    workerUnavailable: async () => assert.fail('disabled provider has no worker'),
    exhaustedRoute: async () => assert.fail('disabled provider has no route'), request: () => assert.fail('no native work') });
  sources.setEnabled(false);
  let palette = 1, classifications = 0, onInvalidation: (() => void) | undefined;
  const cards = new CardSources({ cardSource: sources, sourceWork: sources, pi: sources.pi, snapshot: () => ({ enabled: false, selected: { kind: 'pi' as const, variant: 'dark' as const }, standaloneVersion: 'test', provider }) }, {
    preparePaletteInput: (_palette, _revision, _mode, funding) => preparePaletteInput(themes.theme, 'pi', palette, 'truecolor', funding),
    classify: text => { classifications++; return text.split('\n'); }, invalidate() { onInvalidation?.(); }, requestRender() {},
  });
  const owner = { toolName: 'write', toolCallId: 'plain-call' };
  const input = (revision: number, content = 'plain source') => fileInput({ name: 'write', args: { path: 'same.ts', content }, result: {} }, revision, revision, revision, palette);
  try {
    assert.equal(cards.updateDisplay(owner, input(1)), true);
    cards.visit(owner, () => {}); assert.equal(events.at(-1)?.status, 'pending', 'neutral shell is not a classified plain projection');
    cards.useful(owner, 1);
    let done = false; const waiting = gate.wait().then(() => { done = true; });
    await Promise.resolve(); assert.equal(done, false);
    sources.flush();
    const beforeVisit = events.length; outcome = 'reject';
    assert.equal(cards.visit(owner, () => {}), false); assert.equal(events.length, beforeVisit);
    outcome = 'throw'; assert.throws(() => cards.visit(owner, () => {}), /rejected outer visit/); assert.equal(events.length, beforeVisit);
    outcome = 'accept'; cards.visit(owner, () => {}); await waiting;
    assert.equal(events.at(-1)?.status, 'ready'); assert.equal(classifications, 1, 'successful plain is accepted without retrying for colors');
    const initial = events.at(-1)!;
    cards.visit(owner, () => {}); assert.equal(classifications, 1); assert.equal(published.length, 2, 'identical warm observations add no journal chatter');
    onInvalidation = () => { cards.visit(owner, () => {}); };
    assert.equal(cards.updateDisplay(owner, input(2, 'changed source')), true);
    cards.visit(owner, () => {}); assert.equal(events.at(-1)?.status, 'stale');
    cards.prepare(ticket!.deref()!);
    assert.equal(events.at(-1)?.status, 'ready', 'accepted paint inside preparation is sufficient without requiring an extra later visit');
    cards.visit(owner, () => {});
    assert.notEqual(events.at(-1)?.version, initial.version);
    palette = 2; const changedPalette = { ...input(3, 'changed source'), sourceRevision: 2 };
    assert.equal(cards.updateDisplay(owner, changedPalette), true);
    cards.visit(owner, () => {}); assert.equal(events.at(-1)?.status, 'stale');
    cards.prepare(ticket!.deref()!); cards.visit(owner, () => {});
    assert.equal(events.at(-1)?.status, 'ready'); assert.equal(events.at(-1)?.palette, 2);
    const other = { toolName: 'write', toolCallId: 'same-path-other-call' };
    cards.updateDisplay(other, input(1)); cards.visit(other, () => {}); cards.useful(other, 1);
    let bothDone = false; const both = gate.wait().then(() => { bothDone = true; });
    await Promise.resolve(); assert.equal(bothDone, false, 'a same-path ready call cannot satisfy another owner');
    sources.resumePreparation(); cards.visit(other, () => {}); await both;
    assert.notEqual(events.findLast(e => e.call === owner.toolCallId)?.id, events.findLast(e => e.call === other.toolCallId)?.id);
    const empty = { toolName: 'write', toolCallId: 'empty-call' };
    cards.updateDisplay(empty, input(1, '')); cards.visit(empty, () => {});
    cards.useful(empty, 1); sources.resumePreparation(); cards.visit(empty, () => {});
    assert.equal(events.at(-1)?.status, 'ready'); assert.equal(events.at(-1)?.sources, 0);
    palette = 3; cards.updateDisplay(empty, { ...input(2, ''), sourceRevision: 1 }); cards.visit(empty, () => {});
    assert.equal(events.at(-1)?.status, 'stale');
    cards.prepare(ticket!.deref()!); cards.visit(empty, () => {});
    assert.equal(events.at(-1)?.status, 'ready', 'empty source needs no new token map after its role palette is already compiled');
    assert.equal(events.at(-1)?.palette, 3);
    const edit = { toolName: 'edit', toolCallId: 'same-path-edit' }, count = events.length;
    cards.updateDisplay(edit, fileInput({ name: 'edit', args: { path: 'same.ts' }, result: { details: { diff: '-1 plain source\n+1 changed source' } } }, 1, 1, 1, palette)); cards.visit(edit, () => {});
    assert.equal(events.length, count, 'other tool kinds cannot enter the write-only gate');
    const laterVisit = CardSources.prototype.visit, wrapper: typeof laterVisit = function(this: CardSources<object>, ...args) { return laterVisit.apply(this, args); };
    CardSources.prototype.visit = wrapper;
    observer.restore(); assert.equal(CardSources.prototype.visit, wrapper, 'restore preserves a later wrapper');
    const stopped = events.length; cards.visit(owner, () => {}); assert.equal(events.length, stopped);
    CardSources.prototype.visit = originalVisit;
  } finally { observer.restore(); gate.close(); cards.dispose(); sources.dispose(); }
});

for (const failure of ['failed', 'refused'] as const) test(`write capture gate surfaces actual ${failure} preparation and closes pending waits`, async t => {
  const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
  const themes = await import(pathToFileURL(resolve(dist, 'modes/interactive/theme/theme.js')).href); themes.initTheme('dark', false);
  const events: WriteCaptureObservation[] = [], gate = createWriteCaptureGate(event => events.push(event));
  const observer = observeSyntaxCards(() => {}, { writeCapture: writeCaptureJournal(gate, event => events.push(event)) });
  const provider = { availability: 'disabled' as const, reason: 'disabled' as const, generation: 0, initialShared: false };
  const sources = new SourceExecution({ snapshot: () => provider, isReady: () => false, classificationAccepted: () => false,
    recover: async () => assert.fail('disabled provider must not be acquired'),
    workerUnavailable: async () => assert.fail('disabled provider has no worker'),
    exhaustedRoute: async () => assert.fail('disabled provider has no route'), request: () => assert.fail('no native work') }); sources.setEnabled(false);
  if (failure === 'refused') t.mock.method(sources.pi, 'capturePiSource', () => false);
  const cards = new CardSources({ cardSource: sources, sourceWork: sources, pi: sources.pi, snapshot: () => ({ enabled: false, selected: { kind: 'pi' as const, variant: 'dark' as const }, standaloneVersion: 'test', provider }) }, {
    preparePaletteInput: (_palette, _revision, _mode, funding) => preparePaletteInput(themes.theme, 'pi', 1, 'truecolor', funding), classify: () => { throw Error('classifier failure'); }, invalidate() {}, requestRender() {},
  });
  const owner = { toolName: 'write', toolCallId: 'failed-call' };
  try {
    await assert.rejects(gate.wait(), /no observed source-card/);
    cards.updateDisplay(owner, fileInput({ name: 'write', args: { path: 'failed.ts', content: 'source' }, result: {} }, 1));
    cards.visit(owner, () => {});
    const initial = events.at(-1)!;
    cards.useful(owner, 1);
    const pending = assert.rejects(gate.wait(), new RegExp(failure));
    sources.flush(); cards.visit(owner, () => {}); await pending;
    assert.equal(events.at(-1)?.status, failure);
    const closedEvents: WriteCaptureObservation[] = [], closed = createWriteCaptureGate(event => closedEvents.push(event));
    closed.activate(initial.call, owner); closed.observe(initial, owner);
    const closing = assert.rejects(closed.wait(), /closed during wait/); closed.close(); await closing;
    closed.observe(events.at(-1)!, owner); assert.equal(closedEvents.length, 1, 'late work cannot revive a closed gate');
    await assert.rejects(closed.wait(), /closed/);
  } finally { observer.restore(); gate.close(); cards.dispose(); sources.dispose(); }
});

test('write capture review F1: empty dark roles cannot certify refused light replacement, but actual light adoption can', async t => {
  const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
  const themes = await import(pathToFileURL(resolve(dist, 'modes/interactive/theme/theme.js')).href); themes.initTheme('dark', false);
  const events: WriteCaptureObservation[] = [], gate = createWriteCaptureGate(event => events.push(event));
  const originalPrepare = CardSources.prototype.prepare;
  let ticket: WeakRef<Parameters<typeof originalPrepare>[0]> | undefined;
  t.mock.method(CardSources.prototype, 'prepare', function(this: CardSources<object>, value: Parameters<typeof originalPrepare>[0]) {
    ticket = new WeakRef(value); return originalPrepare.call(this, value);
  });
  const observer = observeSyntaxCards(() => {}, { writeCapture: writeCaptureJournal(gate) });
  const provider = { availability: 'disabled' as const, reason: 'disabled' as const, generation: 0, initialShared: false };
  const sources = new SourceExecution({ snapshot: () => provider, isReady: () => false, classificationAccepted: () => false,
    recover: async () => assert.fail('disabled provider must not be acquired'),
    workerUnavailable: async () => assert.fail('disabled provider has no worker'),
    exhaustedRoute: async () => assert.fail('disabled provider has no route'), request: () => assert.fail('no native work') }); sources.setEnabled(false);
  let palette = 1, deny = false, refused = 0, deniedPaintBytes = 0;
  const funding = sources.geometryFunding.bind(sources);
  t.mock.method(sources, 'geometryFunding', (...args: Parameters<typeof funding>) => {
    const current = funding(...args); if (!current) return current;
    return { ...current, grant(bytes: number) {
      // Deny the actual normal-only structural paint grant, not an invented product limit.
      if (deny && bytes === deniedPaintBytes) { refused++; return undefined; }
      return current.grant(bytes);
    } };
  });
  const cards = new CardSources({ cardSource: sources, sourceWork: sources, pi: sources.pi, snapshot: () => ({ enabled: false, selected: { kind: 'pi' as const, variant: 'dark' as const }, standaloneVersion: 'test', provider }) }, {
    preparePaletteInput: (_palette, _revision, _mode, funding) => preparePaletteInput(themes.theme, 'pi', palette, 'truecolor', funding), classify: text => text.split('\n'), invalidate() {}, requestRender() {},
  });
  const owner = { toolName: 'write', toolCallId: 'empty-role-replacement' };
  const input = (revision: number) => fileInput({ name: 'write', args: { path: 'empty.ts', content: '' }, result: {} }, revision, 1, revision, palette);
  const roles = () => { const rows: string[] = []; assert.equal(cards.visit(owner, (_display, paint) => {
    for (const role of ['code', 'frame'] as const) rows.push(paint.roles[role].open + 'X' + paint.roles[role].close);
  }), true); return rows; };
  let waiting: Promise<unknown> | undefined;
  try {
    cards.updateDisplay(owner, input(1)); cards.useful(owner, 1); sources.flush();
    const dark = await hostCells(roles()); assert.equal(events.at(-1)?.status, 'ready'); await gate.wait();
    deniedPaintBytes = paintAllocationBytes(ticket!.deref()!);
    themes.initTheme('light', false); palette = 2; deny = true;
    assert.equal(cards.updateDisplay(owner, input(2)), true); cards.prepare(ticket!.deref()!);
    const retained = await hostCells(roles()), state = ticket!.deref()!.state.deref()!;
    assert.ok(refused > 0, 'real compiled-role replacement funding was denied');
    assert.equal(state.preparedPalette, 'pi:2:truecolor'); assert.equal(state.paletteInput?.paletteRevision, 2);
    assert.deepEqual(retained, dark, 'actual old dark compiled roles remain, despite the current light lease/preparation');
    const rejectedPaint = { preparedPalette: state.preparedPalette, lease: state.paletteInput?.paletteRevision, token: state.paint?.token, publication: state.paint?.publication };
    assert.match(rejectedPaint.token ?? '', /^pi:1:truecolor:/u);
    assert.equal(typeof rejectedPaint.publication === 'number' && rejectedPaint.publication > 0, true);
    let resolved = false; waiting = gate.wait().then(() => { resolved = true; }); waiting.catch(() => {});
    await Promise.resolve(); assert.equal(resolved, false, 'old compiled roles cannot make the current light capture ready');
    assert.notEqual(events.at(-1)?.status, 'ready');
    deny = false; cards.prepare(ticket!.deref()!);
    const light = await hostCells(roles()); await waiting;
    const expected = await hostCells(['toolOutput', 'borderMuted'].map(role => themes.theme.bg('toolPendingBg', themes.theme.fg(role, 'X'))));
    assert.deepEqual(light, expected, 'adopted code/frame roles match real current public light Pi bindings');
    assert.notDeepEqual(light, dark); assert.equal(events.at(-1)?.status, 'ready');
    const adoptedPaint = { token: state.paint?.token, publication: state.paint?.publication };
    assert.match(adoptedPaint.token ?? '', /^pi:2:truecolor:/u);
    assert.notEqual(adoptedPaint.token, rejectedPaint.token);
    assert.ok(adoptedPaint.publication! > rejectedPaint.publication!);
    assert.equal(events.at(-1)?.publication, adoptedPaint.publication);
    console.log('C25C3_F1_BASE64 ' + Buffer.from(JSON.stringify({ refused, rejectedPaint, adoptedPaint,
      dark: dark.map(row => row[0]), light: light.map(row => row[0]), events })).toString('base64'));
  } finally { observer.restore(); gate.close(); await waiting?.catch(() => {}); cards.dispose(); sources.dispose(); themes.initTheme('dark', false); }
});

for (const change of ['source', 'palette'] as const) for (const rejection of ['reject-before', 'reject-after', 'throw-before', 'throw-after'] as const)
  test(`write capture review F2: ready A is revoked for changed ${change} B with ${rejection}`, async t => {
    const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
    const themes = await import(pathToFileURL(resolve(dist, 'modes/interactive/theme/theme.js')).href); themes.initTheme('dark', false);
    const events: WriteCaptureObservation[] = [], gate = createWriteCaptureGate(event => events.push(event));
    const originalVisit = CardSources.prototype.visit, originalPrepare = CardSources.prototype.prepare;
    let mode = 'accept', callbacks = 0, ticket: WeakRef<Parameters<typeof originalPrepare>[0]> | undefined;
    t.mock.method(CardSources.prototype, 'visit', function(this: CardSources<object>, owner: object, consume: Parameters<typeof originalVisit>[1]) {
      if (mode === 'reject-before') return false;
      if (mode === 'throw-before') throw Error('outer rejected B');
      const accepted = originalVisit.call(this, owner, (display, paint) => { callbacks++; consume(display, paint); });
      if (mode === 'throw-after') throw Error('outer rejected B');
      return mode === 'reject-after' ? false : accepted;
    });
    t.mock.method(CardSources.prototype, 'prepare', function(this: CardSources<object>, value: Parameters<typeof originalPrepare>[0]) {
      ticket = new WeakRef(value); return originalPrepare.call(this, value);
    });
    const observer = observeSyntaxCards(() => {}, { writeCapture: writeCaptureJournal(gate) });
    const provider = { availability: 'disabled' as const, reason: 'disabled' as const, generation: 0, initialShared: false };
    const sources = new SourceExecution({ snapshot: () => provider, isReady: () => false, classificationAccepted: () => false,
    recover: async () => assert.fail('disabled provider must not be acquired'),
    workerUnavailable: async () => assert.fail('disabled provider has no worker'),
    exhaustedRoute: async () => assert.fail('disabled provider has no route'), request: () => assert.fail('no native work') }); sources.setEnabled(false);
    let palette = 1;
    const cards = new CardSources({ cardSource: sources, sourceWork: sources, pi: sources.pi, snapshot: () => ({ enabled: false, selected: { kind: 'pi' as const, variant: 'dark' as const }, standaloneVersion: 'test', provider }) }, {
      preparePaletteInput: (_palette, _revision, _mode, funding) => preparePaletteInput(themes.theme, 'pi', palette, 'truecolor', funding), classify: text => text.split('\n'), invalidate() {}, requestRender() {},
    });
    const owner = { toolName: 'write', toolCallId: 'transition-call' };
    const input = (revision: number) => fileInput({ name: 'write', args: { path: 'transition.ts', content: change === 'source' && revision === 2 ? 'source B' : 'source A' }, result: {} },
      revision, change === 'source' ? revision : 1, revision, palette);
    let waiting: Promise<unknown> | undefined;
    try {
      cards.updateDisplay(owner, input(1)); cards.useful(owner, 1); sources.flush(); cards.visit(owner, () => {});
      const a = (await gate.wait())[0]!; assert.equal(a.status, 'ready');
      if (change === 'palette') { themes.initTheme('light', false); palette = 2; }
      mode = rejection; cards.updateDisplay(owner, input(2)); cards.prepare(ticket!.deref()!);
      const beforeCallbacks = callbacks, beforeReady = events.filter(event => event.status === 'ready').length;
      if (rejection.startsWith('throw')) assert.throws(() => cards.visit(owner, () => {}), /outer rejected B/);
      else assert.equal(cards.visit(owner, () => {}), false);
      assert.equal(callbacks - beforeCallbacks, rejection.endsWith('before') ? 0 : 1);
      assert.equal(events.filter(event => event.status === 'ready').length, beforeReady, 'rejected B cannot publish success');
      let resolved = false; waiting = gate.wait().then(() => { resolved = true; }); waiting.catch(() => {});
      await Promise.resolve(); assert.equal(resolved, false, 'gate.wait after rejection cannot resolve from ready A');
      assert.notEqual(events.at(-1)?.status, 'ready');
      mode = 'accept'; assert.equal(cards.visit(owner, () => {}), true); await waiting;
      const b = (await gate.wait())[0]!; assert.equal(b.status, 'ready'); assert.equal(b.revision, 2);
      assert.equal(b.version, change === 'source' ? 2 : 1); assert.equal(b.palette, palette);
      assert.notEqual(change === 'source' ? b.version : b.palette, change === 'source' ? a.version : a.palette);
      // Even unchanged B must lose readiness when its current outer visit fails.
      mode = rejection;
      const successful = events.filter(event => event.status === 'ready').length;
      if (rejection.startsWith('throw')) assert.throws(() => cards.visit(owner, () => {}), /outer rejected B/);
      else assert.equal(cards.visit(owner, () => {}), false);
      resolved = false; waiting = gate.wait().then(() => { resolved = true; }); waiting.catch(() => {});
      await Promise.resolve(); assert.equal(resolved, false);
      assert.equal(events.filter(event => event.status === 'ready').length, successful);
      mode = 'accept'; cards.visit(owner, () => {}); await waiting;
      console.log('C25C3_F2_BASE64 ' + Buffer.from(JSON.stringify({ change, rejection, events })).toString('base64'));
    } finally { observer.restore(); gate.close(); await waiting?.catch(() => {}); cards.dispose(); sources.dispose(); themes.initTheme('dark', false); }
  });

test('syntax local observations count an actual watched Bash suffix without repeating its full marker', async () => {
  const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
  const themes = await import(pathToFileURL(resolve(dist, 'modes/interactive/theme/theme.js')).href); themes.initTheme('dark', false);
  const provider = { availability: 'disabled' as const, reason: 'disabled' as const, generation: 0, initialShared: false };
  const sources = new SourceExecution({ snapshot: () => provider, isReady: () => false, classificationAccepted: () => false,
    recover: async () => assert.fail('disabled provider must not be acquired'),
    workerUnavailable: async () => assert.fail('disabled provider has no worker'),
    exhaustedRoute: async () => assert.fail('disabled provider has no route'), request: () => assert.fail('no native work') }); sources.setEnabled(false);
  const cards = new CardSources({ cardSource: sources, sourceWork: sources, pi: sources.pi, snapshot: () => ({ enabled: false, selected: { kind: 'pi' as const, variant: 'dark' as const }, standaloneVersion: 'test', provider }) }, {
    preparePaletteInput: (_palette, _revision, _mode, funding) => preparePaletteInput(themes.theme, 'pi', 1, 'truecolor', funding), classify: () => assert.fail('no Bash Pi classification'), invalidate() {}, requestRender() {},
  });
  const observer = observeSyntaxLocalWork(), owner = {}, command = ": 'STABLE_text e";
  const input = (revision: number, source: string) => ({ kind: 'bash' as const, reader: bashToolReaderFixture({ args: { command: source } }), complete: false,
    revision, sourceRevision: revision, serviceRevision: revision, palette: 1, mode: 'truecolor' as const });
  try {
    assert.equal(cards.updateDisplay(owner, input(1, command)), true); const cold = observer.snapshot(); assert.ok(cold.sourceSegments > 0);
    const next = input(2, command + '\u0301界');
    assert.equal(cards.updateDisplay(owner, next), true); const appended = observer.snapshot();
    assert.ok(appended.sourceSegments > cold.sourceSegments, 'actual suffix measurement is observable without its full source marker');
    assert.ok(appended.sourceSegmentUnits - cold.sourceSegmentUnits < command.length, 'the stable prefix was not measured');
    new Intl.Segmenter().segment('e\u0301界');
    assert.equal(cards.updateDisplay(owner, next), true);
    assert.deepEqual(observer.snapshot(), appended, 'unrelated segmentation and warm unchanged display do not count');
  } finally { observer.restore(); cards.dispose(); sources.dispose(); }
  assert.equal(sources.stats().retention.retainedBytes, 0);
});

test('palette observations distinguish actual preparation from public color reads and warm compilation', async () => {
  const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
  const themes = await import(pathToFileURL(resolve(dist, 'modes/interactive/theme/theme.js')).href);
  const theme = themes.getThemeByName('dark'), observer = observePiPaletteWork();
  try {
    theme.getBgAnsi('toolPendingBg'); Math.hypot(1, 2, 3);
    assert.deepEqual(observer.snapshot(), { paletteSamples: 0 });
    const prepared = samplePiPalette(theme, 'truecolor'), cold = observer.snapshot();
    assert.equal(cold.paletteSamples, 1);
    for (let i = 0; i < 10; i++) compileStyleAnsi(prepared.roles.code, 'truecolor');
    assert.deepEqual(observer.snapshot(), cold);
    samplePiPalette(theme, 'truecolor');
    assert.equal(observer.snapshot().paletteSamples, 2);
  } finally { observer.restore(); }
});

for (const shape of ['empty', 'unsupported'] as const) test(`write capture distinguishes ${shape} previews and waits for actual source recovery`, async () => {
  const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
  const themes = await import(pathToFileURL(resolve(dist, 'modes/interactive/theme/theme.js')).href); themes.initTheme('dark', false);
  const gate = createWriteCaptureGate(() => {}), observer = observeSyntaxCards(() => {}, { writeCapture: writeCaptureJournal(gate) });
  const provider = { availability: 'disabled' as const, reason: 'disabled' as const, generation: 0, initialShared: false };
  const sources = new SourceExecution({ snapshot: () => provider, isReady: () => false, classificationAccepted: () => false,
    recover: async () => assert.fail('disabled provider must not be acquired'),
    workerUnavailable: async () => assert.fail('disabled provider has no worker'),
    exhaustedRoute: async () => assert.fail('disabled provider has no route'),
    request: () => assert.fail('no native work') }); sources.setEnabled(false);
  const cards = new CardSources({ cardSource: sources, sourceWork: sources, pi: sources.pi, snapshot: () => ({ enabled: false, selected: { kind: 'pi' as const, variant: 'dark' as const }, standaloneVersion: 'test', provider }) }, {
    preparePaletteInput: (_palette, _revision, _mode, funding) => preparePaletteInput(themes.theme, 'pi', 1, 'truecolor', funding),
    classify: text => text.split('\n'), invalidate() {}, requestRender() {},
  });
  const peer = { toolName: 'write', toolCallId: 'source-call' }, owner = { toolName: 'write', toolCallId: 'preview-call' };
  const source = (revision: number) => fileInput({ name: 'write', args: { path: 'source.ts', content: `const source = ${revision};` }, result: {} }, revision);
  let waiting: Promise<unknown> | undefined;
  try {
    cards.updateDisplay(peer, source(1)); cards.useful(peer, 1);
    assert.equal(await sources.whenSettled(), true); cards.visit(peer, () => {});
    assert.deepEqual((await gate.wait()).map(event => event.call), ['source-call']);
    const preview = { ...fileInput({ name: 'write', args: { path: 'preview.ts', content: '' }, result: {
      details: shape === 'empty' ? { diff: '', noOp: true } : { patch: '@@ -1 +1 @@\n-UNFINISHED\n' },
    } }, 1), viewMode: 'preview' as const };
    assert.equal(cards.updateDisplay(owner, preview), true); cards.useful(owner, 1);
    assert.equal(await sources.whenSettled(), true); cards.visit(owner, display => {
      assert.equal(display.kind, 'file');
      if (display.kind === 'file') {
        assert.equal(display.mode, shape === 'empty' ? 'code' : undefined);
        assert.equal(display.rows.length, 0);
      }
    });
    const expected = shape === 'empty' ? ['preview-call', 'source-call'] : ['source-call'];
    let captured: string[] | undefined;
    waiting = gate.wait().then(events => { captured = events.map(event => event.call).sort(); }); waiting.catch(() => {});
    await Promise.resolve();
    assert.deepEqual(captured, expected, 'empty supported content participates, but unsupported service rows cannot block source readiness');
    cards.updateDisplay(owner, source(2)); cards.visit(owner, () => {}); cards.useful(owner, 2);
    let ready = false;
    waiting = gate.wait().then(() => { ready = true; }); waiting.catch(() => {});
    await Promise.resolve(); assert.equal(ready, false, 'a newly eligible source still waits for actual preparation');
    assert.equal(await sources.whenSettled(), true); cards.visit(owner, () => {}); await waiting;
    assert.deepEqual((await gate.wait()).map(event => event.call).sort(), ['preview-call', 'source-call']);
    cards.updateDisplay(owner, { ...preview, revision: 3, sourceRevision: 3, serviceRevision: 3 }); cards.useful(owner, 3);
    assert.equal(await sources.whenSettled(), true); cards.visit(owner, () => {});
    captured = undefined;
    waiting = gate.wait().then(events => { captured = events.map(event => event.call).sort(); }); waiting.catch(() => {});
    await Promise.resolve();
    assert.deepEqual(captured, expected, 'an enrolled source owner is retired only when it becomes an unsupported service row');
  } finally { observer.restore(); gate.close(); await waiting?.catch(() => {}); cards.dispose(); sources.dispose(); }
});
