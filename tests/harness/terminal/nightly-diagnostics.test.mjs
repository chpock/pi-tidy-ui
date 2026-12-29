import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { closeSync, mkdirSync, mkdtempSync, openSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CustomEditor, InteractiveMode } from '@earendil-works/pi-coding-agent';
import { matchesKey } from '@earendil-works/pi-tui';
import { syntaxReady } from '../../fixtures/syntax/syntax-cli-support.mjs';
import { installTerminalObserver } from '../../fixtures/terminal/terminal-observer.mjs';
import { PiTerminal } from '../../fixtures/terminal/terminal-harness.mjs';
import { fileIdentity, sampleOwnedLaunch } from '../../fixtures/syntax/owned-launch-probe.ts';
import { createPaddingRecorder, paddingHistory, readPaddingTrace, withPaddingTerminal } from '../../fixtures/pi-drivers/editor-padding-trace.ts';

const canary = '/private/NIGHTLY_DIAGNOSTIC_CANARY';
const identity = { dev: '10', ino: '20' };
const launchProbe = {
  copyCompleted: true, selection: 'cache', staged: identity, sampled: identity, identity: 'same',
  scan: 'complete', writable: { self: 1, child: 0 },
};

function startupSample(probe, phase = 'throw', code = 'ETXTBSY') {
  return {
    client: { provider: { availability: 'unavailable' } },
    ownedStartup: { driverRun: '72db19a9-6ef0-47ee-855f-ac82da2fca52', session: 'startup', attempt: 1,
      brokerAttempt: 1, transport: 0, launchProbe: probe },
    transports: [{ childState: 'exited', spawnFailure: { phase, code } }],
  };
}

async function startupReport(sample) {
  const reports = [];
  const terminal = { async captureSettled() { return { sample, receipt: { id: 2 } }; } };
  await assert.rejects(syntaxReady(terminal, (label, value) => reports.push({ label, value })),
    { code: 'ERR_ASSERTION', message: 'startup: completed syntax result' });
  assert.equal(reports.length, 1);
  assert.equal(reports[0].label, 'syntax-startup');
  return reports[0].value;
}

test('nightly diagnostics: startup reports the matching cache identity and sampled writer facts only', async () => {
  const report = await startupReport(startupSample({ ...launchProbe, path: canary, descriptor: canary }));
  assert.doesNotMatch(JSON.stringify(report), /NIGHTLY_DIAGNOSTIC_CANARY/);
  assert.deepEqual(report.ownedStartup.launchProbe, { ...launchProbe, execTarget: 'unobserved' });
});

test('nightly diagnostics: another attempt or asynchronous failure cannot inherit the launch probe', async () => {
  for (const sample of [startupSample(launchProbe, 'error'), startupSample(launchProbe, 'throw', 'ENOEXEC'),
    { ...startupSample(launchProbe), transports: [{}, ...startupSample(launchProbe).transports] }, startupSample(undefined)]) {
    assert.equal(Object.hasOwn((await startupReport(sample)).ownedStartup, 'launchProbe'), false);
  }
  const mismatched = { ...launchProbe, sampled: { dev: '10', ino: '21' }, identity: 'changed' };
  const absent = { ...launchProbe, sampled: null, identity: 'unknown' };
  for (const probe of [mismatched, absent, { ...launchProbe, selection: 'installed' }]) {
    const report = (await startupReport(startupSample(probe))).ownedStartup.launchProbe;
    assert.equal(report.scan, 'unavailable');
    assert.equal(report.writable, null);
  }
});

test('nightly diagnostics: a cache read handle or writable different inode is not a writer match', { skip: process.platform !== 'linux' }, t => {
  const home = mkdtempSync(join(tmpdir(), 'tidy-launch-probe-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const target = join(home, 'target'), other = join(home, 'other');
  writeFileSync(target, 'target'); writeFileSync(other, 'other');
  assert.notDeepEqual(fileIdentity(target), fileIdentity(other));
  const read = openSync(target, 'r'), different = openSync(other, 'r+'), staged = fileIdentity(target);
  try {
    const found = () => sampleOwnedLaunch(target, staged, 'cache');
    assert.deepEqual(found().writable, { self: 0, child: 0 });
    const writer = openSync(target, 'r+');
    try { assert.deepEqual(found().writable, { self: 1, child: 0 }); }
    finally { closeSync(writer); }
    assert.deepEqual(found().writable, { self: 0, child: 0 }, 'a closed handle is no longer visible; no retrospective attribution');
  } finally { closeSync(different); closeSync(read); }
  const proc = join(home, 'proc');
  assert.deepEqual(sampleOwnedLaunch(target, staged, 'cache', proc), { sampled: staged, identity: 'same', scan: 'unavailable', writable: null });
  mkdirSync(join(proc, 'self/fd'), { recursive: true });
  symlinkSync(target, join(proc, 'self/fd/7'));
  assert.deepEqual(sampleOwnedLaunch(target, staged, 'cache', proc), {
    sampled: staged, identity: 'same', scan: 'partial', writable: { self: 0, child: 0 },
  }, 'a descriptor with missing access flags is inconclusive');
  assert.deepEqual(sampleOwnedLaunch(other, staged, 'cache'), {
    sampled: fileIdentity(other), identity: 'changed', scan: 'unavailable', writable: null,
  });
});

test('nightly diagnostics: only a verified direct-child descriptor is attributed to a child', { skip: process.platform !== 'linux' }, t => {
  const home = mkdtempSync(join(tmpdir(), 'tidy-child-probe-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const target = join(home, 'target'), proc = join(home, 'proc'), owner = join(proc, '901');
  writeFileSync(target, 'target');
  for (const dir of ['self/task/1', '901/fd', '901/fdinfo']) mkdirSync(join(proc, dir), { recursive: true });
  symlinkSync('/proc/self/fd', join(proc, 'self/fd'));
  writeFileSync(join(proc, 'self/task/1/children'), '901 ');
  symlinkSync(target, join(owner, 'fd/3'));
  writeFileSync(join(owner, 'fdinfo/3'), 'flags:\t02100002\n');
  const staged = fileIdentity(target);
  writeFileSync(join(owner, 'status'), `PPid:\t${process.pid}\n`);
  assert.deepEqual(sampleOwnedLaunch(target, staged, 'cache', proc).writable, { self: 0, child: 1 });
  writeFileSync(join(owner, 'status'), 'PPid:\t0\n');
  const rejected = sampleOwnedLaunch(target, staged, 'cache', proc);
  assert.equal(rejected.scan, 'partial');
  assert.deepEqual(rejected.writable, { self: 0, child: 0 });
});

function editor(t, paddingTrace, nativeHandlers = false) {
  const exit = Promise.resolve('unchanged-shutdown-result');
  class Mode {
    lastSigintTime = 1000;
    editor = { getText: () => '' };
    mountInteractiveTui() {}
    setupEditorSubmitHandler() {}
    getUserInput() { return Promise.resolve(''); }
    handleCtrlC() {
      if (Date.now() - this.lastSigintTime < 500) return this.shutdown();
      this.clearEditor();
      this.lastSigintTime = Date.now();
      return 'cleared';
    }
    clearEditor() {}
    handleCtrlD() { return this.shutdown(); }
    shutdown(options) { this.options = options; return exit; }
  }
  if (nativeHandlers) {
    for (const name of ['handleCtrlC', 'handleCtrlD', 'shutdown']) {
      Object.defineProperty(Mode.prototype, name, Object.getOwnPropertyDescriptor(InteractiveMode.prototype, name));
    }
    t.mock.method(process, 'exit', () => assert.fail('the SDK control must not terminate its process'));
  }
  const original = Mode.prototype.shutdown;
  const restore = installTerminalObserver(Mode, { restorable: true, paddingTrace });
  t.after(restore);
  const mode = new Mode();
  if (nativeHandlers) mode.isShuttingDown = true;
  const tui = {
    terminal: { write() {} }, stopped: false, renderRequested: false, immediateRenderScheduled: false, renderTimer: undefined,
    requestRender() {}, doRender() {}, addInputListener(listener) { this.listener = listener; return () => {}; },
  };
  mode.mountInteractiveTui(tui);
  return { mode, tui, exit, restore, original, prototype: Mode.prototype };
}

test('nightly diagnostics: parsed intact and split keys do not masquerade as actual editor exit handlers', t => {
  const rows = [], { mode, tui, exit, restore, original, prototype } = editor(t, row => rows.push(row));
  assert.equal(tui.listener(canary), undefined);
  assert.equal(tui.listener('\x1b\x04'), undefined);
  assert.equal(tui.listener('\x1b'), undefined);
  assert.equal(tui.listener('\x04'), undefined);
  assert.equal(mode.handleCtrlD() === exit, true);
  const options = { fromSignal: true, ignored: canary };
  assert.equal(mode.shutdown(options) === exit, true);
  assert.equal(mode.options === options, true);
  assert.deepEqual(rows.map(({ type, key, empty, fromSignal }) => ({ type, key, empty, fromSignal })), [
    { type: 'parsed', key: 'escape-ctrl-d', empty: undefined, fromSignal: undefined },
    { type: 'parsed', key: 'escape', empty: undefined, fromSignal: undefined },
    { type: 'parsed', key: 'ctrl-d', empty: undefined, fromSignal: undefined },
    { type: 'ctrl-d', key: undefined, empty: true, fromSignal: undefined },
    { type: 'shutdown', key: undefined, empty: undefined, fromSignal: false },
    { type: 'shutdown', key: undefined, empty: undefined, fromSignal: true },
  ]);
  assert.doesNotMatch(JSON.stringify(rows), /NIGHTLY_DIAGNOSTIC_CANARY/);
  restore();
  assert.equal(prototype.shutdown === original, true);
});

test('nightly diagnostics: real SDK dispatch distinguishes an intact shortcut, a nonempty editor and a split empty-editor quit', t => {
  const rows = [], { mode, tui } = editor(t, row => rows.push(row), true);
  const keys = { 'app.interrupt': 'escape', 'app.exit': 'ctrl+d' };
  const native = new CustomEditor(tui, { borderColor: text => text }, { matches: (data, action) => keys[action] && matchesKey(data, keys[action]) });
  mode.editor = native;
  native.onCtrlD = () => mode.handleCtrlD();
  native.onExtensionShortcut = data => {
    if (!matchesKey(data, 'ctrl+alt+d')) return false;
    rows.push({ type: 'shortcut' });
    return true;
  };
  const input = data => { assert.equal(tui.listener(data), undefined); native.handleInput(data); };
  input('\x1b\x04');
  native.setText('draft');
  input('\x1b'); input('\x04');
  assert.equal(rows.some(row => row.type === 'ctrl-d' || row.type === 'shutdown'), false);
  native.setText('');
  input('\x1b'); input('\x04');
  assert.deepEqual(rows.map(row => [row.type, row.key ?? row.empty ?? row.fromSignal ?? null]), [
    ['parsed', 'escape-ctrl-d'], ['shortcut', null],
    ['parsed', 'escape'], ['parsed', 'ctrl-d'],
    ['parsed', 'escape'], ['parsed', 'ctrl-d'], ['ctrl-d', true], ['shutdown', false],
  ]);
});

test('nightly diagnostics: real SDK clear versus quit is observed on the exact 499/500 ms boundary', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1500 });
  const output = mkdtempSync(join(tmpdir(), 'tidy-padding-deadline-'));
  const settings = { TIDY_UI_TEST_EDITOR_PADDING_DIAGNOSTICS: '1', TIDY_UI_TEST_OUTPUT: output };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    rmSync(output, { recursive: true, force: true });
  });
  const trace = createPaddingRecorder('observer'), { mode, tui } = editor(t, trace, true);
  const entries = () => readPaddingTrace(output, 'observer');
  tui.listener('\x03');
  assert.equal(entries(), null, 'a parsed Ctrl+C cannot write evidence before the native decision');
  mode.handleCtrlC();
  assert.equal(mode.lastSigintTime, 1500, 'at 500 ms the native handler clears rather than quits');
  assert.equal(entries(), null, 'an ordinary clear records to memory inside the native call');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(entries().recent.map(row => [row.type, row.action ?? row.priorInterrupt ?? null]), [
    ['parsed', null], ['ctrl-c', 1000], ['ctrl-c-decision', 'clear'],
  ]);
  t.mock.timers.setTime(1999);
  mode.handleCtrlC();
  assert.equal(mode.lastSigintTime, 1500, 'at 499 ms the native handler starts shutdown');
  assert.deepEqual(entries().recent.slice(-3).map(row => [row.type, row.action ?? row.priorInterrupt ?? null]), [
    ['ctrl-c', 1500], ['ctrl-c-decision', 'shutdown'], ['shutdown', null],
  ], 'shutdown entry flushes its decisive evidence before any async cleanup');
});

test('nightly diagnostics: the draft clear captures its actual fence and send time', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 2000 });
  const terminal = Object.create(PiTerminal.prototype), rows = [], sends = [];
  terminal.paddingTrace = row => rows.push(row);
  terminal.nativeFence = async () => ({ clearAfter: 1700 });
  terminal.send = data => sends.push(data);
  terminal.settle = async () => {};
  await terminal.clearDraft();
  assert.deepEqual(sends, ['\x03']);
  assert.deepEqual(rows, [{ type: 'clear-send', deadline: 1700, at: 2000 }]);
});

test('nightly diagnostics: absent opt-ins do not wrap handlers or record a shortcut history', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1500 });
  assert.equal(createPaddingRecorder('shortcut'), undefined);
  const { mode, prototype, original, tui, exit } = editor(t, undefined);
  assert.equal(prototype.shutdown === original, true);
  assert.equal(tui.listener('\x1b\x04'), undefined);
  assert.equal(mode.handleCtrlC(), 'cleared');
  assert.equal(mode.lastSigintTime, 1500);
  t.mock.timers.setTime(1999);
  assert.equal(mode.handleCtrlC() === exit, true);
});

test('nightly diagnostics: failure output keeps both cleanup failures secondary and bounds the final records', async t => {
  const output = mkdtempSync(join(tmpdir(), 'tidy-padding-evidence-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const trace = paddingHistory();
  for (let i = 1; i <= 17; i++) trace.record({ type: 'ctrl-c', at: i, priorInterrupt: i - 1, canary });
  const order = [], reports = [], error = new Error(canary);
  const terminal = {
    output, piExit: 0, firstPaddingExit: { actual: 0, expected: null, closing: false },
    exited: { code: 0, signal: canary }, shutdown: { termination: 'pty-eio', escalations: 0, canary },
    async close() {
      order.push('close');
      writeFileSync(join(output, 'editor-padding-observer.json'), JSON.stringify(trace.snapshot()));
      writeFileSync(join(output, 'editor-padding-shortcut.json'), canary);
      throw Object.assign(new Error(canary), { code: 'EIO' });
    },
    dispose() {
      order.push('dispose');
      rmSync(output, { recursive: true, force: true });
      throw new Error(canary);
    },
  };
  const originalLog = console.log;
  t.mock.method(console, 'log', line => { reports.push(line); originalLog(line); });
  const parent = () => ({ mode: 'regular', cycle: 4, phase: 'snapshot-menu' });
  await assert.rejects(withPaddingTerminal(terminal, async () => { throw error; }, parent), caught => caught === error);
  assert.deepEqual(order, ['close', 'dispose']);
  assert.equal(reports.length, 1);
  assert.match(reports[0], /^editor-padding-failure /u);
  assert.ok(Buffer.byteLength(reports[0]) < 4096);
  assert.doesNotMatch(reports[0], /NIGHTLY_DIAGNOSTIC_CANARY/u);
  const report = JSON.parse(reports[0].slice('editor-padding-failure '.length));
  assert.equal(report.observer.truncated, 5);
  assert.deepEqual(report.observer.recent.map(row => row.sequence), Array.from({ length: 12 }, (_, i) => i + 6));
  assert.equal(report.shortcut, null);
  assert.deepEqual(report.parent, parent());
  assert.deepEqual(report.exit, { unexpected: terminal.firstPaddingExit, pi: 0, bridgeCode: 0, bridgeSignal: null,
    termination: 'pty-eio', escalations: 0 });
  assert.deepEqual(report.cleanup, [{ stage: 'close', code: 'EIO' }, { stage: 'dispose', code: 'unknown' }]);
  assert.equal(readPaddingTrace(output, 'observer'), null, 'records are gone after dispose; the evidence came from before dispose');
  await assert.rejects(withPaddingTerminal({ output, async close() {}, dispose() {} }, async () => { throw error; }, parent,
    () => { throw new Error('secondary report failure'); }), caught => caught === error);
});
