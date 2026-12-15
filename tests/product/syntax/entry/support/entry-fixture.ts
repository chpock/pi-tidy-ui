import assert from 'node:assert/strict';
import type { JournalOptions } from '../../../../../src/diagnostics/debug-log.ts';
import { setImmediate as turn } from 'node:timers/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { Container, TuiMainScreen, type Component } from '@earendil-works/pi-tui';
import { createEditToolDefinition, createReadToolDefinition, createWriteToolDefinition, ToolExecutionComponent, type ExtensionAPI, type ExtensionContext, type ToolRendererResolver, type ToolRenderers } from '@earendil-works/pi-coding-agent';
import tidyUi, { type TidyUiRuntimeOptions } from '../../../../../src/index.ts';
import { ExpectedOwnedUnavailable } from '../../../../../src/occipital/owned-startup.ts';
import { menuPage, withMenu, setAppearance, setLogging } from '../../../../helpers/menu-driver.ts';
import { ExtensionSettings, themePreferenceFromSettings, type SettingsLoadResult, type SettingsPatch, type LocalPreferences } from '../../../../../src/application/settings.ts';
import { DeferredRenderer } from '../../../../../src/host/pi/lazy-native-renderers.ts';

const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));

const themes = await import(pathToFileURL(resolve(dist, 'modes/interactive/theme/theme.js')).href);

themes.initTheme('dark', false);

class UI extends Container { requests = 0; selection = false; requestRender() { this.requests++; } hasActiveSelection() { return this.selection; } }

// Each test file runs in its own Node process with a separate cleanup list and SDK theme state.
const cleanups: (() => Promise<void>)[] = [];

function plainRows(rows: readonly string[]): string { return rows.join('\n').replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu, ''); }

function fixture(mode = 'tui', logging: false | Omit<JournalOptions, 'warn' | 'enabled'> = false,
  settings?: Pick<ExtensionSettings, 'load' | 'update'> & Partial<Pick<ExtensionSettings, 'watch'>>,
  localPreferences: LocalPreferences = { appearanceEnabled: true, loggingEnabled: true },
  cardPreparation?: TidyUiRuntimeOptions['cardPreparation'],
  themePreference: SettingsLoadResult['themePreference'] = { kind: 'pi', variant: 'dark' }, liveRoot?: TuiMainScreen) {
  const root = new UI(), events = new Map<string, (event: unknown, ctx: ExtensionContext) => unknown>();
  const commands = new Map<string, { handler(args: string, ctx: ExtensionContext): Promise<void> }>();
  const rendererResolvers: ToolRendererResolver[] = [];
  const counts = { constructed: 0, load: 0, saves: 0, shared: 0, owned: 0 }, notices: string[] = [];
  const flags = new Map<string, string>();
  let saved: SettingsLoadResult = { ok: true, themePreference }, view = '';
  let sessionName: string | undefined, sessionNameReads = 0;
  const store = settings ?? { async load() { counts.load++; return { ...saved }; },
    async update(patch: SettingsPatch) { counts.saves++; const { syntaxTheme, syntaxThemeVariant, ...switches } = patch;
      const current = saved.themePreference.kind === 'pi' ? { kind: 'pi' as const }
        : { kind: 'theme' as const, id: saved.themePreference.id };
      saved = { ...saved, ...switches, themePreference: themePreferenceFromSettings(syntaxTheme ?? current,
        syntaxThemeVariant ?? saved.themePreference.variant) }; return { ok: true as const }; } };
  const ctx = { mode, hasUI: mode === 'tui', cwd: '/tmp', isIdle: () => true,
    sessionManager: { getSessionId: () => 'entry-fixture', getSessionFile: () => '/example/entry-fixture.jsonl',
      getSessionName: () => { sessionNameReads++; return sessionName; } }, ui: { theme: themes.theme,
      getEditorComponent: () => undefined, notify: (message: string) => notices.push(message),
      setWidget(_name: string, factory?: (tui: Container) => unknown) { factory?.(liveRoot ?? root); } } } as unknown as ExtensionContext;
  const pi = { registerToolRenderer: (resolver: ToolRendererResolver) => { rendererResolvers.push(resolver); },
    on: (name: string, callback: (event: unknown, ctx: ExtensionContext) => unknown) => { events.set(name, callback); },
    registerCommand: (name: string, command: { handler(args: string, ctx: ExtensionContext): Promise<void> }) => { commands.set(name, command); },
    registerFlag() {}, getFlag: (name: string) => flags.get(name), getSettings: () => ({}), getThinkingLevel: () => 'off' } as unknown as ExtensionAPI;
  const ready = tidyUi(pi, { logging, settings: store, localPreferences, terminalDefaults: {}, syntax: () => {
    counts.constructed++;
    return { standaloneVersion: 'fixture',
      provider: { async tryShared() { counts.shared++; return undefined; }, async acquireOwned() { counts.owned++; throw new ExpectedOwnedUnavailable(); } } };
  }, cardPreparation });
  const command = (args: string) => commands.get('tidy-ui')!.handler(args, ctx);
  const stop = async () => { await events.get('session_shutdown')!({ type: 'session_shutdown', reason: 'quit' }, ctx); await settled(); };
  cleanups.push(stop);
  return { root, ctx, counts, notices, events, rendererResolvers, ready, stop,
    setFlag(name: string, value: string) { flags.set(name, value); }, get view() { return view; },
    set sessionName(name: string | undefined) { sessionName = name; }, get sessionNameReads() { return sessionNameReads; },
    withMenu: (drive: Parameters<typeof withMenu>[2]) => withMenu(commands.get('tidy-ui')!.handler, ctx, drive),
    start: (event: unknown = { type: 'session_start', reason: 'startup' }) => events.get('session_start')!(event, ctx), command,
    async page(...path: string[]) { return view = await menuPage(commands.get('tidy-ui')!.handler, ctx, path); },
    async appearance(value: boolean) { return view = await setAppearance(commands.get('tidy-ui')!.handler, ctx, value); },
    async recording(value: boolean) { return view = await setLogging(commands.get('tidy-ui')!.handler, ctx, value); } };
}

function rendererSet(base: ReturnType<typeof createWriteToolDefinition> | ReturnType<typeof createEditToolDefinition> | ReturnType<typeof createReadToolDefinition>): ToolRenderers {
  return { renderShell: base.renderShell,
    renderCall: base.renderCall as unknown as ToolRenderers['renderCall'],
    renderResult: base.renderResult as unknown as ToolRenderers['renderResult'] };
}

function writeSource(tag: string): string {
  return Array.from({ length: 14 }, (_, index) => `const ${tag}_row_${index} = ${index};`).join('\n') + '\n';
}

function resolvedFileToolDefinition(h: ReturnType<typeof fixture>, name: 'write' | 'edit') {
  const base = name === 'write' ? createWriteToolDefinition('/tmp') : createEditToolDefinition('/tmp');
  const resolver = h.rendererResolvers[0]!;
  return { ...base, ...(resolver(name, () => rendererSet(base)) ?? {}) };
}

function writeToolDefinition(h: ReturnType<typeof fixture>) {
  return resolvedFileToolDefinition(h, 'write') as ReturnType<typeof createWriteToolDefinition>;
}

function editToolDefinition(h: ReturnType<typeof fixture>) {
  return resolvedFileToolDefinition(h, 'edit') as ReturnType<typeof createEditToolDefinition>;
}

type ReadRendererCalls = { call: number; result: number };

function readToolDefinition(h: ReturnType<typeof fixture>, calls?: ReadRendererCalls) {
  const base = createReadToolDefinition('/tmp');
  const resolved = h.rendererResolvers[0]!('read', () => rendererSet(base));
  if (resolved || !calls) return { ...base, ...resolved } as unknown as ReturnType<typeof createReadToolDefinition>;
  return {
    ...base,
    ...(base.renderCall ? { renderCall: (...args: Parameters<NonNullable<typeof base.renderCall>>) => {
      calls.call++; return base.renderCall!(...args);
    } } : {}),
    ...(base.renderResult ? { renderResult: (...args: Parameters<NonNullable<typeof base.renderResult>>) => {
      calls.result++; return base.renderResult!(...args);
    } } : {}),
  };
}

function readOwner(h: ReturnType<typeof fixture>, id: string, args: Record<string, unknown> = { path: `${id}.ts`, offset: 41 },
  calls?: ReadRendererCalls) {
  const tool = new ToolExecutionComponent('read', id, args, undefined, readToolDefinition(h, calls),
    h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
  h.root.addChild(tool);
  return tool;
}

function writeOwner(h: ReturnType<typeof fixture>, id: string, content: string) {
  const tool = new ToolExecutionComponent('write', id, { path: `${id}.ts`, content }, undefined,
    writeToolDefinition(h), h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
  h.root.addChild(tool);
  return tool;
}

function editOwner(h: ReturnType<typeof fixture>, id: string, path = `${id}.ts`) {
  const tool = new ToolExecutionComponent('edit', id, { path, oldText: 'before', newText: 'after' }, undefined,
    editToolDefinition(h), h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
  h.root.addChild(tool);
  return tool;
}

function liveToolString(tool: ToolExecutionComponent, field: 'toolCallId' | 'toolName', label: 'id' | 'name'): string {
  const value = Reflect.get(tool, field);
  if (typeof value !== 'string') throw new TypeError(`fixture tool call has no ${label}`);
  return value;
}

function liveToolCallId(tool: ToolExecutionComponent): string {
  return liveToolString(tool, 'toolCallId', 'id');
}

function liveToolName(tool: ToolExecutionComponent): string {
  return liveToolString(tool, 'toolName', 'name');
}

function completeLiveFile(h: ReturnType<typeof fixture>, tool: ToolExecutionComponent,
  result: { content: { type: string; text: string }[]; isError: false; details?: { diff: string } | { files: readonly unknown[] } } = { content: [], isError: false }) {
  tool.markExecutionStarted();
  h.events.get('tool_execution_end')!({ type: 'tool_execution_end', toolCallId: liveToolCallId(tool),
    toolName: liveToolName(tool), result, isError: false }, h.ctx);
  tool.updateResult(result, false);
}
function completeLiveRead(h: ReturnType<typeof fixture>, tool: ToolExecutionComponent,
  result: { content: { type: string; text?: string }[]; isError: boolean; details?: Record<string, unknown>; structuredContent?: unknown }) {
  tool.setArgsComplete();
  tool.markExecutionStarted();
  h.events.get('tool_execution_end')!({ type: 'tool_execution_end', toolCallId: liveToolCallId(tool),
    toolName: liveToolName(tool), result, isError: result.isError }, h.ctx);
  tool.updateResult(result, false);
}

function completeLiveWrite(h: ReturnType<typeof fixture>, tool: ToolExecutionComponent) { completeLiveFile(h, tool); }

function clickFile(tool: ToolExecutionComponent, y = 2, width = 80, height = 40) {
  return tool.handleMouse({ type: 'click', button: 'left', x: 5, y, screenX: 5, screenY: y,
    width, height, shift: false, alt: false, ctrl: false });
}

async function settled() { for (let i = 0; i < 5; i++) await turn(); }

function observeNativeRendererCalls(tool: ToolExecutionComponent, callbackCalls?: ReadRendererCalls) {
  const calls = { call: 0, result: 0 }, seen = new WeakSet<object>(), invoked = new WeakSet<object>();
  const install = () => {
    for (const [slot, field] of [['call', 'callRendererComponent'], ['result', 'resultRendererComponent']] as const) {
      const component = Reflect.get(tool, field) as Component | undefined;
      if (!component || seen.has(component)) continue;
      seen.add(component);
      const render = component.render.bind(component);
      component.render = width => { calls[slot]++; return render(width); };
      if (component instanceof DeferredRenderer && callbackCalls && !invoked.has(component)) {
        invoked.add(component);
        const invoke = Reflect.get(component, 'invoke');
        if (typeof invoke === 'function') Reflect.set(component, 'invoke', () => {
          callbackCalls[slot]++; return invoke();
        });
      }
    }
  };
  install();
  return { calls, install };
}

function assertNativeRendererCold(tool: ToolExecutionComponent, slot: 'call' | 'result', message: string) {
  const wrapper = Reflect.get(tool, slot === 'call' ? 'callRendererComponent' : 'resultRendererComponent');
  assert.ok(wrapper instanceof DeferredRenderer, `${message}: public lazy wrapper remains installed`);
  assert.equal(Reflect.get(wrapper, 'component'), undefined, `${message}: Pi component has not been materialized`);
  assert.equal(Reflect.get(Reflect.get(wrapper, 'owner'), slot === 'call' ? 'callInner' : 'resultInner'), undefined,
    `${message}: owner retains no native inner component`);
}

export async function stopEntryFixtures() { for (const cleanup of cleanups.splice(0)) await cleanup(); }

export { dist, themes, UI, cleanups, plainRows, fixture, rendererSet, writeSource, writeToolDefinition, editToolDefinition, readOwner, writeOwner, editOwner, liveToolCallId, completeLiveFile, completeLiveRead, completeLiveWrite, clickFile, settled, observeNativeRendererCalls, assertNativeRendererCold };
