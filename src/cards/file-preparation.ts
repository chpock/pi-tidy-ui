import type { FileRowDescriptor, PreparedCard, PreparedRegion } from '../rendering/card-values.ts';
import type { DataCharge } from '../resources/data-budget.ts';
import type { FileLogicalLine, FilePreviewBody, FilePreviewRow, FileSide, FileView, PreparedFileCard } from './file-model.ts';
import { contextRows, fileDiagnosticText, fileRowNumber } from './file-display.ts';
import { fileGutter, FILE_CARD_PREVIEW_ROWS, splitFileBody, visitFilePairs } from '../rendering/file-geometry.ts';
import { visitFileSegments } from './file-sources.ts';
import { cardSourceKey, type CardMeasurements } from './preparation.ts';

type FileDisplay = Extract<PreparedCard, { kind: 'file' }>;
interface FileMetadata {
  diagnosticText(): readonly { readonly line?: number; readonly message: string }[];
  note(view: Pick<FileView, 'label' | 'mode'>): string | undefined;
}

export function prepareFileServices(input: {
  readonly file?: PreparedFileCard; readonly previous?: FileDisplay;
  readonly preview: boolean; readonly diagnostics: readonly unknown[] | boolean;
  readonly sameService: boolean; readonly sharedBody: boolean; readonly previewHasDiagnostics?: boolean; readonly metadata: FileMetadata;
}, measurements: Pick<CardMeasurements, 'region'>) {
  const { file, previous, preview, metadata } = input;
  let sharedView = input.sharedBody;
  // Select mode-dependent sections here so their differences also decide whether the view can switch.
  const project = <T>(bounded: T, full: T): T => {
    sharedView &&= bounded === full;
    return preview ? bounded : full;
  };
  const previewNotice = preview ? input.diagnostics === true : input.previewHasDiagnostics !== false;
  const reuse = input.sameService ? previous?.diagnostics : undefined;
  const fullEntries = preview ? sharedView && !previewNotice ? metadata.diagnosticText() : undefined
    : reuse ? undefined : metadata.diagnosticText();
  // A notice and full messages are distinct sections. Unknown full content cannot establish equivalence.
  const fullDiagnostic = (fullEntries?.length ?? (preview ? 1 : reuse?.length)) ? 'messages' : undefined;
  const selectedDiagnostic = project(previewNotice ? 'notice' : undefined, fullDiagnostic);
  const diagnostics = reuse ?? Object.freeze(selectedDiagnostic === 'notice'
    ? [measurements.region('Diagnostics available in the full file view.')]
    : selectedDiagnostic === 'messages' ? fileDiagnosticText(fullEntries!).map(text => measurements.region(text)) : []);
  const noteText = project((preview ? file?.view.note : file?.previewNote) || undefined,
    (file && (!preview || sharedView) ? metadata.note(file.view) : undefined) || undefined);
  const note = noteText ? previous?.note?.text === noteText ? previous.note : measurements.region(noteText) : undefined;
  return { diagnostics, note, sharedView };
}

type PreviewLine = Exclude<FilePreviewRow, { kind: 'gap' }>;
export type PreviewRegion = PreparedRegion & { readonly rawEnd: number; readonly textCharge?: DataCharge };
export type PreviewText = { readonly text: string; readonly bytes: number; readonly textCharge?: DataCharge };
export type PreviewRegions = { readonly visible: ReadonlyMap<PreviewLine, PreviewRegion>; readonly context: ReadonlyMap<number, PreviewText>; readonly sharedBody: boolean };

type ContextWindow = { side: FileSide; start: number; wanted: number; available: number; cut: number };
type PreviewSelection = { raw: PreviewLine; logical: Exclude<FileLogicalLine, { kind: 'gap' }> };

function restorePreviewContext(body: FilePreviewBody, selected: readonly PreviewSelection[], previous: PreviewRegions | undefined,
  limits: { bytes: number; lines: number }, read: (text: string, bytes: number) => PreviewText | undefined) {
  const context = new Map(previous?.context);
  const windows: ContextWindow[] = [];
  let limit = 0;
  for (const side of ['old', 'next'] as const) {
    let window: ContextWindow | undefined;
    for (const { raw } of selected) {
      const origin = raw.origins?.[side]; if (!origin) continue;
      if (!window || window.start !== origin.index) {
        window = { side, start: origin.index, wanted: origin.index,
          available: limits.bytes, cut: Infinity };
        windows.push(window);
      }
      const index = raw.index!;
      if (origin.depth < limits.lines) { window.wanted = index; limit = Math.max(limit, index); }
      else window.cut = Math.min(window.cut, index);
    }
  }
  // Only a selected fragment with a hidden predecessor needs a raw revisit.
  // When every required member was selected, its ordinary view already carries it.
  const at = new Map(selected.map(line => [line.raw.index, line.logical]));
  const needed = windows.filter(w => selected.filter(({ raw }) => raw.origins?.[w.side]?.index === w.start && raw.index! <= w.wanted)
    .length < (selected.find(({ raw }) => raw.index === w.wanted)?.raw.origins?.[w.side]?.depth ?? 0) + 1);
  const hidden: { index: number; value: FileLogicalLine }[] = [];
  if (needed.length && body.preceding) {
    let index = -1;
    for (const row of body.preceding()) {
      if (++index >= limit) break;
      if (row.kind === 'gap') continue;
      const matching = needed.filter(w => index >= w.start && index < w.wanted && index < w.cut && row[w.side] !== undefined);
      if (!matching.length) continue;
      const shown = at.get(index);
      if (shown) {
        const bytes = Buffer.byteLength(shown.logical) + 1;
        for (const w of matching) { w.available -= bytes; if (w.available <= 0 || shown.partial) w.cut = index + 1; }
        continue;
      }
      const max = Math.max(...matching.map(w => w.available - 1));
      const prepared = context.get(index) ?? (max >= 0 ? read(row.text, max) : undefined);
      if (prepared) context.set(index, prepared);
      const eligible = matching.filter(w => {
        if (!prepared || prepared.bytes + 1 > w.available) { w.cut = index; return false; }
        w.available -= prepared.bytes + 1; return true;
      });
      if (!eligible.length || !prepared) continue;
      const sides = Object.fromEntries(eligible.map(w => [w.side, row[w.side]]));
      const origins = Object.fromEntries(eligible.map(w => [w.side, { index: w.start, depth: 0 }]));
      hidden.push({ index, value: { ...row, old: undefined, next: undefined, ...sides, origins,
        text: prepared.text, logical: prepared.text, sourceOnly: true } });
    }
  }
  for (const { raw, logical } of selected) {
    const unknown = windows.filter(w => w.start === raw.origins?.[w.side]?.index && raw.index! >= w.cut).map(w => w.side);
    if (unknown.length) logical.unknownSources = unknown;
  }
  return { hidden, context };
}

export function prepareFilePreview(file: PreparedFileCard, size: { width: number; padding: number; contentWidth: number }, previous: PreviewRegions | undefined,
  region: (line: PreviewLine, width: number, remaining: number, previous?: PreviewRegion) => { region: PreviewRegion; rowCount: number; overflow: boolean },
  contextReader: (text: string, bytes: number) => PreviewText | undefined, limits: { bytes: number; lines: number }) {
  const body = file.previewBody!;
  const available = size.contentWidth;
  const plain = file.view.mode === 'code', split = splitFileBody(size.width, !plain && body.split !== undefined);
  const candidates = split ? body.split! : body.unified;
  const measured = new Map(previous?.visible), use = new Map<number, PreparedRegion>();
  let remaining = FILE_CARD_PREVIEW_ROWS, omitted = split ? body.moreSplit : body.moreUnified;
  const cell = (index: number, width: number) => {
    const line = candidates[index];
    if (!line || line.kind === 'gap') return 1;
    const prep = region(line, width - fileGutter(width, body.digits, plain), remaining, measured.get(line));
    measured.set(line, prep.region); use.set(index, prep.region);
    omitted ||= prep.overflow;
    return prep.rowCount;
  };
  const included = new Set<number>();
  if (available) visitFilePairs(candidates, split, (a, b) => {
    if (remaining === 0) { omitted = true; return false; }
    if (a >= 0) included.add(a);
    if (b >= 0) included.add(b);
    const left = split ? Math.floor(available / 2) : available;
    const first = cell(a, left), second = split ? cell(b, available - left) : 0;
    remaining -= Math.max(first, second);
    return true;
  });
  const regions = new Map<FileLogicalLine, PreparedRegion>(), lines: FileLogicalLine[] = [], selected: PreviewSelection[] = [];
  const visible: (PreviewSelection | { kind: 'gap' })[] = [];
  candidates.forEach((line, index) => {
    if (!included.has(index)) return;
    if (line.kind === 'gap') { visible.push(line); return; }
    const prepared = use.get(index)!;
    const logical = { ...line, text: prepared.text, logical: prepared.text, partial: prepared.partial };
    const pair = { raw: line, logical };
    selected.push(pair); visible.push(pair); regions.set(logical, prepared);
  });
  const { hidden, context } = restorePreviewContext(body, selected, previous, limits, contextReader);
  let index = 0;
  for (const row of visible) {
    if ('kind' in row) { lines.push({ kind: 'gap', displayOnly: true }); continue; }
    while (index < hidden.length && hidden[index]!.index < row.raw.index!) lines.push(hidden[index++]!.value);
    lines.push(row.logical);
  }
  const sharedBody = !omitted && selected.length === body.sourceRows && lines.length === selected.length
    && selected.every(({ raw }, index) => raw.index === index) && singleSourceProjection(lines);
  return { file: { ...file, view: { ...file.view, lines, omitted, languageHints: { old: body.oldLanguage, next: body.nextLanguage } } }, regions,
    measured: { visible: measured, context, sharedBody },
    geometry: { width: size.width, padding: size.padding } };
}

// With all original rows, preview and full use the same text and segment order.
// Gaps and repeated line-one coordinates can resolve different parser context or hints.
function singleSourceProjection(lines: readonly FileLogicalLine[]): boolean {
  let old = false, next = false;
  for (const line of lines) {
    if (line.kind === 'gap' || line.partial || line.unknownSources?.length) return false;
    if (line.old === 1) { if (old) return false; old = true; }
    if (line.next === 1) { if (next) return false; next = true; }
  }
  return true;
}

export function prepareFileRows(file: PreparedFileCard | undefined, ticket: number, measurements: Pick<CardMeasurements, 'region'>,
  regions?: ReadonlyMap<FileLogicalLine, PreparedRegion>, deriveGeometry = false, compareFull = false) {
  const rows: FileRowDescriptor[] = [];
  let sharedBody = false;
  let maximum = 1, added = false, removed = false;
  if (file) {
    const visible = file.view.preview || file.view.mode === 'code' ? file.view.lines : contextRows(file.view.lines);
    // The shared projection can only keep/drop rows or insert gap markers, never swap rows.
    sharedBody = compareFull && file.view.mode !== 'inline' && visible.length === file.view.lines.length
      && visible.length <= 2 * FILE_CARD_PREVIEW_ROWS && singleSourceProjection(visible);
    const indices = new Map(file.view.lines.map((line, index) => [line, index]));
    const coordinates = new Map<number, { oldSource?: FileRowDescriptor['oldSource']; nextSource?: FileRowDescriptor['nextSource'] }>();
    let previous = -1, utf16 = 0, byte = 0;
    visitFileSegments(file.view.lines, (side, ordinal, index, line) => {
      if (ordinal !== previous) { utf16 = byte = 0; previous = ordinal; }
      const key = cardSourceKey(ticket, ordinal);
      const coordinate = coordinates.get(index) ?? {}; coordinate[side === 'old' ? 'oldSource' : 'nextSource'] = { key, utf16, byte }; coordinates.set(index, coordinate);
      utf16 += line.logical.length + 1; byte += Buffer.byteLength(line.logical) + 1;
    });
    visible.forEach(line => {
      if ('sourceOnly' in line && line.sourceOnly) return;
      if (deriveGeometry) {
        maximum = Math.max(maximum, fileRowNumber(line));
        added ||= line.kind === '+'; removed ||= line.kind === '-';
      }
      const index = indices.get(line) ?? -1;
      const coordinate = coordinates.get(index);
      if (coordinate?.oldSource) Object.freeze(coordinate.oldSource);
      if (coordinate?.nextSource) Object.freeze(coordinate.nextSource);
      rows.push(Object.freeze(line.kind === 'gap' ? { kind: 'gap', index } : { kind: line.kind, index, old: line.old, next: line.next, hunk: line.hunk,
        region: regions?.get(line) ?? measurements.region(line.logical), ...coordinate }));
    });
  }
  return { rows: Object.freeze(rows), sharedBody, geometry: deriveGeometry ? Object.freeze({ digits: String(maximum).length, mixed: added && removed }) : undefined };
}
