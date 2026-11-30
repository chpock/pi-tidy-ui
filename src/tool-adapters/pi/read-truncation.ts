import type { FileLimitNotice } from '../../cards/file-model.ts';
import type { ToolCallSnapshot } from '../contracts.ts';
import { resultDetails } from '../shared/result-details.ts';

export function piReadTruncation(call: ToolCallSnapshot) {
  if (!call.hasResult || call.resultFailed || call.partial) return;
  const data = resultDetails(call).truncation;
  if (!data || typeof data !== 'object') return;
  const { truncated, truncatedBy, firstLineExceedsLimit, outputLines, totalLines, content } = data as Record<string, unknown>;
  if (truncated !== true || typeof content !== 'string' || typeof outputLines !== 'number' ||
      !Number.isSafeInteger(outputLines) || outputLines < 0 || typeof firstLineExceedsLimit !== 'boolean' ||
      typeof totalLines !== 'number' || !Number.isSafeInteger(totalLines) || totalLines <= outputLines ||
      (truncatedBy !== 'lines' && truncatedBy !== 'bytes')) return;
  const noBody = outputLines === 0;
  if (noBody !== firstLineExceedsLimit || noBody && (content !== '' || truncatedBy !== 'bytes')) return;
  const saved = call.result?.content, first = saved?.[0];
  if (first?.type !== 'text' || typeof first.text !== 'string' || saved?.some(part => part.type === 'image')) return;
  if (noBody) {
    const advice = /^\[Line (\d+) is [\d.]+ *[A-Za-z]+, exceeds [\d.]+ *[A-Za-z]+ limit\. Use bash: sed -n '\1p' .+ \| head -c \d+\]$/u;
    if (saved?.length !== 1 || (first.text !== '' && !advice.test(first.text))) return;
  } else if (!first.text.startsWith(content)) return;
  const explanation = noBody
    ? 'The first requested line exceeds the size limit, so the tool did not return any file text.'
    : truncatedBy === 'lines' ? 'The tool reached its line limit before returning all the requested text.'
      : 'The tool reached its output size limit before returning all the requested text.';
  const limitation: FileLimitNotice = Object.freeze({ status: '[read output truncated]', explanation, noBody });
  return { limitation, content, outputLines, truncatedBy };
}

export function piReadBody(text: string, offset: number, truncation: ReturnType<typeof piReadTruncation>): string {
  if (!truncation || truncation.limitation.noBody) return text;
  const { content, outputLines, truncatedBy } = truncation;
  const next = offset + outputLines;
  if (!text.startsWith(content) || !Number.isSafeInteger(next) || text.length - content.length > 192) return text;
  // Only the stock terminal trailer qualified by this snapshot is not file text.
  const trailer = /^\n\n\[Showing lines (\d+)-(\d+) of (\d+)( \([0-9.]+[ ]?[A-Za-z]+ limit\))?\. Use offset=(\d+) to continue\.\]$/u.exec(text.slice(content.length));
  if (!trailer || Number(trailer[1]) !== offset || Number(trailer[2]) !== next - 1 || Number(trailer[3]) < next ||
      Number(trailer[5]) !== next || !!trailer[4] !== (truncatedBy === 'bytes')) return text;
  return content;
}
