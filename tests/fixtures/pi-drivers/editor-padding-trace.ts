import { closeSync, openSync, readSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { constants } from 'node:os';
import { diagnosticError } from '../../../src/diagnostics/diagnostics.ts';

const limit = 12;
type TraceEvent = Record<string, unknown>;
type Row = TraceEvent & { sequence: number };
type Source = 'observer' | 'shortcut';

const integer = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
const enumValue = (value: unknown, allowed: readonly string[]) => typeof value === 'string' && allowed.includes(value) ? value : null;

function project(event: TraceEvent): TraceEvent | undefined {
  const at = integer(event.at);
  switch (event.type) {
    case 'parsed': {
      const key = enumValue(event.key, ['escape', 'ctrl-d', 'ctrl-c', 'escape-ctrl-d', 'ctrl-alt-d']);
      return key ? { type: event.type, key, at } : undefined;
    }
    case 'ctrl-d': return { type: event.type, empty: typeof event.empty === 'boolean' ? event.empty : null, at };
    case 'ctrl-c': return { type: event.type, priorInterrupt: integer(event.priorInterrupt), at };
    case 'ctrl-c-decision': return { type: event.type, action: enumValue(event.action, ['clear', 'shutdown']), at };
    case 'shutdown': return { type: event.type, fromSignal: event.fromSignal === true, at };
    case 'shutdown-event': return { type: event.type, reason: enumValue(event.reason, ['quit', 'reload', 'switch', 'fork', 'new', 'resume']), at };
    case 'clear-send': return { type: event.type, deadline: integer(event.deadline), at };
    case 'snapshot-send': case 'shortcut': return { type: event.type, at };
  }
}

export function paddingHistory() {
  const recent: Row[] = [];
  let sequence = 0;
  return {
    record(event: TraceEvent) {
      const safe = project(event);
      if (!safe) return;
      if (recent.length === limit) recent.shift();
      recent.push({ sequence: ++sequence, ...safe });
    },
    snapshot() { return { truncated: sequence - recent.length, recent: recent.slice() }; },
  };
}

const tracePath = (output: string, source: Source) => join(output, `editor-padding-${source}.json`);

export function createPaddingRecorder(source: Source) {
  if (process.env.TIDY_UI_TEST_EDITOR_PADDING_DIAGNOSTICS !== '1') return;
  const output = process.env.TIDY_UI_TEST_OUTPUT;
  if (!output) return;
  const history = paddingHistory(), path = tracePath(output, source);
  let pending: ReturnType<typeof setImmediate> | undefined;
  const flush = () => {
    if (pending) clearImmediate(pending);
    pending = undefined;
    try { writeFileSync(path, JSON.stringify(history.snapshot())); }
    catch { /* Failure evidence must not affect native input or shutdown. */ }
  };
  function record(event: TraceEvent) {
    history.record(event);
    if (!pending) pending = setImmediate(flush);
  }
  return Object.assign(record, { flush });
}

export function readPaddingTrace(output: string, source: Source) {
  try {
    const file = openSync(tracePath(output, source), 'r');
    let contents: string;
    try {
      const bytes = Buffer.alloc(4097);
      const size = readSync(file, bytes, 0, bytes.length, 0);
      if (size >= bytes.length) return null;
      contents = bytes.toString('utf8', 0, size);
    } finally { closeSync(file); }
    const row = JSON.parse(contents);
    const truncated = integer(row.truncated);
    if (truncated === null || truncated < 0 || !Array.isArray(row.recent) || row.recent.length > limit) return null;
    const recent = row.recent.map((event: TraceEvent, i: number) => {
      const safe = project(event);
      if (!safe || event.sequence !== truncated + i + 1) throw new Error('Invalid editor padding event');
      return { sequence: event.sequence, ...safe };
    });
    return { truncated, recent };
  } catch { return null; }
}

export async function withPaddingTerminal<T>(terminal: {
  output: string; close(): Promise<void>; dispose(): void; piExit?: number;
  firstPaddingExit?: unknown; exited?: { code?: number; signal?: string }; shutdown?: { termination?: string; escalations?: number };
}, action: () => Promise<T>, parent: () => unknown,
  report: (summary: unknown) => void = summary => console.log(`editor-padding-failure ${JSON.stringify(summary)}`)): Promise<T> {
  let result: T | undefined, failed = false, primary: unknown;
  const cleanup: { stage: 'close' | 'dispose'; code: string }[] = [];
  const fail = (stage: 'close' | 'dispose', error: unknown) => {
    cleanup.push({ stage, code: diagnosticError(error) });
    if (!failed) { failed = true; primary = error; }
  };
  try { result = await action(); } catch (error) { failed = true; primary = error; }
  try { await terminal.close(); } catch (error) { fail('close', error); }
  const observer = readPaddingTrace(terminal.output, 'observer'), shortcut = readPaddingTrace(terminal.output, 'shortcut');
  try { terminal.dispose(); } catch (error) { fail('dispose', error); }
  if (failed) {
    try {
      report({ parent: parent(), observer, shortcut, exit: {
        unexpected: terminal.firstPaddingExit ?? null, pi: integer(terminal.piExit), bridgeCode: integer(terminal.exited?.code),
        bridgeSignal: enumValue(terminal.exited?.signal, Object.keys(constants.signals)),
        termination: enumValue(terminal.shutdown?.termination, ['child-status', 'pty-eof', 'pty-eio', 'pty-error',
          'stdin-eof', 'stop', 'deadline', 'interrupted', 'bridge-error']), escalations: integer(terminal.shutdown?.escalations),
      }, cleanup });
    } catch { /* A reporting failure cannot replace the first failure. */ }
    throw primary;
  }
  return result as T;
}
