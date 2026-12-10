import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { SyntaxClient, type SyntaxClientOptions } from '../../../../../src/application/syntax-client.ts';
import { ApplicationPreferences, type PreferenceStore } from '../../../../../src/application/preferences.ts';
import { type SettingsLoadResult, type SettingsPatch, type SettingsSaveResult, type SyntaxTheme } from '../../../../../src/application/settings.ts';
import type { ThemePreference, ThemeVariant } from '../../../../../src/appearance/theme-preference.ts';
import { type ProviderClock, type ProviderTransport } from '../../../../../src/occipital/provider.ts';
import type { TransportEnd } from '../../../../../src/occipital/transport-end.ts';
import { semanticDescriptor } from '../../../../fixtures/native/semantic-provider.ts';
import { fingerprintRules } from '../../../../../src/occipital/wire/style-rules.ts';
import { ownedStyleSelection } from '../../../../fixtures/syntax/palettes/owned-style-selection.ts';

const piPreference: ThemePreference = { kind: 'pi', variant: 'dark' };
const native = { id: 'gruvbox-dark', label: 'Gruvbox Dark', fingerprint: 'owned-palette-v2:gruvbox-dark' };
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function descriptor(ticket: unknown) { return semanticDescriptor(ticket, 'instance'); }
type Call = { request: Record<string, any>; options?: Parameters<ProviderTransport['request']>[1]; resolve(value: unknown): void; reject(error: unknown): void };
class Peer implements ProviderTransport {
  private termination = deferred<TransportEnd>();
  ended = this.termination.promise;
  endReason: TransportEnd | undefined;
  calls: Call[] = [];
  holdMetadata = false; closes = 0; exit = Promise.resolve();
  end(reason: TransportEnd) { if (this.endReason === undefined) { this.endReason = reason; this.termination.resolve(reason); } }
  request(request: Record<string, unknown>, options?: Call['options']) {
    const pending = deferred<unknown>(); const call = { request, options, ...pending }; this.calls.push(call);
    if (request.op === 'describe' && !this.holdMetadata) this.answerMetadata(this.calls.length - 1);
    return pending.promise;
  }
  answerMetadata(index: number) { this.calls[index]!.resolve(descriptor(this.calls[index]!.request.ticket)); }
  fault(index: number, code: string, execution: 'not_started' | 'started' = 'not_started') {
    this.calls[index]!.resolve({ v: 4, ticket: this.calls[index]!.request.ticket, instance: 'instance', assets: 'assets', status: 'error', error: { code, execution } });
  }
  sourceReply(index: number, context = 1) {
    const r = this.calls[index]!.request, s = r.sources[0], bytes = Buffer.byteLength(s.text);
    assert.equal(r.v, 4); assert.equal(r.op, 'highlight');
    return { v: 4, ticket: r.ticket, instance: 'instance', assets: 'assets', status: 'ok', body: {
      kind: 'source', vocabulary: descriptor(r.ticket).body.vocabulary.fingerprint, sources: [{
        key: s.key, generation: s.generation, source_version: s.source_version,
        revision: 1, replace_from: 0, source_bytes: bytes, committed_bytes: bytes, complete: true,
        contexts: bytes ? [[0, context]] : [], runs: bytes ? [bytes, 1] : [],
        counters: { committed_line_calls: 0, committed_line_bytes: 0, tail_calls: 1, tail_bytes: bytes },
      }] } };
  }
  answerSource(index: number, context = 1) { this.calls[index]!.resolve(this.sourceReply(index, context)); }
  answerStyle(index: number) {
    const r = this.calls[index]!.request; assert.equal(r.op, 'styles.resolve');
    assert.equal(Object.hasOwn(r, 'sources'), false); assert.equal(Object.hasOwn(r, 'text'), false);
    const expression = r.rules.default;
    this.calls[index]!.resolve({ v: 4, ticket: r.ticket, instance: 'instance', assets: 'assets', status: 'ok', body: {
      kind: 'styles', vocabulary: r.vocabulary, rules: fingerprintRules(r.rules),
      styles: r.contexts.length ? [expression] : [], indices: r.contexts.map(() => 1),
    } });
  }
  close() { this.closes++; this.end('closed'); for (const call of this.calls) call.reject(new Error('SECRET')); return this.exit; }
}
class Clock implements ProviderClock {
  time = 0; serial = 0; timers = new Map<number, { at: number; callback(): void }>();
  now() { return this.time; }
  setTimeout(callback: () => void, ms: number) {
    const id = ++this.serial; this.timers.set(id, { at: this.time + ms, callback });
    return { cancel: () => { this.timers.delete(id); }, unref() {} };
  }
  async advance(ms: number) {
    this.time += ms;
    for (const [id, timer] of [...this.timers]) if (timer.at <= this.time) { this.timers.delete(id); timer.callback(); }
    await settle();
  }
}
class Store {
  loads = 0; writes: { choice: SyntaxTheme; variant: ThemeVariant; signal?: AbortSignal }[] = [];
  restored: SettingsLoadResult = { ok: true, themePreference: piPreference };
  loadResult?: Promise<SettingsLoadResult>;
  saveResult: SettingsSaveResult | Promise<SettingsSaveResult> = { ok: true };
  load() { this.loads++; return this.loadResult ?? Promise.resolve(this.restored); }
  update(patch: SettingsPatch, options?: { signal?: AbortSignal }) {
    this.writes.push({ choice: patch.syntaxTheme!, variant: patch.syntaxThemeVariant!, signal: options?.signal });
    return Promise.resolve(this.saveResult);
  }
}
// Node isolates the test files in separate processes, so each suite drains only its own clients.
const clients = new Set<SyntaxClient>();
export async function disposeClients() { for (const c of clients) await c.dispose(); clients.clear(); await settle(); }
async function settle() { await turn(); }
function fixture(extra: Partial<SyntaxClientOptions> & { settings?: PreferenceStore } = {}, store = new Store(), peer = new Peer()) {
  let acquisitions = 0, sharedAttempts = 0, notices = 0; const errors: string[] = [];
  const { settings = store, ...options } = extra;
  const preferences = new ApplicationPreferences(settings, { appearanceEnabled: true, loggingEnabled: true });
  const themeScope = preferences.openThemeScope(options.diagnostic);
  const c = new SyntaxClient({ provider: { tryShared: async () => { sharedAttempts++; return peer; }, acquireOwned: async () => { acquisitions++; return new Peer(); } },
    standaloneVersion: '0.1.0', initialTheme: options.initialTheme ?? preferences.themeInput(),
    onActivationChanged: themeScope.onActivationChanged, onDisposed: themeScope.onDisposed,
    notify: message => { errors.push(message); }, onChange: () => { notices++; }, ...options });
  themeScope.bind(c);
  clients.add(c); return { c, preferences, themeScope, peer, store, errors, acquisitions: () => acquisitions, sharedAttempts: () => sharedAttempts, notices: () => notices };
}
function demand(c: SyntaxClient, key = 'one') {
  return { key, version: 1, text: 'x', complete: true };
}
function nativeStyles(c: Pick<SyntaxClient, 'cardSource' | 'sourcePump'>, id = native.id) {
  c.cardSource.setStyleSelection(ownedStyleSelection(id)); c.sourcePump.flush();
}

export { piPreference, native, deferred, descriptor, Peer, Clock, Store, clients, settle, fixture, demand, nativeStyles };
