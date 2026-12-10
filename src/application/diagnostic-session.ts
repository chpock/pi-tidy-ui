import { VERSION, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { createRequire } from 'node:module';
import type { JournalOptions } from '../diagnostics/debug-log.ts';
import type { DiagnosticSink } from '../diagnostics/diagnostics.ts';
import { notify } from '../host/notifications.ts';
import { RuntimeHealth } from '../diagnostics/runtime-health.ts';
import { SessionLogging } from '../diagnostics/session-logging.ts';

const extensionVersion = (createRequire(import.meta.url)('../../package.json') as { version: string }).version;
let loggingDebug: WeakRef<SessionLogging> | undefined;
/** Existing in-memory journal status only, for actual CLI overhead controls. */
export function debugLoggingDiagnostics() { return loggingDebug?.deref()?.status(); }

interface ContextCell { current?: ExtensionContext }
interface DiagnosticContext extends ContextCell { logging?: SessionLogging }
interface DiagnosticSelection {
  readonly session: string;
  readonly context: DiagnosticContext;
  readonly health: RuntimeHealth;
  readonly sink: DiagnosticSink;
  acceptingLiveReports: boolean;
}
type RecordSnapshot = (sink: DiagnosticSink) => void;
function diagnosticCapture(owner: WeakRef<DiagnosticContext>): DiagnosticSink {
  return (level, area, message, fields) => owner.deref()?.logging?.sink(level, area, message, fields);
}
function runtimeNotice(owner: WeakRef<DiagnosticContext>) {
  return (message: string) => { const ctx = owner.deref()?.current; if (ctx?.hasUI) notify(ctx.ui, message, 'error'); };
}
function loggingNotice(owner: WeakRef<ContextCell>) {
  return (message: string) => { const ctx = owner.deref()?.current; if (ctx?.hasUI) notify(ctx.ui, message, 'warning'); };
}

/** Factory-lived selection of session health and optional run-bound journals. */
export class SessionDiagnostics {
  private readonly options: false | Omit<JournalOptions, 'warn' | 'enabled'> | undefined;
  private selected?: DiagnosticSelection;
  private logging?: SessionLogging;
  private loggingContext?: ContextCell;

  constructor(options?: false | Omit<JournalOptions, 'warn' | 'enabled'>) { this.options = options; }
  get sink(): DiagnosticSink | undefined { return this.selected?.sink; }
  liveSink(): DiagnosticSink | undefined {
    const selected = this.selected;
    return selected?.acceptingLiveReports ? selected.sink : undefined;
  }
  get journalSink(): DiagnosticSink | undefined { return this.logging?.sink; }
  healthSnapshot() { return this.selected?.health.snapshot(); }
  journalStatus() { return this.logging?.status(); }
  journalNameChanged(name?: string): void { this.logging?.nameChanged(name); }
  setJournalEnabled(enabled: boolean): Promise<void> | undefined { return this.logging?.setEnabled(enabled); }

  async retryJournal(): Promise<'unavailable' | 'inactive' | 'active'> {
    const log = this.logging;
    if (!log) return 'unavailable';
    await log.setEnabled(true);
    // Retry describes the current binding, which shutdown may already have released.
    return this.logging?.status().state === 'active' ? 'active' : 'inactive';
  }

  recordJournalSnapshot(record: RecordSnapshot): void {
    const log = this.logging;
    if (log?.status().capture) record(log.sink);
  }

  async writeJournalSnapshot(record: RecordSnapshot, current: () => boolean): Promise<'notCapturing' | 'retired' | 'writeFailed' | 'written'> {
    const log = this.logging;
    if (!log) return 'notCapturing';
    const { capture, state } = log.status();
    if (!capture || state !== 'active') return 'notCapturing';
    record(log.sink);
    await log.flush();
    if (!current() || this.logging !== log) return 'retired';
    return log.status().state === 'active' ? 'written' : 'writeFailed';
  }

  begin(ctx: ExtensionContext, reason: string, captureEnabled: boolean): void {
    const identity = ctx.sessionManager.getSessionId();
    const previousSelection = this.selected;
    if (previousSelection?.session !== identity) {
      previousSelection?.health.dispose();
      this.release();
      const context: DiagnosticContext = { current: ctx };
      const owner = new WeakRef(context), health = new RuntimeHealth(runtimeNotice(owner));
      this.selected = { session: identity, context, health, sink: health.sink(diagnosticCapture(owner)), acceptingLiveReports: true };
    } else {
      previousSelection.context.current = ctx;
      previousSelection.acceptingLiveReports = true;
    }
    // Live reports can arrive from supplied clock/I/O callbacks during journal construction.
    if (this.options === false) return;
    const session = ctx.sessionManager.getSessionId();
    if (this.logging?.status().session === session) { if (this.loggingContext) this.loggingContext.current = ctx; return; }
    const previous = this.logging; if (this.loggingContext) this.loggingContext.current = undefined;
    void previous?.close('session switch');
    this.loggingContext = { current: ctx };
    this.logging = new SessionLogging({ session, sessionFile: ctx.sessionManager.getSessionFile(), cwd: ctx.cwd,
      extension: extensionVersion, pi: VERSION, reason, mode: ctx.mode, provider: ctx.model?.provider, theme: ctx.ui.theme.name },
    { ...this.options, enabled: captureEnabled, warn: loggingNotice(new WeakRef(this.loggingContext)) });
    this.selected!.context.logging = this.logging;
    loggingDebug = new WeakRef(this.logging);
  }

  refreshJournalContext(ctx: ExtensionContext): void { if (this.loggingContext) this.loggingContext.current = ctx; }
  retireHealth(): void {
    if (!this.selected) return;
    this.selected.acceptingLiveReports = false;
    this.selected.health.dispose();
  }
  closeJournal(reason: string): Promise<void> | undefined { return this.logging?.close(reason); }
  releaseJournal(): void {
    // Outgoing cleanup still reaches its journal until final observation release.
    this.logging = undefined;
    if (this.loggingContext) this.loggingContext.current = undefined;
    this.loggingContext = undefined;
  }
  release(): void {
    if (this.selected) { this.selected.context.current = undefined; this.selected.context.logging = undefined; }
    this.selected = undefined;
  }
}
