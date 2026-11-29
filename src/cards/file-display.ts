import { stripVTControlCharacters } from 'node:util';
import { stripTerminalSequences } from '@earendil-works/pi-tui';
import type { FileDisplayLine } from './file-model.ts';

// Display-only maximum on each side of a change; metadata may supply fewer rows.
const DIFF_CONTEXT_LINES = 3;

const unsafeUnit = /[\p{Bidi_Control}\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b\u2060-\u206f]/u;

/** Display-only cleaning. Preserve code whitespace; no file reads or proposal diffing. */
export function cleanFileDisplayText(value: string): string {
  return stripVTControlCharacters(stripTerminalSequences(value)).replace(new RegExp(unsafeUnit, 'gu'), '');
}

// Successful file bodies share these row-local control rules in both views.
// Node's stripVTControlCharacters has changed its matching rules between versions.
function fileControlSkipper(value: string): (start: number) => number {
  const piCsiEnd = /[mGKHJ]/g, piStringEnd = /\x07|\x1b\\/g;
  // Match Pi's CSI and string terminators before Node VT processing. Retain
  // no substring for a removed payload. Once no terminator remains, no later
  // candidate of that kind in this row can match either.
  let lastCsi = value.length, lastString = value.length;
  function outsidePi(pos: number): number {
    while (value[pos] === '\x1b') {
      const next = value[pos + 1], csi = next === '[';
      const end = csi ? piCsiEnd : next === ']' || next === '_' ? piStringEnd : undefined;
      if (!end || pos + 2 >= (csi ? lastCsi : lastString)) break;
      end.lastIndex = pos + 2;
      if (!end.exec(value)) { if (csi) lastCsi = pos + 2; else lastString = pos + 2; break; }
      pos = end.lastIndex;
    }
    return pos;
  }
  // A normal Pi escape is removed above before looking at the next visible
  // unit. A remaining introducer can still start a VT sequence. Examine
  // only the input on which that decision depends, through the same Pi filter.
  const vtPrefix = /[\[\]()#;?]/u, vtFinal = /[\dA-PR-TZcf-nq-uy=><~]/u;
  const isDigit = (i: number) => value[i]! >= '0' && value[i]! <= '9';
  const stringTerminator = /\x1b\\|\x9c/g;
  let stringSearchEnd = value.length, oscSearchEnd = value.length;
  function vtEnd(first: number): number {
    let next = outsidePi(first + 1);
    if (value[first] === '\x1b') {
      if (value[next] === '\\') return next + 1;
      // Keep complete DCS and SOS strings out of the body; an incomplete
      // string still takes the same fallback as other unrecognized escapes.
      if ((value[next] === 'P' || value[next] === 'X') && next + 1 < stringSearchEnd) {
        stringTerminator.lastIndex = next + 1;
        if (stringTerminator.exec(value)) return stringTerminator.lastIndex;
        stringSearchEnd = next + 1;
      }
    }
    if (value[first] === '\x1b' && value[next] === ']' && next < oscSearchEnd) {
      let escape = false;
      for (let i = outsidePi(next + 1); i < value.length; i = outsidePi(i + 1)) {
        const unit = value[i];
        if (unit === '\x07' || unit === '\x9c' || escape && unit === '\\') return i + 1;
        escape = unit === '\x1b';
      }
      oscSearchEnd = next;
    }
    // The VT fallback permits a digit as the final byte.
    // Remember that fallback while trying up to four digits per parameter.
    while (next < value.length && vtPrefix.test(value[next]!)) next = outsidePi(next + 1);
    let fallback = first + 1;
    if (isDigit(next)) {
      do {
        for (let digits = 0; digits < 4 && isDigit(next); digits++) {
          fallback = next + 1;
          next = outsidePi(next + 1);
        }
        if (value[next] !== ';' && value[next] !== ':') break;
        next = outsidePi(next + 1);
      } while (next < value.length);
    }
    return next < value.length && vtFinal.test(value[next]!) ? next + 1 : fallback;
  }
  return start => {
    const afterPi = outsidePi(start);
    if (afterPi !== start) return afterPi;
    return value[start] === '\x1b' || value[start] === '\x9b' ? vtEnd(start) : start + 1;
  };
}

/** Read visible units on demand. Resume at an original offset after a proven grapheme boundary. */
export function* fileDisplayUnits(value: string, start: number): Generator<{ unit: string; end: number }, void> {
  const skip = fileControlSkipper(value);
  let i = start;
  while (i < value.length) {
    const unit = value[i]!;
    if (unsafeUnit.test(unit)) i = skip(i);
    else yield { unit, end: ++i };
  }
}

/** Consume a complete successful file row, copying safe spans rather than yielding each unit. */
export function cleanFileBodyText(value: string): string {
  const unsafe = new RegExp(unsafeUnit, 'gu');
  let match = unsafe.exec(value);
  if (!match) return value;
  const skip = fileControlSkipper(value);
  let start = 0, text = '';
  do {
    text += value.slice(start, match.index);
    unsafe.lastIndex = start = skip(match.index);
  } while ((match = unsafe.exec(value)));
  return text + value.slice(start);
}

export function fileRowNumber(row: FileDisplayLine): number {
  return row.kind === 'gap' ? 0 : Math.max(row.old ?? 0, row.next ?? 0);
}

type Gap = Extract<FileDisplayLine, { kind: 'gap' }>;
export type ContextRow = Gap | Pick<Exclude<FileDisplayLine, Gap>, 'kind' | 'hunk'>;
const omission: Gap = Object.freeze({ kind: 'gap' });

function changeInHunk(row: ContextRow | undefined, hunk: number | undefined): boolean {
  return !!row && (row.kind === '+' || row.kind === '-') && row.hunk === hunk;
}

function* contextWindows<T extends ContextRow>(lines: Iterable<T>): Generator<T | Gap> {
  const source = lines[Symbol.iterator]();
  try {
    let previous: T | undefined, current = source.next();
    while (!current.done) {
      const first = current.value;
      if (first.kind !== ' ') {
        yield first; previous = first; current = source.next(); continue;
      }
      const before = changeInHunk(previous, first.hunk);
      let head = before ? DIFF_CONTEXT_LINES : 0, omitted = false;
      const tail: T[] = [];
      do {
        const line = current.value;
        if (head) { head--; yield line; }
        else if (!DIFF_CONTEXT_LINES) omitted = true;
        else {
          if (tail.length === DIFF_CONTEXT_LINES) { tail.shift(); omitted = true; }
          tail.push(line);
        }
        previous = line; current = source.next();
      } while (!current.done && current.value.kind === ' ' && current.value.hunk === first.hunk);
      if (!current.done && changeInHunk(current.value, first.hunk)) {
        if (before && omitted) yield omission;
        yield* tail;
      }
    }
  } finally { source.return?.(); }
}

/** Project available context without measuring source or joining separate hunks. */
export function* projectContext<T extends ContextRow>(lines: Iterable<T>, retainGapIdentity = false): Generator<T | Gap> {
  let started = false, gaps = 0;
  const originalGaps: (T | Gap)[] = [];
  for (const row of contextWindows(lines)) {
    if (row.kind === 'gap') {
      if (started) {
        if (retainGapIdentity) originalGaps.push(row);
        else gaps++;
      }
      continue;
    }
    yield* originalGaps; originalGaps.length = 0;
    for (; gaps > 0; gaps--) yield omission;
    started = true;
    yield row;
  }
}

export function contextRows<T extends ContextRow>(lines: Iterable<T>): (T | Gap)[] { return Array.from(projectContext(lines, true)); }


export function fileDiagnosticText(input: readonly { readonly line?: number; readonly message: string }[]): string[] {
  return input.map(diagnostic => {
    const location = Number.isSafeInteger(diagnostic.line) && diagnostic.line! > 0 ? ` [${diagnostic.line}]` : '';
    return `Error${location}: ${cleanFileDisplayText(diagnostic.message).replace(/\s+/gu, ' ')}`;
  });
}
