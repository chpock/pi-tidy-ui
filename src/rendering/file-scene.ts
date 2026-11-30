import { FILE_CARD_PREVIEW_ROWS, fileGutter, splitFileBody, visitFilePairs } from './file-geometry.ts';
import type { PreparedCard } from './card-values.ts';
import type { Cell, SceneConstruction } from './scene-model.ts';

export function buildFileScene(display: Extract<PreparedCard, { kind: 'file' }>, build: SceneConstruction): void {
  const current = build.scene, available = build.available;
  if (!current.framed) {
    if (display.heading) build.lines('heading', 0, display.error ? 'error' : 'muted');
    return;
  }
  if (display.heading) build.lines('heading', 0, 'muted');
  current.digits = display.fileGeometry?.digits ?? String(display.rows.reduce((max, r) => Math.max(max, r.old ?? 0, r.next ?? 0), 1)).length;
  const plain = display.mode === 'code';
  const split = splitFileBody(current.geometry.width, !plain && (display.fileGeometry?.mixed
    ?? (display.rows.some(r => r.kind === '+') && display.rows.some(r => r.kind === '-'))));
  const codeLimit = display.preview ? FILE_CARD_PREVIEW_ROWS : Number.POSITIVE_INFINITY;
  let codeRows = 0, visualOverflow = display.preview === true && display.omitted === true;
  const cell = (index: number, side: 'old' | 'next', width: number, maxRows?: number): Cell => {
    if (index < 0) return build.empty(width);
    const r = display.rows[index]!;
    if (r.kind === 'gap') return build.empty(width, -3);
    const gutter = fileGutter(width, current.digits, plain);
    const role = plain ? 'code' : r.kind === ' ' ? 'contextCode' : r.kind === '+' ? 'addedCode' : 'removedCode';
    const id = build.entry('file', index, role, width - gutter, 'file', false, maxRows, side);
    return { entry: id, row: 0, width, gutter, line: index, side };
  };
  if (display.rows.length) build.append(build.empty());
  visitFilePairs(display.rows, split, (leftIndex, rightIndex) => {
    const remaining = codeLimit - codeRows;
    if (remaining <= 0) {
      if (display.rows[Math.max(leftIndex, rightIndex)]?.kind === 'gap') return true;
      visualOverflow = true;
      return false;
    }
    const maxRows = Number.isFinite(remaining) ? remaining + (display.previewGeometry ? 0 : 1) : undefined;
    const leftWidth = Math.floor(available / 2), rightWidth = available - leftWidth;
    const a = cell(leftIndex, split || display.rows[leftIndex]?.kind === '-' ? 'old' : 'next', split ? leftWidth : available, maxRows),
      b = split ? cell(rightIndex, 'next', rightWidth, maxRows) : undefined;
    const count = Math.max(a.entry < 0 ? 1 : current.entries[a.entry]!.layout.rowCount, b && b.entry >= 0 ? current.entries[b.entry]!.layout.rowCount : 1);
    const shown = Math.min(count, remaining);
    for (let row = 0; row < shown; row++) build.append({ ...a, row }, b ? { ...b, row } : undefined);
    codeRows += shown;
    if (count <= remaining) return true;
    visualOverflow = true;
    return false;
  });
  if (display.footer || display.note) build.append(build.empty());
  if (display.footer) build.lines('footer', 0, 'warning');
  if (display.note) build.lines('note', 0, 'muted');
  if (visualOverflow) build.append(build.empty(available, -2));
  current.expandable = visualOverflow;
  current.sameFileViews = display.sharedView === true && !visualOverflow && codeRows <= FILE_CARD_PREVIEW_ROWS;
  if (display.diagnostics.length) build.append(build.empty());
  for (let i = 0; i < display.diagnostics.length; i++) build.lines('diagnostic', i, 'diagnostic');
}
