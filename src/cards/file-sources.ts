import type { FileLogicalLine, FileSide, FileSource, FileSyntaxProjection, FileSyntaxRun, PreparedFileCard, SourceFileView } from './file-model.ts';

function sourceRow(line: FileLogicalLine, side: FileSide): line is Exclude<FileLogicalLine, { kind: 'gap' }> {
  return line.kind !== 'gap' && line[side] !== undefined && !line.unknownSources?.includes(side);
}

/** Topology only: all old-side fragments precede all next-side fragments. A gap
 * or unproven line continuity ends a fragment; opposite-side rows do not.
 * Dense zero-based ordinals always contain a positioned row, even empty text,
 * so materialized sources keep the same indices as cold descriptor keys. */
export function visitFileSegments(lines: readonly FileLogicalLine[],
  visit: (side: FileSide, ordinal: number, row: number, line: Exclude<FileLogicalLine, { kind: 'gap' }>) => void): void {
  let ordinal = 0;
  for (const side of ['old', 'next'] as const) {
    let previous: number | undefined, origin: number | undefined, active = false;
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]!;
      if (line.kind === 'gap') {
        if (!line.displayOnly) { if (active) ordinal++; previous = origin = undefined; active = false; }
        continue;
      }
      if (!sourceRow(line, side)) continue;
      const position = line[side]!;
      const nextOrigin = line.origins?.[side]?.index;
      if (!active || origin !== nextOrigin || position !== previous! + 1) { if (active) ordinal++; active = true; }
      visit(side, ordinal, index, line); origin = nextOrigin; previous = line.partial ? undefined : position;
    }
    if (active) ordinal++;
  }
}

/** Join only at the useful source boundary; lifecycle owners retain logical fragments. */
export function fileSources(view: SourceFileView): FileSource[] {
  const sources: FileSource[] = [];
  const hint = sourceHints(view);
  let side: FileSide = 'old', ordinal = -1, rows: number[] = [], parts: string[] = [];
  const flush = () => {
    const candidate = hint[side];
    if (rows.length) sources.push({ side, text: parts.join('\n'), rows, ...(candidate ? { languageHint: candidate } : {}) });
  };
  visitFileSegments(view.lines, (nextSide, segment, index, line) => {
    if (segment !== ordinal) {
      if (ordinal !== -1) { flush(); rows = []; parts = []; }
      side = nextSide; ordinal = segment;
    }
    rows.push(index); parts.push(line.logical);
  });
  flush();
  return sources;
}

function sourceHints(view: SourceFileView): Readonly<Record<FileSide, string | undefined>> {
  const first = (side: FileSide) => view.lines.find((line): line is Exclude<FileLogicalLine, { kind: 'gap' }> => line.kind !== 'gap' && line[side] === 1)?.languageHint;
  const old = view.languageHints?.old ?? first('old'), next = view.languageHints?.next ?? first('next');
  return { old: old ?? next, next: next ?? old };
}

function runParts(view: SourceFileView, run: FileSyntaxRun): () => string | undefined {
  let index = run.first, terminal = run.terminated;
  return () => {
    while (index <= run.last) {
      const line = view.lines[index++]!;
      if (sourceRow(line, run.side)) return line.logical;
    }
    if (terminal) { terminal = false; return ''; }
  };
}

/** Join only source ranges used by the prepared diff. Coordinates and requests
 * share the original ordinal, even when an unused fragment is skipped. */
export function projectedFileSources(view: SourceFileView, projection: FileSyntaxProjection) {
  const hints = sourceHints(view);
  return projection.runs.map(run => {
    const next = runParts(view, run), parts: string[] = [];
    for (let part; (part = next()) !== undefined;) parts.push(part);
    return { ordinal: run.ordinal, text: parts.join('\n'), languageHint: hints[run.side] };
  });
}

function sameRunText(old: SourceFileView, a: FileSyntaxRun, next: SourceFileView, b: FileSyntaxRun): boolean {
  let i = a.first, j = b.first;
  for (;;) {
    while (i <= a.last && !sourceRow(old.lines[i]!, a.side)) i++;
    while (j <= b.last && !sourceRow(next.lines[j]!, b.side)) j++;
    if (i > a.last || j > b.last) return i > a.last && j > b.last;
    const before = old.lines[i++]!, after = next.lines[j++]!;
    if (before.kind === 'gap' || after.kind === 'gap' || before.logical !== after.logical) return false;
  }
}

/** Compare the projected inputs, not operation objects or the visible row text. */
export function visitMatchingFileSources(old: PreparedFileCard, next: PreparedFileCard,
  sameCappedText: (before: () => string | undefined, after: () => string | undefined) => boolean,
  visit: (ordinal: number, languageHint?: string) => void): void {
  if (old.path !== next.path || !old.syntax || !next.syntax) return;
  const before = old.syntax.runs, oldHints = sourceHints(old.view), nextHints = sourceHints(next.view);
  let i = 0;
  for (const after of next.syntax.runs) {
    while (before[i] && before[i]!.ordinal < after.ordinal) i++;
    const same = before[i];
    if (same?.ordinal !== after.ordinal || same.side !== after.side || oldHints[same.side] !== nextHints[after.side]) continue;
    const sameBounds = old.view === next.view && same.first === after.first && same.last === after.last
      && same.terminated === after.terminated;
    const matches = sameBounds || (same.mayClip || after.mayClip
      ? sameCappedText(runParts(old.view, same), runParts(next.view, after))
      : same.terminated === after.terminated && sameRunText(old.view, same, next.view, after));
    if (matches) visit(after.ordinal, nextHints[after.side]);
  }
}
