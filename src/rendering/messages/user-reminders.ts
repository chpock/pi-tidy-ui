import { Marked, stripTerminalSequences, wrapTextWithAnsi, type Token } from '@earendil-works/pi-tui';
import type { CardTheme } from '../frame/card-theme.ts';

const open = '<system-reminder>', close = '</system-reminder>';
type Tag = typeof open | typeof close;
type Marker = { tag: Tag; kind: 'reminder' | 'continuation' | 'example' | 'codespan'; offset: number };
const delimiter = (text: string): Tag | undefined => text === open || text === close ? text : undefined;
type VisibleTag = { tag: Tag; first: number; end: number };

function exactLine(source: string, offset: number, tag: Tag): boolean {
  const end = offset + tag.length;
  return (offset === 0 || source[offset - 1] === '\n') && source.startsWith(tag, offset)
    && (end === source.length || source[end] === '\n');
}

/** The lexer can consume source without emitting a token (duplicate link definitions).
 * Observe where each top-level block starts before any token normalization. */
function lexBlocks(source: string, splitRaw: boolean) {
  const starts: number[] = [];
  let top: Token[] | undefined, previous = 0;
  const lexer = new Marked().use({ extensions: [{ name: 'reminderDelimiter', level: 'block', tokenizer(text, tokens) {
    top ??= tokens;
    if (tokens === top) {
      if (tokens.length > starts.length) starts.push(previous);
      previous = source.length - text.length;
    }
    if (splitRaw) {
      const raw = /^<\/?system-reminder>(?:\n|$)/u.exec(text)?.[0];
      if (raw) return { type: 'reminderDelimiter', raw };
    }
  } }] });
  return lexer.lexer(source).map((block, index) => ({ block, start: starts[index] ?? previous }));
}

/** Splitting the opener can change how Marked reads the preview.
 * Check for a literal tag in the original HTML block, or a tag that starts
 * its own HTML block after native Markdown breaks out of the preview. */
function recoverContinuations(source: string, markers: Marker[], candidates: Set<Marker>): void {
  let next = 0;
  for (const { block, start } of lexBlocks(source, false)) {
    const end = start + block.raw.length;
    while (next < markers.length && markers[next]!.offset < start) next++;
    const first = markers[next];
    const nativeTag = block.type === 'html' && first?.offset === start && source.startsWith(block.raw, start) ? first : undefined;
    const inNotice = nativeTag?.tag === open && nativeTag.kind === 'reminder';
    // Pi can hide HTML comments, so a tag in one cannot prove a visible boundary.
    const comments = inNotice ? block.raw.matchAll(/<!--[\s\S]*?(?:-->|$)/gu) : undefined;
    let comment = comments?.next().value;
    while (next < markers.length && markers[next]!.offset < end) {
      const marker = markers[next++]!, relative = marker.offset - start;
      while (comment && relative >= comment.index + comment[0].length) comment = comments?.next().value;
      if ((inNotice || marker === nativeTag) && (!comment || relative < comment.index) && candidates.has(marker)) {
        marker.kind = 'continuation';
      }
    }
  }
}

/** Keep literal occurrences in order too: an example can sit next to a real
 * notification. Marked keeps its last tokens on its tokenizer; don't retain it. */
function sourceMarkers(source: string, { recover = false, splitRaw = true } = {}): Marker[] {
  source = source.replace(/\r\n?/gu, '\n');
  const markers: Marker[] = [], candidates = recover ? new Set<Marker>() : undefined;
  // A plain HTML block can swallow a code example or comment up to a blank line.
  for (const { block, start: blockStart } of lexBlocks(source, splitRaw)) {
    if (!block.raw.includes('system-reminder>')) continue;
    let inline: Map<number, Marker> | undefined;
    if (block.type === 'paragraph' && block.tokens) {
      let offset = 0;
      for (const token of block.tokens) {
        const end = offset + token.raw.length;
        if ((offset === 0 || block.raw[offset - 1] === '\n') && (end === block.raw.length || block.raw[end] === '\n')) {
          const tag = delimiter(token.raw), absolute = blockStart + offset;
          if (tag && token.type === 'html' && 'inRawBlock' in token && !token.inRawBlock && exactLine(source, absolute, tag)) {
            (inline ??= new Map()).set(offset, { tag, kind: 'reminder', offset: absolute });
          } else if (token.type === 'codespan' && typeof token.text === 'string' && !token.raw.includes('\n')) {
            // Native Pi prints a code span without its backticks. Account for the
            // resulting delimiter row without treating it as a real boundary.
            const tag = delimiter(token.text);
            if (tag) (inline ??= new Map()).set(offset, { tag, kind: 'codespan', offset: absolute });
          }
        }
        offset = end;
      }
    }
    for (const match of block.raw.matchAll(/^.*<\/?system-reminder>.*$/gmu)) {
      const fromInline = inline?.get(match.index), tag = delimiter(match[0]);
      if (fromInline) { markers.push(fromInline); continue; }
      if (!tag) continue;
      const offset = blockStart + match.index, exact = exactLine(source, offset, tag);
      const marker: Marker = { tag, kind: block.type === 'reminderDelimiter' && exact ? 'reminder' : 'example', offset };
      markers.push(marker);
      if (exact && (block.type === 'list' || block.type === 'blockquote')) candidates?.add(marker);
    }
  }
  if (candidates?.size && markers.some(m => m.kind === 'reminder' && m.tag === open)) {
    recoverContinuations(source, markers, candidates);
  }
  return markers;
}

const hasBothTags = (source: string) => source.includes(open) && source.includes(close);
const piTab = '   ';
const markdownTabs = (text: string) => text.replace(/\t/gu, piTab);

function messageMarkers(source: string) {
  const markers = sourceMarkers(source, { recover: true });
  if (markers.some(m => m.kind === 'reminder' && m.tag === open)) return markers;
}

/** Keep marker indices so native Markdown can use its verified row correspondence. */
function* reminderPairs(markers: Marker[]): Generator<[first: number, last: number]> {
  let first = 0, depth = 0, nested = false;
  for (const [i, marker] of markers.entries()) {
    if (marker.kind === 'example' || marker.kind === 'codespan') continue;
    if (marker.tag === open) {
      if (depth++ === 0) { first = i; nested = false; } else nested = true;
    } else if (depth > 0 && --depth === 0 && !nested) yield [first, i];
  }
}

/** Pi expands tabs before parsing. Splitting a raw notification at its opener
 * must not turn tab-indented output into a new Markdown fence. */
function queuedMarkerSource(text: string): string {
  if (!text.includes('\t')) return text;
  const expanded = markdownTabs(text);
  const notices = lexBlocks(expanded, false).filter(({ block }) => block.type === 'html' && block.raw.startsWith(open + '\n'));
  if (!notices.length) return expanded;
  let next = 0, shift = 0;
  return text.replace(/\t/gu, (_, offset: number) => {
    const position = offset + shift;
    shift += piTab.length - 1;
    while (next < notices.length && position >= notices[next]!.start + notices[next]!.block.raw.length) next++;
    return next < notices.length && position >= notices[next]!.start ? '\t' : piTab;
  });
}

/** Literal previews use terminal tab stops, so transfer the decision by line. */
export function* reminderLines(text: string): Generator<boolean> {
  if (!hasBothTags(text)) return;
  const source = queuedMarkerSource(text), markers = messageMarkers(source);
  if (!markers) return;
  let start = 0;
  for (const [first, last] of reminderPairs(markers)) {
    while (start <= markers[last]!.offset) {
      yield start >= markers[first]!.offset;
      const newline = source.indexOf('\n', start);
      if (newline < 0) return;
      start = newline + 1;
    }
  }
}

/** Only a delimiter split at exactly the available width can continue on the next row. */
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

/** After a transform, a wrapped literal can be the only remaining visible tag. */
function ambiguousTransformedContinuation(source: string, expected: Marker[], width: number): boolean {
  const continued = new Set(expected.flatMap(m => m.kind === 'continuation' ? [m.tag] : []));
  if (!continued.size) return false;
  for (const { 0: line } of source.matchAll(/^.*<\/?system-reminder>.*$/gmu)) {
    if (delimiter(line)) continue;
    const wrapped = wrapTextWithAnsi(markdownTabs(line), width).map(row => stripTerminalSequences(row).trimEnd());
    if (visibleTags(wrapped, width).some(m => continued.has(m.tag))) return true;
  }
  return false;
}

/** Rejoin split tags for context, but a display-only continuation cannot supply
 * a boundary that was not a continuation in the source. */
function excludeExamples(rows: string[], tags: VisibleTag[], expected: Marker[]): VisibleTag[] {
  const display: string[] = [];
  for (let i = 0, j = 0; i < rows.length;) {
    const candidate = tags[j];
    if (candidate?.first === i) { display.push(candidate.tag); i = candidate.end; j++; }
    else display.push(rows[i++]!);
  }
  const recover = expected.some(m => m.kind === 'continuation');
  const observed = sourceMarkers(display.join('\n'), { recover }).filter(m => m.kind !== 'codespan');
  if (observed.length !== tags.length || observed.some((marker, i) => marker.tag !== tags[i]!.tag)) return [];
  const matches = (mark: Marker, target: Marker) => mark.tag === target.tag && mark.kind !== 'example'
    && (mark.kind !== 'continuation' || target.kind === 'continuation');
  const first: number[] = [];
  let i = 0, strict = 0;
  for (const target of expected) {
    while (i < observed.length && !matches(observed[i]!, target)) i++;
    if (i === observed.length) return [];
    if (observed[i]!.kind === 'reminder') strict++;
    first.push(i++);
  }
  if (strict !== observed.filter(m => m.kind === 'reminder').length) return [];
  // Agree from both ends so an additional literal tag cannot take a real tag's place.
  i = observed.length - 1;
  for (let j = expected.length - 1; j >= 0; j--) {
    while (i >= 0 && !matches(observed[i]!, expected[j]!)) i--;
    if (i-- !== first[j]) return [];
  }
  return first.map(index => tags[index]!);
}

/** Override foreground after native SGR while preserving attributes and OSC 8 links. */
function recolor(row: string, ink: string) {
  return ink + row.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|(?:\x1b\[[\d;:]*m)+/gu, sequence => sequence.startsWith('\x1b[') ? sequence + ink : sequence) + '\x1b[39m';
}

export function reminderForeground(theme: CardTheme, owned: string | undefined): string {
  // Pi emits the foreground opener before any optional faint attribute.
  return owned ?? /^\x1b\[(?:3[0-79]|9[0-7]|38;[\d;]+)m/u.exec(theme.fg('muted', '\0'))?.[0] ?? '';
}

export function paintUserReminders(body: string[], source: string, width: number, foreground: () => string, transformed: boolean): void {
  if (!hasBothTags(source)) return;
  const markers = messageMarkers(source);
  if (!markers) return;
  // Splitting HTML for boundary recognition must not predict whether native Pi
  // removes backticks. Check their original Markdown context only when present.
  const code = markers.some(m => m.kind === 'codespan')
    ? new Set(sourceMarkers(source, { splitRaw: false }).flatMap(m => m.kind === 'codespan' ? [m.offset] : []))
    : undefined;
  const expected = markers.filter(m => m.kind === 'reminder' || m.kind === 'continuation' || (m.kind === 'codespan' && code?.has(m.offset)));
  const rows = body.map(row => stripTerminalSequences(row).trimEnd());
  let tags = visibleTags(rows, width);
  if (!tags.length || (transformed && ambiguousTransformedContinuation(source, expected, width))) return;
  if (transformed || markers.some(m => m.kind === 'example') || tags.length !== expected.length) tags = excludeExamples(rows, tags, expected);
  if (tags.length !== expected.length || tags.some((m, i) => m.tag !== expected[i]!.tag)) return;
  let ink: string | undefined;
  for (const [first, last] of reminderPairs(expected)) {
    ink ??= foreground();
    if (!ink) return;
    for (let i = tags[first]!.first; i < tags[last]!.end; i++) body[i] = recolor(body[i]!, ink);
  }
}
