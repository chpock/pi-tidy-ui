import { colorToRgb, type Color, type TerminalColorMode } from '@earendil-works/pi-tui';
import { inkColor, outputInk, type samplePiPrefix } from '../appearance/terminal-ink.ts';

/** Public prefixes provide ink/typography; authored kind distinguishes a concrete
 * color quantized for output from a user-authored terminal palette reference. */
export function effectiveColor(sample: ReturnType<typeof samplePiPrefix>, authored: Color | undefined,
  mode: TerminalColorMode): Color | undefined {
  if (!authored || authored.kind === 'indexed' || sample.attributes & 8 || sample.ink.kind === 'terminal-default') return;
  const color = inkColor(sample.ink);
  return color && inkColor(outputInk(color, mode));
}

export function luminance(color: Color): number {
  const { r, g, b } = colorToRgb(color);
  const channel = (n: number) => n / 255 <= 0.04045 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4;
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
export function contrast(a: number, b: number): number { return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }
