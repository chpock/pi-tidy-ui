import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { PiTerminal } from '../../../fixtures/terminal/terminal-harness.mjs';
import { closeTerminals, runCleanupSteps } from '../../../fixtures/terminal/terminal-cleanup.mjs';
import { prepareSyntaxNative, savedThemeSession, themeMarkers, work, finish, inputs, syntaxReady, withSyntaxTerminal } from '../../../fixtures/syntax/syntax-cli-support.mjs';

const { fixture, descriptor } = await prepareSyntaxNative();

for (const mode of ['fullscreen', 'regular']) test(`settled capture CLI: ${mode} normal replay paints before passive counters and stays exactly warm`,
  { timeout: 120000 }, async () => {
    const saved = await savedThemeSession();
    let terminal;
    try {
      terminal = new PiTerminal(`settled-capture-${mode}`, { mode, session: saved.session,
        extensions: [fixture], extraEnv: descriptor });
      await terminal.ready();
      assert.equal(terminal.snapshotCopies, 0, 'ordinary startup acknowledgements copy no cells');
      const cold = await terminal.captureSettled('passive-cold');
      const baseline = cold.sample;
      assert.equal(baseline.client.provider.availability, 'ready');
      assert.equal(baseline.source.globalUnsettledJobs, 0);
      assert.ok(baseline.counts.sourceRequests > 0);
      assert.ok(baseline.counts.styleRequests > 0);
      assert.ok(baseline.localWork.sourceSegments > 0);
      assert.ok(baseline.localWork.prefixScalarReads > 0, 'first real normal paint has adopted the native Bash prefix');
      assert.ok(themeMarkers.every(marker => cold.screen.some(row => row.includes(marker))), 'saved native cards are physically visible');
      assert.equal(terminal.snapshotCopies, 1);
      const observations = [cold];
      for (let i = 0; i < 3; i++) {
        const warm = await terminal.captureSettled(`passive-warm-${i}`);
        assert.deepEqual(work(warm.sample), work(baseline));
        assert.equal(warm.sample.controller, baseline.controller);
        assert.equal(warm.receipt.generation, cold.receipt.generation);
        assert.ok(warm.receipt.frames >= cold.receipt.frames, 'legitimate normal rendering may advance without new source work');
        assert.deepEqual(warm.screen, cold.screen);
        assert.deepEqual(warm.cells, cold.cells);
        observations.push(warm);
      }
      assert.equal(terminal.snapshotCopies, observations.length, 'each explicit result detaches exactly once');
      const changed = await terminal.captureSettled('passive-theme-action', {
        action: signal => terminal.command('/tidy-ui-theme light', signal),
      });
      assert.deepEqual(work(changed.sample), work(baseline), 'actual theme action reuses native source/style and measured geometry');
      assert.equal(changed.sample.controller, baseline.controller);
      assert.ok(changed.receipt.frames > cold.receipt.frames, 'capture includes the action\'s actual normal frame');
      assert.equal(terminal.snapshotCopies, observations.length + 1);
      assert.deepEqual(readFileSync(saved.session), saved.bytes, 'sampling does not write or replace the saved session');
      assert.equal(terminal.events().filter(event => ['call', 'result', 'model_context'].includes(event.type)).length, 0);
      console.log(JSON.stringify({ settledCapture: terminal.output, mode,
        observations: [...observations, changed].map(result => ({ receipt: result.receipt, controller: result.sample.controller,
          counts: result.sample.counts, work: work(result.sample) })), snapshotCopies: terminal.snapshotCopies }));
      await terminal.quit('\x04'); await finish(terminal);
    } finally {
      await runCleanupSteps(() => closeTerminals(terminal ? [terminal] : []), () => rm(saved.directory, { recursive: true, force: true }));
    }
  });

for (const mode of ['fullscreen', 'regular']) test(`settled capture CLI: ${mode} empty-history startup needs no stats or diagnostic warmup`,
  { timeout: 60000 }, async () => {
    const terminal = new PiTerminal(`settled-empty-${mode}`, { mode, extensions: [fixture], extraEnv: descriptor });
    try {
      await terminal.ready();
      assert.equal(terminal.snapshotCopies, 0);
      const cold = await terminal.captureSettled('empty-startup', { screen: false });
      const warm = await terminal.captureSettled('empty-warm', { screen: false });
      assert.equal(cold.sample.client.provider.availability, 'ready');
      assert.equal(cold.sample.counts.describeReplies, 1); assert.equal(cold.sample.counts.acquisitions, 1);
      assert.equal(cold.sample.counts.sourceRequests, 0); assert.equal(cold.sample.counts.styleRequests, 0);
      assert.equal(cold.sample.source.sourceRecords, 0); assert.equal(cold.sample.source.globalUnsettledJobs, 0);
      assert.equal(cold.sample.localWork.prefixScalarReads, 0);
      assert.deepEqual(work(warm.sample), work(cold.sample));
      assert.equal(warm.sample.controller, cold.sample.controller);
      assert.equal(warm.receipt.generation, cold.receipt.generation);
      assert.ok(warm.receipt.frames >= cold.receipt.frames);
      assert.equal(terminal.snapshotCopies, 0);
      for (const name of ['empty-startup', 'empty-warm']) {
        assert.equal(existsSync(join(terminal.output, `${name}.screen.json`)), false);
        assert.equal(existsSync(join(terminal.output, `${name}.screen.txt`)), false);
      }
      assert.equal(terminal.events().filter(event => ['call', 'result', 'model_context'].includes(event.type)).length, 0);
      console.log(JSON.stringify({ emptySettledStartup: terminal.output, mode, node: cold.sample.node, pi: inputs.pi.version,
        receipts: [cold.receipt, warm.receipt], work: work(cold.sample), counts: cold.sample.counts, snapshotCopies: terminal.snapshotCopies }));
      await terminal.quit('\x04'); await finish(terminal);
    } finally { await closeTerminals([terminal]); }
  });

for (const fault of ['mkdir', 'copy', 'acquire', 'spawn', 'invalid', 'reject']) {
  test(`settled capture CLI: first owned ${fault} failure retains evidence`, { timeout: 30000 }, async () => {
    const terminal = new PiTerminal(`settled-startup-${fault}`, { mode: 'fullscreen', extensions: [fixture],
      extraEnv: { ...descriptor, TIDY_UI_TEST_SYNTAX_ACQUIRE_GATE: '1', TIDY_UI_TEST_SYNTAX_BUSY_LAUNCH: '1',
        ...(fault === 'acquire' && { TIDY_UI_TEST_OCCIPITAL_SHA: '0'.repeat(64) }),
        ...(fault === 'spawn' && { TIDY_UI_TEST_SYNTAX_LAUNCH_PROBE: '1' }),
        TIDY_UI_TEST_SYNTAX_DESCRIBE_FAULT: fault } });
    const reports = [], report = (label, value) => {
      reports.push({label,value});
      if (fault === 'spawn') console.log(`${label} ${JSON.stringify(value)}`);
    };
    if (fault === 'spawn') {
      const close = terminal.close.bind(terminal);
      terminal.close = async () => {
        await close();
        throw Object.assign(new Error('CONTROL_PRIVATE_SHUTDOWN_TEXT'), {code:'EIO'});
      };
    }
    await assert.rejects(withSyntaxTerminal(terminal, async () => {
      await terminal.ready(); await terminal.event('syntax_acquire_gate');
      const cache = join(terminal.agent, 'extensions/pi-tidy-ui/occipital', descriptor.TIDY_UI_TEST_OCCIPITAL_VERSION, 'linux-x64-gnu');
      if (fault === 'mkdir') {
        const version = dirname(cache);
        mkdirSync(dirname(version), { recursive: true }); writeFileSync(version, 'obstruct directory creation');
      } else if (fault === 'copy') mkdirSync(join(cache, 'occipital'), {recursive:true});
      else if (fault === 'spawn') writeFileSync(join(terminal.output, 'syntax-busy-next-launch'), 'go');
      writeFileSync(join(terminal.output, 'syntax-acquire-go'), 'go');
      await syntaxReady(terminal, report);
    }, report), { code: 'ERR_ASSERTION', message: 'startup: completed syntax result' });

    const [startup, cleanup] = reports;
    assert.equal(startup?.label, 'syntax-startup');
    const { ownedStartup, readiness, counters } = startup.value;
    assert.deepEqual(readiness, {providerReady:false, effectiveTheme:true, unsettledSourceJobs:0});
    const describe = fault === 'invalid' || fault === 'reject';
    assert.equal(counters.acquisitions, 1);
    assert.equal(counters.controls, Number(describe));
    assert.equal(counters.describeReplies, Number(fault === 'invalid'));
    assert.equal(counters.downloads, Number(fault === 'acquire'));
    assert.equal(counters.accepted, 0); assert.equal(counters.rejected, 1);
    assert.equal(ownedStartup.session, 'startup'); assert.equal(ownedStartup.attempt, 1);
    if (fault === 'spawn') {
      assert.equal(ownedStartup.transport.pidAssigned, false);
      assert.deepEqual(ownedStartup.transport.spawnFailure, {phase:'throw', code:'ETXTBSY'});
      assert.equal(ownedStartup.brokerFailure.stage, 'factory'); assert.equal(ownedStartup.brokerFailure.reason, 'ended');
      const probe = ownedStartup.launchProbe;
      assert.equal(probe.copyCompleted, true);
      assert.equal(probe.selection, 'cache');
      assert.equal(probe.execTarget, 'unobserved');
      assert.equal(probe.identity, 'same');
      assert.deepEqual(probe.staged, probe.sampled);
      assert.equal(probe.writable.self, 1, 'the synchronous diagnostic saw the one fixture-owned writable descriptor');
      assert.equal(probe.writable.child, 0);
      assert.doesNotMatch(JSON.stringify(startup.value), /CONTROL_PRIVATE_SHUTDOWN_TEXT|\/occipital\//u);
      assert.equal(cleanup?.label, 'syntax-cleanup');
      assert.deepEqual(cleanup.value.failures, [{stage:'close', code:'EIO'}]);
      assert.deepEqual(cleanup.value.spawnFailures, [{driverRun:ownedStartup.driverRun, session:'startup', attempt:1, phase:'throw', code:'ETXTBSY'}]);
    } else if (describe) {
      assert.equal(ownedStartup.transport.pidAssigned, true);
      assert.equal(ownedStartup.transport.state, 'exited');
      assert.deepEqual(ownedStartup.brokerFailure, fault === 'invalid'
        ? {stage:'metadata', reason:'invalid', code:'invalid_descriptor', end:null}
        : {stage:'describe', reason:'rejected', code:null, end:null});
    } else {
      const code = fault === 'mkdir' ? 'ENOTDIR' : fault === 'copy' ? 'EISDIR' : 'unknown';
      assert.deepEqual(ownedStartup.failure, {stage:fault, code, cancelled:false});
      assert.equal(ownedStartup.transport, null); assert.equal(cleanup, undefined);
      assert.equal(ownedStartup.offlineFetchBlocked, fault === 'acquire');
      assert.deepEqual(ownedStartup.factoryFailure, fault === 'acquire'
        ? {code:'unknown', cancelled:false, integrity:null, cacheDigestMismatch:true} : null);
      assert.deepEqual(ownedStartup.brokerFailure, {stage:'factory', reason:'rejected', code:null, end:null});
    }
    const shutdown = JSON.parse(readFileSync(join(terminal.output, 'syntax-shutdown.json'), 'utf8'));
    assert.equal(shutdown.counts.acquisitions, 1, 'cleanup did not warm or retry the failed attempt');
    assert.doesNotMatch(JSON.stringify(reports), /CONTROL_PRIVATE_|pi-tidy-ui-terminal-/);
  });
}
