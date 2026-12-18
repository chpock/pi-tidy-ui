// Stock text responses checked against Pi 1.0.1 and 1.10.0. The saved result fields are common.
export const stockReadLimits = [
  {
    args: { path: 'capped.txt' }, source: 'RETURNED_BY_PI\n' + 'X'.repeat(70 * 1024),
    saved: {
      content: [{ type: 'text', text: 'RETURNED_BY_PI\n\n[Showing lines 1-1 of 2 (50.0KB limit). Use offset=2 to continue.]' }],
      details: { truncation: {
        content: 'RETURNED_BY_PI', truncated: true, truncatedBy: 'bytes', totalLines: 2, totalBytes: 71695,
        outputLines: 1, outputBytes: 14, lastLinePartial: false, firstLineExceedsLimit: false, maxLines: 2000, maxBytes: 51200,
      } },
    },
  },
  {
    args: { path: 'unreturned.txt' }, source: 'UNRETURNED_PI_LINE' + 'X'.repeat(70 * 1024),
    saved: {
      content: [{ type: 'text', text: "[Line 1 is 70.0KB, exceeds 50.0KB limit. Use bash: sed -n '1p' unreturned.txt | head -c 51200]" }],
      details: { truncation: {
        content: '', truncated: true, truncatedBy: 'bytes', totalLines: 1, totalBytes: 71698,
        outputLines: 0, outputBytes: 0, lastLinePartial: false, firstLineExceedsLimit: true, maxLines: 2000, maxBytes: 51200,
      } },
    },
  },
] as const;

type SavedReadLimit = typeof stockReadLimits[number]['saved'];

export function stockReadLiveResult(saved: SavedReadLimit, piVersion: string) {
  const result = { content: [...saved.content], details: saved.details };
  // Pi added the structured text result in 1.0.4. It is not part of the saved tool-result message.
  return ['1.0.1', '1.0.2', '1.0.3'].includes(piVersion)
    ? result
    : { ...result, structuredContent: saved.content[0].text };
}
