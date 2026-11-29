import type { FileLogicalLine, FileSide, FileSource, FileSyntaxProjection, SourceFileView } from './file-model.ts';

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

/** Join only source ranges used by the prepared diff. Coordinates and requests
 * share the original ordinal, even when an unused fragment is skipped. */
export function projectedFileSources(view: SourceFileView, projection: FileSyntaxProjection) {
  const hints = sourceHints(view);
  return projection.runs.map(({ ordinal, side, first, last, terminated }) => {
    const parts: string[] = [];
    for (let index = first; index <= last; index++) {
      const line = view.lines[index]!;
      if (sourceRow(line, side)) parts.push(line.logical);
    }
    if (terminated) parts.push('');
    return { ordinal, text: parts.join('\n'), languageHint: hints[side] };
  });
}
