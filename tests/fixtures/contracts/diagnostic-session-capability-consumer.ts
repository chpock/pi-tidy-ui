import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { SessionDiagnostics } from '../../../src/application/diagnostic-session.ts';
import type { DiagnosticSink } from '../../../src/diagnostics/diagnostics.ts';
import type { RuntimeHealthSnapshot } from '../../../src/diagnostics/runtime-health.ts';
import type { SessionLogging } from '../../../src/diagnostics/session-logging.ts';

function consumer(binding: SessionDiagnostics, ctx: ExtensionContext): void {
  const sink: DiagnosticSink | undefined = binding.sink;
  const liveSink: DiagnosticSink | undefined = binding.liveSink();
  const journalSink: DiagnosticSink | undefined = binding.journalSink;
  const journal: ReturnType<SessionLogging['status']> | undefined = binding.journalStatus();
  const health: RuntimeHealthSnapshot | undefined = binding.healthSnapshot();
  binding.refreshJournalContext(ctx);
  const close: Promise<void> | undefined = binding.closeJournal('reload');
  void sink; void liveSink; void journalSink; void journal; void health; void close;
  const record = (_sink: DiagnosticSink): void => {};
  binding.journalNameChanged('new name');
  void binding.setJournalEnabled(false);
  void binding.retryJournal();
  binding.recordJournalSnapshot(record);
  void binding.writeJournalSnapshot(record, () => true);
  // @ts-expect-error The diagnostic sink is selected by session identity, not caller assignment.
  binding.sink = undefined;
  // @ts-expect-error The writer must not escape the binding.
  void binding.journal;
  // @ts-expect-error The selected text sink is not assigned by its consumer.
  binding.journalSink = undefined;
  // @ts-expect-error Observation does not own source disposal.
  binding.stopSyntax();
  // @ts-expect-error Observation does not own native hooks.
  binding.controller.restore();
  // @ts-expect-error Snapshot aggregation remains in application composition.
  binding.logSnapshot();
}
function configuration(): ConstructorParameters<typeof SessionDiagnostics>[0] {
  // @ts-expect-error Diagnostic construction accepts journal configuration, not an application owner bag.
  return { syntax: {}, preferences: {}, controller: {} };
}
void consumer; void configuration;
