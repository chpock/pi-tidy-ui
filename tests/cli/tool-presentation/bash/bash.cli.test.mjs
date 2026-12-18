import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import test from 'node:test';
import { PiTerminal, artifacts, fixtures, plain, lines, byName, assertFits, until } from '../../../fixtures/terminal/terminal-harness.mjs';
import { closeTerminals } from '../../../fixtures/terminal/terminal-cleanup.mjs';
import { allBashCards, bashArguments, persisted, bashCard, bashScreenStyle, mouseAt, panelCells, moveAt, panelAt, bashPointerChecks, traffic, compactContent, bashGeometry, actualCommandCells, referenceCell, hardRows } from '../../../fixtures/presentation/main-cli-support.mjs';
import { assertStockBashStructuredContent, checkedStockBashOutputPath, stockBashNotice, stockBashSavedTruncation,
  stockBashTruncation } from '../../../fixtures/tool-adapters/pi/bash.ts';

const joinedCardText = (tool) => tool.lines.map((row) => plain(row).replace(/^\s*┃\s?/u, '').trim()).join('');

function assertNoReplayTraffic(terminal, phase) {
  const events = terminal.events();
  for (const type of ['call', 'result', 'model_context', 'provider_error'])
    assert.equal(events.filter(event => event.type === type).length, 0, `${phase}: no replay ${type}`);
}

test('real CLI: built-in bash full commands, preview, resize, theme and same-session controls',
  { timeout: 120000 }, async () => {
    const terminals = [];
    const start = async (name, options = {}) => {
      const terminal = new PiTerminal(name, options); terminals.push(terminal);
      await terminal.ready(); await terminal.resize(100, 150); return terminal;
    };
    try {
      const live = await start('bash-real', { tidyUi: true });
      await live.run('bash-real'); const wide = await live.capture('wide');
      const session = wide.session, sessionBytes = readFileSync(session);
      const originalTraffic = traffic(live, 4);
      assert.equal(wide.bashShape, false, 'real built-in bash was not replaced');
      assert.equal(byName(wide, 'bash').length, 4); allBashCards(wide);
      const args = bashArguments(wide);
       assert.ok(args[0].command.includes("<<'TIDY_UI_EOF'\n  HEREDOC_INDENT\n"));
       assert.deepEqual(persisted(wide).filter(entry => entry.role === 'toolResult' && entry.toolName === 'bash')[0].content,
         [{ type: 'text', text: '  HEREDOC_INDENT\nHEREDOC_END\nAFTER_HEREDOC\n' }],
         'the real shell closes the heredoc, runs printf, and emits no warning or marker');
       for (const tool of wide.tools) for (const width of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
         bashCard({ ...tool, lines: tool.tinyLines[width] }, tool.args, { ...wide, width });
         if (width) await assertFits(tool.tinyLines[width], width);
       }
      assert.ok(wide.screen.map(plain).includes(' ┃   HEREDOC_INDENT'), 'supplied two-space heredoc indentation after column-three content origin');
      assert.ok(wide.screen.map(plain).includes(' ┃ HEREDOC_END'));
      assert.equal(lines(byName(wide, 'bash')[2]).filter((row) => /REAL_ROW_\d+/.test(row)).length, 10);
      assert.ok(wide.screen.some((row) => row.includes('… (Click to expand)')));
      assert.ok(!byName(wide, 'bash')[2].lines.some((row) => row.includes('REAL_ROW_11')));
      assert.ok(byName(wide, 'bash')[3].lines.some((row) => row.includes('[error: execution failed]')));
      assert.ok(!byName(wide, 'bash')[3].lines.some((row) => row.includes('[exit code: 7;')), 'built-in transient structuredContent is not a numeric footer source');
      await bashScreenStyle(wide, '$ ', 'dim', 'toolPendingBg');
      await bashScreenStyle(wide, "cat <<'TIDY_UI_EOF'", 'toolTitle', 'toolPendingBg');
      await bashScreenStyle(wide, 'HEREDOC_END', 'toolOutput', 'toolPendingBg');
      await bashScreenStyle(wide, '… (Click to expand)', 'dim', 'toolPendingBg');
      await bashScreenStyle(wide, '[error: execution failed]', 'error', 'toolPendingBg');
       // Every panel row is interactive for expandable cards; exterior cells are not.
       await mouseAt(live, wide, 'for i in $(seq 1 11)');
       let current = await live.capture('command-click'); assert.equal(current.tools[2].expanded, true);
       await mouseAt(live, current, 'for i in $(seq 1 11)', { offset: 1 });
       current = await live.capture('gap-click'); assert.ok(current.tools.every((tool) => !tool.expanded));
      await mouseAt(live, current, 'REAL_ROW_01', { button: 2 });
      current = await live.capture('secondary-click'); assert.ok(current.tools.every((tool) => !tool.expanded));
      await mouseAt(live, current, '… (Click to expand)');
      current = await live.capture('hint-click'); allBashCards(current);
      assert.deepEqual(current.tools.filter((tool) => tool.expanded).map((tool) => tool.id), [wide.tools[2].id]);
      assert.ok(current.screen.some((row) => row.includes('REAL_ROW_11')));
      await mouseAt(live, current, 'REAL_ROW_11');
      current = await live.capture('output-collapse'); allBashCards(current); assert.ok(current.tools.every((tool) => !tool.expanded));
      await mouseAt(live, current, 'REAL_ROW_01');
      current = await live.capture('output-expand'); allBashCards(current); assert.equal(current.tools[2].expanded, true);
      await mouseAt(live, current, 'REAL_ROW_11'); await live.capture('recollapsed');
      await live.resize(24, 150); const narrow = await live.capture('narrow'); allBashCards(narrow);
      for (const tool of narrow.tools) await assertFits(tool.lines, 24);
      // Wide command has no cap and every soft row starts at content origin.
       assert.ok(narrow.tools[1].lines.length > 20);
       assert.ok(narrow.tools[1].lines.length > wide.tools[1].lines.length, 'W-5 content width causes more actual visual rows after resize');
      await live.resize(100, 150); const back = await live.capture('wide-again');
      assert.deepEqual(back.tools.map((tool) => tool.lines), wide.tools.map((tool) => tool.lines));
      live.send('\x0f'); await live.settle(); const expanded = await live.capture('expanded');
      assert.ok(expanded.tools.every((tool) => tool.expanded)); allBashCards(expanded);
      assert.ok(expanded.screen.some((row) => row.includes('REAL_ROW_11')));
      live.send('\x0f'); await live.settle();
      await live.command('/tidy-ui-theme light'); const light = await live.capture('light'); allBashCards(light);
      await bashScreenStyle(light, '$ ', 'dim', 'toolPendingBg');
      await bashScreenStyle(light, "cat <<'TIDY_UI_EOF'", 'toolTitle', 'toolPendingBg');
      await bashScreenStyle(light, 'HEREDOC_END', 'toolOutput', 'toolPendingBg');
      await bashScreenStyle(light, '… (Click to expand)', 'dim', 'toolPendingBg');
      await bashScreenStyle(light, '[error: execution failed]', 'error', 'toolPendingBg');
       await panelCells(light, 0, "cat <<'TIDY_UI_EOF'");
       await panelCells(light, 2, 'for i in $(seq 1 11)');
       await panelCells(light, 3, "printf 'REAL_ERROR", { error: true });
       await moveAt(live, 5, panelAt(light, 2, 'for i in $(seq 1 11)').command);
       const lightEnter = await live.capture('pointer-light-enter');
       await panelCells(lightEnter, 2, 'for i in $(seq 1 11)');
       await moveAt(live, 0, panelAt(lightEnter, 2, 'for i in $(seq 1 11)').command);
       const lightLeave = await live.capture('pointer-light-leave'); await panelCells(lightLeave, 2, 'for i in $(seq 1 11)');
       live.send('\x0f'); await live.settle(); const lightExpanded = await live.capture('pointer-light-expanded');
       await moveAt(live, 5, panelAt(lightExpanded, 3, "printf 'REAL_ERROR").command);
       const lightErrorMove = await live.capture('pointer-light-error-move');
       await panelCells(lightErrorMove, 3, "printf 'REAL_ERROR", { error: true });
       live.send('\x0f'); await live.settle();
       await moveAt(live, 0, panelAt(lightErrorMove, 3, "printf 'REAL_ERROR").command);
       await live.capture('pointer-light-end');
       assert.notDeepEqual(light.tools[0].lines, wide.tools[0].lines);
      await live.command('/tidy-ui-theme dark');
      const stock = await start('bash-real-native', { session, workspace: live.work });
      const native = await stock.capture('native');
      assert.deepEqual(persisted(native), persisted(wide), 'same-session native control receives identical actual tool results and command arguments');
      assert.deepEqual(native.tools.map((tool) => tool.content), wide.tools.map((tool) => tool.content));
      assert.ok(native.tools[0].lines.some((row) => row.includes('$ cat')));
      stock.send('\x0f'); await stock.settle(); const nativeExpanded = await stock.capture('expanded');
      assertNoReplayTraffic(stock, 'native Bash');
      // Later native comparisons use detached captures; keep the shared workspace until final cleanup.
      await stock.close();
      await live.appearance(false); const off = await live.capture('off');
      assert.ok(off.tools.every((tool) => tool.lines.some((row) => row.includes('Took'))), 'live native timing is displayed but not persisted by Pi');
      assert.deepEqual(off.tools.map((tool) => tool.content), native.tools.map((tool) => tool.content));
      await live.appearance(true); allBashCards(await live.capture('on'));
      await live.appearance(false); const offAgain = await live.capture('off-again');
      assert.deepEqual(offAgain.tools.map((tool) => tool.lines), off.tools.map((tool) => tool.lines), 'same live component native rendering restored exactly');
       await live.appearance(true);
       // Keep existing live-duration/native controls before the pointer matrix's reload:
       // Pi does not persist native execution durations in a reconstructed component.
       await bashPointerChecks(live, wide);
       const starts = live.events().filter((event) => event.type === 'start').length;
       await live.command('/reload'); await live.event('start', starts + 1);
       const reloaded = await live.capture('reloaded'); allBashCards(reloaded);
      assert.deepEqual(persisted(reloaded), persisted(wide));
      const activity = traffic(live, 4);
      assert.deepEqual(activity, originalTraffic, 'live Bash presentations preserve tool and model traffic');
      assert.ok(readFileSync(session).equals(sessionBytes), 'live Bash presentations preserve the original session bytes');
      await live.close();
      const replay = await start('bash-real-replay', { tidyUi: true, session, workspace: live.work });
      const resumed = await replay.capture('replay'); allBashCards(resumed);
      assert.deepEqual(resumed.tools.map((tool) => tool.lines), reloaded.tools.map((tool) => tool.lines));
      assert.deepEqual(persisted(resumed), persisted(native));
      await replay.appearance(false); const replayOff = await replay.capture('off');
      assert.deepEqual(replayOff.tools.map((tool) => tool.lines), native.tools.map((tool) => tool.lines), 'same-session native replay restored exactly without unpersisted live duration');
      await replay.appearance(true); allBashCards(await replay.capture('on'));
      assertNoReplayTraffic(replay, 'owned Bash after Off/On');
      await replay.close();
      const card = await start('bash-real-card', { tidyUi: true, session, workspace: live.work, flags: ['--tidy-ui-card', 'bash'] });
      const nativeCard = await card.capture('card');
      assert.deepEqual(nativeCard.tools.map((tool) => tool.lines), native.tools.map((tool) => tool.lines));
      assertNoReplayTraffic(card, 'Bash card override');
      await card.close();
      const compactOverride = await start('bash-real-compact', { tidyUi: true, session, workspace: live.work,
        flags: ['--tidy-ui-card', 'bash', '--tidy-ui-compact', 'bash'] });
      const compacted = await compactOverride.capture('compact');
      for (const tool of compacted.tools) compactContent(tool);
      compactOverride.send('\x0f'); await compactOverride.settle(); const overrideExpanded = await compactOverride.capture('expanded');
      assert.deepEqual(overrideExpanded.tools.map((tool) => tool.lines), nativeExpanded.tools.map((tool) => tool.lines), 'explicit compact opt-out uses native expanded cards');
      assertNoReplayTraffic(compactOverride, 'Bash compact override');
      await compactOverride.close();
      const regular = await start('bash-real-regular', { tidyUi: true, mode: 'regular', session, workspace: live.work });
      allBashCards(await regular.capture('collapsed'));
      await regular.resize(24, 150); allBashCards(await regular.capture('narrow'));
      await regular.resize(100, 150); regular.send('\x0f'); await regular.settle();
      const regularExpanded = await regular.capture('expanded'); allBashCards(regularExpanded); assert.ok(regularExpanded.tools.every((tool) => tool.expanded));
      assertNoReplayTraffic(regular, 'regular Bash');
      assert.ok(readFileSync(session).equals(sessionBytes), 'same-session Bash presentations preserve the original session bytes');
      writeFileSync(join(artifacts, 'bash-real-coverage.json'), JSON.stringify({ calls: activity.filter((event) => event.type === 'call').length,
        results: activity.filter((event) => event.type === 'result').length, modelContexts: activity.filter((event) => event.type === 'model_context').length,
         builtIn: true, widths: [100, 24, 100], liveComponentWidths: [0, 1, 2, 3, 4, 5, 6, 7, 8],
         pointerViewport: [100, 35], pointerInputs: live.pointerInputs.length,
         selectionObserved: ['pointer-selection-drag', 'pointer-active-selection-click'],
         commands: args, session, modes: ['fullscreen', 'regular'],
        checked: ['heredoc indentation', 'uncapped hard-wrapped commands', '10-row preview', 'real nonzero exit generic footer', 'whole-panel command/gap/output/hint/border/inside/right-edge/top/bottom/footer clicks', 'exterior/separator/nonexpandable/secondary guards', 'actual SGR selection drag/double-click guard and public selection observation', 'native wheel scrolling', 'no-hover native SGR move/enter/margin/editor/focus leave/transfer with strictly steady neutral paint', 'steady neutral paint across resize/off/on/reload and re-entry', 'native /settings fullscreen→regular→fullscreen renderer replacement with retained traffic and no lifecycle events', 'regular replacement Ctrl+O expand/collapse and complete independent body oracle', 'steady neutral panel cells across native mode switches and fullscreen SGR enter/margin/focus leave', 'Ctrl+O', 'dark/light semantic/steady-neutral-background/normal-and-error-border cells', 'off/on/reload/replay', 'native-card and compact precedence', 'identical actual session args/results'] }, null, 2));
    } finally { await closeTerminals(terminals.reverse()); }
  });

test('real CLI: gated actual built-in bash streaming and argument pending',
  { timeout: 60000 }, async () => {
    const live = new PiTerminal('bash-stream', { tidyUi: true });
    try {
      await live.ready(); await live.resize(100, 120);
      live.send('run bash-stream\r'); await live.event('provider_gate');
      const pending = await live.capture('arguments-pending');
      assert.equal(pending.bashShape, false);
      assert.ok(pending.tools[0].lines.some((row) => plain(row).includes('$ for i')));
      assert.ok(!pending.tools[0].lines.some((row) => plain(row).includes('… (Click')));
      assert.ok(!pending.tools[0].lines.some((row) => plain(row).includes('[error:')));
      await bashScreenStyle(pending, '$ ', 'dim', 'toolPendingBg');
      writeFileSync(join(live.output, 'provider-go'), 'go');
      await until(() => existsSync(join(live.output, 'shell-ready')), 'actual shell emitted 12 rows and reached gate');
      await until(() => live.events().some((event) => event.type === 'execution_update' && JSON.stringify(event.partialResult).includes('LIVE_ROW_12')), 'real built-in partial update');
      let streaming = await live.capture('partial'); allBashCards(streaming, { partial: true });
      assert.equal(streaming.tools[0].content[0].text.includes('LIVE_ROW_12'), true);
      assert.ok(!streaming.screen.some((row) => row.includes(' LIVE_ROW_12')));
      await bashScreenStyle(streaming, 'LIVE_ROW_01', 'toolOutput', 'toolPendingBg');
      await mouseAt(live, streaming, '… (Click to expand)');
      streaming = await live.capture('partial-expanded'); allBashCards(streaming, { partial: true });
      assert.equal(streaming.tools[0].expanded, true); assert.ok(streaming.screen.some((row) => row.includes(' LIVE_ROW_12')));
      await live.resize(24, 120); const narrow = await live.capture('partial-narrow'); allBashCards(narrow, { partial: true });
      await live.resize(100, 120); streaming = await live.capture('partial-wide');
      await mouseAt(live, streaming, 'LIVE_ROW_12');
      const collapsed = await live.capture('partial-collapsed'); assert.equal(collapsed.tools[0].expanded, false);
      writeFileSync(join(live.output, 'shell-final'), 'go'); await live.event('agent_end');
      const final = await live.capture('final'); allBashCards(final);
      assert.ok(final.tools[0].content[0].text.includes('LIVE_FINAL'));
      live.send('\x0f'); await live.settle(); const expanded = await live.capture('final-expanded'); allBashCards(expanded);
      assert.equal(expanded.tools[0].lines.filter((row) => plain(row).replace(/^ ┃ /u, '').trim() === 'LIVE_ROW_01').length, 1, 'overlapping built-in snapshots were not appended');
      assert.ok(expanded.screen.some((row) => plain(row).replace(/^ ┃ /u, '').trim() === 'LIVE_FINAL'));
      const observed = traffic(live, 1);
      writeFileSync(join(artifacts, 'bash-stream-coverage.json'), JSON.stringify({ builtIn: true,
        calls: observed.filter((event) => event.type === 'call').length, results: observed.filter((event) => event.type === 'result').length,
        updates: live.events().filter((event) => event.type === 'execution_update').length,
        gates: ['provider-go', 'shell-ready', 'shell-final'], snapshots: ['arguments pending', '12-row actual partial', 'expanded partial', '24-column partial', 'final'],
        checked: ['pending theme', 'partial output mouse expansion/collapse', 'resize recomputes hit regions', 'final replaces overlapping snapshots', 'Ctrl+O'] }, null, 2));
    } finally { await closeTerminals([live]); }
  });

test('real CLI: an expanded Bash card publishes output produced in the external editor pause',
  { timeout: 45000 }, async () => {
    const editor = 'bash-resume-editor.mjs';
    // Pi splits this setting on spaces; use the prepared node and a workspace-relative script.
    const live = new PiTerminal('bash-external-editor', { tidyUi: true,
      agentSettings: { externalEditor: `node ./${editor}` },
      tidyUiSettings: { nativeHighlightingEnabled: false, terminalColorsEnabled: false }, dimensions: { columns: 110, rows: 80 } });
    const writeGate = name => writeFileSync(join(live.output, name), 'go');
    const outputRow = (screen, text) => screen.some(row => row.trimEnd() === ` ┃ ${text}`);
    try {
      copyFileSync(join(fixtures, 'pi-drivers', editor), join(live.work, editor));
      await live.ready();
      live.send('\x0f'); await live.settle();
      live.send('run bash-stream\r'); await live.event('provider_gate'); writeGate('provider-go');
      await until(() => live.events().some(event => event.type === 'execution_update' &&
        JSON.stringify(event.partialResult).includes('LIVE_ROW_12')), 'real Bash partial result before the editor');
      const before = await live.capture('before-external-editor');
      assert.equal(before.bashShape, false);
      assert.equal(byName(before, 'bash')[0].expanded, true);
      assert.equal(outputRow(before.screen, 'LIVE_ROW_12'), true);
      assert.equal(outputRow(before.screen, 'LIVE_FINAL'), false);

      live.send('\x07');
      await until(() => live.screen().some(row => row.includes('BASH_RESUME_EDITOR_ACTIVE')), 'Pi launched the gated external editor');
      writeGate('shell-final'); await live.event('agent_end');
      const results = live.events().filter(event => event.type === 'result' && event.name === 'bash');
      assert.equal(results.length, 1);
      assert.match(results[0].content[0].text, /\nLIVE_FINAL\n/u, 'the real Bash result contained the new line while Pi was stopped');
      writeGate('editor-return');
      // Do not send input, resize, fence, or capture until Pi actually writes the new row.
      await until(async () => { live.health(); await live.queue; return outputRow(live.screen(), 'LIVE_FINAL'); },
        'the resumed physical screen shows the new Bash output without an observation-induced redraw');
      const resumed = await live.capture('after-external-editor');
      assert.equal(outputRow(resumed.screen, 'LIVE_FINAL'), true);
      assert.deepEqual(persisted(resumed).filter(entry => entry.role === 'toolResult' && entry.toolName === 'bash').map(entry => entry.content),
        [results[0].content]);
      assert.equal(live.events().filter(event => event.type === 'call' && event.name === 'bash').length, 1);
    } finally { writeGate('editor-return'); await closeTerminals([live]); }
  });

for (const mode of ['fullscreen', 'regular']) test(`real CLI: Bash formation stays compact through execution and replay (${mode})`,
  { timeout: 120000 }, async () => {
    const terminals = [];
    const description = 'Pending Bash command';
    const command = "printf 'BASH_COMPACT_TRANSITION_RESULT\\n'";
    const args = { description, command };
    const resultContent = [{ type: 'text', text: 'BASH_COMPACT_TRANSITION_RESULT\n' }];
    const start = async (name, options = {}) => {
      const terminal = new PiTerminal(`bash-compact-transition-${mode}-${name}`, { tidyUi: true, mode, ...options });
      terminals.push(terminal); await terminal.ready(); await terminal.resize(100, 120); return terminal;
    };
    const assertNoExecution = terminal => {
      for (const type of ['call', 'result']) assert.equal(terminal.events().filter(event => event.type === type).length, 0,
        `${type} has not started while the provider holds tool formation`);
    };
    const compactSummary = (dump, expectedArgs) => {
      const tools = byName(dump, 'bash'); assert.equal(tools.length, 1);
      const tool = tools[0]; assert.deepEqual(tool.args, expectedArgs);
      const rows = compactContent(tool).map(plain);
      assert.ok(rows.join(' ').includes(description), 'compact Bash summary retains the streamed description');
      assert.doesNotMatch(tool.lines.map(plain).join('\n'), /[\u2500-\u257F]/u, 'compact summary has no native call-card geometry');
      assert.doesNotMatch(tool.lines.map(plain).join('\n'), /(?:^|\n)\s*\$\s|Took \d|[✓✗]/u, 'compact summary has no native command, duration or completion marker');
      const y = dump.screen.findIndex(row => row.includes(rows[0].trim()));
      assert.ok(y >= 0, 'compact summary is visible on the physical terminal');
      const x = dump.screen[y].indexOf('bash'); assert.ok(x >= 0);
      assert.equal(dump.cells[y][x].bgMode, 0, 'compact summary uses no call-card background');
      return tool;
    };
    const assertFormingRender = dump => {
      const tool = byName(dump, 'bash')[0]; assert.ok(tool);
      assert.deepEqual(tool.args, args, 'complete command arguments are streamed while the provider still holds formation');
      if (tool.lines.some(row => plain(row).includes('┃'))) bashCard(tool, args, dump, { partial: true });
      else {
        const summary = compactSummary(dump, args);
        assert.ok(summary.lines.map(plain).join(' ').includes('BASH_COMPACT_TRANSITION_RESULT'), 'unprepared Bash remains a useful command summary');
      }
    };
    const raw = ({ id, args, content, details, isError }) => ({ id, args, content, details, isError });
    try {
      const live = await start('live');
      live.send('run bash-compact-transition\r'); await live.event('bash_compact_formation_gate');
      const forming = await live.capture('description-only');
      assert.equal(forming.bashShape, false, 'the scenario uses Pi built-in Bash, not a synthetic Bash renderer');
      compactSummary(forming, { description }); assertNoExecution(live);

      live.send('\x0f'); await live.settle();
      const toggled = await live.capture('ctrl-o-while-forming');
      compactSummary(toggled, { description }); assertNoExecution(live);

      writeFileSync(join(live.output, 'bash-compact-formation-go'), 'go');
      await live.event('provider_gate');
      const commandFormed = await live.capture('command-formed');
      assert.equal(commandFormed.bashShape, false);
      assertFormingRender(commandFormed); assertNoExecution(live);

      writeFileSync(join(live.output, 'provider-go'), 'go'); await live.event('agent_end');
      const final = await live.capture('executed'); allBashCards(final);
      assert.equal(final.tools.length, 1); assert.deepEqual(final.tools.map(raw)[0].args, args);
      assert.deepEqual(final.tools[0].content, resultContent, 'the real built-in Bash result is complete and exact');
      assert.ok(final.screen.some(row => plain(row).includes('BASH_COMPACT_TRANSITION_RESULT')), 'the completed owned command/result frame is physical');
      assert.equal(final.tools[0].details, undefined, 'untruncated built-in Bash does not persist transient structured metadata');
      assert.equal(final.tools[0].isError, false);
      const observed = traffic(live, 1);
      assert.deepEqual(observed.filter(event => event.type === 'call').map(event => event.input), [args]);
      const result = observed.find(event => event.type === 'result');
      assert.ok(result); assert.deepEqual(result.content, resultContent);
      assert.equal(result.details, undefined); assert.equal(result.isError, false);
      const resultForContext = { name: 'bash', content: result.content, isError: result.isError,
        ...(result.details === undefined ? {} : { details: result.details }) };
      assert.deepEqual(observed.filter(event => event.type === 'model_context').map(event => event.results), [[], [resultForContext]]);
      const saved = persisted(final);
      assert.deepEqual(saved, [{ name: 'bash', arguments: args }, { role: 'toolResult', toolName: 'bash',
        content: resultContent, details: result.details, isError: false }]);
      const session = final.session, sessionBytes = readFileSync(session);

      for (const width of [24, 100]) {
        await live.resize(width, 120); const resized = await live.capture(`width-${width}`); allBashCards(resized);
        assert.deepEqual(resized.tools.map(raw), final.tools.map(raw), 'resize preserves the exact executed call and result');
        assert.deepEqual(persisted(resized), saved);
        assert.equal(resized.session, session, 'resize keeps the original session path');
        assert.ok(readFileSync(session).equals(sessionBytes), 'resize preserves the original session bytes');
        assert.deepEqual(traffic(live, 1), observed, 'resize does not execute Bash or call the provider again');
      }
      const workspace = live.work;
      await live.close();
      const sameSession = await start('same-session', { session, workspace });
      const replayed = await sameSession.capture('replay'); allBashCards(replayed);
      assert.ok(replayed.screen.some(row => plain(row).includes('BASH_COMPACT_TRANSITION_RESULT')), 'replay physically restores the owned Bash result');
      assert.deepEqual(replayed.tools.map(raw), final.tools.map(raw));
      assert.deepEqual(persisted(replayed), saved);
      assert.equal(replayed.session, session, 'replay uses the original session path');
      assert.ok(readFileSync(session).equals(sessionBytes), 'Bash formation replay preserves the original session bytes');
      const replayEvents = sameSession.events();
      for (const type of ['call', 'result', 'model_context', 'provider_error'])
        assert.equal(replayEvents.filter(event => event.type === type).length, 0, `replay does not emit ${type}`);
    } finally { await closeTerminals(terminals.reverse()); }
  });

test('real CLI: isolated opt-in representative bash metadata, comments and output boundaries',
  { timeout: 90000 }, async () => {
    const terminals = [];
    const start = async (name, options = {}) => {
      const terminal = new PiTerminal(name, { tidyUi: true, extraEnv: { TIDY_UI_TEST_BASH_SHAPE: '1' }, ...options });
      terminals.push(terminal); await terminal.ready(); await terminal.resize(100, 240); return terminal;
    };
    try {
      const live = await start('bash-shapes'); await live.run('bash-shapes'); const wide = await live.capture('wide');
      const session = wide.session, sessionBytes = readFileSync(session);
      const originalTraffic = traffic(live, 14);
      assert.equal(wide.bashShape, true); allBashCards(wide);
      const tools = byName(wide, 'bash'); assert.equal(tools.length, 14);
      assert.ok(tools[0].lines.some((row) => row.includes('# Representative task description')));
      assert.ok(joinedCardText(tools[0]).includes('# Running in ' + resolve(wide.cwd, '../other/./dir')),
        'the full normalized working directory remains present across physical wrapped rows');
      for (const text of ['(no output)', 'Background task started: task-id-123', '[exit code: 99]', 'Command exited with code 77'])
        assert.ok(tools[0].lines.some((row) => row.includes(text)), `returned literal preserved: ${text}`);
      assert.equal(tools[1].lines.filter((row) => stripVTControlCharacters(row).slice(3, -2).trim()).length, 1, 'whitespace-only output and equivalent cwd produce command only');
      assert.ok(!tools[2].lines.some((row) => row.includes('Running in')), 'absolute current cwd equivalent produces no comment');
      assert.ok(!tools[2].lines.some((row) => row.includes('Click to expand')), 'exactly ten visual output rows have no hint');
      assert.ok(tools[3].lines.some((row) => row.includes('Click to expand')), 'eleven visual output rows have hint');
      assert.ok(!tools[4].lines.some((row) => row.includes('Click to expand')), '221 characters wrap into three visual rows at 100');
      for (const index of [10, 11, 12, 13]) assert.ok(!tools[index].lines.some((row) => row.includes('[exit code:') || row.includes('[error:')), 'zero/string/null/transient status has no footer');
      await bashScreenStyle(wide, '# Representative task description', 'muted', 'toolPendingBg');
      await bashScreenStyle(wide, '[exit code: 7]', 'error', 'toolPendingBg');
      await mouseAt(live, wide, '# Representative task description'); let current = await live.capture('comment-click');
      assert.ok(current.tools.every((tool) => !tool.expanded));
      await mouseAt(live, current, '# Running in', { offset: 1 }); current = await live.capture('comment-gap-click');
      assert.ok(current.tools.every((tool) => !tool.expanded));
      await mouseAt(live, current, '[exit code: 7]'); current = await live.capture('footer-click');
      assert.ok(current.tools.every((tool) => !tool.expanded));
      await live.resize(24, 240); const narrow = await live.capture('narrow'); allBashCards(narrow);
      assert.ok(narrow.tools[4].lines.some((row) => row.includes('… (Click')), 'more than ten W-5 visual output rows use a ten-row preview; allBashCards independently checks the complete shortened hint');
      for (const tool of narrow.tools) await assertFits(tool.lines, 24);
      await live.resize(100, 240); const back = await live.capture('wide-again');
      assert.deepEqual(back.tools.map((tool) => tool.lines), wide.tools.map((tool) => tool.lines));
      live.send('\x0f'); await live.settle(); const expanded = await live.capture('expanded'); allBashCards(expanded);
      assert.ok(expanded.tools.every((tool) => tool.expanded));
      assert.ok(expanded.tools[3].lines.some((row) => row.includes('SHAPE_ROW_11')));
      live.send('\x0f'); await live.settle();
      const native = await start('bash-shapes-native', { tidyUi: false, session, workspace: live.work });
      const control = await native.capture('native'); assert.deepEqual(persisted(control), persisted(wide));
      assertNoReplayTraffic(native, 'native Bash shapes');
      await native.close();
      await live.appearance(false); const off = await live.capture('off');
      assert.deepEqual(off.tools.map((tool) => tool.content), control.tools.map((tool) => tool.content));
      await live.appearance(true); allBashCards(await live.capture('on'));
      await live.appearance(false); const offAgain = await live.capture('off-again');
      assert.deepEqual(offAgain.tools.map((tool) => tool.lines), off.tools.map((tool) => tool.lines), 'same live native fixture rendering restored exactly');
      await live.appearance(true);
      const observed = traffic(live, 14);
      assert.deepEqual(observed, originalTraffic, 'live Bash shape presentations preserve tool and model traffic');
      assert.ok(readFileSync(session).equals(sessionBytes), 'live Bash shape presentations preserve the original session bytes');
      await live.close();
      const replay = await start('bash-shapes-replay', { session, workspace: live.work });
      const resumed = await replay.capture('replay'); allBashCards(resumed);
      assert.deepEqual(resumed.tools.map((tool) => tool.lines), wide.tools.map((tool) => tool.lines), 'details footer is stable live/replay; transient structuredContent intentionally ignored');
      assert.deepEqual(persisted(resumed), persisted(wide));
      await replay.appearance(false); const replayOff = await replay.capture('off');
      assert.deepEqual(replayOff.tools.map((tool) => tool.lines), control.tools.map((tool) => tool.lines), 'same-session fixture native replay restored exactly');
      await replay.appearance(true);
      assertNoReplayTraffic(replay, 'owned Bash shapes after Off/On');
      await replay.close();
      assert.ok(readFileSync(session).equals(sessionBytes), 'Bash shape replay preserves the original session bytes');
      // Independent invocation for partial/final replacement, never an installed AFT execution.
      const stream = await start('bash-shape-stream'); stream.send('run bash-shape-stream\r'); await stream.event('shape_gate');
      let partial = await stream.capture('partial-one'); allBashCards(partial, { partial: true });
      assert.ok(!partial.tools[0].lines.some((row) => row.includes('[exit code:') || row.includes('[error:')));
      await bashScreenStyle(partial, 'OLD_PARTIAL', 'toolOutput', 'toolPendingBg');
       await mouseAt(stream, partial, 'Streaming comment');
       partial = await stream.capture('stream-comment-click'); assert.equal(partial.tools[0].expanded, true);
       await mouseAt(stream, partial, 'Streaming comment', { offset: 1 });
       partial = await stream.capture('stream-comment-gap-collapse'); assert.equal(partial.tools[0].expanded, false);
       await mouseAt(stream, partial, '… (Click to expand)');
      partial = await stream.capture('partial-expanded'); allBashCards(partial, { partial: true }); assert.equal(partial.tools[0].expanded, true);
      writeFileSync(join(stream.output, 'shape-next'), 'go'); await stream.event('shape_gate', 2);
      const replacement = await stream.capture('partial-two'); allBashCards(replacement, { partial: true });
      assert.ok(!replacement.tools[0].lines.some((row) => row.includes('OLD_PARTIAL') || row.includes('SHAPE_ROW_')));
      assert.ok(replacement.tools[0].lines.some((row) => row.includes('REPLACEMENT_PARTIAL')));
      writeFileSync(join(stream.output, 'shape-final'), 'go'); await stream.event('agent_end');
      const final = await stream.capture('final'); allBashCards(final);
      assert.deepEqual(final.tools[0].content, [{ type: 'text', text: 'FINAL_ONLY' }]);
      assert.ok(!final.tools[0].lines.some((row) => row.includes('PARTIAL')));
      await bashScreenStyle(final, '[exit code: 7; error: execution failed]', 'error', 'toolPendingBg');
      traffic(stream, 1);
      writeFileSync(join(artifacts, 'bash-shapes-coverage.json'), JSON.stringify({ installedAFT: false, optIn: 'TIDY_UI_TEST_BASH_SHAPE=1',
        calls: observed.filter((event) => event.type === 'call').length, results: observed.filter((event) => event.type === 'result').length,
        streamCalls: 1, streamUpdates: stream.events().filter((event) => event.type === 'execution_update').length,
        cases: bashArguments(wide).map((args) => args.fixtureCase), widths: [100, 24, 100],
        checked: ['description/workdir comments', 'equivalent cwd omission', 'whitespace-only and interior blanks', 'literal task/status text', '10/11 visual rows',
          'structured persisted status combinations', 'transient structuredContent ignored', 'nonexpandable comments/gaps/footer ignored; streaming expandable comment/gap toggle', 'stream snapshots replace', 'partial footer suppressed', 'final generic error footer', 'native off/replay data identity'] }, null, 2));
    } finally { await closeTerminals(terminals.reverse()); }
  });

test('real CLI: isolated bash presentation exceptions preserve exact traffic',
  { timeout: 150000 }, async () => {
    const terminals = [];
    const start = async (name, options = {}) => {
      const terminal = new PiTerminal(name, { tidyUi: true, extraEnv: { TIDY_UI_TEST_BASH_SHAPE: '1' }, ...options });
      terminals.push(terminal); await terminal.ready(); await terminal.resize(100, 360); return terminal;
    };
    const row = (count) => Array.from({ length: count }, (_, i) => `SHAPE_ROW_${String(i + 1).padStart(2, '0')}`);
    // Fresh literal fixture expectations: these checks do not derive expected traffic from the layout oracle.
    const cases = [
      ['suffix-match', 'BODY\n \t\n[exit code: 7]\n\n \t', 7, false],
      ['suffix-mismatch', 'BODY\n\n[exit code: 8]', 7, false],
      ['suffix-no-gap', 'BODY\n[exit code: 7]', 7, false],
      ['suffix-combined', 'BODY\n\n[exit code: -2; error: execution failed]', -2, true],
      ['suffix-error-only', 'BODY\n\n[error: execution failed]', undefined, true],
      ['suffix-error-mismatch', 'BODY\n\n[exit code: 7]', 7, true],
      ['suffix-success', 'BODY\n\n[exit code: 0]', 0, false],
      ['suffix-unknown', 'BODY\n\n[exit code: 7]', undefined, false],
      ['suffix-string', 'BODY\n\n[exit code: 7]', '7', false],
      ['suffix-indent', 'BODY\n\n [exit code: 7]', 7, false],
      ['suffix-spaces', 'BODY\n\n[exit code: 7] ', 7, false],
      ['suffix-fragment', 'BODY\n\nPREFIX [exit code: 7]', 7, false],
      ['suffix-nonterminal', 'BODY\n\n[exit code: 7]\nAFTER_SUFFIX', 7, false],
      ['suffix-double', 'BODY\n\n[exit code: 7]\n\n[exit code: 7]', 7, false],
      ['preview-one-blank', row(9).join('\n') + '\n\nHIDDEN_TAIL', undefined, false],
      ['preview-two-blanks', row(9).join('\n') + '\n\n \t\nHIDDEN_TAIL', undefined, false],
      ['preview-interior', row(3).join('\n') + '\n\n' + row(5).join('\n') + '\n\nHIDDEN_TAIL', undefined, false],
      ['preview-empty', ' '.repeat(1100) + 'HIDDEN_TAIL', undefined, false],
      ['suffix-deep', row(9).join('\n') + '\n\nEXTRA_CONTENT\nHIDDEN_TAIL\n\n[exit code: 7]', 7, false],
      ['suffix-only', '\n[exit code: 7]', 7, false],
    ];
    const body = (tool) => {
      const rows = tool.lines.map(stripVTControlCharacters);
      const top = rows.findIndex((line) => line.includes('┃'));
      return rows.slice(top + 1, -1).map((line) => line.slice(3, -2));
    };
    const byCase = (dump, name) => {
      const index = cases.findIndex(([fixtureCase]) => fixtureCase === name);
      assert.ok(index >= 0); return byName(dump, 'bash')[index];
    };
    const literalCount = (dump, name, literal, count) => assert.equal(
      body(byCase(dump, name)).filter((line) => line.includes(literal)).length, count, `${name}: exact visible count of ${literal}`);
    const identity = (actual, baseline, sessionBytes) => {
      assert.deepEqual(actual.branch, baseline.branch, 'complete branch remains byte-value exact');
      assert.deepEqual(persisted(actual), persisted(baseline), 'all persisted calls/results remain exact');
      assert.deepEqual(actual.tools.map(({ id, args, content, details, isError }) => ({ id, args, content, details, isError })),
        baseline.tools.map(({ id, args, content, details, isError }) => ({ id, args, content, details, isError })), 'live raw tool state remains exact');
      assert.equal(readFileSync(actual.session, 'utf8'), sessionBytes, 'saved session bytes unchanged by presentation');
    };
    const previewChecks = (dump) => {
      for (const name of ['preview-one-blank', 'preview-two-blanks', 'preview-interior', 'suffix-deep']) {
        const rows = body(byCase(dump, name));
        const hint = rows.findIndex((line) => line.startsWith('… (Click'));
        assert.ok(hint > 0, `${name}: overflow hint remains present`);
        assert.ok(rows[hint - 1].trim(), `${name}: no whitespace-only preview end before hint`);
        const first = rows.findIndex((line) => line.trimEnd() === 'SHAPE_ROW_01');
        const expected = name === 'preview-interior' ? [...row(3), '', ...row(5)] : row(9);
        assert.deepEqual(rows.slice(first, hint).map((line) => line.trimEnd()), expected, `${name}: nine rows, interior blanks preserved, no backfill`);
        assert.ok(!rows.some((line) => /HIDDEN_TAIL|EXTRA_CONTENT/.test(line)), `${name}: hidden later rows stay hidden`);
      }
      const empty = body(byCase(dump, 'preview-empty')).map((line) => line.trimEnd());
      const emptyHint = empty.findIndex((line) => line.startsWith('… (Click'));
      const commandRows = Math.ceil('$ shape preview-empty'.length / bashGeometry(dump.width).content);
      assert.equal(emptyHint, commandRows + 1, 'all-whitespace preview retains only the synthetic output section separator before hint');
      assert.equal(empty[emptyHint - 1], '');
      assert.ok(!empty.some((line) => line.includes('HIDDEN_TAIL')), 'empty preview never backfills the hidden nonblank row');
    };
    try {
      const live = await start('bash-shape-exceptions'); await live.run('bash-shape-exceptions');
      const wide = await live.capture('wide'); assert.equal(wide.bashShape, true); allBashCards(wide);
      assert.equal(wide.tools.length, 20);
      const observed = traffic(live, 20), sessionBytes = readFileSync(wide.session, 'utf8');
      const rawResults = cases.map(([, text, code, isError]) => ({ name: 'bash', content: [{ type: 'text', text }],
        ...(code === undefined ? {} : { details: { exit_code: code } }), isError }));
      const resultEvents = observed.filter((event) => event.type === 'result').map(({ type, ...result }) => result);
      assert.deepEqual(resultEvents, rawResults, 'every original output, trailing space, separator and metadata reaches tool_result exactly');
      assert.deepEqual(observed.filter((event) => event.type === 'call').map((event) => event.input),
        cases.map(([fixtureCase]) => ({ command: 'shape ' + fixtureCase, fixtureCase })), 'only harmless unique isolated commands are requested');
      observed.filter((event) => event.type === 'model_context').forEach((event, index) =>
        assert.deepEqual(event.results, rawResults.slice(0, index), `provider context ${index}: exact original cumulative results`));
      assert.deepEqual(persisted(wide).filter((entry) => entry.role === 'toolResult'),
        rawResults.map(({ name, details, ...result }) => ({ role: 'toolResult', toolName: name, ...result, details })), 'saved messages retain original suffixes and blanks');
      for (const name of ['suffix-match', 'suffix-combined']) {
        const footer = name === 'suffix-match' ? '[exit code: 7]' : '[exit code: -2; error: execution failed]';
        literalCount(wide, name, footer, 1);
        assert.deepEqual(body(byCase(wide, name)).map((line) => line.trimEnd()), ['$ shape ' + name, '', 'BODY', '', footer], 'only duplicated terminal block disappears');
      }
      literalCount(wide, 'suffix-only', '[exit code: 7]', 1);
      assert.deepEqual(body(byCase(wide, 'suffix-only')).map((line) => line.trimEnd()),
        ['$ shape suffix-only', '', '[exit code: 7]'], 'suffix-only output becomes an absent output section, not an extra footer');
      for (const name of ['suffix-no-gap', 'suffix-indent', 'suffix-spaces', 'suffix-fragment', 'suffix-nonterminal', 'suffix-double'])
        literalCount(wide, name, '[exit code: 7]', 2);
      literalCount(wide, 'suffix-mismatch', '[exit code: 8]', 1);
      literalCount(wide, 'suffix-mismatch', '[exit code: 7]', 1);
      literalCount(wide, 'suffix-error-only', '[error: execution failed]', 2);
      literalCount(wide, 'suffix-error-mismatch', '[exit code: 7]', 1);
      literalCount(wide, 'suffix-error-mismatch', '[exit code: 7; error: execution failed]', 1);
      literalCount(wide, 'suffix-success', '[exit code: 0]', 1);
      for (const name of ['suffix-unknown', 'suffix-string', 'suffix-deep']) literalCount(wide, name, '[exit code: 7]', 1);
      assert.deepEqual(body(byCase(wide, 'suffix-no-gap')).map((line) => line.trimEnd()),
        ['$ shape suffix-no-gap', '', 'BODY', '[exit code: 7]', '', '[exit code: 7]'], 'missing separator preserves literal');
      previewChecks(wide);
      await bashScreenStyle(wide, '[exit code: -2; error: execution failed]', 'error', 'toolPendingBg');
      for (const theme of ['light', 'dark']) {
        await live.command('/tidy-ui-theme ' + theme); const themed = await live.capture('theme-' + theme);
        allBashCards(themed); identity(themed, wide, sessionBytes);
        await bashScreenStyle(themed, '[exit code: -2; error: execution failed]', 'error', 'toolPendingBg');
      }
      await live.resize(24, 360); const narrow = await live.capture('narrow'); allBashCards(narrow); previewChecks(narrow);
      identity(narrow, wide, sessionBytes); for (const tool of narrow.tools) await assertFits(tool.lines, 24);
      live.send('\x0f'); await live.settle(); const narrowExpanded = await live.capture('narrow-expanded'); allBashCards(narrowExpanded);
      assert.ok(narrowExpanded.tools.every((tool) => tool.expanded)); identity(narrowExpanded, wide, sessionBytes);
      await live.resize(100, 360); const expanded = await live.capture('expanded'); allBashCards(expanded); identity(expanded, wide, sessionBytes);
      for (const name of ['suffix-match', 'suffix-combined']) literalCount(expanded, name,
        name === 'suffix-match' ? '[exit code: 7]' : '[exit code: -2; error: execution failed]', 1);
      for (const name of ['preview-one-blank', 'preview-two-blanks', 'preview-interior', 'suffix-deep']) {
        const rows = body(byCase(expanded, name)).map((line) => line.trimEnd());
        const first = rows.indexOf('SHAPE_ROW_01');
        const expected = name === 'preview-interior' ? [...row(3), '', ...row(5), '', 'HIDDEN_TAIL'] :
          name === 'suffix-deep' ? [...row(9), '', 'EXTRA_CONTENT', 'HIDDEN_TAIL', '', '[exit code: 7]'] :
          [...row(9), '', ...(name === 'preview-two-blanks' ? [''] : []), 'HIDDEN_TAIL'];
        assert.deepEqual(rows.slice(first), expected, `${name}: expansion retains all internal blank rows and hidden text`);
      }
      const emptyExpanded = body(byCase(expanded, 'preview-empty'));
      assert.equal(emptyExpanded.length, 14, 'expanded whitespace-prefix output retains all twelve visual output rows plus command and separator');
      assert.ok(emptyExpanded.slice(2, -1).every((line) => !line.trim()), 'eleven expanded whitespace-only content rows are not trimmed');
      assert.equal(emptyExpanded.at(-1).trim(), 'HIDDEN_TAIL');
      live.send('\x0f'); await live.settle(); const back = await live.capture('wide-again');
      assert.deepEqual(back.tools.map((tool) => tool.lines), wide.tools.map((tool) => tool.lines)); identity(back, wide, sessionBytes);
      await live.appearance(false); const off = await live.capture('off'); identity(off, wide, sessionBytes);
      await live.appearance(true); allBashCards(await live.capture('on'));
      await live.appearance(false); const offAgain = await live.capture('off-again');
      assert.deepEqual(offAgain.tools.map((tool) => tool.lines), off.tools.map((tool) => tool.lines), 'live native renderer restored without normalization');
      const starts = live.events().filter((event) => event.type === 'start').length;
      await live.appearance(true); await live.command('/reload'); await live.event('start', starts + 1);
      const reloaded = await live.capture('reloaded'); allBashCards(reloaded); identity(reloaded, wide, sessionBytes);
      assert.deepEqual(reloaded.tools.map((tool) => tool.lines), wide.tools.map((tool) => tool.lines), 'same-session reload preserves exception presentation');
      const native = await start('bash-shape-exceptions-native', { tidyUi: false, session: wide.session, workspace: live.work });
      const control = await native.capture('native'); identity(control, wide, sessionBytes);
      await live.appearance(false); const reloadedOff = await live.capture('reloaded-off'); identity(reloadedOff, wide, sessionBytes);
      assert.deepEqual(reloadedOff.tools.map((tool) => tool.lines), control.tools.map((tool) => tool.lines), 'reloaded native output matches stock history byte-for-byte');
      const nativeEvents = native.events();
      assert.deepEqual(traffic(live, 20), observed, 'resize/theme/Ctrl+O/off/on/reload never rerun tool or provider');
      await native.close(); await live.close();
      const replay = await start('bash-shape-exceptions-replay', { session: wide.session, workspace: live.work });
      const resumed = await replay.capture('replay'); allBashCards(resumed); identity(resumed, wide, sessionBytes);
      assert.deepEqual(resumed.tools.map((tool) => tool.lines), wide.tools.map((tool) => tool.lines));
      await replay.appearance(false); const replayOff = await replay.capture('off'); identity(replayOff, wide, sessionBytes);
      assert.deepEqual(replayOff.tools.map((tool) => tool.lines), control.tools.map((tool) => tool.lines), 'disabled same-session replay restores exact native rendering');
      const replayEvents = replay.events();
      for (const events of [nativeEvents, replayEvents]) for (const type of ['call', 'result', 'model_context', 'provider_error'])
        assert.equal(events.filter((event) => event.type === type).length, 0, `history ${type} count remains zero`);
      assert.equal(readFileSync(wide.session, 'utf8'), sessionBytes);
      writeFileSync(join(artifacts, 'bash-shape-exceptions-coverage.json'), JSON.stringify({ installedAFT: false,
        optIn: 'TIDY_UI_TEST_BASH_SHAPE=1', calls: observed.filter((event) => event.type === 'call').length,
        results: observed.filter((event) => event.type === 'result').length, modelContexts: observed.filter((event) => event.type === 'model_context').length,
        historyCalls: [nativeEvents, replayEvents].reduce((sum, events) => sum + events.filter((event) => event.type === 'call').length, 0),
        cases: cases.map(([name]) => name), widths: [100, 24, 100], themes: ['dark', 'light', 'dark'],
        checked: ['exact metadata-only terminal suffix', 'no-gap/mismatch/error-only/string/unknown/success literals retained',
          'one trailing block only', 'unwrapped footer comparison at narrow width', 'preview end blanks removed without backfill',
          'preview interior blanks and expanded blank rows retained', 'empty preview keeps only synthetic section separator', 'strict raw tool/session/branch/model/calls/context identity',
          'Ctrl+O', 'footer semantic cells', 'off/on/reload/native/history replay'],
        limitations: ['isolated deterministic metadata fixture, not installed AFT execution', 'production bounded wrapping checked by parent unit tests'],
      }, null, 2));
    } finally { await closeTerminals(terminals.reverse()); }
  });

test('real CLI: isolated bash presentation exceptions partial-to-final gate',
  { timeout: 60000 }, async () => {
    const terminals = [];
    const start = async (name, options = {}) => {
      const terminal = new PiTerminal(name, { tidyUi: true, extraEnv: { TIDY_UI_TEST_BASH_SHAPE: '1' }, ...options });
      terminals.push(terminal); await terminal.ready(); await terminal.resize(100, 120); return terminal;
    };
    const raw = Array.from({ length: 9 }, (_, i) => `SHAPE_ROW_${String(i + 1).padStart(2, '0')}`).join('\n') + '\n\n[exit code: 7]';
    const original = { content: [{ type: 'text', text: raw }], details: { exit_code: 7 }, isError: false };
    const rawIdentity = (dump) => assert.deepEqual(dump.tools.map(({ content, details, isError }) => ({ content, details, isError })), [original]);
    const visibleCount = (dump) => dump.tools[0].lines.filter((line) => stripVTControlCharacters(line).slice(3, -2).trimEnd() === '[exit code: 7]').length;
    try {
      const live = await start('bash-shape-exception-stream'); live.send('run bash-shape-exception-stream\r');
      await live.event('shape_exception_gate');
      const partial = await live.capture('partial'); allBashCards(partial, { partial: true }); rawIdentity(partial);
      assert.equal(partial.tools[0].partial, true); assert.equal(partial.tools[0].expanded, false);
      const preview = partial.tools[0].lines.map(plain), hint = preview.findIndex((line) => line.includes('… (Click'));
      assert.ok(hint > 0); assert.ok(preview[hint - 1].includes('SHAPE_ROW_09'), 'partial preview trims blank tenth row without backfill');
      assert.equal(visibleCount(partial), 0, 'partial suffix is hidden by preview, not rendered as a synthesized status');
      await mouseAt(live, partial, '… (Click to expand)');
      const partialExpanded = await live.capture('partial-expanded'); allBashCards(partialExpanded, { partial: true }); rawIdentity(partialExpanded);
      assert.equal(partialExpanded.tools[0].expanded, true); assert.equal(visibleCount(partialExpanded), 1, 'expanded partial retains exact output suffix');
      const partialRows = partialExpanded.tools[0].lines.map((line) => stripVTControlCharacters(line).slice(3, -2).trimEnd());
      assert.equal(partialRows[partialRows.indexOf('[exit code: 7]') - 1], '', 'partial retains the output blank separator');
      await bashScreenStyle(partialExpanded, '[exit code: 7]', 'toolOutput', 'toolPendingBg');
      await live.resize(24, 120); const narrow = await live.capture('partial-narrow');
      allBashCards(narrow, { partial: true }); rawIdentity(narrow); assert.equal(narrow.tools[0].expanded, true);
      await live.resize(100, 120);
      writeFileSync(join(live.output, 'shape-exception-final'), 'go'); await live.event('agent_end');
      const final = await live.capture('final'); allBashCards(final); rawIdentity(final);
      assert.equal(final.tools[0].partial, false); assert.equal(final.tools[0].expanded, true);
      assert.equal(visibleCount(final), 1, 'final matching status appears exactly once, as metadata footer');
      assert.deepEqual(final.tools[0].lines.map((line) => stripVTControlCharacters(line)),
        partialExpanded.tools[0].lines.map((line) => stripVTControlCharacters(line)), 'partial literal and final synthesized footer have identical plain rows');
      await bashScreenStyle(final, '[exit code: 7]', 'error', 'toolPendingBg');
      // A local hint click does not change Pi's global Ctrl+O setting (initially collapsed).
      // First synchronize global expansion, then toggle global collapse; assert both actual states.
      live.send('\x0f'); await live.settle(); const globalExpanded = await live.capture('final-global-expanded');
      allBashCards(globalExpanded); rawIdentity(globalExpanded); assert.equal(globalExpanded.tools[0].expanded, true);
      live.send('\x0f'); await live.settle(); const collapsed = await live.capture('final-collapsed'); allBashCards(collapsed); rawIdentity(collapsed);
      assert.equal(collapsed.tools[0].expanded, false); assert.equal(visibleCount(collapsed), 1);
      assert.ok(!collapsed.tools[0].lines.some((line) => line.includes('Click to expand')), 'final dedup leaves nine output rows: no overflow hint');
      await live.resize(24, 120); const narrowFinal = await live.capture('final-narrow'); allBashCards(narrowFinal); rawIdentity(narrowFinal);
      assert.ok(!narrowFinal.tools[0].lines.some((line) => line.includes('… (Click')), 'dedup uses logical unwrapped suffix at 24 columns too');
      await live.resize(100, 120);
      const observed = traffic(live, 1);
      assert.deepEqual(observed.filter((event) => event.type === 'call').map((event) => event.input),
        [{ command: 'shape exception-stream', fixtureCase: 'exception-stream' }]);
      assert.deepEqual(observed.filter((event) => event.type === 'result').map(({ type, name, ...result }) => result), [original]);
      assert.deepEqual(observed.filter((event) => event.type === 'model_context').map((event) => event.results),
        [[], [{ name: 'bash', ...original }]], 'final model context receives exact original suffix and blank');
      const updates = live.events().filter((event) => event.type === 'execution_update');
      assert.equal(updates.length, 1); assert.deepEqual(updates[0].partialResult, original, 'one exact partial snapshot, not concatenated output');
      assert.deepEqual(persisted(final).filter((entry) => entry.role === 'toolResult'), [{ role: 'toolResult', toolName: 'bash', ...original }]);
      const sessionBytes = readFileSync(final.session, 'utf8');
      assert.deepEqual(traffic(live, 1), observed);
      await live.close();
      const replay = await start('bash-shape-exception-stream-replay', { session: final.session, workspace: live.work });
      const resumed = await replay.capture('replay'); allBashCards(resumed); rawIdentity(resumed);
      assert.deepEqual(resumed.tools.map((tool) => tool.lines), collapsed.tools.map((tool) => tool.lines));
      assert.deepEqual(resumed.branch, final.branch); assert.deepEqual(persisted(resumed), persisted(final));
      assert.equal(readFileSync(final.session, 'utf8'), sessionBytes, 'history did not rewrite original result');
      for (const type of ['call', 'result', 'model_context', 'provider_error']) assert.equal(replay.events().filter((event) => event.type === type).length, 0);
      writeFileSync(join(artifacts, 'bash-shape-exception-stream-coverage.json'), JSON.stringify({ installedAFT: false,
        optIn: 'TIDY_UI_TEST_BASH_SHAPE=1', calls: observed.filter((event) => event.type === 'call').length,
        results: observed.filter((event) => event.type === 'result').length, modelContexts: observed.filter((event) => event.type === 'model_context').length,
        updates: updates.length, replayCalls: replay.events().filter((event) => event.type === 'call').length,
        gates: ['shape-exception-final'], widths: [100, 24, 100],
        checked: ['unchanged partial/final original content', 'partial suffix retained with output color', 'final dedup with error color',
          'blank preview edge trimmed while partial', 'real hint click', 'final nine-row no-overflow preview',
          'narrow unwrapped match', 'Ctrl+O', 'exact model/session/history identity'],
        limitations: ['isolated deterministic metadata fixture, not installed AFT execution'],
      }, null, 2));
    } finally { await closeTerminals(terminals.reverse()); }
  });

test('real CLI: actual-screen complete command width regression', { timeout: 120000 }, async () => {
  const terminals = [], captures = [];
  const originalPython = "python3 -c \"from pathlib import Path; import re; s=Path('index.html').read_text(); m=re.search(r'<script>(.*?)</script>', s, re.S); assert m; Path('/tmp/neon-blocks-check.js').write_text(m.group(1))\" && node --check /tmp/neon-blocks-check.js";
  const commands = ["printf '" + 'LONGWORD'.repeat(30) + "'", originalPython.replaceAll('/tmp/neon-blocks-check.js', 'neon-blocks-check.js')];
  assert.equal(commands[0].length, 249, 'exact 249 ASCII-char safe built-in longword command');
  const start = async (name, options) => {
    const terminal = new PiTerminal(name, { tidyUi: true, ...options }); terminals.push(terminal);
    await terminal.ready(); await terminal.resize(100, 150); return terminal;
  };
  const observe = async (terminal, phase, settings) => {
    let baseline;
    for (const width of [100, 24, 140, 100]) {
      await terminal.resize(width, 150);
      const dump = await terminal.capture(`width-${phase}-${width}-${captures.length}`);
      assert.equal(dump.bashShape, false, 'native built-in bash is never replaced');
      assert.deepEqual(byName(dump, 'bash').map((tool) => tool.args.command), commands, 'original executed args remain exact');
      assert.deepEqual(bashArguments(dump).map((args) => args.command), commands, 'persisted commands remain exact');
      const observed = await actualCommandCells(dump, commands, settings);
      captures.push({ phase, mode: settings.mode, scrollbar: settings.scrollbar, viewportWidth: width, commands: observed });
      baseline ??= persisted(dump);
      assert.deepEqual(persisted(dump), baseline, 'resize cannot change persisted content');
    }
    return baseline;
  };
  try {
    for (const settings of [{ mode: 'fullscreen', scrollbar: 'auto' }, { mode: 'fullscreen', scrollbar: 'always' },
      { mode: 'regular', scrollbar: 'auto' }]) {
      const options = { mode: settings.mode, agentSettings: { fullscreenScrollbar: settings.scrollbar } };
      const live = await start(`width-${settings.mode}-${settings.scrollbar}-live`, options);
      writeFileSync(join(live.work, 'index.html'), '<html><script>const neonBlocksCheck = 1;\n</script></html>\n');
      await live.run('bash-width');
      const trafficBefore = traffic(live, 2);
      assert.ok(live.events().filter((event) => event.type === 'result').every((event) => !event.isError), 'both real commands succeed');
      assert.deepEqual(live.events().filter((event) => event.type === 'call').map((event) => event.input.command), commands);
      assert.equal(readFileSync(join(live.work, 'neon-blocks-check.js'), 'utf8'), 'const neonBlocksCheck = 1;\n', 'only owned workspace receives Python output');
      const { session } = await live.capture('width-live-original');
      const sessionBytes = readFileSync(session);
      const beforeReplay = await observe(live, 'live', settings);
      assert.deepEqual(traffic(live, 2), trafficBefore, 'width transitions do not execute tools or provider again');
      assert.ok(readFileSync(session).equals(sessionBytes), 'Bash width changes preserve the original session bytes');
      await live.close();
      const replay = await start(`width-${settings.mode}-${settings.scrollbar}-replay`, { ...options, session, workspace: live.work });
      const afterReplay = await observe(replay, 'replay', settings);
      assert.deepEqual(afterReplay, beforeReplay, 'same-session replay retains exact arguments/results');
      for (const type of ['call', 'result', 'model_context', 'provider_error'])
        assert.equal(replay.events().filter((event) => event.type === type).length, 0, `replay ${type} counter stays zero`);
      await replay.close();
      assert.equal(replay.closed, true, 'the completed replay bridge is reaped before the next independent mode');
      assert.ok(readFileSync(session).equals(sessionBytes), 'Bash width replay preserves the original session bytes');
    }
    writeFileSync(join(artifacts, 'actual-command-width-coverage.json'), JSON.stringify({
      originalPythonTextOnly: originalPython, executedCommands: commands,
      originalFixedTmpPathExecuted: false, installedAFTExecuted: false,
      liveInvocations: 3, calls: 6, results: 6, modelContexts: 9, replayInvocations: 3, replayCalls: 0,
      captures, checked: ['physical ASCII command cells', 'exact hardwrap reconstruction preserving whitespace',
        'observed allocated width', 'one inner/exterior cell on each side', 'full panel painting', 'same-session replay', 'resize back'],
    }, null, 2));
  } finally { await closeTerminals(terminals.reverse()); }
});

for (const mode of ['regular', 'fullscreen']) test(`real CLI: isolated bash timeout tails preserve exact traffic (${mode})`,
  { timeout: 180000 }, async () => {
    const terminals = [], footer = '[exit code: 124; error: command timed out]';
    const start = async (name, options = {}) => {
      const terminal = new PiTerminal('bash-timeout-' + mode + '-' + name,
        { tidyUi: true, mode, extraEnv: { TIDY_UI_TEST_BASH_SHAPE: '1' }, ...options });
      terminals.push(terminal); await terminal.ready(); await terminal.resize(100, 260); return terminal;
    };
    const row = (count) => Array.from({ length: count }, (_, index) => `SHAPE_ROW_${String(index + 1).padStart(2, '0')}`);
    // Literal expectations are independent of both the presenter and fixture implementation.
    const cases = [
      ['timeout-match', 'BODY\n \t\n[command timed out]\n[exit code: 124]\n \n', 124, false],
      ['timeout-both', 'BODY\n\n[command timed out]\n[exit code: 124]', 124, true],
      ['timeout-only', '\n[command timed out]\n[exit code: 124]', 124, false],
      ['timeout-no-gap', 'BODY\n[command timed out]\n[exit code: 124]', 124, false],
      ['timeout-mismatch', 'BODY\n\n[command timed out]\n[exit code: 125]', 124, false],
      ['timeout-string', 'BODY\n\n[command timed out]\n[exit code: 124]', '124', false],
      ['timeout-unknown', 'BODY\n\n[command timed out]\n[exit code: 124]', undefined, false],
      ['timeout-code-only', 'BODY\n\n[exit code: 124]', 124, false],
      ['timeout-interior', 'BODY\n\n[command timed out]\n[exit code: 124]\nAFTER_TIMEOUT', 124, false],
      ['timeout-preview', row(9).join('\n') + '\n\n[command timed out]\n[exit code: 124]', 124, false],
      ['timeout-deep', row(11).join('\n') + '\n\n[command timed out]\n[exit code: 124]', 124, false],
      ['timeout-indent', 'BODY\n\n [command timed out]\n[exit code: 124]', 124, false],
    ];
    const matching = ['timeout-match', 'timeout-both', 'timeout-only', 'timeout-preview', 'timeout-deep'];
    const tool = (dump, name) => dump.tools[cases.findIndex(([fixtureCase]) => fixtureCase === name)];
    const body = (value) => {
      const rows = value.lines.map(stripVTControlCharacters), top = rows.findIndex((line) => line.includes('┃'));
      return rows.slice(top + 1, -1).map((line) => line.slice(3, -2).trimEnd());
    };
    const identity = (dump, baseline, bytes) => {
      assert.deepEqual(dump.branch, baseline.branch);
      assert.deepEqual(persisted(dump), persisted(baseline));
      const raw = ({ id, args, content, details, isError }) => ({ id, args, content, details, isError });
      assert.deepEqual(dump.tools.map(raw), baseline.tools.map(raw));
      assert.equal(dump.session, baseline.session, 'presentation keeps the original session path');
      assert.ok(readFileSync(baseline.session).equals(bytes), 'presentation preserves the saved timeout bytes');
    };
    const physicalSamples = [];
    const timeoutCells = async (dump, label) => {
      const error = await referenceCell(dump.summaryStyles.error), background = await referenceCell(dump.backgroundStyles.toolPendingBg);
      for (const name of matching) {
        // Keep the full frame width: painted terminal spaces are not necessarily
        // trimmed by xterm. Never compare trimmed component rows to full cells.
        const component = tool(dump, name).lines.map(stripVTControlCharacters);
        if (component[0] === '') component.shift();
        const start = dump.screen.findIndex((_, index) => component.every((line, offset) => dump.screen[index + offset]?.padEnd(dump.width) === line));
        assert.ok(start >= 0, `${name}: entire actual panel is on the physical screen at ${dump.width} columns`);
        const available = dump.width - 5, fragments = hardRows(footer, available);
        const first = component.length - 1 - fragments.length;
        assert.deepEqual(component.slice(first, -1).map((line) => line.slice(3, -2)), fragments.map((line) => line.padEnd(available)), 'complete physical frame rows preserve footer fragments and right padding');
        let checkedCells = 0;
        for (const [offset, fragment] of fragments.entries()) {
          const y = start + first + offset;
          for (let x = 3; x < 3 + fragment.length; x++) {
            const cell = dump.cells[y][x];
            assert.deepEqual({ fg: cell.fg, fgMode: cell.fgMode, dim: cell.dim },
              { fg: error.fg, fgMode: error.fgMode, dim: error.dim }, `${name}: every footer cell uses error, including wrapped rows`);
            assert.deepEqual({ bg: cell.bg, bgMode: cell.bgMode }, { bg: background.bg, bgMode: background.bgMode });
            checkedCells++;
          }
          const stripe = dump.cells[y][1];
          assert.deepEqual({ fg: stripe.fg, fgMode: stripe.fgMode, dim: stripe.dim }, { fg: error.fg, fgMode: error.fgMode, dim: error.dim });
          for (const x of [0, 1, dump.width - 1]) assert.equal(dump.cells[y][x].bgMode, 0);
        }
        physicalSamples.push({ label, name, width: dump.width, footerRows: fragments.length, checkedCells });
      }
    };
    const wideChecks = (dump) => {
      for (const name of matching) {
        const rows = body(tool(dump, name));
        assert.equal(rows.filter((line) => line === footer).length, 1, `${name}: exactly one own timeout footer`);
        assert.ok(!rows.includes('[command timed out]') && !rows.includes('[exit code: 124]'), `${name}: both original service rows disappear`);
      }
      assert.deepEqual(body(tool(dump, 'timeout-only')), ['$ shape timeout-only', '', footer], 'timeout-only output leaves no empty output section');
      assert.deepEqual(body(tool(dump, 'timeout-preview')), ['$ shape timeout-preview', '', ...row(9), '', footer], 'timeout tail does not cause a false overflow hint');
      for (const name of ['timeout-no-gap', 'timeout-mismatch', 'timeout-string', 'timeout-unknown', 'timeout-interior', 'timeout-indent']) {
        const rows = body(tool(dump, name));
        assert.ok(rows.some((line) => line.includes('[command timed out]')), `${name}: original marker remains output`);
        assert.ok(!rows.includes(footer), `${name}: no synthesized timeout label`);
      }
      assert.deepEqual(body(tool(dump, 'timeout-code-only')), ['$ shape timeout-code-only', '', 'BODY', '', '[exit code: 124]']);
    };
    try {
      const live = await start('live'); await live.run('bash-shape-timeouts');
      const wide = await live.capture('wide'); allBashCards(wide); wideChecks(wide); await timeoutCells(wide, 'wide');
      const session = wide.session, bytes = readFileSync(session);
      const observed = traffic(live, cases.length);
      const rawResults = cases.map(([, text, code, isError]) => ({ name: 'bash', content: [{ type: 'text', text }],
        ...(code === undefined ? {} : { details: { exit_code: code } }), isError }));
      assert.deepEqual(observed.filter((event) => event.type === 'call').map((event) => event.input),
        cases.map(([fixtureCase]) => ({ command: 'shape ' + fixtureCase, fixtureCase })));
      assert.deepEqual(observed.filter((event) => event.type === 'result').map(({ type, ...value }) => value), rawResults);
      observed.filter((event) => event.type === 'model_context').forEach((event, index) =>
        assert.deepEqual(event.results, rawResults.slice(0, index), `model context ${index}: exact original timeout text and metadata`));
      assert.deepEqual(persisted(wide).filter((entry) => entry.role === 'toolResult'),
        rawResults.map(({ name, details, ...value }) => ({ role: 'toolResult', toolName: name, ...value, details })));
      for (const theme of ['light', 'dark']) {
        await live.command('/tidy-ui-theme ' + theme); const dump = await live.capture('theme-' + theme);
        allBashCards(dump); wideChecks(dump); identity(dump, wide, bytes); await timeoutCells(dump, theme);
      }
      await live.resize(24, 360); const narrow = await live.capture('narrow'); allBashCards(narrow); identity(narrow, wide, bytes);
      await timeoutCells(narrow, 'narrow');
      assert.ok(!body(tool(narrow, 'timeout-preview')).some((line) => line.includes('Click')), 'filtering compares logical rows before wrapping');
      for (const value of narrow.tools) await assertFits(value.lines, 24);
      live.send('\x0f'); await live.settle(); const narrowExpanded = await live.capture('narrow-expanded');
      allBashCards(narrowExpanded); identity(narrowExpanded, wide, bytes); await timeoutCells(narrowExpanded, 'narrow-expanded');
      assert.ok(narrowExpanded.tools.every((value) => value.expanded));
      await live.resize(100, 260); const expanded = await live.capture('expanded');
      allBashCards(expanded); identity(expanded, wide, bytes); wideChecks(expanded); await timeoutCells(expanded, 'expanded');
      assert.deepEqual(body(tool(expanded, 'timeout-deep')), ['$ shape timeout-deep', '', ...row(11), '', footer]);
      live.send('\x0f'); await live.settle(); const collapsed = await live.capture('collapsed');
      assert.deepEqual(collapsed.tools.map((value) => value.lines), wide.tools.map((value) => value.lines)); identity(collapsed, wide, bytes);
      await live.appearance(false); const off = await live.capture('off'); identity(off, wide, bytes);
      await live.appearance(true); const on = await live.capture('on');
      allBashCards(on); identity(on, wide, bytes); assert.deepEqual(on.tools.map((value) => value.lines), wide.tools.map((value) => value.lines));
      const starts = live.events().filter((event) => event.type === 'start').length;
      await live.command('/reload'); await live.event('start', starts + 1);
      const reloaded = await live.capture('reloaded'); allBashCards(reloaded); identity(reloaded, wide, bytes);
      assert.deepEqual(reloaded.tools.map((value) => value.lines), wide.tools.map((value) => value.lines));
      const native = await start('native', { tidyUi: false, session, workspace: live.work });
      const control = await native.capture('native'); identity(control, wide, bytes);
      await live.appearance(false); const reloadedOff = await live.capture('reloaded-off'); identity(reloadedOff, wide, bytes);
      assert.deepEqual(reloadedOff.tools.map((value) => value.lines), control.tools.map((value) => value.lines), 'off restores exact native history');
      const nativeEvents = native.events();
      assert.deepEqual(traffic(live, cases.length), observed);
      await native.close(); await live.close();
      const replay = await start('replay', { session, workspace: live.work });
      const resumed = await replay.capture('replay'); allBashCards(resumed); identity(resumed, wide, bytes); wideChecks(resumed); await timeoutCells(resumed, 'replay');
      assert.deepEqual(resumed.tools.map((value) => value.lines), wide.tools.map((value) => value.lines));
      await replay.appearance(false); const replayOff = await replay.capture('off'); identity(replayOff, wide, bytes);
      assert.deepEqual(replayOff.tools.map((value) => value.lines), control.tools.map((value) => value.lines));
      const replayEvents = replay.events();
      for (const events of [nativeEvents, replayEvents]) for (const type of ['call', 'result', 'model_context', 'provider_error'])
        assert.equal(events.filter((event) => event.type === type).length, 0, `history ${type} remains zero`);
      await replay.close();
      assert.ok(readFileSync(session).equals(bytes), 'timeout replays preserve the original session bytes before the new stream');

      const stream = await start('stream'); stream.send('run bash-shape-timeout-stream\r'); await stream.event('shape_timeout_gate');
      const raw = row(9).join('\n') + '\n\n[command timed out]\n[exit code: 124]';
      const original = { content: [{ type: 'text', text: raw }], details: { exit_code: 124 }, isError: false };
      const streamIdentity = (dump) => assert.deepEqual(dump.tools.map(({ content, details, isError }) => ({ content, details, isError })), [original]);
      const partial = await stream.capture('partial'); allBashCards(partial, { partial: true }); streamIdentity(partial);
      assert.equal(partial.tools[0].partial, true); assert.ok(body(partial.tools[0]).includes('… (Click to expand)'));
      assert.ok(!body(partial.tools[0]).includes(footer));
      stream.send('\x0f'); await stream.settle(); const partialExpanded = await stream.capture('partial-expanded');
      allBashCards(partialExpanded, { partial: true }); streamIdentity(partialExpanded);
      assert.deepEqual(body(partialExpanded.tools[0]), ['$ shape timeout-stream', '', ...row(9), '', '[command timed out]', '[exit code: 124]']);
      await bashScreenStyle(partialExpanded, '[command timed out]', 'toolOutput', 'toolPendingBg');
      await bashScreenStyle(partialExpanded, '[exit code: 124]', 'toolOutput', 'toolPendingBg');
      writeFileSync(join(stream.output, 'shape-timeout-final'), 'go'); await stream.event('agent_end');
      const final = await stream.capture('final'); allBashCards(final); streamIdentity(final);
      assert.equal(final.tools[0].partial, false); assert.deepEqual(body(final.tools[0]), ['$ shape timeout-stream', '', ...row(9), '', footer]);
      await bashScreenStyle(final, footer, 'error', 'toolPendingBg');
      stream.send('\x0f'); await stream.settle(); const streamCollapsed = await stream.capture('collapsed'); allBashCards(streamCollapsed); streamIdentity(streamCollapsed);
      assert.equal(streamCollapsed.tools[0].expanded, false); assert.ok(!body(streamCollapsed.tools[0]).some((line) => line.includes('Click')));
      const streamTraffic = traffic(stream, 1), updates = stream.events().filter((event) => event.type === 'execution_update');
      assert.deepEqual(streamTraffic.filter((event) => event.type === 'call').map((event) => event.input),
        [{ command: 'shape timeout-stream', fixtureCase: 'timeout-stream' }]);
      assert.deepEqual(streamTraffic.filter((event) => event.type === 'result').map(({ type, name, ...value }) => value), [original]);
      assert.deepEqual(streamTraffic.filter((event) => event.type === 'model_context').map((event) => event.results), [[], [{ name: 'bash', ...original }]]);
      assert.equal(updates.length, 1); assert.deepEqual(updates[0].partialResult, original);
      assert.deepEqual(persisted(final).filter((entry) => entry.role === 'toolResult'), [{ role: 'toolResult', toolName: 'bash', ...original }]);
      writeFileSync(join(artifacts, 'bash-timeout-' + mode + '-coverage.json'), JSON.stringify({ installedAFT: false, mode,
        optIn: 'TIDY_UI_TEST_BASH_SHAPE=1', calls: cases.length, results: cases.length, modelContexts: cases.length + 1,
        streamCalls: 1, streamResults: 1, streamContexts: 2, updates: updates.length, historyCalls: 0,
        cases: cases.map(([name]) => name), widths: [100, 24, 100], themes: ['dark', 'light', 'dark'], physicalSamples,
        checked: ['one exact separated terminal timeout pair', 'code-only/mismatching/string/unknown/interior/indent/no-gap guards',
          'before-preview filtering and real overflow retained', 'all wrapped footer cells error with neutral background',
          'partial literals toolOutput to final own error footer', 'exact raw results/model/session/branch identity',
          'Ctrl+O/off/on/reload/native/replay, no history execution'],
        limitations: ['real CLI with isolated deterministic AFT-shaped results; not installed AFT execution',
          'identical printed terminal pair is an accepted display ambiguity'],
      }, null, 2));
    } finally { await closeTerminals(terminals.reverse()); }
  });

for (const mode of ['regular', 'fullscreen']) test(`real CLI: AFT-shaped reminder sections preserve footer, colors and replay (${mode})`,
  { timeout: 120000 }, async () => {
    const terminals = [];
    const start = async (name, options = {}) => {
      const terminal = new PiTerminal(`bash-reminder-${mode}-${name}`, { tidyUi: true, mode,
        extraEnv: { TIDY_UI_TEST_BASH_SHAPE: '1' }, ...options });
      terminals.push(terminal); await terminal.ready(); await terminal.resize(100, 200); return terminal;
    };
    const names = ['reminder-inline', 'reminder-timeout', 'reminder-long', 'reminder-cap'];
    const note = text => `<system-reminder>\n${text}\n</system-reminder>`;
    const longRows = Array.from({ length: 11 }, (_, i) => `NOTICE_ROW_${String(i + 1).padStart(2, '0')}`);
    const notices = [note('Repeated call notice'), [note('Completed task'), note('Still running task'), note('Pattern matched')].join('\n'),
      note(longRows.join('\n')), note('Other task failed')];
    const raw = [
      { name: 'bash', content: [{ type: 'text', text: 'INLINE_BODY\n\n[exit code: 7]\n\n' + notices[0] }], details: { exit_code: 7 }, isError: false },
      { name: 'bash', content: [{ type: 'text', text: 'TIMEOUT_BODY\n\n[command timed out]\n[exit code: 124]' }, { type: 'text', text: notices[1] }], details: { exit_code: 124 }, isError: false },
      { name: 'bash', content: [{ type: 'text', text: notices[2] }], details: { exit_code: 0 }, isError: false },
      { name: 'bash', content: [{ type: 'text', text: 'CAPPED_BODY\n\n[exit code: 7]\nshown 10 of 20 lines (cap)\n\n' + notices[3] }], details: { exit_code: 7 }, isError: false },
    ];
    const body = tool => {
      const rows = tool.lines.map(stripVTControlCharacters), top = rows.findIndex(line => line.includes('┃'));
      return rows.slice(top + 1, -1).map(line => line.slice(3, -2).trimEnd());
    };
    const expected = expanded => [
      ['$ shape reminder-inline', '', 'INLINE_BODY', '', '[exit code: 7]', '', ...notices[0].split('\n')],
      ['$ shape reminder-timeout', '', 'TIMEOUT_BODY', '', '[exit code: 124; error: command timed out]', '', ...notices[1].split('\n')],
      ['$ shape reminder-long', '', ...(expanded ? notices[2].split('\n') : ['<system-reminder>', ...longRows.slice(0, 9), '… (Click to expand)'])],
      ['$ shape reminder-cap', '', 'CAPPED_BODY', '', '[exit code: 7]', 'shown 10 of 20 lines (cap)', '', '[exit code: 7]', '', ...notices[3].split('\n')],
    ];
    const samples = [];
    const physical = async dump => {
      const muted = await referenceCell(dump.summaryStyles.muted), panel = await referenceCell(dump.backgroundStyles.toolPendingBg);
      const border = await referenceCell(dump.frameStyles.border);
      let checked = 0;
      for (const [i, tool] of dump.tools.entries()) {
        const rows = tool.lines.map(stripVTControlCharacters); if (!rows[0]) rows.shift();
        const y = dump.screen.findIndex((_, index) => rows.every((row, offset) => dump.screen[index + offset]?.padEnd(dump.width) === row));
        assert.ok(y >= 0, `${names[i]} entire frame is on the physical screen`);
        const first = rows.findIndex(row => row.includes('<system-reminder>')); assert.ok(first > 0);
        for (let offset = first; offset < rows.length - 1; offset++) {
          const text = rows[offset].slice(3, -2).trimEnd();
          if (text.includes('Click')) continue;
          for (let x = 3; x < 3 + text.length; x++) {
            const cell = dump.cells[y + offset][x];
            assert.deepEqual({ fg: cell.fg, fgMode: cell.fgMode, dim: cell.dim },
              { fg: muted.fg, fgMode: muted.fgMode, dim: muted.dim });
            assert.deepEqual({ bg: cell.bg, bgMode: cell.bgMode }, { bg: panel.bg, bgMode: panel.bgMode }); checked++;
          }
        }
        if (i === 2) {
          const stripe = dump.cells[y + first][1];
          assert.deepEqual({ fg: stripe.fg, fgMode: stripe.fgMode }, { fg: border.fg, fgMode: border.fgMode }, 'reminder content cannot turn successful card into error');
        }
      }
      assert.ok(checked > 100); samples.push({ width: dump.width, checked });
    };
    try {
      const live = await start('live'); await live.run('bash-shape-reminders');
      const wide = await live.capture('wide');
      const session = wide.session, bytes = readFileSync(session);
      assert.deepEqual(wide.tools.map(body), expected(false)); await physical(wide);
      const observed = traffic(live, 4);
      assert.deepEqual(observed.filter(event => event.type === 'result').map(({ type, ...value }) => value), raw);
      assert.deepEqual(observed.filter(event => event.type === 'call').map(event => event.input), names.map(fixtureCase => ({ command: 'shape ' + fixtureCase, fixtureCase })));
      observed.filter(event => event.type === 'model_context').forEach((event, i) => assert.deepEqual(event.results, raw.slice(0, i)));
      assert.deepEqual(persisted(wide).filter(entry => entry.role === 'toolResult'), raw.map(({ name, ...value }) => ({ role: 'toolResult', toolName: name, ...value })));
      const identity = dump => {
        assert.deepEqual(persisted(dump), persisted(wide));
        assert.deepEqual(dump.tools.map(({ content, details, isError }) => ({ content, details, isError })), raw.map(({ name, ...value }) => value));
        assert.equal(dump.session, session, 'presentation keeps the original session path');
        assert.ok(readFileSync(session).equals(bytes), 'presentation preserves the original reminder bytes');
      };
      // Ctrl+O is native in both modes; fullscreen also exercises the same expansion via a notice-row click.
      if (mode === 'fullscreen') await mouseAt(live, wide, 'NOTICE_ROW_01');
      else { live.send('\x0f'); await live.settle(); }
      const expanded = await live.capture('expanded'); identity(expanded); await physical(expanded);
      assert.deepEqual(body(expanded.tools[2]), expected(true)[2]);
      if (mode === 'fullscreen') await mouseAt(live, expanded, 'NOTICE_ROW_11');
      else { live.send('\x0f'); await live.settle(); }
      for (const theme of ['light', 'dark']) {
        await live.command('/tidy-ui-theme ' + theme); const dump = await live.capture(theme);
        identity(dump); assert.deepEqual(dump.tools.map(body), expected(false)); await physical(dump);
      }
      await live.resize(24, 300); const narrow = await live.capture('narrow'); identity(narrow); await physical(narrow);
      for (const tool of narrow.tools) await assertFits(tool.lines, 24);
      await live.resize(100, 200);
      const starts = live.events().filter(event => event.type === 'start').length;
      await live.command('/reload'); await live.event('start', starts + 1);
      const reloaded = await live.capture('reloaded'); identity(reloaded); assert.deepEqual(reloaded.tools.map(body), expected(false));
      const native = await start('native', { tidyUi: false, session, workspace: live.work });
      const stock = await native.capture('stock'); identity(stock);
      await live.appearance(false); const off = await live.capture('off'); identity(off);
      assert.deepEqual(off.tools.map(tool => tool.lines), stock.tools.map(tool => tool.lines));
      await live.appearance(true); const on = await live.capture('on'); identity(on); assert.deepEqual(on.tools.map(body), expected(false));
      const nativeEvents = native.events();
      assert.deepEqual(traffic(live, 4), observed);
      await native.close(); await live.close();
      const replay = await start('replay', { session, workspace: live.work });
      const restored = await replay.capture('restored'); identity(restored); await physical(restored);
      assert.deepEqual(restored.tools.map(body), expected(false));
      const replayEvents = replay.events();
      for (const events of [nativeEvents, replayEvents]) for (const type of ['call', 'result', 'model_context', 'provider_error'])
        assert.equal(events.filter(event => event.type === type).length, 0);
      writeFileSync(join(artifacts, `bash-reminder-${mode}-coverage.json`), JSON.stringify({ installedAFT: false, mode,
        calls: 4, results: 4, contexts: 5, samples, cases: names, replayCalls: 0 }, null, 2));
    } finally { await closeTerminals(terminals.reverse()); }
  });

test('real CLI: stock Bash byte-limit notice survives exact session replay in both modes', { timeout: 60000 }, async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'tidy-ui-bash-cap-'));
  const temporary = join(workspace, 'tmp'); mkdirSync(temporary);
  const terminals = [], { args, output, effect, tailRows } = stockBashTruncation;
  const relevant = new Set(['model_context', 'call', 'result']);
  const start = async (mode, session) => {
    const terminal = new PiTerminal(`bash-cap-${session ? 'replay' : 'live'}-${mode}`, { tidyUi: true, mode, session,
      workspace, seedFixtures: false, dimensions: { columns: 200, rows: 80 },
      tidyUiSettings: { nativeHighlightingEnabled: false, terminalColorsEnabled: false },
      extraEnv: { TMPDIR: temporary, TMP: temporary, TEMP: temporary } });
    terminals.push(terminal); await terminal.ready(); return terminal;
  };
  const checkView = async (dump, path, expanded) => {
    const found = byName(dump, 'bash'); assert.equal(found.length, 1);
    const [tool] = found; assert.equal(tool.expanded, expanded);
    const { origin, content } = bashGeometry(dump.width, dump.outputPad);
    const notice = hardRows(stockBashNotice(path), content);
    const expected = [...hardRows(`$ ${args.command}`, content), '', ...tailRows.slice(0, expanded ? 12 : 10),
      ...(expanded ? [] : ['… (Click to expand)']), '', ...notice];
    const rows = tool.lines.map(plain), first = rows.findIndex(row => row.includes('┃'));
    assert.ok(first >= 0, 'the Bash frame is present');
    const frame = rows.slice(first);
    assert.deepEqual(frame.slice(1, -1).map(row => row.slice(origin)), expected);
    const screen = dump.screen.map(plain);
    const top = screen.findIndex((_, i) => frame.every((row, offset) => screen[i + offset] === row));
    assert.ok(top >= 0, 'the complete Bash frame is visible on the physical screen');
    const y = top + 1 + expected.length - notice.length;
    const ink = await referenceCell(dump.frameStyles.warningBorder), panel = await referenceCell(dump.backgroundStyles.toolPendingBg);
    const cell = dump.cells[y][origin];
    assert.deepEqual([cell.fg, cell.fgMode, cell.bg, cell.bgMode], [ink.fg, ink.fgMode, panel.bg, panel.bgMode], 'the notice has warning ink on the Bash panel');
  };
  try {
    const live = await start('fullscreen');
    writeFileSync(join(live.output, 'highlighting-limits.json'), JSON.stringify({ calls: [{ name: 'bash', arguments: args }] }));
    await live.run('highlighting-limits-bash');
    const original = await live.capture('physical-original');
    assert.equal(original.bashShape, false, 'the stock tool executes without the shaped adapter');
    const [tool] = byName(original, 'bash'); assert.ok(tool);
    const path = checkedStockBashOutputPath(tool.details?.fullOutputPath, temporary);
    const expected = stockBashSavedTruncation(path), result = { name: 'bash', ...expected };
    const session = original.session; assert.ok(session);
    assertStockBashStructuredContent(tool.structuredContent, output, 0);
    assert.deepEqual(traffic(live, 1), [
      { type: 'model_context', results: [] }, { type: 'call', name: 'bash', input: args },
      { type: 'result', ...result }, { type: 'model_context', results: [result] },
    ]);
    const stored = original.branch.filter(entry => entry.type === 'message' && entry.message.role === 'toolResult');
    assert.equal(stored.length, 1);
    const [entry] = stored;
    assert.equal(entry.message.toolCallId, tool.id);
    assert.equal(Object.hasOwn(entry.message, 'structuredContent'), false);
    const checkResult = (dump, restored) => {
      assert.equal(dump.session, session);
      const [card] = byName(dump, 'bash');
      assert.deepEqual({ id: card.id, args: card.args, content: card.content, details: card.details, isError: card.isError },
        { id: tool.id, args, ...expected });
      if (restored) assert.equal(card.structuredContent, undefined);
      assert.deepEqual(persisted(dump), [{ name: 'bash', arguments: args }, { role: 'toolResult', toolName: 'bash', ...expected }]);
    };
    checkResult(original, false); await checkView(original, path, false);
    assert.deepEqual(readFileSync(join(workspace, effect)), Buffer.from('once\n'));
    await live.quit(); await live.close();
    const bytes = readFileSync(session);
    const saved = bytes.toString('utf8').trimEnd().split('\n').map(row => JSON.parse(row))
      .filter(row => row.type === 'message' && row.message.role === 'toolResult');
    assert.deepEqual(saved, stored, 'the checked result is in the original on-disk session');

    for (const mode of ['fullscreen', 'regular']) {
      const replay = await start(mode, session);
      const collapsed = await replay.capture('physical-restored'); checkResult(collapsed, true); await checkView(collapsed, path, false);
      replay.send('\x0f'); await replay.settle();
      const expanded = await replay.capture('physical-restored-expanded'); checkResult(expanded, true); await checkView(expanded, path, true);
      await replay.quit(); await replay.close();
      const events = readFileSync(join(replay.output, 'events.jsonl'), 'utf8').trimEnd().split('\n').map(row => JSON.parse(row));
      assert.ok(events.some(event => event.type === 'start'), `${mode} replay recorded its startup`);
      assert.deepEqual(events.filter(event => relevant.has(event.type) || event.type === 'provider_error'), [],
        `${mode} replay produces no model or tool traffic`);
    }
    assert.ok(readFileSync(session).equals(bytes), 'the original session bytes remain unchanged after both replays');
    checkedStockBashOutputPath(path, temporary);
    assert.deepEqual(readFileSync(join(workspace, effect)), Buffer.from('once\n'), 'the Bash command did not run on replay');
  } finally {
    try { await closeTerminals(terminals.reverse()); }
    finally { rmSync(workspace, { recursive: true, force: true }); }
  }
});
