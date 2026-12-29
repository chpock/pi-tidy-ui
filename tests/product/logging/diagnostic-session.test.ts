import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { SessionDiagnostics, debugLoggingDiagnostics } from '../../../src/application/diagnostic-session.ts';
import { diagnose, reportRuntime, type DiagnosticSink } from '../../../src/diagnostics/diagnostics.ts';
import { SessionLogging } from '../../../src/diagnostics/session-logging.ts';

function context(session = 'diagnostic-session') {
  const notices: { message: string; level: string }[] = [];
  const ctx = { hasUI: true, mode: 'tui', cwd: '/example', sessionManager: {
    getSessionId: () => session, getSessionFile: () => `/example/${session}.jsonl`,
  }, ui: { theme: { name: 'dark' }, notify(message: string, level: string) { notices.push({ message, level }); } } } as unknown as ExtensionContext;
  return { ctx, notices };
}

function selectedWriter(t: TestContext, binding: SessionDiagnostics): SessionLogging {
  const status = SessionLogging.prototype.status;
  let writer: SessionLogging | undefined;
  const observer = t.mock.method(SessionLogging.prototype, 'status', function (this: SessionLogging) {
    writer = this; return status.call(this);
  });
  try { binding.journalStatus(); }
  finally { observer.mock.restore(); }
  assert.ok(writer);
  return writer;
}

async function release(binding: SessionDiagnostics) {
  binding.retireHealth();
  try { await binding.closeJournal('quit'); }
  finally { binding.releaseJournal(); binding.release(); }
}

test('diagnostic binding keeps health without journals, reuses same-session sinks and can restart after release', async () => {
  const binding = new SessionDiagnostics(false), first = context(), current = context();
  first.ctx.sessionManager.getSessionFile = () => { throw Error('Disabled journal must not request file metadata'); };
  try {
    assert.equal(binding.liveSink(), undefined);
    binding.begin(first.ctx, 'startup', true);
    const original = binding.sink;
    assert.equal(typeof original?.runtime, 'function');
    assert.equal(binding.liveSink() === original, true);
    assert.equal(binding.journalStatus(), undefined); assert.equal(binding.journalSink, undefined);
    binding.begin(current.ctx, 'resume', false);
    assert.equal(binding.liveSink() === original, true);
    assert.equal(binding.sink === original, true);
    const scope = {};
    reportRuntime(original, { kind: 'failure', scope, operation: 'context-refresh', area: 'appearance', code: 'observer_control' });
    await turn();
    assert.equal(first.notices.length, 0); assert.equal(current.notices.length, 1);
    assert.equal(binding.healthSnapshot()!.errors, 1); assert.equal(binding.healthSnapshot()!.active, 1);
    binding.retireHealth(); assert.equal(binding.healthSnapshot()!.active, 0);
    assert.equal(binding.liveSink(), undefined);
    assert.equal(binding.sink === original, true);
    binding.begin(current.ctx, 'resume', false);
    assert.equal(binding.liveSink() === original, true, 'same-ID begin reopens live selection without recreating health');
    reportRuntime(binding.liveSink(), { kind: 'failure', scope, operation: 'after-retire', area: 'appearance', code: 'observer_control' });
    assert.equal(binding.healthSnapshot()!.errors, 1, 'same-ID begin does not revive retired health');
    binding.retireHealth();
    assert.equal(binding.closeJournal('reload'), undefined);
    binding.releaseJournal(); binding.release();
    assert.equal(binding.sink, undefined); assert.equal(binding.liveSink(), undefined); assert.equal(binding.healthSnapshot(), undefined);
    reportRuntime(original, { kind: 'failure', scope, operation: 'retired-context', area: 'appearance', code: 'observer_control' });
    await turn(); assert.equal(current.notices.length, 1);
    binding.begin(current.ctx, 'startup', true);
    assert.equal(binding.sink === original, false); assert.equal(binding.healthSnapshot()!.errors, 0);
    assert.equal(binding.liveSink() === binding.sink, true);
  } finally { await release(binding); }
});

test('capture off creates a disabled run without filesystem work and same-session begin never replaces or enables it', async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'tidy-observer-disabled-')), unused = join(root, 'not-created');
  const binding = new SessionDiagnostics({ root: unused }), { ctx } = context();
  try {
    binding.begin(ctx, 'startup', false);
    const journal = selectedWriter(t, binding); await journal.ready();
    const originalSink = binding.journalSink, original = binding.journalStatus()!, live = binding.liveSink();
    assert.equal(typeof live, 'function');
    diagnose(binding.sink, 'INFO', 'runtime', 'Disabled capture sentinel'); await journal.flush();
    binding.begin(ctx, 'resume', true);
    assert.equal(binding.liveSink() === live, true);
    assert.equal(binding.journalSink === originalSink, true);
    assert.equal(selectedWriter(t, binding) === journal, true);
    const status = binding.journalStatus()!;
    assert.equal(status.run, original.run);
    assert.equal(status.capture, false); assert.equal(status.records, 0); assert.equal(status.writes, 0);
    assert.equal(status.scans, 0); assert.equal(status.timer, false);
    assert.equal(debugLoggingDiagnostics()!.run, original.run);
    await release(binding);
    const closed = debugLoggingDiagnostics();
    assert.equal(closed?.run, journal.status().run, 'debug status stays weakly attached to the outgoing run');
    assert.equal(closed?.state, 'closed');
    await assert.rejects(fs.stat(unused), { code: 'ENOENT' });
  } finally { await release(binding); await fs.rm(root, { recursive: true, force: true }); }
});

test('journal warning refresh is separate from health context and journal release preserves outgoing records until final release', async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'tidy-observer-contexts-')), health = context(), warning = context();
  let fail = false, faults = 0, finish!: () => void;
  const io = { ...fs, async open(...args: Parameters<typeof fs.open>) {
    const handle = await fs.open(...args), writev = handle.writev.bind(handle);
    handle.writev = async <T extends readonly NodeJS.ArrayBufferView[]>(buffers: T, position?: number) => {
      if (fail) { fail = false; faults++; throw Object.assign(Error('PRIVATE_OBSERVER_DETAIL'), { code: 'ENOSPC' }); }
      return writev(buffers, position);
    };
    return handle;
  } };
  const binding = new SessionDiagnostics({ root, io }), close = SessionLogging.prototype.close;
  let pending: Promise<void> | undefined;
  try {
    binding.begin(health.ctx, 'startup', true);
    const journal = selectedWriter(t, binding), sink = binding.sink, scope = {};
    await journal.ready(); binding.refreshJournalContext(warning.ctx);
    reportRuntime(sink, { kind: 'failure', scope, operation: 'separate-contexts', area: 'appearance', code: 'observer_control' });
    await turn();
    assert.deepEqual(health.notices.map(item => item.level), ['error']); assert.equal(warning.notices.length, 0);
    fail = true; diagnose(sink, 'INFO', 'runtime', 'Fault control sentinel'); await journal.flush();
    assert.equal(faults, 1); assert.equal(journal.status().state, 'failed');
    assert.deepEqual(warning.notices.map(item => item.level), ['warning']); assert.equal(health.notices.length, 1);
    await journal.setEnabled(true);
    const held = new Promise<void>(resolve => { finish = resolve; });
    pending = held.then(() => close.call(journal, 'reload'));
    SessionLogging.prototype.close = function (reason) { return this === journal ? pending! : close.call(this, reason); };
    binding.retireHealth();
    assert.equal(binding.closeJournal('reload') === pending, true, 'close returns the existing writer Promise without an extra continuation');
    binding.releaseJournal();
    assert.equal(binding.journalSink, undefined); assert.equal(binding.journalStatus(), undefined);
    diagnose(sink, 'INFO', 'runtime', 'Outgoing record after journal-reference release'); await journal.flush();
    const records = journal.status().records;
    binding.release();
    diagnose(sink, 'INFO', 'runtime', 'Retired record after final observation release'); await journal.flush();
    assert.equal(journal.status().records, records);
    finish(); await pending;
    const body = await fs.readFile(journal.status().path, 'utf8');
    assert.match(body, /Outgoing record after journal-reference release/u);
    assert.doesNotMatch(body, /Retired record after final observation release|PRIVATE_OBSERVER_DETAIL/u);
  } finally {
    finish?.();
    try { await pending; }
    finally {
      SessionLogging.prototype.close = close;
      try { await release(binding); }
      finally { await fs.rm(root, { recursive: true, force: true }); }
    }
  }
});

test('retry completes as inactive when shutdown releases its writer during initialization', { timeout: 8000 }, async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'tidy-observer-retry-release-'));
  let entered!: () => void, resume!: () => void;
  const entering = new Promise<void>(resolve => { entered = resolve; });
  const held = new Promise<void>(resolve => { resume = resolve; });
  let failOpen = true, holdMkdir = false, failures = 0;
  const io = { ...fs, async open(...args: Parameters<typeof fs.open>) {
    if (failOpen) { failOpen = false; failures++; throw Object.assign(Error('Controlled write failure'), { code: 'ENOSPC' }); }
    return fs.open(...args);
  } };
  t.mock.method(io, 'mkdir', async (...args: Parameters<typeof fs.mkdir>) => {
    if (!holdMkdir) return fs.mkdir(...args);
    holdMkdir = false; entered(); await held;
    throw Object.assign(Error('Controlled delayed initialization failure'), { code: 'EIO' });
  });
  const binding = new SessionDiagnostics({ root, limits: { closeWaitMs: 100 }, io });
  let retry: ReturnType<SessionDiagnostics['retryJournal']> | undefined;
  try {
    assert.equal(await binding.retryJournal(), 'unavailable');
    binding.begin(context().ctx, 'startup', true);
    const writer = selectedWriter(t, binding);
    await writer.ready();
    assert.equal(failures, 1); assert.equal(binding.journalStatus()?.state, 'failed');
    const status = writer.status;
    let reads = 0;
    t.mock.method(writer, 'status', function (this: SessionLogging) {
      reads++;
      return status.call(this);
    });
    holdMkdir = true;
    retry = binding.retryJournal();
    await Promise.race([entering, retry.then(() => { throw Error('Retry did not enter writer initialization'); })]);
    const beforeLiveRead = reads;
    assert.equal(binding.journalStatus()?.state, 'starting');
    assert.equal(reads, beforeLiveRead + 1, 'the live binding reads this writer');
    await release(binding);
    assert.equal(binding.journalStatus(), undefined);
    const beforeResume = reads;
    resume();
    assert.equal(await retry, 'inactive');
    assert.equal(reads, beforeResume, 'resuming the retry must not read the released writer');
    assert.equal(binding.journalStatus(), undefined);
  } finally {
    resume();
    try { await retry; }
    finally { try { await release(binding); } finally { await fs.rm(root, { recursive: true, force: true }); } }
  }
});

test('snapshot flushes its captured writer even if synchronous recording changes the binding', async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'tidy-observer-synchronous-selection-'));
  const first = context('first'), next = context('next');
  let switchOnRecord = false, captured: SessionLogging | undefined;
  const binding = new SessionDiagnostics({ root, now() {
    if (switchOnRecord) { switchOnRecord = false; binding.begin(next.ctx, 'switch', true); }
    return Date.UTC(2026, 11, 1);
  } });
  try {
    binding.begin(first.ctx, 'startup', true);
    captured = selectedWriter(t, binding);
    await captured.ready();
    const flush = SessionLogging.prototype.flush, targets: string[] = [];
    t.mock.method(SessionLogging.prototype, 'flush', function (this: SessionLogging) {
      targets.push(this === captured ? 'captured' : 'other');
      return flush.call(this);
    });
    switchOnRecord = true;
    const result = await binding.writeJournalSnapshot(sink => sink('INFO', 'runtime', 'Snapshot sentinel'), () => true);
    assert.equal(binding.journalStatus()?.session, 'next');
    assert.deepEqual(targets, ['captured']);
    assert.equal(result, 'retired');
  } finally {
    try { await captured?.close('switch'); }
    finally { try { await release(binding); } finally { await fs.rm(root, { recursive: true, force: true }); } }
  }
});
