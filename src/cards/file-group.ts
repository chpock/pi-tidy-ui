import { editDiffBody, prepareFileCard } from './file-input.ts';
import { fileHeading } from './file-card.ts';
import { describeFileLineCounts } from './file-display.ts';
import type { FileEditGroup, FileEditOperation, FileEditStop, FileGeometryFacts, PreparedFileCard } from './file-model.ts';
import type { FilePreviewMode } from './file-preview-mode.ts';

const visibleOperations = 8;
export const unsupportedDiffNotice = 'Diff unavailable: unsupported format.';
export const truncatedDiffNotice = 'Diff unavailable: the tool reported truncation.';

export function groupOperationCount(length: number, stop: boolean, preview: boolean): number {
  return preview ? Math.min(length, visibleOperations - Number(stop)) : length;
}

const stopExplanation: Record<FileEditStop['reason'], string> = {
  'source-removal': 'Execution stopped. The destination was written, but the source could not be deleted.',
  'destination-write': 'Execution stopped while writing the destination. It may have been modified.',
  'uncertain-write': 'Execution stopped. The file may have been modified.',
  backup: 'Execution stopped. The tool could not prepare a backup.',
  'file-state': 'Execution stopped. The tool could not confirm the expected file state.',
  unspecified: 'Execution stopped.',
};

function operationTitle(operation: FileEditOperation | FileEditStop, cwd: string | undefined, label: string) {
  return fileHeading(operation.path, cwd, label, 'destination' in operation ? operation.destination : undefined);
}

export function groupStop(group: FileEditGroup, cwd: string | undefined) {
  const stop = group.state === 'stopped' ? group.stop : undefined;
  if (!stop) return;
  return { title: operationTitle(stop, cwd, `Failed to ${stop.action}`), explanation: stopExplanation[stop.reason] };
}

export function groupServices(group: FileEditGroup) {
  const stopped = group.state === 'stopped';
  return {
    warning: stopped || group.diffOmitted,
    status: group.diffOmitted ? truncatedDiffNotice : undefined,
    explanation: !group.diffOmitted ? undefined : stopped
      ? 'The tool did not return the file diffs because the response size limit was exceeded.'
      : 'The edits succeeded, but the tool did not return any diffs. The combined diff exceeded the response size limit.',
    additional: stopped ? group.stop ? undefined : 'Execution stopped.'
      : group.unknownOperations ? 'Some file outcomes are unknown.' : undefined,
  };
}

export function prepareGroupEdit(operation: Extract<FileEditOperation, { action: 'edit' }>, mode: FilePreviewMode, body: boolean, knownGeometry?: FileGeometryFacts):
  { readonly available: boolean; readonly rejected?: boolean; readonly file?: PreparedFileCard } {
  if (operation.diff === undefined) return { available: false };
  if (!body) return editDiffBody(operation.diff);
  const prepared = prepareFileCard({ kind: 'edit', path: operation.path, establishedEdit: true, complete: true, failed: false,
    viewMode: mode, knownGeometry, saved: { format: 'detect', value: operation.diff } }, true)!;
  return { available: !!(prepared.previewBody?.unified.length || prepared.view.lines.some(row => row.kind === '+' || row.kind === '-')),
    rejected: prepared.view.diffUnavailable === true, file: prepared };
}

export function groupOperation(operation: FileEditOperation, cwd: string | undefined, omission: boolean,
  body: boolean, facts?: { readonly available: boolean; readonly rejected?: boolean }) {
  if (operation.action !== 'edit') {
    const label = operation.action === 'delete' ? 'Deleted' : operation.action === 'move' ? 'Moved' : 'Unchanged';
    return { title: operationTitle(operation, cwd, label), hidden: false };
  }
  const statistics = facts?.rejected || omission && operation.diff === undefined ? describeFileLineCounts(operation.counts) : undefined;
  const hidden = !body && (facts?.available === true || statistics !== undefined);
  return { title: operationTitle(operation, cwd, 'Edited') + (hidden ? ' (…)' : ''), hidden,
    statistics: body ? statistics : undefined, explanation: facts?.rejected ? unsupportedDiffNotice : undefined };
}
