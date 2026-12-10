import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";

/** Display only: keep indentation and joining marks, remove terminal/bidi controls. */
export function blockText(value: string): string {
  return stripVTControlCharacters(stripTerminalSequences(value)).replace(/\r\n?/gu, "\n")
    .replace(/\p{Bidi_Control}/gu, "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f]/gu, "");
}
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** The visitor maps displayed UTF-16 ranges back to whole source graphemes. */
export function terminalRows(line: string, width: number, limit = Infinity,
  visit?: (rowIndex: number, start: number, end: number, sourceStart: number, sourceEnd: number) => void): string[] {
  const rows: string[] = [];
  let row = "", columns = 0;
  function append(segment: string, sourceStart: number, sourceEnd = sourceStart + segment.length) {
    let size = visibleWidth(segment);
    if (size > width) { segment = "�"; size = 1; }
    if (columns + size > width) {
      rows.push(row); row = ""; columns = 0;
      if (rows.length >= limit) return false;
    }
    visit?.(rows.length, row.length, row.length + segment.length, sourceStart, sourceEnd);
    row += segment; columns += size; return true;
  }
  for (const { segment, index } of graphemes.segment(line)) {
    if (segment === "\t") {
      const spaces = 8 - columns % 8;
      for (let space = 0; space < spaces; space++) if (!append(" ", index)) return rows;
    } else if (!append(segment, index)) return rows;
  }
  rows.push(row);
  return rows;
}
