import { Marked, stripTerminalSequences } from '@earendil-works/pi-tui';

const open = '<system-reminder>', close = '</system-reminder>';
type Tag = typeof open | typeof close;
type Marker = { tag: Tag; kind: 'reminder' | 'example' } | { tag: Tag; kind: 'codespan'; offset: number };
const delimiter = (text: string): Tag | undefined => text === open || text === close ? text : undefined;
type VisibleTag = { tag: Tag; first: number; end: number };

/** Keep literal occurrences in order too: an example can sit next to a real
 * notification. Marked keeps its last tokens on its tokenizer; don't retain it. */
function sourceMarkers(source: string, splitRaw = true): Marker[] {
  const markers: Marker[] = [];
  let blockEnd = 0;
  // Consume a standalone delimiter as one line. Marked's default HTML block
  // would otherwise swallow a following code example or comment up to a blank line.
  const lexer = new Marked();
  if (splitRaw) lexer.use({ extensions: [{ name: 'reminderDelimiter', level: 'block', tokenizer(text) {
    const raw = /^<\/?system-reminder>(?:\n|$)/u.exec(text)?.[0];
    if (raw) return { type: 'reminderDelimiter', raw };
  } }] });
  for (const block of lexer.lexer(source)) {
    const blockStart = blockEnd;
    blockEnd += block.raw.length;
    if (!block.raw.includes('system-reminder>')) continue;
    let inline: Map<number, Marker> | undefined;
    if (block.type === 'paragraph' && block.tokens) {
      let offset = 0;
      for (const token of block.tokens) {
        const end = offset + token.raw.length;
        if ((offset === 0 || block.raw[offset - 1] === '\n') && (end === block.raw.length || block.raw[end] === '\n')) {
          if (token.type === 'html' && 'inRawBlock' in token && !token.inRawBlock) {
            const tag = delimiter(token.raw);
            if (tag) (inline ??= new Map()).set(offset, { tag, kind: 'reminder' });
          } else if (token.type === 'codespan' && typeof token.text === 'string' && !token.raw.includes('\n')) {
            // Native Pi prints a code span without its backticks. Account for the
            // resulting delimiter row without treating it as a real boundary.
            const tag = delimiter(token.text);
            if (tag) (inline ??= new Map()).set(offset, { tag, kind: 'codespan', offset: blockStart + offset });
          }
        }
        offset = end;
      }
    }
    for (const match of block.raw.matchAll(/^.*<\/?system-reminder>.*$/gmu)) {
      const fromInline = inline?.get(match.index), tag = delimiter(match[0]);
      if (fromInline) markers.push(fromInline);
      else if (tag) markers.push({ tag, kind: block.type === 'reminderDelimiter' ? 'reminder' : 'example' });
    }
  }
  return markers;
}

/** Correlate whole native rows, not arbitrary occurrences in displayed prose.
 * Only a delimiter split at exactly the available width can continue on the next row. */
function visibleTags(rows: string[], width: number): VisibleTag[] {
  const tags: VisibleTag[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i]!.startsWith('<')) continue;
    for (const tag of [open, close] as const) {
      let pos = 0, end = i;
      while (pos < tag.length && rows[end] === tag.slice(pos, pos + width)) { pos += width; end++; }
      if (pos < tag.length) continue;
      tags.push({ tag, first: i, end }); i = end - 1; break;
    }
  }
  return tags;
}

/** Pi can hide a comment or wrap a code example's indentation away. Rejoin
 * split delimiters and consult the displayed Markdown context only when needed. */
function excludeExamples(rows: string[], tags: VisibleTag[]): VisibleTag[] {
  const display: string[] = [];
  for (let i = 0, j = 0; i < rows.length;) {
    const candidate = tags[j];
    if (candidate?.first === i) { display.push(candidate.tag); i = candidate.end; j++; }
    else display.push(rows[i++]!);
  }
  const observed = sourceMarkers(display.join('\n')).filter(m => m.kind !== 'codespan');
  if (observed.length !== tags.length || observed.some((marker, i) => marker.tag !== tags[i]!.tag)) return [];
  return tags.filter((_tag, i) => observed[i]!.kind === 'reminder');
}

/** Override foreground after native SGR while preserving attributes and OSC 8 links. */
function recolor(row: string, ink: string) {
  return ink + row.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|(?:\x1b\[[\d;:]*m)+/gu, sequence => sequence.startsWith('\x1b[') ? sequence + ink : sequence) + '\x1b[39m';
}

export function paintUserReminders(body: string[], source: string, width: number, foreground: () => string, transformed: boolean): void {
  if (!source.includes(open) || !source.includes(close)) return;
  const markers = sourceMarkers(source);
  if (!markers.some(m => m.kind === 'reminder' && m.tag === open)) return;
  // Splitting HTML for boundary recognition must not predict whether native Pi
  // removes backticks. Check their original Markdown context only when present.
  const code = markers.some(m => m.kind === 'codespan')
    ? new Set(sourceMarkers(source, false).flatMap(m => m.kind === 'codespan' ? [m.offset] : []))
    : undefined;
  const expected = markers.filter(m => m.kind === 'reminder' || (m.kind === 'codespan' && code?.has(m.offset)));
  const rows = body.map(row => stripTerminalSequences(row).trimEnd());
  let tags = visibleTags(rows, width);
  if (!tags.length) return;
  if (transformed || markers.some(m => m.kind === 'example') || tags.length !== expected.length) tags = excludeExamples(rows, tags);
  if (tags.length !== expected.length || tags.some((m, i) => m.tag !== expected[i]!.tag)) return;
  let first = 0, depth = 0, nested = false, ink: string | undefined;
  for (const [i, marker] of tags.entries()) {
    if (expected[i]!.kind !== 'reminder') continue;
    if (marker.tag === open) {
      if (depth++ === 0) { first = marker.first; nested = false; } else nested = true;
    } else if (depth > 0 && --depth === 0 && !nested) {
      ink ??= foreground();
      if (!ink) return;
      for (let i = first; i < marker.end; i++) body[i] = recolor(body[i]!, ink);
    }
  }
}
