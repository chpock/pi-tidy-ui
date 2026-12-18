import "../../fixtures/test-guard.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { Spacer, visibleWidth } from "@earendil-works/pi-tui";
import { cardGeometry } from "../../../src/rendering/frame/card-frame.ts";
import { renderUserCard } from "../../../src/rendering/messages/user-card.ts";
import { hostCells } from '../../fixtures/terminal/host-cells.ts';
import type { CardTheme } from "../../../src/rendering/frame/card-theme.ts";
import { UserMessageComponent } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/components/user-message.js";
import { initTheme, theme as nativeTheme } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { sliceByColumn } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { Container, Root, Text, Tool, installTidyUi } from "../../fixtures/contracts/sdk-contract-support.ts";

// Actual SDK user-message controls: native Markdown/transformers and terminal zones stay authoritative.
const zoneStart = "\x1b]133;A\x07", zoneEnd = "\x1b]133;B\x07\x1b]133;C\x07";

test("user messages reuse Bash frame geometry, their own palette and native Markdown", () => {
  initTheme("dark", false);
  const source = "USER_CARD_PLAIN\n\n**bold** and `code` and [link](https://example.org)\n\n7. seven\n8. eight\n\n> quote\n\n```ts\nconst value = 7;\n```\n\n\\*literal\\* 文字 emoji 👩‍💻";
  const user = new UserMessageComponent(source), root = new Root(); root.addChild(user);
  const originalRender = UserMessageComponent.prototype.render;
  const expected = new Map<number, string[]>();
  for (const width of [24, 40, 80]) {
    const contentWidth = cardGeometry(width).contentWidth;
    expected.set(width, originalRender.call(user, contentWidth + 2).slice(1, -1)
      .map((row) => stripVTControlCharacters(sliceByColumn(row, 1, visibleWidth(row) - 2))));
  }
  const calls: string[] = [];
  const palette: CardTheme = {
    fg(role, text) { calls.push(`fg:${role}`); return nativeTheme.fg(role, text); },
    bg(role, text) { calls.push(`bg:${role}`); return nativeTheme.bg(role, text); },
  };
  const controller = installTidyUi(root, () => palette);
  try {
    for (const width of [24, 40, 80]) {
      const rows = user.render(width), geometry = cardGeometry(width);
      assert.ok(rows[0]!.startsWith(zoneStart), "preserve OSC 133 prompt-start zone");
      assert.ok(rows.at(-1)!.startsWith(zoneEnd), "preserve OSC 133 prompt-end/final zones");
      assert.deepEqual(rows.slice(1, -1).map((row) => stripVTControlCharacters(
        sliceByColumn(row, geometry.contentX, geometry.contentWidth))), expected.get(width));
      for (const row of rows) {
        assert.equal(visibleWidth(row), width);
        assert.ok(stripVTControlCharacters(row).startsWith(" ┃ "));
        assert.ok(stripVTControlCharacters(row).endsWith("  "));
        assert.ok(row.includes(nativeTheme.fg("customMessageLabel", "┃")));
      }
    }
    assert.ok(calls.includes("fg:customMessageLabel")); assert.ok(calls.includes("bg:userMessageBg"));
    assert.ok(!calls.some((role) => /toolPendingBg|borderMuted|accent/.test(role)));
    assert.equal((user as unknown as { text: string }).text, source);
    assert.equal(user.handleMouse, Container.prototype.handleMouse, "user cards own no click handler");
  } finally { controller.restore(); }
  assert.equal(UserMessageComponent.prototype.render, originalRender);
});

test("user-card cache performs no native Markdown work on unchanged frames and covers rebuild/invalidate", () => {
  initTheme("dark", false);
  const widths: number[] = [];
  const transform = (text: string, context: { messageType: string; isStreaming: boolean; availableWidth: number }) => {
    assert.equal(context.messageType, "user"); assert.equal(context.isStreaming, false);
    widths.push(context.availableWidth); return text + "\n\nTRANSFORMED_USER";
  };
  const user = new UserMessageComponent("USER_CACHE", undefined, 1, [transform]);
  const root = new Root(); root.addChild(user);
  const controller = installTidyUi(root, () => nativeTheme);
  try {
    user.render(80); const cold = controller.cacheStats(), work = widths.length;
    assert.equal(cold.builds, 1); assert.equal(cold.entries, 1); assert.deepEqual(widths, [75]);
    for (let i = 0; i < 5; i++) user.render(80);
    assert.equal(widths.length, work); assert.equal(controller.cacheStats().builds, 1);
    user.setOutputPad(3); user.render(80);
    assert.equal(controller.cacheStats().builds, 2); assert.equal(widths.at(-1), 75);
    user.invalidate(); user.render(80); assert.equal(controller.cacheStats().builds, 3);
    user.render(24); assert.equal(controller.cacheStats().builds, 4); assert.equal(widths.at(-1), 19);
    assert.equal(controller.cacheStats().entries, 1, "only the latest width is retained");
    controller.clearCache(); user.render(24); assert.equal(controller.cacheStats().builds, 5);
    assert.equal(controller.cacheStats().entries, 1);
    root.removeChild(user); assert.equal(controller.cacheStats().entries, 0);
    root.addChild(user); user.render(24); user.render(24);
    assert.equal(controller.cacheStats().builds, 6); assert.equal(controller.cacheStats().entries, 1);
  } finally { controller.restore(); }
});

test("user cards cover tiny widths, empty messages, new subtrees and visible predecessor separation", () => {
  initTheme("dark", false);
  const root = new Root(), empty = new UserMessageComponent(" \n "), first = new UserMessageComponent("ABCDEFGHI");
  root.addChild(empty); root.addChild(first);
  const controller = installTidyUi(root, () => nativeTheme);
  try {
    assert.deepEqual(empty.render(80), []); assert.deepEqual(first.render(0), []);
    for (const width of [1, 2, 3, 4, 5, 6, 7, 8, 24, 80]) {
      const rows = first.render(width), geometry = cardGeometry(width);
      assert.ok(rows[0]!.startsWith(zoneStart));
      assert.equal(rows.length, Math.ceil(9 / geometry.contentWidth) + 2);
      for (const row of rows) assert.equal(visibleWidth(row), width);
      assert.equal(rows.slice(1, -1).map((row) => stripVTControlCharacters(
        sliceByColumn(row, geometry.contentX, geometry.contentWidth)).trimEnd()).join(""), "ABCDEFGHI");
    }
    const branch = new Container(), second = new UserMessageComponent("SECOND_USER"); branch.addChild(second); root.addChild(branch);
    assert.ok(second.render(80)[0]!.startsWith(zoneStart), "first in its own container has no separator");
    const third = new UserMessageComponent("THIRD_USER"); root.addChild(third);
    assert.equal(third.render(80)[0], "", "one outside separator after a visible previous sibling");
    assert.deepEqual(third.render(0), [], "zero width has no separator");
    const padded = new Container(), spacer = new Spacer(1), fourth = new UserMessageComponent("FOURTH_USER");
    padded.addChild(spacer); padded.addChild(fourth); root.addChild(padded);
    assert.ok(fourth.render(80)[0]!.startsWith(zoneStart), "reuse an existing native blank separator instead of adding another");
  } finally { controller.restore(); }
});

test("user-card hooks restore native methods without changing input/selection or overwriting later owners", () => {
  initTheme("dark", false);
  const root = new Root(), user = new UserMessageComponent("USER_RESTORE"); root.addChild(user);
  const prototype = UserMessageComponent.prototype, render = prototype.render,
    rebuild = (prototype as unknown as { rebuild(): void }).rebuild,
    invalidate = prototype.invalidate, setOutputPad = prototype.setOutputPad;
  const native = user.render(80), input = root.handleViewportInput, listeners = root.listeners.size;
  let controller = installTidyUi(root, () => nativeTheme);
  assert.notDeepEqual(user.render(80), native);
  assert.equal(root.handleViewportInput, input); assert.equal(root.listeners.size, listeners);
  controller.restore();
  assert.equal(prototype.render, render); assert.equal((prototype as unknown as { rebuild(): void }).rebuild, rebuild);
  assert.equal(prototype.invalidate, invalidate); assert.equal(prototype.setOutputPad, setOutputPad);
  assert.deepEqual(user.render(80), native);
  controller = installTidyUi(root, () => nativeTheme);
  const later = () => ["LATER_USER_RENDERER"];
  try { prototype.render = later; controller.restore(); assert.equal(prototype.render, later); }
  finally { prototype.render = render; controller.restore(); }
});

test("user cards delegate terminal images and impossible narrow native glyph rows without clipping", () => {
  initTheme("dark", false);
  const media = Object.freeze([zoneStart + "       ", "\x1b_Gi=1;IMAGE_PAYLOAD\x1b\\", zoneEnd + "       "]);
  const widths: number[] = [];
  const rendered = renderUserCard({}, 24, 1, nativeTheme, function (width) { widths.push(width); return media; });
  assert.deepEqual(widths, [21, 24]);
  assert.equal(rendered.rows, media, "delegation returns the original readonly protocol rows without copying them");
  const native = new UserMessageComponent("文字"), root = new Root(); root.addChild(native);
  const original = native.render(6), controller = installTidyUi(root, () => nativeTheme);
  try {
    assert.deepEqual(native.render(6), original, "delegate when W-5 cannot fit a native wide grapheme");
    assert.equal(controller.active, true, "native delegation does not disable other pi-tidy-ui presentations");
  } finally { controller.restore(); }
});

test("changed user-component contracts restore all owned hooks and retain exact native rendering", () => {
  initTheme("dark", false);
  const user = new UserMessageComponent("USER_CONTRACT"), tool = new Tool(), root = new Root();
  root.addChild(user); root.addChild(tool);
  const userRender = UserMessageComponent.prototype.render, toolRender = Tool.prototype.render, warnings: string[] = [];
  const controller = installTidyUi(root, () => nativeTheme, { warn: (reason) => warnings.push(reason) });
  try {
    user.children.push(new Text("ADDITIONAL_NATIVE_CHILD", 0, 0));
    assert.deepEqual(user.render(80), userRender.call(user, 80));
    assert.equal(controller.active, false); assert.equal(warnings.length, 1);
    assert.equal(UserMessageComponent.prototype.render, userRender); assert.equal(Tool.prototype.render, toolRender);
    assert.equal(controller.cacheStats().entries, 0);
  } finally { controller.restore(); }
});


test('active user prototype hooks do not retain the first removed native message', async () => {
  initTheme('dark', false);
  assert.equal(typeof globalThis.gc, 'function');
  const root = new Root();
  function installFirst() {
    const first = new UserMessageComponent('FIRST_NATIVE_USER');
    root.addChild(first);
    const controller = installTidyUi(root, () => nativeTheme);
    root.render(80);
    const reference = new WeakRef(first);
    root.removeChild(first);
    return { controller, reference };
  }
  const { controller, reference } = installFirst();
  const peer = new UserMessageComponent('LIVE_NATIVE_USER');
  try {
    root.addChild(peer);
    root.render(80);
    assert.equal(controller.active, true);
    assert.equal(controller.cacheStats().byKind.user.entries, 1);
    let collected = false;
    for (let attempt = 0; attempt < 32 && !collected; attempt++) {
      await new Promise<void>(resolve => setImmediate(resolve));
      globalThis.gc!();
      collected = reference.deref() === undefined;
    }
    assert.equal(collected, true, 'persistent prototype wrappers must not capture their first installer');
    assert.equal(controller.active, true);
    assert.match(root.render(80).map(stripVTControlCharacters).join('\n'), /LIVE_NATIVE_USER/u);
    assert.equal(controller.cacheStats().byKind.user.entries, 1);
  } finally { controller.restore(); }
});

const reminderOpen = '<system-reminder>', reminderClose = '</system-reminder>';
const reminderText = `${reminderOpen}\nHEAD\n\n**bold** and [link](https://example.org)\n${reminderClose}`;

test('user reminders change only the foreground, including wrapped tags and multiple complete blocks', async () => {
  initTheme('dark', false);
  const text = ['BEFORE', reminderText, 'MIDDLE', reminderText, 'AFTER'].join('\n\n');
  const user = new UserMessageComponent(text), original = user.render, root = new Root(); root.addChild(user);
  const control = (width: number) => renderUserCard(user, width, 1, nativeTheme, original).rows;
  const controller = installTidyUi(root, () => nativeTheme);
  try {
    const muted = (await hostCells([nativeTheme.fg('muted', 'x')]))[0]![0]!;
    for (const width of [80, 18]) {
      const before = control(width), result = user.render(width), geometry = cardGeometry(width);
      assert.deepEqual(result.map(stripVTControlCharacters), before.map(stripVTControlCharacters));
      const oldCells = await hostCells(before), newCells = await hostCells(result);
      const labels = before.map(row => stripVTControlCharacters(sliceByColumn(row, geometry.contentX, geometry.contentWidth)).trimEnd());
      const outside = labels.map((value, index) => ['BEFORE', 'MIDDLE', 'AFTER'].includes(value) ? index : -1).filter(index => index >= 0);
      assert.equal(outside.length, 3);
      for (let y = 0; y < labels.length; y++) for (let x = 0; x < width; x++) {
        const old = oldCells[y]![x]!, cell = newCells[y]![x]!;
        const inside = y > outside[0]! && y < outside[2]! && y !== outside[1]!
          && x >= geometry.contentX && x < geometry.contentX + geometry.contentWidth && !!old.text.trim();
        assert.deepEqual(cell, inside ? { ...old, fg: muted.fg, fgMode: muted.fgMode } : old, `width=${width}, row=${y}, col=${x}`);
      }
    }
  } finally { controller.restore(); }
});

const completionHead = `${reminderOpen}\n[BACKGROUND BASH COMPLETED]\n- task bash-test (exit 0)`;
const completionNotice = `${completionHead}\n    OK: lint\n    OK: build-check\n${reminderClose}`;
const patternHead = `${reminderOpen}\n[BG BASH NOTIFY]\n- task bash-test matching lines:`;
const patternNotice = `${patternHead}\n > match\n${reminderClose}`;
const listExample = `- Example:\n  ${reminderOpen}\n  EXAMPLE\n  ${reminderClose}`;
const literalOutput = `${reminderOpen}\n- Output:\n  ${reminderOpen}\n  EXAMPLE\n  ${reminderClose}\n${reminderClose}`;
const wrappedLiteral = `${completionHead}\n    output says: ${reminderClose}\n\nFor truncated tasks, use bash_status.\n${reminderClose}`;
for (const [name, notice, widths = [80, 18], ambiguousWidth] of [
  ['completion with an indented preview', completionNotice],
  ['pattern notification', `${patternHead}\n      > match\n${reminderClose}`],
  ['top-level quote continuation', patternNotice],
  ['adjacent completion and pattern notifications', `${completionNotice}\n${patternNotice}`],
  ['literal tags in the same list item as the real closer', literalOutput, [80, 18], 18],
  ['quoted text in an output preview', `${completionHead}\n    > match\n${reminderClose}`],
  ['an unclosed Markdown fence in stdout', `${completionHead}\n    \`\`\`text\n    example\n${reminderClose}`],
  ['a blank stdout line before quoted text', `${completionHead}\n    part one\n    \n    > match\n${reminderClose}`],
  ['a blank stdout line before an unclosed fence', `${completionHead}\n    part one\n    \n    \`\`\`text\n    example\n${reminderClose}`],
  ['a wrapped closer printed as output', wrappedLiteral, [80, 35]],
  ['a wrapped opener printed as output', wrappedLiteral.replace(`output says: ${reminderClose}`, `output says: ${reminderOpen}`), [80, 35], 35],
  ['a wrapped closer printed in a paragraph', `${reminderOpen}\noutput says: ${reminderClose}\n\nFor truncated tasks, use bash_status.\n${reminderClose}`, [80, 35], 35],
  ['a wrapped output literal beside a complete preview', `${wrappedLiteral}\n\n${completionNotice}`, [80, 35]],
  ['CRLF line endings', completionNotice.replace(/\n/gu, '\r\n')],
  ['duplicate link definitions before a strict pair', `[x]: /a\n\n[x]: /b\n\n${reminderText}`],
  ['duplicate link definitions before a complete preview', `[x]: /a\n\n[x]: /b\n\n${completionNotice}`],
  ['an HTML comment ending before the real closer', `${completionHead}\n    <!--\n    comment\n    -->\n${reminderClose}`],
] as const) {
  test(`user reminder foreground follows unambiguous boundaries (${name})`, async () => {
    initTheme('dark', false);
    const user = new UserMessageComponent(['BEFORE', notice, 'AFTER'].join('\n\n'));
    const root = new Root(); root.addChild(user);
    const original = user.render, controller = installTidyUi(root, () => nativeTheme);
    try {
      const { fg, fgMode } = (await hostCells([nativeTheme.fg('muted', 'x')]))[0]![0]!;
      for (const width of widths) {
        const rows = user.render(width), control = renderUserCard(user, width, 1, nativeTheme, original).rows;
        const plain = control.map(stripVTControlCharacters), geometry = cardGeometry(width);
        const first = plain.findIndex(row => row.includes('BEFORE'));
        const end = plain.findIndex(row => row.includes('AFTER'));
        assert.ok(first >= 0 && end > first + 1);
        const cells = await hostCells(rows), native = await hostCells(control);
        const expectedWidths = new Array<number>(control.length).fill(width);
        assert.deepEqual(cells.map(row => row.length), expectedWidths, `user grid dimensions at width ${width}`);
        assert.deepEqual(native.map(row => row.length), expectedWidths, `native grid dimensions at width ${width}`);
        if (width === ambiguousWidth) {
          // The literal occurrence and the real delimiter can render as identical rows.
          assert.deepEqual(cells, native, 'an ambiguous projection must keep native foregrounds');
          continue;
        }
        for (let y = 0; y < control.length; y++) for (let x = 0; x < width; x++) {
          const old = native[y]![x]!;
          const inside = y > first && y < end && x >= geometry.contentX && x < geometry.contentX + geometry.contentWidth && !!old.text.trim();
          assert.deepEqual(cells[y]![x], inside ? { ...old, fg, fgMode } : old, `width=${width}, row=${y}, col=${x}`);
        }
      }
    } finally { controller.restore(); }
  });
}

const removeReminderCloser = (s: string) => s.replace(/^<\/system-reminder>$/mu, 'REMOVED');
for (const [name, source, transform] of [
  ['inside an HTML comment', `${completionHead}\n    output says: ${reminderClose}\n    <!--\n${reminderClose}\n    -->`],
  ['removed by a Markdown transformer', `${completionHead}\n    output says: ${reminderClose}\n    MORE\n${reminderClose}`, removeReminderCloser],
  ['removed by a Markdown transformer (tab before printed tag)', `${completionHead}\n    output says:\t${reminderClose}\n    MORE\n${reminderClose}`, removeReminderCloser],
] as const) {
  test(`a wrapped output tag cannot replace a closer ${name}`, () => {
    initTheme('dark', false);
    const user = new UserMessageComponent(source, undefined, 1, transform ? [transform] : []), root = new Root(); root.addChild(user);
    const original = user.render, controller = installTidyUi(root, () => nativeTheme);
    try {
      for (const width of [80, 30, 31, 32, 33, 34, 35, 36]) {
        assert.deepEqual(user.render(width), renderUserCard(user, width, 1, nativeTheme, original).rows, `width=${width}`);
      }
    } finally { controller.restore(); }
  });
}

test('quoted, nested, incomplete and transformer-removed user reminders keep native Markdown', () => {
  initTheme('dark', false);
  const block = [reminderOpen, 'not service text', reminderClose].join('\n');
  const cases: [string, ((text: string) => string)?][] = [
    ['```text\n' + block + '\n```'], ['~~~~\n' + block + '\n~~~~'], [block.split('\n').map(s => '    ' + s).join('\n')],
    ['`' + block + '`'], [block.split('\n').map(s => '> ' + s).join('\n')], ['<pre>\n' + block + '\n</pre>'], ['<!--\n' + block + '\n-->'],
    [listExample], ['- ```text\n' + completionNotice.replace(/^/gmu, '  ') + '\n  ```'], [`${completionNotice}  `],
    [reminderOpen + '\n' + block + '\n' + reminderClose], [reminderOpen + '\nunfinished'], [block, s => s.replace(reminderClose, 'removed')],
    [block, s => '```\n' + s + '\n```'], [block, s => '<pre>\n' + s + '\n</pre>'], [block, s => '<!--\n' + s + '\n-->'], ['no reminder', () => block],
  ];
  for (const [source, transform] of cases) {
    const user = new UserMessageComponent(source, undefined, 1, transform ? [transform] : []), root = new Root(); root.addChild(user);
    // Pi can hide an entire HTML comment, leaving only its two zoned padding rows.
    const native = user.render(58);
    const expected = native.length === 2 ? native : renderUserCard(user, 58, 1, nativeTheme, user.render).rows;
    const controller = installTidyUi(root, () => nativeTheme);
    try {
      assert.deepEqual(user.render(58), expected, source);
      assert.equal(controller.active, true, 'a hidden example must not disable styling for other cards');
    } finally { controller.restore(); }
  }
});

const realPair = `${reminderOpen}\nNOTICE\n${reminderClose}`, example = `${reminderOpen}\nEXAMPLE\n${reminderClose}`;
for (const [name, message] of [
  ['an HTML comment', `<!--\n${example}\n-->\n\n${realPair}`],
  ['an immediately following HTML comment', `${realPair}\n<!--\n${example}\n-->`],
  ['a fenced example', `\`\`\`text\n${example}\n\`\`\`\n\n${realPair}`],
  ['inline raw code', `lead <code>\n${example}\n</code> end\n\n${realPair}`],
  ['an indented list example', `${listExample}\n\n${realPair}`],
] as const) {
  test(`a genuine user reminder alongside ${name} retains its own foreground`, async () => {
    initTheme('dark', false);
    const user = new UserMessageComponent(message), root = new Root(); root.addChild(user);
    const original = user.render, controller = installTidyUi(root, () => nativeTheme);
    try {
      const muted = (await hostCells([nativeTheme.fg('muted', 'x')]))[0]![0]!;
      for (const width of [80, 22, 18]) {
        const rows = user.render(width), before = renderUserCard(user, width, 1, nativeTheme, original).rows;
        const plain = rows.map(stripVTControlCharacters), cells = await hostCells(rows), native = await hostCells(before);
        const real = plain.findIndex(row => row.includes('NOTICE')), quoted = plain.findIndex(row => row.includes('EXAMPLE'));
        assert.ok(real >= 0); const notice = cells[real]![plain[real]!.indexOf('NOTICE')]!;
        assert.deepEqual([notice.fgMode, notice.fg], [muted.fgMode, muted.fg], `genuine reminder at width ${width}`);
        if (quoted < 0) { assert.match(name, /comment/u); continue; }
        const x = plain[quoted]!.indexOf('EXAMPLE'); assert.deepEqual(cells[quoted]![x], native[quoted]![x], `example at width ${width}`);
      }
    } finally { controller.restore(); }
  });
}

for (const [name, text] of [
  ['single', ['`' + reminderClose + '`', 'BEFORE', realPair, 'AFTER'].join('\n\n')],
  ['paired', [['`' + reminderOpen + '`', '`' + reminderClose + '`'].join('\n'), 'BEFORE', realPair, 'AFTER'].join('\n\n')],
  ['adjacent raw HTML', ['BEFORE', realPair + '\n`' + reminderClose + '`', 'AFTER'].join('\n\n')],
] as const) {
  test(`standalone inline-code example (${name}) cannot hide or replace a genuine notification`, async () => {
    initTheme('dark', false);
    const user = new UserMessageComponent(text), root = new Root(); root.addChild(user);
    const original = user.render, controller = installTidyUi(root, () => nativeTheme);
    try {
      const muted = (await hostCells([nativeTheme.fg('muted', 'x')]))[0]![0]!;
      for (const width of [80, 18]) {
        const result = user.render(width), control = renderUserCard(user, width, 1, nativeTheme, original).rows;
        assert.equal(controller.active, true, 'an adjacent example must not disable the adapter');
        const native = await hostCells(control), cells = await hostCells(result), plain = control.map(stripVTControlCharacters);
        const before = plain.findIndex(s => s.includes('BEFORE')), after = plain.findIndex(s => s.includes('AFTER'));
        assert.ok(before >= 1 && after > before);
        const geometry = cardGeometry(width);
        const example = name === 'adjacent raw HTML' ? plain.findIndex((row, y) => y > before && row.includes('`<')) : after;
        assert.ok(example > before && example <= after, 'Pi retained the literal backtick after the closing tag');
        for (let y = 0; y < cells.length; y++) for (let x = 0; x < width; x++) {
          const old = native[y]![x]!, changed = y > before && y < example && x >= geometry.contentX && x < geometry.contentX + geometry.contentWidth && !!old.text.trim();
          assert.deepEqual(cells[y]![x], changed ? { ...old, fg: muted.fg, fgMode: muted.fgMode } : old, `width=${width}, row=${y}, col=${x}`);
        }
      }
    } finally { controller.restore(); }
  });
}
