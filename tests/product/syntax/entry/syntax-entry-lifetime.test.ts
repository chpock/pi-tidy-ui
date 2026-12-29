import '../../../fixtures/test-guard.mjs';
import { PiFallbackCoordinator } from '../../../../src/highlighting/pi-fallback.ts';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionLogging } from '../../../../src/diagnostics/session-logging.ts';
import { RuntimeHealth } from '../../../../src/diagnostics/runtime-health.ts';
import { diagnose, reportRuntime, type DiagnosticSink } from '../../../../src/diagnostics/diagnostics.ts';
import { ApplicationPreferences } from '../../../../src/application/preferences.ts';
import { setImmediate as turn } from 'node:timers/promises';
import { renderProgress } from '../../../fixtures/contracts/render-progress.ts';
import { awaitFixture } from '../../../fixtures/contracts/await-fixture.ts';
import { Container, Text, TuiMainScreen, getCapabilities, setCapabilities, type Terminal } from '@earendil-works/pi-tui';
import { createReadToolDefinition, ToolExecutionComponent, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import tidyUi, { type TidyUiRuntimeOptions } from '../../../../src/index.ts';
import { debugLoggingDiagnostics } from '../../../../src/application/diagnostic-session.ts';
import { SourceExecution } from '../../../../src/highlighting/source-execution.ts';
import { CardSources } from '../../../../src/syntax/cards.ts';
import type { CardDisplayInput } from '../../../../src/cards/display-input.ts';
import { SyntaxRuntime } from '../../../../src/application/syntax-runtime.ts';
import { withMenu } from '../../../helpers/menu-driver.ts';
import { ExtensionSettings, themePreferenceFromSettings, type SettingsLoadResult, type SettingsPatch, type SettingsSaveResult } from '../../../../src/application/settings.ts';
import { FileDetails } from '../../../../src/presentation/file-details.ts';
import { PreparedLayoutPresenter } from '../../../../src/presentation/prepared-layout-presenter.ts';
import { RenderCache } from '../../../../src/presentation/cache/render-cache.ts';
import { ToolProducerPresenter } from '../../../../src/presentation/tool-producers.ts';
import { DeferredRenderer, type NativeRendererFailureReporter } from '../../../../src/host/pi/lazy-native-renderers.ts';
import { extensionHarness as sharedExtensionHarness } from '../../../fixtures/contracts/sdk-contract-support.ts';
import { themes, cleanups, plainRows, fixture, writeSource, writeToolDefinition, readOwner, writeOwner, completeLiveFile, completeLiveWrite, settled, assertNativeRendererCold, stopEntryFixtures } from './support/entry-fixture.ts';

afterEach(stopEntryFixtures);

test('unsupported host without public tool-renderer registration is rejected before hooks, flags, commands or preference IO', () => {
  const calls = { hooks: 0, flags: 0, commands: 0, settings: 0 };
  const unsupported = {
    on() { calls.hooks++; }, registerFlag() { calls.flags++; }, registerCommand() { calls.commands++; },
    getFlag() {}, getSettings: () => ({}), getThinkingLevel: () => 'off',
  } as unknown as ExtensionAPI;
  assert.throws(() => tidyUi(unsupported, { localPreferences: { appearanceEnabled: true, loggingEnabled: false },
    settings: { async load() { calls.settings++; return { ok: true, themePreference: { kind: 'pi', variant: 'dark' } }; }, async update() { return { ok: true }; } } }),
  /Pi 1\.0\.1.*registerToolRenderer/u);
  assert.deepEqual(calls, { hooks: 0, flags: 0, commands: 0, settings: 0 });
});

test('shared SDK extension fixture supports public renderer resolver registration', () => {
  const harness = sharedExtensionHarness();
  assert.equal(harness.toolRendererResolvers.length, 1);
  assert.equal(typeof harness.toolRendererResolvers[0], 'function');
});

test('entry starts syntax only asynchronously after eligible interactive adapter attachment', async () => {
  const h = fixture(); assert.deepEqual(h.counts, { constructed: 0, load: 1, saves: 0, shared: 0, owned: 0 });
  const starting = h.start(); assert.equal(h.counts.constructed, 0); assert.equal(h.counts.shared, 0); assert.equal(h.counts.load, 1);
  await starting; assert.equal(h.counts.constructed, 1);
  await settled(); assert.equal(h.counts.load, 1); assert.equal(h.counts.shared, 1); assert.equal(h.counts.owned, 1);
  await h.start(); h.root.render(80); await settled(); assert.equal(h.counts.constructed, 1); assert.equal(h.counts.shared, 1);
});

test('entry print/json/rpc modes restore preferences for logging but never construct syntax or open a menu', async () => {
  for (const mode of ['print', 'json', 'rpc']) {
    const h = fixture(mode); await h.start(); await h.command(''); await settled();
    assert.equal(h.counts.constructed, 0); assert.equal(h.counts.shared, 0); assert.equal(h.counts.load, 1);
    assert.match(h.notices.at(-1)!, /terminal mode/);
  }
});

async function observeTerminalDefaults(h: ReturnType<typeof fixture>, directory: string) {
  const path = join(directory, 'theme.json'), packets: string[] = [];
  await fs.writeFile(path, '{"colors":{"text":"#eeeeee"},"export":{"pageBg":"#123456"}}');
  Object.assign(h.ctx.ui, { theme: Object.assign(themes.getThemeByName('dark')!, { sourcePath: path }) });
  Object.assign(h.root, { terminalColorSchemeNotificationsEnabled: false,
    terminal: { start() {}, stop() {}, write(data: string) { packets.push(data); } } });
  return packets;
}

for (const [name, contents, enabled] of [
  ['missing configuration', undefined, false],
  ['empty configuration', '{}', false],
  ['legacy theme-only configuration', '{"syntaxTheme":{"kind":"pi"}}', false],
  ['saved On', '{"terminalColorsEnabled":true}', true],
  ['saved Off', '{"terminalColorsEnabled":false}', false],
  ['invalid configuration', '{"terminalColorsEnabled":"true"}', false],
] as const) test(`entry terminal colors: ${name} respects the opt-in default without writing preferences`, async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'tidy-colors-default-')), file = join(directory, 'config.json');
  if (contents !== undefined) await fs.writeFile(file, contents);
  const h = fixture('tui', false, new ExtensionSettings({ file }));
  const packets = await observeTerminalDefaults(h, directory);
  try {
    await h.start(); await settled();
    await h.page(); assert.match(h.view, new RegExp(`Set terminal colors from Pi theme\\s+${enabled ? 'On' : 'Off'}`));
    await h.page('Status & troubleshooting'); assert.match(h.view, /Use Occipital highlighting\s+On/);
    assert.equal(packets.some(packet => /\x1b\](?:10|11);[^?]/u.test(packet)), enabled, 'only a saved On may set terminal defaults');
    if (!enabled) assert.equal(packets.length, 0, 'default Off must not set or reset unowned channels');
    if (contents === undefined) await assert.rejects(fs.stat(file), { code: 'ENOENT' });
    else assert.equal(await fs.readFile(file, 'utf8'), contents, 'loading defaults must not rewrite configuration');
  } finally { await h.stop(); await fs.rm(directory, { recursive: true, force: true }); }
});

test('entry terminal colors: removing a shared preference releases colors without writing or disabling highlighting', async () => {
  let changed!: (value: SettingsLoadResult) => void, saves = 0;
  const h = fixture('tui', false, {
    async load() { return { ok: true, themePreference: { kind: 'pi', variant: 'dark' }, terminalColorsEnabled: true }; },
    async update() { saves++; return { ok: true }; }, watch(callback) { changed = callback; return () => {}; },
  });
  const directory = await fs.mkdtemp(join(tmpdir(), 'tidy-colors-shared-'));
  const packets = await observeTerminalDefaults(h, directory);
  try {
    await h.start(); await settled(); assert.ok(packets.some(packet => packet.includes('\x1b]11;')));
    changed({ ok: true, themePreference: { kind: 'pi', variant: 'dark' } }); await settled();
    assert.equal(packets.at(-1), '\x1b]111\x07\x1b]110\x07');
    await h.page(); assert.match(h.view, /Set terminal colors from Pi theme\s+Off/);
    await h.page('Status & troubleshooting'); assert.match(h.view, /Use Occipital highlighting\s+On/);
    assert.equal(saves, 0);
  } finally { await h.stop(); await fs.rm(directory, { recursive: true, force: true }); }
});

test('entry native disable is saved and survives master off/on without provider reactivation or duplicate loads', async () => {
  const h = fixture(); await h.start(); await settled();
  await h.page('Status & troubleshooting', 'Use Occipital highlighting');
  assert.equal(h.counts.saves, 1);
  await h.appearance(false); const before = { ...h.counts };
  await h.appearance(true); await settled();
  assert.equal(h.counts.constructed, before.constructed + 1); assert.equal(h.counts.load, before.load);
  assert.equal(h.counts.shared, before.shared); assert.equal(h.counts.owned, before.owned); assert.equal(h.counts.saves, 1);
});

test('entry root/status while master-off never construct syntax; theme page never starts a provider', async () => {
  const h = fixture(); await h.appearance(false);
  await h.page('Status & troubleshooting', 'Highlighting service details');
  assert.equal(h.counts.constructed, 0); assert.equal(h.counts.load, 1); assert.equal(h.counts.shared, 0);
  await h.page('Code color theme'); await settled();
  assert.equal(h.counts.constructed, 1); assert.equal(h.counts.load, 1); assert.equal(h.counts.shared, 0); assert.equal(h.counts.owned, 0);
});

// The command can open immediately while this run's journal is still starting.
// Use the status accessor to select exactly its writer, then await the writer itself.
async function activeJournal() {
  const status = SessionLogging.prototype.status;
  let writer: SessionLogging | undefined;
  SessionLogging.prototype.status = function () { writer = this; return status.call(this); };
  try { debugLoggingDiagnostics(); } finally { SessionLogging.prototype.status = status; }
  assert.ok(writer);
  await awaitFixture(writer.ready());
  assert.equal(writer.status().state, 'active');
}

test('entry journal records public session metadata and capture changes with appearance off', async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'tidy-entry-log-'));
  const h = fixture('tui', { root: directory });
  try {
    await h.start(); await activeJournal();
    h.sessionName = 'Readable session';
    await h.events.get('session_info_changed')!({ name: 'Readable session' }, h.ctx);
    await h.page('Status & troubleshooting', 'Diagnostic logs');
    assert.match(h.view, /entry-fixture/);
    assert.match(h.view, /Readable session/);
    await h.appearance(false);
    await h.page('Status & troubleshooting', 'Diagnostic logs', 'Write state snapshot');
    assert.match(h.view, /snapshot/i);
    await h.recording(false);
    assert.match(h.view, /off/i);
    await h.recording(true);
    await h.page('Status & troubleshooting', 'Diagnostic logs', 'Write state snapshot');
    await h.events.get('session_shutdown')!({ type: 'session_shutdown', reason: 'quit' }, h.ctx);
    const names = await fs.readdir(directory);
    assert.ok(names.every(name => /\.log(?:\.1)?$/u.test(name)), names.join(', '));
    assert.equal(names.filter(name => name.endsWith('.closed.log')).length, 1);
    const body = await fs.readFile(join(directory, names.find(name => name.endsWith('.closed.log'))!), 'utf8');
    assert.match(body, /Pi session: \/example\/entry-fixture\.jsonl/);
    assert.match(body, /Pi session name changed; name=Readable session/);
    assert.match(body, /Snapshot.*presentation=false/i);
    assert.match(body, /capture disabled/i); assert.match(body, /capture resumed/i);
    assert.match(await fs.readFile(join(directory, 'sessions.log'), 'utf8'), /session=entry-fixture/);
    const filesBefore = await fs.readdir(directory);
    await h.command('logs list');
    assert.match(h.notices.at(-1)!, /Usage:.*tidy-ui/u);
    assert.deepEqual(await fs.readdir(directory), filesBefore);
  } finally {
    await h.events.get('session_shutdown')!({ type: 'session_shutdown', reason: 'quit' }, h.ctx);
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('Diagnostic logs samples the Pi name only on page entry and name notifications', async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'tidy-menu-session-name-'));
  const h = fixture('tui', { root: directory }, undefined, { appearanceEnabled: false, loggingEnabled: false });
  try {
    h.sessionName = 'Already named';
    await h.start({ type: 'session_start', reason: 'resume' });
    assert.equal(h.sessionNameReads, 0, 'starting diagnostics does not look up the name');
    await h.withMenu(async menu => {
      await menu.select('Status & troubleshooting');
      assert.equal(h.sessionNameReads, 0, 'support status does not look up the name');
      await menu.select('Diagnostic logs');
      assert.match(menu.text(), /^Session name: Already named$/mu);
      assert.equal(h.sessionNameReads, 1);
      h.sessionName = 'New current name';
      await menu.key('\x1b[B');
      assert.match(menu.text(), /^Session name: Already named$/mu);
      assert.equal(h.sessionNameReads, 1, 'frames and selection changes use the previous sample');
      await h.events.get('session_info_changed')!({ name: 'Older notification' }, h.ctx);
      assert.match(menu.text(), /^Session name: New current name$/mu, 'a delayed notification does not override the current name');
      assert.equal(h.sessionNameReads, 2);
      h.sessionName = undefined;
      await h.events.get('session_info_changed')!({}, h.ctx);
      assert.match(menu.text(), /^Session name: unknown$/mu, 'clearing the name does not leave a stale label');
      assert.equal(h.sessionNameReads, 3);
      await menu.select('Back');
      h.sessionName = 'Updated while away';
      await h.events.get('session_info_changed')!({ name: h.sessionName }, h.ctx);
      assert.equal(h.sessionNameReads, 3, 'notifications do not read Pi metadata on other pages');
      await menu.select('Diagnostic logs');
      assert.match(menu.text(), /^Session name: Updated while away$/mu);
      assert.equal(h.sessionNameReads, 4);
    });
    assert.deepEqual(await fs.readdir(directory), [], 'diagnostic name reads do not enable capture or create a journal');
  } finally { await h.stop(); await fs.rm(directory, { recursive: true, force: true }); }
});

test('entry logging escapes UI session metadata and separates switch/resume/reload runs', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'tidy-log-session-events-')), h = fixture('tui', { root });
  try {
    await h.start(); await activeJournal();
    await h.page('Status & troubleshooting', 'Diagnostic logs', 'Write state snapshot'); const first = debugLoggingDiagnostics()!;
    assert.equal(first.session, 'entry-fixture'); assert.equal(first.state, 'active');
    h.sessionName = 'name\nforged\x1b[31m';
    await h.events.get('session_info_changed')!({ name: 'name\nforged\x1b[31m' }, h.ctx);
    await h.page('Status & troubleshooting', 'Diagnostic logs'); assert.match(h.view, /name\\nforged\\x1b\[31m/);
    assert.equal(h.view.includes('name\nforged'), false);
    await h.start(); await h.page('Status & troubleshooting', 'Diagnostic logs', 'Write state snapshot'); assert.equal(debugLoggingDiagnostics()!.run, first.run);
    await h.events.get('session_shutdown')!({ type: 'session_shutdown', reason: 'resume' }, h.ctx);
    Object.assign(h.ctx.sessionManager, { getSessionId: () => 'other-session' });
    await h.start({ type: 'session_start', reason: 'resume' }); await activeJournal();
    await h.page('Status & troubleshooting', 'Diagnostic logs', 'Write state snapshot'); const second = debugLoggingDiagnostics()!;
    assert.equal(second.session, 'other-session'); assert.notEqual(second.run, first.run);
    await h.events.get('session_shutdown')!({ type: 'session_shutdown', reason: 'reload' }, h.ctx);
    Object.assign(h.ctx.sessionManager, { getSessionId: () => 'entry-fixture' });
    await h.start({ type: 'session_start', reason: 'resume' }); await activeJournal();
    await h.page('Status & troubleshooting', 'Diagnostic logs', 'Write state snapshot'); const resumed = debugLoggingDiagnostics()!;
    assert.equal(resumed.session, first.session); assert.notEqual(resumed.run, first.run);
    await h.events.get('session_shutdown')!({ type: 'session_shutdown', reason: 'quit' }, h.ctx);
    const common = await fs.readFile(join(root, 'sessions.log'), 'utf8');
    assert.equal((common.match(/Session started:/gu) ?? []).length, 3);
    assert.equal((common.match(/Session ended:/gu) ?? []).length, 3);
    assert.equal((await fs.readdir(root)).filter(name => name.endsWith('.closed.log')).length, 3);
  } finally {
    await h.events.get('session_shutdown')!({ type: 'session_shutdown', reason: 'quit' }, h.ctx);
    await fs.rm(root, { recursive: true, force: true });
  }
});

for (const action of ['snapshot', 'retry'] as const)
  test(`entry pending log ${action} preserves its distinct current-writer reads after session replacement`, { timeout: 12000 }, async () => {
    const directory = await fs.mkdtemp(join(tmpdir(), 'tidy-log-currentness-'));
    const status = SessionLogging.prototype.status, flush = SessionLogging.prototype.flush, enable = SessionLogging.prototype.setEnabled;
    const identities = new Map<SessionLogging, number>(), reads: number[] = [];
    let refuse = false, armed = false, first: SessionLogging | undefined, h: ReturnType<typeof fixture> | undefined;
    let release!: () => void, entered!: () => void, failed!: (error: unknown) => void, completed!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const entering = new Promise<void>((resolve, reject) => { entered = resolve; failed = reject; });
    const finishing = new Promise<void>(resolve => { completed = resolve; });
    const gate = (owner: SessionLogging, operation: Promise<void>) => {
      if (!armed || owner !== first) return operation;
      armed = false;
      return operation.then(() => { entered(); return held; }, error => { failed(error); throw error; }).finally(completed);
    };
    const io = { ...fs, async open(...args: Parameters<typeof fs.open>) {
      const handle = await fs.open(...args), writev = handle.writev.bind(handle);
      handle.writev = <T extends readonly NodeJS.ArrayBufferView[]>(buffers: T, position?: number) => {
        if (refuse) throw Object.assign(Error('PRIVATE_LOG_CURRENTNESS_DETAIL'), { code: 'ENOSPC' });
        return writev(buffers, position);
      };
      return handle;
    } };
    try {
      SessionLogging.prototype.status = function () {
        if (!identities.has(this)) identities.set(this, identities.size);
        reads.push(identities.get(this)!); return status.call(this);
      };
      if (action === 'snapshot') SessionLogging.prototype.flush = function () { return gate(this, flush.call(this)); };
      else SessionLogging.prototype.setEnabled = function (enabled) {
        const operation = enable.call(this, enabled); return enabled ? gate(this, operation) : operation;
      };
      h = fixture('tui', { root: directory, io }); await h.start();
      assert.equal(debugLoggingDiagnostics()!.session, 'entry-fixture');
      first = identities.keys().next().value;
      assert.ok(first); assert.equal(identities.size, 1);
      await first.ready();
      assert.equal(debugLoggingDiagnostics()!.state, 'active');
      if (action === 'retry') {
        refuse = true; await h.page('Status & troubleshooting', 'Diagnostic logs', 'Write state snapshot');
        assert.equal(debugLoggingDiagnostics()!.state, 'failed'); refuse = false;
      }
      await withMenu(h.command, h.ctx, async menu => {
        await menu.select('Status & troubleshooting'); await menu.select('Diagnostic logs');
        armed = true;
        const pending = menu.select(action === 'snapshot' ? 'Write state snapshot' : 'Retry recording');
        await Promise.race([entering, pending.then(() => { throw Error('The menu did not await the actual logging operation'); })]);
        assert.equal(armed, false); menu.input('\x03'); await pending;
      });
      h.ctx.sessionManager.getSessionId = () => 'replacement-entry-fixture';
      await h.start({ type: 'session_start', reason: 'resume' });
      await h.page('Status & troubleshooting', 'Diagnostic logs');
      assert.equal(debugLoggingDiagnostics()!.session, 'replacement-entry-fixture');
      assert.equal(identities.size, 2);
      const replacement = [...identities.keys()].find(owner => owner !== first);
      assert.ok(replacement);
      await replacement.ready();
      assert.equal(debugLoggingDiagnostics()!.state, 'active');
      const before = { ...h.counts }; reads.length = 0;
      release(); await finishing; await turn();
      assert.deepEqual(reads, action === 'snapshot' ? [] : [1], 'snapshot fences its captured writer; retry inspects the current replacement exactly once');
      assert.deepEqual(h.counts, before);
    } finally {
      release(); SessionLogging.prototype.status = status; SessionLogging.prototype.flush = flush; SessionLogging.prototype.setEnabled = enable;
      await h?.stop(); await fs.rm(directory, { recursive: true, force: true });
    }
  });

test('entry logging failure and disabled snapshot are truthful, isolate presentation, and retry only on explicit on', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'tidy-log-entry-error-'));
  let refuse = false;
  const io = { ...fs, async open(...args: Parameters<typeof fs.open>) {
    const handle = await fs.open(...args), writev = handle.writev.bind(handle);
    handle.writev = <T extends readonly NodeJS.ArrayBufferView[]>(buffers: T, position?: number) => {
      if (refuse) throw Object.assign(Error('PRIVATE_DISK_ERROR_BODY'), { code: 'ENOSPC' });
      return writev(buffers, position);
    };
    return handle;
  } };
  const h = fixture('tui', { root, io });
  try {
    await h.start(); await activeJournal();
    await h.page('Status & troubleshooting', 'Diagnostic logs', 'Write state snapshot'); const before = { ...h.counts }, initial = debugLoggingDiagnostics()!;
    await h.recording(false); const disabled = debugLoggingDiagnostics()!;
    await h.page('Status & troubleshooting', 'Diagnostic logs', 'Write state snapshot'); assert.match(h.view, /Snapshot not written.*off/i);
    assert.equal(debugLoggingDiagnostics()!.records, disabled.records); assert.equal(debugLoggingDiagnostics()!.writes, disabled.writes);
    await h.recording(true); refuse = true;
    await h.page('Status & troubleshooting', 'Diagnostic logs', 'Write state snapshot'); assert.match(h.view, /snapshot could not be written/i); assert.match(h.view, /ENOSPC/);
    const failed = debugLoggingDiagnostics()!;
    assert.equal(failed.state, 'failed'); assert.equal(failed.pendingBytes, 0); assert.equal(failed.inFlightBytes, 0); assert.equal(failed.timer, false);
    assert.equal(h.notices.filter(message => message.includes('Debug logging stopped')).length, 1);
    assert.match(h.notices.find(message => message.includes('Debug logging stopped'))!, /^\[pi-tidy-ui\] Debug logging stopped/u);
    assert.equal(h.notices.some(message => message.includes('PRIVATE_DISK_ERROR_BODY')), false);
    for (let i = 0; i < 50; i++) h.root.render(80);
    await settled(); assert.deepEqual(h.counts, before); assert.equal(debugLoggingDiagnostics()!.writes, failed.writes);
    refuse = false; await h.recording(true); await h.page('Status & troubleshooting', 'Diagnostic logs', 'Write state snapshot');
    assert.equal(debugLoggingDiagnostics()!.state, 'active'); assert.equal(debugLoggingDiagnostics()!.run, initial.run);
    assert.notEqual(debugLoggingDiagnostics()!.path, initial.path); assert.deepEqual(h.counts, before);
  } finally {
    await h.events.get('session_shutdown')!({ type: 'session_shutdown', reason: 'quit' }, h.ctx);
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('logging review H3: explicit snapshot includes existing Git and owned fallback-animation aggregates', async t => {
  let release!: () => void;
  const opening = new Promise<void>(resolve => { release = resolve; });
  const root = await fs.mkdtemp(join(tmpdir(), 'tidy-log-snapshot-'));
  const h = fixture('tui', { root, io: { ...fs, async open(...args: Parameters<typeof fs.open>) {
    await opening; return fs.open(...args);
  } } });
  try {
    await h.start(); assert.equal(debugLoggingDiagnostics()!.state, 'starting');
    await h.page('Status & troubleshooting', 'Diagnostic logs', 'Write state snapshot');
    assert.match(h.view, /Snapshot not written.*unavailable/u);
    assert.equal(debugLoggingDiagnostics()!.state, 'starting');
    release();
    await activeJournal();
    await h.page('Status & troubleshooting', 'Diagnostic logs', 'Write state snapshot');
    assert.match(h.view, /Done\./u);
    const status = debugLoggingDiagnostics()!;
    const text = await fs.readFile(status.path, 'utf8');
    assert.match(text, /\[git\].*Snapshot.*queries=/);
    assert.match(text, /\[animation\].*Snapshot.*wakes=0.*requests=0/);
  } finally {
    release();
    await h.events.get('session_shutdown')!({ type: 'session_shutdown', reason: 'quit' }, h.ctx);
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('entry SDK tool-call callbacks distinguish quick live aborts from restored Bash card fixtures', async () => {
  const h = fixture(), observed: { text: string; complete: boolean }[] = [];
  const prepare = CardSources.prototype.prepare;
  CardSources.prototype.prepare = function (ticket) {
    const state = Reflect.get(ticket, 'state') as WeakRef<{ input?: CardDisplayInput }>;
    const input = state.deref()?.input;
    if (input?.kind === 'bash') observed.push({ text: input.reader.command() ?? '', complete: input.complete });
    return prepare.call(this, ticket);
  };
  const tool = (id: string, text: string) => {
    const node = new ToolExecutionComponent('bash', id, { command: text }, undefined, undefined,
      h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(node); return node;
  };
  const abort = (node: ToolExecutionComponent) => node.updateResult({ content: [{ type: 'text', text: 'Operation aborted' }], isError: true }, false);
  const stream = async (id: string, kind: string) => {
    const message = { role: 'assistant', content: [{ type: 'toolCall', id, name: 'bash', arguments: { command: ": 'live" } }] };
    await h.events.get('message_start')!({ type: 'message_start', message }, h.ctx);
    await h.events.get('message_update')!({ type: 'message_update', message,
      assistantMessageEvent: { type: kind, contentIndex: 0, partial: message } }, h.ctx);
  };
  try {
    await h.start(); await settled();
    const restored = tool('restored', ": 'saved"); abort(restored);
    h.root.render(80); await settled();
    assert.deepEqual(observed, [{ text: ": 'saved", complete: true }]);
    const baseline = observed.length;
    for (const kind of ['toolcall_start', 'toolcall_delta', 'toolcall_end']) {
      await stream(`live-${kind}`, kind);
      const live = tool(`live-${kind}`, ": 'live");
      await h.events.get('message_end')!({ type: 'message_end', message: { role: 'assistant', stopReason: 'aborted' } }, h.ctx);
      abort(live); h.root.render(80); await settled();
      assert.equal(observed.length, baseline, 'quick live abort starts no classifier, even before its first useful frame');
      await h.events.get('agent_end')!({ type: 'agent_end' }, h.ctx);
      h.root.removeChild(live);
      const reopened = tool(`live-${kind}`, ": 'reopened"); abort(reopened);
      h.root.render(80); await settled();
      assert.deepEqual(observed.at(-1), { text: ": 'reopened", complete: true }, 'agent-end releases only primitive live IDs; same ID/new owner is static');
      h.root.removeChild(reopened); observed.length = baseline;
    }
    for (let i = 0; i < 100; i++) h.root.render(80);
    await settled(); assert.equal(observed.length, baseline);
    assert.equal(Reflect.get(restored, 'argsComplete'), false); assert.equal(Reflect.get(restored, 'executionStarted'), false);
  } finally { CardSources.prototype.prepare = prepare; }
});

test('entry persists shared preferences; a same-process runtime restores local Off before any provider or log IO', async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'tidy-preferences-entry-'));
  const file = join(directory, 'config.json'), store = new ExtensionSettings({ file });
  await store.update({ terminalColorsEnabled: true });
  const local = { appearanceEnabled: true, loggingEnabled: true };
  const first = fixture('tui', { root: join(directory, 'first-logs') }, store, local);
  try {
    await first.start(); await settled();
    await first.page('Status & troubleshooting', 'Use Occipital highlighting');
    await first.page('Set terminal colors from Pi theme');
    await first.recording(false); await first.appearance(false);
    await first.page('Code color theme', 'Follow Pi theme');
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), { syntaxTheme: { kind: 'pi' }, syntaxThemeVariant: 'dark',
      terminalColorsEnabled: false, nativeHighlightingEnabled: false });
    await first.stop();
    const nextRoot = join(directory, 'restored-logs');
    const next = fixture('tui', { root: nextRoot }, new ExtensionSettings({ file }), local);
    await next.start(); await settled();
    assert.equal(next.counts.constructed, 0); assert.equal(next.counts.shared, 0); assert.equal(next.counts.owned, 0);
    const log = debugLoggingDiagnostics()!;
    assert.equal(log.capture, false); assert.equal(log.writes, 0); assert.equal(log.scans, 0); assert.equal(log.timer, false);
    await assert.rejects(fs.stat(nextRoot), { code: 'ENOENT' });
    await next.page(); assert.match(next.view, /Tidy UI appearance\s+Off/); assert.match(next.view, /Set terminal colors from Pi theme\s+Off/);
    await next.page('Status & troubleshooting'); assert.match(next.view, /Use Occipital highlighting\s+Off/);
    assert.equal(next.counts.constructed, 0);
    await next.page('Code color theme'); assert.equal(next.counts.constructed, 1); assert.equal(next.counts.shared, 0);
    await next.appearance(true); await settled(); assert.equal(next.counts.shared, 0); assert.equal(next.counts.owned, 0);
    await next.page('Status & troubleshooting', 'Use Occipital highlighting'); await settled();
    assert.equal(next.counts.shared, 1); assert.equal(next.counts.owned, 1);
    assert.equal(debugLoggingDiagnostics()!.writes, 0); await next.stop();
  } finally { await first.stop(); await fs.rm(directory, { recursive: true, force: true }); }
});

test('entry keeps theme and shared-switch cancellation scopes distinct across popup replacement', { timeout: 12000 }, async () => {
  const writes: { patch: SettingsPatch; signal?: AbortSignal }[] = [], releases: ((result: SettingsSaveResult) => void)[] = [];
  const order: string[] = [], setEnabled = SyntaxRuntime.prototype.setEnabled;
  let firstWritten!: () => void, secondWritten!: () => void;
  const firstWrite = new Promise<void>(resolve => { firstWritten = resolve; });
  const secondWrite = new Promise<void>(resolve => { secondWritten = resolve; });
  const h = fixture('tui', false, {
    async load() { return { ok: true, themePreference: { kind: 'pi', variant: 'dark' } }; },
    update(patch, options) {
      writes.push({ patch: structuredClone(patch), signal: options?.signal });
      order.push(patch.syntaxTheme ? 'theme-write' : 'switch-write');
      const pending = new Promise<SettingsSaveResult>(resolve => { releases.push(resolve); });
      if (writes.length === 1) firstWritten(); else secondWritten();
      return pending;
    },
  });
  try {
    await h.start(); await settled();
    SyntaxRuntime.prototype.setEnabled = function (enabled) {
      order.push(`native:${enabled}`); return setEnabled.call(this, enabled);
    };
    await withMenu(h.command, h.ctx, async menu => {
      await menu.select('Code color theme'); menu.input('\r'); await firstWrite;
      assert.equal(writes[0]!.signal!.aborted, false);
      menu.input('\x03');
    });
    assert.equal(writes[0]!.signal!.aborted, false, 'closing a confirming popup does not retire its request');
    await h.start({ type: 'session_start', reason: 'resume' });
    assert.equal(h.counts.constructed, 1, 'a new start epoch reuses the existing active syntax owner');
    assert.equal(writes[0]!.signal!.aborted, false, 'an epoch change alone does not retire that still-owned theme request');
    await withMenu(h.command, h.ctx, async menu => {
      await menu.select('Status & troubleshooting');
      const changing = menu.select('Use Occipital highlighting'); await secondWrite;
      assert.deepEqual(writes.map(write => write.patch), [
        { syntaxTheme: { kind: 'pi' }, syntaxThemeVariant: 'dark' }, { nativeHighlightingEnabled: false },
      ], 'both confirmations submit their own complete patch');
      assert.deepEqual(order, ['theme-write', 'switch-write', 'native:false'], 'shared admission precedes the native cleanup call');
      assert.equal(writes[0]!.signal!.aborted, true, 'actual native deactivation retires the theme request');
      assert.equal(writes[1]!.signal!.aborted, false, 'that transition cannot abort the session-scoped switch save');
      releases.forEach(release => release({ ok: true })); await changing;
      assert.match(menu.text(), /Use Occipital highlighting\s+Off/u);
    });
    assert.equal(writes.length, 2);
  } finally { SyntaxRuntime.prototype.setEnabled = setEnabled; releases.forEach(release => release({ ok: true })); await h.stop(); }
});

test('entry appearance confirmation awaits actual native cleanup before its preference application settles', async () => {
  let release!: () => void, entered!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; }), entering = new Promise<void>(resolve => { entered = resolve; });
  const dispose = SyntaxRuntime.prototype.dispose, setSwitch = ApplicationPreferences.prototype.setSwitch;
  let completions = 0, changing: Promise<unknown> | undefined;
  const h = fixture();
  try {
    await h.start(); await settled();
    SyntaxRuntime.prototype.dispose = function () {
      const stopped = dispose.call(this); entered(); return Promise.all([stopped, held]).then(() => {});
    };
    ApplicationPreferences.prototype.setSwitch = function (...args) {
      return setSwitch.apply(this, args).then(outcome => { completions++; return outcome; });
    };
    changing = h.appearance(false); await entering; await turn();
    assert.equal(completions, 0, 'the actual preference operation must still await the native cleanup promise');
    release(); await changing;
    assert.equal(completions, 1); assert.equal(h.counts.saves, 0); assert.match(h.view, /Tidy UI appearance\s+Off/u);
  } finally {
    release(); await changing?.catch(() => {});
    SyntaxRuntime.prototype.dispose = dispose; ApplicationPreferences.prototype.setSwitch = setSwitch;
    await h.stop();
  }
});

test('entry native deactivation during confirmation reports an unsaved theme rather than a retired runtime', async () => {
  let changed!: (value: SettingsLoadResult) => void, release!: (value: SettingsSaveResult) => void, written!: () => void;
  let signal: AbortSignal | undefined;
  const writes: SettingsPatch[] = [], entering = new Promise<void>(resolve => { written = resolve; });
  const saving = new Promise<SettingsSaveResult>(resolve => { release = resolve; });
  const h = fixture('tui', false, {
    async load() { return { ok: true, themePreference: { kind: 'pi', variant: 'dark' } }; },
    update(patch, options) { writes.push(structuredClone(patch)); signal = options?.signal; written(); return saving; },
    watch(callback) { changed = callback; return () => {}; },
  });
  try {
    await h.start(); await settled();
    await withMenu(h.command, h.ctx, async menu => {
      await menu.select('Code color theme');
      const confirming = menu.select('GitHub');
      await Promise.race([entering, confirming.then(() => { throw Error('The theme action did not enter persistence'); })]);
      assert.equal(signal?.aborted, false);
      changed({ ok: true, themePreference: { kind: 'theme', id: 'github', variant: 'dark' }, nativeHighlightingEnabled: false });
      assert.equal(signal?.aborted, true, 'actual native deactivation retires the theme request, not the open application epoch');
      release({ ok: true }); await confirming;
      assert.match(menu.text().replace(/\s+/gu, ' '), /Theme applied for now, but not saved: Syntax theme selection could not be saved\./u);
      assert.doesNotMatch(menu.text(), /closed runtime/u);
    });
    assert.deepEqual(writes, [{ syntaxTheme: { kind: 'theme', id: 'github' }, syntaxThemeVariant: 'dark' }]);
    assert.equal(h.counts.constructed, 1);
  } finally { release({ ok: true }); await h.stop(); }
});

test('entry reports an initial settings failure once through live runtime health, not a second syntax reader', async () => {
  let loads = 0;
  const h = fixture('tui', false, {
    async load() { loads++; return { ok: false, themePreference: { kind: 'pi', variant: 'dark' },
      issue: { code: 'invalid-json', message: 'PRIVATE_INITIAL_SETTINGS_DETAIL' } }; },
    async update() { return { ok: true }; },
  }, { appearanceEnabled: false, loggingEnabled: false });
  await h.start(); await settled();
  assert.equal(h.notices.length, 1);
  assert.match(h.notices[0]!, /^\[pi-tidy-ui\] Settings encountered an unexpected error/u);
  assert.doesNotMatch(h.notices[0]!, /PRIVATE_INITIAL_SETTINGS_DETAIL/u);
  await h.page('Status & troubleshooting'); assert.match(h.view, /Runtime errors: 1; active: 1/u);
  assert.equal(loads, 1);
  assert.equal(h.counts.constructed, 0); assert.equal(h.counts.shared, 0); assert.equal(h.counts.owned, 0);
});

test('entry keeps a failed theme choice live until a later validated shared publication replaces it', async () => {
  let changed!: (value: SettingsLoadResult) => void, saves = 0;
  const h = fixture('tui', false, {
    async load() { return { ok: true, themePreference: { kind: 'pi', variant: 'dark' } }; },
    async update() { saves++; return { ok: false, issue: { code: 'write-failed', message: 'Settings could not be saved.' } }; },
    watch(callback) { changed = callback; return () => {}; },
  }, { appearanceEnabled: false, loggingEnabled: false });
  await h.start(); await h.page('Code color theme', 'GitHub');
  assert.match(h.view, /Code color theme\s+GitHub/u);
  assert.match(h.view.replace(/\s+/gu, ' '), /Theme applied for now, but not saved: Settings could not be saved\./u); assert.equal(saves, 1);
  changed({ ok: true, themePreference: { kind: 'pi', variant: 'dark' }, nativeHighlightingEnabled: false });
  await h.page(); assert.match(h.view, /Code color theme\s+Follow Pi/u);
  assert.equal(saves, 1, 'a validated publication does not write the restored file choice back');
  assert.equal(h.counts.shared, 0); assert.equal(h.counts.owned, 0);
});

test('entry failed switch persistence reports applied-but-unsaved without undoing the live choice', async () => {
  let saves = 0;
  const store = { async load(): Promise<SettingsLoadResult> { return { ok: true, themePreference: { kind: 'pi', variant: 'dark' }, terminalColorsEnabled: false }; },
    async update() { saves++; return { ok: false as const, issue: { code: 'write-failed' as const, message: 'Settings could not be saved.' } }; } };
  const h = fixture('tui', false, store); await h.start();
  await h.page('Set terminal colors from Pi theme');
  assert.match(h.view, /Set terminal colors from Pi theme\s+On/); assert.match(h.view, /Applied for now, but not saved/);
  assert.equal(saves, 1); await h.stop();
  const fresh = fixture('tui', false, store); await fresh.start(); await fresh.page();
  assert.match(fresh.view, /Set terminal colors from Pi theme\s+Off/); assert.equal(fresh.counts.constructed, 1);
});

test('entry one overlay survives native generation changes and master off/on, using the new syntax owner afterward', async () => {
  const h = fixture(); await h.start(); await settled();
  let mounts = 0;
  await withMenu(async (args, ctx) => { mounts++; await h.command(args); }, h.ctx, async menu => {
    await menu.select('Status & troubleshooting'); await menu.select('Use Occipital highlighting');
    await menu.key('\x1b'); await menu.select('Tidy UI appearance');
    assert.match(menu.text(), /Tidy UI appearance\s+Off/);
    await menu.select('Tidy UI appearance'); assert.match(menu.text(), /Tidy UI appearance\s+On/);
    await menu.select('Code color theme'); await menu.select('Follow Pi theme');
    assert.match(menu.text(), /Code color theme\s+Follow Pi/);
    assert.doesNotMatch(menu.text(), /Applying|Applied and saved|Choices are saved automatically/);
  });
  assert.equal(mounts, 1); assert.equal(h.counts.constructed, 2); assert.equal(h.counts.saves, 2);
  assert.equal(h.counts.load, 1); assert.equal(h.counts.shared, 1);
});

test('entry shutdown aborts a pending switch save and closes the overlay; late completion cannot notify or restart anything', async () => {
  let release!: (value: { ok: true }) => void, signal: AbortSignal | undefined;
  const saving = new Promise<{ ok: true }>(resolve => { release = resolve; });
  const h = fixture('tui', false, {
    async load() { return { ok: true, themePreference: { kind: 'pi', variant: 'dark' }, terminalColorsEnabled: false }; },
    update(_patch, options) { signal = options?.signal; return saving; },
  });
  await h.start();
  await withMenu((_args, _ctx) => h.command(''), h.ctx, async menu => {
    const changing = menu.select('Set terminal colors from Pi theme'); await turn();
    assert.equal(signal?.aborted, false);
    await h.stop(); assert.equal(signal?.aborted, true);
    const before = { ...h.counts }, notices = [...h.notices];
    release({ ok: true }); await changing; await settled();
    assert.deepEqual(h.counts, before); assert.deepEqual(h.notices, notices); assert.equal(menu.text(), '');
  });
});

test('entry retired startup ignores the pending settings result without reentering the backend', async () => {
  let release!: (value: SettingsLoadResult) => void;
  const loading = new Promise<SettingsLoadResult>(resolve => { release = resolve; });
  const directory = await fs.mkdtemp(join(tmpdir(), 'tidy-retired-start-')), logs = join(directory, 'logs');
  let loads = 0, updates = 0;
  const store: Pick<ExtensionSettings, 'load' | 'update'> = {
    load() { loads++; return loading; },
    async update() { updates++; return { ok: true }; },
  };
  const h = fixture('tui', { root: logs }, store);
  try {
    const starting = h.start(); await h.stop();
    assert.equal(loads, 1, 'the initial custom read is still pending at retirement');
    release({ ok: false, themePreference: { kind: 'pi', variant: 'dark' }, issue: { code: 'invalid-json', message: 'Settings JSON could not be read.' } });
    await starting; await settled();
    assert.deepEqual({ loads, updates }, { loads: 1, updates: 0 }, 'late completion starts no custom settings reads or writes');
    const { constructed, shared, owned } = h.counts;
    assert.deepEqual({ constructed, shared, owned }, { constructed: 0, shared: 0, owned: 0 });
    assert.equal(h.notices.length, 0); await assert.rejects(fs.stat(logs), { code: 'ENOENT' });
  } finally { await h.stop(); await fs.rm(directory, { recursive: true, force: true }); }
});

test('latest local appearance choice wins across popup reopening while older cleanup is pending without config writes', async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'tidy-switch-order-'));
  const disk = new ExtensionSettings({ file: join(directory, 'config.json') });
  const saves: Promise<unknown>[] = [];
  const store = { load: () => disk.load(), update(...args: Parameters<ExtensionSettings['update']>) {
    const operation = disk.update(...args); saves.push(operation); return operation;
  } };
  let release!: () => void, entered!: () => void;
  const heldCleanup = new Promise<void>(resolve => { release = resolve; });
  const disposing = new Promise<void>(resolve => { entered = resolve; });
  const original = SyntaxRuntime.prototype.dispose; let first = true;
  SyntaxRuntime.prototype.dispose = function () {
    const stopped = original.call(this);
    if (!first) return stopped;
    first = false; entered(); return Promise.all([stopped, heldCleanup]).then(() => {});
  };
  try {
    const h = fixture('tui', false, store); await h.start(); await settled();
    await withMenu(() => h.command(''), h.ctx, async menu => {
      await menu.key('\x1b[A'); menu.input('\r'); await disposing; menu.input('\x03');
    });
    await h.appearance(true);
    assert.equal(saves.length, 0, 'local confirmation never enters the config writer while older cleanup remains held');
    release(); await settled(); await Promise.all(saves);
    assert.equal(saves.length, 0, 'neither confirmation nor cleanup writes a local preference');
    await assert.rejects(fs.stat(disk.file), { code: 'ENOENT' });
    await h.page(); assert.match(h.view, /Tidy UI appearance\s+On/);
    const restored = fixture('tui', false, store); await restored.start(); await restored.page();
    assert.match(restored.view, /Tidy UI appearance\s+On/);
  } finally { release(); SyntaxRuntime.prototype.dispose = original; await fs.rm(directory, { recursive: true, force: true }); }
});

test('entry gives the same overlay live per-page sizing without remounts or preference/provider side effects', async () => {
  const h = fixture(); await h.start(); await settled(); const before = { ...h.counts };
  let mounts = 0;
  await withMenu(async args => { mounts++; await h.command(args); }, h.ctx, async menu => {
    const root = menu.width(); assert.ok(root < 72);
    for (let i = 0; i < 10; i++) { await menu.key('\x1b[B'); assert.equal(menu.width(), root); }
    await menu.select('Status & troubleshooting'); const support = menu.width();
    assert.ok(support > root, 'one live options object exposes the wider diagnostic page');
    await menu.select('Highlighting service details');
    assert.equal(menu.width(), support, 'nested diagnostics keep the same width');
    await menu.key('\x1b'); assert.equal(menu.width(), support);
    await menu.key('\x1b'); assert.equal(menu.width(), root);
  });
  assert.equal(mounts, 1); assert.deepEqual(h.counts, before);
});

test('entry discards an unconfirmed theme preview when a session shuts down and constructs its next runtime', async () => {
  let saves = 0;
  const original = { kind: 'theme' as const, id: 'saved-independent-theme' };
  const h = fixture('tui', false, { load: async () => ({ ok: true, themePreference: themePreferenceFromSettings(original, 'dark') }),
    update: async () => { saves++; return { ok: true }; } });
  await h.start(); await settled();
  await withMenu(h.command, h.ctx, async menu => {
    await menu.select('Code color theme');
    assert.match(menu.text(), /Selected: saved-independent-theme/);
    // The missing owned palette is intentionally not fabricated as a row.
    await menu.key('\x1b[B'); await menu.key('\x1b[A');
    assert.match(menu.text(), /Selected: Follow Pi/);
    assert.equal(saves, 0);
    await h.stop();
  });
  await h.start({ type: 'session_start', reason: 'resume' }); await settled();
  await withMenu(h.command, h.ctx, async menu => {
    await menu.select('Code color theme');
    assert.match(menu.text(), /Selected: saved-independent-theme/);
  });
  assert.equal(saves, 0);
});

test('settings policy: appearance and diagnostic recording are process-local actions without config writes', async () => {
  const h = fixture(); await h.start();
  await h.appearance(false); await h.recording(false);
  assert.equal(h.counts.saves, 0);
  await h.page(); assert.match(h.view, /Tidy UI appearance\s+Off/);
  await h.page('Status & troubleshooting', 'Diagnostic logs'); assert.match(h.view, /Record diagnostic logs\s+Off/);
});

test('settings sync: external shared fields apply without saves, local flags stay local, and retired callbacks cannot act', async () => {
  let changed!: (value: SettingsLoadResult) => void, stops = 0, saves = 0;
  const h = fixture('tui', false, { load: async () => ({ ok: true, themePreference: { kind: 'pi', variant: 'dark' } }),
    async update() { saves++; return { ok: true }; }, watch(callback) { changed = callback; return () => { stops++; }; } });
  await h.start(); await h.appearance(false); await h.recording(false);
  changed({ ok: true, themePreference: { kind: 'theme', id: 'peer-B', variant: 'dark' }, terminalColorsEnabled: false, nativeHighlightingEnabled: false });
  await h.page(); assert.match(h.view, /Tidy UI appearance\s+Off/); assert.match(h.view, /Set terminal colors from Pi theme\s+Off/); assert.match(h.view, /peer-B/);
  await h.page('Status & troubleshooting'); assert.match(h.view, /Use Occipital highlighting\s+Off/);
  await h.page('Status & troubleshooting', 'Diagnostic logs'); assert.match(h.view, /Record diagnostic logs\s+Off/);
  changed({ ok: false, themePreference: { kind: 'pi', variant: 'dark' }, issue: { code: 'invalid-json', message: 'Settings contain invalid JSON or UTF-8.' } });
  await h.page(); assert.match(h.view, /peer-B/); assert.equal(saves, 0);
  await h.stop(); assert.equal(stops, 1); const counts = { ...h.counts }, warnings = [...h.notices];
  changed({ ok: true, themePreference: { kind: 'pi', variant: 'dark' }, nativeHighlightingEnabled: true }); await settled();
  assert.deepEqual(h.counts, counts); assert.deepEqual(h.notices, warnings); assert.equal(saves, 0);
});

test('settings policy: reload restores local flags from process memory while a fresh process owner starts On', async () => {
  const memory = { appearanceEnabled: true, loggingEnabled: true };
  const first = fixture('tui', false, undefined, memory); await first.start();
  await first.appearance(false); await first.recording(false); await first.stop();
  const reloaded = fixture('tui', false, undefined, memory); await reloaded.start(); await reloaded.page();
  assert.match(reloaded.view, /Tidy UI appearance\s+Off/); assert.equal(reloaded.counts.constructed, 0);
  await reloaded.page('Status & troubleshooting', 'Diagnostic logs'); assert.match(reloaded.view, /Record diagnostic logs\s+Off/);
  assert.equal(first.counts.saves + reloaded.counts.saves, 0); await reloaded.stop();
  const fresh = fixture(); await fresh.start(); await fresh.page();
  assert.match(fresh.view, /Tidy UI appearance\s+On/);
  await fresh.page('Status & troubleshooting', 'Diagnostic logs'); assert.match(fresh.view, /Record diagnostic logs\s+On/);
});

test('settings sync: entry preserves an unconfirmed preview and Esc uses the latest peer confirmation without writes', async () => {
  let changed!: (value: SettingsLoadResult) => void, saves = 0;
  const h = fixture('tui', false, { load: async () => ({ ok: true, themePreference: { kind: 'theme', id: 'saved-A', variant: 'dark' } }),
    async update() { saves++; return { ok: true }; }, watch(callback) { changed = callback; return () => {}; } });
  await h.start();
  await withMenu(h.command, h.ctx, async menu => {
    await menu.select('Code color theme'); await menu.key('\x1b[B'); await menu.key('\x1b[A');
    assert.match(menu.text(), /Selected: Follow Pi/);
    changed({ ok: true, themePreference: { kind: 'theme', id: 'peer-B', variant: 'dark' } }); await settled();
    assert.match(menu.text(), /Selected: Follow Pi/); assert.equal(saves, 0);
    await menu.key('\x1b'); assert.match(menu.text(), /peer-B/);
  });
  assert.equal(saves, 0);
});

test('entry shutdown keeps prepared card presentation during cleanup and fully unhooks before return', async () => {
  const h = fixture();
  const tool = new ToolExecutionComponent('write', 'shutdown-write', { path: 'tiny.ts', content: 'const x=1;' }, undefined,
    writeToolDefinition(h), h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
  tool.setArgsComplete(); tool.updateResult({ content: [{ type: 'text', text: 'written' }], isError: false }, false); h.root.addChild(tool);
  const native = ToolExecutionComponent.prototype.render;
  await h.start(); h.root.render(80); await settled(); const before = h.root.render(80);
  assert.notEqual(ToolExecutionComponent.prototype.render, native);
  const dispose = SyntaxRuntime.prototype.dispose;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  SyntaxRuntime.prototype.dispose = function () { const stopped = dispose.call(this); return Promise.all([stopped, gate]).then(() => {}); };
  const stopping = h.events.get('session_shutdown')!({ type: 'session_shutdown', reason: 'reload' }, h.ctx) as Promise<void>;
  try {
    await settled();
    assert.notEqual(ToolExecutionComponent.prototype.render, native, 'only our own hooks remain until cleanup finishes');
    assert.deepEqual(h.root.render(80), before, 'unchanged prepared content does not switch to native while cleanup waits');
    const progress = { render: () => ['CLEANUP_PROGRESS'], invalidate() {} }; h.root.addChild(progress);
    assert.ok(h.root.render(80).some(row => row.includes('CLEANUP_PROGRESS')), 'normal host updates remain visible');
    tool.updateResult({ content: [{ type: 'text', text: 'CLEANUP_ERROR' }], isError: true }, false);
    assert.ok(h.root.render(80).some(row => row.includes('CLEANUP_ERROR')), 'changed content is never hidden by old rows');
  } finally { release(); await stopping; SyntaxRuntime.prototype.dispose = dispose; }
  assert.equal(ToolExecutionComponent.prototype.render, native, 'no visual hooks survive shutdown return');
});

test('entry shutdown restores hooks and closes the journal even if source cleanup fails', async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'tidy-shutdown-error-')), h = fixture('tui', { root: directory });
  const native = ToolExecutionComponent.prototype.render, dispose = SyntaxRuntime.prototype.dispose;
  const tool = new ToolExecutionComponent('write', 'shutdown-error', { path: 'tiny.ts', content: 'const x=1;' }, undefined,
    writeToolDefinition(h), h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
  tool.setArgsComplete(); tool.updateResult({ content: [{ type: 'text', text: 'written' }], isError: false }, false); h.root.addChild(tool);
  await h.start(); await settled(); const failure = Error('source cleanup failed');
  SyntaxRuntime.prototype.dispose = function () { return dispose.call(this).then(() => { throw failure; }); };
  try {
    await assert.rejects(h.events.get('session_shutdown')!({ type: 'session_shutdown', reason: 'reload' }, h.ctx) as Promise<void>, error => error === failure);
    assert.equal(ToolExecutionComponent.prototype.render, native);
    assert.equal((await fs.readdir(directory)).filter(name => name.endsWith('.closed.log')).length, 1);
  } finally { SyntaxRuntime.prototype.dispose = dispose; await h.stop(); await fs.rm(directory, { recursive: true, force: true }); }
});

test('entry preloads preferences before startup and attaches without another asynchronous gap', async () => {
  const h = fixture(); await settled();
  assert.equal(h.counts.load, 1); assert.equal(h.counts.constructed, 0);
  const starting = h.start();
  assert.equal(h.counts.constructed, 1, 'loaded factory preferences do not defer UI attachment until another turn');
  await starting; assert.equal(h.counts.load, 1);
});

test('notification prefix: an unavailable selected theme is attributed once through the real entry', async () => {
  const h = fixture('tui', false, undefined, undefined, undefined,
    { kind: 'theme', id: 'unavailable-notification-family', variant: 'dark' });
  await h.start(); await h.page('Code color theme'); await settled();
  const messages = () => h.notices.filter(message => message.includes('Syntax theme'));
  assert.deepEqual(messages(), ['[pi-tidy-ui] Syntax theme "unavailable-notification-family" is unavailable; using Pi palette temporarily.']);
  await h.page('Code color theme'); await settled();
  assert.equal(messages().length, 1, 'prefixing does not change the missing-theme episode suppression');
});

test('runtime health entry: settings errors are visible with recording unavailable, recover on valid read, and reset for a new session', async () => {
  let changed!: (value: SettingsLoadResult) => void;
  const h = fixture('tui', false, { async load() { return { ok: true, themePreference: { kind: 'pi', variant: 'dark' }, terminalColorsEnabled: false }; },
    async update() { return { ok: true }; }, watch(callback) { changed = callback; return () => {}; } });
  await h.start(); await settled();
  const before = h.notices.length;
  const bad: SettingsLoadResult = { ok: false, themePreference: { kind: 'pi', variant: 'dark' }, issue: { code: 'invalid-json', message: 'PRIVATE_CONFIG_DETAIL' } };
  changed(bad); changed(bad); await settled();
  assert.equal(h.notices.length, before + 1); assert.doesNotMatch(h.notices.at(-1)!, /PRIVATE_CONFIG_DETAIL/);
  assert.match(h.notices.at(-1)!, /^\[pi-tidy-ui\] Settings encountered an unexpected error/u);
  await h.page('Status & troubleshooting'); assert.match(h.view, /Runtime errors: 1; active: 1/);
  await h.page('Status & troubleshooting', 'Diagnostic logs'); assert.match(h.view, /Runtime errors: 1; active: 1/);
  assert.match(h.view, /Diagnostic logging is unavailable/);
  changed({ ok: true, themePreference: { kind: 'pi', variant: 'dark' }, terminalColorsEnabled: false }); await settled();
  await h.page('Status & troubleshooting'); assert.match(h.view, /Runtime errors: 1; active: 0/); assert.match(h.view, /recovered/);
  await h.stop();
  const after = h.notices.length; changed(bad); await settled(); assert.equal(h.notices.length, after, 'old watcher cannot report after shutdown');
  await h.start({ type: 'session_start', reason: 'resume' }); await settled();
  await h.page('Status & troubleshooting'); assert.match(h.view, /Runtime errors: 0; active: 0/);
});

test('runtime health entry: explicit appearance Off and reinstallation retire the old failed owner without GC', async () => {
  const h = fixture('tui', false, { async load() { return { ok: true, themePreference: { kind: 'pi', variant: 'dark' }, terminalColorsEnabled: false }; }, async update() { return { ok: true }; } });
  const foreign = Object.assign(new Container(), { toolCallId: 'incompatible', toolName: 'bash' });
  h.root.addChild(foreign); await h.start(); await settled();
  await h.page('Status & troubleshooting'); assert.match(h.view, /Runtime errors: 1; active: 1/);
  await h.appearance(false); await h.page('Status & troubleshooting');
  assert.match(h.view, /Runtime errors: 1; active: 0/); assert.match(h.view, /owner removed/);
  h.root.removeChild(foreign); await h.appearance(true); await settled();
  await h.page('Status & troubleshooting'); assert.match(h.view, /Runtime errors: 1; active: 0/);
  h.root.addChild(foreign); await settled();
  await h.page('Status & troubleshooting'); assert.match(h.view, /Runtime errors: 2; active: 1/);
  h.root.removeChild(foreign); await h.page('Status & troubleshooting', 'Reapply Tidy UI appearance'); await settled();
  await h.page('Status & troubleshooting'); assert.match(h.view, /Runtime errors: 2; active: 0/); assert.match(h.view, /owner removed/);
});

test('expanded read image rows remain during reload cleanup until hooks are restored', async () => {
  const previousCapabilities = getCapabilities(); setCapabilities({ ...previousCapabilities, images: 'kitty' });
  const h = fixture();
  let release!: () => void, stopping: Promise<void> | undefined;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const dispose = SyntaxRuntime.prototype.dispose;
  try {
    await h.ready; await h.start();
    const owner = readOwner(h, 'read-image-reload', { path: 'reload.png' });
    owner.setShowImages(true); owner.setImageWidthCells(30);
    owner.updateResult({ content: [{ type: 'image', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pWQAAAAASUVORK5CYII=', mimeType: 'image/png' }], isError: false }, false);
    owner.setExpanded(true);
    const before = h.root.render(80);
    assert.equal(before.some(row => row.includes('\x1b_G') || row.includes('\x1b]1337;File=')), true,
      'the normal expanded read frame includes its saved Pi image protocol block');
    SyntaxRuntime.prototype.dispose = function () {
      const stopped = dispose.call(this);
      return Promise.all([stopped, gate]).then(() => {});
    };
    stopping = h.events.get('session_shutdown')!({ type: 'session_shutdown', reason: 'reload' }, h.ctx) as Promise<void>;
    await settled();
    const cleanup = h.root.render(80);
    assert.deepEqual(cleanup, before, 'the temporary reload-cleanup frame retains the current saved image rows and surrounding card');
  } finally {
    release();
    if (stopping) await stopping;
    SyntaxRuntime.prototype.dispose = dispose;
    await h.stop(); setCapabilities(previousCapabilities);
  }
});

test('entry diagnostic journal remains open until actual syntax disposal settles', async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'tidy-cleanup-journal-'));
  const dispose = SyntaxRuntime.prototype.dispose, close = SessionLogging.prototype.close, healthSink = RuntimeHealth.prototype.sink;
  let h: ReturnType<typeof fixture> | undefined, outgoing: DiagnosticSink | undefined, stopping: Promise<void> | undefined;
  const journalCloseCalls: SessionLogging[] = [];
  let release!: () => void, entered!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; }), entering = new Promise<void>(resolve => { entered = resolve; });
  RuntimeHealth.prototype.sink = function (journal) { outgoing = healthSink.call(this, journal); return outgoing; };
  SessionLogging.prototype.close = function (reason) { journalCloseCalls.push(this); return close.call(this, reason); };
  try {
    h = fixture('tui', { root: directory }); await h.ready;
    const wrapper = Reflect.get(writeOwner(h, 'cleanup-reporter-window', 'const phaseControl = 1;'), 'callRendererComponent');
    assert.equal(wrapper instanceof DeferredRenderer, true);
    const provider = Reflect.get(Reflect.get(wrapper, 'owner'), 'reporter') as () => NativeRendererFailureReporter | undefined;
    assert.equal(typeof provider(), 'undefined', 'no native reporter before begin');
    await h.start(); await settled();
    assert.equal(h.counts.constructed, 1); assert.equal(Boolean(outgoing?.runtime), true);
    assert.equal(typeof provider(), 'function', 'native reporting is available before quiesce');
    SyntaxRuntime.prototype.dispose = function () {
      const stopped = dispose.call(this); entered();
      return Promise.all([stopped, held]).then(() => {
        diagnose(outgoing, 'INFO', 'syntax', 'Cleanup journal ordering sentinel');
      });
    };
    stopping = h.events.get('session_shutdown')!({ type: 'session_shutdown', reason: 'reload' }, h.ctx) as Promise<void>;
    await Promise.race([entering, stopping.then(() => { throw Error('Shutdown did not await the actual syntax owner'); })]);
    await turn();
    assert.equal(journalCloseCalls.length, 0, 'the outgoing journal must not close while actual syntax cleanup is held');
    assert.equal(typeof provider(), 'undefined', 'native reporting stops while the combined sink can still write to the outgoing journal');
    release(); await stopping;
    assert.equal(typeof provider(), 'undefined', 'final release does not restore native reporting');
    assert.equal(journalCloseCalls.length, 1);
    const closed = (await fs.readdir(directory)).filter(name => name.endsWith('.closed.log'));
    assert.equal(closed.length, 1);
    const body = await fs.readFile(join(directory, closed[0]!), 'utf8');
    assert.match(body, /Syntax runtime disposing; current source owners are retired/u);
    assert.match(body, /Cleanup journal ordering sentinel/u, 'records after the held cleanup still reach the outgoing run');
    assert.equal(journalCloseCalls[0]!.status().state, 'closed');
  } finally {
    release(); await stopping?.catch(() => {});
    SyntaxRuntime.prototype.dispose = dispose; SessionLogging.prototype.close = close; RuntimeHealth.prototype.sink = healthSink;
    await h?.stop(); await fs.rm(directory, { recursive: true, force: true });
  }
});

test('entry diagnostic binding owns active cells across GC and fences retained old sinks after session replacement', async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'tidy-session-observers-'));
  const healthSink = RuntimeHealth.prototype.sink, status = SessionLogging.prototype.status, close = SessionLogging.prototype.close;
  const sinks: DiagnosticSink[] = [], writers: SessionLogging[] = [], closing: Promise<void>[] = [];
  let h: ReturnType<typeof fixture> | undefined;
  RuntimeHealth.prototype.sink = function (journal) { const sink = healthSink.call(this, journal); sinks.push(sink); return sink; };
  SessionLogging.prototype.status = function () { if (!writers.includes(this)) writers.push(this); return status.call(this); };
  SessionLogging.prototype.close = function (reason) { const pending = close.call(this, reason); closing.push(pending); return pending; };
  try {
    h = fixture('tui', { root: directory }); await h.ready; await h.start(); await settled();
    assert.equal(sinks.length, 1); assert.equal(writers.length, 1); assert.equal(typeof global.gc, 'function');
    await turn(); global.gc!(); await turn(); global.gc!();
    diagnose(sinks[0], 'INFO', 'runtime', 'First active observer sentinel');
    const firstScope = {};
    reportRuntime(sinks[0], { kind: 'failure', scope: firstScope, operation: 'observer-control', area: 'appearance', code: 'observer_control' });
    await writers[0]!.flush(); await h.page('Status & troubleshooting');
    assert.match(h.view, /Runtime errors: 1; active: 1/u);

    h.ctx.sessionManager.getSessionId = () => 'replacement-observer-session';
    await h.start({ type: 'session_start', reason: 'resume' }); await settled(); await Promise.all(closing);
    assert.equal(sinks.length, 2); assert.equal(writers.length, 2); assert.equal(sinks[0] === sinks[1], false);
    await h.page('Status & troubleshooting'); assert.match(h.view, /Runtime errors: 0; active: 0/u);
    const notices = h.notices.length;
    diagnose(sinks[0], 'INFO', 'runtime', 'Retired observer sentinel');
    reportRuntime(sinks[0], { kind: 'failure', scope: firstScope, operation: 'late-observer', area: 'appearance', code: 'observer_control' });
    await settled(); await h.page('Status & troubleshooting');
    assert.match(h.view, /Runtime errors: 0; active: 0/u); assert.equal(h.notices.length, notices);

    await turn(); global.gc!(); await turn(); global.gc!();
    diagnose(sinks[1], 'INFO', 'runtime', 'Second active observer sentinel');
    const secondScope = {};
    reportRuntime(sinks[1], { kind: 'failure', scope: secondScope, operation: 'observer-control', area: 'appearance', code: 'observer_control' });
    await writers[1]!.flush(); await h.page('Status & troubleshooting');
    assert.match(h.view, /Runtime errors: 1; active: 1/u);
    await h.stop();
    assert.equal(debugLoggingDiagnostics()!.state, 'closed');
    const first = await fs.readFile(writers[0]!.status().path, 'utf8'), second = await fs.readFile(writers[1]!.status().path, 'utf8');
    assert.match(first, /First active observer sentinel/u); assert.doesNotMatch(first, /Second active observer sentinel|Retired observer sentinel/u);
    assert.match(second, /Second active observer sentinel/u); assert.doesNotMatch(second, /First active observer sentinel|Retired observer sentinel/u);
  } finally {
    RuntimeHealth.prototype.sink = healthSink; SessionLogging.prototype.status = status; SessionLogging.prototype.close = close;
    await h?.stop(); await Promise.all(closing); await fs.rm(directory, { recursive: true, force: true });
  }
});

test('entry selects the native failure sink before synchronous journal clock callbacks', async () => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'tidy-observer-selection-'));
  const healthSink = RuntimeHealth.prototype.sink;
  let health: RuntimeHealth | undefined, probe: (() => void) | undefined, reports = 0;
  RuntimeHealth.prototype.sink = function (journal) { health = this; return healthSink.call(this, journal); };
  const h = fixture('tui', { root: directory, now() {
    if (probe) { const report = probe; probe = undefined; reports++; report(); }
    return Date.UTC(2026, 11, 1);
  } }, undefined, { appearanceEnabled: false, loggingEnabled: true });
  try {
    await h.ready;
    const tool = writeOwner(h, 'journal-selection-order', 'const clockControl = 1;');
    const wrapper = Reflect.get(tool, 'callRendererComponent');
    assert.equal(wrapper instanceof DeferredRenderer, true);
    const owner = Reflect.get(wrapper, 'owner'), report = Reflect.get(owner, 'report');
    assert.equal(typeof report, 'function');
    probe = () => Reflect.apply(report, owner, ['call', 'failure']);
    await h.start(); await turn();
    assert.equal(reports, 1, 'the existing journal clock actually invoked the native owner report');
    assert.equal(health!.snapshot().errors, 1, 'the current health sink must already be selected during journal construction');
    assert.equal(health!.snapshot().active, 1);
    assert.equal(h.counts.constructed, 0, 'the control needs no syntax provider or presentation installation');
    assertNativeRendererCold(tool, 'call', 'reporting through the actual native owner');
  } finally {
    probe = undefined; RuntimeHealth.prototype.sink = healthSink;
    await h.stop(); await fs.rm(directory, { recursive: true, force: true });
  }
});

test('entry native reporting reads the current provider while a retained selected callback stays with its original session', async () => {
  const healthSink = RuntimeHealth.prototype.sink, health: RuntimeHealth[] = [];
  RuntimeHealth.prototype.sink = function (journal) { health.push(this); return healthSink.call(this, journal); };
  const h = fixture('tui', false, undefined, { appearanceEnabled: false, loggingEnabled: false });
  try {
    await h.ready; await h.start();
    const tool = writeOwner(h, 'reporter-session-identity', 'const callbackControl = 1;');
    const wrapper = Reflect.get(tool, 'callRendererComponent'); assert.equal(wrapper instanceof DeferredRenderer, true);
    const owner = Reflect.get(wrapper, 'owner'), provider = Reflect.get(owner, 'reporter') as () => NativeRendererFailureReporter | undefined;
    const selected = provider(); assert.equal(typeof selected, 'function'); assert.equal(health.length, 1);
    h.ctx.sessionManager.getSessionId = () => 'replacement-native-reporter';
    await h.start({ type: 'session_start', reason: 'resume' }); await turn();
    assert.equal(health.length, 2); assert.equal(provider() === selected, false);
    const notices = h.notices.length;
    selected!(owner, 'write', 'call', 'failure'); await turn();
    assert.equal(health[1]!.snapshot().errors, 0, 'the retained selected callback cannot be retargeted to replacement health');
    assert.equal(h.notices.length, notices);
    Reflect.apply(Reflect.get(owner, 'report'), owner, ['call', 'failure']); await turn();
    assert.equal(health[1]!.snapshot().errors, 1, 'the same live native owner resolves the replacement provider at report time');
    assert.equal(health[1]!.snapshot().active, 1);
    assert.equal(h.notices.length, notices + 1); assert.equal(h.counts.constructed, 0);
    assertNativeRendererCold(tool, 'call', 'reporter lifetime control');
  } finally { RuntimeHealth.prototype.sink = healthSink; await h.stop(); }
});

test('retaining a native reporter provider does not retain an abandoned diagnostic session', async () => {
  const healthSink = RuntimeHealth.prototype.sink;
  async function abandonedSession() {
    const h = fixture('tui', false, undefined, { appearanceEnabled: false, loggingEnabled: false });
    let health: WeakRef<RuntimeHealth> | undefined;
    RuntimeHealth.prototype.sink = function (journal) { health = new WeakRef(this); return healthSink.call(this, journal); };
    try {
      await h.ready; await h.start(); await settled();
      const wrapper = Reflect.get(writeOwner(h, 'weak-native-provider', 'const weakControl = 1;'), 'callRendererComponent');
      assert.equal(wrapper instanceof DeferredRenderer, true);
      const provider = Reflect.get(Reflect.get(wrapper, 'owner'), 'reporter') as () => NativeRendererFailureReporter | undefined;
      assert.equal(typeof provider(), 'function');
      assert.ok(health);
      const cleanup = cleanups.indexOf(h.stop);
      assert.ok(cleanup >= 0);
      // Keep the provider, but drop the synthetic host, without retiring its active health.
      cleanups.splice(cleanup, 1);
      return { provider, health };
    } finally { RuntimeHealth.prototype.sink = healthSink; }
  }
  assert.equal(typeof global.gc, 'function');
  const { provider, health } = await abandonedSession();
  for (let i = 0; i < 8; i++) { await turn(); global.gc!(); }
  assert.equal(health.deref() === undefined, true, 'the retained provider cannot keep active health alive');
  // The baseline provider can still return an inert function.
  assert.doesNotThrow(() => provider()?.({}, 'write', 'call', 'failure'));
});

test('entry terminal stop defers cold and changed card preparation until useful return', async () => {
  const preparations: Parameters<NonNullable<TidyUiRuntimeOptions['cardPreparation']>>[0][] = [];
  const h = fixture('tui', false, undefined, undefined, event => preparations.push(event));
  const terminal = { start() {}, stop() {}, write(_data: string) {} };
  Object.assign(h.root, { terminal, terminalColorSchemeNotificationsEnabled: false, queryTerminalColors: async () => ({}) });
  const counts = () => ({ updated: preparations.filter(event => event.phase === 'updated').length,
    prepared: preparations.filter(event => event.phase === 'prepared').length });
  try {
    await h.ready; await h.start();
    const existing = writeOwner(h, 'terminal-stop-existing', 'const before_stop = 1;');
    existing.setArgsComplete(); completeLiveWrite(h, existing);
    h.root.render(120); await settled();
    assert.ok(counts().updated > 0 && counts().prepared > 0, 'the active SDK component positively controls real card preparation');

    terminal.stop(); await settled();
    const stopped = counts(), acquisitions = { shared: h.counts.shared, owned: h.counts.owned };
    const cold = writeOwner(h, 'terminal-stop-cold', 'const cold_after_stop = 2;');
    cold.setArgsComplete(); completeLiveWrite(h, cold);
    existing.updateArgs({ path: 'terminal-stop-existing.ts', content: 'const latest_after_stop = 3;' });
    await settled();
    assert.deepEqual(counts(), stopped, 'SDK updates while stopped cannot admit, prepare or publish card replacements');
    assert.deepEqual({ shared: h.counts.shared, owned: h.counts.owned }, acquisitions, 'stopped updates cannot reacquire the provider');

    terminal.start(); h.root.render(120); await settled();
    const rows = plainRows(h.root.render(120));
    assert.match(rows, /cold_after_stop/u, 'normal useful return prepares the new component');
    assert.match(rows, /latest_after_stop/u, 'normal useful return observes the latest changed input');
    assert.doesNotMatch(rows, /before_stop/u, 'the changed component cannot revive stale source');
    assert.ok(counts().updated > stopped.updated && counts().prepared > stopped.prepared);
  } finally { await h.stop(); }
});

test('entry terminal binding keeps syntax suspension active with local colors Off and detaches on shutdown', async () => {
  const { TerminalColors } = await import('../../../../src/host/terminal/terminal-colors.ts');
  const syntaxStop = SyntaxRuntime.prototype.suspend, syntaxStart = SyntaxRuntime.prototype.resume;
  const colorStop = TerminalColors.prototype.suspend, colorStart = TerminalColors.prototype.resume;
  const events: string[] = [], packets: string[] = [];
  const terminal = { start() { events.push('native-start'); }, stop() { events.push('native-stop'); }, write(data: string) { packets.push(data); } };
  const h = fixture();
  Object.assign(h.root, { terminal, terminalColorSchemeNotificationsEnabled: false, queryTerminalColors: async () => ({}) });
  SyntaxRuntime.prototype.suspend = function() { events.push('syntax-stop'); return syntaxStop.call(this); };
  SyntaxRuntime.prototype.resume = function() { events.push('syntax-start'); return syntaxStart.call(this); };
  TerminalColors.prototype.suspend = function() { events.push('colors-stop'); return colorStop.call(this); };
  TerminalColors.prototype.resume = function() { events.push('colors-start'); return colorStart.call(this); };
  const nativeStart = terminal.start, nativeStop = terminal.stop;
  try {
    await h.start(); await settled();
    assert.equal(h.counts.constructed, 1, 'the real default factory acquires its syntax lifetime even with default-Off colors');
    assert.equal(terminal.stop !== nativeStop && terminal.start !== nativeStart, true, 'public terminal methods actually receive the shared binding');
    const providers = { shared: h.counts.shared, owned: h.counts.owned };
    assert.equal(providers.shared + providers.owned > 0, true, 'active presentation supplies a positive provider-acquisition control');
    await h.start(); await settled();
    assert.equal(h.counts.constructed, 1, 'same-session presentation startup reuses the existing binding');
    terminal.stop(); terminal.start();
    assert.deepEqual(events, ['syntax-stop', 'colors-stop', 'native-stop', 'native-start', 'syntax-start', 'colors-start']);
    await settled();
    assert.equal(packets.length, 0, 'local Off cannot apply or reset never-owned terminal channels');
    assert.deepEqual({ shared: h.counts.shared, owned: h.counts.owned }, providers, 'same-session reuse and idle terminal handoff do not acquire another provider');
    await h.stop();
    assert.equal(terminal.start === nativeStart && terminal.stop === nativeStop, true, 'shutdown restores the native terminal descriptors');
    events.length = 0; terminal.stop(); terminal.start();
    assert.deepEqual(events, ['native-stop', 'native-start']);
  } finally {
    SyntaxRuntime.prototype.suspend = syntaxStop; SyntaxRuntime.prototype.resume = syntaxStart;
    TerminalColors.prototype.suspend = colorStop; TerminalColors.prototype.resume = colorStart;
  }
});

test('entry admits a popup after shutdown but keeps persistent, appearance and reapply actions retired until restart', async () => {
  const h = fixture(), widget = h.ctx.ui.setWidget;
  let installations = 0;
  h.ctx.ui.setWidget = (name, content, options) => {
    if (typeof content === 'function') installations++;
    return Reflect.apply(widget, h.ctx.ui, [name, content, options]);
  };
  await h.start(); await settled(); await h.stop();
  const before = { ...h.counts }, notices = [...h.notices], installed = installations;
  await withMenu(h.command, h.ctx, async menu => {
    assert.match(menu.text(), /Tidy UI appearance\s+On/u, 'the retired-generation command still mounts the real popup');
    await menu.select('Set terminal colors from Pi theme');
    assert.match(menu.text(), /This settings action belongs to a closed runtime\./u);
    assert.match(menu.text(), /Set terminal colors from Pi theme\s+Off/u);
    await menu.select('Tidy UI appearance');
    assert.match(menu.text(), /This settings action belongs to a closed runtime\./u);
    assert.match(menu.text(), /Tidy UI appearance\s+On/u, 'retired local actions cannot change the local choice');
    await menu.select('Status & troubleshooting'); await menu.select('Reapply Tidy UI appearance');
    assert.match(menu.text(), /This settings action belongs to a closed runtime\./u);
  });
  await settled();
  assert.deepEqual(h.counts, before); assert.deepEqual(h.notices, notices); assert.equal(installations, installed);
  await h.start({ type: 'session_start', reason: 'resume' }); await settled();
  assert.equal(h.counts.constructed, before.constructed + 1, 'a genuine new start still installs a fresh runtime');
  assert.equal(installations > installed, true);
});

test('entry pre-start persistent switch uses the initial live signal and shutdown retires that same signal', async () => {
  const writes: { patch: SettingsPatch; signal?: AbortSignal }[] = [];
  const h = fixture('tui', false, {
    async load() { return { ok: true, themePreference: { kind: 'pi', variant: 'dark' } }; },
    async update(patch, options) { writes.push({ patch: structuredClone(patch), signal: options?.signal }); return { ok: true }; },
  });
  await h.ready;
  await withMenu(h.command, h.ctx, async menu => {
    await menu.select('Status & troubleshooting'); await menu.select('Use Occipital highlighting');
    assert.match(menu.text(), /Use Occipital highlighting\s+Off/u);
    assert.doesNotMatch(menu.text(), /closed runtime/u);
  });
  assert.deepEqual(writes.map(write => write.patch), [{ nativeHighlightingEnabled: false }]);
  assert.equal(writes[0]!.signal?.aborted, false, 'generation zero has a real live switch-save signal');
  assert.equal(h.counts.constructed, 0); assert.equal(h.counts.shared, 0); assert.equal(h.counts.owned, 0);
  await h.stop(); assert.equal(writes[0]!.signal?.aborted, true);
  const notices = [...h.notices];
  await withMenu(h.command, h.ctx, async menu => {
    await menu.select('Status & troubleshooting'); await menu.select('Use Occipital highlighting');
    assert.match(menu.text(), /This settings action belongs to a closed runtime\./u);
    assert.match(menu.text(), /Use Occipital highlighting\s+Off/u);
  });
  assert.equal(writes.length, 1); assert.equal(h.counts.constructed, 0); assert.deepEqual(h.notices, notices);
});

test('entry terminal stop defers streamed Bash input and output preparation until useful return', async () => {
  const preparations: Parameters<NonNullable<TidyUiRuntimeOptions['cardPreparation']>>[0][] = [];
  const h = fixture('tui', false, undefined, undefined, event => preparations.push(event));
  const terminal = { start() {}, stop() {}, write(_data: string) {} };
  Object.assign(h.root, { terminal, terminalColorSchemeNotificationsEnabled: false, queryTerminalColors: async () => ({}) });
  const make = (id: string, output: string) => {
    const owner = new ToolExecutionComponent('bash', id, { command: `printf '${id}'` }, undefined, undefined,
      h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(owner); owner.setArgsComplete();
    owner.updateResult({ content: [{ type: 'text', text: output }], isError: false }, true);
    owner.setExpanded(true); return owner;
  };
  const counts = () => ({ updated: preparations.filter(event => event.phase === 'updated').length,
    prepared: preparations.filter(event => event.phase === 'prepared').length });
  try {
    await h.ready; await h.start();
    const existing = make('stream-before-stop', 'BASH_BEFORE_STOP');
    h.root.render(120); await settled();
    assert.match(plainRows(h.root.render(120)), /BASH_BEFORE_STOP/u);
    assert.ok(counts().updated > 0 && counts().prepared > 0, 'active Bash genuinely reaches the preparation owner');
    terminal.stop(); await settled();
    const stopped = counts();
    make('stream-while-stopped', 'BASH_COLD_WHILE_STOPPED');
    existing.updateArgs({ command: "printf 'BASH_LATEST_COMMAND'" });
    existing.updateResult({ content: [{ type: 'text', text: 'BASH_LATEST_OUTPUT' }], isError: false }, true);
    await settled();
    assert.deepEqual(counts(), stopped, 'stopped Bash updates cannot admit input, output or replacement preparation');
    terminal.start(); h.root.render(120); await settled();
    const rows = plainRows(h.root.render(120));
    assert.match(rows, /BASH_COLD_WHILE_STOPPED/u); assert.match(rows, /BASH_LATEST_COMMAND/u); assert.match(rows, /BASH_LATEST_OUTPUT/u);
    assert.doesNotMatch(rows, /BASH_BEFORE_STOP/u);
    assert.ok(counts().updated > stopped.updated && counts().prepared > stopped.prepared);
  } finally { await h.stop(); }
});

for (const update of ['partial', 'final', 'unchanged', 'cloned-args', 'description'] as const) {
  test(`entry SDK resume restores ${update} Bash rows without a test-driven second frame`, async t => {
    const attach = SyntaxRuntime.prototype.attach;
    let runtime: SyntaxRuntime | undefined;
    t.mock.method(SyntaxRuntime.prototype, 'attach', function (this: SyntaxRuntime, ...args: Parameters<typeof attach>) {
      runtime = this;
      return attach.apply(this, args);
    });
    const noop = () => {};
    const old = 'BASH_OUTPUT_BEFORE_PAUSE', latest = 'BASH_OUTPUT_DURING_PAUSE';
    const writes: string[] = [];
    const terminal: Terminal = { columns: 100, rows: 40, kittyProtocolActive: false,
      start: noop, stop: noop, drainInput: async () => {}, write: data => { writes.push(data); }, moveBy: noop,
      hideCursor: noop, showCursor: noop, clearLine: noop, clearFromCursor: noop, clearScreen: noop,
      setTitle: noop, setProgress: noop, ...{ setProgramStatus: noop } };
    const frames: { rows: string; output: string }[] = [];
    const progress = renderProgress();
    let drawing = false;
    const root = new class extends TuiMainScreen {
      protected override doRender() {
        const start = writes.length;
        drawing = true;
        try {
          super.doRender();
          frames.push({ rows: plainRows(this.captureRenderState().previousLines), output: writes.slice(start).join('') });
          progress.notify();
        } finally { drawing = false; }
      }
    }(terminal, false);
    root.queryTerminalColors = async () => ({});
    const preparations: { phase: string; drawing: boolean }[] = [];
    const themePreference = { kind: 'pi', variant: 'dark' } as const;
    const h = fixture('tui', false, {
      async load() { return { ok: true, nativeHighlightingEnabled: false, terminalColorsEnabled: false, themePreference }; },
      async update() { throw Error('unexpected settings write'); },
    }, undefined, event => { preparations.push({ phase: event.phase, drawing }); progress.notify(); }, themePreference, root);
    const drain = async (expected: number) => {
      await progress.until(() => frames.length >= expected);
      assert.ok(runtime);
      // A frame ends before the host processes setImmediate work queued by drawing.
      // Cross that boundary, then join the actual preparation and any requested frame.
      await turn();
      assert.equal(await awaitFixture(runtime.sourceLifecycle.whenSettled()), true);
      await progress.until(() => !Reflect.get(root, 'renderRequested'));
    };
    try {
      await h.ready; await h.start(); root.start();
      const previousDescription = 'BASH_DESCRIPTION_BEFORE_PAUSE';
      let args = { command: 'echo unchanged-command', ...(update === 'description' ? { description: previousDescription } : {}) };
      const bash = new ToolExecutionComponent('bash', 'resume-frame', args, undefined, undefined, root, '/tmp');
      const result = (text: string) => ({ content: [{ type: 'text' as const, text }], isError: false });
      root.addChild(bash); bash.setArgsComplete(); bash.setExpanded(true);
      bash.updateResult(result(old), true);
      root.requestRender(true); await drain(1);
      assert.match(frames.at(-1)!.rows, new RegExp(`┃ ${old}`, 'u'));
      if (update === 'description') assert.ok(frames.at(-1)!.rows.includes(previousDescription));
      assert.ok(preparations.some(event => event.phase === 'prepared'), 'the initial frame is prepared');
      const before = preparations.length, resumeIndex = frames.length;
      root.stop();
      if (update === 'partial' || update === 'final') bash.updateResult(result(latest), update === 'partial');
      if (update === 'cloned-args') args = { ...args };
      if (update === 'description') args = { ...args, description: latest };
      // A streamed tool block can keep its arguments or get an equal-valued record.
      bash.updateArgs(args); root.requestRender();
      // Neither an identical argument notification nor repaint invalidation changes or supersedes Bash input.
      root.invalidate();
      await settled();
      assert.equal(frames.length, resumeIndex);
      assert.equal(preparations.length, before, 'stopped SDK updates start no preparation');

      root.start(); root.requestRender(true);
      await drain(resumeIndex + (update === 'unchanged' || update === 'cloned-args' ? 1 : 2));
      const resumed = frames.slice(resumeIndex);
      assert.ok(resumed.length > 0);
      if (update === 'unchanged' || update === 'cloned-args') {
        assert.equal(resumed[0]!.output.includes(old), true, 'unchanged paid rows are immediately visible');
        assert.equal(preparations.length, before, 'unchanged resume performs no preparation');
        assert.equal(resumed.length, 1, 'unchanged resume requires no replacement frame');
        return;
      }
      assert.deepEqual(preparations.slice(before).filter(event => event.phase === 'updated').map(event => event.drawing), [false],
        'the updated output was accepted exactly once outside rendering');
      const end = resumed.at(-1)!;
      assert.equal(resumed.some(frame => frame.output.includes(latest)) && end.rows.includes(latest), true,
        'Pi writes the new result without input or a test-driven second frame');
      const obsolete = update === 'description' ? previousDescription : old;
      assert.ok(resumed.every(frame => !frame.rows.includes(obsolete)), 'no return frame presents stale full rows');
      if (update === 'description') assert.ok(end.rows.includes(old), 'the output survives a change to the description');
      assert.match(resumed[0]!.rows, /bash.*unchanged-command/u, 'first frame uses the existing compact summary');
      assert.doesNotMatch(resumed[0]!.rows, /┃/u);
      assert.equal(resumed.length, 2, 'the accepted result schedules exactly one replacement frame');
    } finally { root.stop(); await h.stop(); }
  });
}

for (const coldPhase of ['pending', 'error'] as const) {
  test(`entry terminal stop defers ${coldPhase} file details and changed errors until useful return`, async () => {
    const h = fixture(), terminal = { start() {}, stop() {}, write(_data: string) {} };
    Object.assign(h.root, { terminal, terminalColorSchemeNotificationsEnabled: false, queryTerminalColors: async () => ({}) });
    const prepare = FileDetails.prototype.prepare; let calls = 0;
    FileDetails.prototype.prepare = function (...args) { calls++; return Reflect.apply(prepare, this, args); };
    try {
      await h.ready; await h.start();
      const existing = readOwner(h, `detail-before-stop-${coldPhase}`);
      existing.setArgsComplete(); existing.updateResult({ content: [{ type: 'text', text: 'DETAIL_BEFORE_STOP' }], isError: true }, false);
      existing.setExpanded(true); h.root.render(120); await settled();
      assert.match(plainRows(h.root.render(120)), /DETAIL_BEFORE_STOP/u);
      assert.ok(calls > 0, 'the real detail owner prepared the active error');
      terminal.stop(); await settled();
      const stopped = calls, cold = readOwner(h, `detail-cold-${coldPhase}`);
      cold.setArgsComplete();
      if (coldPhase === 'error') cold.updateResult({ content: [{ type: 'text', text: 'DETAIL_COLD_ERROR' }], isError: true }, false);
      cold.setExpanded(true);
      existing.updateResult({ content: [{ type: 'text', text: 'DETAIL_LATEST_ERROR' }], isError: true }, false);
      await settled();
      assert.equal(calls, stopped, 'stopped pending/error lifecycle updates cannot build or replace file details');
      terminal.start(); h.root.render(120); await settled();
      const rows = plainRows(h.root.render(120));
      assert.match(rows, /DETAIL_LATEST_ERROR/u); assert.doesNotMatch(rows, /DETAIL_BEFORE_STOP/u);
      assert.match(rows, coldPhase === 'error' ? /DETAIL_COLD_ERROR/u : /Waiting for file content\./u);
      assert.ok(calls > stopped, 'useful return prepares current details without waiting for native availability');
    } finally { FileDetails.prototype.prepare = prepare; await h.stop(); }
  });
}

test('entry terminal stop withdraws an already queued cold preparation and return reads latest SDK data', async () => {
  const preparations: Parameters<NonNullable<TidyUiRuntimeOptions['cardPreparation']>>[0][] = [];
  const h = fixture('tui', false, undefined, undefined, event => preparations.push(event));
  const terminal = { start() {}, stop() {}, write(_data: string) {} };
  Object.assign(h.root, { terminal, terminalColorSchemeNotificationsEnabled: false, queryTerminalColors: async () => ({}) });
  try {
    await h.ready; await h.start();
    const stock = createReadToolDefinition('/tmp');
    const foreign = { ...stock, renderShell: 'self' as const,
      renderCall: () => new Text('foreign read call'), renderResult: () => new Text('foreign read result') };
    const owner = new ToolExecutionComponent('read', 'queued-before-terminal-stop', { path: 'queued-before-stop.ts' }, undefined,
      foreign, h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
    h.root.addChild(owner); owner.setArgsComplete();
    owner.updateResult({ content: [{ type: 'text', text: 'QUEUED_OLD_BODY' }], isError: false }, false); owner.setExpanded(true);
    const rows = plainRows(owner.render(100));
    assert.doesNotMatch(rows, /QUEUED_OLD_BODY/u);
    assert.equal(preparations.length, 0, 'cold visibility only queues work; preparation has not executed on the render stack');
    terminal.stop(); await settled();
    assert.equal(preparations.length, 0, 'the queued callback cannot prepare after terminal stop');
    owner.updateResult({ content: [{ type: 'text', text: 'QUEUED_LATEST_BODY' }], isError: false }, false);
    await settled(); assert.equal(preparations.length, 0, 'inactive updates do not revive the queued work');
    terminal.start(); h.root.render(120); await settled();
    const recovered = plainRows(owner.render(100));
    assert.match(recovered, /QUEUED_LATEST_BODY/u); assert.doesNotMatch(recovered, /QUEUED_OLD_BODY/u);
    assert.ok(preparations.some(event => event.phase === 'prepared'), 'the ordinary useful frame eventually prepares the latest result');
  } finally { await h.stop(); }
});

for (const kind of ['toolcall_start', 'toolcall_delta', 'toolcall_end']) {
  test(`entry stopped cold Bash keeps public live identity through abandonment (${kind})`, async t => {
    const h = fixture(), terminal = { start() {}, stop() {}, write(_data: string) {} };
    Object.assign(h.root, { terminal, terminalColorSchemeNotificationsEnabled: false, queryTerminalColors: async () => ({}) });
    const liveText = ": 'stopped-live", restoredText = ": 'restored-static";
    let livePreparations = 0, liveObservations = 0, livePi = 0, restoredPreparations = 0, restoredPi = 0;
    let restoredComplete = false;
    const prepare = CardSources.prototype.prepare, observe = SourceExecution.prototype.observe, classify = PiFallbackCoordinator.prototype.classify;
    t.mock.method(CardSources.prototype, 'prepare', function(this: CardSources<object>, ticket: Parameters<CardSources<object>['prepare']>[0]) {
      const state = Reflect.get(ticket, 'state') as WeakRef<{ input?: CardDisplayInput }>;
      const input = state.deref()?.input;
      if (input?.kind === 'bash') {
        if (input.reader.command() === liveText) livePreparations++;
        if (input.reader.command() === restoredText) { restoredPreparations++; restoredComplete = input.complete; }
      }
      return prepare.call(this, ticket);
    });
    t.mock.method(SourceExecution.prototype, 'observe', function(this: SourceExecution, input: Parameters<SourceExecution['observe']>[0]) {
      if (input.text === liveText) liveObservations++;
      return observe.call(this, input);
    });
    t.mock.method(PiFallbackCoordinator.prototype, 'classify', function(this: PiFallbackCoordinator,
      request: Parameters<PiFallbackCoordinator['classify']>[0], classifier: Parameters<PiFallbackCoordinator['classify']>[1]) {
      if (request.text === liveText) livePi++;
      if (request.text === restoredText) restoredPi++;
      return classify.call(this, request, classifier);
    });
    const tool = (text: string) => {
      const owner = new ToolExecutionComponent('bash', `stopped-${kind}`, { command: text }, undefined, undefined,
        h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
      h.root.addChild(owner); return owner;
    };
    const abort = (owner: ToolExecutionComponent) => owner.updateResult({ content: [{ type: 'text', text: 'Operation aborted' }], isError: true }, false);
    try {
      await h.ready; await h.start(); await settled(); terminal.stop(); await settled();
      const message = { role: 'assistant', content: [{ type: 'toolCall', id: `stopped-${kind}`, name: 'bash', arguments: { command: liveText } }] };
      await h.events.get('message_start')!({ type: 'message_start', message }, h.ctx);
      await h.events.get('message_update')!({ type: 'message_update', message,
        assistantMessageEvent: { type: kind, contentIndex: 0, partial: message } }, h.ctx);
      const live = tool(liveText); abort(live);
      await h.events.get('message_end')!({ type: 'message_end', message: { role: 'assistant', stopReason: 'aborted' } }, h.ctx);
      await h.events.get('agent_end')!({ type: 'agent_end' }, h.ctx);
      h.root.render(80); await settled();
      assert.equal(livePreparations, 0); assert.equal(liveObservations, 0); assert.equal(livePi, 0);
      terminal.start(); h.root.render(80); await settled();
      for (let index = 0; index < 20; index++) h.root.render(80);
      await settled();
      assert.equal(livePreparations, 0, 'clearing the public ID set before return cannot turn an abandoned live call into static restoration');
      assert.equal(liveObservations, 0); assert.equal(livePi, 0);
      assert.equal(Reflect.get(live, 'argsComplete'), false); assert.equal(Reflect.get(live, 'executionStarted'), false);
      h.root.removeChild(live);
      const restored = tool(restoredText); abort(restored); h.root.render(80); await settled();
      assert.equal(restoredPreparations, 1, 'a new owner with the released ID still receives one finite static preparation');
      assert.equal(restoredComplete, true); assert.equal(restoredPi, 0, 'Bash never invokes the Pi classifier');
      assert.equal(Reflect.get(restored, 'argsComplete'), false); assert.equal(Reflect.get(restored, 'executionStarted'), false);
      for (let index = 0; index < 20; index++) h.root.render(80);
      await settled(); assert.equal(restoredPreparations, 1); assert.equal(restoredPi, 0);
    } finally { await h.stop(); }
  });
}

for (const kind of ['bash', 'write'] as const) {
  test(`entry terminal stop retains ready ${kind} rows without enabling new geometry`, async t => {
    const preparations: Parameters<NonNullable<TidyUiRuntimeOptions['cardPreparation']>>[0][] = [];
    const h = fixture('tui', false, undefined, undefined, event => preparations.push(event));
    const terminal = { start() {}, stop() {}, write(_data: string) {} };
    Object.assign(h.root, { terminal, terminalColorSchemeNotificationsEnabled: false, queryTerminalColors: async () => ({}) });
    const grant = SourceExecution.prototype.grantGeometry;
    let grants = 0;
    t.mock.method(SourceExecution.prototype, 'grantGeometry', function(this: SourceExecution, ...args: Parameters<SourceExecution['grantGeometry']>) {
      grants++; return grant.apply(this, args);
    });
    try {
      await h.ready; await h.start();
      const owner = kind === 'write' ? writeOwner(h, 'ready-stop-write', writeSource('READY_STOP_WRITE'))
        : new ToolExecutionComponent('bash', 'ready-stop-bash', { command: "printf 'READY_STOP_BASH'" }, undefined, undefined,
          h.root as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], '/tmp');
      if (kind === 'bash') {
        h.root.addChild(owner); owner.setArgsComplete(); owner.markExecutionStarted();
        owner.updateResult({ content: [{ type: 'text', text: 'READY_STOP_OUTPUT' }], isError: false }, false);
      } else completeLiveFile(h, owner);
      owner.setExpanded(true); h.root.render(100); await settled();
      const ready = owner.render(100);
      assert.match(plainRows(ready), kind === 'bash' ? /READY_STOP_BASH/u : /READY_STOP_WRITE_row_0/u);
      assert.ok(grants > 0, 'the active owner has genuinely funded its prepared geometry');
      assert.ok(preparations.some(event => event.phase === 'prepared'));
      const prepare = PreparedLayoutPresenter.prototype.prepare, capture = ToolProducerPresenter.prototype.capture;
      const classify = ToolProducerPresenter.prototype.kind;
      let visiting = false, visits = 0, snapshots = 0, classifications = 0;
      t.mock.method(PreparedLayoutPresenter.prototype, 'prepare', function(this: PreparedLayoutPresenter<object>, ...args: Parameters<typeof prepare>) {
        visiting = true;
        try { const result = prepare.apply(this, args); if (result) visits++; return result; }
        finally { visiting = false; }
      });
      t.mock.method(ToolProducerPresenter.prototype, 'capture', function(this: ToolProducerPresenter<object>, node: object) {
        if (visiting) snapshots++;
        return capture.call(this, node);
      });
      t.mock.method(ToolProducerPresenter.prototype, 'kind', function(this: ToolProducerPresenter<object>, ...args: Parameters<typeof classify>) {
        if (visiting) classifications++;
        return classify.apply(this, args);
      });
      const put = RenderCache.prototype.put, funding = SourceExecution.prototype.geometryFunding;
      const miss: (['fund', number] | ['store', Parameters<typeof put>[2]])[] = [];
      t.mock.method(SourceExecution.prototype, 'geometryFunding', function(this: SourceExecution) {
        if (visiting) miss.push(['fund', classifications]);
        return funding.call(this);
      });
      t.mock.method(RenderCache.prototype, 'put', function(this: RenderCache, ...args: Parameters<typeof put>) {
        const entry = put.apply(this, args);
        if (visiting) miss.push(['store', args[2]]);
        return entry;
      });
      const warmGrants = grants;
      assert.deepEqual(owner.render(100), ready, 'the ready rows already satisfy an ordinary warm frame');
      assert.ok(visits > 0, 'the prepared presenter actually supplied the warm layout');
      assert.equal(grants, warmGrants, 'returning the retained layout needs no new geometry');
      assert.deepEqual([snapshots, classifications], [0, 0], 'paid-layout reuse does not recapture or classify the tool call');
      assert.deepEqual(miss, []);
      owner.render(96);
      assert.deepEqual(miss, [['fund', 1], ['store', kind]], 'a real width miss funds and accounts the classified layout');
      assert.deepEqual(owner.render(100), ready);
      terminal.stop(); await settled();
      const stopped = { grants, preparations: preparations.length };
      assert.deepEqual(owner.render(100), ready, 'a stopped owner borrows its paid current rows rather than a native or limitation fallback');
      assert.deepEqual({ grants, preparations: preparations.length }, stopped, 'retained rows require no new geometry or preparation');
      owner.render(90);
      assert.deepEqual({ grants, preparations: preparations.length }, stopped, 'a different width cannot fund new geometry while work is stopped');
      terminal.start(); h.root.render(90); await settled();
      const resumed = owner.render(90);
      assert.match(plainRows(resumed), kind === 'bash' ? /READY_STOP_BASH/u : /READY_STOP_WRITE_row_0/u);
      assert.ok(grants > stopped.grants, 'ordinary active rendering may reflow at the new width again');
    } finally { await h.stop(); }
  });
}
