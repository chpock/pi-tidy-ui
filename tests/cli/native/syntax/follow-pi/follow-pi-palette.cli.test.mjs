import '../../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { visibleWidth } from '@earendil-works/pi-tui';
import { PiTerminal } from '../../../../fixtures/terminal/terminal-harness.mjs';
import { closeTerminals } from '../../../../fixtures/terminal/terminal-cleanup.mjs';
import { createSyntaxStockReferences, assertSyntaxStockReference } from '../../../../fixtures/syntax/syntax-stock-reference.mjs';
import { fileSourceEvents, semanticPhaseReady, semanticStyle } from '../../../../fixtures/syntax/syntax-observation.mjs';
import { paintPreviewProof, paintProof, publications, publicInk, spans } from '../../../../fixtures/syntax/palettes/follow-pi-physical.mjs';
import { followPiEditExcerpts } from '../../../../fixtures/syntax/palettes/follow-pi-source.ts';
import { prepareSyntaxNative, settledStats, captureThenRenderDiagnostics, work, traffic, persisted, body, finish, syntaxReady, expressionForeground } from '../../../../fixtures/syntax/syntax-cli-support.mjs';
import { SEMANTIC_REGIONS } from '../../../../../src/appearance/semantic-regions.ts';

const { fixture, descriptor } = await prepareSyntaxNative();
const markers = ['FOLLOW_PI_BASH', 'FOLLOW_PI_HEADING', 'gone', 'fixed', 'FOLLOW_PI_TAIL'];
async function trailingBash(terminal) {
  // Reuse the existing explicit built-in call feed without a streaming gate.
  writeFileSync(join(terminal.output, 'highlighting-limits.json'), JSON.stringify({ calls: [{ name: 'bash', arguments: { command: "printf '%s\\n' FOLLOW_PI_TAIL" } }] }));
  terminal.send('run highlighting-limits-bash\r'); await terminal.event('agent_end', 2);
}
async function waitForFallback(terminal, start) {
  // Acquisition is deliberately held. A settled capture would wait for the very gate we need to release.
  const captures = await terminal.waitForProgress(() => {
    const events = terminal.events().slice(start).filter(event => event.type === 'follow_pi_capture');
    return events.length >= 3 && events;
  }, 'current Write and both Edit fragments captured before helper admission');
  assert.equal(captures.length, 3);
  assert.ok(captures.every(event => event.accepted));
  assert.equal(new Set(captures.map(event => event.key)).size, 3);
}
const rgb = (dump, role) => {
  const match = dump.summaryStyles[role].match(/38;2;(\d+);(\d+);(\d+)m/);
  assert.ok(match, `public truecolor ${role}`);
  return +match[1] * 65536 + +match[2] * 256 + +match[3];
};
function assertFollowPiPreview(dump) {
  const text = body(dump).filter(({ name }) => name === 'write' || name === 'edit').flatMap(({ lines }) => lines).join('\n');
  assert.match(text, /← Wrote follow-pi\.md/u);
  assert.match(text, /← Edited follow-pi\.md/u);
  assert.match(text, /Click to expand/u);
  assert.doesNotMatch(text, /LIST_HEADING/u, 'rows beyond the restored prefix are not shown yet');
}
const stock = createSyntaxStockReferences(async mode => {
  const terminal = new PiTerminal(`follow-pi-stock-${mode}`, { mode, tidyUi: false, extraEnv: { TIDY_UI_TEST_SYNTAX_CARDS: '1' } });
  try {
    await terminal.ready(); terminal.send('run follow-pi-palette\r'); await terminal.event('agent_end');
    await trailingBash(terminal);
    const shown = await terminal.capture('follow-pi-stock');
    const result = { traffic: traffic(terminal), persisted: persisted(shown), output: terminal.output };
    await terminal.close(); return result;
  } finally { await closeTerminals([terminal]); }
});

for (const mode of ['fullscreen', 'regular']) test(`Follow Pi CLI: ${mode} real nested strike/colors, atomic theme rebind, warm counters and exact replay`, { timeout: 120000 }, async () => {
  const terminals = [], create = (name, options = {}) => {
    const { extraEnv = {}, ...rest } = options;
    const terminal = new PiTerminal(`follow-pi-${mode}-${name}`, { mode, tidyUi: false, extensions: [fixture],
      extraEnv: { ...descriptor, TIDY_UI_TEST_CARD_OBSERVE: '1', TIDY_UI_TEST_PALETTE_OBSERVE: '1',
        TIDY_UI_TEST_SYNTAX_CONFIG: JSON.stringify({ syntaxTheme: { kind: 'pi' } }), ...extraEnv }, ...rest });
    terminals.push(terminal); return terminal;
  };
  try {
    const terminal = create('live'); await terminal.ready(); await syntaxReady(terminal);
    terminal.send('run follow-pi-palette\r'); await terminal.event('agent_end');
    await trailingBash(terminal);
    const dark = await captureThenRenderDiagnostics(terminal, 'follow-pi-dark'), cold = dark.sample;
    const session = dark.session, originalBytes = readFileSync(session);
    assert.ok(await semanticPhaseReady(() => cold, () => terminal.events(), markers, 'pi'), 'all actual Pi semantic source/style replies');
    paintProof(dark);
    assert.ok(cold.localWork.paletteSamples > 0); assert.ok(cold.localWork.sourceSegments > 0);
    assert.equal(cold.counts.piCaptures, 0); assert.equal(cold.counts.piBridges, 0);
    for (const width of [60, 24, 140, 100]) { await terminal.resize(width); await terminal.capture(`follow-pi-width-${width}`); }
    await terminal.observeAnimation(); const warm = await settledStats(terminal, 'warm');
    assert.deepEqual(work(warm), work(cold), 'warm frames/reflow do not sample/derive, parse, resolve, measure or reread source scalars');
    const before = publications(terminal); assert.equal(before.size, 4);
    writeFileSync(join(terminal.output, 'syntax-theme-phase'), 'light');
    await terminal.command('/tidy-ui-theme light');
    const light = await captureThenRenderDiagnostics(terminal, 'follow-pi-light'); paintProof(light);
    const current = publications(terminal);
    assert.ok([...before].every(([id, prior]) => current.get(id)?.phase === 'light' && current.get(id).paintStamp !== prior.paintStamp),
      'all four owned cards publish current light palette');
    assert.notEqual(rgb(light, 'mdHeading'), rgb(dark, 'mdHeading'));
    const recolored = light.sample;
    assert.equal(recolored.counts.sourceRequests, cold.counts.sourceRequests); assert.equal(recolored.counts.styleRequests, cold.counts.styleRequests);
    assert.equal(recolored.localWork.sourceSegments, cold.localWork.sourceSegments); assert.equal(recolored.localWork.prefixScalarReads, cold.localWork.prefixScalarReads);
    assert.ok(recolored.localWork.paletteSamples > cold.localWork.paletteSamples);
    await terminal.observeAnimation(); assert.deepEqual(work(await settledStats(terminal, 'light-warm')), work(recolored));
    await terminal.command('/tidy-ui-theme dark');
    const back = await captureThenRenderDiagnostics(terminal, 'follow-pi-rollback'); paintProof(back);
    const row = back.screen.findIndex(line => line.includes('FOLLOW_PI_HEADING'));
    assert.ok(row >= 0, 'real public dark rollback');
    assert.equal(back.cells[row][back.screen[row].indexOf('FOLLOW_PI_HEADING')].fg, rgb(dark, 'mdHeading'));
    assert.deepEqual(body(back), body(dark));
    const liveTraffic = traffic(terminal), saved = persisted(dark), workspace = terminal.work;
    const final = await settledStats(terminal, 'final');
    assert.equal(final.counts.sourceRequests, cold.counts.sourceRequests); assert.equal(final.counts.styleRequests, cold.counts.styleRequests);
    await finish(terminal);
    const replay = create('replay', { session, workspace, extraEnv: { TIDY_UI_TEST_SYNTAX_ACQUIRE_GATE: '1' } }); await replay.ready();
    await replay.event('syntax_acquire_gate');
    await waitForFallback(replay, 0);
    await replay.capture('follow-pi-replay-initial-fallback');
    writeFileSync(join(replay.output, 'syntax-acquire-go'), 'go');
    const restored = await captureThenRenderDiagnostics(replay, 'follow-pi-replay'), replayCold = restored.sample;
    assert.equal(replayCold.counts.piCaptures, 3);
    assert.ok(await semanticPhaseReady(() => replayCold, () => replay.events(), markers, 'pi'), 'replay actual source/style publication');
    assert.equal(restored.tools.at(-1).name, 'bash', 'the newest registry entry is not a file');
    assertFollowPiPreview(restored); paintPreviewProof(restored);
    const captures = replay.events().filter(event => event.type === 'follow_pi_capture' && event.accepted);
    assert.equal(captures.length, 3, 'the write and both edit fragments each have one finite fallback capture before expansion');
    const sources = fileSourceEvents(replay.events(), 'follow-pi.md');
    assert.ok(sources.every(source => source.complete), 'all bounded file fragments use finite SOURCE');
    assert.equal(replayCold.source.remoteLeases, 0, 'saved file previews leave no parser continuations open');
    // Protocol SOURCE keys are opaque, not the adapter's Pi-capture keys.
    assert.deepEqual(sources.map(source => source.text).sort(), captures.map(capture => capture.text).sort(),
      'every initial captured fragment gets its first native SOURCE before expansion');
    assert.deepEqual(persisted(restored), saved);
    assert.equal(traffic(replay).length, 0);
    await replay.observeAnimation();
    assert.equal(replayCold.counts.sourceRequests, 5, 'two Bash commands plus three bounded file fragments are each parsed once');
    assert.deepEqual(work(await settledStats(replay, 'replay-preview-warm')), work(replayCold));
    for (const width of [restored.width - 1, restored.width]) {
      await replay.resize(width);
      const resized = await captureThenRenderDiagnostics(replay, `follow-pi-replay-width-${width}`);
      assert.equal(resized.width, width);
      assertFollowPiPreview(resized); paintPreviewProof(resized);
      assert.deepEqual(work(resized.sample), work(replayCold), 'the same saved fragments at a different width add no measurement, SOURCE or STYLE work');
      assert.equal(resized.sample.counts.piCaptures, replayCold.counts.piCaptures);
    }

    const beforeExpand = replay.events().length;
    replay.send('\x0f'); await replay.settle();
    const expanded = await captureThenRenderDiagnostics(replay, 'follow-pi-expanded'), expandedCold = expanded.sample;
    const expandedFileSources = fileSourceEvents(replay.events(), 'follow-pi.md', beforeExpand);
    const fullWrite = expanded.tools.find(tool => tool.name === 'write')?.args.content;
    assert.match(expanded.tools.find(tool => tool.name === 'edit')?.details?.patch ?? '', /^ 1\. LIST_ORDERED$/mu, 'the saved diff actually contains the hidden successor');
    const writePreview = sources.find(source => !followPiEditExcerpts.includes(source.text));
    assert.ok(writePreview && fullWrite.startsWith(writePreview.text) && writePreview.text !== fullWrite);
    assert.deepEqual(sources.map(source => source.text).sort(), [writePreview.text, ...followPiEditExcerpts].sort());
    assert.deepEqual(expandedFileSources, [{ text: fullWrite, complete: true }], 'only Write grows on expansion; both Edit sides reuse the exact excerpt');
    assert.equal(expandedCold.counts.sourceRequests - replayCold.counts.sourceRequests, 1, 'no additional Edit or Bash SOURCE');
    assert.ok(await semanticPhaseReady(() => expandedCold, () => replay.events(), markers, 'pi'), 'explicit full view has current semantic source/style');
    paintProof(expanded);
    assert.deepEqual(body(expanded), body(dark), 'deliberate full view restores the complete live file rows and physical palette');
    assert.deepEqual(persisted(expanded), saved); assert.equal(traffic(replay).length, 0);
    await replay.observeAnimation();
    const expandedWarm = await settledStats(replay, 'replay-full-warm');
    assert.deepEqual(work(expandedWarm), work(expandedCold), 'full-view work settles once; warm frames add none');

    const beforeCollapse = replay.events().length;
    replay.send('\x0f'); await replay.settle();
    const collapsed = await captureThenRenderDiagnostics(replay, 'follow-pi-collapsed');
    const collapsedFileSources = fileSourceEvents(replay.events(), 'follow-pi.md', beforeCollapse);
    assert.deepEqual(collapsedFileSources, [writePreview], 'only the Write source returns to its original prefix');
    assertFollowPiPreview(collapsed); paintPreviewProof(collapsed);
    assert.deepEqual(persisted(collapsed), saved); assert.equal(traffic(replay).length, 0);
    const collapsedCold = await settledStats(replay, 'replay-collapsed');
    assert.equal(collapsedCold.counts.sourceRequests - expandedCold.counts.sourceRequests, 1, 'collapse adds no Edit or Bash SOURCE');
    await replay.observeAnimation();
    const collapsedWarm = await settledStats(replay, 'replay-collapsed-warm');
    assert.deepEqual(work(collapsedWarm), work(collapsedCold), 'once the returned bounded source view settles, warm frames add no work');
    assert.ok(readFileSync(session).equals(originalBytes), 'fresh replay preserves the original session bytes');

    const reloadBoundary = replay.events().length;
    unlinkSync(join(replay.output, 'syntax-acquire-go'));
    await replay.command('/reload'); await replay.event('syntax_acquire_gate', 2);
    await waitForFallback(replay, reloadBoundary);
    writeFileSync(join(replay.output, 'syntax-acquire-go'), 'go');
    const reloaded = await captureThenRenderDiagnostics(replay, 'follow-pi-reloaded');
    const reloadCold = reloaded.sample;
    assert.equal(reloadCold.counts.piCaptures, 3);
    assert.ok(await semanticPhaseReady(() => reloadCold, () => replay.events().slice(reloadBoundary), markers, 'pi'), 'new reload SOURCE and STYLE replies, not prior-run evidence');
    assertFollowPiPreview(reloaded); paintPreviewProof(reloaded);
    assert.deepEqual(body(reloaded), body(restored), 'reload restores the same bounded preview including its validated headings');
    assert.deepEqual(persisted(reloaded), saved);
    assert.equal(replay.events().filter(event => ['call', 'result', 'model_context', 'provider_error'].includes(event.type)).length, 0);
    assert.equal(reloadCold.counts.sourceRequests, 5);
    assert.deepEqual(fileSourceEvents(replay.events().slice(reloadBoundary), 'follow-pi.md').map(source => source.text).sort(), sources.map(source => source.text).sort());
    assert.equal(reloadCold.source.remoteLeases, 0, 'reload does not reserve parser state for saved previews');
    await replay.observeAnimation(); assert.deepEqual(work(await settledStats(replay, 'reload-warm')), work(reloadCold));
    console.log(JSON.stringify({ followPiPhysical: { mode, live: terminal.output, replay: replay.output,
      cold: work(cold), warm: work(warm), recolored: work(recolored), final: work(final), replayCold: work(replayCold),
      expandedCold: work(expandedCold), expandedWarm: work(expandedWarm), collapsedCold: work(collapsedCold), collapsedWarm: work(collapsedWarm),
      piCaptures: [cold.counts.piCaptures, final.counts.piCaptures, replayCold.counts.piCaptures], warmDelta: 0, recolorSourceDelta: 0, recolorStyleDelta: 0 } }));
    await finish(replay);
    assert.ok(readFileSync(session).equals(originalBytes), 'reload preserves the original session bytes');
    assertSyntaxStockReference(await stock(mode), { traffic: liveTraffic, persisted: saved });
  } finally { await closeTerminals(terminals); }
});

test('Follow Pi CLI: a restored split edit grows only its long side and preserves the full layout prefix', { timeout: 120000 }, async () => {
  const terminals = [], start = (name, options = {}) => {
    const terminal = new PiTerminal(`follow-pi-split-${name}`, { tidyUi: false, extensions: [fixture], dimensions: { columns: 121, rows: 80 },
      extraEnv: { ...descriptor, TIDY_UI_TEST_CARD_OBSERVE: '1', TIDY_UI_TEST_PALETTE_OBSERVE: '1',
        TIDY_UI_TEST_SYNTAX_CONFIG: JSON.stringify({ syntaxTheme: { kind: 'pi' } }) }, ...options });
    terminals.push(terminal); return terminal;
  };
  const path = 'resize-physical.ts', head = 'const OLD_RESIZE = "', unit = 'xy\t界é👩‍💻 ';
  const cleanOld = head + unit.repeat(370) + '";', next = 'const NEW_RESIZE = 1;';
  const old = head + '\x1bPDCS_HIDDEN\x1b\\xy\x1b[31m\t界e\x1b]8;;https://example.invalid\x07\u0301\u2066👩‍💻\x1b[0m\x1b[2A\x1b\\ ' + unit.repeat(369) + '";';
  const rows = dump => body(dump).find(tool => tool.name === 'edit').lines.filter(line => line.startsWith(' ┃')).slice(3, -1);
  const visible = dump => rows(dump).filter(line => !line.includes('Click to expand'));
  try {
    const live = start('live'); await live.ready(); await syntaxReady(live);
    writeFileSync(join(live.work, path), old);
    writeFileSync(join(live.output, 'highlighting-limits.json'), JSON.stringify({ calls: [{ name: 'edit', arguments: { path, oldText: old, newText: next } }] }));
    await live.run('highlighting-limits-edit');
    const saved = await captureThenRenderDiagnostics(live, 'split-saved');
    assert.equal(readFileSync(join(live.work, path), 'utf8'), next);
    const bytes = readFileSync(saved.session);
    await finish(live);

    const replay = start('replay', { session: saved.session, workspace: live.work }); await replay.ready();
    const initial = await captureThenRenderDiagnostics(replay, 'split-121');
    assert.equal(initial.width, 121);
    assert.equal(visible(initial).length, 10);
    assert.match(visible(initial)[0], /OLD_RESIZE.*NEW_RESIZE/u);
    const initialSources = fileSourceEvents(replay.events(), path);
    const oldPrefix = initialSources.find(source => source.text.startsWith(head));
    assert.ok(oldPrefix && cleanOld.startsWith(oldPrefix.text) && oldPrefix.text.length < cleanOld.length);
    assert.equal(oldPrefix.complete, true, 'a bounded snapshot is classified as finite input');
    assert.equal(initial.sample.source.remoteLeases, 0, 'the restored diff does not reserve an Occipital continuation');
    assert.deepEqual(initialSources.filter(source => source !== oldPrefix), [{ text: next, complete: true }]);
    assert.ok(initial.sample.counts.styleRequests > 0, 'the clipped preview resolves native styles before expanding');
    for (const [marker, row] of [['xy', 'OLD_RESIZE'], ['1;', 'NEW_RESIZE']]) {
      const style = semanticStyle(replay.events(), marker, 'pi');
      assert.ok(style, `${row}: the native reply styles this token`);
      assert.notEqual(style.expression.foreground.kind, 'inherit', `${row}: the token uses syntax ink`);
      const y = initial.screen.findIndex(line => line.includes(row) && line.includes(marker));
      assert.ok(y >= 0, `${row}: the token is physically visible`);
      const line = initial.screen[y];
      const x = visibleWidth(line.slice(0, line.indexOf(marker)));
      assert.equal(initial.cells[y][x].fg, expressionForeground(style.expression, initial, 'pi'), `${row}: the native syntax ink reaches the terminal`);
    }

    const boundary = replay.events().length;
    await replay.resize(141);
    const wide = await captureThenRenderDiagnostics(replay, 'split-141');
    const delta = fileSourceEvents(replay.events(), path, boundary);
    assert.equal(delta.length, 1, 'the unchanged new side is not requested again');
    assert.ok(delta[0].complete && delta[0].text.startsWith(oldPrefix.text) && delta[0].text.length > oldPrefix.text.length
      && delta[0].text.length < cleanOld.length && cleanOld.startsWith(delta[0].text));
    assert.equal(wide.sample.counts.sourceRequests - initial.sample.counts.sourceRequests, 1);
    await replay.observeAnimation();
    assert.deepEqual(work(await settledStats(replay, 'split-141-warm')), work(wide.sample));

    for (const width of [121, 120]) {
      await replay.resize(width);
      const preview = await captureThenRenderDiagnostics(replay, `exact-prefix-${width}`);
      const prefix = visible(preview);
      assert.equal(prefix.length, 10);
      assert.ok(prefix.every(row => preview.screen.includes(row)), 'all ten preview rows are physically present');
      assert.match(prefix.join('\n'), /界é👩‍💻/u);
      assert.doesNotMatch(prefix.join('\n'), /https:|\u2066|\\|DCS_HIDDEN/u);
      replay.send('\x0f'); await replay.settle();
      const full = await captureThenRenderDiagnostics(replay, `exact-full-${width}`);
      assert.deepEqual(prefix, visible(full).slice(0, 10), 'both views use the same wrapped geometry for sanitized Unicode');
      replay.send('\x0f'); await replay.settle();
    }
    const offered = replay.events().filter(event => event.type === 'syntax_native_dispatch' && event.kind === 'source');
    assert.ok(offered.length > 0);
    assert.ok(offered.every(event => event.payload.op === 'highlight'), 'saved diff replay, resize and view toggles never open or append a stream');
    assert.equal((await settledStats(replay, 'split-final')).source.remoteLeases, 0);
    assert.deepEqual(traffic(replay), []);
    assert.deepEqual(readFileSync(saved.session), bytes);
    console.log(JSON.stringify({ splitPreviewReplay: { initialOldUnits: oldPrefix.text.length, widerOldUnits: delta[0].text.length,
      unchangedNewRequests: 0, newOldRequests: 1, warmDelta: 0, remoteLeases: 0, replayTraffic: 0 } }));
    await finish(replay);
  } finally { await closeTerminals(terminals); }
});


test('Follow Pi CLI: clicks on identical restored Edit and Write views do no card or syntax work', { timeout: 120000 }, async () => {
  const terminals = [], start = (name, options = {}) => {
    const terminal = new PiTerminal(`follow-pi-identical-${name}`, { mode: 'fullscreen', tidyUi: false, extensions: [fixture],
      dimensions: { columns: 100, rows: 60 }, extraEnv: { ...descriptor, TIDY_UI_TEST_CARD_OBSERVE: '1',
        TIDY_UI_TEST_SYNTAX_CONFIG: JSON.stringify({ syntaxTheme: { kind: 'pi' } }) }, ...options });
    terminals.push(terminal); return terminal;
  };
  const path = 'identical.ts', before = 'const FOLLOW_PI_CLICK_BEFORE = 1;', after = 'const FOLLOW_PI_CLICK_AFTER = 2;';
  const preceding = ['/* CLICK_HIDDEN_OPEN', 'click_before_1', 'click_before_2', 'click_before_3'];
  const following = ['click_after_1', 'click_after_2', 'click_after_3', 'CLICK_HIDDEN_CLOSE */'];
  const content = change => [...preceding, change, ...following].join('\n');
  const titles = [`← Wrote ${path}`, `← Edited ${path}`];
  const preparations = terminal => terminal.events().filter(event => event.type === 'syntax_card_prepare' && event.path.endsWith(path)).length;
  try {
    const live = start('live'); await live.ready(); await syntaxReady(live);
    writeFileSync(join(live.output, 'highlighting-limits.json'), JSON.stringify({ calls: [
      { name: 'write', arguments: { path, content: content(before) } },
      { name: 'edit', arguments: { path, oldText: before, newText: after } },
    ] }));
    await live.run('highlighting-limits-edit');
    const saved = await captureThenRenderDiagnostics(live, 'identical-saved');
    assert.equal(readFileSync(join(live.work, path), 'utf8'), content(after));
    const bytes = readFileSync(saved.session);
    await finish(live);

    const replay = start('replay', { session: saved.session, workspace: live.work }); await replay.ready();
    const replayed = await captureThenRenderDiagnostics(replay, 'identical-replayed');
    assert.deepEqual(persisted(replayed), persisted(saved));
    assert.ok(replayed.sample.counts.sourceRequests > 0 && replayed.sample.counts.styleRequests > 0);
    assert.ok(preparations(replay) > 0);
    const fileRows = dump => dump.tools.filter(tool => ['edit', 'write'].includes(tool.name)).map(tool => tool.lines);
    const [, editRows] = fileRows(replayed);
    assert.ok(editRows, 'both recorded file cards are restored');
    const editText = editRows.join('\n');
    assert.match(editText, /click_before_1[\s\S]*CLICK_BEFORE[\s\S]*CLICK_AFTER[\s\S]*click_after_3/u);
    assert.doesNotMatch(editText, /CLICK_HIDDEN_OPEN|CLICK_HIDDEN_CLOSE|Click to expand/u);
    const fragments = [content(before), ...[before, after].map(change => [...preceding, change, ...following.slice(0, 3), ''].join('\n'))].sort();
    const assertEditFragments = () => assert.deepEqual(fileSourceEvents(replay.events(), path).map(source => source.text).sort(), fragments,
      'real Occipital sees the Write input and two Edit prefixes with the hidden opener and final LF, but no hidden Edit closing line');
    assertEditFragments();
    for (const mode of ['preview', 'full']) {
      if (mode === 'full') {
        replay.send('\x0f'); await replay.settle();
        const full = await captureThenRenderDiagnostics(replay, 'identical-full');
        assert.deepEqual(fileRows(full), fileRows(replayed), 'the accepted views match across the actual Ctrl+O transition');
        assertEditFragments();
      }
      const cache = await replay.cacheSnapshot();
      const initial = await replay.captureSettled(`identical-${mode}-before`);
      const initialPreparationCount = preparations(replay);
      const markerCells = frame => frame.cells.filter((_row, index) => [before, after].some(marker => frame.screen[index].includes(marker)));
      const expected = markerCells(initial);
      assert.equal(expected.length, 3, 'the write and both edit rows have physically visible code');
      for (let i = 0; i < 5; i++) {
        for (const title of titles) {
          const y = replay.screen().findIndex(row => row.includes(title));
          assert.ok(y >= 0);
          replay.send(`\x1b[<0;5;${y + 1}M\x1b[<0;5;${y + 1}m`);
        }
        await replay.settle();
      }
      const clicked = await replay.captureSettled(`identical-${mode}-after`);
      assert.deepEqual(markerCells(clicked), expected, 'clicks do not change physical code paint');
      assert.deepEqual(work(clicked.sample), work(initial.sample), 'clicks add no SOURCE, STYLE or local syntax work');
      assert.equal(preparations(replay), initialPreparationCount, 'clicks add no file syntax preparation');
      assert.equal((await replay.cacheSnapshot()).builds, cache.builds, 'clicks add no body builds');
    }
    assert.deepEqual(traffic(replay), []);
    assert.deepEqual(readFileSync(saved.session), bytes);
    await finish(replay);
  } finally { await closeTerminals(terminals); }
});


test('Follow Pi CLI: file reveal times out without cancelling real SOURCE, on live Write and a replay click', { timeout: 90000 }, async () => {
  const terminals = [], path = 'reveal.ts', tail = 'REVEAL_TAIL_23';
  const start = (name, options = {}) => {
    const terminal = new PiTerminal(`file-reveal-${name}`, { mode: 'fullscreen', tidyUi: false, extensions: [fixture],
      dimensions: { columns: 100, rows: 80 }, extraEnv: { ...descriptor, TIDY_UI_TEST_SYNTAX_ORDER_GATE: '1',
        TIDY_UI_TEST_SYNTAX_CONFIG: JSON.stringify({ syntaxTheme: { kind: 'pi' } }) }, ...options });
    terminals.push(terminal); return terminal;
  };
  const release = (terminal, ordinal) => writeFileSync(join(terminal.output, `syntax-order-go-${ordinal}`), 'go');
  const waitForTail = (terminal, action) => {
    action();
    return terminal.waitForFrame(() => {
      const rows = terminal.screen(), y = rows.findIndex(row => row.includes(tail));
      if (y < 0) return undefined;
      const buffer = terminal.term.buffer.active, cell = buffer.getLine(buffer.viewportY + y)?.getCell(rows[y].indexOf(tail) - 6);
      return cell && { mode: cell.getFgColorMode(), fg: cell.getFgColor() };
    }, 'visible unblocked file body while its real Occipital reply is held');
  };
  const assertColored = (capture, neutral) => {
    const y = capture.screen.findIndex(row => row.includes(tail)); assert.ok(y >= 0);
    const cell = capture.cells[y][capture.screen[y].indexOf(tail) - 6];
    assert.equal(cell.text, 'c');
    assert.equal(cell.fg, rgb(capture, 'syntaxKeyword'));
    assert.notEqual(neutral.fg, cell.fg, 'the timeout showed neutral code before late native colors');
  };
  try {
    const live = start('live'); await live.ready(); await syntaxReady(live);
    writeFileSync(join(live.output, 'highlighting-limits.json'), JSON.stringify({ calls: [{ name: 'write', arguments: {
      path, content: Array.from({ length: 24 }, (_, row) => `const REVEAL_TAIL_${row} = ${row};`).join('\n'),
    } }] }));
    const first = await waitForTail(live, () => live.send('run highlighting-limits-write\r'));
    await live.event('syntax_order_reply_held'); release(live, 1);
    await live.event('agent_end');
    const saved = await captureThenRenderDiagnostics(live, 'live-colored');
    assertColored(saved, first); assert.equal(saved.sample.counts.sourceRequests, 1);
    const bytes = readFileSync(saved.session); await finish(live);

    const replay = start('replay', { session: saved.session, workspace: live.work });
    release(replay, 1);
    await replay.ready(); await syntaxReady(replay);
    const preview = await replay.captureSettled('replayed-preview');
    assert.equal(preview.screen.some(row => row.includes(tail)), false);
    const click = () => {
      const y = replay.screen().findIndex(row => row.includes('← Wrote ' + path));
      assert.ok(y >= 0); replay.send(`\x1b[<0;5;${y + 1}M\x1b[<0;5;${y + 1}m`);
    };
    const held = await waitForTail(replay, click);
    await replay.event('syntax_order_reply_held', 2); release(replay, 2);
    const full = await captureThenRenderDiagnostics(replay, 'replayed-colored');
    assertColored(full, held);
    assert.equal(full.sample.counts.sourceRequests, preview.sample.counts.sourceRequests + 1);
    assert.deepEqual(work((await replay.captureSettled('replayed-warm')).sample), work(full.sample));
    assert.deepEqual(traffic(replay), []);
    await finish(replay); assert.deepEqual(readFileSync(saved.session), bytes);
  } finally { await closeTerminals(terminals); }
});

const followPiFileWitnesses = [
  { path: 'semantic-standalone.tsx', marker: 'FOLLOW_PI_STANDALONE_LOCAL' },
  { path: 'semantic-embedded.html', marker: 'FOLLOW_PI_EMBEDDED_LOCAL' },
  { path: 'semantic-macro.cpp', marker: 'FOLLOW_PI_MACRO_SCALE' },
];
const sourceMeasurements = sample => ({ sourceSegments: sample.localWork.sourceSegments,
  sourceSegmentUnits: sample.localWork.sourceSegmentUnits, sourceSegmentsByMarker: sample.localWork.sourceSegmentsByMarker });
function postShutdownJournal(terminal) {
  const journal = { traffic: [], providerErrorCount: 0 };
  for (const line of readFileSync(join(terminal.output, 'events.jsonl'), 'utf8').split('\n')) {
    if (!line) continue;
    const event = JSON.parse(line);
    if (event.type === 'provider_error') journal.providerErrorCount++;
    else if (['call', 'result', 'model_context'].includes(event.type)) journal.traffic.push(event);
  }
  return journal;
}
function assertMeasuredFileWitnesses(sample, phase) {
  for (const { marker } of followPiFileWitnesses) {
    const count = sample.localWork.sourceSegmentsByMarker?.[marker];
    assert.ok(Number.isSafeInteger(count) && count > 0, `${phase}: measured source rows for ${marker}`);
  }
}
function assertFileSourceWitnesses(terminal, phase) {
  const events = terminal.events();
  for (const { path, marker } of followPiFileWitnesses) {
    const offered = events.filter(event => event.type === 'syntax_native_dispatch' && event.kind === 'source')
      .flatMap(event => (event.payload.sources ?? []).map(source => ({ event, source })))
      .find(({ source }) => source.hint?.path === path && source.text.includes(marker));
    assert.ok(offered, `${phase}: actual native SOURCE dispatch for ${path}`);
    const reply = events.find(event => event.type === 'syntax_native_reply' && event.kind === 'source'
      && event.payload.ticket === offered.event.payload.ticket);
    assert.ok(reply?.reply?.status === 'ok' && reply.reply.body.sources.some(source => source.key === offered.source.key),
      `${phase}: successful native SOURCE reply for ${path}`);
    assert.ok(semanticStyle(events, marker), `${phase}: actual generic STYLE for ${path}`);
  }
}

for (const output of ['truecolor', '256color']) test(`Follow Pi semantic roles: TSX, embedded JavaScript and C++ macro names use exact public Pi inks in ${output} and replay`,
  { timeout: 120000 }, async () => {
    const terminals = [];
    const create = (name, options = {}) => {
      const terminal = new PiTerminal(`follow-pi-semantic-${output}-${name}`, { mode: 'fullscreen', tidyUi: false, extensions: [fixture],
        dimensions: { columns: 120, rows: 100 }, extraEnv: { ...descriptor, PI_TRUE_COLOR: output === 'truecolor' ? '1' : '0',
          TIDY_UI_TEST_CARD_OBSERVE: '1', TIDY_UI_TEST_PALETTE_OBSERVE: '1', TIDY_UI_TEST_PALETTE_THEMES: '1',
          TIDY_UI_TEST_HIGHLIGHTING_LIMITS: '1', TIDY_UI_TEST_FOLLOW_PI_SOURCE_MEASURE: '1',
          TIDY_UI_TEST_SYNTAX_CONFIG: JSON.stringify({ syntaxTheme: { kind: 'pi' } }) }, ...options });
      terminals.push(terminal); return terminal;
    };
    const standalone = [
      'class Standalone {',
      '  propStandalone = 1;',
      '  read(input: string) { return this.propStandalone + input.trim().length; }',
      '}',
      'const FOLLOW_PI_STANDALONE_LOCAL = new Standalone().propStandalone;',
      'function render(field: { value: string }) { return <input title={field.value} />; }',
    ].join('\n');
    const embedded = [
      '<!doctype html>',
      '<html><body><script>',
      'class Base { declEmbedded = 1; }',
      'class Embedded extends Base {',
      '  read(input) { return super.propEmbedded + input.toUpperCase().length; }',
      '}',
      'const FOLLOW_PI_EMBEDDED_LOCAL = new Embedded().propEmbedded;',
      '</script></body></html>',
    ].join('\n');
    const macroDefinition = '#define FOLLOW_PI_MACRO_SCALE 3';
    const selectedRegions = [
      { marker: 'this', region: 'syntax-receiver', role: 'syntaxType' },
      { marker: 'propStandalone', region: 'syntax-member', role: 'toolOutput' },
      { marker: 'trim', region: 'syntax-call', role: 'syntaxFunction' },
      { marker: 'FOLLOW_PI_STANDALONE_LOCAL', region: 'syntax-variable', role: 'syntaxVariable' },
      { marker: 'value', region: 'syntax-member', role: 'toolOutput' },
      { marker: 'super', region: 'syntax-receiver', role: 'syntaxType' },
      { marker: 'declEmbedded', region: 'syntax-variable', role: 'syntaxVariable' },
      { marker: 'propEmbedded', region: 'syntax-member', role: 'toolOutput' },
      { marker: 'toUpperCase', region: 'syntax-call', role: 'syntaxFunction' },
      { marker: 'FOLLOW_PI_EMBEDDED_LOCAL', region: 'syntax-variable', role: 'syntaxVariable' },
      { marker: 'FOLLOW_PI_MACRO_SCALE', region: 'syntax-macro-name', role: 'toolOutput' },
    ];
    const markers = selectedRegions.map(({ marker }) => marker);
    const assertReady = async (terminal, sample, phase) => {
      assert.ok(await semanticPhaseReady(() => sample, () => terminal.events(), markers, 'pi'), `${phase}: all actual SOURCE/STYLE replies`);
    };
    const assertSemanticPaint = (terminal, dump) => {
      const roleNames = ['syntaxPunctuation', 'toolOutput', 'syntaxVariable', 'syntaxType', 'syntaxFunction'];
      const inks = new Map(roleNames.map(role => [role, publicInk(dump, role)]));
      const mode = output === 'truecolor' ? 3 << 24 : 2 << 24;
      assert.ok(roleNames.every(role => inks.get(role).fgMode === mode), 'the actual Pi theme emits the requested terminal mode');
      assert.equal(new Set(roleNames.map(role => `${inks.get(role).fgMode}:${inks.get(role).fg}`)).size, roleNames.length,
        'custom public theme distinguishes punctuation, output, variable, type and function roles');
      for (const { marker, region, role } of selectedRegions) {
        const resolved = semanticStyle(terminal.events(), marker);
        assert.ok(resolved, `actual native STYLE for ${marker}`);
        assert.equal(resolved.expression.foreground.kind, 'binding', `${marker} uses its semantic binding`);
        assert.equal(SEMANTIC_REGIONS[resolved.expression.foreground.slot], region, `${marker} selects ${region}`);
        const expected = inks.get(role), painted = spans(dump, marker);
        assert.ok(painted.every(({ cells }) => cells.every(cell => cell.fg === expected.fg && cell.fgMode === expected.fgMode)),
          `${marker} physical cells use the selected public Pi ${role} ink`);
      }
      // The name shares the plain row ink. Its neighbors must prove that this very definition was painted.
      const definitions = spans(dump, macroDefinition), neutral = inks.get('toolOutput');
      for (const [token, role] of [['#define', 'syntaxKeyword'], ['3', 'syntaxNumber']]) {
        const expected = publicInk(dump, role), start = macroDefinition.indexOf(token);
        assert.equal(expected.fgMode, mode, `${role} uses ${output}`);
        assert.notEqual(expected.fg, neutral.fg, `${role} differs from toolOutput in ${output}`);
        for (const { cells } of definitions) {
          const painted = cells.slice(start, start + token.length);
          assert.equal(painted.length, token.length, `${token} has every physical cell`);
          assert.ok(painted.every(cell => cell.fgMode === mode && cell.fg === expected.fg),
            `${token} in ${macroDefinition} uses public Pi ${role} ink`);
        }
      }
      // The standalone TSX fixture supplies the punctuation witness; the embedded HTML case checks nested JavaScript names and calls.
      for (const marker of ['propStandalone']) {
        const expected = inks.get('syntaxPunctuation');
        const dots = spans(dump, marker).filter(({ y, x }) => dump.screen[y][x - 1] === '.');
        assert.ok(dots.length > 0, `${marker} has a physical accessor punctuation cell`);
        const mismatches = dots.filter(({ y, x }) => dump.cells[y][x - 1].fg !== expected.fg || dump.cells[y][x - 1].fgMode !== expected.fgMode)
          .map(({ y, x }) => ({ text: dump.screen[y].slice(x - 2, x + marker.length + 2), actualFg: dump.cells[y][x - 1].fg,
            actualMode: dump.cells[y][x - 1].fgMode, expectedFg: expected.fg, expectedMode: expected.fgMode }));
        assert.deepEqual(mismatches, [], `${marker} accessor uses public Pi syntaxPunctuation`);
      }
    };
    try {
      const live = create('live'); await live.ready(); await syntaxReady(live);
      writeFileSync(join(live.output, 'highlighting-limits.json'), JSON.stringify({ calls: [
        { name: 'write', arguments: { path: 'semantic-standalone.tsx', content: standalone } },
        { name: 'write', arguments: { path: 'semantic-embedded.html', content: embedded } },
        { name: 'write', arguments: { path: 'semantic-macro.cpp', content: `${macroDefinition}\n` } }
      ] }));
      await live.run('highlighting-limits-write');
      const baseline = await captureThenRenderDiagnostics(live, 'semantic-pi-baseline');
      await assertReady(live, baseline.sample, 'live baseline');
      assertFileSourceWitnesses(live, 'live cold files');
      assertMeasuredFileWitnesses(baseline.sample, 'live cold measurement');
      const liveSessionBytes = readFileSync(baseline.session), liveTraffic = traffic(live);
      const liveRecords = persisted(baseline), liveCards = body(baseline), liveMeasurements = sourceMeasurements(baseline.sample);
      await live.command('/tidy-ui-palette-theme semantic-roles');
      const selected = await captureThenRenderDiagnostics(live, 'semantic-pi-custom');
      await assertReady(live, selected.sample, 'live custom theme'); assertSemanticPaint(live, selected);
      assert.deepEqual(traffic(live), liveTraffic, 'live recoloring adds no provider or tool traffic');
      assert.deepEqual(persisted(selected), liveRecords, 'live recoloring preserves persisted records');
      assert.deepEqual(body(selected), liveCards, 'live recoloring preserves card text');
      assert.ok(readFileSync(baseline.session).equals(liveSessionBytes), 'the original live session bytes remain unchanged');
      assert.ok(readFileSync(selected.session).equals(liveSessionBytes), 'the recolored live snapshot has the original session bytes');
      assert.deepEqual(sourceMeasurements(selected.sample), liveMeasurements, 'live recoloring performs no additional source measurement');
      assert.equal(selected.sample.counts.sourceRequests, baseline.sample.counts.sourceRequests, 'recoloring reuses actual source requests');
      assert.equal(selected.sample.counts.styleRequests, baseline.sample.counts.styleRequests, 'recoloring reuses generic STYLE results');
      assert.ok(selected.sample.localWork.paletteSamples > baseline.sample.localWork.paletteSamples, 'the changed public theme is sampled');
      const session = baseline.session, workspace = live.work;
      await finish(live);
      const liveJournalAfterShutdown = postShutdownJournal(live);
      assert.deepEqual(liveJournalAfterShutdown.traffic, liveTraffic, 'live recoloring remains traffic-free through shutdown');
      assert.equal(liveJournalAfterShutdown.providerErrorCount, 0, 'live journal has zero provider_error records after shutdown');
      assert.ok(readFileSync(session).equals(liveSessionBytes), 'live shutdown preserves the original session bytes');

      const replay = create('replay', { session, workspace }); await replay.ready(); await syntaxReady(replay);
      const replayBaseline = await captureThenRenderDiagnostics(replay, 'semantic-replay-baseline');
      await assertReady(replay, replayBaseline.sample, 'replay baseline');
      assertFileSourceWitnesses(replay, 'replay cold files');
      assertMeasuredFileWitnesses(replayBaseline.sample, 'replay cold measurement');
      const replaySessionBytes = readFileSync(replayBaseline.session), replayTraffic = traffic(replay);
      const replayRecords = persisted(replayBaseline), replayCards = body(replayBaseline);
      const replayMeasurements = sourceMeasurements(replayBaseline.sample);
      assert.ok(replaySessionBytes.equals(liveSessionBytes), 'replay starts from the original live session bytes');
      await replay.command('/tidy-ui-palette-theme semantic-roles');
      const replayed = await captureThenRenderDiagnostics(replay, 'semantic-replay-custom');
      await assertReady(replay, replayed.sample, 'replay custom theme'); assertSemanticPaint(replay, replayed);
      assert.deepEqual(traffic(replay), replayTraffic, 'replay recoloring adds no provider or tool traffic');
      assert.deepEqual(persisted(replayed), replayRecords, 'replay recoloring preserves persisted records');
      assert.deepEqual(body(replayed), replayCards, 'replay recoloring preserves card text');
      assert.deepEqual(sourceMeasurements(replayed.sample), replayMeasurements, 'replay recoloring performs no additional source measurement');
      assert.equal(replayed.sample.counts.sourceRequests, replayBaseline.sample.counts.sourceRequests, 'replay recolor requests no new source');
      assert.equal(replayed.sample.counts.styleRequests, replayBaseline.sample.counts.styleRequests, 'replay recolor requests no new styles');
      assert.deepEqual(body(replayed), liveCards, 'replay preserves the original live card text');
      assert.deepEqual(persisted(replayed), liveRecords, 'replay preserves the original live persisted records');
      assert.ok(readFileSync(replayed.session).equals(liveSessionBytes), 'replay preserves the original live session bytes');
      assert.ok(readFileSync(session).equals(liveSessionBytes), 'replay does not mutate the source session');
      await finish(replay);
      const replayJournalAfterShutdown = postShutdownJournal(replay);
      assert.deepEqual(replayJournalAfterShutdown.traffic, replayTraffic, 'saved replay adds no provider/tool activity through shutdown');
      assert.equal(replayJournalAfterShutdown.traffic.length, 0, 'saved replay has zero provider/tool activity through shutdown');
      assert.equal(replayJournalAfterShutdown.providerErrorCount, 0, 'saved replay has zero provider_error records after shutdown');
      assert.ok(readFileSync(replayed.session).equals(liveSessionBytes), 'replay shutdown preserves the original session bytes');
      console.log(JSON.stringify({ followPiSemanticPhysical: { output, sourceRequests: selected.sample.counts.sourceRequests,
        styleRequests: selected.sample.counts.styleRequests, paletteSamples: selected.sample.localWork.paletteSamples, replayTraffic: 0 } }));
    } finally { await closeTerminals(terminals); }
  });
