import "../../../fixtures/test-guard.mjs";
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { setImmediate as hostTurn } from 'node:timers/promises';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { sampleOwnedPalette } from '../../../../src/themes/owned-palette.ts';
import { PiTerminal } from "../../../fixtures/terminal/terminal-harness.mjs";
import { closeTerminals, runCleanupSteps } from "../../../fixtures/terminal/terminal-cleanup.mjs";
import { reaped } from "../../../fixtures/native/shared-syntax-host.mjs";
import { assertSyntaxStockReference } from "../../../fixtures/syntax/syntax-stock-reference.mjs";
import { nativeReady, semanticStyle, semanticPhaseReady, semanticSourceContext } from "../../../fixtures/syntax/syntax-observation.mjs";
import { prepareSyntaxNative, inputs, scenario, traffic, persisted, stats, sourceColors, body, assertRestoredFilePreview, work, finish, settledStats, waitForProviderLoss, captureThenRenderDiagnostics, stockReference, syntaxReady, savedThemeSession, themeForegrounds, expectedThemeColors, expressionForeground, expressionAttributes, initialThemeStats, retainedNativeThemeStats, themeMarkers, chooseTheme, shebangScenario, shebangContextColors, shebangStringColors } from "../../../fixtures/syntax/syntax-cli-support.mjs";

const { binary, fixture, descriptor } = await prepareSyntaxNative();

for (const mode of ['fullscreen', 'regular']) test(`occipital CLI: actual ${mode} startup, args completion, warm/resize/off and exact traffic replay`,
  { timeout: 120000 }, async () => {
    const terminals = [], create = (name, options) => { const t = new PiTerminal(`syntax-${mode}-${name}`, { mode, ...options }); terminals.push(t); return t; };
    try {
      const native = create('native', { tidyUi: false, extraEnv: descriptor, extensions: [fixture] });
      const shown = await scenario(native, true), nativeTraffic = traffic(native), nativeData = persisted(shown), baseline = shown.sample;
      const session = shown.session, originalBytes = readFileSync(session);
      assert.deepEqual(work(await settledStats(native, 'warm-before')), work(baseline), 'explicit component diagnostics cannot complete additional cold adoption work');
      sourceColors(shown);
      assert.ok(baseline.localWork.sourceSegments > 0, 'cold source measurement is observable');
      assert.ok(baseline.localWork.prefixScalarReads > 0, 'cold historical scalar proof is observable');
      assert.ok(shown.tools.every(tool => !('tinyLines' in tool) && !('narrowLines' in tool)), 'syntax snapshots stay at the physical width');
      assert.equal(baseline.counts.acquisitions, 1); assert.equal(baseline.counts.piBridges, 0); assert.equal(baseline.source.globalUnsettledJobs, 0);
      assert.ok(baseline.source.dispatches >= 4); assert.match(body(shown).map(t => t.lines.join('\n')).join('\n'), /const x=2;/);
      for (const width of [60, 100]) { await native.resize(width); await native.capture(`syntax-width-${width}`); }
      const warmed = await settledStats(native, 'warm-after'); assert.deepEqual(work(warmed), work(baseline)); assert.equal(warmed.counts.piBridges, 0);
      assert.deepEqual(body(await native.capture('syntax-back-wide')), body(shown));
      await native.openTidyMenu(); await native.selectTidyItem('Code color theme'); await native.closeTidyMenu();
      const menu = await settledStats(native, 'menu-cancel'); assert.deepEqual(work(menu), work(baseline)); assert.equal(menu.counts.acquisitions, 1);
      const pid = baseline.transports[0].pid;
      await native.openTidyMenu(); await native.selectTidyItem('Status & troubleshooting');
      await native.selectTidyItem('Use Occipital highlighting');
      // Configuration can be written before the synchronized terminal frame ends.
      const disabledMenu = await native.captureFrame('syntax-menu-off',
        () => native.tidyRows().some(row => /Use Occipital highlighting\s+Off/u.test(row)), 'complete same overlay after native disable');
      assert.ok(disabledMenu.screen.some(row => /Use Occipital highlighting\s+Off/u.test(row)), 'same real overlay survives native disable: ' + native.output);
      await native.closeTidyMenu();
      const disabled = await settledStats(native, 'native-off'); assert.ok(disabled.transports.every(t => t.childState === 'exited'));
      await native.appearance(false); const off = await stats(native, 'master-off');
      assert.ok(off.transports.every(t => t.childState === 'exited' && t.retainedBytes === 0 && t.liveTimers === 0));
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
      await native.appearance(true); const reenabledPreview = await captureThenRenderDiagnostics(native, 'syntax-reenabled-preview');
      assertRestoredFilePreview(reenabledPreview);
      native.send('\x0f'); await native.settle();
      const reenabled = await captureThenRenderDiagnostics(native, 'syntax-reenabled');
      assert.deepEqual(body(reenabled), body(shown));
      const afterOn = await settledStats(native, 'master-on'); assert.equal(afterOn.counts.acquisitions, 1, 'session-native-off survives full adapter reinstall');
      assert.ok(afterOn.source.piSourceRecords > 0, 'post-reinstall diagnostics describe the current fallback owner, not the disposed native controller');
      assert.ok(afterOn.controller > baseline.controller, 'a genuinely new attached owner is measured');
      assert.equal(afterOn.client.enabled, false);
      const workspace = native.work; await finish(native);
      const replay = create('replay', { session, workspace, extraEnv: descriptor, extensions: [fixture] });
      await replay.ready();
      const replayPreview = await captureThenRenderDiagnostics(replay, 'syntax-replay-preview');
      assertRestoredFilePreview(replayPreview);
      replay.send('\x0f'); await replay.settle();
      const replayed = await captureThenRenderDiagnostics(replay, 'syntax-replay'), replayStats = replayed.sample;
      assert.ok(nativeReady(replayStats) && replayStats.source.dispatches > 0, 'native source work accepted after asynchronous replay startup');
      assert.deepEqual(persisted(replayed), nativeData); assert.deepEqual(body(replayed), body(shown));
      assert.equal(replay.events().filter(e => ['call', 'result', 'model_context', 'provider_error'].includes(e.type)).length, 0);
      assert.deepEqual(work(await settledStats(replay, 'replay')), work(replayStats), 'replay component diagnostics do not warm the natural baseline');
      assert.equal(replayStats.source.globalUnsettledJobs, 0);
      assert.ok(replayStats.source.dispatches > 0, 'native source work accepted after asynchronous replay startup');
      // Completed replay files may use exact Pi fallback before the helper is ready.
      await replay.capture('syntax-replay-warm'); const replayWarm = await settledStats(replay, 'replay-warm');
      assert.deepEqual(work(replayWarm), work(replayStats)); assert.equal(replayWarm.counts.piBridges, replayStats.counts.piBridges);
      console.log(JSON.stringify({ mode, native: native.output, replay: replay.output, nativeWork: work(baseline), replayWork: work(replayStats),
        coldReplayPiBridges: replayStats.counts.piBridges, warmNativeDelta: 0, warmReplayDelta: 0 }));
      await finish(replay);
      assert.ok(readFileSync(session).equals(originalBytes), 'replay preserves the original session bytes');
      assertSyntaxStockReference(await stockReference(mode), { traffic: nativeTraffic, persisted: nativeData });
    } finally { await closeTerminals(terminals); }
  });

test('occipital CLI: edit shebang language selection colors split context by side and unified context by the new grammar',
  { timeout: 90000 }, async () => {
    const terminal = new PiTerminal('syntax-shebang-sides', { mode: 'fullscreen', dimensions: { columns: 140, rows: 120 },
      extensions: [fixture], extraEnv: { ...descriptor, TIDY_UI_TEST_EMPTY_BASH: '1' } });
    try {
      const split = await shebangScenario(terminal), splitColors = shebangContextColors(split);
      assert.equal(splitColors.length, 3, 'write source plus both physical split sides contain the shared context');
      assert.equal(splitColors[0], splitColors[1], 'old edit context uses the Python grammar from the original write');
      assert.notEqual(splitColors[1], splitColors[2], 'new Bash grammar changes the right-hand context paint');
      const events = terminal.events();
      const bashSource = events.filter(event => event.type === 'syntax_native_dispatch' && event.kind === 'source')
        .flatMap(event => event.payload.sources ?? []).find(source => source.text.includes('BASH_NO_SHEBANG_HINT'));
      assert.ok(bashSource, 'the Bash command is actually offered as SOURCE');
      assert.equal(bashSource.hint.language, 'bash');
      assert.equal(Object.hasOwn(bashSource.hint, 'shebang_language'), false, 'SOURCE carries no shebang-specific field');
      const pythonContext = semanticSourceContext(events, 'same', 'python'), bashContext = semanticSourceContext(events, 'same', 'bash');
      assert.ok(pythonContext, 'successful SOURCE reply contains the old Python string scope');
      assert.ok(bashContext, 'successful SOURCE reply contains the new Bash string scope');
      assert.notDeepEqual(pythonContext, bashContext, 'the two actual grammars classify the shared string through different contexts');
       assert.ok(Array.isArray(pythonContext) && pythonContext.length > 0, 'Python string scopes have a nonempty protocol context path');
       assert.ok(Array.isArray(bashContext) && bashContext.length > 0, 'Bash string scopes have a nonempty protocol context path');
      const stringPaint = shebangStringColors(split);
      assert.equal(stringPaint.colors.length, 3);
      const pythonStyle = semanticStyle(events, 'same', 'pi', 'python'), bashStyle = semanticStyle(events, 'same', 'pi', 'bash');
      assert.ok(pythonStyle, 'the Python string context has a successful resolved STYLE reply');
      assert.ok(bashStyle, 'the Bash string context has a successful resolved STYLE reply');
      const pythonString = expressionForeground(pythonStyle.expression, split, 'pi'), bashString = expressionForeground(bashStyle.expression, split, 'pi');
      assert.equal(stringPaint.colors[0], pythonString, 'write string paint matches the Python SOURCE and STYLE result');
      assert.equal(stringPaint.colors[1], pythonString, 'old split string paint matches the Python SOURCE and STYLE result');
      assert.equal(stringPaint.colors[2], bashString, 'new split string paint matches the Bash SOURCE and STYLE result');
      assert.equal(pythonString, stringPaint.expected, 'Python string paint is the independently expected Pi syntax-string role');
      assert.equal(bashString, stringPaint.expected, 'Bash string paint is the independently expected Pi syntax-string role');
      const unknownReply = events.find(event => event.type === 'syntax_native_reply' && event.kind === 'source'
        && event.reply.status === 'error' && event.reply.error?.code === 'unknown_syntax' && event.reply.error?.execution === 'not_started'
        && event.payload.sources?.some(source => source.text.includes('NO_SHEBANG_CONTROL')));
      assert.ok(unknownReply, 'the no-shebang control reaches the expected pre-parse unknown-syntax fallback');
      assert.ok(split.screen.some(row => row.includes('NO_SHEBANG_CONTROL')), 'the no-shebang card remains presented');
      assert.equal(events.filter(event => event.type === 'syntax_notify' && event.message.includes('unexpected error (unknown_syntax)')).length, 0,
        'ordinary no-start fallback does not create an unexpected-error notification');
      const before = split.sample;
      assert.ok(before.localWork.shebangFileSegments > 0, 'cold measurement includes the unique shebang-file marker, not only other syntax cards');
      await terminal.resize(100, 120);
      const unified = await captureThenRenderDiagnostics(terminal, 'shebang-unified'), unifiedColors = shebangContextColors(unified);
      assert.equal(unifiedColors.length, 2, 'write and one unified edit context are visible');
      assert.equal(unifiedColors[0], splitColors[0]);
      assert.equal(unifiedColors[1], splitColors[2], 'unified context uses the new-side grammar');
      const after = await settledStats(terminal, 'shebang-after-resize');
      assert.deepEqual(work(after), work(before), 'resize reuses parsed source work');
      assert.equal(after.localWork.shebangFileSegments, before.localWork.shebangFileSegments, 'resize repeats no shebang-file measurement');
      assert.deepEqual(after.localWork, before.localWork, 'resize repeats no other file measurement or source-scalar reads');
      assert.equal(after.client.provider.kind, 'owned');
      console.log(JSON.stringify({ shebangSplit: splitColors, shebangUnified: unifiedColors, warmResizeDelta: 0 }));
    } finally { await closeTerminals([terminal]); }
  });

test('occipital CLI: provider readiness waits for the actual acquired/publication state, not terminal silence',
  { timeout: 30000 }, async () => {
    const terminal = new PiTerminal('syntax-acquisition-gated', { mode: 'fullscreen', extensions: [fixture],
      extraEnv: { ...descriptor, TIDY_UI_TEST_SYNTAX_ACQUIRE_GATE: '1' } });
    try {
      await terminal.ready(); await terminal.event('syntax_acquire_gate');
      const early = await stats(terminal, 'gated-early'); assert.equal(early.counts.describeReplies, 0);
      let completed = false;
      const waiting = syntaxReady(terminal).then(() => { completed = true; }, error => { completed = true; return error; });
      await hostTurn(); await terminal.settle();
      assert.equal(completed, false, 'a later ordinary receipt cannot finish the held provider observation');
      assert.equal([...terminal.nativeRequests.values()].filter(request => request.type === 'capture').length, 1, 'the pending capture remains correlated');
      writeFileSync(`${terminal.output}/syntax-acquire-go`, 'go');
      const failure = await waiting; if (failure) throw failure;
      const current = await stats(terminal, 'gated-early');
      assert.equal(current.counts.describeReplies, 1, 'reusing a diagnostic label observes the newly admitted helper');
      await finish(terminal);
    } finally { await closeTerminals([terminal]); }
  });

for (const mode of ['fullscreen', 'regular']) test(`occipital CLI: ${mode} input and tool progress with held real file replies and no duplicate Pi classification`,
  { timeout: 120000 }, async () => {
    const terminal = new PiTerminal(`syntax-held-${mode}`, { mode, tidyUi: false, extensions: [fixture],
      extraEnv: { ...descriptor, TIDY_UI_TEST_SYNTAX_REPLY_GATE: '1' } });
    let run;
    try {
      run = scenario(terminal, true, false).then(value => ({ value }), error => ({ error }));
      await terminal.event('syntax_reply_tool_gate'); await terminal.event('syntax_reply_held');
      const actualReply = terminal.events().find(e => e.type === 'syntax_reply_held');
      assert.equal(actualReply.payload.op, 'highlight'); assert.equal(actualReply.payload.sources.length, 1);
      assert.equal(actualReply.payload.sources[0].text, 'const x=1;\n');
      assert.equal(Buffer.byteLength(actualReply.payload.sources[0].text), 11);
      assert.equal(actualReply.reply.status, 'ok');
      const before = await stats(terminal, 'held-before');
      assert.equal(before.node, inputs.node.version);
      assert.equal(before.pendingHeldReplies, 1); assert.equal(before.counts.heldReplies, 1);
      assert.equal(before.counts.deliveredReplies, 0); assert.equal(before.source.globalUnsettledJobs, 1);
      assert.equal(before.counts.piCaptures, 0); assert.equal(before.counts.piBridges, 0);
      assert.deepEqual(terminal.events().filter(e => e.type === 'result').map(e => e.name), ['bash', 'write']);
      terminal.send('HELD_REPLY_DRAFT');
      await terminal.captureFrame('held-input', () => terminal.screen().some(row => row.includes('HELD_REPLY_DRAFT')),
        'physical editable input while the native reply is unsettled');
      terminal.send('\x15'); await terminal.settle();
      for (const width of [60, 100]) {
        await terminal.resize(width, 80);
        const resized = await terminal.capture(`held-before-width-${width}`);
        assert.equal(resized.editor.text, '');
      }
      const warm = await stats(terminal, 'held-warm');
      assert.deepEqual(work(warm), work(before)); assert.equal(warm.counts.piCaptures, 0); assert.equal(warm.counts.piBridges, 0);
      assert.equal(warm.pendingHeldReplies, 1); assert.equal(warm.counts.deliveredReplies, 0);
      writeFileSync(`${terminal.output}/syntax-reply-tool-go`, 'go');
      const result = await run; run = undefined;
      if (result.error) throw result.error;
      const held = result.value;
      await terminal.waitForFrame(() => terminal.screen().some(row => row.includes('const x=2;')),
        'full source becomes physically visible while the native reply is still held');
      const after = await stats(terminal, 'held-after-tool');
      assert.deepEqual(terminal.events().filter(e => e.type === 'call').map(e => e.name), ['bash', 'write', 'edit']);
      assert.deepEqual(terminal.events().filter(e => e.type === 'result').map(e => e.name), ['bash', 'write', 'edit']);
      assert.ok(after.pendingHeldReplies >= 1); assert.ok(after.source.globalUnsettledJobs >= 1);
      assert.equal(after.counts.deliveredReplies, 0); assert.equal(after.counts.piCaptures, 0); assert.equal(after.counts.piBridges, 0);
      for (const width of [60, 100]) { await terminal.resize(width); await terminal.capture(`held-after-width-${width}`); }
      const stillHeld = await stats(terminal, 'held-after-warm');
      assert.deepEqual(work(stillHeld), work(after)); assert.equal(stillHeld.counts.piCaptures, 0); assert.equal(stillHeld.counts.piBridges, 0);
      assert.equal(stillHeld.counts.deliveredReplies, 0);
      writeFileSync(`${terminal.output}/syntax-reply-go`, 'go');
      const done = await settledStats(terminal, 'delivered', nativeReady);
      assert.equal(done.pendingHeldReplies, 0); assert.equal(done.counts.deliveredReplies, done.counts.heldReplies);
      assert.equal(done.counts.piCaptures, 0); assert.equal(done.counts.piBridges, 0);
      const colored = await captureThenRenderDiagnostics(terminal, 'delivered-colors'); sourceColors(colored);
      assert.deepEqual(colored.branch, held.branch, 'classification delivery changes no saved session data');
      const reference = await stockReference(mode);
      assertSyntaxStockReference(reference, { traffic: traffic(terminal), persisted: persisted(held) });
      console.log(JSON.stringify({ heldReplies: terminal.output, stock: reference.output,
        observations: [before, after, done].map(snapshot => ({ node: snapshot.node, counts: snapshot.counts,
          pendingHeldReplies: snapshot.pendingHeldReplies, work: work(snapshot), unsettledJobs: snapshot.source.globalUnsettledJobs,
          pid: snapshot.transports[0].pid })) }));
      await finish(terminal);
    } finally {
      await runCleanupSteps(
        () => writeFileSync(`${terminal.output}/syntax-reply-tool-go`, 'go'),
        () => writeFileSync(`${terminal.output}/syntax-reply-go`, 'go'),
        () => run,
        () => closeTerminals([terminal]),
      );
    }
  });

for (const mode of ['fullscreen', 'regular']) test(`occipital CLI: ${mode} gradual argument abort preserves prefix, stock traffic and warm work`,
  { timeout: 60000 }, async () => {
    const terminals = [], create = (name, options) => {
      const terminal = new PiTerminal(name, { mode, extraEnv: descriptor, ...options });
      terminals.push(terminal); return terminal;
    };
    try {
      const live = create(`syntax-abort-${mode}`, { extensions: [fixture] });
      const abort = async terminal => {
        await terminal.ready(); if (terminal === live) await syntaxReady(terminal);
        terminal.send('run syntax-cards\r');
        await terminal.event('syntax_prefix');
        await terminal.capture('abort-first-prefix');
        writeFileSync(`${terminal.output}/syntax-prefix-go-0`, 'go');
        await terminal.event('syntax_prefix', 2);
        const pending = await terminal.capture('abort-completed-line');
        assert.equal(pending.tools[0].argsComplete, false); assert.equal(pending.tools[0].executionStarted, false);
        if (terminal === live) {
          const s = await settledStats(terminal, 'abort-prefix-ready', nativeReady);
          assert.equal(s.source.committedLineCalls, 1); assert.equal(s.source.committedLineBytes, 25);
          assert.equal(s.counts.piBridges, 0);
        }
        terminal.send('\x1b'); await terminal.event('agent_end'); await terminal.settle();
        assert.equal(terminal.events().filter(e => e.type === 'provider_error').length, 1);
      };
      await abort(live);
      const stock = create(`syntax-abort-stock-${mode}`, { tidyUi: false });
      await abort(stock);
      const baseline = await stock.capture('aborted'), stockTraffic = traffic(stock);
      await stock.close();
      assert.equal(stock.closed, true, 'completed stock abort is reaped before the fallback control starts');
      const fallback = create(`syntax-abort-fallback-${mode}`, { tidyUi: true });
      await abort(fallback);
      const neutral = await fallback.capture('aborted'), fallbackTraffic = traffic(fallback);
      await fallback.close();
      const aborted = await captureThenRenderDiagnostics(live, 'aborted');
      assert.deepEqual(traffic(live), stockTraffic); assert.deepEqual(fallbackTraffic, stockTraffic);
      assert.equal(traffic(live).filter(e => e.type === 'call').length, 0);
      assert.equal(traffic(live).filter(e => e.type === 'result').length, 0);
      assert.equal(traffic(live).filter(e => e.type === 'model_context').length, 1);
      assert.deepEqual(persisted(aborted), persisted(baseline)); assert.deepEqual(persisted(neutral), persisted(baseline));
      // Wall-clock timestamp and Pi's recorded elapsed duration vary across independent runs.
      const assistant = dump => dump.branch.filter(e => e.type === 'message' && e.message.role === 'assistant')
        .map(({ message: { timestamp, durationMs, ...message } }) => message);
      const raw = dump => dump.tools.map(({ name, args, content, details, structuredContent, isError, argsComplete, executionStarted, partial }) =>
        ({ name, args, content, details, structuredContent, isError, argsComplete, executionStarted, partial }));
      assert.equal(assistant(aborted).length, 1); assert.equal(assistant(aborted)[0].stopReason, 'aborted');
      assert.deepEqual(assistant(aborted), assistant(baseline)); assert.deepEqual(assistant(neutral), assistant(baseline));
      assert.deepEqual(raw(aborted), raw(baseline)); assert.deepEqual(raw(neutral), raw(baseline));
      assert.equal(raw(aborted)[0].args.command, "printf 'SYNTAX_OUTPUT\\n'\n");
      assert.ok(body(neutral)[0].lines.some(row => /^ ┃/.test(row)), 'neutral control really installs the existing pi-tidy-ui card');
      assert.deepEqual(body(aborted), body(neutral), 'native syntax preserves the existing pi-tidy-ui frame and abort presentation');
      assert.ok(body(aborted)[0].lines.some(row => row.includes("printf 'SYNTAX_OUTPUT\\n'")));
      assert.ok(body(aborted)[0].lines.some(row => row.includes('[error: incomplete tool call]')));
       const before = aborted.sample;
      assert.equal(before.source.sourceRecords, 1, 'terminal argument abort retains one display-only source record');
       assert.ok(before.source.retention.retainedBytes > 0, 'retained colors remain budgeted until owner removal/off');
      assert.equal(before.source.remoteLeases, 0); assert.equal(before.source.pendingCloses, 0);
      assert.equal(before.counts.sourceRequests, 2, 'only the two genuine prefix SOURCE operations parse');
      assert.equal(before.counts.closeRequests, 1, 'abort sends one best-effort stream close');
      assert.ok(before.counts.styleRequests > 0, 'real v3 STYLE matching is counted separately');
      assert.equal(before.source.dispatches, before.counts.sourceRequests + before.counts.styleRequests + before.counts.closeRequests);
      for (const width of [40, 100]) { await live.resize(width); await live.capture(`abort-width-${width}`); }
      const after = await settledStats(live, 'abort-warm-after');
      assert.deepEqual(work(after), work(before)); assert.equal(after.counts.piBridges, 0);
      assert.equal(after.source.globalUnsettledJobs, 0);
      await finish(live);
      console.log(JSON.stringify({ abortCli: live.output, node: after.node, mode, bytes: 25, calls: 0, results: 0, contexts: 1,
        committedLineCalls: after.source.committedLineCalls, warmDelta: 0 }));
    } finally { await closeTerminals(terminals); }
  });

for (const mode of ['fullscreen', 'regular']) test(`occipital CLI: ${mode} historical Bash tail stays colored across held append, new grapheme and abort`,
  { timeout: 90000 }, async () => {
    const live = new PiTerminal(`bash-prefix-${mode}`, { mode, extensions: [fixture], extraEnv: { ...descriptor, TIDY_UI_TEST_BASH_REPLY_GATE: '1' } });
    const stock = new PiTerminal(`bash-prefix-stock-${mode}`, { mode, tidyUi: false, extraEnv: descriptor });
    let replay, prefixNativeWork;
    const fg = (dump, role) => { const match = dump.summaryStyles[role].match(/38;2;(\d+);(\d+);(\d+)m/); assert.ok(match); return Number(match[1]) * 65536 + Number(match[2]) * 256 + Number(match[3]); };
    const cells = dump => {
      const y = dump.screen.findLastIndex(row => row.includes('STABLE_text e')); assert.ok(y >= 0, 'latest Bash text is physically visible');
      const x = dump.screen[y].indexOf('STABLE_text e');
      return { prefix: dump.cells[y][x], last: dump.cells[y][x + 'STABLE_text '.length], next: dump.cells[y][x + 'STABLE_text '.length + 1] };
    };
    try {
      for (const terminal of [live, stock]) {
        await terminal.ready(); if (terminal === live) await syntaxReady(terminal);
        terminal.send('run bash-prefix-contract\r'); await terminal.event('bash_contract_prefix');
        await terminal.capture('pointer-prefix-initial');
        if (terminal === live) {
          const ready = await settledStats(live, 'prefix-native', s => nativeReady(s) && s.source.tailCalls === 1);
          assert.equal(ready.source.committedLineCalls, 0); assert.equal(ready.source.committedLineBytes, 0);
          prefixNativeWork = ready.localWork;
          assert.ok(prefixNativeWork.sourceSegments > 0); assert.ok(prefixNativeWork.prefixScalarReads > 0, 'actual initial basis scalar reads are observable');
          const shown = await live.capture('pointer-prefix-colored');
          assert.equal(cells(shown).prefix.fg, fg(shown, 'syntaxString'));
        }
        writeFileSync(join(terminal.output, 'bash-contract-go-0'), 'go'); await terminal.event('bash_contract_prefix', 2);
        if (terminal === live) await live.event('bash_contract_reply_held');
        const appended = await terminal.capture('pointer-prefix-held');
        assert.equal(appended.tools[0].args.command, ": 'STABLE_text é界");
        assert.equal(appended.tools[0].argsComplete, false); assert.equal(appended.tools[0].executionStarted, false);
        if (terminal === live) {
          const vector = cells(appended);
          assert.equal(vector.prefix.fg, fg(appended, 'syntaxString')); assert.equal(vector.last.text, 'é');
          assert.equal(vector.last.fg, fg(appended, 'syntaxString'), 'new combining mark inherits the matching first scalar');
          assert.equal(vector.next.text, '界'); assert.equal(vector.next.fg, fg(appended, 'toolTitle'), 'entire new wide glyph is neutral');
          const before = await stats(live, 'prefix-held-before');
          assert.ok(before.localWork.sourceSegments > prefixNativeWork.sourceSegments, 'changed source actually exercises measurement');
          assert.ok(before.localWork.prefixScalarReads > prefixNativeWork.prefixScalarReads, 'changed source exercises real historical prefix reads before warm baselines');
          assert.equal(before.pendingHeldReplies, 1); assert.equal(before.counts.sourceRequests, 2); assert.equal(before.source.tailCalls, 1);
          assert.equal(before.counts.closeRequests, 0); assert.ok(before.counts.styleRequests > 0, 'initial tail had a real STYLE resolution');
          for (let i = 0; i < 3; i++) {
            const hot = await live.capture(`pointer-prefix-held-warm-${i}`);
            assert.equal(cells(hot).prefix.fg, fg(hot, 'syntaxString'));
          }
          const after = await stats(live, 'prefix-held-after'); assert.deepEqual(work(after), work(before)); assert.equal(after.counts.piBridges, 0);
        }
        writeFileSync(join(terminal.output, 'bash-contract-go-1'), 'go'); await terminal.event('bash_contract_prefix', 3);
        await terminal.capture('pointer-prefix-coalesced');
        terminal.send('\x1b'); await terminal.event('agent_end'); await terminal.settle();
      }
      await settledStats(live, 'prefix-aborted-settled', s => s.source.globalUnsettledJobs === 0 && s.source.remoteLeases === 0 && s.pendingHeldReplies === 0);
      const aborted = await captureThenRenderDiagnostics(live, 'pointer-prefix-aborted'), baseline = await stock.capture('pointer-prefix-aborted');
      assert.equal(cells(aborted).prefix.fg, fg(aborted, 'syntaxString'));
      assert.ok(body(aborted)[0].lines.some(row => row.includes('[error: incomplete tool call]')));
      assert.deepEqual(traffic(live), traffic(stock)); assert.deepEqual(persisted(aborted), persisted(baseline));
      await stock.close();
      const raw = dump => dump.tools.map(({ name, args, content, details, structuredContent, isError, argsComplete, executionStarted, partial }) =>
        ({ name, args, content, details, structuredContent, isError, argsComplete, executionStarted, partial }));
      assert.deepEqual(raw(aborted), raw(baseline)); assert.equal(traffic(live).filter(e => e.type === 'call' || e.type === 'result').length, 0);
      const before = aborted.sample;
      assert.equal(before.source.sourceRecords, 1); assert.equal(before.counts.sourceRequests, 2); assert.equal(before.counts.closeRequests, 1); assert.equal(before.counts.heldBashReplies, 1);
      for (const width of [60, 100]) {
        await live.resize(width); const resized = await live.capture(`pointer-prefix-frozen-${width}`);
        assert.equal(cells(resized).prefix.fg, fg(resized, 'syntaxString'));
      }
      const after = await settledStats(live, 'prefix-frozen-after'); assert.deepEqual(work(after), work(before)); assert.equal(after.counts.piBridges, 0);
      await finish(live);
      const sessionBytes = readFileSync(aborted.session);
      replay = new PiTerminal(`bash-prefix-replay-${mode}`, { mode, session: aborted.session, extensions: [fixture], extraEnv: descriptor });
      await replay.ready(); await syntaxReady(replay);
       const replayStats = await settledStats(replay, 'prefix-replay-colored', s => nativeReady(s) && s.counts.sourceRequests === 1 && s.source.decodedBytes > 0);
       const replayed = await captureThenRenderDiagnostics(replay, 'pointer-prefix-replayed');
       assert.equal(cells(replayed).prefix.fg, fg(replayed, 'syntaxString'), 'restored incomplete call is freshly colored as static saved text');
      assert.deepEqual(body(replayed), body(aborted), 'replay changes no latest command glyphs or incomplete-call geometry');
      assert.deepEqual(raw(replayed), raw(aborted));
      assert.equal(traffic(replay).length, 0, 'replay performs no model or tool work');
      assert.deepEqual(readFileSync(aborted.session), sessionBytes);
       assert.equal(replayStats.counts.sourceRequests, 1, 'one finite new-owner SOURCE, not a continuing abandoned stream');
        assert.ok(replayStats.counts.styleRequests > 0); assert.equal(replayStats.counts.closeRequests, 0);
       assert.equal(replayStats.source.remoteLeases, 0); assert.equal(replayStats.counts.piBridges, 0);
        const replayMaterialized = replayed.sample;
        for (const width of [60, 100]) {
          await replay.resize(width);
         const warmReplay = await replay.capture(`pointer-prefix-replayed-warm-${width}`);
         assert.equal(cells(warmReplay).prefix.fg, fg(warmReplay, 'syntaxString'));
       }
       const replayAfter = await settledStats(replay, 'prefix-replay-warm'); assert.deepEqual(work(replayAfter), work(replayMaterialized));
       assert.equal(traffic(replay).length, 0); assert.deepEqual(readFileSync(aborted.session), sessionBytes);
      await finish(replay);
      console.log(JSON.stringify({ historicalBash: live.output, stock: stock.output, replay: replay.output, node: after.node, mode, heldReplies: 1,
        committedLineCalls: 0, tailCalls: after.source.tailCalls, warmNativeDelta: 0, calls: 0, results: 0, coloredAfterAbort: true, restoredSourceRequests: replayAfter.counts.sourceRequests, restoredStyleRequests: replayAfter.counts.styleRequests, coloredAfterReopen: true }));
    } finally { await runCleanupSteps(() => live.close(), () => stock.close(), () => replay?.close(),
        () => live.dispose(), () => stock.dispose(), () => replay?.dispose()); }
  });

for (const mode of ['fullscreen', 'regular']) test(`occipital CLI: ${mode} online wait resumes both restored and connection-loss Bash demands`,
  { timeout: 120000 }, async () => {
    const directory = await mkdtemp(resolve('.test-artifacts/online-wait-session-'));
    const manager = SessionManager.create(directory, join(directory, 'sessions'));
    manager.appendModelChange('tidy-ui-offline', 'scripted'); manager.appendThinkingLevelChange('off');
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
    const savedFirst = ": 'ONLINE_WAIT_FIRST", savedSecond = "printf 'ONLINE_WAIT_SECOND\\n'";
    let timestamp = 0;
    const assistant = (id, command, stopReason) => ({ role: 'assistant', content: [{ type: 'toolCall', id, name: 'bash', arguments: { command } }],
      api: 'openai-completions', provider: 'tidy-ui-offline', model: 'scripted', usage, stopReason, timestamp: ++timestamp,
      ...(stopReason === 'error' ? { errorMessage: 'WebSocket closed 1000' } : {}) });
    manager.appendMessage({ role: 'user', content: [{ type: 'text', text: 'saved interrupted call' }], timestamp: ++timestamp });
    manager.appendMessage(assistant('saved-first', savedFirst, 'error'));
    manager.appendMessage({ role: 'user', content: [{ type: 'text', text: 'saved successful call' }], timestamp: ++timestamp });
    manager.appendMessage(assistant('saved-second', savedSecond, 'toolUse'));
    manager.appendMessage({ role: 'toolResult', toolCallId: 'saved-second', toolName: 'bash', content: [{ type: 'text', text: 'saved second result' }], details: { exit_code: 0 }, isError: false, timestamp: ++timestamp });
    const session = manager.getSessionFile(), original = readFileSync(session);
    const terminal = new PiTerminal(`online-wait-${mode}`, { mode, session, extensions: [fixture],
      extraEnv: { ...descriptor, TIDY_UI_TEST_SYNTAX_ACQUIRE_GATE: '1' } });
    const stock = new PiTerminal(`online-wait-stock-${mode}`, { mode, session, extraEnv: descriptor });
    const raw = dump => dump.tools.map(({ name, args, content, details, isError, argsComplete, executionStarted, partial }) =>
      ({ name, args, content, details, isError, argsComplete, executionStarted, partial }));
    const rgb = (dump, role) => { const match = dump.summaryStyles[role].match(/38;2;(\d+);(\d+);(\d+)m/); assert.ok(match); return Number(match[1]) * 65536 + Number(match[2]) * 256 + Number(match[3]); };
    const color = (dump, marker, role) => {
      const y = dump.screen.findIndex(row => row.includes(marker)); assert.ok(y >= 0, `physically visible ${marker}`);
      assert.equal(dump.cells[y][dump.screen[y].indexOf(marker)].fg, rgb(dump, role), marker);
    };
    try {
      await terminal.ready(); await terminal.event('syntax_acquire_gate'); await stock.ready();
      const early = await terminal.capture('online-wait-before-start'), baseline = await stock.capture('online-wait-stock-restored');
      assert.deepEqual(raw(early), raw(baseline)); assert.equal(early.tools.length, 2);
      assert.equal(early.tools[0].argsComplete, false); assert.equal(early.tools[0].executionStarted, false);
      color(early, 'ONLINE_WAIT_FIRST', 'toolTitle'); color(early, 'ONLINE_WAIT_SECOND', 'toolTitle');
      const before = await stats(terminal, 'online-wait-start-deferred');
      assert.notEqual(before.client.provider.availability, 'ready'); assert.equal(before.counts.describeReplies, 0); assert.equal(before.source.dispatches, 0);
      writeFileSync(join(terminal.output, 'syntax-acquire-go'), 'go');
      const started = await settledStats(terminal, 'online-wait-start-colored', s => nativeReady(s) && s.counts.sourceRequests === 2 && s.source.decodedBytes > 0
        && ['ONLINE_WAIT_FIRST', 'ONLINE_WAIT_SECOND'].every(marker => semanticStyle(terminal.events(), marker, 'pi')));
      const colored = await captureThenRenderDiagnostics(terminal, 'online-wait-start-colored');
      color(colored, 'ONLINE_WAIT_FIRST', 'syntaxString'); color(colored, 'ONLINE_WAIT_SECOND', 'syntaxString');
      assert.deepEqual(raw(colored), raw(early)); assert.deepEqual(readFileSync(session), original);
      assert.equal(terminal.events().filter(e => ['call', 'result', 'model_context', 'provider_error'].includes(e.type)).length, 0, 'owned restore adds no traffic before live turns');
      assert.equal(stock.events().filter(e => ['call', 'result', 'model_context', 'provider_error'].includes(e.type)).length, 0, 'stock restore adds no traffic before live turns');
      assert.equal(started.source.preparedBytes, Buffer.byteLength(savedFirst) + Buffer.byteLength(savedSecond));
      assert.equal(started.counts.piBridges, 0); assert.equal(started.source.remoteLeases, 0);
      const oldPid = started.transports[0].pid, lossStart = terminal.events().length;
      rmSync(join(terminal.output, 'syntax-acquire-go')); process.kill(oldPid, 'SIGKILL');
      await reaped(oldPid);
      await waitForProviderLoss(terminal, started, lossStart);
      const lost = await stats(terminal, 'online-wait-recovery-idle');
      assert.equal(lost.client.provider.availability, 'unavailable'); assert.equal(lost.counts.acquisitions, 1);
      assert.equal(lost.transports[0].pid, oldPid); assert.equal(lost.transports[0].childState, 'exited');
      assert.throws(() => process.kill(oldPid, 0), { code: 'ESRCH' });
      assert.deepEqual([lost.broker.sharedAttempts, lost.broker.ownedAttempts, lost.broker.reconnectAttempts],
        [started.broker.sharedAttempts, started.broker.ownedAttempts, started.broker.reconnectAttempts], 'idle loss starts no provider attempt');
      assert.deepEqual(work(lost), work(started));
      // The first new command supplies the missing work that permits recovery.
      for (let round = 0; round < 2; round++) for (const current of [terminal, stock]) {
        current.send('run user-card\r'); await current.event('agent_end', round + 1); await current.settle();
      }
      await terminal.event('syntax_acquire_gate', 2);
      const pending = await terminal.capture('online-wait-recovery-pending'), stockAfter = await stock.capture('online-wait-stock-after'), stockTraffic = traffic(stock);
      assert.deepEqual(raw(pending), raw(stockAfter)); assert.deepEqual(traffic(terminal), stockTraffic);
      assert.deepEqual(persisted(pending), persisted(stockAfter));
      await stock.close();
      const demanded = pending.tools.filter(tool => tool.name === 'bash').slice(2); assert.equal(demanded.length, 2);
      const paused = await stats(terminal, 'online-wait-recovery-demanded');
      assert.notEqual(paused.client.provider.availability, 'ready'); assert.equal(paused.counts.acquisitions, 2);
      const { localWork: demandedLocal, ...pausedNative } = work(paused), { localWork: originalLocal, ...originalNative } = work(started);
      assert.deepEqual(pausedNative, originalNative, 'new local commands admit no native work while the provider is unavailable');
      assert.ok(demandedLocal.sourceSegments > originalLocal.sourceSegments, 'new commands and output legitimately prepare their own measurements');
      assert.equal(demandedLocal.prefixScalarReads, originalLocal.prefixScalarReads, 'saved historical prefix proof is not repeated by new demands');
      writeFileSync(join(terminal.output, 'syntax-acquire-go'), 'go');
      const recovered = await settledStats(terminal, 'online-wait-recovered', s => nativeReady(s) && s.counts.sourceRequests === 4 && s.source.sourceRecords === 4
        && semanticStyle(terminal.events(), 'USER_BASH_OUTPUT', 'pi'));
      const restored = await captureThenRenderDiagnostics(terminal, 'online-wait-recovered');
      color(restored, 'ONLINE_WAIT_FIRST', 'syntaxString'); color(restored, 'ONLINE_WAIT_SECOND', 'syntaxString');
      const rows = restored.screen.flatMap((row, y) => row.includes('printf') && row.includes('USER_BASH_OUTPUT') ? [y] : []);
      assert.equal(rows.length, 2, 'both recovery-deferred command strings, not their output rows, are visible');
      for (const y of rows) assert.equal(restored.cells[y][restored.screen[y].indexOf('USER_BASH_OUTPUT')].fg, rgb(restored, 'syntaxString'));
      assert.equal(recovered.source.preparedBytes, started.source.preparedBytes + demanded.reduce((sum, tool) => sum + Buffer.byteLength(tool.args.command), 0), 'no already-colored saved command is classified again');
      assert.equal(recovered.counts.piCaptures, 0); assert.equal(recovered.counts.piBridges, 0);
      assert.equal(recovered.counts.acquisitions, 2); assert.equal(recovered.source.remoteLeases, 0);
      const persistedBytes = readFileSync(session);
      const warm = restored.sample;
      for (const [index, width] of [60, 100, 100].entries()) {
        await terminal.resize(width); await terminal.capture(`online-wait-warm-${width}-${index}`);
      }
      const after = await settledStats(terminal, 'online-wait-warm-final'); assert.deepEqual(work(after), work(warm));
      assert.equal(after.counts.piCaptures, 0); assert.equal(after.counts.piBridges, 0);
      assert.deepEqual(readFileSync(session), persistedBytes); assert.deepEqual(raw(restored), raw(pending)); assert.deepEqual(traffic(terminal), stockTraffic);
      await finish(terminal);
      console.log(JSON.stringify({ onlineWait: terminal.output, stock: stock.output, node: recovered.node, mode, restoredSourceRequests: started.counts.sourceRequests,
        recoverySourceRequests: recovered.counts.sourceRequests - started.counts.sourceRequests, recoveryStyleRequests: recovered.counts.styleRequests - started.counts.styleRequests, redundantPreparedBytes: 0, warmNativeDelta: 0, piBridges: 0 }));
    } finally { await runCleanupSteps(() => terminal.close(), () => stock.close(), () => terminal.dispose(), () => stock.dispose(),
        () => rm(directory, { recursive: true, force: true })); }
  });

for (const mode of ['fullscreen', 'regular']) test(`occipital CLI: ${mode} restored Bash backlog colors newest cards before older cards`,
  { timeout: 120000 }, async () => {
    const directory = await mkdtemp(resolve('.test-artifacts/order-session-'));
    const manager = SessionManager.create(directory, join(directory, 'sessions'));
    manager.appendModelChange('tidy-ui-offline', 'scripted'); manager.appendThinkingLevelChange('off');
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
    const commands = Array.from({ length: 8 }, (_, i) => `printf 'ORDER_CARD_${i}\\n'`);
    let timestamp = 0;
    for (let i = 0; i < commands.length; i++) {
      manager.appendMessage({ role: 'user', content: [{ type: 'text', text: `saved card ${i}` }], timestamp: ++timestamp });
      manager.appendMessage({ role: 'assistant', content: [{ type: 'toolCall', id: `saved-order-${i}`, name: 'bash', arguments: { command: commands[i] } }],
        api: 'openai-completions', provider: 'tidy-ui-offline', model: 'scripted', usage, stopReason: i === 0 ? 'error' : 'toolUse', timestamp: ++timestamp,
        ...(i === 0 ? { errorMessage: 'WebSocket closed 1000' } : {}) });
      if (i) manager.appendMessage({ role: 'toolResult', toolCallId: `saved-order-${i}`, toolName: 'bash', content: [{ type: 'text', text: `saved result ${i}` }],
        details: { exit_code: 0 }, isError: false, timestamp: ++timestamp });
    }
    const session = manager.getSessionFile(), bytes = readFileSync(session);
    const terminal = new PiTerminal(`backlog-order-${mode}`, { mode, session, extensions: [fixture],
      extraEnv: { ...descriptor, TIDY_UI_TEST_SYNTAX_ACQUIRE_GATE: '1', TIDY_UI_TEST_SYNTAX_ORDER_GATE: '1' } });
    const stock = new PiTerminal(`backlog-order-stock-${mode}`, { mode, session, extraEnv: descriptor });
    const raw = dump => dump.tools.map(({ name, args, content, details, isError, argsComplete, executionStarted, partial }) =>
      ({ name, args, content, details, isError, argsComplete, executionStarted, partial }));
    const color = (dump, i, role) => {
      const marker = `ORDER_CARD_${i}`, y = dump.screen.findIndex(row => row.includes(marker));
      assert.ok(y >= 0, `physically visible ${marker}`);
      const match = dump.summaryStyles[role].match(/38;2;(\d+);(\d+);(\d+)m/); assert.ok(match);
      assert.equal(dump.cells[y][dump.screen[y].indexOf(marker)].fg, Number(match[1]) * 65536 + Number(match[2]) * 256 + Number(match[3]), marker);
    };
    try {
      await terminal.ready(); await terminal.event('syntax_acquire_gate'); await stock.ready();
      await terminal.resize(100, 160); await stock.resize(100, 160);
      const early = await terminal.capture('backlog-order-pending'), baseline = await stock.capture('backlog-order-stock');
      assert.equal(early.tools.length, commands.length); assert.deepEqual(raw(early), raw(baseline));
      await stock.close();
      writeFileSync(join(terminal.output, 'syntax-acquire-go'), 'go');
      await terminal.event('syntax_order_reply_held', 2);
      assert.deepEqual(terminal.events().filter(e => e.type === 'syntax_order_dispatch').map(e => e.payload.sources[0].text), commands.slice(-2).reverse());
      for (let batch = 0; batch < commands.length / 2; batch++) {
        const from = batch * 2;
        const held = await stats(terminal, `backlog-order-held-${batch}`);
        assert.equal(held.source.globalUnsettledJobs, 2); assert.equal(held.counts.orderDispatches, from + 2);
        for (const ordinal of [from + 1, from + 2]) writeFileSync(join(terminal.output, `syntax-order-go-${ordinal}`), 'go');
        // Two slots are available. Holding the next pair proves the previous pair
        // has released both slots; waiting for all work here would deadlock.
        const last = from + 2 === commands.length;
        if (!last) await terminal.event('syntax_order_reply_held', from + 4);
        const accepted = await (last ? settledStats : stats)(terminal, `backlog-order-accepted-${batch}`);
        assert.equal(accepted.source.decodedBytes,
          commands.slice(commands.length - from - 2).reduce((sum, text) => sum + Buffer.byteLength(text), 0));
        if (!batch) {
          const first = await terminal.capture('backlog-order-newest-first');
          color(first, 7, 'syntaxString'); color(first, 6, 'syntaxString');
          for (let i = 0; i < 6; i++) color(first, i, 'toolTitle');
          assert.deepEqual(raw(first), raw(early)); assert.deepEqual(readFileSync(session), bytes);
        }
        if (last) assert.equal(accepted.source.globalUnsettledJobs, 0);
      }
      const colored = await captureThenRenderDiagnostics(terminal, 'backlog-order-complete'), final = colored.sample;
      const dispatches = terminal.events().filter(e => e.type === 'syntax_order_dispatch');
      assert.deepEqual(dispatches.map(e => e.payload.sources[0].text), commands.toReversed());
      for (let i = 0; i < commands.length; i++) color(colored, i, 'syntaxString');
      assert.equal(final.counts.sourceRequests, commands.length, 'one finite SOURCE per restored logical command');
      assert.ok(final.counts.styleRequests > 0, 'shared context STYLE matching is not a ninth SOURCE');
      assert.equal(final.source.dispatches, final.counts.sourceRequests + final.counts.styleRequests);
      assert.equal(final.counts.piBridges, 0); assert.equal(final.source.remoteLeases, 0);
      assert.equal(final.source.preparedBytes, commands.reduce((sum, text) => sum + Buffer.byteLength(text), 0));
      for (const width of [60, 100]) { await terminal.resize(width); await terminal.capture(`backlog-order-warm-${width}`); }
      assert.deepEqual(work(await settledStats(terminal, 'backlog-order-warm-final')), work(final));
      assert.deepEqual(raw(colored), raw(baseline)); assert.deepEqual(readFileSync(session), bytes); assert.equal(traffic(terminal).length, 0);
      await terminal.quit('\x04');
      await finish(terminal);
      console.log(JSON.stringify({ backlogOrder: terminal.output, stock: stock.output, node: final.node, mode, cards: commands.length,
        order: dispatches.map(e => e.payload.sources[0].text), warmNativeDelta: 0, calls: 0, results: 0 }));
    } finally { await runCleanupSteps(() => terminal.close(), () => stock.close(), () => terminal.dispose(), () => stock.dispose(),
        () => rm(directory, { recursive: true, force: true })); }
  });

for (const mode of ['fullscreen', 'regular']) test(`occipital CLI: ${mode} local palette selection recolors Bash/write/edit cards without a second classifier`,
  { timeout: 120000 }, async () => {
    const { directory, cards, session, bytes } = await savedThemeSession();
    const terminal = new PiTerminal(`theme-all-cards-${mode}`, { mode, session, extensions: [fixture],
      extraEnv: { ...descriptor, TIDY_UI_TEST_THEME_OBSERVE: '1' } });
    const raw = dump => dump.tools.map(({ name, args, content, details, isError, argsComplete, executionStarted, partial }) =>
      ({ name, args, content, details, isError, argsComplete, executionStarted, partial }));
    const foregrounds = themeForegrounds;
    const colorValue = ink => { assert.equal(ink.kind, 'rgb'); return ink.r * 65536 + ink.g * 256 + ink.b; };
    try {
      await terminal.ready(); await terminal.resize(100, 160);
      await initialThemeStats(terminal, 'all-theme-initial');
      const initial = await retainedNativeThemeStats(terminal, 'all-theme-prerequisite');
      const baseline = await captureThenRenderDiagnostics(terminal, 'physical-theme-baseline');
      assert.equal(baseline.tools.length, cards.length); assert.ok(baseline.tools.every(tool => !('tinyLines' in tool)));
      foregrounds(baseline);
      for (const [phase, paletteId] of [['mocha', 'catppuccin-dark'], ['latte', 'catppuccin-light'], ['pi', 'pi']]) {
        const before = await settledStats(terminal, `all-theme-before-${phase}`);
        writeFileSync(join(terminal.output, 'syntax-theme-phase'), phase);
        await chooseTheme(terminal, paletteId);
        const after = await settledStats(terminal, `all-theme-${phase}`);
        assert.equal(after.client.effective.id, paletteId);
        assert.equal(after.node, process.env.PI_TEST_EXPECT_NODE ?? process.version);
        assert.equal(after.counts.sourceRequests, before.counts.sourceRequests, 'palette selection reuses every retained SOURCE');
        assert.equal(after.source.preparedBytes, before.source.preparedBytes);
        assert.equal(after.counts.styleRequests, before.counts.styleRequests, 'all local palettes reuse the same generic STYLE results');
        const dispatches = terminal.events().filter(event => event.type === 'syntax_native_dispatch' && event.phase === phase);
        assert.equal(dispatches.length, 0, 'changing a palette does not request another classifier or STYLE pass');
        const painted = await captureThenRenderDiagnostics(terminal, `physical-theme-${phase}`);
        assert.deepEqual(foregrounds(painted), expectedThemeColors(terminal, phase, painted, paletteId), `mixed-card physical colors for ${phase}`);
        const owned = paletteId === 'pi' ? undefined : sampleOwnedPalette(paletteId, 'truecolor');
        const vectors = themeMarkers.map((marker, i) => {
          const y = painted.screen.findIndex(row => row.includes(marker)), cell = painted.cells[y][painted.screen[y].indexOf(marker)];
          const resolved = semanticStyle(terminal.events(), marker); assert.ok(resolved, `actual generic semantic context for ${marker}`);
          const expression = resolved.expression, inherited = marker.startsWith('THEME_BASH') ? 'toolTitle' : 'toolOutput';
          assert.equal(cell.fg, expressionForeground(expression, painted, paletteId, inherited));
          const attributes = expressionAttributes(expression, painted, paletteId, inherited);
          assert.deepEqual([!!cell.bold, !!cell.italic, !!cell.underline], [!!(attributes & 1), !!(attributes & 2), !!(attributes & 4)]);
          assert.equal(cell.inverse, false);
          if (owned) {
            const roleName = i === 2 ? 'removedCode' : i === 3 ? 'addedCode' : 'code';
            const role = owned.roles[roleName];
            let background = expression.background;
            if (i === 2 || i === 3 || background.kind === 'inherit') background = role.background;
            else if (background.kind === 'binding') background = owned.bindings[background.slot].ink;
            assert.equal(cell.bg, colorValue(background), `selected owned palette ${roleName} background`);
          }
          return { marker, fg: cell.fg, bg: cell.bg, bold: !!cell.bold, italic: !!cell.italic, underline: !!cell.underline };
        });
        assert.deepEqual(raw(painted), raw(baseline)); assert.deepEqual(body(painted), body(baseline));
        const materialized = painted.sample;
        for (const [visit, width] of [100, 90, 100].entries()) {
          await terminal.resize(width, 160); await terminal.capture(`physical-theme-warm-${phase}-${width}-${visit}`);
        }
        const warm = await settledStats(terminal, `all-theme-warm-${phase}`);
        assert.deepEqual(work(warm), work(materialized)); assert.equal(warm.counts.piBridges, before.counts.piBridges);
        assert.equal(terminal.events().filter(e => ['call', 'result', 'model_context', 'provider_error'].includes(e.type)).length, 0);
        assert.ok(readFileSync(session).equals(bytes), 'palette selection and resize preserve the original session bytes');
        console.log(JSON.stringify({ allCardTheme: terminal.output, mode, phase, paletteId, node: after.node,
          sourceDelta: after.counts.sourceRequests - before.counts.sourceRequests, styleDelta: after.counts.styleRequests - before.counts.styleRequests,
          colors: foregrounds(painted), vectors, localWork: warm.localWork, warmDelta: 0 }));
      }
      await terminal.quit(String.fromCharCode(4));
      await finish(terminal);
    } finally { await runCleanupSteps(() => closeTerminals([terminal]), () => rm(directory, { recursive: true, force: true })); }
  });

for (const mode of ['fullscreen', 'regular']) test(`occipital CLI: ${mode} live edit cards repaint from retained generic results when the local palette changes`,
  { timeout: 120000 }, async () => {
    const terminal = new PiTerminal(`local-palette-live-edit-${mode}`, { mode, extensions: [fixture],
      extraEnv: { ...descriptor, TIDY_UI_TEST_THEME_OBSERVE: '1' } });
    try {
      const baseline = await scenario(terminal, true);
      const markers = ['SYNTAX_OUTPUT', 'x=1', 'x=2'];
      const colors = (dump, paletteId) => markers.map(marker => {
        const y = dump.screen.findIndex(row => row.includes(marker)); assert.ok(y >= 0, `physically visible ${marker}`);
        const context = semanticStyle(terminal.events(), marker); assert.ok(context, `actual generic STYLE context for ${marker}`);
        const at = dump.screen[y].indexOf(marker), actual = dump.cells[y][at].fg;
        const expected = expressionForeground(context.expression, dump, paletteId, marker === 'SYNTAX_OUTPUT' ? 'toolTitle' : 'toolOutput');
        assert.equal(actual, expected, `selected palette ink for ${marker}`);
        return actual;
      });
      const baselineColors = colors(baseline, 'pi');
      const before = await settledStats(terminal, 'local-palette-before');
      const paletteId = 'catppuccin-dark';
      await chooseTheme(terminal, paletteId);
      const selected = await settledStats(terminal, 'local-palette-selected');
      assert.equal(selected.client.effective.id, paletteId);
      assert.equal(selected.counts.sourceRequests, before.counts.sourceRequests);
      assert.equal(selected.counts.styleRequests, before.counts.styleRequests);
      assert.equal(selected.source.preparedBytes, before.source.preparedBytes);
      const painted = await captureThenRenderDiagnostics(terminal, 'physical-local-palette-live-edit');
      const selectedColors = colors(painted, paletteId);
      assert.notDeepEqual(selectedColors, baselineColors, 'local palette change repaints visible Bash, write and edit syntax');
      assert.deepEqual(body(painted), body(baseline));
      for (const width of [90, 100]) { await terminal.resize(width, 160); await terminal.capture(`local-palette-warm-${width}`); }
      assert.deepEqual(work(await settledStats(terminal, 'local-palette-warm')), work(painted.sample));
      await terminal.quit(String.fromCharCode(4));
      await finish(terminal);
    } finally { await closeTerminals([terminal]); }
  });


for (const mode of ['fullscreen', 'regular']) test(`occipital CLI: ${mode} Markdown semantics preserve public Pi and owned-palette cell vectors`,
  { timeout: 90000 }, async () => {
    const directory = await mkdtemp(resolve('.test-artifacts/markdown-session-'));
    const manager = SessionManager.create(directory, join(directory, 'sessions'));
    manager.appendModelChange('tidy-ui-offline', 'scripted'); manager.appendThinkingLevelChange('off');
    const content = `# HEADER_SCOPE\n\n**BOLD_SCOPE and *NESTED_ITALIC_SCOPE***\n\n[LINK_SCOPE](https://example.invalid/markdown)\n`;
    const markers = ['HEADER_SCOPE', 'BOLD_SCOPE', 'NESTED_ITALIC_SCOPE', 'LINK_SCOPE'];
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
    let timestamp = 0;
    manager.appendMessage({ role: 'user', content: [{ type: 'text', text: 'saved Markdown source' }], timestamp: ++timestamp });
    manager.appendMessage({ role: 'assistant', content: [{ type: 'toolCall', id: 'markdown-saved', name: 'write', arguments: { path: 'scopes.md', content } }],
      api: 'openai-completions', provider: 'tidy-ui-offline', model: 'scripted', usage, stopReason: 'toolUse', timestamp: ++timestamp });
    manager.appendMessage({ role: 'toolResult', toolCallId: 'markdown-saved', toolName: 'write', content: [{ type: 'text', text: 'saved Markdown result' }], isError: false, timestamp: ++timestamp });
    const session = manager.getSessionFile(), bytes = readFileSync(session);
    const terminal = new PiTerminal(`markdown-v4-${mode}`, { mode, session, extensions: [fixture], extraEnv: descriptor });
    const raw = dump => dump.tools.map(({ name, args, content, details, isError, argsComplete, executionStarted, partial }) =>
      ({ name, args, content, details, isError, argsComplete, executionStarted, partial }));
    let observation = 0;
    const ready = async paletteId => {
      const current = await settledStats(terminal, `markdown-${observation++}`);
      assert.ok(await semanticPhaseReady(() => current, () => terminal.events(), markers, paletteId), 'actual Markdown SOURCE and generic STYLE readiness');
      return current;
    };
    const ink = value => { assert.equal(value.kind, 'rgb'); return value.r * 65536 + value.g * 256 + value.b; };
    const verify = (dump, paletteId) => {
      assert.ok(dump.tools.every(tool => !('tinyLines' in tool) && !('narrowLines' in tool)));
      assert.equal(dump.tools[0].args.content, content);
      for (const line of content.split('\n').filter(Boolean)) assert.ok(body(dump)[0].lines.some(row => row.includes(line)), `full saved source ${line}`);
      const expectedAttributes = [1, 1, 3, 4], publicRoles = ['mdHeading', 'accent', 'accent', 'mdLink'];
      const owned = paletteId === 'pi' ? undefined : sampleOwnedPalette(paletteId, 'truecolor');
      const vectors = markers.map((marker, i) => {
        const y = dump.screen.findIndex(row => row.includes(marker)); assert.ok(y >= 0, `physical ${marker}`);
        const cell = dump.cells[y][dump.screen[y].indexOf(marker)];
        const resolved = semanticStyle(terminal.events(), marker); assert.ok(resolved, `actual generic context for ${marker}`);
        const expression = resolved.expression;
        assert.equal(cell.fg, expressionForeground(expression, dump, paletteId), `selected palette ink for ${marker}`);
        const attributes = expressionAttributes(expression, dump, paletteId);
        assert.deepEqual([!!cell.bold, !!cell.italic, !!cell.underline], [!!(attributes & 1), !!(attributes & 2), !!(attributes & 4)]);
        assert.equal(cell.inverse, false);
        if (paletteId === 'pi') {
          assert.equal(attributes & 7, expectedAttributes[i], `retained Markdown font contract for ${marker}`);
          const rgb = dump.summaryStyles[publicRoles[i]].match(/38;2;(\d+);(\d+);(\d+)m/); assert.ok(rgb);
          assert.equal(cell.fg, Number(rgb[1]) * 65536 + Number(rgb[2]) * 256 + Number(rgb[3]), `public Pi ${publicRoles[i]}`);
          const background = dump.backgroundStyles.toolPendingBg.match(/48;2;(\d+);(\d+);(\d+)m/); assert.ok(background);
          assert.equal(cell.bg, Number(background[1]) * 65536 + Number(background[2]) * 256 + Number(background[3]));
        } else assert.equal(cell.bg, ink(owned.roles.output.background), 'owned palette card background reaches the same flat renderer');
        const stripe = dump.screen[y].indexOf('┃'); assert.ok(stripe >= 0); assert.equal(dump.cells[y][stripe].bgMode, 0, 'stripe background is terminal default');
        return { marker, fg: cell.fg, bg: cell.bg, bold: !!cell.bold, italic: !!cell.italic, underline: !!cell.underline };
      });
      assert.equal(traffic(terminal).length, 0, 'saved-session rendering performs zero model/tool work'); assert.deepEqual(readFileSync(session), bytes);
      return vectors;
    };
    try {
      await terminal.ready(); await terminal.resize(100, 80); await syntaxReady(terminal);
      const initial = await ready('pi'), baseline = await captureThenRenderDiagnostics(terminal, 'physical-markdown-pi');
      const piVectors = verify(baseline, 'pi');
      assert.ok(initial.localWork.sourceSegments > 0, 'actual Markdown source measurement has a positive cold baseline');
      assert.equal(initial.localWork.prefixScalarReads, 0, 'FILE rendering performs no historical Bash scalar proof');
      assert.equal(initial.counts.sourceRequests, 1, 'one legitimate first native SOURCE after possible Pi-only fallback');
      const paletteId = 'catppuccin-dark';
      await chooseTheme(terminal, paletteId); const changed = await ready(paletteId);
      assert.equal(changed.counts.sourceRequests, initial.counts.sourceRequests); assert.equal(changed.source.preparedBytes, initial.source.preparedBytes);
      assert.equal(changed.counts.styleRequests, initial.counts.styleRequests, 'palette selection reuses generic context styles');
      const owned = await captureThenRenderDiagnostics(terminal, 'physical-markdown-owned'), ownedVectors = verify(owned, paletteId);
      assert.deepEqual(raw(owned), raw(baseline)); assert.deepEqual(body(owned), body(baseline)); assert.notDeepEqual(ownedVectors, piVectors);
      const materialized = owned.sample;
      for (const width of [60, 100]) { await terminal.resize(width, 80); const warm = await terminal.capture(`physical-markdown-warm-${width}`); verify(warm, paletteId); }
      assert.deepEqual(work(await settledStats(terminal, 'markdown-warm')), work(materialized));
      await finish(terminal);
      console.log(JSON.stringify({ markdown: terminal.output, mode, node: changed.node, sourceRequests: changed.counts.sourceRequests, styleRequests: changed.counts.styleRequests,
        closeRequests: changed.counts.closeRequests, piVectors, ownedVectors, modelRequests: 0, tools: 0, sessionBytesUnchanged: true }));
    } finally { await runCleanupSteps(() => closeTerminals([terminal]), () => rm(directory, { recursive: true, force: true })); }
  });
