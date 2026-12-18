import assert from 'node:assert/strict';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';

// Public stock Bash responses verified against Pi 1.0.1 and 1.10.0.
export const stockBashFinals = [
  {
    id: 'final',
    args: { command: "printf 'F3_FINAL_ALPHA\\nF3_FINAL_BETA\\n'; printf 'once\\n' >> f3-final-effect.txt" },
    effect: 'f3-final-effect.txt', output: 'F3_FINAL_ALPHA\nF3_FINAL_BETA\n', exitCode: 0,
    result: { content: [{ type: 'text', text: 'F3_FINAL_ALPHA\nF3_FINAL_BETA\n' }], details: undefined },
  },
  {
    id: 'nonzero',
    args: { command: "printf 'F3_FINAL_NONZERO\\n'; printf 'once\\n' >> f3-nonzero-effect.txt; exit 7" },
    effect: 'f3-nonzero-effect.txt', output: 'F3_FINAL_NONZERO\n', exitCode: 7,
    result: { content: [{ type: 'text', text: 'F3_FINAL_NONZERO\n\n\nCommand exited with code 7' }], details: undefined, isError: true },
  },
];

const tailRows = Array.from({ length: 12 }, (_, i) => `F3_TAIL_${String(i + 1).padStart(2, '0')}`);
const tail = tailRows.join('\n');
// The large first line crosses the byte limit without making the PTY replay render thousands of rows.
export const stockBashTruncation = {
  args: { command: "printf 'once\\n' >> f3-truncated-effect.txt; printf 'F3_DISCARDED_%059980d\\n' 0; for i in 1 2 3 4 5 6 7 8 9 10 11 12; do printf 'F3_TAIL_%02d\\n' \"$i\"; done" },
  effect: 'f3-truncated-effect.txt', output: `F3_DISCARDED_${'0'.repeat(59980)}\n${tail}\n`, tailRows,
};

export function stockBashNotice(path: string): string {
  return `[Showing lines 2-13 of 13 (50.0KB limit). Full output: ${path}]`;
}

export function stockBashSavedTruncation(path: string) {
  return {
    content: [{ type: 'text', text: `${tail}\n\n${stockBashNotice(path)}` }],
    details: { truncation: {
      content: tail, truncated: true, truncatedBy: 'bytes', totalLines: 13, totalBytes: 60126,
      outputLines: 12, outputBytes: 131, lastLinePartial: false, firstLineExceedsLimit: false, maxLines: 2000, maxBytes: 51200,
    }, fullOutputPath: path },
    isError: false,
  };
}

export function checkedStockBashOutputPath(path: unknown, temporaryRoot: string): string {
  assert.ok(typeof path === 'string' && isAbsolute(path), 'stock Bash returned an absolute full-output path');
  const directory = realpathSync(temporaryRoot);
  assert.equal(realpathSync(dirname(path)), directory, 'the full-output path belongs to the isolated temp directory');
  assert.ok(lstatSync(path).isFile() && realpathSync(path) === join(directory, basename(path)), 'the full-output path is a regular file');
  assert.ok(readFileSync(path).equals(Buffer.from(stockBashTruncation.output)), 'the backing file contains all original output bytes');
  return path;
}

export function assertStockBashStructuredContent(actual: unknown, output: string, exitCode: number): void {
  assert.ok(actual && typeof actual === 'object' && !Array.isArray(actual), 'the live SDK returns structured content');
  const { output: actualOutput, wall_time_seconds: time, ...stable } = actual as Record<string, unknown>;
  assert.ok(actualOutput === output, 'the structured output equals the complete shell output');
  assert.ok(typeof time === 'number' && Number.isFinite(time) && time >= 0, 'wall time is a finite nonnegative number');
  assert.deepEqual(stable, { truncated: false, exit_code: exitCode });
}
