type FileRowKind = ' ' | '+' | '-' | 'gap';

export const FILE_CARD_PREVIEW_ROWS = 10;

export function splitFileBody(width: number, mixed: boolean): boolean { return width > 120 && mixed; }
export function fileGutter(width: number, digits: number, plain: boolean): number {
  const size = digits + (plain ? 2 : 4);
  return size < width ? size : 0;
}

export function visitFilePairs(rows: readonly { kind: FileRowKind; hunk?: number }[], split: boolean,
  pair: (oldIndex: number, nextIndex: number) => boolean, first = 0, end = rows.length): void {
  for (let i = first; i < end;) {
    const row = rows[i]!;
    if (!split || row.kind === ' ' || row.kind === 'gap') {
      const index = i++;
      if (!pair(index, index)) return;
      continue;
    }
    const start = i;
    while (i < end) {
      const next = rows[i]!;
      if (next.kind === ' ' || next.kind === 'gap' || next.hunk !== row.hunk) break;
      i++;
    }
    let before = start, after = start;
    while (before < i || after < i) {
      while (before < i && rows[before]!.kind !== '-') before++;
      while (after < i && rows[after]!.kind !== '+') after++;
      if ((before < i || after < i) && !pair(before < i ? before++ : -1, after < i ? after++ : -1)) return;
    }
  }
}
