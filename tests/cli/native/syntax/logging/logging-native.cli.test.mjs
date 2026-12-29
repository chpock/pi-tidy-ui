import "../../../../fixtures/test-guard.mjs";
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { PiTerminal } from "../../../../fixtures/terminal/terminal-harness.mjs";
import { runCleanupSteps } from "../../../../fixtures/terminal/terminal-cleanup.mjs";
import { assertSyntaxStockReference } from "../../../../fixtures/syntax/syntax-stock-reference.mjs";
import { nativeReady } from "../../../../fixtures/syntax/syntax-observation.mjs";
import { prepareSyntaxNative, scenario, stockReference, traffic, persisted, sourceColors, captureThenRenderDiagnostics, assertRestoredFilePreview, loggingIdle, loggingPrivacy, loggerWork, loggingFrame, work, settledStats, body, syntaxReady, finish, ownedSpawnFailures, ownedSpawnFailureSummary } from "../../../../fixtures/syntax/syntax-cli-support.mjs";

const { loggingFixture, descriptor } = await prepareSyntaxNative();

for (const mode of ['regular', 'fullscreen']) for (const native of [true])
  test(`occipital CLI: logging ${mode} ${native ? 'native' : 'fallback'} truthful decisions, unchanged frames, reload and replay`,
    { timeout: 120000 }, async t => {
      const terminal = new PiTerminal(`logging-${mode}-${native ? 'native' : 'fallback'}`, { mode, gates: true, extensions: [loggingFixture],
        extraEnv: { ...descriptor, TIDY_UI_TEST_LOGGING_NATIVE: native ? '1' : '0', TIDY_UI_TEST_LOGGING_CANCEL: '1', TIDY_UI_TEST_SYNTAX_CARDS: '1' } });
      let replay;
      t.after(() => {
        for (const candidate of [terminal, replay]) {
          if (!candidate) continue;
          const failure = ownedSpawnFailureSummary(candidate);
          if (failure) t.diagnostic(`${candidate === replay ? 'Replay' : 'Live'}: ${failure}`);
        }
      });
      try {
        const shown = await scenario(terminal, native);
        const originalSession = shown.session, originalBytes = readFileSync(originalSession);
        const originalTraffic = traffic(terminal);
        const reference = await stockReference(mode);
        assertSyntaxStockReference(reference, { traffic: originalTraffic, persisted: persisted(shown) });
        if (native) sourceColors(shown);
        const counters = native ? shown.sample : undefined, baseline = await loggingIdle(terminal);
        assert.ok(baseline.records > 0); assert.ok(baseline.writes > 0); assert.equal(baseline.capture, true);
        assert.equal(baseline.dropped, 0); assert.equal(baseline.writeErrors, 0);
        const originalEvents = terminal.events(), text = readFileSync(baseline.path, 'utf8'); loggingPrivacy(text, originalEvents);
        writeFileSync(join(terminal.output, 'logging-live.log'), text);
        assert.match(text, /Session started:.*session=.*run=/);
        const records = text.split('\n').map(row => ({ row,
          fields: Object.fromEntries([...row.matchAll(/(?:^| )([A-Za-z]+)=([^ ]+)/g)].map(match => [match[1], match[2]])) }));
        assert.ok(records.some(({ row, fields }) => row.includes('[cache] Snapshot of existing layout counters') && Number(fields.builds) > 0));
        for (const tool of shown.tools.filter(tool => ['bash', 'write', 'edit'].includes(tool.name))) {
          const owned = records.filter(({ row, fields }) => row.includes('[syntax]') && fields.call === tool.id && fields.tool === tool.name);
          const demands = owned.filter(({ row, fields }) => row.includes('Syntax work evaluated outside render')
            && /^card:\d+:\d+$/.test(fields.source) && Number(fields.version) > 0 && Number(fields.units) > 0);
          assert.ok(demands.length > 0, `${tool.name}: actual call correlates source identity/version`);
          const selected = tool.name === 'bash' ? native ? 'historical-native-prefix' : 'toolTitle' : native ? 'exact-native' : 'styled-pi';
          assert.ok(owned.some(({ fields }) => fields.selected === selected && fields.origin === 'pi'
            && Number(fields.width) > 0 && Number(fields.rows) > 0), `${tool.name}: actual per-call prepared build selects ${selected}`);
          if (native) {
            assert.ok(demands.some(({ fields: demand }) => records.some(({ row, fields }) => row.includes('Validated native result accepted')
              && fields.source === demand.source && fields.version === demand.version)), `${tool.name}: validated native result joins the same source/version`);
          } else {
            assert.ok(demands.some(({ fields }) => fields.outcome === (tool.name === 'bash' ? 'neutral' : 'pi')),
              `${tool.name}: source demand distinguishes neutral Bash from styled Pi fallback`);
          }
        }
        for (let i = 0; i < 5; i++) assert.deepEqual(loggerWork(await loggingFrame(terminal)), loggerWork(baseline));
        await terminal.resize(100);
        assert.deepEqual(loggerWork(await loggingFrame(terminal)), loggerWork(baseline), 'same-size observation adds no records or I/O');
        if (native) { const after = await settledStats(terminal, 'logging-after'); assert.deepEqual(work(after), work(counters)); assert.equal(after.counts.piBridges, counters.counts.piBridges); }
        await terminal.command('/new'); await terminal.event('logging_cancelled_switch');
        const cancelled = await loggingFrame(terminal); assert.equal(cancelled.run, baseline.run); assert.equal(cancelled.session, baseline.session);
        await terminal.appearance(false);
        const logRows = await terminal.tidyPage(['Status & troubleshooting', 'Diagnostic logs']);
        assert.ok(logRows.some(line => line === 'Recording: On'), 'capture survives master presentation off');
        await terminal.appearance(true);
        if (native) await settledStats(terminal, 'logging-on-ready', nativeReady);
        const onPreview = await captureThenRenderDiagnostics(terminal, 'logging-after-on-preview');
        assertRestoredFilePreview(onPreview);
        terminal.send('\x0f'); await terminal.settle();
        const on = await captureThenRenderDiagnostics(terminal, 'logging-after-on'); assert.deepEqual(body(on), body(shown)); assert.deepEqual(persisted(on), persisted(shown));
        const beforeReload = await loggingIdle(terminal); await terminal.command('/reload');
        if (native) await syntaxReady(terminal);
        const afterReload = await loggingIdle(terminal);
        assert.equal(afterReload.session, beforeReload.session); assert.notEqual(afterReload.run, beforeReload.run);
        assert.ok(existsSync(beforeReload.path.replace(/\.log$/u, '.closed.log')));
        writeFileSync(join(terminal.output, 'logging-reload.log'), readFileSync(beforeReload.path.replace(/\.log$/u, '.closed.log')));
        const reloaded = await captureThenRenderDiagnostics(terminal, 'logging-after-reload'); assert.deepEqual(body(reloaded), body(shown)); assert.deepEqual(persisted(reloaded), persisted(shown));
        assert.deepEqual(traffic(terminal), originalTraffic, 'live UI actions through reload add no tool or model traffic');
        assert.ok(readFileSync(originalSession).equals(originalBytes), 'live UI actions through reload preserve the original session bytes');
        if (native) await finish(terminal); else await terminal.close();
        replay = new PiTerminal(`logging-${mode}-replay-${native}`, { mode, session: originalSession, workspace: terminal.work, extensions: [loggingFixture],
          extraEnv: { ...descriptor, TIDY_UI_TEST_LOGGING_NATIVE: native ? '1' : '0' } });
        await replay.ready(); if (native) await settledStats(replay, 'logging-replay-ready', s => nativeReady(s) && s.source.dispatches > 0);
        const restoredPreview = await captureThenRenderDiagnostics(replay, 'logging-replay-preview');
        assertRestoredFilePreview(restoredPreview);
        replay.send('\x0f'); await replay.settle();
        const restored = await captureThenRenderDiagnostics(replay, 'logging-replay'); const replayStatus = await loggingIdle(replay);
        assert.equal(replayStatus.session, baseline.session); assert.notEqual(replayStatus.run, baseline.run);
        assert.deepEqual(body(restored), body(shown)); assert.deepEqual(persisted(restored), persisted(shown));
        const replayText = readFileSync(replayStatus.path, 'utf8'); loggingPrivacy(replayText, originalEvents);
        writeFileSync(join(replay.output, 'logging-replay.log'), replayText);
        const replayBaseline = loggerWork(replayStatus);
        for (let i = 0; i < 3; i++) assert.deepEqual(loggerWork(await loggingFrame(replay)), replayBaseline);
        assert.equal(replay.events().filter(event => ['call', 'result', 'model_context', 'provider_error'].includes(event.type)).length, 0,
          'replay produces no tool traffic, model requests, or provider errors');
        if (native) await finish(replay); else await replay.close();
        const closed = readFileSync(replayStatus.path.replace(/\.log$/u, '.closed.log'), 'utf8'); assert.match(closed, /Session run ended/);
        assert.ok(readFileSync(originalSession).equals(originalBytes), 'replay preserves the original session bytes');
        console.log(JSON.stringify({ logging: terminal.output, stock: reference.output, replay: replay.output, mode, native, session: baseline.session,
          run: baseline.run, reloadRun: afterReload.run, replayRun: replayStatus.run, warmRecordDelta: 0, warmWriteDelta: 0,
          nativeWork: native ? work(counters) : undefined }));
      } finally {
        await runCleanupSteps(() => terminal.close(), () => replay?.close(), () => replay?.dispose(), () => terminal.dispose());
      }
    });

test('occipital CLI: a later successful reload does not hide the earlier Linux spawn error', { timeout: 60000 }, async () => {
  const terminal = new PiTerminal('logging-spawn-error-reload', { mode: 'regular', extensions: [loggingFixture],
    extraEnv: { ...descriptor, TIDY_UI_TEST_LOGGING_NATIVE: '1', TIDY_UI_TEST_SYNTAX_BUSY_LAUNCH: '1' } });
  try {
    await terminal.ready(); await syntaxReady(terminal);
    writeFileSync(join(terminal.output, 'syntax-busy-next-launch'), 'go');
    await terminal.command('/reload');
    await terminal.captureSettled('failed-spawn', { screen: false });
    const failures = ownedSpawnFailures(terminal);
    assert.equal(failures.length, 1);
    const { driverRun, session, attempt, phase, code } = failures[0];
    assert.match(driverRun, /^[\da-f-]{36}$/u);
    assert.deepEqual({ session, attempt, phase, code }, { session: 'reload', attempt: 1, phase: 'throw', code: 'ETXTBSY' });
    await terminal.command('/reload'); await syntaxReady(terminal);
    await assert.rejects(finish(terminal), { message: /^Occipital launch failed before PID assignment.*ETXTBSY/u });
    const closeError = new Error('test terminal close failed');
    await assert.rejects(finish({ output: terminal.output, close: () => { throw closeError; } }), error => {
      assert.ok(error instanceof AggregateError);
      assert.equal(error.errors[0], closeError);
      assert.match(error.errors[1].message, /^Occipital launch failed before PID assignment.*ETXTBSY/u);
      return true;
    });
  } finally { await runCleanupSteps(() => terminal.close(), () => terminal.dispose()); }
});
