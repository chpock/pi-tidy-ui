import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { backgroundAnsi, foregroundAnsi, rgbColor } from '@earendil-works/pi-tui';
import { PiTerminal, until as waitForTerminal } from '../../../fixtures/terminal/terminal-harness.mjs';
import { closeTerminals, runCleanupSteps } from '../../../fixtures/terminal/terminal-cleanup.mjs';
import { nativeReady, readPendingJson } from '../../../fixtures/syntax/syntax-observation.mjs';
import { prepareSyntaxNative, captureThenRenderDiagnostics, chooseTheme, waitForSavedThemePreference, settledStats, persisted, until, finish } from '../../../fixtures/syntax/syntax-cli-support.mjs';
import { collectPiSweep, withSavedThemePreference } from '../../../../scripts/highlight-compare/adapters/pi-tidy-ui.mjs';

const { fixture, descriptor } = await prepareSyntaxNative();
const rgb = hex => Number.parseInt(hex.replace('#', ''), 16);
const commentMarkers = ['// TUI_PLAIN', '// TUI_CONTEXT', '// TUI_ADDED', '// TUI_REMOVED', '# TUI_COMMENT'];
const editPath = 'tui-diff.ts';

async function savedCards() {
  const directory = await mkdtemp(resolve('.test-artifacts/tui-palette-'));
  const manager = SessionManager.create(directory, join(directory, 'sessions'));
  manager.appendModelChange('tidy-ui-offline', 'scripted'); manager.appendThinkingLevelChange('off');
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  const cards = [
    { name: 'write', args: { path: 'tui-plain.ts', content: '// TUI_PLAIN\nconst TUI_WRITE=3;' }, details: {} },
    { name: 'edit', args: { path: editPath, oldText: '// TUI_CONTEXT\nconst TUI_OLD=1; // TUI_REMOVED', newText: '// TUI_CONTEXT\nconst TUI_NEW=2; // TUI_ADDED' },
      details: { diff: ' 1 // TUI_CONTEXT\n-2 const TUI_OLD=1; // TUI_REMOVED\n+2 const TUI_NEW=2; // TUI_ADDED' } },
    { name: 'bash', args: { command: 'printf "TUI_BASH"; # TUI_COMMENT' }, details: { exit_code: 0 } },
  ];
  for (const [i, card] of cards.entries()) {
    manager.appendMessage({ role: 'user', content: [{ type: 'text', text: `saved TUI palette card ${i}` }], timestamp: Date.now() });
    manager.appendMessage({ role: 'assistant', content: [{ type: 'toolCall', id: `tui-${i}`, name: card.name, arguments: card.args }],
      api: 'openai-completions', provider: 'tidy-ui-offline', model: 'scripted', usage, stopReason: 'toolUse', timestamp: Date.now() });
    manager.appendMessage({ role: 'toolResult', toolCallId: `tui-${i}`, toolName: card.name, content: [{ type: 'text', text: `saved TUI result ${i}` }], details: card.details, isError: false, timestamp: Date.now() });
  }
  const session = manager.getSessionFile();
  return { directory, session, bytes: readFileSync(session) };
}

// Expectations follow pinned TUI sources except reviewed syntax-comment overrides (including Aura Light #929292,
// Cursor Dark #8a8a8a and Zenburn Dark #a0b99b) and approved sparse diff-role foreground cues.
const expected = {
  'github-dark': { panel: '#010409', context: '#010409', added: '#033a16', removed: '#67060c', addedGutter: '#033a16', removedGutter: '#67060c',
    numbers: '#8b949e', diffNumbers: '#95999e', addedSign: '#60d881', removedSign: '#f85149', comment: '#8b949e' },
  'vercel-light': { panel: '#fafafa', context: '#ffffff', added: '#e6f9e9', removed: '#fdeced', addedGutter: '#d6f5d6', removedGutter: '#ffe5e5',
    numbers: '#666666', diffNumbers: '#666666', addedSign: '#368544', removedSign: '#dc2847', comment: '#888888' },
  'opencode-dark': { panel: '#141414', context: '#141414', added: '#20303b', removed: '#37222c', addedGutter: '#1b2b34', removedGutter: '#2d1f26',
    numbers: '#808080', diffNumbers: '#8f8f8f', addedSign: '#b8db87', removedSign: '#e26a75', comment: '#808080' },
  'aura-light': { comment: '#929292' },
  'cursor-dark': { comment: '#8a8a8a' },
  'zenburn-dark': { comment: '#a0b99b' },
};
const everforestDiffRoles = new Set(['addedCode', 'removedCode', 'addedGutter', 'removedGutter', 'addedSign', 'removedSign']);
const physicalBackgroundRows = [
  { marker: '// TUI_PLAIN', samples: [{ role: 'code', column: item => item.x }] },
  { marker: '// TUI_CONTEXT', samples: [
    { role: 'contextCode', column: item => item.x },
    { role: 'contextGutter', column: item => item.text.lastIndexOf('1', item.x - 1) },
  ] },
  { marker: 'const TUI_NEW', samples: [
    { role: 'addedCode', column: item => item.x },
    { role: 'addedGutter', column: item => item.text.lastIndexOf('2', item.x - 1) },
    { role: 'addedSign', column: item => item.text.lastIndexOf('+', item.x - 1) },
  ] },
  { marker: 'const TUI_OLD', samples: [
    { role: 'removedCode', column: item => item.x },
    { role: 'removedGutter', column: item => item.text.lastIndexOf('2', item.x - 1) },
    { role: 'removedSign', column: item => item.text.lastIndexOf('-', item.x - 1) },
  ] },
];
const physicalRoles = physicalBackgroundRows.flatMap(({ samples }) => samples.map(({ role }) => role));
const uniformBackgrounds = hex => Object.fromEntries(physicalRoles.map(role => [role, hex]));
const physicalBackgroundRgb = {
  'nord-dark': uniformBackgrounds('#3b4252'),
  'everforest-dark': {
    ...uniformBackgrounds('#333c43'),
    addedCode: '#20303b', addedGutter: '#1b2b34', addedSign: '#1b2b34',
    removedCode: '#37222c', removedGutter: '#2d1f26', removedSign: '#2d1f26',
  },
  'solarized-dark': uniformBackgrounds('#073642'),
  'gruvbox-light': {
    ...uniformBackgrounds('#fbf1c7'), contextCode: '#ebdbb2', contextGutter: '#ebdbb2',
    addedCode: '#dcd8a4', addedGutter: '#cec99e', addedSign: '#cec99e',
    removedCode: '#e2c7c3', removedGutter: '#d3bdb9', removedSign: '#d3bdb9',
  },
  'tokyonight-light': {
    ...uniformBackgrounds('#e1e2e7'), contextCode: '#d5d6db', contextGutter: '#d5d6db',
    addedCode: '#d5e5d5', addedGutter: '#c5d5c5', addedSign: '#c5d5c5',
    removedCode: '#f7d8db', removedGutter: '#e7c8cb', removedSign: '#e7c8cb',
  },
  'vercel-light': {
    ...uniformBackgrounds('#fafafa'), contextCode: '#ffffff', contextGutter: '#ffffff',
    addedCode: '#e6f9e9', addedGutter: '#d6f5d6', addedSign: '#d6f5d6',
    removedCode: '#fdeced', removedGutter: '#ffe5e5', removedSign: '#ffe5e5',
  },
  'cursor-dark': {
    ...uniformBackgrounds('#141414'), addedCode: '#1d3024', addedGutter: '#1d3024', addedSign: '#1d3024',
    removedCode: '#35101f', removedGutter: '#35101f', removedSign: '#35101f',
  },
  'github-dark': {
    ...uniformBackgrounds('#010409'), addedCode: '#033a16', addedGutter: '#033a16', addedSign: '#033a16',
    removedCode: '#67060c', removedGutter: '#67060c', removedSign: '#67060c',
  },
  'mercury-dark': {
    ...uniformBackgrounds('#10101a'), contextCode: '#1e1e2a', contextGutter: '#1e1e2a',
    addedCode: '#253433', addedGutter: '#303f40', addedSign: '#303f40',
    removedCode: '#3f2a39', removedGutter: '#4a3546', removedSign: '#4a3546',
  },
  'aura-light': {
    ...uniformBackgrounds('#15141b'), addedCode: '#354933', addedGutter: '#162620', addedSign: '#162620',
    removedCode: '#3f191a', removedGutter: '#26161a', removedSign: '#26161a',
  },
  'opencode-dark': {
    ...uniformBackgrounds('#141414'), addedCode: '#20303b', addedGutter: '#1b2b34', addedSign: '#1b2b34',
    removedCode: '#37222c', removedGutter: '#2d1f26', removedSign: '#2d1f26',
  },
  'zenburn-dark': {
    ...uniformBackgrounds('#4f4f4f'), addedCode: '#4f5f4f', addedGutter: '#4f5f4f', addedSign: '#4f5f4f',
    removedCode: '#5f4f4f', removedGutter: '#5f4f4f', removedSign: '#5f4f4f',
  },
  'osaka-jade-dark': {
    ...uniformBackgrounds('#1a2520'), addedCode: '#15241c', addedGutter: '#121f18', addedSign: '#121f18',
    removedCode: '#241515', removedGutter: '#1f1212', removedSign: '#1f1212',
  },
  'dracula-dark': {
    ...uniformBackgrounds('#21222c'), addedCode: '#1a3a1a', addedGutter: '#1a3a1a', addedSign: '#1a3a1a',
    removedCode: '#3a1a1a', removedGutter: '#3a1a1a', removedSign: '#3a1a1a',
  },
  'catppuccin-light': {
    ...uniformBackgrounds('#e6e9ef'), addedCode: '#d6f0d9', addedGutter: '#c9e3cb', addedSign: '#c9e3cb',
    removedCode: '#f6dfe2', removedGutter: '#e9d3d6', removedSign: '#e9d3d6',
  },
  'dracula-light': {
    ...uniformBackgrounds('#e8e8e2'), addedCode: '#e0ffe0', addedGutter: '#e0ffe0', addedSign: '#e0ffe0',
    removedCode: '#ffe0e0', removedGutter: '#ffe0e0', removedSign: '#ffe0e0',
  },
};
const physicalIndexedBackgrounds = {
  'nord-dark': Object.fromEntries(physicalRoles.map(role => [role, 237])),
  'everforest-dark': { ...Object.fromEntries(physicalRoles.filter(role => !everforestDiffRoles.has(role)).map(role => [role, 237])), addedCode: 235 },
  'solarized-dark': Object.fromEntries(physicalRoles.map(role => [role, 236])),
  'gruvbox-light': { addedCode: 194, addedGutter: 194, addedSign: 194, removedCode: 224, removedGutter: 224, removedSign: 224 },
  'tokyonight-light': { addedCode: 194, addedGutter: 194, addedSign: 194 },
  'cursor-dark': { addedCode: 236 },
  'github-dark': { addedCode: 236 },
  'mercury-dark': { removedGutter: 53, removedSign: 53 },
  'aura-light': { addedCode: 236 },
  'opencode-dark': { addedCode: 236 },
  'zenburn-dark': { addedCode: 237, removedCode: 52, addedGutter: 22, addedSign: 22 },
  'dracula-dark': { addedCode: 236 },
};
const physicalDiffForegroundRgb = {
  'tokyonight-light': { removedSign: '#cc2549' },
  'vercel-light': { removedSign: '#dc2847' },
  'cursor-dark': { addedGutter: '#b4bab7', addedSign: '#85ce9a' },
  'github-dark': { addedGutter: '#b4b9bc', addedSign: '#60d881' },
  'nord-dark': { removedSign: '#d27b87' },
  'aura-light': { addedGutter: '#93bda5' },
  'opencode-dark': { addedGutter: '#93bec2' },
  'osaka-jade-dark': { addedGutter: '#93bda5', removedGutter: '#c99b9e' },
  'dracula-dark': { addedGutter: '#b4bab7' },
  'catppuccin-light': { addedSign: '#2b721d' },
  'dracula-light': { removedSign: '#be2f2c' },
};
function encodeBackground(hex) {
  const value = rgb(hex), color = rgbColor(value >>> 16 & 255, value >>> 8 & 255, value & 255);
  const match = /\x1b\[48;5;(\d+)m/u.exec(backgroundAnsi(color, '256color'));
  assert.ok(match, `Pi's public background encoder emits a 256-color control for ${hex}`);
  return Number(match[1]);
}
function expectedPhysicalBackground(id, role, mode) {
  const background = physicalBackgroundRgb[id]?.[role];
  assert.ok(background, `independent RGB expectation exists for ${id}/${role}`);
  if (mode === 'truecolor') return { bgMode: 3 << 24, bg: rgb(background) };
  const indexed = physicalIndexedBackgrounds[id]?.[role];
  return { bgMode: 2 << 24, bg: indexed ?? encodeBackground(background) };
}
function capturePhysicalBackgrounds(dump, id) {
  const rows = new Map(physicalBackgroundRows.map(({ marker }) => [marker, row(dump, marker)]));
  const backgrounds = {}, foregrounds = {}, foregroundOverrides = physicalDiffForegroundRgb[id] ?? {};
  for (const { marker, samples } of physicalBackgroundRows) {
    const item = rows.get(marker);
    for (const { role, column } of samples) {
      const x = column(item), cell = item.cells[x];
      assert.ok(x >= 0 && cell, `${marker}/${role} has a physical terminal cell`);
      backgrounds[role] = { bgMode: cell.bgMode, bg: cell.bg };
      if (Object.hasOwn(foregroundOverrides, role)) foregrounds[role] = { fgMode: cell.fgMode, fg: cell.fg };
    }
  }
  const firstY = rows.get(physicalBackgroundRows[0].marker).y;
  const geometry = physicalBackgroundRows.map(({ marker }) => {
    const item = rows.get(marker);
    return { marker, text: item.text, x: item.x, y: item.y - firstY };
  });
  return { backgrounds, foregrounds, geometry };
}
function expectedPhysicalBackgrounds(id, mode) {
  return Object.fromEntries(physicalRoles.map(role => [role, expectedPhysicalBackground(id, role, mode)]));
}
const vercelAddedSignIndex = 65;
function row(dump, marker) {
  const y = dump.screen.findIndex(text => text.includes(marker));
  assert.ok(y >= 0, `physical ${marker} row`);
  return { y, text: dump.screen[y], cells: dump.cells[y], x: dump.screen[y].indexOf(marker) };
}
function assertColors(dump, id, syntax = true) {
  const e = expected[id], plain = row(dump, '// TUI_PLAIN'), context = row(dump, '// TUI_CONTEXT');
  assert.equal(plain.cells[plain.x].bg, rgb(e.panel), `${id}/ordinary code background`);
  assert.equal(context.cells[context.x].bg, rgb(e.context), `${id}/unchanged diff background`);
  for (const [r, foreground, background] of [[plain, e.numbers, e.panel], [context, e.diffNumbers, e.context]]) {
    const x = r.text.lastIndexOf('1', r.x - 1); assert.ok(x >= 0, 'physical line number');
    assert.equal(r.cells[x].fg, rgb(foreground), `${id}/line number foreground`);
    assert.equal(r.cells[x].bg, rgb(background), `${id}/line number background`);
  }
  for (const [marker, sign, background, gutter, foreground] of [
    ['const TUI_NEW', '+', e.added, e.addedGutter, e.addedSign],
    ['const TUI_OLD', '-', e.removed, e.removedGutter, e.removedSign],
  ]) {
    const changed = row(dump, marker), x = changed.text.lastIndexOf(sign, changed.x - 1);
    assert.ok(x >= 0, 'physical diff sign');
    assert.equal(changed.cells[changed.x].bg, rgb(background), `${id}/${sign}/code background`);
    assert.equal(changed.cells[x].bg, rgb(gutter), `${id}/${sign}/gutter background`);
    assert.equal(changed.cells[x].fg, rgb(foreground), `${id}/${sign}/sign foreground`);
  }
  if (syntax) for (const marker of commentMarkers) {
    const r = row(dump, marker);
    assert.equal(r.cells[r.x].fg, rgb(e.comment), `${id}/${marker} foreground`);
    assert.ok(r.cells[r.x].italic, `${id}/${marker} italic`);
  }
}
function encodeColor(hex) {
  const value = rgb(hex), color = rgbColor(value >>> 16 & 255, value >>> 8 & 255, value & 255);
  const match = /\x1b\[38;5;(\d+)m/u.exec(foregroundAnsi(color, '256color'));
  assert.ok(match, `Pi's public foreground encoder emits a 256-color control for ${hex}`);
  return Number(match[1]);
}
function expectedPhysicalDiffForegrounds(id, mode) {
  return Object.fromEntries(Object.entries(physicalDiffForegroundRgb[id] ?? {}).map(([role, hex]) => [role, {
    fgMode: mode === 'truecolor' ? 3 << 24 : 2 << 24,
    fg: mode === 'truecolor' ? rgb(hex) : encodeColor(hex),
  }]));
}
function captureCommentCells(dump, id, mode) {
  const color = expected[id]?.comment;
  assert.ok(color, `${id} has an independently selected comment foreground`);
  const fgMode = mode === 'truecolor' ? 3 << 24 : 2 << 24;
  const fg = mode === 'truecolor' ? rgb(color) : encodeColor(color);
  const actual = {}, expectedPaint = {};
  for (const marker of commentMarkers) {
    const item = row(dump, marker), delimiter = marker.startsWith('//') ? '//' : marker[0];
    const text = marker.slice(delimiter.length).trimStart()[0];
    const textX = item.x + marker.indexOf(text, delimiter.length);
    const surface = marker === '// TUI_CONTEXT' ? 'contextCode'
      : marker === '// TUI_ADDED' ? 'addedCode'
        : marker === '// TUI_REMOVED' ? 'removedCode' : 'code';
    const sample = x => {
      const cell = item.cells[x];
      assert.ok(cell, `${id}/${marker} has a physical comment cell at ${x}`);
      return { fgMode: cell.fgMode, fg: cell.fg, italic: Boolean(cell.italic), bgMode: cell.bgMode, bg: cell.bg };
    };
    const expectedCell = { fgMode, fg, italic: true, ...expectedPhysicalBackground(id, surface, mode) };
    actual[marker] = {
      delimiter: Array.from({ length: delimiter.length }, (_, index) => sample(item.x + index)),
      text: sample(textX),
    };
    expectedPaint[marker] = {
      delimiter: Array.from({ length: delimiter.length }, () => expectedCell),
      text: expectedCell,
    };
  }
  return { actual, expected: expectedPaint };
}
test('theme selection waits for the requested family after stale same-variant settings', async () => {
  const stale = { syntaxTheme: { kind: 'theme', id: 'github' }, syntaxThemeVariant: 'light' };
  const requested = { syntaxTheme: { kind: 'theme', id: 'ayu' }, syntaxThemeVariant: 'light' };
  const snapshots = [stale, stale, requested];
  let reads = 0;
  const saved = await waitForSavedThemePreference(() => snapshots[Math.min(reads++, snapshots.length - 1)],
    { familyId: 'ayu', variant: 'light' });
  assert.equal(reads, 3, 'the old family with the requested variant is not accepted as saved');
  assert.deepEqual(saved, requested);
});

test('hidden Light preference merge preserves unrelated saved settings', () => {
  const settings = { syntaxTheme: { kind: 'theme', id: 'github' }, syntaxThemeVariant: 'light', terminalColorsEnabled: false };
  assert.deepEqual(withSavedThemePreference(settings, 'ayu', 'light'),
    { syntaxTheme: { kind: 'theme', id: 'ayu' }, syntaxThemeVariant: 'light', terminalColorsEnabled: false });
});

function commentsPainted(terminal, id, mode = 'truecolor') {
  if (terminal.rendering) return false;
  const screen = terminal.screen(), buffer = terminal.term.buffer.active, color = expected[id].comment;
  const paletteIndex = mode === '256color' ? encodeColor(color) : undefined;
  return commentMarkers.every(marker => {
    const y = screen.findIndex(line => line.includes(marker));
    const cell = y < 0 ? undefined : buffer.getLine(buffer.viewportY + y)?.getCell(screen[y].indexOf(marker));
    const colorMatches = mode === '256color'
      ? cell?.isFgPalette() && cell.getFgColor() === paletteIndex
      : cell?.isFgRGB() && cell.getFgColor() === rgb(color);
    return colorMatches && cell.isItalic();
  });
}

async function waitForReplayPaint(terminal, id, signal, alreadyRefused = false, mode = 'truecolor') {
  const checkRefusal = () => {
    signal.throwIfAborted();
    const failures = terminal.events().filter(event => event.type === 'syntax_native_reply' && event.reply.status === 'error');
    if (failures.length === 0) return false;
    assert.ok(failures.length === 1 && !alreadyRefused, `${id}: more than one native refusal across replay startups`);
    const [failure] = failures;
    assert.ok(failure.kind === 'source' && failure.payload.op === 'highlight'
      && failure.payload.sources.some(source => source.hint?.path === editPath)
      && failure.reply.error.code === 'busy' && failure.reply.error.execution === 'not_started',
    `${id}: unexpected replay refusal (${failure.kind}: ${failure.reply.error.code}/${failure.reply.error.execution})`);
    return true;
  };
  const paint = `${id} physical comment paint (${terminal.output})`;
  const first = await waitForTerminal(() => {
    const retry = checkRefusal();
    return commentsPainted(terminal, id, mode) ? 'painted' : retry && 'retry';
  }, paint);
  if (first === 'retry') {
    // No outstanding job does not mean the edit is ready while its 60-second retry is pending.
    // Observe only terminal bytes and replies here; a fence or command can request a frame.
    await waitForTerminal(() => {
      checkRefusal();
      return commentsPainted(terminal, id, mode);
    }, `${paint} after retry`, 75000);
  }
  return checkRefusal();
}

function sourceWork(stats) {
  return { requests: stats.counts.sourceRequests, styles: stats.counts.styleRequests, piBridges: stats.counts.piBridges,
    piCaptures: stats.counts.piCaptures, dispatches: stats.source.dispatches, lines: stats.source.committedLineCalls,
    bytes: stats.source.committedLineBytes, tails: stats.source.tailCalls, prepared: stats.source.preparedBytes };
}
function assertSourceWorkBaseline(work, label) {
  assert.ok(work.requests > 0 && work.styles > 0 && work.dispatches > 0, `${label} has positive SOURCE/STYLE work`);
  assert.equal(work.piBridges, 0, `${label} uses no Pi bridge`);
  assert.equal(work.piCaptures, 0, `${label} performs no Pi source capture`);
}

for (const mode of ['fullscreen', 'regular']) test(`TUI palettes CLI: ${mode} authored code/context/gutters/fonts, source reuse, native Off and saved replay`,
  { timeout: 120000 }, async t => {
    const saved = await savedCards(), terminals = [];
    const create = (label, config) => {
      const terminal = new PiTerminal(`tui-palette-${mode}-${label}`, { mode, session: saved.session, dimensions: { columns: 100, rows: 100 },
        extensions: [fixture], extraEnv: { ...descriptor, TIDY_UI_TEST_CARD_OBSERVE: '1', TIDY_UI_TEST_SYNTAX_CONFIG: JSON.stringify(config) } });
      terminals.push(terminal); return terminal;
    };
    try {
      const live = create('native', { syntaxTheme: { kind: 'theme', id: 'github' }, syntaxThemeVariant: 'dark' });
      await live.ready();
      const initialRefusal = await waitForReplayPaint(live, 'github-dark', t.signal);
      await settledStats(live, 'tui-initial', s => nativeReady(s) && s.client.effective.id === 'github-dark');
      const initial = await captureThenRenderDiagnostics(live, 'tui-github'); assertColors(initial, 'github-dark');
      const baseline = sourceWork(initial.sample), original = persisted(initial);
      assertSourceWorkBaseline(baseline, 'TUI palette baseline');
      for (const id of ['vercel-light', 'opencode-dark', 'github-dark']) {
        await chooseTheme(live, id);
        await settledStats(live, `tui-ready-${id}`, s => nativeReady(s) && s.client.effective.id === id);
        const dump = await captureThenRenderDiagnostics(live, `tui-${id}`); assertColors(dump, id);
        assert.deepEqual(sourceWork(dump.sample), baseline, 'changing owned TUI paint reuses exact SOURCE/STYLE work');
        assert.deepEqual(persisted(dump), original);
      }
      await live.resize(60, 100); await captureThenRenderDiagnostics(live, 'tui-narrow'); await live.resize(100, 100);
      const warm = await captureThenRenderDiagnostics(live, 'tui-warm'); assertColors(warm, 'github-dark');
      assert.deepEqual(sourceWork(warm.sample), baseline, 'warm frames and resize dispatch no syntax work');
      assert.deepEqual(readFileSync(saved.session), saved.bytes, 'replay rendering does not rewrite saved traffic');
      await live.openTidyMenu(); await live.selectTidyItem('Status & troubleshooting'); await live.selectTidyItem('Use Occipital highlighting');
      await until(async () => (await live.completeTidyRows()).some(text => /Use Occipital highlighting\s+Off/u.test(text)), 'native Off');
      await live.closeTidyMenu();
      const disabledCapture = await live.captureSettled('tui-disabled'), disabled = disabledCapture.sample;
      assert.equal(disabled.client.enabled, false);
      await live.waitForProgress(() => ['// TUI_PLAIN', '// TUI_CONTEXT'].every(marker => live.screen().some(line => line.includes(marker))), 'native-Off file publication');
      assertColors(await live.captureSettled('tui-disabled-published'), 'github-dark', false);
      await chooseTheme(live, 'vercel-light');
      const off = await captureThenRenderDiagnostics(live, 'tui-off-owned'); assertColors(off, 'vercel-light', false);
      assert.equal(off.sample.counts.acquisitions, disabled.counts.acquisitions, 'owned palette selection does not restart disabled native');
      assert.deepEqual(sourceWork(off.sample), sourceWork(disabled), 'native-Off recoloring performs no native or Pi classification');
      assert.equal(live.events().filter(e => ['call', 'result', 'model_context', 'provider_error'].includes(e.type)).length, 0);
      await finish(live);
      const replay = create('restored', { syntaxTheme: { kind: 'theme', id: 'vercel' }, syntaxThemeVariant: 'light' });
      await replay.ready();
      await waitForReplayPaint(replay, 'vercel-light', t.signal, initialRefusal);
      await settledStats(replay, 'tui-replay-ready', s => nativeReady(s) && s.client.effective.id === 'vercel-light');
      const restored = await captureThenRenderDiagnostics(replay, 'tui-restored'); assertColors(restored, 'vercel-light');
      assert.deepEqual(persisted(restored), original);
      assert.equal(replay.events().filter(e => ['call', 'result', 'model_context', 'provider_error'].includes(e.type)).length, 0);
      assert.deepEqual(readFileSync(saved.session), saved.bytes);
      console.log(JSON.stringify({ mode, initial: live.output, replay: replay.output, sourceWork: baseline, themeSourceWorkDelta: 0, resizeSourceWorkDelta: 0 }));
      await finish(replay);
    } finally {
      await runCleanupSteps(() => closeTerminals(terminals), () => rm(saved.directory, { recursive: true, force: true }));
    }
  });
for (const mode of ['fullscreen', 'regular']) test(`TUI palette picker: legacy Light preview, cancellation and Dark-only confirmation in ${mode} Pi`,
  { timeout: 120000 }, async () => {
    const saved = await savedCards(), terminals = [];
    const initialChoice = { syntaxTheme: { kind: 'theme', id: 'aura' }, syntaxThemeVariant: 'light' };
    const initialConfig = `${JSON.stringify(initialChoice, null, 2)}\n`;
    const terminal = new PiTerminal(`tui-legacy-light-${mode}`, { mode, session: saved.session, dimensions: { columns: 72, rows: 100 },
      extensions: [fixture], extraEnv: { ...descriptor, TIDY_UI_TEST_CARD_OBSERVE: '1', TIDY_UI_TEST_THEME_PREVIEW: '1',
        TIDY_UI_TEST_SYNTAX_CONFIG: initialConfig } });
    terminals.push(terminal);
    const configPath = join(terminal.agent, 'extensions/pi-tidy-ui/config.json');
    try {
      await terminal.ready();
      const initialState = await settledStats(terminal, 'tui-legacy-light-initial', s => nativeReady(s) && s.client.effective.id === 'aura-light');
      assert.deepEqual(initialState.client.selected, { kind: 'theme', id: 'aura', variant: 'light' });
      const original = await captureThenRenderDiagnostics(terminal, 'tui-legacy-light-initial-paint');
      const baseline = sourceWork(original.sample), originalSaves = original.sample.counts.themeSaves;
      const originalConfig = readFileSync(configPath, 'utf8');
      assert.deepEqual(JSON.parse(originalConfig).syntaxTheme, initialChoice.syntaxTheme);
      assert.equal(JSON.parse(originalConfig).syntaxThemeVariant, 'light');
      assertSourceWorkBaseline(baseline, 'legacy Light menu baseline');
      const originalTraffic = terminal.events().filter(event => ['call', 'result', 'model_context'].includes(event.type));
      const originalSession = readFileSync(saved.session);
      await terminal.openTidyMenu();
      const legacyVariantRow = await terminal.selectTidyItem('Code color variant', false);
      assert.ok(legacyVariantRow.includes('Light (legacy)'), 'the saved Light choice is shown as legacy, not rewritten');
      await terminal.selectTidyItem('Code color theme');
      terminal.send('Ayu');
      await terminal.waitForScreen(() => terminal.tidyRows().some(row => row.startsWith('→ ') && row.includes('Ayu')), 'Ayu search result');
      const ayuPreviewRow = await terminal.selectTidyItem('Ayu (Dark only)', false);
      assert.ok(ayuPreviewRow.includes('Dark only'), 'the new picker marks Ayu as Dark-only');
      const preview = await settledStats(terminal, 'tui-legacy-light-ayu-preview', s => nativeReady(s) && s.client.effective.id === 'ayu-dark');
      assert.deepEqual(preview.client.selected, { kind: 'theme', id: 'ayu', variant: 'dark' }, 'preview applies Ayu Dark session-locally');
      assert.equal(preview.counts.themeSaves, originalSaves, 'the non-activating preview does not save a theme');
      assert.equal(readFileSync(configPath, 'utf8'), originalConfig, 'preview leaves the saved Aura Light pair byte-identical');
      assert.deepEqual(sourceWork(preview), baseline, 'preview does not repeat SOURCE or STYLE work');
      terminal.send('\x1b');
      await until(() => terminal.tidyRows().some(row => row.includes('Code color theme')), 'theme preview cancellation returns to the root menu');
      const cancelled = await settledStats(terminal, 'tui-legacy-light-cancelled', s => nativeReady(s) && s.client.effective.id === 'aura-light');
      assert.deepEqual(cancelled.client.selected, initialState.client.selected);
      assert.equal(cancelled.counts.themeSaves, originalSaves, 'cancellation does not save a theme');
      assert.equal(readFileSync(configPath, 'utf8'), originalConfig, 'cancellation retains the saved Aura Light pair');
      assert.deepEqual(sourceWork(cancelled), baseline, 'cancellation does not repeat SOURCE or STYLE work');
      await terminal.closeTidyMenu();
      const cancelledPaint = await captureThenRenderDiagnostics(terminal, 'tui-legacy-light-cancelled-paint');
      assert.equal(cancelledPaint.sample.client.effective.id, 'aura-light');
      assert.deepEqual(persisted(cancelledPaint), persisted(original));
      await terminal.openTidyMenu();
      await terminal.selectTidyItem('Code color theme');
      terminal.send('Ayu');
      await terminal.waitForScreen(() => terminal.tidyRows().some(row => row.startsWith('→ ') && row.includes('Ayu')), 'Ayu confirmation result');
      await terminal.selectTidyItem('Ayu (Dark only)');
      const confirmedConfig = await waitForSavedThemePreference(() => readPendingJson(configPath), { familyId: 'ayu', variant: 'dark' });
      await terminal.closeTidyMenu();
      const confirmed = await settledStats(terminal, 'tui-legacy-light-ayu-confirmed', s => nativeReady(s) && s.client.effective.id === 'ayu-dark');
      const confirmedPaint = await captureThenRenderDiagnostics(terminal, 'tui-legacy-light-ayu-confirmed-paint');
      assert.deepEqual(confirmed.client.selected, { kind: 'theme', id: 'ayu', variant: 'dark' });
      assert.equal(confirmed.counts.themeSaves, originalSaves + 1, 'confirmation persists exactly one theme change');
      assert.deepEqual(confirmedConfig.syntaxTheme, { kind: 'theme', id: 'ayu' });
      assert.equal(confirmedConfig.syntaxThemeVariant, 'dark');
      assert.deepEqual(sourceWork(confirmed), baseline, 'confirmation does not repeat SOURCE or STYLE work');
      assert.equal(confirmedPaint.sample.client.effective.id, 'ayu-dark');
      assert.deepEqual(persisted(confirmedPaint), persisted(original));
      assert.deepEqual(terminal.events().filter(event => ['call', 'result', 'model_context'].includes(event.type)), originalTraffic);
      assert.deepEqual(readFileSync(saved.session), originalSession, 'preview and confirmation do not change saved tool traffic');
      await finish(terminal);
    } finally { await closeTerminals(terminals); await rm(saved.directory, { recursive: true, force: true }); }
  });

test('TUI palette picker resolves the unique Catppuccin Macchiato Dark row at 40 columns', { timeout: 120000 }, async () => {
  const saved = await savedCards(), terminals = [];
  const terminal = new PiTerminal('tui-catppuccin-macchiato-dark-40', { mode: 'fullscreen', session: saved.session,
    dimensions: { columns: 40, rows: 100 }, extensions: [fixture], extraEnv: { ...descriptor,
      TIDY_UI_TEST_CARD_OBSERVE: '1', TIDY_UI_TEST_THEME_PREVIEW: '1',
      TIDY_UI_TEST_SYNTAX_CONFIG: JSON.stringify({ syntaxTheme: { kind: 'theme', id: 'github' }, syntaxThemeVariant: 'dark' }) } });
  terminals.push(terminal);
  try {
    await terminal.ready();
    const choice = await chooseTheme(terminal, 'catppuccin-macchiato-dark');
    assert.equal(choice.ellipsized, true, `the narrow picker exposes an explicit ellipsis: ${choice.visibleLabel}`);
    assert.equal(choice.expectedLabel, 'Catppuccin Macchiato (Dark only)');
    assert.ok(choice.visibleLabel.endsWith('…'));
    assert.deepEqual(choice.saved.syntaxTheme, { kind: 'theme', id: 'catppuccin-macchiato' });
    assert.equal(choice.saved.syntaxThemeVariant, 'dark');
    const confirmed = await settledStats(terminal, 'tui-catppuccin-macchiato-dark-40-confirmed',
      sample => nativeReady(sample) && sample.client.effective.id === 'catppuccin-macchiato-dark');
    assert.deepEqual(confirmed.client.selected, { kind: 'theme', id: 'catppuccin-macchiato', variant: 'dark' });
    await finish(terminal);
  } finally { await closeTerminals(terminals); await rm(saved.directory, { recursive: true, force: true }); }
});

test('TUI palette CLI: Vercel Light added sign uses the pinned 256-color output', { timeout: 180000 }, async () => {
  const saved = await savedCards(), terminals = [];
  const terminal = new PiTerminal('tui-palette-vercel-256color', { mode: 'fullscreen', session: saved.session, dimensions: { columns: 100, rows: 100 },
    extensions: [fixture], extraEnv: { ...descriptor, TIDY_UI_TEST_CARD_OBSERVE: '1',
      TIDY_UI_TEST_SYNTAX_CONFIG: JSON.stringify({ syntaxTheme: { kind: 'theme', id: 'vercel' }, syntaxThemeVariant: 'light' }),
      PI_TRUE_COLOR: '0' } });
  terminals.push(terminal);
  try {
    await terminal.ready();
    await waitForReplayPaint(terminal, 'vercel-light', AbortSignal.timeout(120000), false, '256color');
    await settledStats(terminal, 'tui-vercel-256color-ready', s => nativeReady(s) && s.client.effective.id === 'vercel-light');
    const dump = await captureThenRenderDiagnostics(terminal, 'tui-vercel-256color');
    const changed = row(dump, 'const TUI_NEW');
    const sign = changed.text.lastIndexOf('+', changed.x - 1);
    assert.ok(sign >= 0, 'physical added diff sign');
    const screenRow = dump.screen.findIndex(line => line.includes('const TUI_NEW'));
    const cell = screenRow < 0 ? undefined : dump.cells[screenRow]?.[sign];
    assert.ok(cell, 'detached capture contains the physical added-sign cell');
    assert.equal(cell.fgMode, 2 << 24, 'the detached frame records an indexed foreground mode');
    assert.equal(encodeColor(expected['vercel-light'].addedSign), vercelAddedSignIndex, 'the pinned Pi encoder vector is stable');
    assert.equal(cell.fg, vercelAddedSignIndex, 'the detached Vercel Light sign uses its indexed color');
    assert.deepEqual(readFileSync(saved.session), saved.bytes, 'indexed palette rendering leaves saved tool traffic unchanged');
    assert.equal(terminal.events().filter(event => ['call', 'result', 'model_context', 'provider_error'].includes(event.type)).length, 0);
    await finish(terminal);
  } finally { await closeTerminals(terminals); await rm(saved.directory, { recursive: true, force: true }); }
});

test('TUI diff readability preserves approved backgrounds and foregrounds in both modes', { timeout: 180000 }, async t => {
  const saved = await savedCards(), terminals = [], targets = [
    'github-dark', 'nord-dark', 'everforest-dark', 'solarized-dark', 'gruvbox-light', 'tokyonight-light',
    'vercel-light', 'cursor-dark', 'github-dark', 'mercury-dark', 'opencode-dark', 'zenburn-dark',
    'osaka-jade-dark', 'dracula-dark', 'catppuccin-light', 'dracula-light',
  ];
  const actual = { backgrounds: {}, foregrounds: {}, comments: {} }, expectedPaint = { backgrounds: {}, foregrounds: {}, comments: {} };
  try {
    for (const mode of ['truecolor', '256color']) {
      const extraEnv = { ...descriptor, TIDY_UI_TEST_CARD_OBSERVE: '1',
        TIDY_UI_TEST_SYNTAX_CONFIG: JSON.stringify({ syntaxTheme: { kind: 'theme', id: 'aura' }, syntaxThemeVariant: 'light' }) };
      if (mode === '256color') extraEnv.PI_TRUE_COLOR = '0';
      const terminal = new PiTerminal(`tui-diff-readability-${mode}-saved`, { mode: 'fullscreen', session: saved.session,
        dimensions: { columns: 100, rows: 100 }, extensions: [fixture], extraEnv });
      terminals.push(terminal);
      await terminal.ready();
      await waitForReplayPaint(terminal, 'aura-light', t.signal, false, mode);
      await settledStats(terminal, `tui-diff-readability-${mode}-initial`, sample => nativeReady(sample) && sample.client.effective.id === 'aura-light');
      const initial = await captureThenRenderDiagnostics(terminal, `tui-diff-readability-${mode}-initial`);
      assert.deepEqual(initial.sample.client.selected, { kind: 'theme', id: 'aura', variant: 'light' }, 'saved-only Aura Light remains loadable');
      const baseline = sourceWork(initial.sample), original = persisted(initial), initialFrame = capturePhysicalBackgrounds(initial, 'aura-light');
      assertSourceWorkBaseline(baseline, `${mode} restored-card baseline`);
      const initialKey = `${mode}/aura-light`, initialComments = captureCommentCells(initial, 'aura-light', mode);
      actual.backgrounds[initialKey] = initialFrame.backgrounds;
      expectedPaint.backgrounds[initialKey] = expectedPhysicalBackgrounds('aura-light', mode);
      actual.foregrounds[initialKey] = initialFrame.foregrounds;
      expectedPaint.foregrounds[initialKey] = expectedPhysicalDiffForegrounds('aura-light', mode);
      actual.comments[initialKey] = initialComments.actual;
      expectedPaint.comments[initialKey] = initialComments.expected;
      for (const [visitIndex, id] of targets.entries()) {
        const visit = `${String(visitIndex).padStart(2, '0')}-${id}`;
        const capture = `tui-diff-readability-${mode}-${visit}`;
        await chooseTheme(terminal, id);
        await settledStats(terminal, `${capture}-ready`, sample => nativeReady(sample) && sample.client.effective.id === id);
        const dump = await captureThenRenderDiagnostics(terminal, capture);
        const key = `${mode}/${visit}`, observed = capturePhysicalBackgrounds(dump, id);
        actual.backgrounds[key] = observed.backgrounds;
        expectedPaint.backgrounds[key] = expectedPhysicalBackgrounds(id, mode);
        actual.foregrounds[key] = observed.foregrounds;
        expectedPaint.foregrounds[key] = expectedPhysicalDiffForegrounds(id, mode);
        if (expected[id]?.comment) {
          const comments = captureCommentCells(dump, id, mode);
          actual.comments[key] = comments.actual;
          expectedPaint.comments[key] = comments.expected;
        }
        assert.deepEqual(sourceWork(dump.sample), baseline, `${key} theme switch adds no SOURCE/STYLE or Pi work`);
        assert.deepEqual(observed.geometry, initialFrame.geometry, `${key} keeps the saved-card rows and geometry`);
        assert.deepEqual(persisted(dump), original, `${key} preserves saved tool messages`);
      }
      assert.equal(terminal.events().filter(event => ['call', 'result', 'model_context', 'provider_error'].includes(event.type)).length, 0,
        `${mode} performs no tool or model work`);
      assert.deepEqual(readFileSync(saved.session), saved.bytes, `${mode} does not rewrite the saved session`);
      console.log(JSON.stringify({ mode, output: terminal.output, sourceWork: baseline, themeSourceWorkDelta: 0 }));
      await finish(terminal);
    }
    for (const role of everforestDiffRoles) {
      assert.notEqual(expectedPhysicalBackground('everforest-dark', role, '256color').bg, 237,
        `Everforest ${role} remains a distinct authored diff surface`);
    }
    assert.deepEqual(actual, expectedPaint, 'real Pi cells match approved diff backgrounds, foregrounds and comments in both modes');
  } finally {
    await runCleanupSteps(() => closeTerminals(terminals), () => rm(saved.directory, { recursive: true, force: true }));
  }
});

test('Pi-only comparison sweep transitions through hidden Light themes in one session', { timeout: 300000 }, async () => {
  const { readInputs } = await import('../../../../scripts/test/context.mjs');
  const { loadFixtures } = await import('../../../../scripts/highlight-compare/fixtures.mjs');
  const comparisonFixture = loadFixtures(resolve('tests/fixtures/highlight-compare')).fixtures.find(item => item.id === 'python-core');
  assert.ok(comparisonFixture, 'pinned Python source specimen is available');
  const families = ['github', 'aura', 'ayu', 'github'];
  await mkdir(resolve('.test-artifacts'), { recursive: true });
  const output = await mkdtemp(join(resolve('.test-artifacts'), 'tui-pi-light-transition-'));
  const frames = [];
  try {
    await collectPiSweep({ inputs: readInputs(), fixture: comparisonFixture, families, variant: 'light',
      dimensions: { columns: 42, rows: 60 }, output,
      onFrame: async frame => { frames.push(frame); } });
    assert.deepEqual(frames.map(frame => frame.family), families);
    const receipts = frames.map(frame => frame.raw.pages[0].receipt);
    assert.equal(new Set(receipts.map(receipt => receipt.id)).size, families.length, 'each theme capture has its own native receipt ID');
    assert.ok(receipts.every((receipt, index) => index === 0 || receipt.generation === receipts[index - 1].generation && receipt.frames > receipts[index - 1].frames),
      'each transition is captured after a later settled render in the same Pi TUI generation');
    for (const [index, frame] of frames.entries()) {
      const family = families[index];
      assert.equal(frame.raw.readiness.status, 'ready');
      assert.deepEqual(frame.raw.readiness.sample.client.selected, { kind: 'theme', id: family, variant: 'light' });
      assert.equal(frame.raw.effectiveTheme.evidence.id, `${family}-light`);
    }
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});
