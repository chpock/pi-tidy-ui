import type { FileRowDescriptor, PreparedCard, PreparedRegion } from '../rendering/card-values.ts';
import type { DataCharge } from '../resources/data-budget.ts';
import type { FileDiagnosticsObservation, FileLogicalLine, FilePreviewBody, FilePreviewRow, FileServiceMetadata, FileSide, FileSyntaxProjection, FileSyntaxRun, PreparedFileCard } from './file-model.ts';
import { unsupportedDiffNotice } from './file-group.ts';
import { contextRows, describeFileLineCounts, fileDiagnosticText, fileRowNumber } from './file-display.ts';
import { fileGutter, FILE_CARD_PREVIEW_ROWS, splitFileBody, visitFilePairs } from '../rendering/file-geometry.ts';
import { visitFileSegments } from './file-sources.ts';
import { cardSourceKey, type CardMeasurements } from './preparation.ts';

type FileDisplay = Extract<PreparedCard, { kind: 'file' }>;

type BoundedDiagnostics = { readonly rows: readonly PreparedRegion[]; readonly hidden: boolean };

export function prepareFileServices(input: {
  readonly file?: PreparedFileCard; readonly previous?: FileDisplay;
  readonly preview: boolean; readonly diagnostics: FileDiagnosticsObservation;
  readonly sameService: boolean; readonly sharedBody: boolean; readonly previewHasDiagnostics?: boolean; readonly metadata: FileServiceMetadata;
  readonly edit: boolean; readonly boundedDiagnostics?: BoundedDiagnostics;
}, measurements: Pick<CardMeasurements, 'region'>) {
  const { file, previous, preview, metadata } = input;
  let sharedView = input.sharedBody;
  // Select mode-dependent sections here so their differences also decide whether the view can switch.
  const project = <T>(bounded: T, full: T): T => {
    sharedView &&= bounded === full;
    return preview ? bounded : full;
  };
  const { boundedDiagnostics } = input;
  let diagnostics = boundedDiagnostics?.rows;
  const reuse = input.sameService ? previous?.diagnostics : undefined;
  if (input.edit && !preview) diagnostics = reuse ?? Object.freeze(fileDiagnosticText(metadata.diagnosticText()).map(text => measurements.region(text)));
  if (!diagnostics) {
    const previewNotice = preview ? input.diagnostics === true : input.previewHasDiagnostics !== false;
    const fullEntries = preview ? sharedView && !previewNotice ? metadata.diagnosticText() : undefined : reuse ? undefined : metadata.diagnosticText();
    const fullDiagnostic = (fullEntries?.length ?? (preview ? 1 : reuse?.length)) ? 'messages' : undefined;
    const selected = project(previewNotice ? 'notice' : undefined, fullDiagnostic);
    diagnostics = reuse ?? Object.freeze(selected === 'notice' ? [measurements.region('Diagnostics available in the full file view.')]
      : selected === 'messages' ? fileDiagnosticText(fullEntries!).map(text => measurements.region(text)) : []);
  }
  if (boundedDiagnostics?.hidden) sharedView = false;
  const limitation = file ? metadata.limitation : undefined;
  const noteText = limitation ? limitation.explanation : project((preview ? file?.view.note : file?.previewNote) || undefined,
    (file && (!preview || sharedView) ? metadata.note(file.view) : undefined) || undefined);
  const region = (text: string | undefined, prior: PreparedRegion | undefined) => text
    ? prior?.text === text ? prior : measurements.region(text) : undefined;
  const diffNotice = file?.view.diffUnavailable ? unsupportedDiffNotice : undefined;
  return { diagnostics, note: region(noteText, previous?.note), footer: region(limitation?.status, previous?.footer), sharedView,
    hiddenDiagnostics: boundedDiagnostics?.hidden, boundedDiagnostics: input.edit,
    statistics: region(diffNotice ? describeFileLineCounts(metadata.editCounts) : undefined, previous?.statistics),
    diffNotice: region(diffNotice, previous?.diffNotice) };
}

type PreviewLine = Exclude<FilePreviewRow, { kind: 'gap' }>;
export type PreviewRegion = PreparedRegion & { readonly rawEnd: number; readonly projectionEnd: number; readonly diffControls: boolean; readonly textCharge?: DataCharge };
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
  region: (line: PreviewLine, width: number, remaining: number, previous: PreviewRegion | undefined, diffControls: boolean) => { region: PreviewRegion; rowCount: number; overflow: boolean },
  contextReader: (text: string, bytes: number, diffControls: boolean) => PreviewText | undefined, limits: { bytes: number; lines: number }) {
  const body = file.previewBody!;
  const available = size.contentWidth;
  const plain = file.view.mode === 'code', split = splitFileBody(size.width, !plain && body.split !== undefined);
  const candidates = split ? body.split! : body.unified;
  const measured = new Map(previous?.visible), use = new Map<number, PreparedRegion>();
  let remaining = FILE_CARD_PREVIEW_ROWS, omitted = split ? body.moreSplit : body.moreUnified;
  const cell = (index: number, width: number) => {
    const line = candidates[index];
    if (!line || line.kind === 'gap') return 1;
    const prep = region(line, width - fileGutter(width, body.digits, plain), remaining, measured.get(line), file.view.mode === 'diff');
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
  const { hidden, context } = restorePreviewContext(body, selected, previous, limits,
    (text, bytes) => contextReader(text, bytes, file.view.mode === 'diff'));
  let index = 0;
  for (const row of visible) {
    if ('kind' in row) { lines.push({ kind: 'gap', displayOnly: true }); continue; }
    while (index < hidden.length && hidden[index]!.index < row.raw.index!) lines.push(hidden[index++]!.value);
    lines.push(row.logical);
  }
  const sharedBody = !omitted && singleSourceProjection(lines) && (file.view.mode === 'diff'
    || selected.length === body.sourceRows && lines.length === selected.length && selected.every(({ raw }, index) => raw.index === index));
  return { file: { ...file, view: { ...file.view, lines, omitted, languageHints: { old: body.oldLanguage, next: body.nextLanguage } } }, regions,
    measured: { visible: measured, context, sharedBody },
    geometry: { width: size.width, padding: size.padding } };
}

// An ambiguous segment boundary or repeated line-one coordinate needs more
// than a wrapping check to prove that both views resolve the same source.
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
  regions?: ReadonlyMap<FileLogicalLine, PreparedRegion>, deriveGeometry = false, compareFull = false,
  contextLimits: { readonly bytes: number; readonly lines: number } = { bytes: 0, lines: 0 }, ordinalOffset = 0) {
  const rows: FileRowDescriptor[] = [];
  let sharedBody = false, syntax: FileSyntaxProjection | undefined;
  let maximum = 1, added = false, removed = false;
  if (file) {
    const preview = file.view.preview === true;
    const visible = preview || file.view.mode === 'code' ? file.view.lines : contextRows(file.view.lines);
    const project = file.view.mode === 'diff';
    // The scene still has to prove the body fits. Here we prove that its
    // bounded projection would have all the same source context.
    sharedBody = project ? preview || compareFull && visible.length <= 2 * FILE_CARD_PREVIEW_ROWS && singleSourceProjection(visible)
      : compareFull && file.view.mode !== 'inline' && visible.length === file.view.lines.length
        && visible.length <= 2 * FILE_CARD_PREVIEW_ROWS && singleSourceProjection(visible);
    if (file.view.mode === 'service') sharedBody = true;
    const selected = project && !preview ? new Set(visible) : undefined;
    const indices = new Map(file.view.lines.map((line, index) => [line, index]));
    const lastVisible = project && !preview ? indices.get(visible.at(-1)!) ?? -1 : file.view.lines.length - 1;
    const coordinates = new Map<number, { oldSource?: FileRowDescriptor['oldSource']; nextSource?: FileRowDescriptor['nextSource'] }>();
    const runs: FileSyntaxRun[] = [];
    let previous = -1, first = 0, depth = 0, displayed = 0, utf16 = 0, byte = 0;
    let scratchBytes = 0, accounted = 0;
    let run: FileSyntaxRun | undefined;
    visitFileSegments(file.view.lines, (side, ordinal, index, line) => {
      if (ordinal !== previous) {
        utf16 = byte = depth = displayed = accounted = 0; previous = ordinal; first = index; run = undefined;
      } else if (run && !run.terminated) {
        // A contiguous successor proves an LF after the last used row. Keep
        // that LF, not its successor, so Occipital commits the same line.
        run.terminated = true;
        if (byte > contextLimits.bytes) run.mayClip = true;
      }
      // A trailing successor can prove the LF by position alone. Its text is
      // not needed for offsets, funding, or classification.
      if (index > lastVisible) return;
      const endByte = byte + Buffer.byteLength(line.logical) + 1;
      if (!project || !line.sourceOnly && (!selected || selected.has(line))) {
        const key = cardSourceKey(ticket, ordinal + ordinalOffset);
        const coordinate = coordinates.get(index) ?? {}; coordinate[side === 'old' ? 'oldSource' : 'nextSource'] = { key, utf16, byte }; coordinates.set(index, coordinate);
        if (project) {
          const terminated = !line.partial && (side === 'old' ? line.continuesOld === true : line.continuesNext === true);
          if (run) { run.last = index; run.terminated = terminated; }
          else { run = { ordinal: ordinal + ordinalOffset, side, first, last: index, terminated }; runs.push(run); }
          if (depth >= contextLimits.lines || endByte - Number(!terminated) > contextLimits.bytes) run.mayClip = true;
          // Fund the joined prefix only. A later selected row may extend it;
          // never charge scratch for a fragment with no visible use.
          const required = 2 * (utf16 + line.logical.length + 1) + 128 * (depth + 1);
          scratchBytes += required - accounted; accounted = required;
          displayed++;
          if (sharedBody) {
            // Depth is measured from the start of the original fragment, so a
            // missing hidden predecessor cannot be mistaken for the same prefix.
            sharedBody = preview ? line.origins?.[side]?.depth === depth
              : displayed === depth + 1 || depth < contextLimits.lines && endByte <= contextLimits.bytes;
          }
        }
      }
      depth++; utf16 += line.logical.length + 1; byte = endByte;
    });
    if (project) syntax = { runs, scratchBytes };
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
  return { rows: Object.freeze(rows), sharedBody, syntax, geometry: deriveGeometry ? Object.freeze({ digits: String(maximum).length, mixed: added && removed }) : undefined };
}
