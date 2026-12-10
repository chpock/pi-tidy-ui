import { sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
import { cardGeometry, frameRows } from "../frame/card-frame.ts";
import type { CardTheme } from "../frame/card-theme.ts";
import { paintUserReminders } from './user-reminders.ts';

// Pi's user-message renderer places these zones on its two vertical padding rows.
const ZONE_START = "\x1b]133;A\x07";
const ZONE_END = "\x1b]133;B\x07\x1b]133;C\x07";

/** Reframe native Markdown, not its source: preserve transforms, syntax colors and links. */
export function renderUserCard<Owner extends object, NativeRows extends readonly string[]>(owner: Owner, width: number, padding: number, theme: CardTheme,
  renderNative: (this: Owner, width: number) => NativeRows, outputPad = padding,
  reminder?: { source: string; transformed: boolean; ownedForeground(): string | undefined }): { rows: NativeRows | string[] } {
  const geometry = cardGeometry(width, outputPad);
  if (!geometry.width) return { rows: [] };
  // The native Markdown removes its own horizontal padding before wrapping/transforming.
  const native = renderNative.call(owner, geometry.contentWidth + 2 * padding);
  if (!native.length) return { rows: [] };
  if (native.length < 2 || !native[0]!.startsWith(ZONE_START) || !native.at(-1)!.startsWith(ZONE_END))
    throw new Error("User-message terminal-zone/padding contract is incompatible");
  // Pi can omit all Markdown content (e.g. an HTML comment) but keep both zones.
  if (native.length === 2) return { rows: renderNative.call(owner, width) };
  const content = native.slice(1, -1);
  // Image protocols cannot be moved like text. Impossible narrow native glyphs are
  // delegated too, rather than clipped to make the frame fit.
  if (content.some((row) => row.includes("\x1b_G") || row.includes("\x1b]1337;File=")))
    return { rows: renderNative.call(owner, width) };
  const body = content.map((row) => sliceByColumn(row, padding, Math.max(0, visibleWidth(row) - 2 * padding)));
  if (body.some((row) => visibleWidth(row) > geometry.contentWidth)) return { rows: renderNative.call(owner, width) };
  if (reminder) paintUserReminders(body, reminder.source, geometry.contentWidth, () => reminder.ownedForeground()
    // Pi emits the foreground opener before any optional faint attribute.
    ?? /^\x1b\[(?:3[0-79]|9[0-7]|38;[\d;]+)m/u.exec(theme.fg('muted', '\0'))?.[0] ?? '', reminder.transformed);
  const rows = frameRows(geometry, body, {
    border: (text) => theme.fg("customMessageLabel", text),
    panel: (text) => theme.bg ? theme.bg("userMessageBg", text) : text,
  });
  rows[0] = ZONE_START + rows[0];
  rows[rows.length - 1] = ZONE_END + rows[rows.length - 1];
  return { rows };
}
