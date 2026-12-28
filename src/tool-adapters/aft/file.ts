import { getLanguageFromPath } from '@earendil-works/pi-coding-agent';
import { prepareFileCard } from '../../cards/file-input.ts';
import { estimateSavedText } from '../../cards/file-display.ts';
import { groupOperationCount } from '../../cards/file-group.ts';
import type { FileCardInput, FileChangeClass, FileDiagnostic, FileDiagnosticPreview, FileGeometryFacts, FileLimitNotice, PreparedFileCard } from '../../cards/file-model.ts';
import type { FilePreviewMode } from '../../cards/file-preview-mode.ts';
import type { EditOutcome, FileToolReader, ToolAdapter, ToolCallSnapshot } from '../contracts.ts';
import { estimatePiFileBytes, fileArgumentPath, pendingPiFile, piFileReader } from '../pi/file.ts';
import { resultDetails as fileData } from '../shared/result-details.ts';
import { savedLineCounts } from './edit-outcomes.ts';

type FileKind = FileToolReader['kind'];

export function aftEditRolledBack(call: ToolCallSnapshot): boolean {
  if (call.name !== 'edit' || call.partial || !call.hasResult || call.resultFailed) return false;
  const data = fileData(call);
  if (data.rolledBack !== true || Object.hasOwn(data, 'files') || Object.hasOwn(data, 'classifications')) return false;
  return fileArgumentPath(call.args) !== undefined;
}

function unchangedEdit(data: Record<string, unknown>): boolean {
  // AFT also reports zero counts for successful glob replacements, and noOp on some rollbacks.
  // A present diff (even an empty one) or Hashline result has its own presentation.
  return data.noOp === true && (data.complete === undefined || data.complete === true) &&
    (data.rolledBack === undefined || data.rolledBack === false) && (data.partial === undefined || data.partial === false) &&
    (data.truncated === undefined || data.truncated === false) && (data.diffPreviewOmitted === undefined || data.diffPreviewOmitted === false) &&
    data.diff === undefined && data.patch === undefined && !Object.hasOwn(data, 'files') && !Object.hasOwn(data, 'classifications') &&
    (data.additions === undefined || data.additions === 0) && (data.deletions === undefined || data.deletions === 0);
}

function visitErrors(value: unknown, accept: (line: number | undefined, message: string) => void): void {
  if (!Array.isArray(value)) return;
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const { severity, message, line } = item as { severity?: unknown; message?: unknown; line?: unknown };
    if (severity !== 'error' || typeof message !== 'string') continue;
    accept(typeof line === 'number' && Number.isSafeInteger(line) && line > 0 ? line : undefined, message);
  }
}

function compactErrors(value: unknown): FileDiagnosticPreview {
  let total = 0;
  const candidates: FileDiagnostic[] = [];
  visitErrors(value, (line, message) => { if (++total <= 4) candidates.push({ line, message }); });
  return { total, candidates };
}

function fullDiagnosticIdentity(value: unknown): readonly unknown[] {
  const identity: unknown[] = [];
  visitErrors(value, (line, message) => identity.push(line, message));
  return identity;
}

function diagnosticText(value: unknown): readonly FileDiagnostic[] {
  const records: FileDiagnostic[] = [];
  visitErrors(value, (line, message) => records.push({ line, message }));
  return records;
}
function selectedSource(call: ToolCallSnapshot, kind: FileKind) {
  const data = fileData(call), args = call.args;
  if (kind === 'write' && data.truncated === true) return { type: 'content', value: args.content } as const;
  if (data.patch !== undefined) return { type: 'patch', value: data.patch } as const;
  if (data.diff !== undefined) return { type: 'diff', value: data.diff } as const;
  return kind === 'write' ? { type: 'content', value: args.content } as const : { type: 'newText', value: args.newText } as const;
}
function source(base: FileToolReader, call: ToolCallSnapshot, kind: FileKind, mode: FilePreviewMode): readonly unknown[] {
  if (kind === 'read') return base.source(mode);
  const data = fileData(call), selected = selectedSource(call, kind);
  return [kind, base.path(), selected.type, selected.value,
    call.args.content, data.truncated === true, data.noOp === true, call.partial, call.resultFailed];
}
function note(call: ToolCallSnapshot, kind: FileKind, view: Pick<PreparedFileCard['view'], 'label' | 'mode'>): string | undefined {
  if (kind !== 'write' || !call.hasResult || call.partial || call.resultFailed || view.label !== 'Wrote' || view.mode !== 'code') return undefined;
  const data = fileData(call);
  return data.truncated !== true && data.noOp === true ? 'No changes.' : undefined;
}
function savedFile(call: ToolCallSnapshot, kind: 'edit' | 'write', path: string, mode: FilePreviewMode, knownChange?: FileChangeClass, knownGeometry?: FileGeometryFacts): FileCardInput {
  const data = fileData(call), selected = selectedSource(call, kind);
  let saved: FileCardInput['saved'];
  if (selected.type === 'patch') saved = { format: 'unified', value: selected.value };
  else if (selected.type === 'diff' && knownChange !== 'Wrote') saved = { format: 'detect', value: selected.value };
  return { kind, path, complete: call.hasResult && !call.partial, failed: call.resultFailed, viewMode: mode,
    content: call.args.content, saved, knownChange, knownGeometry, truncated: data.truncated === true, noOp: data.noOp === true,
    establishedEdit: kind === 'edit' ? true : undefined,
    note: note(call, kind, { label: 'Wrote', mode: 'code' }) };
}
function writeLimitation(content: unknown): FileLimitNotice {
  const noBody = typeof content !== 'string' || content === '';
  return Object.freeze({ status: '[diff unavailable]', noBody, explanation:
    'The write succeeded, but the tool did not return a complete diff. This can happen when the file or the diff exceeds a size limit. ' + (noBody
      ? 'There is no submitted text to display.'
      : 'The text shown is what was submitted; formatting may have changed what was saved.') });
}
export function aftFileReader(call: ToolCallSnapshot, kind: FileKind, outcome?: EditOutcome): FileToolReader {
  const base = piFileReader(call, kind);
  const data = fileData(call);
  const first = outcome?.operations[0];
  const single = outcome?.state === 'complete' && !outcome.unknownOperations && outcome.operations.length === 1 && first?.action === 'edit' ? first : undefined;
  const editGroup = !single && (outcome?.state === 'complete' || outcome?.state === 'stopped') ? outcome : undefined;
  const diffOmitted = outcome ? !!single && outcome.diffOmitted
    : kind === 'edit' && base.succeeded && data.truncated === true && data.noOp !== true && data.patch === undefined && data.diff === undefined;
  let limitation = base.limitation;
  if (kind === 'write' && base.succeeded && data.truncated === true) limitation = writeLimitation(call.args.content);
  let previewErrors: FileDiagnosticPreview | undefined;
  return {
    ...base,
    ...(diffOmitted ? { diffOmitted: true } : {}),
    ...(kind === 'edit' && base.succeeded && !outcome && unchangedEdit(data) && base.path()
      ? { compactResultSummary: { suffix: '[no changes]' } } : {}),
    editCounts: kind !== 'edit' ? undefined : outcome ? single?.counts : savedLineCounts(data.additions, data.deletions),
    ...(limitation ? { limitation } : {}),
    ...(outcome ? { editOutcome: outcome, path: () => single?.path,
      language: (path = single?.path) => path ? getLanguageFromPath(path) : undefined } : {}),
    editGroup,
    source: mode => outcome ? single ? ['edit', single.path, 'diff', single.diff]
      : ['edit-group', ...outcome.operations.flatMap(op => [op.action, op.path, op.action === 'edit' ? op.diff : op.action === 'move' ? op.destination : undefined])]
      : source(base, call, kind, mode),
    service: (cwd, mode) => {
      const values = base.service(cwd, mode);
      if (!editGroup) return values;
      const stop = editGroup.state === 'stopped' ? editGroup.stop : undefined;
      return [...values, editGroup.state, editGroup.diffOmitted, stop?.action, stop?.path, stop?.destination, stop?.reason,
        editGroup.state === 'complete' && editGroup.unknownOperations,
        ...editGroup.operations.flatMap(op => op.action === 'edit' ? [op.counts?.additions, op.counts?.deletions] : [])];
    },
    diagnostics: mode => mode === 'full' ? fullDiagnosticIdentity(data.diagnostics)
      : kind === 'edit' ? previewErrors ??= compactErrors(data.diagnostics) : Array.isArray(data.diagnostics) && data.diagnostics.length > 0,
    diagnosticText: () => diagnosticText(data.diagnostics),
    note: view => note(call, kind, view),
    estimateBytes(context) {
      const data = fileData(call);
      let units = 0, rows = 0;
      const size = (text: string, diff = false) => {
        const { units, breaks } = estimateSavedText(text, diff);
        rows += breaks;
        return units;
      };
      if (!outcome && context.mode !== 'preview') for (const value of [kind === 'edit' ? undefined : data.diff, data.patch])
        if (typeof value === 'string') units += size(value, true);
      if (editGroup) {
        const preview = context.mode === 'preview', stop = editGroup.state === 'stopped' ? editGroup.stop : undefined;
        const count = groupOperationCount(editGroup.operations.length, !!stop, preview);
        for (let i = 0; i < count; i++) {
          const op = editGroup.operations[i]!;
          units += op.path.length + (op.action === 'move' ? op.destination.length : 0);
          if (!preview && op.action === 'edit' && typeof op.diff === 'string') units += size(op.diff, true);
        }
        units += (stop?.path.length ?? 0) + (stop?.destination?.length ?? 0);
        rows += 4 * (count + Number(!!stop)) + 8;
      }
      if (Array.isArray(data.diagnostics)) {
        if (context.mode === 'preview') { if (data.diagnostics.length) { units += 64; rows++; } }
        else for (const item of data.diagnostics) if (item && typeof item === 'object' && typeof item.message === 'string') {
          units += size(item.message); rows++;
        }
      }
      const fileBytes = outcome ? estimatePiFileBytes(call, context, 'edit', single ?? {}) : base.estimateBytes(context);
      return Math.min(Number.MAX_SAFE_INTEGER, fileBytes + units * 6 + rows * 1024);
    },
    changeIdentity: kind === 'read' || outcome && !single ? undefined : () => {
      if (single) return ['edit', 'diff', single.diff, false];
      const selected = selectedSource(call, kind), hasContent = kind === 'write' && typeof call.args.content === 'string';
      if (selected.type === 'content') return [kind, 'content', fileData(call).truncated === true, hasContent];
      const value = selected.type === 'newText' ? undefined : typeof selected.value === 'string' ? selected.value : null;
      return [kind, selected.type, value, hasContent];
    },
    prepareFile(mode, logicalOnly = false, knownChange, knownGeometry) {
      if (outcome) return single ? prepareFileCard({ kind: 'edit', path: single.path, complete: true, failed: false,
        viewMode: mode, knownChange, knownGeometry, establishedEdit: true,
        saved: single.diff === undefined ? undefined : { format: 'detect', value: single.diff } }, logicalOnly) : undefined;
      if (kind === 'read' || !call.hasResult || call.partial || call.resultFailed) return base.prepareFile(mode, logicalOnly);
      const path = base.path();
      return path ? prepareFileCard(savedFile(call, kind, path, mode, knownChange, knownGeometry), logicalOnly) : undefined;
    },
    pendingDetail: mode => !call.partial && call.resultFailed ? base.pendingDetail(mode)
      : pendingPiFile(call, kind, mode, kind === 'edit' && Array.isArray(call.args.edits) ? call.args.edits : undefined),
  };
}
export function aftFileAdapter(kind: FileKind): ToolAdapter {
  return {
    matches(call) {
      const data = fileData(call);
      return ['diff', 'patch', 'truncated', 'noOp', 'diagnostics'].some(key => Object.hasOwn(data, key))
        || kind === 'edit' && Object.hasOwn(call.args, 'edits');
    },
    create: call => aftFileReader(call, kind),
  };
}
