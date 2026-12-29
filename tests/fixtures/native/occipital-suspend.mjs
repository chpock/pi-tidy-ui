// Physical suspend scenario support. Importing this module registers no tests or resources.
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PiTerminal } from '../terminal/terminal-harness.mjs';
import { closeTerminals, runCleanupSteps } from '../terminal/terminal-cleanup.mjs';
import { sharedSyntaxHost } from './shared-syntax-host.mjs';
import { prepareSyntaxNative, requiredSharedHost, until, syntaxReady, settledStats, stats, captureThenRenderDiagnostics, traffic, persisted, work, peerSource } from '../syntax/syntax-cli-support.mjs';
import { semanticPhaseReady, nativeReady } from '../syntax/syntax-observation.mjs';
import { followPiMarkers, paintProof } from '../syntax/palettes/follow-pi-physical.mjs';

export { prepareSyntaxNative };
export const suspendOperations = Object.freeze(['SOURCE', 'STYLE', 'APPEND']);
const deadlineMs = 4000;
const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
function bashProof(dump) {
  const y = dump.screen.findLastIndex(row => row.includes('STABLE_text e')); assert.ok(y >= 0);
  const x = dump.screen[y].indexOf('STABLE_text e'), ink = dump.summaryStyles.syntaxString.match(/38;2;(\d+);(\d+);(\d+)m/);
  assert.ok(ink); assert.equal(dump.cells[y][x].fg, Number(ink[1]) * 65536 + Number(ink[2]) * 256 + Number(ink[3]));
}
async function suspend(t) {
  const boundary = t.raw.length, stopped = join(t.output, 'stopped');
  t.send('\x1a');
  await until(() => Buffer.concat(t.raw.slice(boundary)).includes('JOB_CONTROL> '), 'actual shell prompt after Ctrl+Z');
  t.send(`jobs -s -p > ${quote(stopped)}\r`);
  await until(() => existsSync(stopped) && /^[1-9]\d*\s*$/.test(readFileSync(stopped, 'utf8')), 'shell reports stopped Pi job');
}
export async function runSuspendCase({ kind, mode, operation }, { binary, fixture, descriptor }) {
    const host = kind === 'shared' ? await sharedSyntaxHost(requiredSharedHost(), binary) : undefined;
    let t, helperPid, helperStopped = false;
    const lifecycle = [];
    const recordLifecycle = type => {
      const event = { type, kind, mode, operation, timestampMs: Date.now(), monotonicNs: process.hrtime.bigint().toString() };
      lifecycle.push(event);
      appendFileSync(join(t.output, 'suspend-lifecycle.jsonl'), JSON.stringify(event) + '\n');
      return event;
    };
    try {
      t = new PiTerminal(`pending-${kind}-${mode}-${operation}`, { mode, jobControl: true, gates: operation !== 'SOURCE', tidyUi: false, extensions: [fixture],
      extraEnv: { ...descriptor, TIDY_UI_TEST_SUSPEND_PROBE: '1', TIDY_UI_TEST_SUSPEND_DEADLINE_MS: String(deadlineMs),
         ...(operation !== 'SOURCE' ? { TIDY_UI_TEST_SUSPEND_OP: operation === 'STYLE' ? 'styles.resolve' : 'stream.append' } : {}),
        TIDY_UI_TEST_CARD_OBSERVE: '1', TIDY_UI_TEST_PALETTE_OBSERVE: '1',
        ...(host ? { TIDY_UI_TEST_SYNTAX_SHARED: '1', SUBC_CONNECTION_FILE: host.alias } : {}) } });
      await t.ready(); const startup = await syntaxReady(t); assert.equal(startup.client.provider.kind, kind);
      helperPid = startup.client.provider.description.runtime.pid;
      assert.ok(Number.isSafeInteger(helperPid) && helperPid > 1 && helperPid !== process.pid);
       const stopHelper = async () => {
         process.kill(helperPid, 'SIGSTOP'); helperStopped = true;
         await until(() => /^State:\s+T/m.test(readFileSync(`/proc/${helperPid}/status`, 'utf8')), 'fixture helper is kernel-stopped before dispatch');
       };
       if (operation === 'SOURCE') await stopHelper();
       writeFileSync(join(t.output, 'suspend-arm'), 'go');
        if (operation === 'APPEND') {
          t.send('run bash-prefix-contract\r'); await t.event('bash_contract_prefix');
          await settledStats(t, 'first-tail', nativeReady); bashProof(await captureThenRenderDiagnostics(t, 'first-tail'));
          t.gates.release('bash-contract-go-0'); await t.event('bash_contract_prefix', 2);
        } else t.send('run follow-pi-palette\r');
        if (operation !== 'SOURCE') {
         await t.event('suspend_transport_selected'); await stopHelper();
         t.gates.release('suspend-dispatch');
       }
       await t.event('suspend_transport_pending');
       const pending = await stats(t, 'actual-pending');
       assert.equal(pending.suspend?.outcome, 'pending');
       assert.ok(pending.source.globalUnsettledJobs > 0);
       if (operation === 'STYLE') assert.ok(pending.source.styleCaptures > 0);
      const transport = kind === 'owned' ? pending.transports.at(-1) : pending.sharedTransports.at(-1);
      assert.ok(transport.unsettledData > 0); assert.ok(transport.liveTimers > 0);
       {
        await suspend(t);
        const stopped = recordLifecycle('pi-stopped');
        if (host) {
          process.kill(helperPid, 'SIGCONT'); helperStopped = false;
          await peerSource(host.initialPeer); assert.equal(host.initialPeer.snapshot().provider.availability, 'ready', 'real SOURCE proves shared helper progress while Pi remains stopped');
        }
        const minimumNs = BigInt(deadlineMs + 500) * 1_000_000n;
        const stoppedUntil = process.hrtime.bigint() + minimumNs;
        // A nominal Node timer can wake slightly early; retain the actual minimum.
        for (let remaining = stoppedUntil - process.hrtime.bigint(); remaining > 0n; remaining = stoppedUntil - process.hrtime.bigint()) {
          await delay(Number((remaining + 999_999n) / 1_000_000n));
        }
        const resume = recordLifecycle('pi-resume-requested');
        assert.ok(BigInt(resume.monotonicNs) - BigInt(stopped.monotonicNs) >= minimumNs, 'Pi remains actually stopped for the complete 4.5-second window');
        t.send('fg\r'); await t.settle(); helperStopped = false;
        recordLifecycle('pi-resumed');
       }
       if (operation === 'APPEND') {
         await settledStats(t, 'resumed-tail', s => nativeReady(s) && s.counts.sourceRequests >= 3);
         bashProof(await captureThenRenderDiagnostics(t, 'resumed-tail'));
         const opens = t.events().filter(e => e.type === 'syntax_native_dispatch' && e.payload.op === 'stream.open');
         assert.equal(opens.length, 2, 'interrupted incremental work reopens exactly once');
         assert.equal(opens[1].payload.sources[0].text, ": 'STABLE_text é界");
         assert.notEqual(opens[0].payload.sources[0].key, opens[1].payload.sources[0].key);
         t.gates.release('bash-contract-go-1'); await t.event('bash_contract_prefix', 3);
         t.gates.release('bash-contract-go-2');
       }
       await t.event('agent_end');
       if (operation === 'APPEND') {
         // The prefix can stay colored after a failed turn. Check execution before the next turn runs its own Bash command.
         const turn = t.events();
         assert.equal(turn.some(event => event.type === 'provider_error'), false, 'resumed APPEND provider failed');
         const bash = turn.filter(event => event.name === 'bash' && (event.type === 'call' || event.type === 'result'));
         assert.deepEqual(bash.map(event => event.type), ['call', 'result']);
         assert.equal(bash[0].input.command, ": 'STABLE_text é界 tail'");
         assert.equal(bash[1].isError, false);
       }
       const restored = await captureThenRenderDiagnostics(t, 'restored-colors'), after = restored.sample;
       if (operation === 'APPEND') assert.ok(nativeReady(after), 'current append work recovered');
       else assert.ok(await semanticPhaseReady(() => after, () => t.events(), followPiMarkers, 'pi'), 'current cards recover SOURCE/STYLE automatically');
       await t.observeAnimation();
       assert.equal(after.suspend.outcome, 'rejected'); assert.equal(after.suspend.expirations, 0, 'deliberate close clears the old request timer');
       assert.equal(after.client.provider.availability, 'ready');
       assert.notEqual(after.client.provider.generation, startup.client.provider.generation);
       if (kind === 'owned') assert.notEqual(after.client.provider.description.runtime.pid, helperPid);
       else assert.equal(after.client.provider.description.runtime.pid, helperPid);
        if (operation === 'APPEND') bashProof(restored); else paintProof(restored);
      const first = await captureThenRenderDiagnostics(t, 'first-cards'), sourceBefore = after.counts.sourceRequests;
      const ends = t.events().filter(e => e.type === 'agent_end').length;
      t.send('run follow-pi-palette\r'); await t.event('agent_end', ends + 1);
        const nextCards = await captureThenRenderDiagnostics(t, 'new-cards'), next = nextCards.sample;
        assert.ok(await semanticPhaseReady(() => next, () => t.events(), followPiMarkers, 'pi'), 'new cards use restored provider');
        paintProof(nextCards); await t.observeAnimation();
       assert.ok(next.counts.sourceRequests > sourceBefore);
       await t.resize(90); await t.resize(100); await t.observeAnimation();
       assert.deepEqual(work(await settledStats(t, 'warm')), work(next), 'warm frames and reflow do not replay or recompute');
       await suspend(t); t.send('fg\r'); await t.settle();
       const idle = await settledStats(t, 'idle-resume');
       assert.equal(idle.client.provider.availability, 'ready');
       assert.notEqual(idle.client.provider.generation, next.client.provider.generation, 'idle connection closes and ordinary activation reconnects');
       const idlePid = next.client.provider.description.runtime.pid;
       if (kind === 'owned') {
         assert.notEqual(idle.client.provider.description.runtime.pid, idlePid);
         const retired = idle.transports.find(transport => transport.pid === idlePid);
         assert.equal(retired?.childState, 'exited'); assert.equal(retired.retainedBytes, 0); assert.equal(retired.liveTimers, 0);
         assert.throws(() => process.kill(idlePid, 0), { code: 'ESRCH' });
       } else assert.equal(idle.client.provider.description.runtime.pid, idlePid, 'shared service survives this client closing its idle connection');
       assert.deepEqual(work(idle), work(next), 'ready cards reuse sources, styles, palettes and geometry after idle suspend');
       paintProof(await captureThenRenderDiagnostics(t, 'idle-resume'));
      const report = { kind, mode, operation, configuredDeadlineMs: deadlineMs, lifecycle, pending, after, next,
        newSourceRequests: next.counts.sourceRequests - sourceBefore,
        firstStrikeCells: first.cells.flat().filter(c => c.strike).length, nextStrikeCells: nextCards.cells.flat().filter(c => c.strike).length,
        traffic: traffic(t), persisted: persisted(nextCards), events: t.events().filter(e => e.type.startsWith('suspend_transport_')) };
      writeFileSync(join(t.output, 'suspend-evidence.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify({ evidence: t.output, kind, mode, operation, outcome: after.suspend,
         availability: after.client.provider.availability, newSourceRequests: report.newSourceRequests,
         firstStrikeCells: report.firstStrikeCells, nextStrikeCells: report.nextStrikeCells }));
    } finally { await runCleanupSteps(() => {
      if (helperStopped) { try { process.kill(helperPid, 'SIGCONT'); } catch (error) { if (error.code !== 'ESRCH') throw error; } }
    }, () => closeTerminals(t ? [t] : []), async () => { if (host) await host.close(); }); }
}
