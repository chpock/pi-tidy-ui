import assert from 'node:assert/strict';
import xterm from '@xterm/headless';
import { ToolExecutionComponent, type ToolRenderers } from '@earendil-works/pi-coding-agent';
import { Text, visibleWidth } from '@earendil-works/pi-tui';
import { cardInputTheme, installTidyUi, plain, Root } from '../contracts/sdk-contract-support.ts';
import { completeLiveWrite, fixture, settled, writeOwner, writeSource } from '../../product/syntax/entry/support/entry-fixture.ts';

export const renderers: ToolRenderers = {
  renderCall: () => new Text('NATIVE_CALL', 0, 0),
  renderResult: () => new Text('NATIVE_RESULT', 0, 0),
};

export type View = boolean | 'live' | 'unmatched';

export async function resultFrames(id: string, args: Record<string, unknown>, details: Record<string, unknown>, widths: number[], expanded: View,
  outputPad = 1, cwd = '/project', content = [{ type: 'text', text: 'RESULT_BODY' }]) {
  const root = new Root();
  const tool = new ToolExecutionComponent('edit', id, args, undefined, renderers, root as never, cwd);
  root.addChild(tool);
  const controller = installTidyUi(root, () => cardInputTheme, { outputPad: () => outputPad });
  try {
    if (typeof expanded !== 'boolean') controller.beginFileTurn();
    tool.setArgsComplete();
    tool.markExecutionStarted();
    if (typeof expanded !== 'boolean') controller.completeFileCall(expanded === 'live' ? id : `${id}-other`);
    tool.updateResult({ content, isError: false, details }, false);
    if (typeof expanded === 'boolean') tool.setExpanded(expanded);
    const frames: string[][] = [];
    for (const width of widths) {
      // The first render supplies the width for deferred preview preparation.
      if (expanded !== true) {
        tool.render(width);
        await new Promise<void>(resolve => setImmediate(resolve));
      }
      const rows = tool.render(width);
      const preview = rows.slice(0, 40).map(row => plain(row).trim()).join('').slice(0, 100);
      assert.ok(rows.every(row => visibleWidth(row) <= width), `overflow at width ${width}: ${preview}`);
      frames.push([...rows]);
    }
    return frames;
  } finally { controller.restore(); }
}

export async function rawResult(id: string, args: Record<string, unknown>, details: Record<string, unknown>, width: number, expanded: View,
  outputPad = 1, content?: { type: string; text: string }[]) {
  return (await resultFrames(id, args, details, [width], expanded, outputPad, '/project', content))[0]!;
}

export async function renderResult(id: string, args: Record<string, unknown>, details: Record<string, unknown>, width: number, expanded: View = true,
  content?: { type: string; text: string }[]) {
  return (await rawResult(id, args, details, width, expanded, 1, content)).map(row => plain(row).trimEnd());
}

export function frame(rows: string[]) {
  assert.ok(rows.length > 0);
  for (const row of rows) assert.match(row, /^ *┃/u, 'the frame stripe must be continuous');
  assert.equal(rows[0]!.trim(), '┃');
  assert.equal(rows.at(-1)!.trim(), '┃');
}

export type LiveFixture = ReturnType<typeof fixture>;

function mountEdit(h: LiveFixture, id: string, args: Record<string, unknown>, cwd: string) {
  const tool = new ToolExecutionComponent('edit', id, args, undefined, renderers, h.root as never, cwd);
  h.root.addChild(tool);
  return tool;
}

export function attachEdit(h: LiveFixture, id: string, args: Record<string, unknown>, cwd = '/project') {
  const tool = mountEdit(h, id, args, cwd);
  tool.setArgsComplete();
  return tool;
}

export function addWrite(h: LiveFixture, i: number) {
  const id = `window_${i}`;
  const tool = writeOwner(h, id, writeSource(id));
  completeLiveWrite(h, tool);
  return tool;
}

// A reconstructed component has a saved result, not a fresh tool_execution_end event.
export function restoredEdit(h: LiveFixture, id: string, args: Record<string, string>, details: { diff: string } | { files: readonly unknown[] },
  content: { type: string; text: string }[] = []) {
  const tool = mountEdit(h, id, args, '/project');
  tool.updateResult({ content, isError: false, details }, false);
  return tool;
}

export async function readyRows(tool: ToolExecutionComponent, width = 120) {
  tool.render(width);
  await settled();
  const rows = tool.render(width).map(row => plain(row).trim());
  assert.doesNotMatch(rows.join('\n'), /NATIVE_CALL|NATIVE_RESULT/u);
  assert.doesNotMatch(rows.join('\n'), /Preparing file preview/u);
  return rows;
}

// Compare final cell colors, not the order of equivalent ANSI resets.
export async function checkFramePaint(raw: readonly string[], stripe: 'warning' | 'borderMuted' | undefined,
  labels: [string, 'error' | 'syntaxComment' | 'toolOutput'][] = []) {
  const roles = [stripe ?? 'borderMuted', ...labels.map(([, role]) => role)];
  const samples = roles.map(role => cardInputTheme.fg(role, 'x')).join('');
  const terminal = new xterm.Terminal({ cols: Math.max(10, ...raw.map(row => visibleWidth(row))), rows: raw.length + 1, allowProposedApi: true });
  try {
    await new Promise<void>(done => terminal.write([samples, ...raw].join('\r\n'), done));
    const line = (y: number) => terminal.buffer.active.getLine(y + 1)!;
    const fg = (i: number) => line(-1).getCell(i)!.getFgColor();
    let text = '';
    const colors: number[] = [];
    for (let y = 0; y < raw.length; y++) {
      if (stripe) {
        const border = line(y).getCell(plain(raw[y]!).indexOf('┃'))!;
        assert.equal(border.getFgColor(), fg(0), `stripe ${y}`);
        assert.equal(border.getBgColorMode(), 0);
      }
      if (!labels.length) continue;
      for (let x = 0; x < terminal.cols; x++) {
        const cell = line(y).getCell(x)!;
        const ch = cell.getChars().trim();
        if (ch && ch !== '┃') {
          text += ch;
          for (let j = 0; j < ch.length; j++) colors.push(cell.getFgColor());
        }
      }
    }
    for (const [i, [label]] of labels.entries()) {
      const needle = label.replace(/\s/gu, '');
      const start = text.indexOf(needle);
      assert.ok(start >= 0, label);
      for (let j = start; j < start + needle.length; j++) assert.equal(colors[j], fg(i + 1), `${label} at ${j}`);
    }
  } finally { terminal.dispose(); }
}
