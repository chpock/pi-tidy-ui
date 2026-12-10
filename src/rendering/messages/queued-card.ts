import { truncateToWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { cardGeometry, frameRows } from "../frame/card-frame.ts";
import type { CardTheme } from "../frame/card-theme.ts";
import { blockText, terminalRows } from "../text/plain-text.ts";

export interface QueuedCard {
  rows: string[];
  bodyRows: number;
  ellipsis: string[];
}

type CodeRange = [start: number, end: number];

function* inlineCodeRanges(text: string): Generator<CodeRange> {
  let opening = -1;
  for (const { 0: ticks, index } of text.matchAll(/`+/gu)) {
    if (ticks.length !== 1) continue;
    if (opening < 0) {
      let preceding = index;
      while (preceding > 0 && text[preceding - 1] === "\\") preceding--;
      if ((index - preceding) % 2 === 0) opening = index;
    } else {
      yield [opening + 1, index];
      opening = -1;
    }
  }
}

function wrapQueuedBody(text: string, width: number) {
  const rows: string[] = [], code = new Map<number, CodeRange[]>();
  const ranges = inlineCodeRanges(text);
  let range = ranges.next(), lineStart = 0;
  for (const line of text.split("\n")) {
    const firstRow = rows.length;
    const wrapped = terminalRows(line, width, Infinity, range.done ? undefined : (row, start, end, sourceStart, sourceEnd) => {
      const source = lineStart + sourceStart;
      while (!range.done && source >= range.value[1]) range = ranges.next();
      if (range.done || source < range.value[0] || lineStart + sourceEnd > range.value[1]) return;
      const rowIndex = firstRow + row;
      const spans = code.get(rowIndex);
      const last = spans?.at(-1);
      if (last?.[1] === start) last[1] = end;
      else if (spans) spans.push([start, end]);
      else code.set(rowIndex, [[start, end]]);
    });
    for (const row of wrapped) rows.push(row);
    lineStart += line.length + 1;
  }
  return { rows, code };
}

function paintQueuedBody(row: string, spans: CodeRange[] | undefined, theme: CardTheme, suffix = ""): string {
  if (!spans) return theme.fg("userMessageText", row + suffix);
  let painted = "", offset = 0;
  for (const [start, end] of spans) {
    if (start >= row.length) break;
    if (start > offset) painted += theme.fg("userMessageText", row.slice(offset, start));
    painted += theme.fg("mdCode", row.slice(start, end));
    offset = end;
  }
  const tail = row.slice(offset) + suffix;
  return tail ? painted + theme.fg("userMessageText", tail) : painted;
}

/** One owner's prepared rows; screen height only selects a prefix, never reparses text. */
export function prepareQueuedCard(text: string, mode: "Steering" | "Follow-up", hint: string,
  width: number, theme: CardTheme, outputPad: number): QueuedCard {
  const geometry = cardGeometry(width, outputPad), available = geometry.contentWidth;
  const paint = { border: (value: string) => theme.fg("customMessageLabel", value),
    panel: (value: string) => theme.bg ? theme.bg("userMessageBg", value) : value };
  const { rows: body, code } = wrapQueuedBody(blockText(text), available);
  const label = ` QUEUED · ${mode} `;
  const badge = (value: string) => theme.style && theme.colors?.customMessageLabel && theme.colors.userMessageBg
    ? theme.style(value, { bg: theme.colors.customMessageLabel, fg: theme.colors.userMessageBg })
    : theme.fg("customMessageLabel", `\x1b[7m${value}\x1b[27m`);
  const spans = [
    { text: label, paint: badge },
    ...(hint ? [
      { text: " ", paint: (value: string) => value },
      { text: "(", paint: (value: string) => theme.fg("dim", value) },
      { text: hint, paint: (value: string) => theme.fg("muted", value) },
      { text: ")", paint: (value: string) => theme.fg("dim", value) },
    ] : []),
  ];
  let offset = 0;
  const metadata = terminalRows(spans.map(span => span.text).join(""), available).map(row => {
    let start = 0, styled = "";
    for (const span of spans) {
      const first = Math.max(offset, start), last = Math.min(offset + row.length, start + span.text.length);
      if (last > first) styled += span.paint(span.text.slice(first - start, last - start));
      start += span.text.length;
    }
    offset += row.length;
    return styled;
  });
  const rows = frameRows(geometry, [...body.map((row, i) => paintQueuedBody(row, code.get(i), theme)), "", ...metadata], paint);
  // Clip the same plain prefix as before, and paint the synthetic ellipsis separately from the code.
  const ellipsis = body.slice(0, Math.min(5, body.length - 1)).map((row, i) => {
    const clipped = stripVTControlCharacters(truncateToWidth(row + "…", available, "…"));
    const ending = paintQueuedBody(clipped.slice(0, -1), code.get(i), theme, clipped.slice(-1));
    return frameRows(geometry, [ending], paint)[1]!;
  });
  return { rows, bodyRows: body.length, ellipsis };
}

/** A soft whole-block budget: all cards survive even when their minimum cannot fit. */
export function projectQueuedCards(cards: readonly QueuedCard[], screenRows: number): string[][] {
  const budget = Math.max(10, Math.floor(screenRows / 3));
  const shown = cards.map(card => card.bodyRows);
  // One outside row before every card, including Pi's existing leading spacer.
  let total = cards.reduce((sum, card) => sum + card.rows.length + 1, 0);
  for (let cap = 5; cap >= 1 && total > budget; cap--) {
    for (let index = 0; index < cards.length && total > budget; index++) {
      const next = Math.min(shown[index]!, cap);
      total -= shown[index]! - next; shown[index] = next;
    }
  }
  const blocks: string[][] = [];
  for (let index = 0; index < cards.length; index++) {
    const card = cards[index]!, count = shown[index]!;
    const rows = index === 0 ? [] : [""]; // Pi's own spacer supplies the first outside row.
    rows.push(card.rows[0]!);
    for (let line = 0; line < count; line++) rows.push(line === count - 1 && count < card.bodyRows
      ? card.ellipsis[line]! : card.rows[line + 1]!);
    for (let line = card.bodyRows + 1; line < card.rows.length; line++) rows.push(card.rows[line]!);
    blocks.push(rows);
  }
  return blocks;
}
