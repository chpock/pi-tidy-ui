import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { getInstalledIntegrationProfile } from '../../fixtures/integration-profile/integration-profile.mjs';
import { readClosedJournal } from '../../fixtures/terminal/closed-journal.mjs';
import { PiTerminal, artifacts, plain, byName } from '../../fixtures/terminal/terminal-harness.mjs';
import { closeTerminals } from '../../fixtures/terminal/terminal-cleanup.mjs';
import { persisted, compactContent } from '../../fixtures/presentation/main-cli-support.mjs';

const executionTypes = ['call', 'result', 'model_context'];
const blockedTypes = ['provider_error', 'unsafe_call_blocked'];

function assertNoTraffic(events, types) {
  for (const type of types) {
    assert.equal(events.filter(event => event.type === type).length, 0, `unexpected ${type} traffic`);
  }
}

function activity(events) {
  assertNoTraffic(events, blockedTypes);
  const calls = events.filter(event => event.type === 'call');
  const results = events.filter(event => event.type === 'result');
  assert.equal(calls.length, 2, 'expected two calls in live traffic');
  assert.equal(results.length, 2, 'expected two results in live traffic');
  assert.equal(events.filter(event => event.type === 'model_context').length, 3, 'expected three model contexts in live traffic');
  assert.ok(calls[0].name === 'TaskCreate' && calls[1].name === 'TaskList', 'live traffic calls TaskCreate then TaskList');
  assert.ok(results.every(event => event.isError === false), 'both live traffic results succeeded');
  return events.filter(event => executionTypes.includes(event.type));
}

function assertOriginalBytes(history) {
  assert.ok(readFileSync(history.path).equals(history.bytes), 'original session bytes changed');
}

function assertOriginal(history, session, cwd) {
  assert.ok(session === history.path, 'must use the original session path');
  assert.ok(cwd === history.cwd, 'must use the original workspace');
  assertOriginalBytes(history);
}

async function closeNormally(terminal, expectedSession, expectedCwd) {
  await terminal.quit('\x04');
  await terminal.close();
  assert.equal(terminal.shutdown?.escalations, 0, 'normal bridge shutdown without escalation');
  const events = readClosedJournal(terminal.output);
  const receipts = events.filter(event => event.type === 'installed_profile_shutdown');
  assert.equal(receipts.length, 1, 'expected exactly one installed-profile shutdown receipt');
  const [receipt] = receipts;
  assert.ok(receipt.reason === 'quit', 'installed-profile shutdown reason must be quit');
  assert.ok(receipt.session === expectedSession, 'installed-profile shutdown session path changed');
  assert.ok(receipt.cwd === expectedCwd, 'installed-profile shutdown workspace changed');
  return events;
}

test('real CLI: installed-profile registrations and real local task renderers',
  { timeout: 120000 }, async () => {
    const terminals = [];
    let phase = 'setup', primary, coverage;
    const start = async (name, options = {}) => {
      const terminal = new PiTerminal(name, { profileFactory: getInstalledIntegrationProfile, ...options });
      terminals.push(terminal); await terminal.ready(); return terminal;
    };
    const profile = getInstalledIntegrationProfile({ homeDir: join(tmpdir(), `tidy-ui-profile-probe-${process.pid}`),
      agentDir: join(tmpdir(), `tidy-ui-profile-probe-${process.pid}`, 'agent'),
      workDir: join(tmpdir(), `tidy-ui-profile-probe-${process.pid}`, 'work') });
    mkdirSync(artifacts, { recursive: true });
    writeFileSync(join(artifacts, 'integration-profile-probe.json'), JSON.stringify(profile, null, 2));
    const includedNames = new Set(profile.inventory.filter((entry) => profile.packages.some((pkg) => pkg.source === entry.source))
      .map((entry) => entry.name));
    assert.ok(includedNames.has('@tintinweb/pi-tasks'), 'locked real local task integration is required');
    const registrationGroups = {
      '@tintinweb/pi-subagents': ['Agent'],
      '@tintinweb/pi-tasks': ['TaskCreate', 'TaskList', 'TaskExecute'],
      '@juicesharp/rpiv-ask-user-question': ['ask_user_question'],
      'pi-web-access': ['web_search', 'fetch_content'],
      '@cortexkit/pi-magic-context': ['ctx_memory', 'ctx_search', 'ctx_note', 'ctx_expand'],
    };
    const assertHealthy = (terminal, dump) => {
      for (const [pkg, names] of Object.entries(registrationGroups)) {
        if (!includedNames.has(pkg)) continue;
        for (const name of names) assert.ok(dump.registrations.includes(name), `installed registration: ${name}`);
      }
      assert.deepEqual(terminal.profile.packages, profile.packages, 'load exactly the current eligible audited configured packages');
      assert.deepEqual(terminal.profile.exclusions, profile.exclusions, 'retain the actual preflight exclusions');
      for (const name of ['@cortexkit/aft-pi', '@pedro_klein/pi-caffeinate'])
        assert.ok(!includedNames.has(name), `unsafe audited package remains excluded: ${name}`);
      const output = plain(Buffer.concat(terminal.raw).toString('utf8'));
      assert.ok(!/Extension "[^"\n]+" error:|Failed to load extension|Error loading extension/i.test(output),
        'no extension lifecycle errors (inspect stock-profile evidence separately on failure)');
      // Pi's resource diagnostic component colors load errors with the current error role.
      // [Extension issues] also contains harmless manifest warnings, so the heading alone is not a failure.
      const errorColor = dump.errorStyle.split('TERMINAL_ERROR')[0];
      assert.ok(errorColor, 'theme supplies an error style for native diagnostic inspection');
      assert.ok(dump.extensionIssues.flat().every((line) => !line.includes(errorColor)), 'native extension diagnostics contain no load errors');
      const events = terminal.events();
      assertNoTraffic(events, blockedTypes);
      return events;
    };
    try {
      // Stock goes first so pre-existing package incompatibility cannot be blamed on pi-tidy-ui.
      phase = 'stock/startup';
      const stock = await start('installed-stock');
      const stockStartup = await stock.capture('startup'); assertHealthy(stock, stockStartup);
      phase = 'stock/capture';
      await stock.run('integration'); const control = await stock.capture('collapsed');
      const stockActivity = activity(assertHealthy(stock, control));
      assert.ok(typeof control.session === 'string' && isAbsolute(control.session), 'stock identifies its session file');
      assert.ok(control.cwd === stock.work, 'stock identifies the original workspace');
      assert.equal(control.tools.length, 2);
      assert.ok(control.screen.some((line) => line.includes('created successfully')));
      assert.match(byName(control, 'TaskList')[0].content[0].text, /#1 \[pending\] TERMINAL_LOCAL_TASK/);
      phase = 'stock/close';
      const stockClosed = await closeNormally(stock, control.session, control.cwd);
      assert.ok(isDeepStrictEqual(activity(stockClosed), stockActivity), 'stock live traffic unchanged through close');
      phase = 'live/startup';
      const live = await start('installed-tidyUi', { tidyUi: true, workspace: stock.work });
      phase = 'live/compacted';
      await live.run('integration'); const compacted = await live.capture('collapsed');
      assert.ok(typeof compacted.session === 'string' && isAbsolute(compacted.session), 'compacted identifies the original session file');
      assert.ok(compacted.cwd === stock.work, 'compacted identifies the original workspace');
      const history = { path: compacted.session, cwd: stock.work, bytes: readFileSync(compacted.session) };
      assert.ok(history.bytes.length > 0, 'original session file is not empty');
      const liveActivity = activity(assertHealthy(live, compacted));
      const livePersisted = persisted(compacted);
      assert.deepEqual(compacted.extensionIssues, control.extensionIssues, 'existing package warnings are identical with and without pi-tidy-ui');
      assert.ok(isDeepStrictEqual(liveActivity, stockActivity), 'same installed-profile calls/results and model-facing contents are unchanged');
      assert.ok(isDeepStrictEqual(livePersisted, persisted(control)), 'same installed-profile persisted tool messages');
      assert.equal(compacted.tools.length, 2);
      for (const name of ['TaskCreate', 'TaskList']) {
        const tool = byName(compacted, name)[0];
        const rows = compactContent(tool);
        assert.match(rows[0], new RegExp(name));
        assert.doesNotMatch(rows.join(''), /✓|✗/u);
        if (name === 'TaskList') assert.equal(rows.length, 1, 'no-args real task stays single-row');
        const row = compacted.screen.findIndex((line) => line.includes(`⚙ ${name}`));
        assert.ok(row >= 0, `real installed ${name} summary is on screen`);
        assert.equal(compacted.cells[row][compacted.screen[row].indexOf(name)].bgMode, 0);
      }
      assert.ok(!compacted.screen.some((line) => line.includes('created successfully')), 'native task result is hidden while collapsed');
      phase = 'live/expanded';
      live.send('\x0f'); await live.settle(); const expanded = await live.capture('expanded');
      assertOriginal(history, expanded.session, expanded.cwd);
      assert.ok(expanded.tools.every((tool) => tool.expanded));
      assert.ok(expanded.screen.some((line) => line.includes('created successfully')));
      assert.deepEqual(expanded.tools.map((tool) => tool.content), compacted.tools.map((tool) => tool.content));
      phase = 'live/disabled';
      live.send('\x0f'); await live.settle();
      await live.appearance(false); const disabled = await live.capture('disabled');
      assertOriginal(history, disabled.session, disabled.cwd);
      assert.ok(isDeepStrictEqual(activity(assertHealthy(live, disabled)), liveActivity), 'live traffic unchanged after appearance off');
      assert.deepEqual(disabled.tools.map((tool) => tool.content), compacted.tools.map((tool) => tool.content), 'within-profile off preserves actual results');
      assert.deepEqual(disabled.tools.map((tool) => tool.lines), control.tools.map((tool) => tool.lines));
      assert.ok(disabled.screen.some((line) => line.includes('created successfully')));
      phase = 'live/close';
      const liveClosed = await closeNormally(live, history.path, history.cwd);
      assertOriginalBytes(history);
      assert.ok(isDeepStrictEqual(activity(liveClosed), liveActivity), 'patched live traffic unchanged through close');
      phase = 'replay/start';
      const replay = await start('installed-stock-replay', { session: history.path, workspace: history.cwd });
      phase = 'replay/capture';
      const nativeReplay = await replay.capture('replay');
      assertOriginal(history, nativeReplay.session, nativeReplay.cwd);
      assertNoTraffic(assertHealthy(replay, nativeReplay), executionTypes);
      assert.ok(isDeepStrictEqual(persisted(nativeReplay), livePersisted), 'stock replay restores the persisted live tool messages');
      assert.deepEqual(disabled.tools.map((tool) => tool.lines), nativeReplay.tools.map((tool) => tool.lines), 'same-session installed stock renderer is restored exactly');
      phase = 'replay/close';
      const replayClosed = await closeNormally(replay, history.path, history.cwd);
      assertOriginalBytes(history);
      assertNoTraffic(replayClosed, [...executionTypes, ...blockedTypes]);
      coverage = {
        executed: ['TaskCreate', 'TaskList'], registrations: compacted.registrations,
        originalSession: { path: history.path, sha256: createHash('sha256').update(history.bytes).digest('hex') },
        terminalExits: terminals.map(({ piExit, exited, shutdown }) => ({ piExit, bridge: exited, escalations: shutdown.escalations })),
        stockExtensionDiagnostics: control.extensionIssues, patchedExtensionDiagnostics: compacted.extensionIssues,
        packages: live.profile.inventory.filter((entry) => live.profile.packages.some((p) => p.source === entry.source)),
        exclusions: live.profile.exclusions, limitations: live.profile.limitations,
        rendererCoverage: '@tintinweb/pi-tasks real tools through their registered native/default renderer; other installed tools registration only',
      };
    } catch (error) {
      primary = new Error(`Installed profile [${phase}]: ${String(error.message).slice(0, 240)}`);
      throw primary;
    } finally {
      try { await closeTerminals(terminals.reverse()); }
      catch (error) {
        const cleanup = `Installed profile [cleanup]: ${String(error.message).slice(0, 180)}`;
        if (!primary) throw new Error(cleanup);
        console.error(cleanup);
      }
    }
    writeFileSync(join(artifacts, 'integration-coverage.json'), JSON.stringify(coverage, null, 2));
  });
