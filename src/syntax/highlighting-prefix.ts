import { HIGHLIGHT_LIMITS } from '../highlighting/limits.ts';

/** UTF16 endpoint and UTF8 size without allocating or encoding the visible suffix.
 * LF terminates a logical line; a terminal LF does not add an empty extra line.
 * Unpaired surrogates cost the UTF8 replacement scalar's three bytes. */
export function highlightingPrefix(text: string, byteLimit: number): { end: number; bytes: number; lines: number; saturated: boolean } {
  let end = 0, bytes = 0, terminated = 0, tail = false;
  while (end < text.length && bytes < byteLimit && terminated < HIGHLIGHT_LIMITS.sourceLines) {
    const first = text.charCodeAt(end);
    const paired = first >= 0xd800 && first <= 0xdbff && end + 1 < text.length
      && text.charCodeAt(end + 1) >= 0xdc00 && text.charCodeAt(end + 1) <= 0xdfff;
    const size = paired ? 4 : first < 0x80 ? 1 : first < 0x800 ? 2 : 3;
    if (bytes + size > byteLimit) return { end, bytes, lines: terminated + Number(tail), saturated: true };
    bytes += size; end += paired ? 2 : 1;
    if (first === 10) { terminated++; tail = false; } else tail = true;
  }
  return { end, bytes, lines: terminated + Number(tail),
    saturated: bytes === byteLimit || terminated === HIGHLIGHT_LIMITS.sourceLines };
}

/** Compare the capped forms of LF-joined rows without building either joined input. */
export function sameHighlightingPrefix(before: () => string | undefined, after: () => string | undefined,
  byteLimit: number = HIGHLIGHT_LIMITS.sourceBytes): boolean {
  function* parts(next: () => string | undefined): Generator<readonly [string, number]> {
    let remaining = byteLimit, lines: number = HIGHLIGHT_LIMITS.sourceLines, first = true;
    for (let row; (row = next()) !== undefined;) {
      if (!first) {
        yield ['\n', 1];
        if (--remaining === 0 || --lines === 0) return;
      }
      first = false;
      if (!row) continue;
      const { end, bytes } = highlightingPrefix(row, remaining);
      if (end) yield [row, end];
      remaining -= bytes;
      if (!remaining || end < row.length) return;
    }
  }
  if (!byteLimit) return true;
  const a = parts(before), b = parts(after);
  for (;;) {
    const x = a.next(), y = b.next();
    if (x.done || y.done) return x.done === y.done;
    const [left, end] = x.value, [right, rightEnd] = y.value;
    if (end !== rightEnd) return false;
    if (end === left.length && end === right.length) {
      if (left !== right) return false;
      continue;
    }
    for (let i = 0; i < end; i++) if (left.charCodeAt(i) !== right.charCodeAt(i)) return false;
  }
}
