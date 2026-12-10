import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { Container } from '@earendil-works/pi-tui';
import { highlightCode } from '@earendil-works/pi-coding-agent';
import { installTidyUi, type TidyUiController, type TidyUiOptions } from '../../../../../src/index.ts';
import { resolvePublicFileToolDefinition } from '../../../../fixtures/contracts/sdk-contract-support.ts';
import { SourceExecution } from '../../../../../src/highlighting/source-execution.ts';
import type { SyntaxClient } from '../../../../../src/application/syntax-client.ts';
import type { ProviderSnapshot } from '../../../../../src/occipital/provider.ts';
import { SEMANTIC_PROTOCOL_VERSION as PROTOCOL_VERSION, decodeSemanticDescription } from '../../../../../src/occipital/wire/semantic-protocol.ts';
import { semanticDescriptor } from '../../../../fixtures/native/semantic-provider.ts';
import { fingerprintRules } from '../../../../../src/occipital/wire/style-rules.ts';
import { resolveTheme } from '../../../../../src/themes/selection.ts';
import { PaletteInputOwner } from '../../../../../src/syntax/pi-input-owner.ts';

const sdkDist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));

const { ToolExecutionComponent } = await import(pathToFileURL(resolve(sdkDist, 'modes/interactive/components/tool-execution.js')).href);

const nativeToolRender = ToolExecutionComponent.prototype.render;

const themes = await import(pathToFileURL(resolve(sdkDist, 'modes/interactive/theme/theme.js')).href);

themes.initTheme('dark', false);

const description = decodeSemanticDescription(semanticDescriptor('describe', 'daemon'), 'describe');

class UI extends Container { requests = 0; requestRender() { this.requests++; } }

// Each test file runs in its own Node process with a separate fixture list and SDK theme state.
const fixtures: { adapter: TidyUiController; sources: SourceExecution;
  calls: { request: Record<string, unknown>; resolve(value: unknown): void }[]; styleCalls: { resolve(value: unknown): void }[] }[] = [];

function fixture(ready = false, useDefaultClassifier = false, options: Pick<TidyUiOptions, 'cards' | 'compact' | 'diagnostic'> = {}, retention?: { maxBytes: number }, switchable = false, externalOwner = false) {
  let root = new UI();
  const ui = switchable ? new Proxy({}, {
    get: (_target, property) => {
      const value = Reflect.get(root, property, root);
      return typeof value === 'function' ? (...args: unknown[]) => Reflect.apply(value, root, args) : value;
    },
    getPrototypeOf: () => Object.getPrototypeOf(root),
    set: () => { throw new Error('No renderer writes through the public TUI reference'); },
  }) as UI : root;
  const liveCalls = new Set<string>();
  const env = { liveCalls, ready, enabled: true, generation: 1, selected: { kind: 'pi', variant: 'dark' } as ReturnType<SyntaxClient['snapshot']>['selected'], palette: 1, terminalMode: undefined as ReturnType<typeof themes.theme.getColorMode> | undefined, padding: 1, depth: 0, boldPi: false, plainPi: false, pi: [] as string[], observes: 0, captures: 0, reads: 0, holdStyles: false, styleRequests: [] as Record<string, any>[], poisonPi: false, keys: [] as string[], capturedKeys: [] as string[], committed: new Map<string, number>() };
  const calls: { request: Record<string, unknown>; resolve(value: unknown): void }[] = [];
  const styleCalls: { request: Record<string, any>; resolve(value: unknown): void }[] = [];
  const provider = {
    snapshot(): ProviderSnapshot { return { generation: env.generation, availability: env.ready ? 'ready' : 'initializing',
      reason: env.ready ? 'ready' : 'initializing', initialShared: false, kind: 'owned', description: env.ready ? description : undefined }; },
    isReady(g: number) { return env.ready && g === env.generation; }, classificationAccepted(g: number) { return this.isReady(g); },
    recover: async () => assert.fail('manual host peer has no acquisition lifecycle'),
    workerUnavailable: async () => assert.fail('manual host peer has no worker lifecycle'),
    exhaustedRoute: async () => assert.fail('manual host peer must not exhaust its route'),
    request(_g: number, request: Record<string, unknown>) {
      assert.equal(env.depth, 0, 'no dispatch in render');
      if (request.op === 'styles.resolve') {
        const q = request as Record<string, any>;
        env.styleRequests.push(q);
        if (env.holdStyles) return new Promise<unknown>(resolve => styleCalls.push({ request: q, resolve }));
        return Promise.resolve({ v: PROTOCOL_VERSION, ticket: q.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: {
          kind: 'styles', vocabulary: q.vocabulary, rules: fingerprintRules(q.rules),
          styles: [{ foreground: { kind: 'binding', slot: 3 }, background: { kind: 'inherit' }, attributes: 0, attribute_mask: 0 }],
           indices: q.contexts.map(() => 1) } });
      }
      return new Promise<unknown>(resolve => calls.push({ request, resolve }));
    }
  };
  let adapter: TidyUiController, toolIdentity = 0;
  const sources = new SourceExecution(provider, { retention, diagnostic: options.diagnostic, onChange: (keys, groups) => adapter.syntaxSourceChanged(keys, groups) });
  const observe = sources.observe.bind(sources), capture = sources.pi.capturePiSource.bind(sources.pi);
  sources.observe = (...args) => { assert.equal(env.depth, 0, 'no native source preparation in render'); env.observes++; env.keys.push(args[0].key); return observe(...args); };
  sources.pi.capturePiSource = (...args) => { assert.equal(env.depth, 0, 'no Pi source preparation in render'); env.captures++; env.capturedKeys.push(args[0]); return capture(...args); };
  const client: NonNullable<TidyUiOptions['syntax']>['client'] = { cardSource: sources, sourceWork: sources, pi: sources.pi, sourcePump: sources, sourceStatistics: sources, snapshot: () => {
    assert.equal(env.depth, 0, 'no work metadata read in render'); env.reads++;
    return { enabled: env.enabled, provider: provider.snapshot(), standaloneVersion: 'test', selected: env.selected, effective: resolveTheme(env.selected).effective };
  } };
  let paletteRevision = 0, paletteColors = themes.theme.colors;
  const currentPiColors = () => {
    if (paletteRevision !== env.palette) { paletteRevision = env.palette; paletteColors = { ...themes.theme.colors }; }
    return paletteColors;
  };
  const publicPiInput = () => {
    assert.equal(env.poisonPi, false, 'fixed owned card must not acquire unrelated Pi input');
    return { theme: { colors: currentPiColors(), getFgAnsi: (role: Parameters<typeof themes.theme.getFgAnsi>[0]) => themes.theme.getFgAnsi(role),
      getBgAnsi: (role: Parameters<typeof themes.theme.getBgAnsi>[0]) => themes.theme.getBgAnsi(role) }, mode: env.terminalMode ?? themes.theme.getColorMode() };
  };
  const externalInput = externalOwner ? new PaletteInputOwner(options.diagnostic) : undefined;
  const presentationOptions: TidyUiOptions = { ...options, outputPad: () => env.padding, colorMode: () => env.terminalMode ?? themes.theme.getColorMode(),
    piInput: publicPiInput, syntax: { client,
    isLiveCall: id => liveCalls.has(id),
    palette: () => externalInput ? externalInput.palette({ colors: currentPiColors() }, resolveTheme(env.selected).effective) : env.palette,
    classify: useDefaultClassifier ? undefined : (text, info) => {
      assert.equal(env.depth, 0, 'no Pi call in render'); env.pi.push(text);
      const rows = env.plainPi ? text.split('\n') : highlightCode(text, info.language);
      return env.boldPi ? rows.map(row => themes.theme.style(row, { bold: true })) : rows;
    } },
    ...(externalInput ? { preparePaletteInput: (palette, theme, revision, mode, funding, usePiFallback, fallbackTheme) =>
      externalInput.prepare(theme, palette, revision, mode, funding, usePiFallback, fallbackTheme) } : {}) };
  const install = () => {
    adapter = installTidyUi(ui, () => themes.theme, presentationOptions);
    assert.equal(adapter.active, true, adapter.reason);
  };
  install();
  const value = { ui, env, calls, styleCalls, sources, get adapter() { return adapter; },
    replaceRenderer() {
      assert.equal(switchable, true);
      const children = root.children;
      root.clear(); root = new UI();
      for (const child of children) root.addChild(child);
      root.invalidate();
    },
    reinstall() { adapter.restore(); install(); },
    render(tool: InstanceType<typeof ToolExecutionComponent>, width = 60): string[] {
      env.depth++; try { return tool.render(width); } finally { env.depth--; }
    },
    document(width = 60): readonly string[] {
      env.depth++; try { return ui.render(width); } finally { env.depth--; }
    },
    currentPiColors,
    weakCurrentPiColors() { return new WeakRef(paletteColors); },
    tool(name: string, args: Record<string, unknown>, definition?: unknown, restored = false) {
      const id = `host-${name}-${++toolIdentity}`;
      if (!restored) liveCalls.add(id);
      const resolvedDefinition = resolvePublicFileToolDefinition(name, definition, '/tmp') as ToolDefinition | undefined;
      const tool = new ToolExecutionComponent(name, id, args, undefined, resolvedDefinition, ui, '/tmp');
      ui.addChild(tool); return tool;
    } };
  fixtures.push(value); return value;
}

async function settled() { for (let i = 0; i < 8; i++) await turn(); }

const plain = (rows: readonly string[]) => rows.map(stripVTControlCharacters);

function counts(f: ReturnType<typeof fixture>) { return [f.env.pi.length, f.env.observes, f.env.captures, f.env.reads, f.calls.length]; }

function sourceCounts(f: ReturnType<typeof fixture>) { return counts(f).filter((_value, index) => index !== 3); }

function written(f: ReturnType<typeof fixture>, content: string, path = 'a.ts') {
  const tool = f.tool('write', { path, content });
  tool.updateResult({ content: [{ type: 'text', text: 'saved' }], isError: false }, false); return tool;
}

function answer(f: ReturnType<typeof fixture>, index: number, text: string, complete = true, committedBytes?: number) {
  const call = f.calls[index]!, r = call.request;
  const source = r.op === 'stream.append' ? r : (r.sources as Record<string, unknown>[])[0]!;
  const bytes = Buffer.byteLength(text), from = r.op === 'stream.append' ? f.env.committed.get(source.key as string)! : 0;
  f.env.committed.set(source.key as string, committedBytes ?? bytes);
  call.resolve({ v: PROTOCOL_VERSION, ticket: r.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: {
    kind: 'source', vocabulary: description.vocabulary.fingerprint, sources: [{ key: source.key, generation: source.generation, source_version: source.source_version,
      revision: r.op === 'stream.append' ? (r.base_revision as number) + 1 : 1,
      replace_from: from, source_bytes: bytes, committed_bytes: committedBytes ?? bytes, complete,
      ...(r.op !== 'highlight' ? { lease: 'lease' } : {}), contexts: bytes > from ? [[0, 1]] : [], runs: bytes > from ? [bytes - from, 1] : [],
      counters: { committed_line_calls: 0, committed_line_bytes: 0, tail_calls: 0, tail_bytes: 0 } }]
  } });
}

function roundTwoStyleReply(q: Record<string, any>) {
  return { v: PROTOCOL_VERSION, ticket: q.ticket, instance: 'daemon', assets: 'assets', status: 'ok', body: {
    kind: 'styles', vocabulary: q.vocabulary, rules: fingerprintRules(q.rules),
    styles: [{ foreground: { kind: 'rgb', r: 17, g: 34, b: 51 }, background: { kind: 'inherit' }, attributes: 0, attribute_mask: 0 }],
    indices: q.contexts.map(() => 1) } };
}

export async function disposeHostFixtures() {
  for (const f of fixtures) { f.adapter.restore(); f.sources.dispose(); }
  for (let i = 0; i < 5; i++) { for (const f of fixtures) for (const call of [...f.calls, ...f.styleCalls]) call.resolve({}); await settled(); }
  for (const f of fixtures) assert.equal(f.sources.stats().globalUnsettledJobs, 0);
  fixtures.length = 0;
}

export { ToolExecutionComponent, nativeToolRender, themes, description, fixture, settled, plain, counts, sourceCounts, written, answer, roundTwoStyleReply };
