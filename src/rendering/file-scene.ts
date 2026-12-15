import { FILE_CARD_PREVIEW_ROWS, fileGutter, splitFileBody, visitFilePairs } from './file-geometry.ts';
import type { PreparedCard, PreparedFileGroup } from './card-values.ts';
import type { Cell, SceneConstruction } from './scene-model.ts';

type FileDisplay = Extract<PreparedCard, { kind: 'file' }>;
type Body = { readonly start: number; readonly end: number; readonly digits: number; readonly mixed: boolean;
  readonly omitted?: boolean; readonly previewGeometry?: boolean };

function fileBody(display: FileDisplay, build: SceneConstruction, body: Body, preview: boolean) {
  const { scene: current, available } = build, { start, end, digits } = body;
  const plain = display.mode === 'code';
  const split = splitFileBody(current.geometry.width, !plain && body.mixed);
  const codeLimit = preview ? FILE_CARD_PREVIEW_ROWS : Number.POSITIVE_INFINITY;
  let codeRows = 0, overflow = preview && body.omitted === true;
  const cell = (index: number, side: 'old' | 'next', width: number, maxRows?: number): Cell => {
    if (index < 0) return build.empty(width);
    const r = display.rows[index]!;
    if (r.kind === 'gap') return build.empty(width, -3);
    const gutter = fileGutter(width, digits, plain);
    const role = plain ? 'code' : r.kind === ' ' ? 'contextCode' : r.kind === '+' ? 'addedCode' : 'removedCode';
    const id = build.entry('file', index, role, width - gutter, 'file', false, maxRows, side);
    return { entry: id, row: 0, width, gutter, line: index, side, digits };
  };
  if (end > start) build.append(build.empty());
  visitFilePairs(display.rows, split, (leftIndex, rightIndex) => {
    const remaining = codeLimit - codeRows;
    if (remaining <= 0) {
      if (display.rows[Math.max(leftIndex, rightIndex)]?.kind === 'gap') return true;
      overflow = true;
      return false;
    }
    const maxRows = Number.isFinite(remaining) ? remaining + (body.previewGeometry ? 0 : 1) : undefined;
    const leftWidth = Math.floor(available / 2), rightWidth = available - leftWidth;
    const a = cell(leftIndex, split || display.rows[leftIndex]?.kind === '-' ? 'old' : 'next', split ? leftWidth : available, maxRows),
      b = split ? cell(rightIndex, 'next', rightWidth, maxRows) : undefined;
    const count = Math.max(a.entry < 0 ? 1 : current.entries[a.entry]!.layout.rowCount, b && b.entry >= 0 ? current.entries[b.entry]!.layout.rowCount : 1);
    const shown = Math.min(count, remaining);
    for (let row = 0; row < shown; row++) build.append({ ...a, row }, b ? { ...b, row } : undefined);
    codeRows += shown;
    if (count <= remaining) return true;
    overflow = true;
    return false;
  }, start, end);
  return { codeRows, overflow };
}

function diagnosticRows(display: FileDisplay, build: SceneConstruction) {
  if (!display.diagnostics.length) return 0;
  build.append(build.empty());
  const start = build.scene.rows.length;
  for (let i = 0; i < display.diagnostics.length; i++) build.lines('diagnostic', i, 'diagnostic');
  return build.scene.rows.length - start;
}

function groupScene(display: FileDisplay, build: SceneConstruction, group: PreparedFileGroup): void {
  const { scene, available } = build, preview = display.preview === true;
  let hidden = group.hidden || display.hiddenDiagnostics === true, firstRows = 0;
  for (const [index, section] of group.sections.entries()) {
    if (index) build.append(build.empty());
    const heading = build.entry('sectionHeading', index, section.failed ? 'error' : 'muted', available, 'file', false, preview ? 5 : undefined);
    const rows = scene.entries[heading]!.layout.rowCount;
    hidden ||= rows > 4;
    for (let row = 0; row < (preview ? Math.min(4, rows) : rows); row++) build.append({ ...build.empty(), entry: heading, row });
    const body = fileBody(display, build, section, preview);
    if (index === 0) firstRows = body.codeRows;
    if (body.overflow) { hidden = true; build.append(build.empty(available, -3)); }
    if (section.statistics) { build.append(build.empty()); build.lines('sectionStatistics', index, 'muted'); }
    if (section.explanation) { build.append(build.empty()); build.lines('sectionExplanation', index, section.failed ? 'output' : 'muted'); }
  }
  if (group.additional) { if (scene.rows.length) build.append(build.empty()); build.lines('groupAdditional', 0, 'output'); }
  if (group.status) { if (scene.rows.length) build.append(build.empty()); build.lines('groupStatus', 0, 'error'); }
  if (group.explanation) { build.append(build.empty()); build.lines('groupExplanation', 0, 'muted'); }
  const diagnostics = diagnosticRows(display, build);
  if (hidden && group.hint) { build.append(build.empty()); build.lines('groupHint', 0, 'overflow', 'file', false, 4); }
  scene.expandable = preview && hidden;
  scene.sameFileViews = display.sharedView === true && !hidden && firstRows <= FILE_CARD_PREVIEW_ROWS && diagnostics <= 4;
}

export function buildFileScene(display: FileDisplay, build: SceneConstruction): void {
  const current = build.scene, available = build.available;
  if (!current.framed) {
    if (display.heading) build.lines('heading', 0, display.error ? 'error' : 'muted');
    return;
  }
  if (display.group) { groupScene(display, build, display.group); return; }
  if (display.heading) build.lines('heading', 0, 'muted');
  const digits = display.fileGeometry?.digits ?? String(display.rows.reduce((max, r) => Math.max(max, r.old ?? 0, r.next ?? 0), 1)).length;
  const mixed = display.fileGeometry?.mixed ?? (display.rows.some(r => r.kind === '+') && display.rows.some(r => r.kind === '-'));
  const { codeRows, overflow } = fileBody(display, build, { start: 0, end: display.rows.length, digits, mixed,
    omitted: display.omitted, previewGeometry: !!display.previewGeometry }, display.preview === true);
  if (display.statistics) { build.append(build.empty()); build.lines('statistics', 0, 'muted'); }
  if (display.diffNotice) { build.append(build.empty()); build.lines('diffNotice', 0, 'muted'); }
  if (display.footer || display.note) build.append(build.empty());
  if (display.footer) build.lines('footer', 0, 'warning');
  if (display.note) build.lines('note', 0, 'muted');
  if (overflow && !display.boundedDiagnostics) build.append(build.empty(available, -2));
  const diagnostics = diagnosticRows(display, build);
  const hidden = overflow || display.hiddenDiagnostics === true;
  if (hidden && display.boundedDiagnostics) {
    if (diagnostics) build.append(build.empty());
    build.append(build.empty(available, -2));
  }
  current.expandable = hidden;
  current.sameFileViews = display.sharedView === true && !hidden && codeRows <= FILE_CARD_PREVIEW_ROWS
    && (!display.boundedDiagnostics || diagnostics <= 4);
}
