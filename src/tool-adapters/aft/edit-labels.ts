import { cleanPathLabel, displayPath } from '../../rendering/text/display-path.ts';
import { quoteSummaryPath } from '../../rendering/text/summary-args.ts';

export const EDIT_PATH_LIMIT = 4096;
export const EDIT_LIST_LIMIT = 8192;
export const EDIT_OPERATION_LIMIT = 64;
const incomplete = '… [list incomplete]';

export function editPathLabel(raw: string, cwd: string | undefined): string {
  const label = cleanPathLabel(displayPath(raw, cwd));
  return label.trim() ? label : '';
}

export function finishEditList(entries: string[], units: number, clipped: boolean): string {
  if (!clipped) return entries.join(', ') || '…';
  while (entries.length && units + 1 + incomplete.length > EDIT_LIST_LIMIT) units -= entries.pop()!.length + 2;
  return entries.length ? `${entries.join(', ')} ${incomplete}` : incomplete;
}

export function formatReturnedEditPaths(paths: Iterable<readonly [source: string, destination?: string]>, cwd: string | undefined): string {
  const entries: string[] = [];
  let rawUnits = 0, displayUnits = 0;
  for (const [source, destination] of paths) {
    const targetUnits = destination?.length ?? 0;
    const nextRawUnits = rawUnits + source.length + targetUnits;
    if (entries.length >= EDIT_OPERATION_LIMIT || source.length > EDIT_PATH_LIMIT || targetUnits > EDIT_PATH_LIMIT || nextRawUnits > EDIT_LIST_LIMIT)
      return finishEditList(entries, displayUnits, true);
    const start = quoteSummaryPath(editPathLabel(source, cwd));
    const text = destination === undefined ? start : `${start} → ${quoteSummaryPath(editPathLabel(destination, cwd))}`;
    const nextDisplayUnits = displayUnits + (entries.length ? 2 : 0) + text.length;
    if (nextDisplayUnits > EDIT_LIST_LIMIT) return finishEditList(entries, displayUnits, true);
    entries.push(text);
    rawUnits = nextRawUnits;
    displayUnits = nextDisplayUnits;
  }
  return finishEditList(entries, displayUnits, false);
}
