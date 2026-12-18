import '../../../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loadCatalogue } from '../../../../../fixtures/tool-adapters/aft/read/catalogue.ts';
import { PiTerminal } from '../../../../../fixtures/terminal/terminal-harness.mjs';
import { closeTerminals } from '../../../../../fixtures/terminal/terminal-cleanup.mjs';
import { prepareSyntaxNative, captureThenRenderDiagnostics, finish, persisted, syntaxReady, traffic, work } from '../../../../../fixtures/syntax/syntax-cli-support.mjs';
import { semanticStyle } from '../../../../../fixtures/syntax/syntax-observation.mjs';

const { fixture, descriptor } = await prepareSyntaxNative();
const aftReadFixture = resolve('tests/fixtures/tool-adapters/aft/read-driver.ts');
const file = 'aft-saved.md';
const captured = JSON.parse(readFileSync(resolve('tests/fixtures/tool-adapters/aft/read-result.json'), 'utf8'));
const heading = '## SAVED_AFT_HEADING';
const visible = 'Returned source ends here.';
const hidden = 'NOT_RETURNED';
const source = captured.input;
const changed = 'AFT_READ_CHANGED_ON_DISK\n';
const arguments_ = { path: file, startLine: '2', endLine: '8', offset: 4, limit: '7' };
const savedResult = captured.result;
const catalogue = loadCatalogue();

function capturedReads(ids) {
  return ids.map(id => {
    const row = catalogue.contracts.get(id);
    assert.ok(row?.result, `missing captured ${id}`);
    const source = Object.values(row.seed.files)[0];
    assert.equal(typeof source, 'string', `${id} uses a literal fixture seed`);
    return { args: row.args, source, result: row.result };
  });
}

const readCalls = rows => rows.map(({ args }) => ({ name: 'read', arguments: args }));
const expectedResults = rows => rows.map(({ result: { content, details } }) => ({ content, details, isError: false }));

function assertSavedReads(branch, rows) {
  const records = persisted({ branch });
  assert.deepEqual(records.filter(record => record.name), readCalls(rows), 'persisted tool arguments match the captured calls');
  assert.deepEqual(records.filter(record => record.role === 'toolResult'), expectedResults(rows).map(result => ({
    role: 'toolResult', toolName: 'read', ...result,
  })), 'persisted content and details match the captured results');
}

function sessionRecords(bytes) {
  return bytes.toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
}

function seedReadFiles(terminal, rows) {
  for (const { args, source } of rows) {
    mkdirSync(join(terminal.work, args.path.split('/')[0]), { recursive: true });
    writeFileSync(join(terminal.work, args.path), source);
  }
}

function runReads(terminal, rows) {
  writeFileSync(join(terminal.output, 'highlighting-limits.json'), JSON.stringify({ calls: readCalls(rows) }));
  return terminal.run('highlighting-limits-read');
}

function createAftTerminal(terminals, name, mode, options = {}) {
  const terminal = new PiTerminal(name, { mode, ...options,
    extensions: [fixture, aftReadFixture],
    extraEnv: { ...descriptor, TIDY_UI_TEST_PALETTE_OBSERVE: '1',
      TIDY_UI_TEST_SYNTAX_CONFIG: JSON.stringify({ syntaxTheme: { kind: 'pi' } }) } });
  terminals.push(terminal);
  return terminal;
}

const mixedReads = capturedReads(['D-full', 'H-span']);
const emptyReads = capturedReads(['D-empty', 'H-empty']);
const blankReads = capturedReads(['D-blank', 'H-blank']);

function roleRgb(dump, role) {
  const match = dump.summaryStyles[role].match(/\x1b\[38;2;(\d+);(\d+);(\d+)m/u);
  assert.ok(match, `the public truecolor theme supplies ${role}`);
  return Number(match[1]) * 65536 + Number(match[2]) * 256 + Number(match[3]);
}

function assertPhysicalInk(dump, styles, y, text, role) {
  const x = dump.screen[y].indexOf(text);
  assert.ok(x >= 0, `physical row contains ${text}`);
  const cells = dump.cells[y].slice(x, x + text.length);
  assert.equal(cells.map(cell => cell.text).join(''), text);
  const color = roleRgb(styles, role);
  assert.ok(cells.every(cell => cell.fg === color), `${text} physically uses ${role}`);
}

function sourceAndMeasurementWork(sample) {
  const snapshot = work(sample);
  return {
    sourceRequests: snapshot.sourceRequests,
    styleRequests: snapshot.styleRequests,
    sourceSegments: snapshot.localWork.sourceSegments,
    sourceSegmentUnits: snapshot.localWork.sourceSegmentUnits,
  };
}

function assertExpansionWork(before, after, scope) {
  const added = Object.fromEntries(Object.keys(after).map(key => [key, after[key] - before[key]]));
  assert.ok(added.sourceRequests > 0, `${scope}: expansion dispatches new SOURCE work`);
  assert.ok(added.sourceSegments > 0 && added.sourceSegmentUnits > 0,
    `${scope}: expansion measures saved source (segments=${added.sourceSegments}, units=${added.sourceSegmentUnits})`);
  return added;
}

function assertCompact(dump) {
  const text = dump.screen.join('\n');
  assert.ok(text.includes(file), 'the compact read path remains visible');
  for (const marker of [heading, 'SOURCE_LITERAL', visible, hidden, changed.trim()])
    assert.ok(!text.includes(marker), `the collapsed card does not expose ${marker}`);
  assert.doesNotMatch(text, /unavailable/iu);
}

function assertExpanded(dump, terminal) {
  const replies = terminal.events().filter(event => event.type === 'syntax_native_reply' && (event.kind === 'source' || event.kind === 'style'));
  for (const { kind, reply } of replies) assert.equal(reply.status, 'ok',
    `semantic ${kind} precondition failed: ${reply.error?.code ?? 'unknown'} / ${reply.error?.execution ?? 'unknown'}`);
  for (const kind of ['source', 'style']) assert.ok(replies.some(event => event.kind === kind),
    `a successful ${kind} reply must precede physical semantic-color acceptance`);
  const text = dump.screen.join('\n');
  assert.ok(text.includes(`→ Read ${file}`), 'the owned read card is expanded');
  assert.doesNotMatch(text, /unavailable/iu);
  assert.ok(text.includes(heading), 'the original Markdown heading is visible without its producer prefix');
  assert.ok(text.includes('1: SOURCE_LITERAL'), 'a literal source line-number-like prefix remains unchanged');
  assert.ok(text.includes(visible), 'the last returned source row is visible');
  assert.ok(!text.includes(hidden), 'the row outside the saved range is never reconstructed');
  assert.ok(!text.includes(changed.trim()), 'the renderer does not reread the overwritten file');

  const headingRows = dump.screen.filter(row => row.includes(heading));
  assert.equal(headingRows.length, 1);
  assert.match(headingRows[0], /┃\s+2\s+## SAVED_AFT_HEADING/u, 'the public mdHeading source starts at the saved result coordinate');
  assert.doesNotMatch(headingRows[0], /2:\s+## SAVED_AFT_HEADING/u, 'the producer line prefix is not a second gutter');
  assert.ok(dump.screen.some(row => /┃\s+3\s+/u.test(row)), 'the saved blank source row retains gutter coordinate 3');
  assert.ok(dump.screen.some(row => row.includes(visible) && /┃\s+8\s+Returned source ends here\./u.test(row)),
    'the final returned source row retains gutter coordinate 8');

  const literalRows = dump.screen.filter(row => row.includes('1: SOURCE_LITERAL'));
  assert.equal(literalRows.length, 1);
  assert.match(literalRows[0], /┃\s+4\s+1: SOURCE_LITERAL_AFT/u, 'the literal source prefix follows one gutter at returned line 4');
  assert.doesNotMatch(literalRows[0], /4:\s+1: SOURCE_LITERAL_AFT/u, 'the producer prefix is removed exactly once');

  const headingX = headingRows[0].indexOf('SAVED_AFT_HEADING');
  const headingY = dump.screen.indexOf(headingRows[0]);
  assert.equal(dump.cells[headingY][headingX].fg, roleRgb(dump, 'mdHeading'), 'the physical heading uses the public Pi mdHeading role');
}

function assertCapturedRead(terminal) {
  const calls = terminal.events().filter(event => event.type === 'call');
  assert.deepEqual(calls.map(({ name, input }) => ({ name, input })), [{ name: 'read', input: arguments_ }]);
  const results = terminal.events().filter(event => event.type === 'result');
  assert.equal(results.length, 1);
  assert.deepEqual({ name: results[0].name, content: results[0].content, details: results[0].details, isError: results[0].isError },
    { name: 'read', ...savedResult, isError: false }, 'the saved result is the exact AFT 0.63.5-shaped envelope');
  const diskReads = terminal.events().filter(event => event.type === 'aft_read_fixture_disk_read');
  assert.equal(diskReads.length, 1, 'the fixture performs one disk read in tool execution');
  assert.deepEqual(diskReads[0], { type: 'aft_read_fixture_disk_read', path: file, input: arguments_ });
}

for (const mode of ['fullscreen', 'regular']) test(`captured AFT read: ${mode} saved range, Follow Pi paint, collapse/reopen and replay`,
  { timeout: 180000 }, async () => {
    const terminals = [];
    const create = (name, options) => createAftTerminal(terminals, `aft-read-cards-${mode}-${name}`, mode, options);

    try {
      const live = create('live');
      writeFileSync(join(live.work, file), source);
      writeFileSync(join(live.output, 'highlighting-limits.json'), JSON.stringify({
        calls: [{ name: 'read', arguments: arguments_ }],
      }));
      await live.ready();
      const piTheme = await syntaxReady(live);
      assert.equal(piTheme.client.effective.id, 'pi', 'the real helper uses Follow Pi');
      await live.run('highlighting-limits-read');

      const compact = await captureThenRenderDiagnostics(live, 'aft-read-compact');
      assertCompact(compact);
      assert.equal(compact.sample.counts.sourceRequests, 0, 'collapsed reads dispatch no native SOURCE work');
      assert.equal(compact.sample.counts.styleRequests, 0, 'collapsed reads dispatch no native STYLE work');
      assert.equal(compact.sample.counts.piCaptures, 0, 'collapsed reads do not invoke Pi classification');
      assert.equal(compact.sample.localWork.sourceSegments, 0, 'collapsed reads do not prepare saved source rows');
      assertCapturedRead(live);

      const session = compact.session;
      const savedSession = readFileSync(session);
      const originalTraffic = traffic(live);
      writeFileSync(join(live.work, file), changed);

      live.send('\x0f');
      const expanded = await captureThenRenderDiagnostics(live, 'aft-read-expanded');
      assertExpanded(expanded, live);
      assert.ok(expanded.sample.localWork.sourceSegments > 0, 'expansion measures the returned Markdown source');
      assert.ok(expanded.sample.counts.sourceRequests > 0, 'expansion sends SOURCE to the prepared real Occipital helper');
      assert.ok(expanded.sample.counts.styleRequests > 0, 'the helper resolves semantic styles for the expanded Markdown');
      assert.equal(expanded.sample.counts.piCaptures, 0, 'Follow Pi uses the actual helper result, not Pi classifier fallback');
      const baseline = sourceAndMeasurementWork(expanded.sample);

      const warm = await live.captureSettled('aft-read-warm');
      assert.deepEqual(sourceAndMeasurementWork(warm.sample), baseline, 'warm expanded rows issue no SOURCE or STYLE request or repeat measurement');
      assertExpanded({ ...expanded, ...warm }, live);

      await live.resize(80);
      const resized = await captureThenRenderDiagnostics(live, 'aft-read-width-80');
      assertExpanded(resized, live);
      assert.deepEqual(sourceAndMeasurementWork(resized.sample), baseline, 'a width-only change issues no new SOURCE or STYLE request or repeat measurement');

      for (let cycle = 1; cycle <= 2; cycle++) {
        live.send('\x0f');
        const closed = await captureThenRenderDiagnostics(live, `aft-read-closed-${cycle}`);
        assertCompact(closed);
        live.send('\x0f');
        const reopened = await captureThenRenderDiagnostics(live, `aft-read-reopened-${cycle}`);
        assertExpanded(reopened, live);
      }
      assertCapturedRead(live);
      assert.deepEqual(traffic(live), originalTraffic, 'rendering and repeated expansion add no model/tool traffic');
      assert.deepEqual(readFileSync(session), savedSession, 'card interactions leave the saved session byte-identical');
      assert.equal(readFileSync(join(live.work, file), 'utf8'), changed);
      await finish(live);

      const replay = create('replay', { session, workspace: live.work });
      await replay.ready();
      const replayTheme = await syntaxReady(replay);
      assert.equal(replayTheme.client.effective.id, 'pi', 'same-session replay keeps Follow Pi active');
      const replayCompact = await captureThenRenderDiagnostics(replay, 'aft-read-replay-compact');
      assertCompact(replayCompact);
      replay.send('\x0f');
      const replayExpanded = await captureThenRenderDiagnostics(replay, 'aft-read-replay-expanded');
      assertExpanded(replayExpanded, replay);

      replay.send('\x0f');
      await replay.appearance(false);
      replay.send('\x0f');
      await replay.settle();
      const stock = await replay.captureCompleteScreen('aft-read-appearance-off', {});
      const stockText = stock.screen.join('\n');
      assert.ok(stockText.includes(`AFT FOREIGN READ ${file}`), 'Appearance Off preserves the foreign public renderCall');
      assert.ok(stockText.includes('2: ## SAVED_AFT_HEADING'), 'Pi presentation retains the producer-decorated raw result');
      assert.ok(stockText.includes('4: 1: SOURCE_LITERAL_AFT'), 'Pi presentation retains literal source text after the producer prefix');
      assert.ok(!stockText.includes(`→ Read ${file}`), 'Appearance Off selects Pi presentation rather than our card');
      assert.doesNotMatch(stockText, /unavailable/iu);
      const replayEvents = replay.events();
      assert.equal(replayEvents.filter(event => event.type === 'aft_read_fixture_disk_read').length, 0,
        'replay and Appearance Off never invoke the fixture filesystem read');
      assert.equal(replayEvents.filter(event => ['call', 'result', 'model_context', 'provider_error'].includes(event.type)).length, 0,
        'replay and Appearance Off produce no tool traffic, model requests, or provider errors');
      assert.deepEqual(readFileSync(session), savedSession, 'replay and Appearance Off leave the source session byte-identical');
      assert.equal(readFileSync(join(replay.work, file), 'utf8'), changed);
      await finish(replay);
    } finally {
      await closeTerminals(terminals);
    }
  });
for (const mode of ['fullscreen', 'regular']) test(`captured AFT 0.73.3 default and Hashline reads: ${mode} mixed history, source work and replay`,
  { timeout: 180000 }, async t => {
    const terminals = [];
    const create = (name, options) => createAftTerminal(terminals, `aft-read-mixed-${mode}-${name}`, mode, options);
    const assertRecorded = count => {
      const rows = mixedReads.slice(0, count), calls = readCalls(rows);
      const events = live.events();
      assert.deepEqual(events.filter(event => event.type === 'call').map(({ name, input }) => ({ name, arguments: input })), calls);
      assert.deepEqual(events.filter(event => event.type === 'result').map(({ name, content, details, isError }) => ({ name, content, details, isError })),
        expectedResults(rows).map(result => ({ name: 'read', ...result })));
      assert.deepEqual(events.filter(event => event.type === 'aft_read_fixture_disk_read'), calls.map(({ arguments: input }) => ({
        type: 'aft_read_fixture_disk_read', path: input.path, input,
      })));
    };
    const assertCompactCase = (dump, row) => {
      const text = dump.screen.join('\n');
      assert.ok(text.includes(row.args.path), `compact ${row.args.path} remains visible`);
      assert.ok(!text.includes('const value = 1;') && !text.includes('foo();'), 'collapsed reads expose no saved source body');
      assert.doesNotMatch(text, /unavailable/iu);
    };
    const assertExpandedScreen = (dump, styles, index, changed) => {
      const path = mixedReads[index].args.path, text = dump.screen.join('\n');
      const title = dump.screen.findIndex(line => line.includes(`→ Read ${path}`));
      assert.ok(title >= 0, `the owned ${path} card is visible`);
      assert.ok(!text.includes(changed), 'the physical rows still show saved source after replacing the file');
      if (index === 0) {
        const y = dump.screen.findIndex(line => line.includes('const value = 1;'));
        assert.ok(y > title, 'default AFT source is visible below its title');
        assert.match(dump.screen[y], /┃\s+2\s+const value = 1;/u, 'default result uses its saved line coordinate once');
        assertPhysicalInk(dump, styles, y, 'const', 'syntaxKeyword');
      } else {
        const y = dump.screen.findIndex((line, i) => i > title && line.includes('foo();'));
        assert.ok(y > title, 'the Hashline excerpt is visible below its own title');
        const stripe = dump.screen[y].indexOf('┃');
        assert.ok(stripe >= 0, 'the Hashline rows have a physical frame');
        assert.deepEqual(dump.screen.slice(y, y + 3).map(line => line.slice(stripe).trimEnd()),
          ['┃  3   foo();', '┃  4     bar();', '┃  5'],
          'physical rows retain one gutter, two literal spaces, a four-column tab and the last blank row');
        assertPhysicalInk(dump, styles, y, 'foo', 'syntaxFunction');
        assertPhysicalInk(dump, styles, y + 1, 'bar', 'syntaxFunction');
        assert.ok(!text.includes('/project/case-H-span/source.ts#4832'), 'the raw Hashline header never reaches owned cells');
      }
    };

    const assertExpandedCase = (dump, index, changed) => {
      const path = mixedReads[index].args.path;
      const card = dump.tools.find(tool => tool.name === 'read' && tool.args?.path === path);
      assert.ok(card?.expanded, `${path} is individually expanded`);
      assert.equal(card.structuredContent, undefined, 'Pi receives the saved content and details only');
      const cardText = card.lines.map(stripVTControlCharacters).join('\n');
      assert.doesNotMatch(cardText, /unavailable/iu);
      if (index === 0) {
        assert.ok(cardText.includes('#!/usr/bin/env node'));
        assert.match(cardText, /┃\s+6\s+5: inner/u, 'an inner numeric prefix remains source at returned line 6');
      } else {
        assert.doesNotMatch(cardText, /#!\/usr\/bin\/env node|const value = 1;/u,
          'the Hashline range contains no reconstructed rows from outside its saved extent');
      }
      assertExpandedScreen(dump, dump, index, changed);
    };

    const assertNativeExcerpt = (terminal, index, since) => {
      const row = mixedReads[index], path = row.args.path;
      const events = terminal.events();
      const expectedSource = index === 0 ? row.source.replace(/\n$/u, '') : '  foo();\n\tbar();\n';
      const replies = events.slice(since).filter(event => event.type === 'syntax_native_reply' && event.kind === 'source'
        && event.payload.sources?.some(source => source.hint?.path === path));
      assert.ok(replies.length > 0, `${path}: this expansion has a real SOURCE reply`);
      for (const { payload, reply } of replies) {
        assert.equal(reply.status, 'ok', `${path}: SOURCE reply succeeds`);
        assert.deepEqual(payload.sources.filter(source => source.hint?.path === path).map(source => source.text), [expectedSource],
          `${path}: the helper receives the exact saved excerpt, including the raw source tab and blank row`);
      }
      const marker = index === 0 ? 'const value' : 'bar();';
      const accepted = semanticStyle(events.filter(event => event.kind !== 'source' || replies.includes(event)), marker);
      assert.ok(accepted && replies.includes(accepted.sourceEvent), `${path}: an accepted STYLE matches this excerpt's SOURCE scopes`);
    };

    let live, session, savedSession;
    try {
      live = create('live');
      seedReadFiles(live, mixedReads);
      await live.ready();
      const piTheme = await syntaxReady(live);
      assert.equal(piTheme.client.effective.id, 'pi', 'the real helper uses Follow Pi');

      let previousCollapsed;
      for (let index = 0; index < mixedReads.length; index++) {
        const row = mixedReads[index], path = row.args.path;
        await runReads(live, [row]);
        const compact = await captureThenRenderDiagnostics(live, `aft-mixed-${index}-compact`);
        assertCompactCase(compact, row);
        const compactWork = sourceAndMeasurementWork(compact.sample);
        if (index === 0) {
          assert.equal(compactWork.sourceRequests, 0, 'collapsed default read dispatches no SOURCE work');
          assert.equal(compactWork.styleRequests, 0, 'collapsed default read dispatches no STYLE work');
          assert.equal(compactWork.sourceSegments, 0, 'collapsed default read measures no source rows');
        } else assert.deepEqual(compactWork, previousCollapsed, 'the new collapsed Hashline result adds no source or measurement work');
        assertRecorded(index + 1);

        session = compact.session;
        const savedAtCall = readFileSync(session);
        const trafficAtCall = traffic(live);
        const changed = `AFT_${index}_CHANGED_ON_DISK\n`;
        writeFileSync(join(live.work, path), changed);
        const eventBaseline = live.events().length;
        let expanded;
        let measurementScope = path;
        if (index === 1 && mode === 'fullscreen') {
          const summary = compact.screen.findIndex(screenRow => screenRow.includes(path));
          assert.ok(summary >= 0, 'fullscreen Hashline compact row is visible for the public click');
          live.send(`\x1b[<0;8;${summary + 1}M\x1b[<0;8;${summary + 1}m`);
          expanded = await captureThenRenderDiagnostics(live, 'aft-mixed-hashline-click-expanded');
          const defaultPath = mixedReads[0].args.path;
          for (const dump of [compact, expanded]) {
            const other = dump.tools.find(tool => tool.name === 'read' && tool.args?.path === defaultPath);
            assert.equal(other?.expanded, false, 'the default card stays collapsed across the individual Hashline click');
            assert.ok(!dump.screen.some(line => line.includes('const value = 1;')), 'the click does not display the default source');
          }
        } else {
          live.send('\x0f');
          expanded = await captureThenRenderDiagnostics(live, `aft-mixed-${index}-expanded`);
          if (index === 1) {
            assertExpandedCase(expanded, 0, 'AFT_0_CHANGED_ON_DISK');
            measurementScope = 'mixed cards (Ctrl+O)';
          }
        }
        assertExpandedCase(expanded, index, changed.trim());
        assertNativeExcerpt(live, index, eventBaseline);
        const baseline = sourceAndMeasurementWork(expanded.sample);
        const added = assertExpansionWork(compactWork, baseline, measurementScope);
        if (index === 0) assert.ok(added.styleRequests > 0, 'the first expansion resolves styles with the real helper');
        assert.equal(expanded.sample.counts.piCaptures, 0, 'Follow Pi uses helper output rather than Pi fallback');

        const warm = await live.captureSettled(`aft-mixed-${index}-warm`);
        assert.deepEqual(sourceAndMeasurementWork(warm.sample), baseline, 'warm frames add no SOURCE, STYLE or measurement work');
        assertExpandedScreen(warm, expanded, index, changed.trim());
        const width = index === 0 ? 80 : 100;
        await live.resize(width);
        const resized = await captureThenRenderDiagnostics(live, `aft-mixed-${index}-width-${width}`);
        assertExpandedCase(resized, index, changed.trim());
        assert.deepEqual(sourceAndMeasurementWork(resized.sample), baseline, 'width-only changes reuse source, style and measured glyphs');
        t.diagnostic(JSON.stringify({ path, measurementScope, compact: compactWork, expansionDelta: added,
          warm: sourceAndMeasurementWork(warm.sample), resized: sourceAndMeasurementWork(resized.sample) }));

        if (index === 1 && mode === 'fullscreen') {
          const title = resized.screen.findIndex(screenRow => screenRow.includes(`→ Read ${path}`));
          assert.ok(title >= 0, 'the expanded Hashline title is visible for collapse');
          live.send(`\x1b[<0;8;${title + 1}M\x1b[<0;8;${title + 1}m`);
        } else live.send('\x0f');
        const closed = await captureThenRenderDiagnostics(live, `aft-mixed-${index}-collapsed`);
        assertCompactCase(closed, row);
        previousCollapsed = sourceAndMeasurementWork(closed.sample);

        if (index === 1) for (let cycle = 1; cycle <= 2; cycle++) {
          live.send('\x0f');
          const reopened = await captureThenRenderDiagnostics(live, `aft-mixed-hashline-reopened-${cycle}`);
          assertExpandedCase(reopened, index, changed.trim());
          if (cycle < 2) {
            live.send('\x0f');
            assertCompactCase(await captureThenRenderDiagnostics(live, `aft-mixed-hashline-closed-${cycle}`), row);
          }
        }
        assert.deepEqual(readFileSync(session), savedAtCall, 'UI interactions leave the session byte-identical');
        assert.deepEqual(traffic(live), trafficAtCall, 'UI interactions add no model or tool traffic');
        assert.equal(readFileSync(join(live.work, path), 'utf8'), changed);
      }

      assertRecorded(mixedReads.length);
      savedSession = readFileSync(session);
      assertSavedReads(sessionRecords(savedSession), mixedReads);
      await finish(live);

      const replay = create('replay', { session, workspace: live.work });
      await replay.ready();
      const replayTheme = await syntaxReady(replay);
      assert.equal(replayTheme.client.effective.id, 'pi', 'same-session replay keeps Follow Pi active');
      const replayCompact = await captureThenRenderDiagnostics(replay, 'aft-mixed-replay-compact');
      assertCompactCase(replayCompact, mixedReads[1]);
      assertSavedReads(replayCompact.branch, mixedReads);
      const replayEvents = replay.events().length;
      const replayCompactWork = sourceAndMeasurementWork(replayCompact.sample);
      assert.deepEqual(replayCompactWork, { sourceRequests: 0, styleRequests: 0, sourceSegments: 0, sourceSegmentUnits: 0 });
      replay.send('\x0f');
      const replayExpanded = await captureThenRenderDiagnostics(replay, 'aft-mixed-replay-expanded');
      for (const index of [0, 1]) {
        assertExpandedCase(replayExpanded, index, `AFT_${index}_CHANGED_ON_DISK`);
        assertNativeExcerpt(replay, index, replayEvents);
      }
      const replayAdded = assertExpansionWork(replayCompactWork, sourceAndMeasurementWork(replayExpanded.sample), 'mixed replay cards');
      assert.equal(replayExpanded.sample.counts.piCaptures, 0);
      const replayWarm = await replay.captureSettled('aft-mixed-replay-warm');
      for (const index of [0, 1]) assertExpandedScreen(replayWarm, replayExpanded, index, `AFT_${index}_CHANGED_ON_DISK`);
      assert.deepEqual(sourceAndMeasurementWork(replayWarm.sample), sourceAndMeasurementWork(replayExpanded.sample));
      t.diagnostic(JSON.stringify({ measurementScope: 'mixed replay cards', replayCompact: replayCompactWork, replayExpansionDelta: replayAdded,
        replayWarm: sourceAndMeasurementWork(replayWarm.sample) }));
      assert.equal(replay.events().filter(event => event.type === 'aft_read_fixture_disk_read').length, 0,
        'same-session replay never invokes the fixture filesystem read');
      assert.equal(traffic(replay).filter(event => event.type === 'call' || event.type === 'result' || event.type === 'model_context').length, 0,
        'same-session replay executes no tools or model requests');

      replay.send('\x0f');
      await replay.appearance(false);
      replay.send('\x0f');
      await replay.settle();
      const stock = await replay.captureCompleteScreen('aft-mixed-replay-stock', {});
      const stockText = stock.screen.join('\n');
      assert.ok(stockText.includes('AFT FOREIGN READ case-H-span/source.ts'), 'Appearance Off preserves the foreign public renderCall');
      assert.ok(stockText.includes('[/project/case-H-span/source.ts#4832]'),
        `Pi keeps the raw Hashline header; stock rows: ${JSON.stringify(stock.screen.filter(screenRow => /AFT FOREIGN READ|case-H-span|foo\(\)|bar\(\)/u.test(screenRow)))}`);
      assert.ok(stockText.includes('3:  foo();'), 'Pi keeps the producer-numbered Hashline source');
      assert.ok(!stockText.includes('→ Read case-H-span/source.ts'), 'Appearance Off selects Pi presentation');
      assert.deepEqual(readFileSync(session), savedSession, 'replay leaves the mixed-format session byte-identical');
      assert.equal(readFileSync(join(replay.work, 'case-H-span/source.ts'), 'utf8'), 'AFT_1_CHANGED_ON_DISK\n');
      assert.deepEqual(traffic(replay), [], 'replay and Appearance Off add no model or tool traffic');
      await finish(replay);
    } finally {
      await closeTerminals(terminals);
    }
  });

for (const mode of ['fullscreen', 'regular']) test(`captured AFT 0.73.3: ${mode} empty files stay compact and real blank rows expand`,
  { timeout: 180000 }, async () => {
    const terminals = [];
    const create = (name, options) => createAftTerminal(terminals, `aft-read-empty-${mode}-${name}`, mode, options);
    const assertEmptySummaries = dump => {
      for (const { args: { path } } of emptyReads) {
        const card = dump.tools.find(tool => tool.name === 'read' && tool.args?.path === path);
        assert.ok(card, `${path} belongs to the saved read`);
        assert.equal(card.structuredContent, undefined, 'empty-file recognition uses only the saved result');
        const rows = dump.screen.flatMap((line, y) => line.includes(path) ? [y] : []);
        assert.equal(rows.length, 1, `${path} has just one physical summary row`);
        const [y] = rows;
        assert.ok(!dump.screen[y].includes('┃') && !dump.screen[y].includes('→ Read '), `${path} is not framed`);
        assertPhysicalInk(dump, dump, y, '[empty file]', 'muted');
      }
      assert.doesNotMatch(dump.screen.join('\n'), /\[\/project\/case-H-empty|AFT_EMPTY_CHANGED_ON_DISK/u);
    };
    const assertBlankRows = dump => {
      for (const { args: { path } } of blankReads) {
        const card = dump.tools.find(tool => tool.name === 'read' && tool.args?.path === path);
        assert.ok(card?.expanded, `${path} can expand`);
        assert.equal(card.structuredContent, undefined, 'blank-row recognition uses only the saved result');
        const lines = card.lines.map(stripVTControlCharacters);
        assert.deepEqual(lines.filter(line => /┃\s*\d/u.test(line)).map(line => line.trim()), ['┃  1'],
          `${path} displays exactly one numbered blank row and no extra row for the final LF`);
        const title = dump.screen.findIndex(line => line.includes(`→ Read ${path}`));
        assert.ok(title >= 0, `${path}: physical expanded title is visible`);
        assert.match(dump.screen[title + 2], /^\s*┃\s+1\s*$/u, `${path}: blank source row is visible in the PTY`);
      }
      assert.doesNotMatch(dump.screen.join('\n'), /\[\/project\/case-H-blank/u);
    };

    try {
      const live = create('live');
      const rows = [...emptyReads, ...blankReads];
      seedReadFiles(live, rows);
      await live.ready();
      await syntaxReady(live);
      await runReads(live, emptyReads);
      const empty = await captureThenRenderDiagnostics(live, 'aft-empty-compact');
      assertEmptySummaries(empty);
      const initial = { sourceRequests: 0, styleRequests: 0, sourceSegments: 0, sourceSegmentUnits: 0 };
      assert.deepEqual(sourceAndMeasurementWork(empty.sample), initial);

      if (mode === 'fullscreen') {
        const y = empty.screen.findIndex(line => line.includes(emptyReads[1].args.path));
        live.send(`\x1b[<0;8;${y + 1}M\x1b[<0;8;${y + 1}m`);
        const clicked = await captureThenRenderDiagnostics(live, 'aft-empty-click');
        assertEmptySummaries(clicked);
        assert.ok(clicked.tools.filter(tool => tool.name === 'read').every(tool => !tool.expanded), 'empty read click toggles no card');
      }
      live.send('\x0f');
      const toggled = await captureThenRenderDiagnostics(live, 'aft-empty-ctrl-o');
      assertEmptySummaries(toggled);
      assert.deepEqual(sourceAndMeasurementWork(toggled.sample), initial, 'even Ctrl+O cannot start empty-file SOURCE or STYLE work');
      assert.equal(toggled.sample.counts.piCaptures, 0, 'an empty file does not use Pi classification');
      live.send('\x0f');

      await runReads(live, blankReads);
      const allCompact = await captureThenRenderDiagnostics(live, 'aft-empty-and-blank-compact');
      assertEmptySummaries(allCompact);
      const session = allCompact.session, bytes = readFileSync(session), originalTraffic = traffic(live);
      assertSavedReads(sessionRecords(bytes), rows);
      for (const { args: { path } } of rows) writeFileSync(join(live.work, path), 'AFT_EMPTY_CHANGED_ON_DISK\n');

      live.send('\x0f');
      const expanded = await captureThenRenderDiagnostics(live, 'aft-blank-expanded');
      assertEmptySummaries(expanded);
      assertBlankRows(expanded);
      assert.deepEqual(traffic(live), originalTraffic, 'the live UI actions add no model/tool traffic');
      assert.deepEqual(readFileSync(session), bytes);
      await finish(live);

      const replay = create('replay', { session, workspace: live.work });
      await replay.ready();
      await syntaxReady(replay);
      replay.send('\x0f');
      const replayExpanded = await captureThenRenderDiagnostics(replay, 'aft-blank-replay-expanded');
      assertEmptySummaries(replayExpanded);
      assertBlankRows(replayExpanded);
      assertSavedReads(replayExpanded.branch, rows);
      assert.deepEqual(traffic(replay), [], 'replay adds no model/tool traffic');
      assert.equal(replay.events().filter(event => event.type === 'aft_read_fixture_disk_read').length, 0);
      await finish(replay);
      assert.deepEqual(readFileSync(session), bytes, 'replay and UI actions leave the session byte-identical');
    } finally {
      await closeTerminals(terminals);
    }
  });
