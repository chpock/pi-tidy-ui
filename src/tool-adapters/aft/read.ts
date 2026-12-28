import { literalReadRows, prepareFileCard, sourceRows } from '../../cards/file-input.ts';
import type { FileCardInput, FileLimitNotice, ToolResultSummary } from '../../cards/file-model.ts';
import type { FileToolReader, ToolAdapter, ToolCallSnapshot } from '../contracts.ts';
import { aftFileReader } from './file.ts';
import { readLimitNotice } from '../shared/file-reader.ts';
import { resultDetails as details } from '../shared/result-details.ts';

function textParts(call: ToolCallSnapshot): string[] {
  return call.result?.content?.filter(part => part.type === 'text' && typeof part.text === 'string').map(part => part.text!) ?? [];
}
function validCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function hasHashlineFields(data: Record<string, unknown>): boolean {
  return Object.hasOwn(data, 'hashline_tag') || Object.hasOwn(data, 'requested_path') || Object.hasOwn(data, 'hashline_tag_unavailable_reason');
}
type HashlinePayload = { readonly headerEnd: number; readonly hashline: boolean };
type NumberedMetadata = HashlinePayload & {
  readonly rawContent: string; readonly start: number; readonly count: number; readonly total?: number;
};
type ReadRow = { text: string; line?: number };
function hashlinePayload(data: Record<string, unknown>, content: string): HashlinePayload | undefined {
  if (!hasHashlineFields(data)) return { headerEnd: 0, hashline: false };
  const path = data.requested_path;
  if (typeof path !== 'string' || !path) return undefined;
  const tag = data.hashline_tag;
  if (tag === undefined) {
    if (!Object.hasOwn(data, 'hashline_tag') && content === '' && data.hashline_tag_unavailable_reason === 'requested range is empty' && !/[\r\n]/u.test(path)) {
      return { headerEnd: 0, hashline: true };
    }
    return undefined;
  }
  if (typeof tag !== 'string' || tag.length !== 4 || path.length + 8 > content.length ||
      !/^[0-9a-f]{4}$/iu.test(tag) || /[\r\n]/u.test(path) || Object.hasOwn(data, 'hashline_tag_unavailable_reason')) return undefined;
  const header = `[${path}#${tag}]`;
  if (!content.startsWith(header)) return undefined;
  const afterHeader = header.length;
  const separator = content.startsWith('\r\n', afterHeader) ? 2 : content.charAt(afterHeader) === '\n' ? 1 : 0;
  if (!separator) return undefined;
  return { headerEnd: afterHeader + separator, hashline: true };
}
function numberedRow(value: string, hashline: boolean): RegExpExecArray | null {
  return (hashline ? /^(\d+):(.*)$/su : /^ *(\d+): (.*)$/su).exec(value);
}
function numberedContinuation(value: string): boolean {
  return /^ *\d+:/u.test(value);
}
function numberedMetadata(call: ToolCallSnapshot): NumberedMetadata | undefined {
  const data = details(call), rawContent = data.content, start = data.start_line, end = data.end_line, count = data.lines_read;
  const saved = call.result?.content;
  if (!call.hasResult || call.partial || call.resultFailed || !saved || saved.some(part => part.type === 'image') ||
      data.success !== true || typeof rawContent !== 'string') return undefined;
  const payload = hashlinePayload(data, rawContent);
  if (!payload || !validCoordinate(start) || start < 1 || !validCoordinate(end) || !validCoordinate(count)) return undefined;
  const total = data.total_lines;
  if (count === 0) {
    const first = saved[0];
    if (saved.length !== 1 || first?.type !== 'text' || typeof first.text !== 'string' || first.text !== rawContent ||
        !validCoordinate(total) || total !== 0 || data.complete !== true || data.truncated !== false || data.byte_size !== 0 ||
        start !== end || payload.headerEnd !== rawContent.length) return undefined;
  } else if (end < start || end - start + 1 !== count ||
      Object.hasOwn(data, 'total_lines') && (!validCoordinate(total) || end > total)) return undefined;
  return { ...payload, rawContent, start, count, total: validCoordinate(total) ? total : undefined };
}

function emptyReadSummary(call: ToolCallSnapshot): ToolResultSummary | undefined {
  if (details(call).lines_read !== 0) return undefined;
  return numberedMetadata(call)?.count === 0 ? { suffix: '[empty file]' } : undefined;
}
function isScanGap(value: unknown): boolean {
  return value === 'line or response scan budget' ||
    value === 'line or response scan budget; narrow: earlier start_line, smaller range' ||
    value === 'line or response scan budget; narrow: earlier startLine, smaller range';
}
function limitEnvelope(call: ToolCallSnapshot) {
  const data = details(call), { content, start_line: start, end_line: end, lines_read: count } = data;
  if (!call.hasResult || call.partial || call.resultFailed || data.success !== true ||
      typeof content !== 'string' || !validCoordinate(start) || start < 1 || !validCoordinate(end) || !validCoordinate(count)) return;
  const scanGap = isScanGap(data.scan_gap);
  // AFT 0.77 ends a zero-row scan just before its start; older replies used equal endpoints.
  if (count === 0 && scanGap) {
    if (end !== start - 1 && end !== start || data.complete !== false ||
        Object.hasOwn(data, 'hashline_tag') || !content.startsWith('shown 0 of at least ')) return;
  } else if (end - start !== Math.max(0, count - 1)) return;
  return { data, content, start, end, count, hashline: hasHashlineFields(data), scanGap };
}

function noBodyReadLimit(call: ToolCallSnapshot): FileLimitNotice | undefined {
  if (details(call).lines_read !== 0) return undefined;
  const envelope = limitEnvelope(call), saved = call.result?.content;
  if (!envelope || envelope.data.truncated !== true || saved?.length !== 1 || saved[0]?.type !== 'text' || saved[0].text !== envelope.content) return undefined;
  if (envelope.scanGap) return readLimitNotice('line or scan limit reached', true);
  const tail = envelope.data.read_output_tail, units = envelope.content.length;
  if (!envelope.hashline && validCoordinate(tail) &&
      (tail <= units || tail <= units * 3 && tail <= Buffer.byteLength(envelope.content))) return readLimitNotice('output size limit reached', true);
}

const hashlineOutputNotice = /^\.\.\. \(output (truncated at [1-9]\d{0,15}KB|cut at 2,000 lines), use start_line\/end_line to read sections; lines ([1-9]\d{0,15})-([1-9]\d{0,15}) are not addressable\)$/u;
const inlineClip = '... (truncated)';

function hashlineOutputReason(row: string, end: number, total: number, frozen: boolean) {
  if (!row.startsWith('... (output ')) return;
  const match = hashlineOutputNotice.exec(row);
  if (!match) return;
  const first = Number(match[2]), last = Number(match[3]);
  if (first !== end + 1 || !Number.isSafeInteger(last) || last < first || last > total) return;
  if (match[1] === 'cut at 2,000 lines') return frozen ? 'line limit reached' : undefined;
  return 'output size limit reached';
}

// Each side of the metadata boundary needs at most the known notice, footer and separators.
// Compare only those windows before admission; full text correlation still happens under the grant.
const noticeWindow = 512;
function savedTextWindow(call: ToolCallSnapshot, from: number, to: number): string {
  let position = 0, text = '', separated = false;
  for (const part of call.result?.content ?? []) {
    if (part.type !== 'text' || typeof part.text !== 'string') continue;
    if (separated) { if (position >= from && position < to) text += '\n'; position++; }
    const end = position + part.text.length;
    if (end > from && position < to) text += part.text.slice(Math.max(0, from - position), to - position);
    position = end;
    if (position >= to) break;
    separated = true;
  }
  return text;
}

function potentialHashlineLimit(call: ToolCallSnapshot, content: string, start: number, end: number, data: Record<string, unknown>) {
  if (data.complete !== false || !validCoordinate(data.total_lines) || end > data.total_lines) return undefined;
  if (start === 1 && end === 1 && data.total_lines === 1 && validCoordinate(data.byte_size) &&
      /\.\.\. \(truncated\)(?:\r\n|\n|\r)?$/u.test(content.slice(-inlineClip.length - 2))) return 'inline';
  if (end >= data.total_lines) return undefined;
  const total = data.total_lines;
  const boundedNotice = (text: string) => {
    if (!text.includes('... (output ')) return false;
    for (const row of sourceRows(text, true)) if (hashlineOutputReason(row, end, total, data.read_output_frozen === true)) return true;
    return false;
  };
  return boundedNotice(content.slice(-noticeWindow)) ||
    boundedNotice(savedTextWindow(call, Math.max(0, content.length - noticeWindow), content.length + noticeWindow)) ? 'notice' : undefined;
}

const nonScalarEvidence = Symbol('non-scalar saved read evidence');
function evidenceValue(value: unknown): unknown {
  return typeof value === 'object' && value !== null || typeof value === 'function' ? nonScalarEvidence : value;
}

export function* readWarningKey(call: ToolCallSnapshot): IterableIterator<unknown> {
  const data = details(call);
  yield call.partial; yield call.resultFailed;
  for (const field of ['success', 'content', 'start_line', 'end_line', 'lines_read', 'total_lines', 'truncated', 'complete', 'byte_size',
    'read_output_tail', 'read_output_frozen', 'scan_gap', 'requested_path', 'hashline_tag', 'hashline_tag_unavailable_reason']) {
    yield Object.hasOwn(data, field); yield evidenceValue(data[field]);
  }
  for (const arg of ['startLine', 'start_line', 'offset', 'endLine', 'end_line', 'limit']) yield evidenceValue(call.args[arg]);
  for (const part of call.result?.content ?? []) { yield part.type; yield part.text; }
}

export function readWarningObservation(call: ToolCallSnapshot) {
  const envelope = limitEnvelope(call);
  if (!envelope || envelope.count === 0) return undefined;
  const { data, content, start, end, hashline, scanGap } = envelope;
  // The final text budget can shorten a complete Default read. Compare only the boundary
  // before requesting scratch, so ordinary pages (including the old footer) need no row scan.
  const seam = Math.max(0, content.length - noticeWindow);
  const pageCandidate = !hashline && validCoordinate(data.total_lines) && envelope.count > 1 &&
    savedTextWindow(call, seam, content.length) !== content.slice(seam);
  if (data.truncated !== true && !pageCandidate) return;
  const tail = data.read_output_tail, cap = !hashline && validCoordinate(tail) && tail <= content.length * 3;
  const startArg = call.args.startLine ?? call.args.start_line ?? call.args.offset ?? 1;
  const endArg = call.args.endLine ?? call.args.end_line, limit = call.args.limit;
  const last = validCoordinate(endArg) && endArg > 0 ? endArg : validCoordinate(limit) && limit > 0 && validCoordinate(startArg)
    ? startArg + limit - 1 : undefined;
  const short = !hashline && startArg === start && validCoordinate(last) && validCoordinate(data.total_lines) && end < Math.min(last, data.total_lines);
  const hashlineLimit = hashline && !scanGap ? potentialHashlineLimit(call, content, start, end, data) : undefined;
  if (!scanGap && !cap && !short && !hashlineLimit && !pageCandidate) return undefined;

  const parts = call.result?.content;
  if (!parts?.length || parts[0]?.type !== 'text' || typeof parts[0].text !== 'string') return undefined;
  let units = content.length;
  for (const part of parts) {
    if (part.type === 'image') return undefined;
    if (part.type === 'text' && typeof part.text === 'string') units += part.text.length + 1;
  }
  // Cover the joined envelope, transient string slices and matcher workspace. Only extra part slots survive.
  const keyBytes = (parts.length - 1) * 32;
  const scratch = Math.min(Number.MAX_SAFE_INTEGER, 4096 + units * 8 + parts.length * 64 + keyBytes);
  return { scratch, keyBytes, read(): FileLimitNotice | undefined {
    const metadata = numberedMetadata(call);
    if (!metadata) return undefined;
    let reason: string | undefined;
    const text = textParts(call).join('\n');
    const visible = visitNumberedRows(text, call, metadata, undefined, (row, line) => {
      if (hashlineLimit === 'notice' && line === undefined)
        reason ??= hashlineOutputReason(row, end, metadata.total!, data.read_output_frozen === true);
      if (hashlineLimit === 'inline' && line === 1 && row.endsWith(inlineClip) &&
          (data.byte_size as number) > Buffer.byteLength(row) + 2) reason = 'output size limit reached';
    });
    if (visible === undefined) return;
    if (scanGap) return readLimitNotice('line or scan limit reached', false);
    if (reason) return readLimitNotice(reason, false);
    if (cap && tail <= Buffer.byteLength(content)) return readLimitNotice('output size limit reached', false);
    if (short || visible < metadata.count) return readLimitNotice('reason not reported', false);
  } };
}
function readBlockMatches(text: string, content: string): boolean {
  return text.startsWith(content) && (text.length === content.length || /[\r\n]/u.test(content.charAt(content.length - 1)) ||
    /[\r\n]/u.test(text.charAt(content.length)));
}

function pageFooter(start: number, end: number, total: number): string {
  return `\n(Showing lines ${start}-${end} of ${total}. Use startLine/endLine or offset/limit to read other sections.)`;
}

// AFT can reserve space for its footer by removing whole rows from the visible text only.
// Prove that split in both representations. The hidden suffix never supplies display or syntax rows.
function matchesPageCut(text: string, metadata: NumberedMetadata, visible: number, cut: number): boolean {
  const { rawContent, start, count, total } = metadata;
  if (total === undefined || !visible || visible >= count || !rawContent.startsWith(text.slice(0, cut)) ||
      !readBlockMatches(text.slice(cut), pageFooter(start, start + visible - 1, total))) return false;
  let index = visible;
  for (const row of sourceRows(rawContent.slice(cut), true)) {
    if (index >= count || numberedRow(row, false)?.[1] !== String(start + index)) return false;
    index++;
  }
  return index === count;
}

function withoutReadTrailer(text: string, call: ToolCallSnapshot): string {
  const data = details(call), offset = data.read_output_tail;
  if (hasHashlineFields(data) || !validCoordinate(offset)) return text;
  const footer = validCoordinate(data.start_line) && validCoordinate(data.end_line) && validCoordinate(data.total_lines)
    ? pageFooter(data.start_line, data.end_line, data.total_lines) : undefined;
  const end = footer && text.endsWith(footer) ? text.length - footer.length : text.length;
  const start = Math.max(0, end - 320);
  const tail = text.slice(start, end);
  const capped = /\.\.\. \(output truncated at \d+KB, use start_line\/end_line to read sections\)\n?$/u.exec(tail);
  const scanned = isScanGap(data.scan_gap)
    ? /(?:\.\.\. \(output truncated at \d+KB, use start_line\/end_line to read sections\)\n)?\nshown \d+ of at least \d+ examined lines \(line or response scan budget\) · narrow: start_line\/end_line; \d+ bytes scanned\n?$/u.exec(tail)
    : undefined;
  const trailer = scanned ?? capped;
  if (!trailer) return text;
  // A matching byte coordinate and line boundary keep source text with the same wording intact.
  const index = start + trailer.index;
  if (index && text.charAt(index - 1) !== '\n') return text;
  const body = text.slice(0, index);
  return Buffer.byteLength(body) === offset ? body : text;
}
function visitNumberedRows(text: string, call: ToolCallSnapshot, metadata: NumberedMetadata, limitation?: FileLimitNotice,
  accept?: (row: string, line?: number) => void): number | undefined {
  if (metadata.count === 0) return text === metadata.rawContent ? 0 : undefined;
  let count = readBlockMatches(text, metadata.rawContent) ? metadata.count : undefined;
  if (count === undefined && (metadata.hashline || metadata.total === undefined || metadata.count < 2)) return;
  const returned = limitation && !metadata.hashline ? withoutReadTrailer(text, call) : text;
  const body = returned.slice(metadata.headerEnd), metadataBodyLength = metadata.rawContent.length - metadata.headerEnd;
  let index = 0, position = 0;
  for (const row of sourceRows(body, true)) {
    const rowEnd = position + row.length;
    if (count === undefined && row === '') {
      if (!matchesPageCut(text, metadata, index, position)) return;
      count = index;
    }
    if (index < (count ?? metadata.count)) {
      if (rowEnd > metadataBodyLength) return;
      const match = numberedRow(row, metadata.hashline);
      if (!match || match[1] !== String(metadata.start + index)) return;
      accept?.(match[2]!, metadata.start + index);
    } else {
      if (numberedContinuation(row)) return;
      accept?.(row);
    }
    index++;
    const separator = body.charCodeAt(rowEnd);
    position = rowEnd + (separator === 13 && body.charCodeAt(rowEnd + 1) === 10 ? 2 : separator === 13 || separator === 10 ? 1 : 0);
  }
  return count !== undefined && index >= count ? count : undefined;
}
function aftRows(call: ToolCallSnapshot, limitation?: FileLimitNotice) {
  const text = textParts(call).join('\n'), metadata = numberedMetadata(call), rows: ReadRow[] = [];
  if (metadata && visitNumberedRows(text, call, metadata, limitation, (text, line) => rows.push({ text, line })) !== undefined) return rows;
  const rawOffset = call.args.offset;
  const offset = typeof rawOffset === 'number' && Number.isSafeInteger(rawOffset) && rawOffset > 0 ? rawOffset : 1;
  return literalReadRows(text, offset);
}
function aftSource(base: FileToolReader, call: ToolCallSnapshot, mode: 'full' | 'preview', limitation: FileLimitNotice | undefined) {
  const ordinary = base.source(mode);
  if (mode === 'preview') return ordinary;
  const data = details(call), metadata = numberedMetadata(call);
  if (!metadata && !limitation) return ordinary;
  const tail = limitation && !hasHashlineFields(data) && validCoordinate(data.read_output_tail) ? data.read_output_tail : undefined;
  const footer = tail !== undefined && validCoordinate(data.start_line) && validCoordinate(data.end_line) && validCoordinate(data.total_lines)
    ? [data.start_line, data.end_line, data.total_lines]
    : [undefined, undefined, undefined];
  return [...ordinary, metadata?.rawContent, metadata?.headerEnd, metadata?.start, metadata?.count, metadata?.total,
    metadata?.hashline, data.requested_path, data.hashline_tag, data.hashline_tag_unavailable_reason,
    metadata?.hashline ? data.complete : undefined, metadata?.hashline ? data.truncated : undefined,
    metadata?.hashline ? data.byte_size : undefined,
    limitation?.status, limitation?.noBody, tail, limitation ? isScanGap(data.scan_gap) : undefined, ...footer];
}

export function aftReadAdapter(): ToolAdapter {
  return {
    matches: call => {
      const data = details(call);
      return ['success', 'start_line', 'end_line', 'lines_read'].some(key => Object.hasOwn(data, key));
    },
    create(call, verifiedReadLimit) {
      const base = aftFileReader(call, 'read'), limitation = noBodyReadLimit(call) ?? verifiedReadLimit;
      const compactResultSummary = emptyReadSummary(call);
      return {
        ...base,
        ...(limitation ? { limitation } : {}),
        ...(compactResultSummary ? { compactResultSummary } : {}),
        source: mode => aftSource(base, call, mode, limitation),
        prepareFile(mode, logicalOnly = false) {
          const path = base.path();
          if (!path) return undefined;
          const input: FileCardInput = { kind: 'read', path, complete: call.hasResult && !call.partial, failed: call.resultFailed,
            viewMode: mode, readRows: mode === 'preview' ? [] : aftRows(call, limitation) };
          return prepareFileCard(input, logicalOnly);
        },
      };
    },
  };
}
