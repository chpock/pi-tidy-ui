import type { FileEditOperation, FileEditStop, FileLineCounts } from '../../cards/file-model.ts';
import type { EditOutcome, ToolCallSnapshot } from '../contracts.ts';
import { resultDetails } from '../shared/result-details.ts';
import { editPathLabel } from './edit-labels.ts';
import { hashlinePatch } from './edit-request.ts';

type SavedRow = Record<string, unknown>;
export type HashlineEditEnvelope = { readonly details: SavedRow; readonly weak: boolean; readonly files: readonly unknown[];
  readonly classifications: readonly unknown[] };

function row(value: unknown): SavedRow | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as SavedRow : undefined;
}
function array(value: unknown): readonly unknown[] { return Array.isArray(value) ? value : []; }
function text(value: unknown): string | undefined { return typeof value === 'string' ? value : undefined; }
function hasCompletionFlags(details: SavedRow): boolean { return typeof details.complete === 'boolean' && typeof details.partial === 'boolean'; }

/** Find candidates in constant time; validate their format under the observation's scratch grant. */
export function hashlineEditEnvelope(call: ToolCallSnapshot): HashlineEditEnvelope | undefined {
  if (call.name !== 'edit' || !call.hasResult || call.partial || call.resultFailed) return;
  const details = resultDetails(call);
  const files = array(details.files), classifications = array(details.classifications);
  const weak = hashlinePatch(call.args) !== undefined;
  const flags = hasCompletionFlags(details);
  if (!(classifications.length && (Object.hasOwn(details, 'files') || flags)) &&
      !(weak && (files.length || classifications.length || flags))) return;
  return { details, weak, files, classifications };
}

export function hashlineEditScratch(input: HashlineEditEnvelope, cwd: string | undefined): number {
  let units = 0;
  const cwdUnits = cwd?.length ?? 0;
  const pathUnits = (value: unknown) => typeof value === 'string' ? value.length + cwdUnits : 0;
  for (const value of input.files) {
    const file = row(value);
    units += pathUnits(file?.path) + pathUnits(file?.sourcePath);
  }
  for (const value of input.classifications) units += pathUnits(row(value)?.requested_path);
  return Math.min(Number.MAX_SAFE_INTEGER, 32 * 1024 + (input.files.length + input.classifications.length) * 512 + units * 16);
}

export function savedLineCounts(additions: unknown, deletions: unknown): FileLineCounts | undefined {
  const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (count(additions) && count(deletions)) return { additions, deletions };
}

type Effect = 'edit' | 'delete' | 'move' | 'incomplete-move' | 'unknown';
type Association = { effect: Effect; evidence: number; files: number };
type Destination = { primary?: Association; pairs?: Map<string, Association>; incomplete?: Association };

function attach(current: Association | undefined, effect: Effect): Association {
  if (!current) return { effect, evidence: 1, files: 0 };
  current.evidence++;
  if (current.effect !== effect) current.effect = 'unknown';
  return current;
}
function attachMove(destination: Destination, source: string, effect: 'move' | 'incomplete-move'): Association {
  const pairs = destination.pairs ??= new Map();
  const pair = attach(pairs.get(source), effect);
  pairs.set(source, pair);
  return pair;
}
function primaryRole(value: SavedRow | undefined): value is SavedRow & { role: 'primary' } { return value?.role === 'primary'; }
function moveSource(value: SavedRow | undefined): value is SavedRow & { role: 'mv_source' } { return value?.role === 'mv_source'; }
function applied(value: SavedRow): boolean {
  return value.mutation_state === 'applied' && (value.classification === 'applied' || value.classification === 'applied_tag_unavailable'
    || value.classification === 'applied_with_validation_failure');
}
function unattempted(value: SavedRow): boolean { return value.classification === 'not_attempted' && value.mutation_state === 'unmutated'; }

function failure(value: SavedRow, reason: unknown, path: string, to?: string): FileEditStop | undefined {
  const code = value.classification;
  if (code === 'failed_write' || code === 'failed_durability') {
    if (value.mutation_state !== 'unknown_possibly_mutated' || code === 'failed_durability' && value.remove_file === true) return;
    if (to !== undefined) return { action: 'move', path, destination: to, reason: 'destination-write' };
    return value.remove_file === true ? { action: 'delete', path, reason: 'unspecified' }
      : { action: 'write', path, reason: 'uncertain-write' };
  }
  if ((code === 'failed_backup' || code === 'failed_baseline_drift') && value.mutation_state === 'unmutated') {
    const explanation = code === 'failed_backup' ? (reason === code ? 'backup' : 'unspecified')
      : (reason === 'hashline_baseline_drift' ? 'file-state' : 'unspecified');
    return to !== undefined ? { action: 'move', path, destination: to, reason: explanation }
      : { action: value.remove_file ? 'delete' : 'edit', path, reason: explanation };
  }
}

export function decodeHashlineEdit(input: HashlineEditEnvelope, cwd: string | undefined): EditOutcome | undefined {
  const { details, files, classifications, weak } = input;
  const marked = classifications.some(value => {
    const c = row(value);
    return (primaryRole(c) || c?.role === 'mv_destination' || moveSource(c)) && typeof c?.requested_path === 'string';
  });
  const hasFileRows = () => files.some(value => {
    const f = row(value);
    return typeof f?.path === 'string' && (Object.hasOwn(f, 'diff') || Object.hasOwn(f, 'additions') || Object.hasOwn(f, 'deletions'));
  });
  const flags = hasCompletionFlags(details);
  if (!(marked && (Object.hasOwn(details, 'files') || flags)) && !(weak && (marked || hasFileRows() || flags))) return;
  const unknown: EditOutcome = { state: 'unknown', operations: [], diffOmitted: false };
  if (details.complete === true && details.partial === true) return unknown;
  const stopped = details.complete === false && details.partial === true;
  const finished = details.complete === true && details.partial === false;
  const diffOmitted = details.diffPreviewOmitted === true;
  const label = (raw: unknown) => typeof raw === 'string' && raw.trim() ? editPathLabel(raw, cwd) : '';
  const index = new Map<string, Destination>();
  const at = (key: string): Destination => {
    const existing = index.get(key);
    if (existing) return existing;
    const dest: Destination = {};
    index.set(key, dest);
    return dest;
  };
  let didWork = false, stop: FileEditStop | undefined, stopCount = 0;
  const registerStop = (value: FileEditStop | undefined) => { if (value && ++stopCount === 1) stop = value; };
  for (let i = 0; i < classifications.length; i++) {
    const c = row(classifications[i]);
    if (!c) continue;
    const path = text(c.requested_path), key = label(path);
    if (!path || !key) continue;
    if (primaryRole(c)) {
      if (unattempted(c)) continue;
      if (!applied(c) && typeof c.remove_file === 'boolean') registerStop(failure(c, details.stop_reason, path));
      const effect = applied(c) ? c.remove_file === true ? 'delete' : c.remove_file === false ? 'edit' : 'unknown' : 'unknown';
      if (effect !== 'unknown') didWork = true;
      const dest = at(key);
      dest.primary = attach(dest.primary, effect);
    } else if (c.role === 'mv_destination') {
      const s = row(classifications[i + 1]);
      if (!moveSource(s)) continue;
      i++;
      const source = text(s.requested_path), sourceKey = label(source);
      if (!source || !sourceKey || unattempted(c)) continue;
      if (c.remove_file !== false) continue;
      if (applied(c) && applied(s) && s.remove_file === true) {
        didWork = true;
        attachMove(at(key), sourceKey, 'move');
      } else if (applied(c) && s.classification === 'failed_source_unlink' && s.mutation_state === 'partial_mv') {
        didWork = true;
        registerStop({ action: 'move', path: source, destination: path, reason: 'source-removal' });
        const dest = at(key), pair = attachMove(dest, sourceKey, 'incomplete-move');
        if (dest.incomplete && dest.incomplete !== pair) dest.incomplete.effect = pair.effect = 'unknown';
        else dest.incomplete = pair;
      } else if (unattempted(s)) registerStop(failure(c, details.stop_reason, source, path));
    }
  }
  if (details.rolledBack === true && didWork || details.complete === true && stopCount > 0) return unknown;
  if (details.partial === true && !stopped || details.complete === false && !stopped) return unknown;
  if (stopCount !== 1) stop = undefined;
  const damaged = (): EditOutcome => stopped && didWork ? { state: 'stopped', operations: [], diffOmitted: false, stop }
    : didWork ? { state: 'unavailable', operations: [], diffOmitted: false } : unknown;
  if (!files.length) return damaged();

  // Count associations across the entire list before trusting any member of a collision.
  const ordered: { file: SavedRow; path: string; source?: string; match?: Association }[] = [];
  for (const value of files) {
    const file = row(value), path = text(file?.path), key = label(path);
    if (!file || !path || !key) return damaged();
    const dest = index.get(key), source = text(file.sourcePath), sourceKey = label(source);
    let match: Association | undefined;
    if (sourceKey) match = dest?.pairs?.get(sourceKey);
    else if (dest?.incomplete) match = dest.primary ? undefined : dest.incomplete;
    else if (dest?.pairs?.size && !dest.primary) return damaged();
    else match = dest?.primary;
    if (match) match.files++;
    ordered.push({ file, path, source, match });
  }

  const operations: FileEditOperation[] = [];
  let unknownOperations = false, editDiffsLost = false;
  for (const { file, path, source, match } of ordered) {
    if (!match || match.files !== match.evidence || match.effect === 'unknown') { unknownOperations = true; continue; }
    if (match.effect === 'incomplete-move') continue;
    if (match.effect === 'move') { operations.push({ action: 'move', path: source!, destination: path }); continue; }
    if (match.effect === 'delete') { operations.push({ action: 'delete', path }); continue; }
    const counts = savedLineCounts(file.additions, file.deletions);
    const diff = file.diff === undefined ? undefined : text(file.diff) ?? false;
    const unchanged = (finished || stopped) && !(diffOmitted && files.length === 1 && !stopped) && diff === undefined
      && counts?.additions === 0 && counts.deletions === 0;
    if (unchanged) operations.push({ action: 'unchanged', path });
    else {
      if (diffOmitted && diff === undefined) editDiffsLost = true;
      operations.push({ action: 'edit', path, diff, counts });
    }
  }
  if (stopped) return operations.length || didWork && stop
    ? { state: 'stopped', operations, stop, diffOmitted: editDiffsLost } : unknown;
  return operations.length ? { state: 'complete', operations, unknownOperations, diffOmitted: editDiffsLost } : unknown;
}
