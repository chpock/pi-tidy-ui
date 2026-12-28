import '../../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { contract, savedDefault074 } from '../../../../fixtures/tool-adapters/aft/edit/inputs.ts';
import test from 'node:test';
import { ToolExecutionComponent, type ToolRenderers } from '@earendil-works/pi-coding-agent';
import { Text, visibleWidth } from '@earendil-works/pi-tui';
import { initTheme } from '../../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
import { cardInputTheme, installTidyUi, plain, Root } from '../../../../fixtures/contracts/sdk-contract-support.ts';
import { attachEdit, addWrite, readyRows } from '../../../../fixtures/presentation/edit-card-fixture.ts';
import { clickFile, fixture } from '../../../syntax/entry/support/entry-fixture.ts';

initTheme('dark', false);
const renderers: ToolRenderers = {
  renderCall: () => new Text('NATIVE_CALL', 0, 0),
  renderResult: () => new Text('NATIVE_RESULT', 0, 0),
};
const notice = 'Edit rolled back: the change produced invalid syntax, so the file was left unchanged.';
const diagnostics = 'LSP diagnostics:\nerror: expected expression';
const emptyDiff = { diff: '', additions: 0, deletions: 0, formatted: false, formatSkippedReason: 'no_formatter_configured' };
const edits = [{ startLine: 1, endLine: 1, content: 'def foo(:' }];

function withEdit(args: Record<string, unknown>, check: (tool: ToolExecutionComponent) => void) {
  const root = new Root();
  const tool = new ToolExecutionComponent('edit', 'edit-case', args, undefined, renderers, root as never, '/project');
  root.addChild(tool);
  const controller = installTidyUi(root, () => cardInputTheme);
  try {
    tool.setArgsComplete();
    tool.markExecutionStarted();
    check(tool);
  } finally { controller.restore(); }
}

function view(args: Record<string, unknown>, details: Record<string, unknown>, text: string, expanded: boolean, isError: boolean) {
  const result = { content: [{ type: 'text', text }], details, isError };
  const saved = structuredClone(result);
  const rows: string[] = [];
  withEdit(args, tool => {
    tool.updateResult(result);
    if (expanded) tool.setExpanded(true);
    rows.push(...tool.render(140));
    assert.deepEqual(result, saved);
  });
  return rows;
}

for (const id of ['DB7', 'DS5'] as const) {
  const { args, details, content } = contract(id);
  assert.ok(details && content && typeof args.path === 'string');
  const savedText = content[0]!.text;
  for (const expanded of [false, true]) test(`R01 ${id} ${expanded ? 'expanded' : 'compact'} matches a failed edit`, () => {
    const ordinary = view(args, {}, notice, expanded, true);
    const text = ordinary.map(plain).join('\n').trim();
    if (expanded) {
      assert.deepEqual(text.split('\n').map(line => line.replace(/^\s*┃/u, '').trim()).filter(Boolean),
        [`← Edit ${args.path}`, notice, '[error: tool call failed]']);
    } else assert.equal(text, `← edit ${args.path}`);
    assert.deepEqual(view(args, details, savedText, expanded, false), ordinary);
  });

  test(`R01 ${id} removing the rollback flag from the current reply does not imply failure`, () => {
    for (const expanded of [false, true]) {
      const { rolledBack: _flag, ...unflagged } = details;
      const legacy = view(args, unflagged, savedText, expanded, false);
      assert.notDeepEqual(legacy, view(args, {}, notice, expanded, true));
      assert.ok(legacy.every(line => visibleWidth(line) <= 140));
      assert.doesNotMatch(legacy.map(plain).join('\n'), /\[error: tool call failed\]|undefined|NaN|\[object Object\]|\x1b/u);
    }
  });
}

test('R01 #1884 diagnostics survive expansion and disappear on collapse', () => {
  const args = { path: 'src/example.ts', symbol: 'foo', content: 'const foo = ;' };
  const text = `${notice}\n\n${diagnostics}`;
  const expanded = view(args, {}, text, true, true);
  const compact = view(args, {}, text, false, true);
  assert.match(expanded.map(plain).join('\n'), /error: expected expression/);
  withEdit(args, tool => {
    tool.setExpanded(true);
    tool.updateResult({ content: [{ type: 'text', text }], details: { ...emptyDiff, rolledBack: true, noOp: true }, isError: false });
    assert.deepEqual(tool.render(140), expanded);
    tool.setExpanded(false);
    assert.deepEqual(tool.render(140), compact);
  });
});

test('R01 interim rollback flag cannot finalize the call', () => {
  withEdit({ path: 'a.py', edits }, tool => {
    tool.updateResult({ content: [{ type: 'text', text: notice }], details: { rolledBack: true }, isError: false }, true);
    tool.setExpanded(true);
    const text = tool.render(140).map(plain).join('\n');
    assert.match(text, /Waiting for file content\./);
    assert.doesNotMatch(text, /rolled back|tool call failed|┃/);
  });
});

for (const flag of [false, 'true', 1]) test(`R01 rejects rolledBack=${JSON.stringify(flag)} as confirmation`, () => {
  const args = { path: 'a.py', edits };
  const details = { ...emptyDiff, noOp: true, syntax_valid: false };
  for (const expanded of [false, true]) {
    const normal = view(args, details, 'No net change.', expanded, false);
    const actual = view(args, { ...details, rolledBack: flag }, 'No net change.', expanded, false);
    assert.equal(actual.map(plain).join('').includes('[error: tool call failed]'), false);
    assert.notDeepEqual(actual, view(args, {}, 'No net change.', expanded, true));
    assert.deepEqual(actual, normal);
  }
});

for (const id of ['DF4', 'DG15']) test(`R01 ${id} ordinary Pi failure still uses the shared error card`, () => {
  const { args, error: message } = id === 'DF4' ? savedDefault074(id) : contract(id);
  assert.ok(message);
  const compact = view(args, {}, message, false, true).map(plain).join('');
  assert.doesNotMatch(compact, /┃|rolled back|No change|tool call failed/);
  const expanded = view(args, {}, message, true, true).map(plain).join('\n');
  assert.ok(expanded.includes(message));
  assert.match(expanded, /\[error: tool call failed\]/);
});

test('Default no-op evidence is final, explicit and invalidated by contradictory fields on the same result', () => {
  const { args, content, details } = contract('DF4');
  assert.ok(details && content);
  withEdit(args, tool => {
    const result = { content, details, isError: false };
    const text = () => tool.render(140).map(plain).join('').trim();
    tool.updateResult(result, true);
    assert.doesNotMatch(text(), /\[no changes\]/u);
    tool.updateResult(result, false);
    assert.equal(text(), '← edit DF4/a.txt [no changes]');
    for (const [key, conflict] of [
      ['noOp', 'true'], ['additions', 1], ['deletions', 1], ['diff', ''], ['patch', ''], ['files', []], ['classifications', []],
      ['rolledBack', true], ['truncated', true], ['partial', true], ['complete', false], ['diffPreviewOmitted', true],
      ['rolledBack', 'true'], ['truncated', 'true'], ['partial', 'true'], ['complete', 'false'], ['diffPreviewOmitted', 'true'],
    ] as const) {
      const original = details[key];
      details[key] = conflict;
      tool.updateResult(result);
      assert.doesNotMatch(text(), /\[no changes\]/u, key);
      if (original === undefined) delete details[key]; else details[key] = original;
      tool.updateResult(result);
      assert.equal(text(), '← edit DF4/a.txt [no changes]', key);
    }
    result.isError = true;
    tool.updateResult(result);
    assert.doesNotMatch(text(), /\[no changes\]/u);
  });
});

for (const parts of [[], ['Invalid input.', 'Nothing saved.']]) {
  test(`R01 rollback with ${parts.length} neutral text parts matches a real failure`, () => {
    const { args, details } = contract('DB7');
    const content = parts.map(text => ({ type: 'text', text }));
    const paint = (isError: boolean) => {
      const rows: string[][] = [];
      withEdit(args, tool => {
        tool.updateResult({ content, isError, details: isError ? {} : details });
        rows.push([...tool.render(120)]);
        tool.setExpanded(true);
        rows.push([...tool.render(120)]);
      });
      return rows;
    };
    const ordinary = paint(true);
    const text = ordinary[1]!.map(plain).join('\n');
    assert.match(text, /\[error: tool call failed\]/u);
    if (parts.length) assert.deepEqual(ordinary[1]!.map(row => plain(row).trim()).slice(3, -3), ['┃ Invalid input.', '┃ Nothing saved.']);
    else assert.ok(text.includes('The tool reported an error without text details.'));
    assert.deepEqual(paint(false), ordinary);
  });
}

test('R01 rollback opens only by choice and does not evict a live write', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const writes = Array.from({ length: 10 }, (_, i) => addWrite(h, i));
    const { args, details, content } = contract('DB7');
    const tool = attachEdit(h, 'rollback', args);
    tool.markExecutionStarted();
    const result = { content: content!, isError: false, details };
    h.events.get('tool_execution_end')!({ type: 'tool_execution_end', toolCallId: 'rollback', toolName: 'edit', result, isError: false }, h.ctx);
    tool.updateResult(result, false);
    const compact = await readyRows(tool);
    assert.deepEqual(compact, ['', '← edit DB7/a.py']);
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    assert.ok(writes.every((write, i) => write.render(80).join('').includes(`window_${i}_row_13`)));
    assert.equal(clickFile(tool, 0, 120, compact.length)?.handled, undefined, 'separator is not a hit');
    assert.equal(clickFile(tool, 1, 120, compact.length)?.handled, true);
    const full = await readyRows(tool);
    assert.ok(full.includes(`┃ ${notice}`));
    assert.equal(clickFile(tool, 1, 120, full.length)?.handled, true);
    assert.deepEqual(await readyRows(tool), compact);
  } finally { await h.stop(); }
});

test('a successful Default no-op cannot expand or displace a live write', async () => {
  const h = fixture();
  try {
    await h.ready; await h.start();
    h.events.get('turn_start')!({ type: 'turn_start' }, h.ctx);
    const writes = Array.from({ length: 10 }, (_, i) => addWrite(h, i));
    const { args, details, content } = contract('DG10');
    const tool = attachEdit(h, 'noop', args);
    tool.markExecutionStarted();
    const result = { content: content!, isError: false, details };
    h.events.get('tool_execution_end')!({ type: 'tool_execution_end', toolCallId: 'noop', toolName: 'edit', result, isError: false }, h.ctx);
    tool.updateResult(result, false);
    h.events.get('turn_end')!({ type: 'turn_end' }, h.ctx);
    const compact = await readyRows(tool);
    assert.deepEqual(compact.filter(Boolean), ['← edit DG10/*.txt [no changes]']);
    assert.ok(writes.every((write, i) => write.render(80).join('').includes(`window_${i}_row_13`)));
    assert.equal(clickFile(tool, compact.length - 1, 120, compact.length)?.handled, undefined);
    tool.setExpanded(true);
    assert.deepEqual(await readyRows(tool), compact);
  } finally { await h.stop(); }
});
