import { colorToRgb, foregroundAnsi, indexedColor, rgbColor, type Color, type TerminalColorMode } from '@earendil-works/pi-tui';
import type { LiteralInk } from '../occipital/wire/style-types.ts';
import type { StyleBinding } from './style-materialization.ts';

const invalid = (): never => { throw new Error('invalid Pi binding prefix'); };

export function samplePiPrefix(prefix: string, channel: 'foreground' | 'background' = 'foreground'): StyleBinding & { readonly ink: LiteralInk } {
  const normal = channel === 'foreground' ? 30 : 40, bright = normal + 60, extended = normal + 8;
  let ink: LiteralInk = { kind: 'terminal-default' }, attributes = 0, offset = 0;
  while (offset < prefix.length) {
    if (prefix[offset] !== '\x1b' || prefix[offset + 1] !== '[') invalid();
    const end = prefix.indexOf('m', offset + 2);
    if (end < 0) invalid();
    const parts = prefix.slice(offset + 2, end).split(';').map(part => {
      if (part === '') return 0;
      if (!/^\d{1,3}$/.test(part)) return invalid();
      const value = Number(part);
      return value <= 255 ? value : invalid();
    });
    for (let i = 0; i < parts.length; i++) {
      const code = parts[i]!;
      if (code === 0) { ink = { kind: 'terminal-default' }; attributes = 0; }
      else if (code === 1 || code === 2 || code === 3 || code === 4) attributes |= code === 1 ? 1 : code === 2 ? 8 : code === 3 ? 2 : 4;
      else if (code === 9) attributes |= 16;
      else if (code === 29) attributes &= ~16;
      else if (code === 22) attributes &= ~(1 | 8);
      else if (code === 23) attributes &= ~2;
      else if (code === 24) attributes &= ~4;
      else if (code === normal + 9) ink = { kind: 'terminal-default' };
      else if (code >= normal && code <= normal + 7 || code >= bright && code <= bright + 7) {
        ink = { kind: 'indexed', index: code >= bright ? code - bright + 8 : code - normal };
      } else if (code === extended) {
        const mode = parts[++i];
        if (mode === 5 && i + 1 < parts.length) ink = { kind: 'indexed', index: parts[++i]! };
        else if (mode === 2 && i + 3 < parts.length) ink = { kind: 'rgb', r: parts[++i]!, g: parts[++i]!, b: parts[++i]! };
        else invalid();
      } else invalid();
    }
    offset = end + 1;
  }
  return Object.freeze({ ink: Object.freeze(ink), attributes, attribute_mask: 31 });
}

export function outputInk(color: Color, mode: TerminalColorMode): LiteralInk {
  return samplePiPrefix(foregroundAnsi(color, mode)).ink;
}

/** Indexed output uses Pi's conventional palette model, not a terminal query. */
export function inkColor(ink: LiteralInk): Color | undefined {
  if (ink.kind === 'terminal-default') return;
  const color = ink.kind === 'rgb' ? ink : indexedColor(ink.index);
  const { r, g, b } = colorToRgb(color);
  return rgbColor(r, g, b);
}
