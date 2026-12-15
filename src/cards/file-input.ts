import { visibleWidth } from '@earendil-works/pi-tui';
import { shebangLanguage } from './shebang-language.ts';
import type { FileCardInput, FileChangeClass, FileDisplayLine as RawDiffLine, FileLogicalLine as DiffLine, FilePreviewBody, FilePreviewOrigin, FilePreviewRow, FileSide, SourceFileView, PreparedFileCard } from './file-model.ts';
import { fileSources } from './file-sources.ts';
import { cleanFileBodyText, cleanFileDisplayText as clean, fileRowNumber, projectContext } from './file-display.ts';
import { FILE_CARD_PREVIEW_ROWS } from '../rendering/file-geometry.ts';
export const FILE_PREVIEW_MAX_UNITS = 8192;
export const FILE_PREVIEW_MAX_ROWS = 10;

function tabText(text: string): string {
  if (!text.includes("\t")) return text;
  let column = 0, output = "";
  for (const { segment } of segments.segment(text)) {
    const value = segment === "\t" ? " ".repeat(4 - column % 4) : segment;
    output += value; column += visibleWidth(value);
  }
  return output;
}
function sourceText(logical: string, logicalOnly = false): { text: string; logical: string } {
  return { logical, text: logicalOnly ? logical : tabText(logical) };
}
const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const validNumber = (value: number) => Number.isSafeInteger(value) && value >= 0;

/** Stream source rows; validation-only callers need no temporary array of the whole diff. */
export function* sourceRows(diff: string, trimFinalNewline = false, maxRows = Number.POSITIVE_INFINITY): Generator<string> {
  const newline = /[\r\n]/gu;
  let start = 0;
  for (let row = 0; row < maxRows; row++) {
    const match = newline.exec(diff);
    if (!match) { yield diff.slice(start); return; }
    yield diff.slice(start, match.index);
    start = newline.lastIndex + Number(match[0] === "\r" && diff[newline.lastIndex] === "\n");
    if (trimFinalNewline && start === diff.length) return;
    newline.lastIndex = start;
  }
}

export function literalReadRows(text: string, offset: number) {
  const rows = Array.from(sourceRows(text), (text, index): { text: string; line: number; sourceOnly?: true } => ({ text, line: offset + index }));
  // Keep the final LF in classifier input without giving its empty tail a display row.
  if (text.endsWith('\n') || text.endsWith('\r')) rows.at(-1)!.sourceOnly = true;
  return rows;
}

type DecodedDiff = 'numbered' | 'unified' | 'inline';
const newFormat = Symbol('unified diff follows');
type DiffRows = Generator<RawDiffLine | typeof newFormat, DecodedDiff | undefined>;

/** Numbered context uses old-file coordinates; the unified projection uses new-file coordinates. */
function* numberedDiff(diff: string, detect: boolean): DiffRows {
  const remaining = sourceRows(diff, detect);
  let delta = 0;
  for (const row of remaining) {
    if (/^ +\.\.\.$/u.test(row)) { yield { kind: 'gap' }; continue; }
    const match = /^([ +\-]) *(\d+) ([\s\S]*)$/u.exec(row), kind = match?.[1] as ' ' | '+' | '-' | undefined;
    const number = Number(match?.[2]);
    if (!kind || !validNumber(number) || number < 1 || (kind === ' ' && (!validNumber(number + delta) || number + delta < 1))) {
      if (!detect) return undefined;
      // Rows already accepted as numbered cannot contain a hunk header.
      // In a unified input those rows are a preamble, not part of the diff.
      yield newFormat;
      function* tail() { yield row; yield* remaining; }
      return yield* unifiedDiff(tail());
    }
    const old = kind !== '+' ? number : undefined, next = kind === ' ' ? number + delta : kind === '+' ? number : undefined;
    yield { kind, text: match![3]!, old, next };
    if (kind === '+') delta++;
    if (kind === '-') delta--;
  }
  if (detect && (diff.endsWith('\n') || diff.endsWith('\r'))) return undefined;
  return 'numbered';
}

/** Accept single-file unified patches only, and validate hunk counts before painting any edits. */
function* unifiedDiff(rows: Iterable<string>): DiffRows {
  let old = 0, next = 0, oldRemaining = 0, newRemaining = 0, hunks = 0;
  for (const row of rows) {
    const header = row[0] === '@' ? /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:.*)$/u.exec(row) : null;
    if (header) {
      if (oldRemaining || newRemaining) return undefined;
      old = Number(header[1]); next = Number(header[3]);
      oldRemaining = Number(header[2] ?? 1); newRemaining = Number(header[4] ?? 1);
      if (![old, next, oldRemaining, newRemaining].every(validNumber) ||
        (oldRemaining > 0 && (old < 1 || !validNumber(old + oldRemaining - 1))) ||
        (newRemaining > 0 && (next < 1 || !validNumber(next + newRemaining - 1)))) return undefined;
      hunks++; continue;
    }
    if (row === "\\ No newline at end of file") continue;
    if (!hunks) continue; // File headers are not display content.
    const kind = row[0];
    if (kind !== " " && kind !== "+" && kind !== "-") return undefined;
    if (kind !== "+" && --oldRemaining < 0) return undefined;
    if (kind !== "-" && --newRemaining < 0) return undefined;
    yield { kind, text: row.slice(1), old: kind !== '+' ? old : undefined,
      next: kind !== '-' ? next : undefined, hunk: hunks };
    if (kind !== "+") old++;
    if (kind !== "-") next++;
  }
  return hunks && !oldRemaining && !newRemaining ? 'unified' : undefined;
}

function* readSavedDiff(saved: FileCardInput['saved']): DiffRows {
  if (!saved) return 'inline';
  if (typeof saved.value !== 'string') return undefined;
  if (saved.value === '') return saved.format === 'unified' ? 'unified' : 'numbered';
  return saved.format === 'unified' ? yield* unifiedDiff(sourceRows(saved.value, true)) : yield* numberedDiff(saved.value, saved.format === 'detect');
}

function collectSavedDiff<T>(saved: FileCardInput['saved'], collect: (rows: Iterable<RawDiffLine>) => T): { format: DecodedDiff; value: T } | undefined {
  const source = readSavedDiff(saved);
  let format: DecodedDiff | undefined, restart = false;
  function* rows() {
    let row = source.next();
    while (!row.done) {
      if (row.value === newFormat) { restart = true; return; }
      yield row.value; row = source.next();
    }
    format = row.value;
  }
  try {
    let value = collect(rows());
    if (restart) value = collect(rows());
    return format ? { format, value } : undefined;
  } finally { source.return(undefined); }
}

function materializeRow(line: RawDiffLine, logicalOnly: boolean, projectDiffControls = false): DiffLine {
  if (line.kind === 'gap') return line;
  const candidate = line.old === 1 || line.next === 1 ? shebangLanguage(line.text) : undefined;
  return { ...line, ...sourceText(cleanFileBodyText(line.text, projectDiffControls), logicalOnly), ...(candidate ? { languageHint: candidate } : {}) };
}

/** Validation-only calls collect no source rows and do no cleaning, segmentation or highlighting. */
function savedDiff(saved: FileCardInput['saved'], failed: boolean, content = true, kinds?: Set<" " | "+" | "-">): RawDiffLine[] | 'inline' | undefined {
  if (failed) return 'inline';
  const result = collectSavedDiff(saved, lines => {
    const rows: RawDiffLine[] = [];
    kinds?.clear();
    let remainingKinds = kinds;
    for (const line of lines) {
      if (remainingKinds && line.kind !== 'gap') {
        remainingKinds.add(line.kind);
        if (line.kind === '-') remainingKinds = undefined;
      }
      if (content) rows.push(line);
    }
    return rows;
  });
  return result?.format === 'inline' ? 'inline' : result?.value;
}

export function editDiffBody(diff: string | false) {
  const parsed = collectSavedDiff({ format: 'detect', value: diff }, lines => {
    let changed = false;
    for (const row of lines) if (row.kind === '+' || row.kind === '-') changed = true;
    return changed;
  });
  return { available: parsed?.value === true, rejected: parsed === undefined };
}

type PreviewText = { text: string; omitted: boolean };
export function filePreviewText(source: string, maxUnits = FILE_PREVIEW_MAX_UNITS, maxRows = FILE_PREVIEW_MAX_ROWS): PreviewText {
  // Pending display excerpts select cleaned rows rather than raw source rows.
  const bounded = clean(source.slice(0, maxUnits).replace(/\r\n?/gu, "\n")), clipped = source.length > maxUnits;
  const end = clipped ? bounded.lastIndexOf("\n") : bounded.length;
  const complete = end < 0 ? "" : bounded.slice(0, end);
  const rows = Array.from(sourceRows(complete, true, maxRows + 1));
  return { text: rows.slice(0, maxRows).join("\n"), omitted: clipped || rows.length > maxRows };
}
/** A physical row or a split pair occupies at least one visual row. The two
 * candidate prefixes therefore never retain more than the visual budget allows. */
function collectPreview(lines: Iterable<FilePreviewRow>, paired: boolean, digits?: number) {
  const unified: FilePreviewRow[] = [], split: FilePreviewRow[] = [];
  const limit = FILE_CARD_PREVIEW_ROWS;
  let count = 0, pairs = 0, removed = 0, added = 0, hunk: number | undefined, max = 1;
  for (const line of lines) {
    if (digits === undefined) max = Math.max(max, fileRowNumber(line));
    if (count <= limit && count++ < limit) unified.push(line);
    if (!paired || pairs > limit) continue;
    if (line.kind === '+' || line.kind === '-') {
      if (hunk !== line.hunk) { pairs += Math.max(removed, added); added = removed = 0; hunk = line.hunk; }
      const index = line.kind === '+' ? added++ : removed++;
      if (pairs + index < limit) split.push(line);
    } else {
      pairs += Math.max(removed, added); added = removed = 0; hunk = undefined;
      if (pairs++ < limit) split.push(line);
    }
  }
  return { unified, split: paired ? split : undefined, digits: digits ?? String(max).length, moreUnified: count > limit, moreSplit: pairs + Math.max(removed, added) > limit };
}

function* codeRows(text: string, knownDigits?: number): Generator<FilePreviewRow> {
  if (!text) return;
  let next = 1;
  const limit = knownDigits === undefined ? undefined : FILE_CARD_PREVIEW_ROWS + 1;
  for (const row of sourceRows(text, false, limit)) {
    const index = next - 1;
    const origins = index <= FILE_CARD_PREVIEW_ROWS ? { next: { index: 0, depth: index } } : undefined;
    yield { kind: ' ', text: row, next: next++, index, origins };
  }
}

function writeChange(add: boolean, remove: boolean, context: boolean): FileChangeClass {
  return remove ? 'Replaced' : !add ? 'Wrote' : context ? 'Edited' : 'Created';
}

function previewCard(input: FileCardInput): PreparedFileCard | undefined {
  if (input.failed || !input.complete || input.kind === 'edit' && !input.saved) return undefined;
  const geometry = input.knownGeometry;
  let label: FileChangeClass = 'Wrote', mode: SourceFileView['mode'] = 'code', previewBody: FilePreviewBody;
  let oldLanguage: string | undefined, nextLanguage: string | undefined;
  if (input.kind === 'write' && (input.truncated === true || input.knownChange === 'Wrote' || !input.saved)) {
    if (typeof input.content !== 'string') return undefined;
    const body = collectPreview(codeRows(input.content, geometry?.digits), false, geometry?.digits);
    const first = body.unified[0];
    nextLanguage = first && first.kind !== 'gap' ? shebangLanguage(first.text) : undefined;
    previewBody = { ...body, sourceRows: body.moreUnified ? undefined : body.unified.length };
  } else {
    const decoded = collectSavedDiff(input.saved, lines => {
      let add = false, remove = false, context = false;
      const classify = input.kind === 'write' && input.knownChange === undefined;
      const collectCode = classify || input.knownChange === 'Created';
      oldLanguage = nextLanguage = undefined;
      // Created bodies use the code projection. Until the change facts settle,
      // keep both candidate prefixes, not an array of every decoded row.
      const code = { rows: [] as FilePreviewRow[], count: 0, max: 1 };
      const previous: Partial<Record<FileSide, { line: number; origin: FilePreviewOrigin; row: Exclude<FilePreviewRow, { kind: 'gap' }> }>> = {};
      let seenOldFirst = false, seenNextFirst = false;
      let sourceRows = 0;
      function* both(): Generator<FilePreviewRow> {
        for (const line of lines) {
          const index = sourceRows++;
          let row: FilePreviewRow = line;
          if (line.kind === 'gap') previous.old = previous.next = undefined;
          else {
            const origins: Partial<Record<FileSide, FilePreviewOrigin>> = {};
            row = { ...line, index, origins };
            for (const side of ['old', 'next'] as const) {
              const position = line[side], prior = previous[side];
              if (position === undefined) continue;
              const continuous = prior && prior.line + 1 === position;
              const origin = continuous ? { index: prior.origin.index, depth: prior.origin.depth + 1 } : { index, depth: 0 };
              // Retain evidence of the LF between these rows, even when the successor is never displayed.
              if (continuous) {
                if (side === 'old') prior.row.continuesOld = true;
                else prior.row.continuesNext = true;
              }
              origins[side] = origin; previous[side] = { line: position, origin, row };
            }
            if (classify || !geometry) { add ||= row.kind === '+'; remove ||= row.kind === '-'; }
            if (classify) context ||= row.kind === ' ';
            if (row.old === 1 && !seenOldFirst) { seenOldFirst = true; oldLanguage = shebangLanguage(row.text); }
            if (row.next === 1 && !seenNextFirst) { seenNextFirst = true; nextLanguage = shebangLanguage(row.text); }
          }
          if (collectCode && !context && !remove) {
            if (code.count <= FILE_CARD_PREVIEW_ROWS && code.count++ < FILE_CARD_PREVIEW_ROWS) code.rows.push(row);
            if (!geometry) code.max = Math.max(code.max, fileRowNumber(row));
          }
          yield row;
        }
      }
      const diff = collectPreview(projectContext(both()), geometry?.mixed ?? true, geometry?.digits);
      return { diff, code, add, remove, context, sourceRows };
    });
    if (!decoded) return undefined;
    const { diff, code, add, remove, context, sourceRows } = decoded.value;
    if (input.kind === 'edit') { label = 'Edited'; mode = decoded.format === 'inline' ? 'inline' : 'diff'; }
    else label = input.knownChange ?? writeChange(add, remove, context);
    if (label === 'Wrote') {
      if (typeof input.content !== 'string') return undefined;
      const body = collectPreview(codeRows(input.content, geometry?.digits), false, geometry?.digits);
      const first = body.unified[0];
      oldLanguage = undefined;
      nextLanguage = first && first.kind !== 'gap' ? shebangLanguage(first.text) : undefined;
      return { path: input.path, view: { label, mode, lines: [], preview: true, note: input.note }, previewBody: { ...body, sourceRows: body.moreUnified ? undefined : body.unified.length, nextLanguage }, sources: [] };
    }
    if (input.kind === 'write') mode = label === 'Created' ? 'code' : 'diff';
    const { format } = decoded, saved = input.saved;
    previewBody = mode === 'code' ? { unified: code.rows, digits: geometry?.digits ?? String(code.max).length, sourceRows, moreUnified: code.count > FILE_CARD_PREVIEW_ROWS, moreSplit: false }
      : { ...diff, sourceRows, split: (geometry?.mixed ?? (add && remove)) ? diff.split : undefined,
        preceding: format !== 'inline' && saved ? () => precedingDiff(saved, format) : undefined };
  }
  return { path: input.path, view: { label, mode, lines: [], preview: true, note: input.note }, previewBody: { ...previewBody, oldLanguage, nextLanguage }, sources: [] };
}
function* precedingDiff(saved: NonNullable<FileCardInput['saved']>, format: 'numbered' | 'unified'): Generator<RawDiffLine> {
  for (const row of readSavedDiff({ value: saved.value, format })) if (row !== newFormat) yield row;
}

function readPresentation(input: FileCardInput, logicalOnly: boolean): SourceFileView | undefined {
  if (!input.complete) return undefined;
  if (input.viewMode === "preview") return { label: "Read", mode: "code", lines: [], preview: true };
  const rows = input.readRows ?? [];
  const languageHint = rows[0]?.line === 1 ? shebangLanguage(rows[0].text) : undefined;
  const lines = rows.map((row, index): DiffLine => ({ kind: " ", ...sourceText(clean(row.text), logicalOnly), next: row.line,
    ...(row.sourceOnly ? { sourceOnly: true } : {}), ...(index === 0 && languageHint ? { languageHint } : {}) }));
  return { label: "Read", mode: "code", lines };
}
/** Classify supplied rows before projecting context; validation-only calls never materialize code. */
export function filePresentation(input: FileCardInput, content = true, logicalOnly = false): SourceFileView | undefined {
  if (input.kind === 'read') return readPresentation(input, logicalOnly);
  if (input.kind === 'edit') {
    const diff = savedDiff(input.saved, input.failed, content);
    return diff === 'inline' ? { label: 'Edited', mode: 'inline', lines: [] } :
      diff ? { label: 'Edited', mode: 'diff', lines: diff.map(line => materializeRow(line, logicalOnly, true)) } : undefined;
  }
  if (!input.complete || input.failed) return undefined;
  const suppliedCode = (): SourceFileView | undefined => {
    if (typeof input.content !== "string") return undefined;
    const lines: DiffLine[] = [];
    if (content && input.content.length) {
      let next = 1;
      for (const text of sourceRows(input.content)) {
        const candidate = next === 1 ? shebangLanguage(text) : undefined;
        lines.push({ kind: " ", ...sourceText(cleanFileBodyText(text), logicalOnly), next: next++, ...(candidate ? { languageHint: candidate } : {}) });
      }
    }
    return { label: 'Wrote', mode: 'code', lines, note: input.note };
  };
  if (input.truncated === true || input.knownChange === 'Wrote') return suppliedCode();
  const kinds = input.knownChange ? undefined : new Set<" " | "+" | "-">();
  const diff = savedDiff(input.saved, false, content, kinds);
  if (!diff) return undefined;
  if (diff === 'inline') return suppliedCode();
  const label = input.knownChange ?? writeChange(kinds!.has('+'), kinds!.has('-'), kinds!.has(' '));
  if (label === 'Wrote') return suppliedCode();
  const projectDiffControls = label !== 'Created';
  return { label, mode: label === 'Created' ? 'code' : 'diff',
    lines: diff.map(line => materializeRow(line, logicalOnly, projectDiffControls)) };
}

/** Lifecycle/demand preparation, never classifier work or a render-time callback.
 * Sources retain tabs and include all available context. Positions prove continuity;
 * explicit omissions always reset it. Missing source is not reconstructed/read.
 */
export function prepareFileCard(input: FileCardInput, logicalOnly = false): PreparedFileCard | undefined {
  if (!input.complete || !input.path) return undefined;
  if (input.kind !== 'read' && input.viewMode === 'preview' && (input.kind !== 'edit' || input.saved || !input.establishedEdit)) {
    const preview = previewCard(input);
    if (preview) return preview;
  } else {
    const view = filePresentation(input, true, logicalOnly);
    if (view) return { path: input.path, view, sources: logicalOnly ? [] : fileSources(view), ...(input.note ? { previewNote: input.note } : {}) };
  }
  if (input.establishedEdit && input.saved && !input.failed) {
    return { path: input.path, view: { label: 'Edited', mode: 'service', lines: [], diffUnavailable: true }, sources: [] };
  }
}
