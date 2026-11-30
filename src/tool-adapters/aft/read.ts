import { literalReadRows, prepareFileCard, sourceRows } from '../../cards/file-input.ts';
import type { FileCardInput, FileLimitNotice } from '../../cards/file-model.ts';
import type { FileToolReader, ToolAdapter, ToolCallSnapshot } from '../contracts.ts';
import { aftFileReader } from './file.ts';
import { resultDetails as details } from '../shared/result-details.ts';

function textParts(call: ToolCallSnapshot): string[] {
  return call.result?.content?.filter(part => part.type === 'text' && typeof part.text === 'string').map(part => part.text!) ?? [];
}
function validCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function numberedMetadata(call: ToolCallSnapshot) {
  const data = details(call), content = data.content, start = data.start_line, end = data.end_line, count = data.lines_read;
  if (data.success !== true || typeof content !== 'string' || !validCoordinate(start) || start < 1 || !validCoordinate(end) ||
    !validCoordinate(count) || count < 1 || end - start + 1 !== count) return undefined;
  return { content, start, count };
}
function readLimitation(call: ToolCallSnapshot): FileLimitNotice | undefined {
  const data = details(call);
  if (!call.hasResult || call.partial || call.resultFailed || data.success !== true || data.truncated !== true ||
      call.result?.content?.some(part => part.type === 'image') ||
      typeof data.content !== 'string' || !validCoordinate(data.start_line) || data.start_line < 1 ||
      !validCoordinate(data.end_line) || !validCoordinate(data.lines_read) ||
      data.end_line - data.start_line !== Math.max(0, data.lines_read - 1)) return;
  const scanGap = data.scan_gap === 'line or response scan budget' ||
    data.scan_gap === 'line or response scan budget; narrow: earlier start_line, smaller range';
  const capped = validCoordinate(data.read_output_tail) && data.read_output_tail <= Buffer.byteLength(data.content);
  // The flat flag also covers a fully returned slice. Only compare against a known requested end and EOF.
  const end = call.args.endLine ?? call.args.end_line, limit = call.args.limit;
  const start = call.args.startLine ?? call.args.start_line ?? call.args.offset ?? 1;
  const last = validCoordinate(end) && end > 0 ? end : validCoordinate(limit) && limit > 0 && validCoordinate(start)
    ? start + limit - 1 : undefined;
  const short = start === data.start_line && validCoordinate(last) && validCoordinate(data.total_lines) &&
    data.end_line < Math.min(last, data.total_lines);
  if (!scanGap && !capped && !short) return;
  const saved = call.result?.content;
  const first = saved?.[0];
  if (first?.type !== 'text' || typeof first.text !== 'string' || !readBlockMatches(first.text, data.content)) return;
  const noBody = data.lines_read === 0;
  if (noBody) {
    if (saved?.length !== 1 || first.text !== data.content || (!scanGap && !capped)) return;
  } else if (!scanGap && !capped) {
    const end = data.start_line + data.lines_read;
    let line = data.start_line;
    for (const row of sourceRows(data.content, true)) {
      if (!row.trimStart().startsWith(`${line}: `)) break;
      if (++line === end) break;
    }
    if (line !== end) return;
  }
  const explanation = scanGap ? 'The tool reached a line or scan limit before returning all the requested text.'
    : capped ? 'The tool reached its output size limit before returning all the requested text.'
      : 'The tool returned less text than requested. It did not report the reason.';
  return Object.freeze({ status: '[read output truncated]', explanation, noBody });
}
function readBlockMatches(text: string, content: string): boolean {
  return text.startsWith(content) && (text.length === content.length || /[\r\n]/u.test(content.charAt(content.length - 1)) ||
    /[\r\n]/u.test(text.charAt(content.length)));
}
function withoutReadTrailer(text: string, call: ToolCallSnapshot): string {
  const data = details(call), offset = data.read_output_tail;
  if (!validCoordinate(offset)) return text;
  const footer = validCoordinate(data.start_line) && validCoordinate(data.end_line) && validCoordinate(data.total_lines)
    ? `\n(Showing lines ${data.start_line}-${data.end_line} of ${data.total_lines}. Use startLine/endLine or offset/limit to read other sections.)` : undefined;
  const end = footer && text.endsWith(footer) ? text.length - footer.length : text.length;
  const start = Math.max(0, end - 320);
  const tail = text.slice(start, end);
  const capped = /\.\.\. \(output truncated at \d+KB, use start_line\/end_line to read sections\)\n?$/u.exec(tail);
  const scanned = data.scan_gap === 'line or response scan budget'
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
function aftRows(call: ToolCallSnapshot, limitation: FileLimitNotice | undefined) {
  const text = textParts(call).join('\n'), metadata = numberedMetadata(call);
  if (metadata && readBlockMatches(text, metadata.content)) {
    const supplied = Array.from(sourceRows(metadata.content));
    if (supplied.length >= metadata.count) {
      const rows: { text: string; line?: number }[] = [];
      let valid = true;
      for (let index = 0; index < metadata.count; index++) {
        const match = /^ *(\d+): (.*)$/su.exec(supplied[index]!);
        if (!match || match[1] !== String(metadata.start + index)) { valid = false; break; }
        rows.push({ text: match[2]!, line: metadata.start + index });
      }
      const saved = Array.from(sourceRows(limitation ? withoutReadTrailer(text, call) : text, true));
      for (let index = metadata.count; valid && index < saved.length; index++) {
        if (/^ *\d+: /u.test(saved[index]!)) { valid = false; break; }
        rows.push({ text: saved[index]! });
      }
      if (valid) return rows;
    }
  }
  const rawOffset = call.args.offset;
  const offset = typeof rawOffset === 'number' && Number.isSafeInteger(rawOffset) && rawOffset > 0 ? rawOffset : 1;
  return literalReadRows(text, offset);
}
function aftSource(base: FileToolReader, call: ToolCallSnapshot, mode: 'full' | 'preview', limitation: FileLimitNotice | undefined) {
  const ordinary = base.source(mode);
  if (mode === 'preview') return ordinary;
  const metadata = numberedMetadata(call);
  const tail = limitation ? details(call).read_output_tail : undefined;
  return metadata ? [...ordinary, metadata.content, metadata.start, metadata.count, validCoordinate(tail) ? tail : undefined,
    limitation ? details(call).scan_gap === 'line or response scan budget' : undefined,
    limitation && validCoordinate(details(call).total_lines) ? details(call).total_lines : undefined] : ordinary;
}

export function aftReadAdapter(): ToolAdapter {
  return {
    matches: call => {
      const data = details(call);
      return ['success', 'start_line', 'end_line', 'lines_read'].some(key => Object.hasOwn(data, key));
    },
    create(call) {
      const base = aftFileReader(call, 'read'), limitation = readLimitation(call);
      return {
        ...base,
        ...(limitation ? { limitation } : {}),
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
