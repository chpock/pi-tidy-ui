import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { highlightCode } from '@earendil-works/pi-coding-agent';
import { getThemeByName, initTheme, setThemeInstance } from '../../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
import { CardSources, type CardPreparation, type CardSourceHost, type SyntaxCardClient } from '../../../../../src/syntax/cards.ts';
import type { CardDisplayInput } from '../../../../../src/cards/display-input.ts';
import type { PreparedCard, ReadyCardPaint } from '../../../../../src/rendering/card-values.ts';
import { DataCharge } from '../../../../../src/resources/data-budget.ts';
import type { DiagnosticSink } from '../../../../../src/diagnostics/diagnostics.ts';
import { SourceExecution, type SourceExecutionOptions, type SourceWorkGroup } from '../../../../../src/highlighting/source-execution.ts';
import { decodeSemanticDescription } from '../../../../../src/occipital/wire/semantic-protocol.ts';
import { fingerprintRules } from '../../../../../src/occipital/wire/style-rules.ts';
import { RequestFailure } from '../../../../../src/occipital/request-failure.ts';
import { resolveTheme } from '../../../../../src/themes/selection.ts';
import { SyntaxRuntime } from '../../../../../src/application/syntax-runtime.ts';
import { PaletteInputOwner } from '../../../../../src/syntax/pi-input-owner.ts';
import { semanticDescriptor } from '../../../../fixtures/native/semantic-provider.ts';
import { bashToolReaderFixture, fileToolReaderFixture, type ToolCallFixture } from '../../../../fixtures/tool-adapters/reader-fixture.ts';
import type { ThemePreference } from '../../../../../src/appearance/theme-preference.ts';
import { palettePreference } from '../../../../fixtures/syntax/palettes/palette-preference.ts';

type Frame = Record<string, any>;
type Owner = { input?: CardDisplayInput };
const fileInput = (call: ToolCallFixture, revision = 1, viewMode?: 'preview' | 'full') => {
  const reader = fileToolReaderFixture(call), mode = viewMode ?? 'full';
  return { kind: 'file', reader, diagnostics: reader.diagnostics(mode), ...(viewMode ? { viewMode } : {}), revision, sourceRevision: revision,
    serviceRevision: revision, palette: 1, mode: 'truecolor' } satisfies Extract<CardDisplayInput, { kind: 'file' }>;
};
const withFileCall = (input: Extract<CardDisplayInput, { kind: 'file' }>, call: ToolCallFixture) => {
  const reader = fileToolReaderFixture(call);
  return { ...input, reader, diagnostics: reader.diagnostics(input.viewMode ?? 'full') };
};
const withBashCall = (input: ReturnType<typeof bash>, call: ToolCallFixture) => ({ ...input,
  reader: bashToolReaderFixture({ ...call, args: { ...input.reader.argsRef, ...call.args } }) });
const bash = (text: string, complete = false, revision = 1) => ({ kind: 'bash',
  reader: bashToolReaderFixture({ args: { command: text } }), complete, revision, sourceRevision: revision, serviceRevision: revision,
  palette: 1, mode: 'truecolor' } satisfies Extract<CardDisplayInput, { kind: 'bash' }>);
const written = (text: string, revision = 1, path = 'a.ts') => fileInput({ name: 'write',
  args: { path, content: text }, result: {} }, revision);
const edited = (diff = '-1 \tx\n+1 \ty\n   ...\n-9 a\n+9 b', revision = 1): Extract<CardDisplayInput, { kind: 'file' }> =>
  fileInput({ name: 'edit', args: { path: 'a.ts' }, result: { details: { diff } } }, revision);
const read = (text: string, revision = 1, images: string[] = []): Extract<CardDisplayInput, { kind: 'file' }> => fileInput({ name: 'read',
  args: { path: 'a.ts', offset: 41 }, result: { content: [{ type: 'text', text }, ...images.map(data => ({ type: 'image' as const, data, mimeType: 'image/png' }))], isError: false } }, revision);
// Each test file runs in its own Node process with its own fixtures and SDK theme state.
const fixtures: { cards: CardSources<Owner>; sources: SourceExecution; runtime: SyntaxRuntime; paletteInputs: PaletteInputOwner; calls: { reject(error: unknown): void }[] }[] = [];
function fixture(ready = false, options: SourceExecutionOptions = {}, maxBookkeepingBytes?: number, diagnostic?: DiagnosticSink) {
  const env = { ready, enabled: true, generation: 1, assets: 'assets', vocabulary: 'a'.repeat(64), selected: { kind: 'pi', variant: 'dark' } as ThemePreference,
    classifications: [] as string[], invalidated: [] as Owner[], renders: 0, acquisitions: 0, paletteInputBytes: [] as number[], deniedPaletteInputs: 0, samples: 0, denyPaletteInput: false, failClassification: false,
    poison: false, beforeClassify: undefined as (() => void) | undefined, highlight: (text: string) => highlightCode(text, 'typescript'),
    notices: [] as { keys: string[]; groups: number[] }[],
    preparations: [] as CardPreparation[], prepared: undefined as ((owner: Owner, receipt: Extract<CardPreparation, { phase: 'prepared' }>) => void) | undefined };
  const calls: { request: Frame; resolve(value: unknown): void; reject(error: unknown): void; done?: boolean }[] = [];
  const description = decodeSemanticDescription(semanticDescriptor('describe', 'daemon'), 'describe');
  const provider = { snapshot: () => ({ generation: env.generation, availability: env.ready ? 'ready' as const : 'initializing' as const,
    reason: env.ready ? 'ready' as const : 'initializing' as const, kind: 'owned' as const, initialShared: false,
    description: env.ready ? { ...description, assets: env.assets, vocabulary: { ...description.vocabulary, fingerprint: env.vocabulary } } : undefined }),
    isReady: (g: number) => env.ready && g === env.generation, classificationAccepted: () => true,
    recover: async () => assert.fail('manual card peer has no acquisition lifecycle'),
    workerUnavailable: async () => assert.fail('manual card peer has no worker lifecycle'),
    exhaustedRoute: async () => assert.fail('manual card peer must not exhaust its route'),
    request: (_g: number, request: Frame) => new Promise<unknown>((resolve, reject) => calls.push({ request, resolve, reject })) };
  let cards: CardSources<Owner>;
  const sources = new SourceExecution(provider, { ...options, onChange: (keys, groups = []) => { env.notices.push({ keys: [...keys], groups: [...groups] }); cards.sourceChanged(keys, groups); } });
  const runtime = new SyntaxRuntime({ standaloneVersion: '0.0.0', initialTheme: { kind: 'pi', variant: 'dark' },
    provider: { tryShared: async () => undefined, acquireOwned: async () => { throw Error('unexpected provider'); } } });
  const paletteInputs = new PaletteInputOwner();
  let theme = getThemeByName('system')!; setThemeInstance(theme);
  const sampled = { get colors() { return theme.colors; }, getFgAnsi(role: Parameters<typeof theme.getFgAnsi>[0]) { env.samples++; if (env.poison) throw Error('Pi poison'); return theme.getFgAnsi(role); },
    getBgAnsi(role: Parameters<typeof theme.getBgAnsi>[0]) { env.samples++; if (env.poison) throw Error('Pi poison'); return theme.getBgAnsi(role); } };
  runtime.palette(sampled);
  let paletteRevision = paletteInputs.palette(sampled, resolveTheme(env.selected).effective);
  const owners = new Set<WeakRef<Owner>>();
  const trackOwner = (owner: Owner) => {
    for (const reference of owners) if (reference.deref() === owner) return;
    owners.add(new WeakRef(owner));
  };
  const client: SyntaxCardClient = { cardSource: sources, sourceWork: sources, pi: sources.pi, snapshot: () => ({ enabled: env.enabled, provider: provider.snapshot(), selected: env.selected,
    effective: resolveTheme(env.selected).effective, standaloneVersion: 'test' }) };
  const host: CardSourceHost<Owner> = {
    preparePaletteInput: (palette, revision, mode, funding, usePiFallback) => {
      env.acquisitions++; if (env.denyPaletteInput) { env.deniedPaletteInputs++; return undefined; }
      const lease = paletteInputs.prepare(sampled, palette, revision, mode, funding, usePiFallback);
      if (lease) env.paletteInputBytes.push(lease.allocationBytes);
      return lease;
    },
    classify: (text: string) => { env.classifications.push(text); env.beforeClassify?.(); if (env.failClassification) throw Error('classification failed'); return env.highlight(text); },
    invalidate: (owner: Owner) => env.invalidated.push(owner), requestRender: () => { env.renders++; }, diagnostic,
    preparation: (owner: Owner, receipt: CardPreparation) => { env.preparations.push(receipt); if (receipt.phase === 'prepared') env.prepared?.(owner, receipt); }
  };
  const createConsumer = () => new CardSources(client, host, { maxBookkeepingBytes });
  cards = createConsumer();
  const updateConsumer = (consumer: CardSources<Owner>, owner: Owner, input: CardDisplayInput) => {
    trackOwner(owner);
    const current = input.kind === 'file' && input.viewMode === 'preview'
      ? { ...input, previewSize: input.previewSize ?? { width: 80, padding: 1 }, palette: paletteRevision }
      : { ...input, palette: paletteRevision };
    owner.input = current; return consumer.updateDisplay(owner, current);
  };
  const f = { env, calls, sources, cards, runtime, paletteInputs, sampled, createConsumer,
    updateConsumer,
    update(owner: Owner, input: CardDisplayInput) { return updateConsumer(cards, owner, input); },
    forget(owner: Owner) { for (const reference of owners) if (reference.deref() === owner) owners.delete(reference); },
    use(owner: Owner, input: CardDisplayInput) { assert.equal(this.update(owner, input), true); cards.useful(owner, input.revision); },
    answerSource(i: number, text: string, context = 1, revision = 1, from = 0) {
      const call = calls[i]!, q = call.request, s = q.sources?.[0] ?? q, bytes = Buffer.byteLength(text), complete = q.op === 'highlight' || !!q.final;
      call.done = true; call.resolve({ v: 4, ticket: q.ticket, instance: 'daemon', assets: env.assets, status: 'ok', body: { kind: 'source', vocabulary: description.vocabulary.fingerprint,
        sources: [{ key: s.key, generation: s.generation, source_version: s.source_version, revision, source_bytes: bytes, replace_from: from,
          committed_bytes: complete ? bytes : Buffer.byteLength(text.slice(0, text.lastIndexOf('\n') + 1)), complete,
          ...(!complete || q.op === 'stream.append' ? { lease: q.lease ?? 'lease:1' } : {}), contexts: bytes === from ? [] : [[0, context]], runs: bytes === from ? [] : [bytes - from, 1],
          counters: { committed_line_calls: 1, committed_line_bytes: bytes, tail_calls: 0, tail_bytes: 0 } }] } });
    },
    answerStyle(i: number, color = 11, bad = false, binding?: number) {
      const call = calls[i]!, q = call.request;
      call.done = true; call.resolve({ v: 4, ticket: q.ticket, instance: 'daemon', assets: env.assets, status: 'ok', body: { kind: 'styles', vocabulary: q.vocabulary,
        rules: bad ? 'f'.repeat(64) : fingerprintRules(q.rules),
        styles: q.contexts.map(() => ({ foreground: binding === undefined ? { kind: 'rgb', r: color, g: 2, b: 3 } : { kind: 'binding', slot: binding }, background: { kind: 'inherit' }, attributes: 0, attribute_mask: 0 })),
        indices: q.contexts.map(() => 1) } });
    },
    fault(i: number, execution: 'not_started' | 'unknown' = 'not_started') { calls[i]!.done = true; calls[i]!.reject(new RequestFailure('busy', execution)); },
    piTheme(name: string) { theme = getThemeByName(name)!; setThemeInstance(theme); runtime.palette(sampled); paletteRevision = paletteInputs.palette(sampled, resolveTheme(env.selected).effective); cards.metadataChanged(paletteRevision); return paletteRevision; },
    followPi() { env.selected = { kind: 'pi', variant: 'dark' }; paletteRevision = paletteInputs.palette(sampled, resolveTheme(env.selected).effective); cards.metadataChanged(paletteRevision); return paletteRevision; },
    theme(id = 'gruvbox-dark') {
      env.selected = palettePreference(id);
      paletteRevision = paletteInputs.palette(sampled, resolveTheme(env.selected).effective); cards.metadataChanged(paletteRevision);
    },

  };
  fixtures.push(f); return f;
}
async function settle() { for (let i = 0; i < 8; i++) await turn(); }
export async function disposeCardFixtures() { for (const f of fixtures) { f.cards.dispose(); f.sources.dispose(); f.paletteInputs.dispose(); await f.runtime.dispose(); for (const c of f.calls) c.reject(new RequestFailure('cleanup', 'not_started')); }
  await settle(); for (const f of fixtures) { assert.equal(f.sources.stats().globalUnsettledJobs, 0); assert.equal(f.sources.stats().retention.retainedBytes, 0); } fixtures.length = 0; initTheme('system', false); }
function inspect(f: ReturnType<typeof fixture>, owner: Owner, consume: (display: PreparedCard, paint: ReadyCardPaint) => void) { assert.equal(f.cards.visit(owner, consume), true); }

function weakFilePayloads(f: ReturnType<typeof fixture>, owner: Owner) {
  let rows: object | undefined, measurement: object | undefined;
  inspect(f, owner, display => {
    assert.equal(display.kind, 'file'); if (display.kind !== 'file') return;
    rows = display.rows;
    measurement = display.rows.find(row => row.region)?.region?.measured;
  });
  assert.ok(rows && measurement, 'capture an actual prepared file row array and measurement');
  return { rows: new WeakRef(rows), measurement: new WeakRef(measurement) };
}

type CardStateProbe = { ticket?: { work?: SourceWorkGroup; descriptorCharge?: DataCharge }; display?: PreparedCard;
  input?: CardDisplayInput; paletteInput?: { isValid: boolean }; paint?: { charge: DataCharge } };
function cardState(cards: CardSources<Owner>, owner: Owner) {
  return (Reflect.get(cards, 'states') as WeakMap<Owner, CardStateProbe>).get(owner);
}

function command(f: ReturnType<typeof fixture>, owner: Owner) { let text: string | undefined; inspect(f, owner, d => { assert.equal(d.kind, 'bash'); if (d.kind === 'bash') text = d.command.text; }); return text; }
function style(f: ReturnType<typeof fixture>, owner: Owner) { let color = ''; inspect(f, owner, (_d, p) => { color = p.roles.code.open; }); return color; }
async function themeReady(f: ReturnType<typeof fixture>, owner: Owner, text = 'x\n') {
  f.theme(); f.use(owner, bash(text, true)); await settle();
  for (let i = 0; i < f.calls.length; i++) if (!f.calls[i]!.done) { if (f.calls[i]!.request.op === 'styles.resolve') f.answerStyle(i); else f.answerSource(i, text); await settle(); }
}

export { type Frame, type Owner, fileInput, withFileCall, withBashCall, bash, written, edited, read, fixture, settle, inspect, weakFilePayloads, cardState, command, style, themeReady };
