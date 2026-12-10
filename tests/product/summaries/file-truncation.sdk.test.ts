import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import { cardInputTheme, installTidyUi, mouse, plain, Root, Tool } from '../../fixtures/contracts/sdk-contract-support.ts';

const readStatus = '[read output truncated]';
const readLineLimit = '[read output truncated: line limit reached]';
const readSizeLimit = '[read output truncated: output size limit reached]';
const readScanLimit = '[read output truncated: line or scan limit reached]';
const readFirstLineLimit = '[read output truncated: first requested line exceeds the size limit]';
const readUnknownLimit = '[read output truncated: reason not reported]';
const writeStatus = '[diff unavailable]';
const result = (text: string, details: unknown) => ({ content: [{ type: 'text', text }], details });
function fixture(kind: string, args: Record<string, unknown>) {
  const root = new Root(), tool = new Tool(kind, args);
  root.addChild(tool);
  const controller = installTidyUi(root, () => cardInputTheme);
  return { tool, close: () => controller.restore(), rows: (width = 120) => tool.render(width).map(plain).join('\n') };
}

test('a fully delivered AFT range is ordinary Read even with truncated true', () => {
  const { tool, rows, close } = fixture('read', { path: 'range.txt', offset: 2, limit: 2 });
  try {
    const content = '2: FIRST_SAVED\n3: LAST_SAVED\n';
    tool.updateResult(result(content, { success: true, content, start_line: 2, end_line: 3, lines_read: 2,
      truncated: true, complete: false, total_lines: 100, scan_gap: null, read_output_tail: null }));
    assert.doesNotMatch(rows(), /truncat|Showing lines/);
    tool.setExpanded(true);
    assert.match(rows(), /2 FIRST_SAVED/);
    assert.match(rows(), /3 LAST_SAVED/);
    assert.doesNotMatch(rows(), /truncat|Showing lines/);
  } finally { close(); }
});

test('Pi read reports its actual limit without treating the tool notice as source', () => {
  const { tool, rows, close } = fixture('read', { path: 'pi.txt', offset: 11 });
  try {
    const content = 'PI_SAVED';
    const details = { truncation: { truncated: true, content, truncatedBy: 'lines', outputLines: 1, totalLines: 20,
      maxLines: 1, maxBytes: 51200, firstLineExceedsLimit: false } };
    const saved = result(`${content}\n\n[Showing lines 11-11 of 30. Use offset=12 to continue.]`, details);
    tool.updateResult(saved);
    assert.ok(tool.render(120).some(row => row.includes(cardInputTheme.fg('warning', readStatus))));
    assert.doesNotMatch(rows(), /line limit|PI_SAVED/);
    tool.setExpanded(true);
    assert.match(rows(), /11 PI_SAVED/);
    assert.ok(rows().split('\n').some(row => row.includes(readLineLimit)));
    assert.doesNotMatch(rows(), /Use offset|\[error:/);
    assert.ok(tool.render(24).every(row => visibleWidth(row) <= 24));

    details.truncation.truncatedBy = 'bytes';
    tool.updateResult(saved);
    assert.ok(rows().includes(readSizeLimit));
    assert.ok(!rows().includes(readLineLimit));
  } finally { close(); }
});

test('AFT read warns for a confirmed output cap but not when an explicit range ends at EOF', () => {
  const { tool, rows, close } = fixture('read', { path: 'aft.txt', startLine: 4, endLine: 11 });
  try {
    const source = ' 4: AFT_SAVED_Ω\n';
    const content = `${source}... (output truncated at 50KB, use start_line/end_line to read sections)\n`;
    const details = { success: true, truncated: true, start_line: 4, end_line: 4, lines_read: 1,
      content, read_output_tail: Buffer.byteLength(source), total_lines: 50 };
    tool.updateResult(result(content, details));
    tool.setExpanded(true);
    assert.match(rows(), /4 AFT_SAVED/);
    assert.ok(rows().includes(readSizeLimit));
    assert.doesNotMatch(rows(), /use start_line/);
    tool.updateResult(result(source, { ...details, content: source, read_output_tail: null, total_lines: 4 }));
    assert.doesNotMatch(rows(), /truncat|Showing lines/);
    tool.updateResult(result(source, { ...details, content: source, read_output_tail: null }));
    assert.ok(rows().includes(readUnknownLimit));
    tool.updateResult(result(' 4: DIFFERENT_SAVED_TEXT\n', { ...details, content: source, read_output_tail: null }));
    assert.match(rows(), /DIFFERENT_SAVED_TEXT/);
    assert.doesNotMatch(rows(), /\[read output truncated[:\]]/);
  } finally { close(); }
});

test('AFT scan budget warnings preserve numbered rows and drop only the qualified trailer', () => {
  const { tool, rows, close } = fixture('read', { path: 'scan.txt', offset: 5, limit: 2 });
  try {
    const source = '5: THIS_WAS_RETURNED\n';
    const content = `${source}\nshown 1 of at least 5 examined lines (line or response scan budget) · narrow: start_line/end_line; 180 bytes scanned\n`;
    tool.updateResult(result(content, { success: true, content, truncated: true, lines_read: 1, start_line: 5, end_line: 5,
      scan_gap: 'line or response scan budget', read_output_tail: Buffer.byteLength(source) }));
    assert.ok(tool.render(120).some(row => row.includes(cardInputTheme.fg('warning', readStatus))));
    assert.doesNotMatch(rows(), /line or scan limit|THIS_WAS_RETURNED/);
    tool.setExpanded(true);
    assert.match(rows(), /5 THIS_WAS_RETURNED/);
    assert.ok(rows().split('\n').some(row => row.includes(readScanLimit)));
    assert.doesNotMatch(rows(), /narrow: start_line|before returning all the requested text/);
    assert.ok(!rows().includes(readStatus));
    const narrow = rows(31).split('\n');
    assert.ok(!narrow.some(row => row.includes(readScanLimit)));
    assert.ok(narrow.map(row => row.replace(/^[\s┃]+/, '').trimEnd()).join(' ').includes(readScanLimit));
  } finally { close(); }
});

test('unqualified Pi truncation metadata neither warns nor hides saved text', () => {
  const { tool, rows, close } = fixture('read', { path: 'malformed.txt' });
  try {
    for (const truncation of [{ truncated: true }, { truncated: true, content: '', truncatedBy: 'bytes', outputLines: 0,
      firstLineExceedsLimit: true, totalLines: 1 }]) {
      tool.updateResult(result('LITERAL_SAVED_TEXT', { truncation }));
      assert.doesNotMatch(rows(), /\[read output truncated[:\]]/);
      tool.setExpanded(true);
      assert.match(rows(), /1 LITERAL_SAVED_TEXT/);
      assert.doesNotMatch(rows(), /\[read output truncated[:\]]/);
      tool.setExpanded(false);
    }
  } finally { close(); }
});

test('successful file limitations without body never open an empty view', () => {
  for (const [kind, status, output] of [
    ['read', readFirstLineLimit, result("[Line 1 is 70.0KB, exceeds 50.0KB limit. Use bash: sed -n '1p' no-body.txt | head -c 51200]", { truncation: {
      truncated: true, content: '', truncatedBy: 'bytes', outputLines: 0, totalLines: 1, firstLineExceedsLimit: true,
    } })],
    ['read', readScanLimit, result('shown 0 of at least 3 examined lines (scan budget before requested range; 350 bytes scanned) · narrow: earlier start_line or smaller file', {
      success: true, truncated: true, start_line: 8, end_line: 8, lines_read: 0,
      scan_gap: 'line or response scan budget; narrow: earlier start_line, smaller range',
      content: 'shown 0 of at least 3 examined lines (scan budget before requested range; 350 bytes scanned) · narrow: earlier start_line or smaller file',
    })],
    ['write', writeStatus, result('success', { truncated: true })],
  ] as const) {
    const { tool, rows, close } = fixture(kind, { path: 'no-body.txt' });
    try {
      tool.updateResult(output);
      const before = rows();
      assert.ok(before.includes(status), before);
      if (kind === 'write') assert.match(before, /did not return a complete diff/);
      assert.doesNotMatch(before, /Use bash|narrow:|Click to expand|\[error:/);
      assert.equal(tool.handleMouse(mouse(2, 120)), undefined);
      assert.equal(tool.expanded, false);
      tool.setExpanded(true);
      assert.equal(rows(), before);
    } finally { close(); }
  }
});

test('Write displays the submitted body and a warning distinct from preview overflow', async () => {
  const { tool, rows, close } = fixture('write', { path: 'write.txt', content: 'SUBMITTED_TEXT' });
  try {
    tool.updateResult(result('success', { truncated: true, diff: '+1 NOT_COMPLETE_DIFF' }));
    for (const expanded of [false, true]) {
      tool.setExpanded(expanded);
      rows();
      await Promise.resolve();
      assert.match(rows(), /Wrote write.txt/);
      assert.match(rows(), /SUBMITTED_TEXT/);
      assert.doesNotMatch(rows(), /NOT_COMPLETE_DIFF|Click to expand|\[error:/);
      assert.ok(rows().includes(writeStatus));
      assert.match(rows(), /what was submitted/);
    }
    tool.updateResult(result('success', undefined));
    assert.doesNotMatch(rows(), /diff unavailable|what was submitted/);
  } finally { close(); }
});
