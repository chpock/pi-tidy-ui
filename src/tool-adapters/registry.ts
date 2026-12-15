import type { FileToolReader, ToolAdapter, ToolCardKind, ToolCallSnapshot, ToolReader, SavedToolResult } from './contracts.ts';
import type { EditOutcome, EditRequestProgress, EditResultFacts, HashlineWork } from './contracts.ts';
import type { EditResultSummary, FileLimitNotice } from '../cards/file-model.ts';
import { hashlinePatch, HashlineRequest } from './aft/edit-request.ts';
import { aftBashAdapter } from './aft/bash.ts';
import { aftReadAdapter, readWarningObservation } from './aft/read.ts';
import { aftEditRolledBack, aftFileAdapter, aftFileReader } from './aft/file.ts';
import { decodeHashlineEdit, hashlineEditEnvelope, hashlineEditScratch } from './aft/edit-outcomes.ts';
import { formatReturnedEditPaths } from './aft/edit-labels.ts';
import { piFileReader } from './pi/file.ts';
import { piBashReader } from './pi/bash.ts';

export interface ToolCallObservation {
  readonly name: string;
  readonly id: string;
  readonly args: Record<string, unknown>;
  readonly result?: SavedToolResult;
  readonly partial: boolean;
  readonly expanded: boolean;
  readonly executionStarted: boolean;
  readonly argsComplete: boolean;
}

export function captureToolCall(observation: ToolCallObservation): ToolCallSnapshot {
  const result = observation.result;
  return { ...observation, resultFailed: result?.isError === true, hasResult: result !== undefined };
}

export function effectiveEditCall(call: ToolCallSnapshot): ToolCallSnapshot {
  return aftEditRolledBack(call) ? { ...call, resultFailed: true } : call;
}

interface ToolCardDefinition {
  readonly kind: ToolCardKind;
  readonly formats: readonly ToolAdapter[];
  readonly stockReader: (call: ToolCallSnapshot) => ToolReader;
}

function fileCard(kind: FileToolReader['kind'], ...formats: ToolAdapter[]): [string, ToolCardDefinition] {
  return [kind, { kind, formats: [...formats, aftFileAdapter(kind)], stockReader: call => piFileReader(call, kind) }];
}

export const toolCards: ReadonlyMap<string, ToolCardDefinition> = new Map<string, ToolCardDefinition>([
  fileCard('read', aftReadAdapter()), fileCard('write'), fileCard('edit'),
  ['bash', { kind: 'bash', formats: [aftBashAdapter], stockReader: piBashReader }],
]);

export function isToolArgs(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Host events carry a name without arguments or a result. */
export function supportsToolName(name: string, kinds: readonly ToolCardKind[]): boolean {
  const card = toolCards.get(name);
  return card !== undefined && kinds.includes(card.kind);
}

export function editRequestPatch(call: ToolCallSnapshot): string | undefined {
  return call.name === 'edit' && isToolArgs(call.args) ? hashlinePatch(call.args) : undefined;
}

export function observeEditRequest(patch: string | undefined, progress: EditRequestProgress | undefined,
  previous: string | undefined, generation: object | undefined, final: boolean, cwd: string | undefined,
  observe?: (work: HashlineWork) => void): EditRequestProgress | undefined {
  if (patch === undefined) return undefined;
  return (progress ?? new HashlineRequest(cwd)).update(patch, previous, generation, final, cwd, observe);
}

function editResultSummary(outcome: EditOutcome, cwd: string | undefined): EditResultSummary | undefined {
  if (outcome.state === 'unavailable') return { suffix: '[file details unavailable]' };
  if (outcome.state === 'unknown') return { suffix: '[outcome unknown]' };
  if (outcome.state !== 'complete' || outcome.unknownOperations) return;
  const operations = outcome.operations, action = operations[0]?.action;
  if (!action || action === 'edit' || !operations.every(row => row.action === action)) return;
  const files = operations.length === 1 ? 'file' : 'files';
  const suffix = action === 'unchanged' ? '[no changes]' : `[${files} ${action === 'move' ? 'moved' : 'deleted'}]`;
  const paths = function* () {
    for (const row of operations) yield row.action === 'move' ? [row.path, row.destination] as const : [row.path] as const;
  };
  return { suffix, label: formatReturnedEditPaths(paths(), cwd) };
}

export function editResultObservation(call: ToolCallSnapshot, cwd: string | undefined) {
  if (!isToolArgs(call.args)) return;
  const envelope = hashlineEditEnvelope(call);
  if (!envelope) return;
  return {
    scratch: hashlineEditScratch(envelope, cwd),
    read() {
      const outcome = decodeHashlineEdit(envelope, cwd);
      if (!outcome) return;
      const summary = editResultSummary(outcome, cwd);
      return { outcome, summary, bytes: 320 + outcome.operations.length * 192 + (summary?.label?.length ?? 0) * 2 };
    },
  };
}

export { readWarningKey } from './aft/read.ts';

export function readResultObservation(call: ToolCallSnapshot) {
  if (call.name === 'read' && isToolArgs(call.args)) return readWarningObservation(call);
}

export function createToolReader(call: ToolCallSnapshot, edit?: EditResultFacts, verifiedReadLimit?: FileLimitNotice): ToolReader | undefined {
  if (call.name === 'edit' && edit) return 'outcome' in edit && !edit.summary ? aftFileReader(call, 'edit', edit.outcome) : undefined;
  if (!isToolArgs(call.args)) return;
  const card = toolCards.get(call.name);
  if (!card) return;
  const format = card.formats.find(candidate => candidate.matches(call));
  return format ? format.create(call, verifiedReadLimit) : card.stockReader(call);
}
