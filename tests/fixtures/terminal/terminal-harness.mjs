// Reusable physical terminal support. Importing this module registers no tests.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync, openSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { stripVTControlCharacters } from 'node:util';
import xterm from '@xterm/headless';
import { sliceByColumn, visibleWidth } from '@earendil-works/pi-tui';
import { readInputs, childEnv, toolPath } from '../../../scripts/test/context.mjs';
import { planTerminalObserver } from './terminal-observer-plan.mjs';
import { planPerformanceLayout } from '../performance/performance-layout-plan.mjs';
import { terminalCodeCache } from './terminal-code-cache.mjs';
import { controlGates } from '../pi-drivers/driver-gates.ts';
import { observedCacheLayouts, observedCacheActivity, observedClearResult } from '../presentation/cache/cache-menu-observation.ts';
import { selectPreparations, completedPreparations } from '../presentation/card-preparation.mjs';

const { Terminal } = xterm;
export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const extension = join(root, 'tests/fixtures/pi-drivers/presentation-driver.ts');
export const fixtures = join(root, 'tests/fixtures');
// Keep the namespace unique across workers and PID reuse without writing on import.
// Capture names inside it are stable within the scenario.
export const artifacts = join(root, '.test-artifacts', `terminal-${process.pid}-${randomUUID()}`);
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
export const plain = (line) => stripVTControlCharacters(line).trimEnd();
export const lines = (tool) => tool.lines.map(plain).filter((line) => line.trim());
export const byName = (dump, name) => dump.tools.filter((tool) => tool.name === name);
export const nativeTiming = (value) => value.replace(/Took \d+(?:\.\d+)?s/g, 'Took <runtime>s');
export const toolLines = (dump) => dump.tools.map(({ name, lines }) => ({ name, lines: lines.map(nativeTiming) }));
export function deferredNativePreparation(terminal) {
  const events = terminal.events();
  return {
    probes: events.filter(event => event.type === 'deferred_native_probe'),
    attempts: events.filter(event => event.type === 'deferred_native_materialize'),
  };
}
export { assertFits } from './terminal-rows.mjs';

export async function until(check, label, timeout = 12000) {
  const end = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await sleep(30);
  } while (Date.now() < end);
  throw new Error(`Timed out: ${label}; artifacts: ${artifacts}`);
}

export function observeRenderFrames(term, state) {
  state.rendering = false; state.completedRenders = 0;
  for (const [final, rendering] of [['h', true], ['l', false]]) term.parser.registerCsiHandler({ prefix: '?', final }, params => {
    if (params.includes(2026)) {
      state.rendering = rendering;
      if (!rendering) {
        state.completedRenders++;
        // A frame is not a journal notice. Only observers of the screen should wake.
        state.nativeProgress?.emit('rendered');
      }
    }
    return false;
  });
}

export function detachTerminalScreen(term) {
  const buffer = term.buffer.active;
  const screen = Array.from({ length: term.rows }, (_, y) => buffer.getLine(buffer.viewportY + y)?.translateToString(true) ?? '');
  const cells = screen.map((_, y) => Array.from({ length: term.cols }, (_, x) => {
    const cell = buffer.getLine(buffer.viewportY + y)?.getCell(x);
    return cell ? { text: cell.getChars(), width: cell.getWidth(), fg: cell.getFgColor(), fgMode: cell.getFgColorMode(),
      dim: cell.isDim(), bold: cell.isBold(), italic: cell.isItalic(), underline: cell.isUnderline(), strike: !!cell.isStrikethrough(),
      inverse: !!cell.isInverse(), bg: cell.getBgColor(), bgMode: cell.getBgColorMode() } : null;
  }));
  return { screen, cells, width: term.cols, rows: term.rows, viewportY: buffer.viewportY, baseY: buffer.baseY };
}

export function observeNativeReceipts(term, state) {
  state.nativeReceipts = new Map();
  state.nativeRequests = new Map();
  state.nativeSnapshots = new WeakMap();
  state.snapshotCopies = 0;
  state.nativeProgress = new EventEmitter();
  state.nativeSequence = 0;
  return term.parser.registerOscHandler(777, data => {
    if (!data.startsWith('tidy-test;')) return false;
    try {
      const packet = JSON.parse(Buffer.from(data.slice('tidy-test;'.length), 'base64').toString());
      const request = state.nativeRequests.get(packet.id);
      if (state.exited || ['armed', 'frame', 'capture'].includes(packet.type) && request?.type !== packet.type
        || packet.type === 'cancelled' && request?.type !== 'capture'
        || packet.type === 'error' && packet.id !== undefined && !request) return true;
      if (packet.type === 'error') state.error = new Error(packet.message);
      if (['frame', 'capture'].includes(packet.type) && state.rendering) state.error = new Error('Native frame fence arrived inside synchronized output');
      if (packet.type === 'capture' && request.screen !== false && !state.error) { state.nativeSnapshots.set(packet, detachTerminalScreen(term)); state.snapshotCopies++; }
      if (packet.type !== 'journal' && packet.type !== 'diagnostic') state.nativeReceipts.set(`${packet.type}:${packet.id ?? 0}`, packet);
    } catch (error) { state.error = error; }
    state.nativeProgress.emit('progress');
    return true;
  });
}

export function createPtyOutputWriter(term) {
  // xterm 6 drops valid UTF-8 across some write boundaries (xterm.js #6003).
  // Decode one stream per PTY without flushing an incomplete tail at shutdown.
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  return bytes => {
    const text = decoder.decode(bytes, { stream: true });
    return new Promise(done => term.write(text, done));
  };
}

/** The dump command writes synchronously. Each named observation owns its evidence;
 * a previous dump cannot prove that this command published anything. */
export async function componentDump(terminal, name, signal) {
  assert.match(name, /^[a-z0-9-]+$/u);
  const file = join(terminal.output, `${name}.json`);
  assert.ok(!existsSync(file), `Duplicate component capture: ${name}`);
  await terminal.command(`/tidy-ui-dump ${name}`, signal);
  return JSON.parse(readFileSync(file, 'utf8'));
}

function startupObserver(inputs) {
  try { return planTerminalObserver(inputs); }
  catch (error) {
    const status = process.env.TIDY_TEST_BOOTSTRAP_STATUS;
    if (status && (process.env.TIDY_TEST_OBSERVER_PLAN !== undefined || process.env.TIDY_TEST_OBSERVER_DIGEST !== undefined)) {
      writeFileSync(status, JSON.stringify({ reason: 'terminal-observer' }));
    }
    throw error;
  }
}

export class PiTerminal {
  // The integration-profile helper may supply additional isolated settings, environment and explicit extensions.
  constructor(name, { tidyUi = false, mode = 'fullscreen', session, flags = [],
    agentSettings = {}, keybindings, extraEnv = {}, extensions = [], workspace, profileFactory, tidyUiSettings, jobControl = false, seedFixtures = true, gates = false,
    dimensions = { columns: 100, rows: 80 }, paddingTrace } = {}) {
    const inputs = readInputs(), python = toolPath('python3');
    this.output = join(artifacts, name);
    this.paddingTrace = paddingTrace;
    this.observeMenuBounds = extraEnv.TIDY_UI_TEST_MENU_GEOMETRY === '1';
    const measuring = extraEnv.TIDY_UI_TEST_PERFORMANCE === '1';
    const { columns, rows } = dimensions;
    assert.ok(Number.isInteger(columns) && columns >= 24 && columns <= 240 && Number.isInteger(rows) && rows >= 10 && rows <= 150, 'bounded initial terminal dimensions');
    mkdirSync(this.output, { recursive: true });
    this.temp = mkdtempSync(join(tmpdir(), 'pi-tidy-ui-terminal-'));
    this.work = workspace || join(this.temp, 'work');
    this.agent = join(this.temp, 'agent');
    mkdirSync(this.work, { recursive: true }); mkdirSync(this.agent);
    if (tidyUiSettings) {
      const config = join(this.agent, 'extensions/pi-tidy-ui/config.json');
      mkdirSync(dirname(config), { recursive: true }); writeFileSync(config, JSON.stringify(tidyUiSettings));
    }
    let observer;
    try {
      this.profile = profileFactory?.({ homeDir: this.temp, agentDir: this.agent, workDir: this.work,
        provider: 'tidy-ui-offline', model: 'scripted' });
      observer = startupObserver(inputs);
    } catch (error) {
      this.dispose();
      throw error;
    }
    for (const file of this.profile?.configFiles || []) {
      const path = resolve(file.path);
      assert.ok(path.startsWith(this.temp + '/'), 'profile config must remain inside the fresh test home');
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, file.content);
    }
    if (this.profile) writeFileSync(join(this.output, 'integration-profile.json'), JSON.stringify(this.profile, null, 2));
    if (seedFixtures) {
      if (!session) rmSync(join(this.work, 'written.txt'), { force: true });
      writeFileSync(join(this.work, 'a.txt'), 'READ_A_CONTENT\n');
      writeFileSync(join(this.work, 'b.txt'), 'READ_B_CONTENT\n');
      if (!session) {
        writeFileSync(join(this.work, 'write-empty.ts'), '');
        writeFileSync(join(this.work, 'write-cleared.ts'), 'const old = 1;\n');
        mkdirSync(join(this.work, 'write-directory'), { recursive: true });
        rmSync(join(this.work, 'write-stock.ts'), { force: true });
      }
      if (!session) {
        if (extraEnv.TIDY_UI_TEST_EDIT_PERFORMANCE === '1') writeFileSync(join(this.work, 'edit-minified.ts'), 'x+=1;'.repeat(3200) + '\n');
        writeFileSync(join(this.work, 'edit-example.ts'), 'export const before = 10;\n' +
          Array.from({ length: 18 }, (_, i) => `const context${i} = ${i};`).join('\n') +
          '\nconst label = "old";\nexport function greet(name: string) { return "hello"; }\n/* syntax comment\ncontinued comment */\nconst multiline = `first\ncontinued template\nend`;\n');
        writeFileSync(join(this.work, 'edit-direction.ts'), 'const retained = 1;\nconst removeOnly = 2;\nconst directionTail = 3;\n');
        writeFileSync(join(this.work, 'edit-long.ts'), 'const before = "' + 'before 界é '.repeat(14) + '";\nconst tail = 40;\n');
        writeFileSync(join(this.work, 'index.html'), '<!doctype html>\n<html>\n<head>\n  <meta charset="utf-8">\n' +
          '  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <meta name="theme-color" content="#0b1020">\n  <title>Neon Blocks — Tetris</title>\n' +
          '  <style>\n    :root { --bg: #0b1020; }\n    body { background: radial-gradient(ellipse at 50% 8%, #202b52 0, #10172c 38%, var(--bg) 75%); }\n    .app { width: min(100%, 760px); }\n  </style>\n</head>\n<body>\n  <main class="app">\n</body>\n</html>\n');
      }
      writeFileSync(join(this.work, 'abcdefghijklm'), 'BOUNDARY_READ_CONTENT\n');
      mkdirSync(join(this.work, 'long-directory'), { recursive: true });
      writeFileSync(join(this.work, 'long-directory', 'r'.repeat(180) + '.txt'), 'LONG_READ_CONTENT\n');
      writeFileSync(join(this.work, 'pixel.png'), Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64'));
    }
    writeFileSync(join(this.agent, 'settings.json'), JSON.stringify({
      theme: 'dark', quietStartup: true, radiusIntroShown: true, ...this.profile?.settings, ...agentSettings,
      enableAnalytics: false, enableInstallTelemetry: false,
    }));
    if (keybindings) writeFileSync(join(this.agent, 'keybindings.json'), JSON.stringify(keybindings));
    this.term = new Terminal({ cols: columns, rows, scrollback: measuring ? 0 : 3000, allowProposedApi: true });
    observeRenderFrames(this.term, this);
    observeNativeReceipts(this.term, this);
    this.raw = [];
    this.pointerInputs = [];
    this.queue = Promise.resolve();
    this.resizeSequence = 0;
    const args = ['-ns', '-np', '-nc', '-na', '--offline', '-e', join(fixtures, 'pi-drivers/driver.ts')];
    if (!this.profile) args.unshift('-ne', '--no-themes');
    for (const path of extensions) args.push('-e', resolve(path));
    if (tidyUi) args.push('-e', extension);
    args.push('--model', 'tidy-ui-offline/scripted', '--tui-mode', mode, ...flags);
    if (session) args.push('--session', session);
    const observerPlan = join(this.output, 'native-observer.json');
    writeFileSync(observerPlan, JSON.stringify({ ...observer, ...(measuring ? { layout: planPerformanceLayout(inputs, observer.visited) } : {}) }, null, 2));
    const env = childEnv(this.temp, {
      HOME: this.temp, USERPROFILE: this.temp,
      ...this.profile?.env, ...extraEnv,
      TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: 'C.UTF-8',
      PI_CODING_AGENT_DIR: this.agent, TIDY_UI_TEST_OUTPUT: this.output,
      TIDY_UI_TEST_OBSERVER_PLAN: observerPlan,
      PI_OFFLINE: '1', PI_SKIP_VERSION_CHECK: '1', PI_TELEMETRY: '0',
      ...(this.profile ? { TIDY_UI_TEST_PROFILE: 'installed' } : {}),
    });
    if (jobControl) {
      env.TIDY_UI_TEST_JOB_SHELL = toolPath('bash');
      env.TIDY_UI_TEST_JOB_FILE = join(this.temp, 'job-group');
    }
    this.codeCache = terminalCodeCache(this.temp);
    env.NODE_COMPILE_CACHE = this.codeCache.node;
    // Only the test harness may opt the Pi preload into the fourth descriptor.
    if (gates) env.TIDY_UI_TEST_GATES = '1';
    else delete env.TIDY_UI_TEST_GATES;
    const command = [inputs.node.path, ...(measuring ? ['--expose-gc'] : []), '--import', pathToFileURL(join(fixtures, 'terminal/terminal-preload.mjs')).href, inputs.pi.cli, ...args];
    this.child = spawn(python, ['-I', '-S', join(fixtures, 'terminal/pty_bridge.py'), String(columns), String(rows), this.work, ...command],
      { env, stdio: gates ? ['pipe', 'pipe', 'pipe', 'pipe'] : ['pipe', 'pipe', 'pipe'] });
    const fail = error => { this.error = error; this.nativeProgress.emit('progress'); };
    this.child.on('error', fail);
    this.child.stdin.on('error', error => { if (!this.closing) fail(error); });
    if (gates) {
      const channel = this.child.stdio[3];
      this.gates = controlGates(channel, error => {
        // Pi can end a failed turn with agent_end, just as it would a successful one.
        if (error) fail(error);
        else if (!this.closing && this.expectedPiExit === undefined && !this.error) fail(new Error('Terminal gate channel closed'));
      });
      this.child.once('exit', () => channel.destroy());
    }
    this.stderr = '';
    this.child.stderr.on('data', (data) => { this.stderr = measuring ? (this.stderr + data).slice(-16384) : this.stderr + data; });
    this.child.on('exit', (code, signal) => {
      this.exited = { code, signal }; this.nativeRequests.clear(); this.nativeReceipts.clear(); this.nativeProgress.emit('progress');
    });
    this.child.on('close', () => { this.closed = true; this.nativeProgress.emit('progress'); });
    const writePtyOutput = createPtyOutputWriter(this.term);
    this.rl = createInterface({ input: this.child.stdout });
    this.rl.on('line', (line) => {
      let forwardedData = false;
      try {
        const frame = JSON.parse(line);
        if (frame.error) this.error = new Error(frame.error);
        if (frame.resized) this.ptySize = { id: frame.id, width: frame.resized[0], height: frame.resized[1] };
        if (frame.data) {
          const data = Buffer.from(frame.data, 'base64');
          if (measuring) this.raw[0] = data.subarray(Math.max(0, data.length - 65536));
          else this.raw.push(data);
          // Native parsing is FIFO: the newest callback also drains all earlier chunks.
          this.queue = writePtyOutput(data);
          forwardedData = true;
        }
        if (frame.exit !== undefined) {
          this.piExit = frame.exit;
          if (!this.closing && frame.exit !== this.expectedPiExit) {
            if (this.paddingTrace && !this.firstPaddingExit) {
              this.firstPaddingExit = { actual: frame.exit, expected: this.expectedPiExit ?? null, closing: false,
                operation: this.paddingOperation?.() ?? null };
            }
            this.error = new Error(`Pi exited: ${frame.exit}`);
          }
        }
        if (frame.shutdown) this.shutdown = frame.shutdown;
      } catch (error) { this.error = error; }
      if (!forwardedData || this.error) this.nativeProgress.emit('progress');
    });
    // Let the terminal emulator answer native cursor/device queries, just as a terminal would.
    this.term.onData((data) => this.send(data));
    writeFileSync(join(this.output, 'invocation.json'), JSON.stringify({ command, mode, work: this.work, codeCache: this.codeCache }, null, 2));
  }
  send(data) {
    if (!this.closing && this.child.stdin.writable) {
      if (/\x1b\[<|\x1b\[[IO]/u.test(data)) this.pointerInputs.push(data);
      this.child.stdin.write(JSON.stringify({ input: Buffer.from(data).toString('base64') }) + '\n');
    }
  }
  health() {
    if (this.error || this.exited) throw this.error || new Error(`Bridge exited ${JSON.stringify(this.exited)}: ${this.stderr}`);
  }
  events() {
    this.health();
    try {
      // A live read may end inside the producer's newline-delimited record.
      return readFileSync(join(this.output, 'events.jsonl'), 'utf8').split('\n').slice(0, -1).filter(Boolean).map(JSON.parse);
    } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }
  async event(type, count = 1) {
    return this.waitForProgress(() => this.events().filter((event) => event.type === type).length >= count, `${type} #${count}`);
  }
  async ready() {
    await this.event('start');
    assert.equal(this.events().find((event) => event.type === 'start').sharedContainer, true);
    await this.nativeReceipt('ready');
    await this.settle();
  }
  waitForProgress(predicate, label, signal, { frames = false, timeout = signal ? undefined : 12000 } = {}) {
    return new Promise((resolve, reject) => {
      let deadline;
      const abort = () => { cleanup(); reject(signal.reason); };
      const cleanup = () => {
        clearTimeout(deadline);
        this.nativeProgress.off('progress', check);
        if (frames) this.nativeProgress.off('rendered', check);
        signal?.removeEventListener('abort', abort);
      };
      const check = () => {
        try {
          signal?.throwIfAborted();
          const value = predicate();
          if (!value) return;
          cleanup(); resolve(value);
        } catch (error) { cleanup(); reject(error); }
      };
      if (signal) signal.addEventListener('abort', abort, { once: true });
      if (timeout !== undefined) deadline = setTimeout(() => {
        cleanup(); reject(new Error(`Timed out: ${label}; artifacts: ${this.output}`));
      }, timeout);
      this.nativeProgress.on('progress', check);
      if (frames) this.nativeProgress.on('rendered', check);
      check();
    });
  }
  async nativeReceipt(type, id = 0, signal, { screen = true, onReceipt } = {}) {
    signal?.throwIfAborted();
    const key = `${type}:${id}`, request = { type, screen };
    this.nativeRequests.set(id, request);
    const retire = () => {
      if (this.nativeRequests.get(id) !== request) return;
      this.nativeRequests.delete(id);
      this.nativeReceipts.delete(key); this.nativeReceipts.delete(`cancelled:${id}`);
    };
    signal?.addEventListener('abort', retire, { once: true });
    try {
      return await this.waitForProgress(() => {
        this.health();
        const cancelled = this.nativeReceipts.get(`cancelled:${id}`);
        if (type !== 'cancelled' && cancelled) throw Object.assign(new Error(cancelled.message), { code: 'CAPTURE_CANCELLED' });
        const receipt = this.nativeReceipts.get(key);
        // This check runs inside xterm's receipt handler. After an await, the
        // same PTY write may already have replaced the entire screen.
        if (receipt) onReceipt?.();
        return receipt;
      }, `native ${key}`, signal);
    } finally { signal?.removeEventListener('abort', retire); retire(); }
  }
  async nativeFence(id = ++this.nativeSequence, kind = 0, signal, options) {
    signal?.throwIfAborted();
    const pending = this.nativeReceipt(kind === 3 || kind === 4 ? 'capture' : 'frame', id, signal, options);
    this.send(`\x1b[?997;${id};${kind}n`);
    const receipt = await pending;
    signal?.throwIfAborted();
    assert.ok(receipt.generation >= (this.nativeGeneration ?? 0), 'stale native renderer receipt');
    this.nativeGeneration = receipt.generation;
    return receipt;
  }
  async settle(onReceipt) { await this.nativeFence(undefined, 0, undefined, { onReceipt }); }
  async observeAnimation() {
    await sleep(220); this.health();
    await this.nativeFence();
  }
  async command(command, signal) {
    signal?.throwIfAborted();
    const id = ++this.nativeSequence;
    const armed = this.nativeReceipt('armed', id, signal);
    this.send(`\x1b[?997;${id};1n`);
    await armed;
    this.send(command + '\r');
    // The native submit promise includes reload and shortcut rebinding. Its
    // unchanged completion-status cells need not produce fresh terminal bytes.
    await this.nativeFence(id, 2, signal);
  }
  // Passive: test the current screen and naturally completed frames. Sending a
  // fence here could cause the very redraw an idle or held-work test requires.
  waitForFrame(predicate, label, { signal, timeout = 12000 } = {}) {
    return this.waitForProgress(() => {
      this.health();
      return !this.rendering && predicate();
    }, label, signal, { frames: true, timeout });
  }
  async captureFrame(name, predicate, label) {
    // xterm can start the next frame in the same write, before this await resumes.
    const snapshot = await this.waitForFrame(() => predicate() && detachTerminalScreen(this.term), label);
    return this.captureScreen(name, {}, snapshot);
  }
  async waitForScreen(predicate, label) {
    const check = () => predicate(this.screen());
    let result;
    const sample = () => { result = check(); };
    await this.settle(sample);
    if (result) return result;
    // A detached load can outlive the input. Observe natural progress, then
    // confirm exactly once. A later redraw cannot repair a failed confirmation.
    await this.waitForFrame(check, label);
    await this.settle(sample);
    assert.ok(result, `${label}: the loaded screen must survive the frame barrier`);
    return result;
  }
  async clearDraft() {
    const receipt = await this.nativeFence();
    assert.equal(typeof receipt.clearAfter, 'number', 'native clear-key policy must be observable');
    const remaining = receipt.clearAfter - Date.now();
    if (remaining > 0) await sleep(remaining);
    this.paddingTrace?.({ type: 'clear-send', deadline: receipt.clearAfter, at: Date.now() });
    this.send('\x03');
    await this.settle();
  }
  screen() {
    const buffer = this.term.buffer.active;
    return Array.from({ length: this.term.rows }, (_, y) => buffer.getLine(buffer.viewportY + y)?.translateToString(true) || '');
  }
  tidyFrame() {
    const rows = this.screen();
    for (let top = 0; top < rows.length; top++) {
      const match = /╭─+╮/u.exec(rows[top]);
      if (!match) continue;
      const left = visibleWidth(rows[top].slice(0, match.index)), width = visibleWidth(match[0]);
      const bottom = rows.findIndex((row, index) => index > top && /^╰─+╯$/u.test(sliceByColumn(row, left, width)));
      if (bottom >= 0) return { left, width, top, bottom };
    }
    return undefined;
  }
  async refreshTidyBounds() {
    await this.settle();
    if (!this.observeMenuBounds) return;
    const count = this.events().filter(event => event.type === 'menu_bounds').length;
    this.send('\x1b\x07'); await this.event('menu_bounds', count + 1);
    await this.settle();
    this.menuBounds = this.events().filter(event => event.type === 'menu_bounds').at(-1).bounds ?? undefined;
  }
  tidyRows() {
    const frame = this.tidyFrame();
    if (!frame && this.menuBounds) {
      const bounds = this.menuBounds;
      return this.screen().map((row, index) => index >= bounds.row && index < bounds.row + bounds.height
        ? sliceByColumn(row, bounds.col, bounds.width).trimEnd() : '');
    }
    if (!frame) return this.screen().map(row => row.trimEnd());
    return this.screen().map((row, index) => index > frame.top && index < frame.bottom
      ? sliceByColumn(row, frame.left + 1, frame.width - 2).trimEnd() : '');
  }
  tidyHeading(title) { return this.tidyRows().some(row => row === title || row.length >= 4 && row.endsWith('…') && title.startsWith(row.slice(0, -1))); }
  async completeTidyRows() {
    await this.queue;
    return this.waitForFrame(() => this.tidyRows(), 'complete synchronized popup frame');
  }
  async openTidyMenu() {
    this.send('/tidy-ui\r');
    await until(async () => { await this.refreshTidyBounds(); return this.tidyHeading('Tidy UI') || this.tidyRows().some(row => row.startsWith('→ Code color theme')); }, 'public Tidy UI popup');
    await this.refreshTidyBounds();
  }
  async selectTidyItem(label, activate = true) {
    const selected = () => this.tidyRows().findIndex(row => row.startsWith('→ '));
    let direction = '\x1b[B';
    for (let i = 0; i < 100; i++) {
      await this.refreshTidyBounds();
      const index = selected(), row = this.tidyRows()[index];
      assert.ok(row, `selected public popup row for ${label}: ${this.screen().join('\n')}`);
      const paintedLabel = row.slice(2).split('…')[0].split(/ {2,}/u)[0].replace(/\s+›$/u, '').trimEnd();
      // This root row has an arbitrary theme value; an exact-fit label can leave only one separating space.
      const rootTheme = label === 'Code color theme' && row.startsWith(`→ ${label} `);
      if (rootTheme || label.startsWith(paintedLabel)) {
        if (!activate) return row;
        const before = row;
        this.send('\r');
        const pages = ['Code color theme', 'Status & troubleshooting', 'Highlighting service details', 'Diagnostic logs',
          'Display cache', 'Layout cache activity'];
        if (pages.includes(label)) await until(async () => {
          await this.refreshTidyBounds();
          const rows = this.tidyRows(), selected = rows.find(line => line.startsWith('→ ')) ?? '';
          const first = { 'Status & troubleshooting': 'Reapply Tidy UI appearance', 'Highlighting service details': 'Back',
            'Diagnostic logs': 'Record diagnostic logs', 'Display cache': 'Clear saved layouts', 'Layout cache activity': 'Back' }[label];
          const prefix = selected.slice(2).split('…')[0].split(/ {2,}/u)[0].trimEnd();
          if (this.tidyHeading(label) && (label === 'Display cache' || label === 'Layout cache activity')) return true;
          return (this.tidyHeading(label) || this.menuBounds && !this.tidyFrame()) && !rows.some(line => line.includes('Loading saved code theme')) &&
            (first ? prefix && first.startsWith(prefix) : selected.includes('Follow Pi') || selected.endsWith('Selected'));
        }, `popup page ${label}`);
        else await until(async () => {
          await this.refreshTidyBounds();
          const rows = this.tidyRows();
          const switches = { 'Tidy UI appearance': 'appearanceEnabled', 'Set terminal colors from Pi theme': 'terminalColorsEnabled',
            'Use Occipital highlighting': 'nativeHighlightingEnabled', 'Record diagnostic logs': 'loggingEnabled' };
          if (label === 'Code color variant') {
            const desired = before.endsWith('Dark') ? 'light' : 'dark';
            try { return !rows.includes('Applying…') && JSON.parse(readFileSync(join(this.agent, 'extensions/pi-tidy-ui/config.json'), 'utf8')).syntaxThemeVariant === desired; }
            catch { return false; }
          }
          const key = switches[label];
          if (key) {
            const selected = rows.find(line => line.startsWith('→ '));
            if (selected === before) return false;
            if (key === 'appearanceEnabled' || key === 'loggingEnabled') return selected?.endsWith(before.endsWith('Off') ? 'On' : 'Off') && !rows.includes('Applying…');
            try { return JSON.parse(readFileSync(join(this.agent, 'extensions/pi-tidy-ui/config.json'), 'utf8'))[key] === before.endsWith('Off'); }
            catch { return false; }
          }
          const rootSelection = rows.some(line => line.startsWith('→ Code color theme'));
          if (this.tidyHeading('Code color theme')) {
            const selectedTheme = rows.some(line => line.startsWith(`→ ${label}`) && line.endsWith('Selected'));
            try {
              const choice = JSON.parse(readFileSync(join(this.agent, 'extensions/pi-tidy-ui/config.json'), 'utf8')).syntaxTheme;
              return selectedTheme && choice?.kind === (label === 'Follow Pi theme' ? 'pi' : 'theme');
            } catch { return false; }
          }
          if (this.tidyHeading('Tidy UI') || this.menuBounds && rootSelection) {
            if (!rootSelection) return false;
            try {
              const choice = JSON.parse(readFileSync(join(this.agent, 'extensions/pi-tidy-ui/config.json'), 'utf8')).syntaxTheme;
              return choice?.kind === (label === 'Follow Pi theme' ? 'pi' : 'theme');
            } catch { return false; }
          }
          if (label === 'Clear saved layouts') return observedClearResult(rows) !== undefined;
          return rows.some(line => /Done\.|Status refreshed\./u.test(line));
        }, `popup action ${label}`);
        await this.refreshTidyBounds();
        return;
      }
      const rows = this.tidyRows(), target = rows.findIndex(candidate => candidate.startsWith('  ') &&
        (label === 'Code color theme' && candidate.trimStart().startsWith(`${label} `) ||
          label.startsWith(candidate.trimStart().split('…')[0].split(/ {2,}/u)[0].replace(/\s+›$/u, '').trimEnd())));
      if (target >= 0) direction = target < index ? '\x1b[A' : '\x1b[B';
      const before = `${index}:${row}`;
      this.send(direction);
      await this.settle(); await this.refreshTidyBounds();
      if (`${selected()}:${this.tidyRows()[selected()]}` === before) direction = direction === '\x1b[B' ? '\x1b[A' : '\x1b[B';
    }
    assert.fail(`Public popup item not found: ${label}`);
  }
  async closeTidyMenu() {
    const framed = !!this.tidyFrame(), selected = this.tidyRows().find(row => row.startsWith('→ '));
    this.send('\x03');
    // The restored transcript may itself contain native → read summaries.
    await until(async () => {
      await this.refreshTidyBounds();
      return this.observeMenuBounds ? !this.menuBounds : framed ? !this.tidyFrame() : !this.tidyRows().includes(selected);
    }, 'popup closed');
  }
  async tidyPage(path = []) {
    await this.openTidyMenu();
    try { for (const label of path) await this.selectTidyItem(label); return this.tidyRows(); }
    finally { await this.closeTidyMenu(); }
  }
  async appearance(enabled, { alreadyOpen = false, leaveOpen = false } = {}) {
    if (alreadyOpen) await until(async () => { await this.refreshTidyBounds(); return this.tidyRows().some(row => row.startsWith('→ ')); }, 'shortcut opened public settings popup');
    else await this.openTidyMenu();
    try {
      const row = await this.selectTidyItem('Tidy UI appearance', false);
      if (row.endsWith(enabled ? 'Off' : 'On')) await this.selectTidyItem('Tidy UI appearance');
      else if (enabled) { await this.selectTidyItem('Status & troubleshooting'); await this.selectTidyItem('Reapply Tidy UI appearance'); }
    } finally { if (!leaveOpen) await this.closeTidyMenu(); }
  }
  async terminalColors(enabled, { alreadyOpen = false } = {}) {
    if (alreadyOpen) await this.waitForFrame(() => this.tidyHeading('Tidy UI'), 'shortcut opened terminal-color settings');
    else await this.openTidyMenu();
    try {
      const row = await this.selectTidyItem('Set terminal colors from Pi theme', false);
      if (row.endsWith(enabled ? 'Off' : 'On')) await this.selectTidyItem('Set terminal colors from Pi theme');
      else if (enabled) { await this.selectTidyItem('Status & troubleshooting'); await this.selectTidyItem('Reapply terminal colors'); }
    } finally { await this.closeTidyMenu(); }
  }
  async diagnosticLogging(enabled) {
    await this.openTidyMenu();
    try {
      await this.selectTidyItem('Status & troubleshooting'); await this.selectTidyItem('Diagnostic logs');
      const row = await this.selectTidyItem('Record diagnostic logs', false);
      if (row.endsWith(enabled ? 'Off' : 'On')) await this.selectTidyItem('Record diagnostic logs');
    } finally { await this.closeTidyMenu(); }
  }
  async cacheSnapshot(clear = false, { alreadyOpen = false, beforeClose } = {}) {
    if (alreadyOpen) await this.waitForFrame(() => this.tidyHeading('Tidy UI'), 'shortcut opened cache popup');
    else await this.openTidyMenu();
    try {
      await this.selectTidyItem('Status & troubleshooting'); await this.selectTidyItem('Display cache');
      let clearedLayouts;
      if (clear) {
        await this.selectTidyItem('Clear saved layouts');
        clearedLayouts = observedClearResult(await this.completeTidyRows());
        assert.ok(clearedLayouts !== undefined, 'an explicit Clear receipt is visible');
        this.captureScreen('tidy-cache-cleared', { clearedLayouts });
      }
      const backToStatus = async () => {
        this.send('\x1b');
        await this.waitForFrame(() => this.tidyHeading('Status & troubleshooting'), 'return to troubleshooting from the cache details');
      };
      if (clear) { await backToStatus(); await this.selectTidyItem('Display cache'); }
      const layouts = observedCacheLayouts(await this.readCacheDetailRows('Display cache', /cache\)\.$/u));
      await backToStatus();
      await this.selectTidyItem('Layout cache activity');
      const activity = await this.readCacheDetailRows('Layout cache activity', /layout\.$/u);
      const result = { ...layouts, ...observedCacheActivity(activity), ...(clear ? { clearedLayouts } : {}) };
      beforeClose?.(result); return result;
    } finally { await this.closeTidyMenu(); }
  }
  async readCacheDetailRows(title, lastLine) {
    const visibleDetails = rows => {
      const firstChoice = title === 'Display cache' ? /^(?:→ | {2})Clear saved layouts$/u : /^(?:→ | {2})Back$/u;
      const start = rows.indexOf(title) + 2, end = rows.findIndex(row => firstChoice.test(row));
      assert.ok(start > 1 && end > start, `public ${title} details and choices are visible`);
      const details = rows.slice(start, end);
      if (details.at(-1) === '') details.pop();
      return details;
    };
    const collected = [];
    let page = visibleDetails(await this.completeTidyRows());
    for (;;) {
      collected.push(...page);
      if (page.some(row => lastLine.test(row))) return collected;
      const previous = page;
      this.send('\x1b[6~');
      page = await this.waitForFrame(() => {
        const next = visibleDetails(this.tidyRows());
        return JSON.stringify(next) !== JSON.stringify(previous) && next;
      }, `page through ${title}`);
      // Only the last page can overlap the previous page: the scroll offset clamps at the end.
      if (page.some(row => lastLine.test(row))) {
        let overlap = Math.min(previous.length, page.length);
        while (overlap > 0 && JSON.stringify(previous.slice(-overlap)) !== JSON.stringify(page.slice(0, overlap))) overlap--;
        return collected.concat(page.slice(overlap));
      }
    }
  }
  async captureSettled(name, { action, signal, screen = true } = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort(signal.reason);
    const timeout = Object.assign(new Error(`Capture deadline exceeded: ${name}`), { code: 'CAPTURE_TIMEOUT' });
    const watchdog = setTimeout(() => controller.abort(timeout), 12000);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    let id, received = false, failure;
    const lifecycle = this.waitForProgress(() => { this.health(); return false; }, 'settled capture lifecycle', controller.signal);
    void lifecycle.catch(() => {});
    try {
      controller.signal.throwIfAborted();
      await Promise.race([action?.(controller.signal), lifecycle]);
      controller.signal.throwIfAborted();
      id = ++this.nativeSequence;
      const receipt = await Promise.race([this.nativeFence(id, 4, controller.signal, { screen }), lifecycle]);
      controller.signal.throwIfAborted();
      received = true;
      const result = { sample: receipt.sample, receipt: {
        id: receipt.id, generation: receipt.generation, frames: receipt.frames,
      } };
      if (screen === false) return result;
      const snapshot = this.nativeSnapshots.get(receipt);
      assert.ok(snapshot, 'missing settled receipt-bound capture');
      assert.equal(snapshot.width, receipt.columns); assert.equal(snapshot.rows, receipt.rows);
      return this.captureScreen(name, result, snapshot);
    } catch (error) { failure = error; throw error; }
    finally {
      clearTimeout(watchdog); signal?.removeEventListener('abort', abort);
      controller.abort(failure ?? new Error('Capture completed'));
      if (id !== undefined && !received && failure?.code !== 'CAPTURE_CANCELLED' && !this.exited) {
        this.send(`\x1b[?997;${id};5n`);
      }
    }
  }
  async capturePrepared(name, prepared) {
    const start = performance.now(), stages = [], controller = new AbortController();
    let failure;
    const timeout = Object.assign(new Error(`Capture deadline exceeded: ${name}`), { code: 'CAPTURE_TIMEOUT' });
    const watchdog = setTimeout(() => controller.abort(timeout), 12000);
    const stage = label => {
      stages.push({ stage: label, elapsedMs: performance.now() - start });
      this.nativeProgress.emit('capture-stage', label);
      if (performance.now() - start >= 12000) throw timeout;
      controller.signal.throwIfAborted();
    };
    try {
      stage('input-frame');
      const initial = await this.nativeFence(++this.nativeSequence, 0, controller.signal);
      const selection = selectPreparations(this.events(), prepared);
      stage('preparation-event');
      await this.waitForProgress(() => completedPreparations(this.events(), selection), 'selected card preparation', controller.signal);
      stage('component-dump');
      const dump = await componentDump(this, name, controller.signal);
      stage('physical-capture');
      const receipt = await this.nativeFence(++this.nativeSequence, 3, controller.signal);
      assert.equal(receipt.generation, initial.generation, 'renderer changed during capture');
      assert.ok(completedPreparations(this.events(), selection), 'the selected preparation must still be current');
      const snapshot = this.nativeSnapshots.get(receipt);
      assert.ok(snapshot, 'missing receipt-bound capture');
      assert.equal(snapshot.width, receipt.columns); assert.equal(snapshot.rows, receipt.rows);
      stage('persist');
      this.session = dump.session;
      const result = this.captureScreen(name, dump, snapshot);
      stage('complete');
      return result;
    } catch (error) {
      failure = error;
      console.error('Prepared capture failed:', JSON.stringify({ stages, elapsedMs: performance.now() - start, snapshotCopies: this.snapshotCopies }));
      throw error;
    } finally {
      clearTimeout(watchdog);
      try { writeFileSync(join(this.output, `${name}.capture-trace.json`), JSON.stringify(stages, null, 2)); }
      catch (error) { if (failure) throw new AggregateError([failure, error], 'Capture failed and its diagnostics could not be saved'); throw error; }
      if (!failure) {
        const elapsed = performance.now() - start;
        if (elapsed >= 12000) throw timeout;
        if (elapsed > 1000) console.warn(`Slow prepared capture: ${Math.round(elapsed)}ms; expected <=1000ms`);
      }
    }
  }
  async capture(name, { sampleAnimation = false, prepared } = {}) {
    if (prepared) {
      assert.equal(sampleAnimation, false, 'prepared-source capture does not use the legacy animation window');
      return this.capturePrepared(name, prepared);
    }
    const dump = await componentDump(this, name);
    this.session = dump.session;
    return this.captureCompleteScreen(name, dump, sampleAnimation);
  }
  async captureCompleteScreen(name, dump, sampleAnimation = false) {
    if (sampleAnimation) await this.observeAnimation();
    const receipt = await this.nativeFence(++this.nativeSequence, 3);
    const snapshot = this.nativeSnapshots.get(receipt);
    assert.ok(snapshot, 'an explicit capture must retain its receipt-bound cells');
    assert.equal(snapshot.width, receipt.columns); assert.equal(snapshot.rows, receipt.rows);
    return this.captureScreen(name, dump, snapshot);
  }
  captureScreen(name, dump, snapshot = detachTerminalScreen(this.term)) {
    const { screen, cells } = snapshot;
    writeFileSync(join(this.output, `${name}.screen.txt`), screen.join('\n'));
    writeFileSync(join(this.output, 'terminal.ansi'), Buffer.concat(this.raw));
    const fd = openSync(join(this.output, `${name}.screen.json`), 'w');
    try {
      writeFileSync(fd, '[');
      for (let index = 0; index < cells.length; index++) writeFileSync(fd, `${index ? ',' : ''}${JSON.stringify(cells[index])}`);
      writeFileSync(fd, ']');
    } finally { closeSync(fd); }
    return { ...dump, screen, cells };
  }
  async run(scenario = 'suite') {
    const count = this.events().filter((e) => e.type === 'agent_end').length;
    this.send(`run ${scenario}\r`);
    await this.event('agent_end', count + 1);
    await this.waitForScreen(rows => rows.some(line => line.includes(`TERMINAL_DONE_${scenario}`)), `completed scenario frame: ${scenario}`);
  }
  async resize(cols, rows = 80, sampleAnimation = false) {
    const id = ++this.resizeSequence;
    this.term.resize(cols, rows);
    this.child.stdin.write(JSON.stringify({ resize: [cols, rows], id }) + '\n');
    await this.waitForProgress(() => {
      this.health();
      return this.ptySize?.id === id && this.ptySize.width === cols && this.ptySize.height === rows;
    }, `PTY resize ${id}: ${cols}x${rows}`);
    // ioctl completion precedes Node's SIGWINCH/TTY refresh. Read the driver's
    // actual host observation, never infer dimensions from quiet output.
    // Identical sizes need no new resize event, but still require the fresh receipt above.
    await this.waitForProgress(() => {
      const size = this.events().findLast(event => event.type === 'terminal_size');
      return size?.width === cols && size.height === rows;
    }, `Pi geometry ${id}: ${cols}x${rows}`);
    if (sampleAnimation) await this.observeAnimation(); else await this.settle();
  }
  async quit(input = '/quit\r') {
    this.health();
    this.expectedPiExit = 0;
    this.send(input);
    await this.waitForProgress(() => {
      if (this.error) throw this.error;
      return this.closed;
    }, 'normal Pi exit');
    await this.queue;
    assert.equal(this.piExit, 0, 'normal quit requires the actual Pi exit receipt');
    assert.deepEqual(this.exited, { code: 0, signal: null }, 'normal quit requires successful bridge closure');
  }
  async close() {
    if (this.closing) return;
    this.closing = true;
    writeFileSync(join(this.output, 'terminal.ansi'), Buffer.concat(this.raw));
    writeFileSync(join(this.output, 'bridge.stderr'), this.stderr);
    writeFileSync(join(this.output, 'pointer-inputs.json'), JSON.stringify(this.pointerInputs, null, 2));
    if (this.session && existsSync(this.session)) copyFileSync(this.session, join(this.output, 'session.jsonl'));
    if (existsSync(join(this.work, 'written.txt')))
      copyFileSync(join(this.work, 'written.txt'), join(this.output, 'written.txt'));
    if (!this.closed) {
      const done = once(this.child, 'close');
      if (!this.exited) this.child.stdin.end('{"stop":true}\n');
      const timer = setTimeout(() => this.child.kill('SIGTERM'), 2500);
      let deadline;
      try { await Promise.race([done, new Promise((_, reject) => {
        deadline = setTimeout(() => reject(new Error('Bridge cleanup timeout')), 5500);
      })]); }
      finally { clearTimeout(timer); clearTimeout(deadline); }
    }
    await this.queue;
    writeFileSync(join(this.output, 'terminal.ansi'), Buffer.concat(this.raw));
    if (this.shutdown) writeFileSync(join(this.output, 'shutdown.json'), JSON.stringify(this.shutdown));
    this.rl.close(); this.term.dispose();
    if (this.error) throw this.error;
  }
  dispose() { rmSync(this.temp, { recursive: true, force: true }); }
}
