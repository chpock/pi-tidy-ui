import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { PiTerminal, extension, plain, lines, byName, toolLines, assertFits } from '../../../fixtures/terminal/terminal-harness.mjs';
import { closeTerminals } from '../../../fixtures/terminal/terminal-cleanup.mjs';
import { compact, semanticColors, simpleBashCards, execution, persisted, compactContent, summaryText, sgrAt } from '../../../fixtures/presentation/main-cli-support.mjs';

test('real CLI: isolated offline stock control and terminal transport', { timeout: 60000 }, async () => {
  const stock = new PiTerminal('stock-control');
  try {
    await stock.ready(); await stock.run();
    const dump = await stock.capture('collapsed');
    assert.equal(dump.tools.length, 7);
    assert.deepEqual(stock.events().filter((e) => e.type === 'call').map((e) => e.name),
      ['read', 'read', 'bash', 'write', 'edit', 'tidy_ui_unknown', 'read']);
    assert.equal(stock.events().filter((e) => e.type === 'result').at(-1).isError, true);
    assert.ok(byName(dump, 'read')[0].lines.length > 2, 'stock read has card padding');
    const stockRow = dump.screen.findIndex((line) => line.includes('read a.txt'));
    assert.ok(stockRow >= 0);
    assert.notEqual(dump.cells[stockRow][dump.screen[stockRow].indexOf('read')].bgMode, 0);
    for (const text of ['BASH_RESULT', 'UNKNOWN_RESULT'])
      assert.ok(dump.screen.some((line) => line.includes(text)), `stock screen shows ${text}`);
    assert.equal(readFileSync(join(stock.work, 'written.txt'), 'utf8'), 'WRITE_AFTER\n');
    stock.send('\x0f'); await stock.settle();
    const expanded = await stock.capture('expanded');
    assert.ok(expanded.tools.every((tool) => tool.expanded), 'real Ctrl+O reaches Pi');
    for (const text of ['READ_A_CONTENT', 'READ_B_CONTENT'])
      assert.ok(expanded.screen.some((line) => line.includes(text)), `expanded stock shows ${text}`);
    stock.send('\x0f'); await stock.settle();
    await stock.resize(24);
    const narrow = await stock.capture('narrow');
    assert.equal(narrow.width, 24);
    await stock.resize(100);
    await stock.command('/tidy-ui-theme light');
    assert.equal(stock.events().findLast((e) => e.type === 'theme').result.success, true);
    await stock.capture('light');
    copyFileSync(dump.session, join(stock.output, 'session.jsonl'));
  } finally { await closeTerminals([stock]); }
});

test('real CLI: pi-tidy-ui policy, input, lifecycle and same-session stock replay',
  { timeout: 180000 }, async () => {
    assert.ok(existsSync(extension), 'Required presentation-driver fixture is missing');
    const terminals = [];
    const start = async (name, options) => {
      const terminal = new PiTerminal(name, options); terminals.push(terminal);
      await terminal.ready(); return terminal;
    };
    const observed = terminal => terminal.events().filter(event => ['call', 'result', 'model_context'].includes(event.type));
    try {
      const stock = await start('comparison-stock', {});
      await stock.run(); const control = await stock.capture('collapsed');
      stock.send('\x0f'); await stock.settle(); const controlExpanded = await stock.capture('expanded');
      const nativeExecution = execution(stock); await stock.close();
      const live = await start('tidy-ui-fullscreen', { tidyUi: true, workspace: stock.work });
      await live.run(); const collapsed = await live.capture('collapsed'); compact(collapsed);
      const session = collapsed.session, initialBytes = readFileSync(session);
      await semanticColors(collapsed);
      simpleBashCards(collapsed);
      assert.deepEqual(execution(live), nativeExecution, 'real calls, results, and provider-visible results stay unchanged');
      assert.deepEqual(persisted(collapsed), persisted(control), 'persisted tool messages stay unchanged');
      assert.equal(readFileSync(join(live.work, 'written.txt'), 'utf8'), 'WRITE_AFTER\n');
      // Only cross-run live bash runtime text is normalized; same-process and replay checks below are exact.
      assert.match(byName(collapsed, 'write')[0].lines.map(plain).join('\n'), /← Wrote written\.txt[\s\S]*1 WRITE_BEFORE/u);
      assert.doesNotMatch(byName(collapsed, 'write')[0].lines.map(plain).join('\n'), /1 \+ WRITE_BEFORE/u);
      assert.ok(byName(collapsed, 'edit')[0].lines.some((row) => plain(row).includes('← Edited written.txt')), 'edit now uses the custom numbered diff card');
      assert.ok(byName(collapsed, 'edit')[0].lines.some((row) => /1 \+ WRITE_AFTER/.test(plain(row))));
      live.send('\x0f'); await live.settle(); const expanded = await live.capture('expanded');
      assert.ok(expanded.tools.every((tool) => tool.expanded));
      simpleBashCards(expanded);
      const untouchedNativeTools = tools => tools.filter(tool => !['bash', 'write', 'edit', 'read'].includes(tool.name));
      assert.deepEqual(toolLines({ tools: untouchedNativeTools(expanded.tools) }),
        toolLines({ tools: untouchedNativeTools(controlExpanded.tools) }), 'Ctrl+O leaves unrelated native tools on their exact stock rows');
      for (const name of ['write', 'edit'])
        assert.deepEqual(byName(expanded, name)[0].lines, byName(collapsed, name)[0].lines,
          `Ctrl+O selects the complete custom ${name} card without changing saved rows or physical styling`);
      for (const [path, marker] of [['a.txt', 'READ_A_CONTENT'], ['b.txt', 'READ_B_CONTENT']]) {
        const read = byName(expanded, 'read').find(tool => tool.args.path === path);
        assert.ok(read, `saved read call for ${path} remains present`);
        const rows = lines(read).map(plain);
        assert.ok(rows.some(row => row.includes(`→ Read ${path}`)), `Ctrl+O selects the owned ${path} heading`);
        assert.ok(rows.some(row => row.includes(marker)), `owned ${path} view exposes its saved result text`);
      }
      assert.deepEqual(persisted(expanded), persisted(collapsed), 'Ctrl+O changes read presentation without changing saved arguments/results');
      live.send('\x0f'); await live.settle(); const recollapsed = await live.capture('recollapsed');
      assert.deepEqual(toolLines(recollapsed), toolLines(collapsed)); compact(recollapsed);
      const row = recollapsed.screen.findIndex((line) => /\bread\b.*b\.txt/.test(line));
      const column = recollapsed.screen[row].indexOf('read') + 1;
      live.send(`\x1b[<0;${column};${row + 1}M\x1b[<0;${column};${row + 1}m`);
      await live.settle(); const clicked = await live.capture('clicked');
      assert.equal(byName(clicked, 'read')[0].expanded, false);
      assert.equal(byName(clicked, 'read')[1].expanded, true, 'SGR click expands precisely the chosen compact row');
      const clickedRead = byName(clicked, 'read')[1];
      assert.ok(lines(clickedRead).map(plain).some(row => row.includes('→ Read b.txt')));
      assert.ok(lines(clickedRead).map(plain).some(row => row.includes('READ_B_CONTENT')));
      assert.deepEqual(persisted(clicked), persisted(collapsed), 'primary click changes read presentation without changing saved arguments/results');
      // Collapse the selected read card with a pointer event on its owned title.
      const titleRow = clicked.screen.findIndex((line) => line.includes('→ Read b.txt'));
      assert.ok(titleRow >= 0);
      const titleColumn = clicked.screen[titleRow].indexOf('Read') + 1;
      assert.ok(titleColumn > 0);
      live.send(`\x1b[<0;${titleColumn};${titleRow + 1}M\x1b[<0;${titleColumn};${titleRow + 1}m`);
      await live.settle(); compact(await live.capture('mouse-collapsed'));
      await live.tidyPage(['Status & troubleshooting']);
      await live.appearance(false); const off = await live.capture('disabled');
      assert.deepEqual(toolLines(off), toolLines(control));
      assert.ok(off.screen.some((line) => line.includes('read a.txt')));
      const offRow = off.screen.findIndex((line) => line.includes('read a.txt'));
      assert.notEqual(off.cells[offRow][off.screen[offRow].indexOf('read')].bgMode, 0, 'disabled read is a stock card on screen');
      live.send('\x0f'); await live.settle(); const offExpanded = await live.capture('disabled-expanded');
      assert.ok(offExpanded.tools.every(tool => tool.expanded), 'Appearance Off retains Pi Ctrl+O expansion');
      assert.deepEqual(toolLines(offExpanded), toolLines(controlExpanded), 'Appearance Off restores every Pi stock full tool, including reads, byte-identically');
      for (const name of ['write', 'edit'])
        assert.deepEqual(byName(offExpanded, name)[0].lines, byName(controlExpanded, name)[0].lines,
          `Appearance Off retains byte-identical Pi stock full ${name} rows and styling`);
      live.send('\x0f'); await live.settle(); const offCollapsed = await live.capture('disabled-recollapsed');
      assert.deepEqual(toolLines(offCollapsed), toolLines(control), 'Appearance Off collapse returns exact Pi stock compact rows');
      await live.appearance(true); compact(await live.capture('enabled'));
      await live.appearance(true); compact(await live.capture('enabled-twice'));
      const starts = live.events().filter((e) => e.type === 'start').length;
      await live.command('/reload'); await live.event('start', starts + 1);
      await live.waitForFrame(() => live.screen().some(row => row.includes('Reloaded keybindings, extensions,')), 'native reload completion before command capture');
      compact(await live.capture('reloaded'));
      assert.deepEqual(execution(live), nativeExecution, 'smoke UI through reload preserves the initial tool and model traffic');
      assert.ok(readFileSync(session).equals(initialBytes), 'smoke UI through reload preserves the initial session bytes');
      await live.run('future');
      const future = await live.capture('future-after-reload');
      assert.equal(future.session, session, 'the future call appends to the original session');
      const sessionBytes = readFileSync(session), futureTraffic = observed(live);
      assert.equal(byName(future, 'tidy_ui_unknown').length, 2);
      assert.equal(lines(byName(future, 'tidy_ui_unknown')[1]).length, 1, 'future attachment is compact after reload');
      assert.match(lines(byName(future, 'tidy_ui_unknown')[1])[0], /^ ⚙ tidy_ui_unknown \[query="future after reload"\]$/u);
      compact(future);
      await live.resize(24); const narrow = await live.capture('narrow');
      assert.equal(narrow.width, 24);
      for (const tool of narrow.tools.filter((t) => ['read', 'tidy_ui_unknown'].includes(t.name))) {
        compactContent(tool);
        const wideTool = future.tools.find((candidate) => candidate.id === tool.id);
        assert.equal(summaryText(tool), summaryText(wideTool), 'narrow wrapping retains complete summary');
        await assertFits(tool.lines, 24);
      }
      const narrowReads = narrow.screen.filter((line) => /\bread\b/.test(line));
      assert.equal(narrowReads.length, 3, 'each narrow read has exactly one first row');
      assert.ok(narrow.screen.some((line) => /⚙ tidy_ui_unknown/.test(line)));
      assert.ok(narrow.screen.some((line) => line.includes('→ read missing.txt')), 'failed compact call remains visible without an error preview or failure badge');
      for (const tool of narrow.tools.filter((tool) => ['read', 'tidy_ui_unknown'].includes(tool.name))) assert.doesNotMatch(tool.lines.map(plain).join(''), /✓|✗/u);
      await live.resize(100);
      const dark = await live.capture('dark');
      await live.command('/tidy-ui-theme light'); const light = await live.capture('light'); compact(light);
      await semanticColors(light);
      assert.equal(live.events().findLast((e) => e.type === 'theme').result.success, true);
      assert.deepEqual(light.tools.map((t) => t.lines.map(plain)), dark.tools.map((t) => t.lines.map(plain)));
      assert.notDeepEqual(byName(light, 'read')[0].lines, byName(dark, 'read')[0].lines, 'theme colors are refreshed');
      await live.command('/tidy-ui-theme dark');
      const beforeReplay = await live.capture('before-replay');
      assert.deepEqual(observed(live), futureTraffic, 'smoke UI after the future call preserves tool and model traffic');
      assert.ok(readFileSync(session).equals(sessionBytes), 'smoke UI after the future call preserves the session bytes');
      copyFileSync(session, join(live.output, 'session.jsonl'));
      await live.close();
      const replay = await start('tidy-ui-replay', { tidyUi: true, session, workspace: stock.work });
      const resumed = await replay.capture('collapsed'); compact(resumed); simpleBashCards(resumed);
      const nativeReplay = await start('stock-replay', { session, workspace: stock.work });
      const native = await nativeReplay.capture('collapsed');
      assert.equal(nativeReplay.events().filter(event => ['call', 'result', 'model_context', 'provider_error'].includes(event.type)).length, 0, 'stock smoke replay executes no tools or model requests');
      await nativeReplay.close();
      for (const [name, heading] of [['write', 'Wrote'], ['edit', 'Edited']]) {
        const rendered = byName(resumed, name)[0].lines.map(plain).join('\n');
        assert.match(rendered, new RegExp(`← ${heading} written\\.txt`, 'u'), `${name} restores as the selected bounded preview`);
      }
      assert.ok(byName(resumed, 'write')[0].lines.map(plain).join('\n').includes('WRITE_BEFORE'));
      assert.ok(byName(resumed, 'edit')[0].lines.map(plain).join('\n').includes('WRITE_AFTER'));
      assert.deepEqual(resumed.tools.map(({ name, content }) => ({ name, content })), beforeReplay.tools.map(({ name, content }) => ({ name, content })));
      assert.deepEqual(persisted(resumed), persisted(beforeReplay), 'restoring bounded views does not rewrite saved session data');
      replay.send('\x0f'); await replay.settle();
      await replay.waitForFrame(() => ['Wrote written.txt', 'Edited written.txt', 'WRITE_AFTER'].every(text => replay.screen().some(row => row.includes(text))), 'full saved file text after real Ctrl+O');
      const replayFull = await replay.capture('expanded');
      assert.ok(replayFull.tools.every(tool => tool.expanded), 'real Ctrl+O still reaches Pi while selecting full file views');
      for (const name of ['write', 'edit'])
        assert.deepEqual(byName(replayFull, name)[0].lines, byName(collapsed, name)[0].lines,
          `explicit expansion restores the complete saved ${name} rows and physical styling rather than comparing with preview`);
      assert.deepEqual(persisted(replayFull), persisted(beforeReplay));
      replay.send('\x0f'); await replay.settle();
      const replayCollapsed = await replay.capture('recollapsed');
      compact(replayCollapsed);
      assert.ok(replayCollapsed.tools.every(tool => !tool.expanded), 'Ctrl+O restores Pi compact mode');
      for (const [name, heading] of [['write', 'Wrote'], ['edit', 'Edited']]) {
        const rows = dump => byName(dump, name)[0].lines.map(row => plain(row).trimEnd());
        assert.deepEqual(rows(replayCollapsed), rows(resumed), `${name} restores the same bounded preview and heading`);
        assert.ok(replayCollapsed.screen.some(row => row.includes(`← ${heading} written.txt`)), `${name} retains the result heading on screen`);
      }
      await replay.appearance(false); const disabledReplay = await replay.capture('disabled');
      assert.deepEqual(disabledReplay.tools.map((t) => t.lines), native.tools.map((t) => t.lines), 'disable restores exact same-session stock rendering');
      assert.equal(replay.events().filter(event => ['call', 'result', 'model_context', 'provider_error'].includes(event.type)).length, 0, 'owned smoke replay executes no tools or model requests');
      await replay.close();
      assert.equal(replay.closed, true, 'completed fullscreen smoke replay is reaped before independent regular mode');
      assert.ok(readFileSync(session).equals(sessionBytes), 'smoke replays preserve the original session bytes');
      const regular = await start('tidy-ui-regular', { tidyUi: true, mode: 'regular' });
      await regular.run(); const regularCollapsed = await regular.capture('collapsed'); compact(regularCollapsed);
      const regularSession = regularCollapsed.session, regularBytes = readFileSync(regularSession), regularTraffic = execution(regular);
      regular.send('\x0f'); await regular.settle(); const regularExpanded = await regular.capture('expanded');
      assert.ok(regularExpanded.tools.every((t) => t.expanded));
      assert.ok(regularExpanded.screen.some((line) => line.includes('READ_B_CONTENT')));
      assert.deepEqual(execution(regular), regularTraffic, 'independent regular smoke UI preserves tool and model traffic');
      assert.ok(readFileSync(regularSession).equals(regularBytes), 'independent regular smoke UI preserves its session bytes');
    } finally {
      await closeTerminals(terminals.reverse());
    }
  });
