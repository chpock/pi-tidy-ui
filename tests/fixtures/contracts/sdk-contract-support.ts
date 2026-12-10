import "../test-guard.mjs";
import { Container, Text, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { CustomEditor, createEditToolDefinition, createReadToolDefinition, createWriteToolDefinition, type ExtensionAPI, type ExtensionContext, type ToolRendererResolver, type ToolRenderers } from "@earendil-works/pi-coding-agent";
import tidyUi, { installTidyUi as installHost, type TidyUiOptions, type TidyUiRuntimeOptions } from "../../../src/index.ts";
import type { SyntaxRuntimeOptions } from "../../../src/application/syntax-runtime.ts";
import { createLazyNativeRendererResolver } from "../../../src/host/pi/lazy-native-renderers.ts";
import { getThemeByName } from '../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
export const cardInputTheme = getThemeByName('dark')!;
// Synthetic ordinary formatters are not Pi-input themes. Custom cards consume
// this explicit coherent public theme, just as production supplies its facade.
const installTidyUi: typeof installHost = (tui, theme, options = {}) => installHost(tui, theme,
  { piInput: () => ({ theme: cardInputTheme, mode: cardInputTheme.getColorMode() }), ...options });

export const plain = (line: string) => line.replace(/\x1b\[[0-9;]*m/g, "");

export class Root extends Container {
  // Synthetic host mirrors the explicitly guarded native appearance flag.
  terminalColorSchemeNotificationsEnabled = false;
  terminal = { rows: 24, start(..._args: unknown[]) {}, stop() {}, write(_data: string) {} };
  requests = 0;
  selection = false;
  listeners = new Set<(data: string) => unknown>();
  constructor() { super(); this.addInputListener((data) => this.handleViewportInput(data)); }
  handleViewportInput(_data: string): unknown { return undefined; }
  requestRender() { this.requests++; }
  hasActiveSelection() { return this.selection; }
  addInputListener(listener: (data: string) => unknown) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  input(data: string) {
    const results: unknown[] = [];
    for (const listener of this.listeners) {
      const result = listener(data); results.push(result);
      if ((result as { consume?: boolean } | undefined)?.consume) break;
    }
    return results;
  }
}

const resolveStockFileRenderers = createLazyNativeRendererResolver();
type PublicFileToolDefinition = ReturnType<typeof createReadToolDefinition> | ReturnType<typeof createWriteToolDefinition> | ReturnType<typeof createEditToolDefinition>;
export function resolvePublicFileToolDefinition(name: 'read' | 'write' | 'edit', definition?: unknown, cwd?: string): PublicFileToolDefinition | ToolRenderers | undefined;
export function resolvePublicFileToolDefinition(name: string, definition?: unknown, cwd?: string): unknown;
export function resolvePublicFileToolDefinition(name: string, definition?: unknown, cwd = '/tmp'): unknown {
  if (name !== 'read' && name !== 'write' && name !== 'edit') return definition;
  const base = definition ?? (name === 'read' ? createReadToolDefinition(cwd)
    : name === 'write' ? createWriteToolDefinition(cwd) : createEditToolDefinition(cwd));
  return resolveStockFileRenderers(name, () => base as ToolRenderers) ?? base;
}
export function rawStockFileToolRenderers(name: 'read' | 'write' | 'edit', cwd = '/tmp'): ToolRenderers {
  const definition = name === 'read' ? createReadToolDefinition(cwd)
    : name === 'write' ? createWriteToolDefinition(cwd) : createEditToolDefinition(cwd);
  if (!definition.renderCall || !definition.renderResult) throw new Error(`Pi ${name} stock renderer pair is incomplete`);
  return { renderCall: definition.renderCall as ToolRenderers['renderCall'], renderResult: definition.renderResult as ToolRenderers['renderResult'] };
}

export class Tool extends Container {
  toolCallId = "test-id";
  private callRenderer?: ToolRenderers['renderCall'];
  private resultRenderer?: ToolRenderers['renderResult'];
  toolName: string;
  args: Record<string, unknown>;
  expanded = false;
  hideComponent = false;
  isPartial = false;
  executionStarted = true;
  argsComplete = true;
  result: { content: { type: string; text?: string }[]; isError?: boolean; details?: unknown; structuredContent?: unknown } | undefined =
    { content: [{ type: "text", text: "FULL_OUTPUT" }] };
  constructor(name = "read", args: Record<string, unknown> = { path: "a.txt" }) {
    super(); this.toolName = name; this.args = args;
    const base = resolvePublicFileToolDefinition(name, undefined, '/project') as ToolRenderers | undefined;
    if (base) this.setFileRenderers(base);
  }
  markExecutionStarted() { this.executionStarted = true; }
  updateResult(result: Tool["result"], partial = false) { this.result = result; this.isPartial = partial; }
  updateArgs(args: Record<string, unknown>) { this.args = args; }
  setExpanded(value: boolean) { this.expanded = value; }
  getCallRenderer() { return this.callRenderer; }
  getResultRenderer() { return this.resultRenderer; }
  setFileRenderers(renderers: ToolRenderers) { this.callRenderer = renderers.renderCall; this.resultRenderer = renderers.renderResult; }
  getRenderContext() { return { cwd: "/project" }; }
  getRenderShell() { return "default"; }
  render(_width: number): string[] { return this.hideComponent ? [] : ["", `NATIVE ${this.toolName}`, "FULL_OUTPUT"]; }
  handleMouse(event: TuiMouseEvent) {
    if (event.type === "click" && event.button === "left" && event.y > 0) {
      this.setExpanded(!this.expanded); return { handled: true as const, target: {
        component: this, originX: event.screenX - event.x, originY: event.screenY - event.y,
        width: event.width, height: event.height,
      } };
    }
    return undefined;
  }
}

export const spinnerFrames = Array.from("⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏");

export const color = { colors: {}, fg: (_name: string, text: string) => text };

export function setup(children: (Container | Text | Tool)[] = [], options: TidyUiOptions = {}) {
  const root = new Root();
  for (const child of children) root.addChild(child);
  const original = Tool.prototype.render;
  const addChild = Container.prototype.addChild;
  const controller = installTidyUi(root, () => color, options);
  return { root, controller, original, addChild };
}

export function mouse(y: number, width = 80): TuiMouseEvent {
  return { type: "click", button: "left", x: 4, y, screenX: 4, screenY: y,
    width, height: 20, shift: false, alt: false, ctrl: false };
}

export function fixtureSettings(): NonNullable<TidyUiRuntimeOptions['settings']> {
  return { async load() { return { ok: true, themePreference: { kind: 'pi', variant: 'dark' } }; }, async update() { return { ok: true }; } };
}
export function fixtureSyntaxOptions(): SyntaxRuntimeOptions {
  return { standaloneVersion: 'fixture', initialTheme: { kind: 'pi', variant: 'dark' },
    provider: { async tryShared() { return undefined; }, async acquireOwned() { throw new Error('fixture unavailable'); } } };
}

export function extensionHarness(mode: "tui" | "print" | "json" | "rpc" = "tui", flagValues: Record<string, string> = {},
  syntax: NonNullable<TidyUiRuntimeOptions['syntax']> = fixtureSyntaxOptions) {
  const root = new Root(); root.addChild(new Tool());
  const events = new Map<string, (event: unknown, ctx: ExtensionContext) => void>();
  const commands = new Map<string, { handler(args: string, ctx: ExtensionContext): Promise<void> }>();
  const flags = new Map<string, unknown>();
  const widgets: string[] = [], notices: string[] = [];
  const widgetComponents = new Map<string, { render(width: number): string[] }>();
  const widgetPlacements = new Map<string, unknown>();
  const toolRendererResolvers: ToolRendererResolver[] = [];
  const api = {
    on: (name: string, handler: (event: unknown, ctx: ExtensionContext) => void) => events.set(name, handler),
    registerCommand: (name: string, command: { handler(args: string, ctx: ExtensionContext): Promise<void> }) => commands.set(name, command),
    registerFlag: (name: string, options: unknown) => flags.set(name, options),
    getFlag: (name: string) => flagValues[name],
    getSettings: () => ({}),
    getThinkingLevel: () => "off",
    registerToolRenderer: (resolver: ToolRendererResolver) => toolRendererResolvers.push(resolver),
  } as unknown as ExtensionAPI;
  const ctx = { mode, hasUI: mode === 'tui', isIdle: () => true,
    sessionManager: { getSessionId: () => 'sdk-contract-session' }, ui: {
    theme: cardInputTheme,
    notify: (text: string) => notices.push(text),
    getEditorComponent: () => undefined,
    setWidget: (name: string, factory?: (tui: Root) => { render(width: number): string[] }, options?: unknown) => {
      widgets.push(name);
      if (factory) { widgetComponents.set(name, factory(root)); widgetPlacements.set(name, options); }
      else { widgetComponents.delete(name); widgetPlacements.delete(name); }
    },
  } } as unknown as ExtensionContext;
  const ready = tidyUi(api, { logging: false, terminalDefaults: {}, localPreferences: { appearanceEnabled: true, loggingEnabled: true },
    settings: fixtureSettings(), syntax });
  return { root, ctx, events, commands, flags, widgets, notices, widgetComponents, widgetPlacements, toolRendererResolvers, ready };
}

export function bashTool(command = "echo hello") {
  const tool = new Tool("bash", { command });
  tool.result = { content: [] };
  return tool;
}

// Edit presentation consumes persisted metadata, never proposal arguments or current file bytes.
export const editDiff = " 1 const first = 1;\n-2 const before = 2;\n+2 const after = 3;\n+3 const inserted = 4;\n 3 const tail = 5;";

// Use the real stock editor: presentation changes must not exchange its private editing state.
export function editorSetup(paddingX = 0) {
  const root = Object.assign(new Root(), { terminal: { rows: 24 } });
  const theme = { borderColor: (text: string) => text,
    selectList: { selectedPrefix: (text: string) => text, selectedText: (text: string) => text,
      description: (text: string) => text, scrollInfo: (text: string) => text, noMatch: (text: string) => text } };
  const keybindings = { matches: (_data: string, _action: string) => false };
  const editor = new CustomEditor(root as never, theme, keybindings as never, { paddingX, embedWorkingStatus: true });
  editor.focused = true; root.addChild(editor);
  return { root, editor, theme, keybindings };
}

export { Container, CustomEditor, Text, installTidyUi, tidyUi };
export type { ExtensionAPI, ExtensionContext, TidyUiOptions, TuiMouseEvent };
