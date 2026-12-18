import '../../../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { readInputs } from '../../../../../../scripts/test/context.mjs';
import { dependencyIdentity } from '../../../../../../scripts/test/prepare.mjs';
import { scopeResources } from '../../../../../../scripts/test/resources.mjs';
import { AftInputError, admitAftInputs, readJSON, sha256, validateAftSelection } from '../../../../../integration/aft-inputs.mjs';
import { compare } from '../../../../../integration/aft-edit/compare.mjs';
import { PiTerminal, byName, lines, plain } from '../../../../../fixtures/terminal/terminal-harness.mjs';
import { stagePreparedAdapter } from './prepared-adapter.mjs';
import { readClosedTraffic, trafficEvents } from './closed-journal.mjs';

const filename = 'a.txt', initial = 'one\ntwo\nthree\n', initialTag = '2543';
// AFT 0.74.0: low 16 bits of XXH32(seed 0) of the final LF bytes, without trailing spaces.
const finalTag = '3842';
const scenario = 'highlighting-limits-edit';
const opLine = /^op_id: op-\d+-[0-9a-f]+$/u;
const text = value => [{ type: 'text', text: value }];
const traffic = terminal => trafficEvents(terminal.events());
const check = (actual, expected, field) => compare(expected, actual, field);

function admit() {
  try {
    const inputs = readInputs(), parent = dirname(dirname(realpathSync(inputs.inputsPath)));
    const selection = validateAftSelection(readJSON(join(parent, 'selection.json')));
    if (selection.mode !== 'baseline' || inputs.pi.version !== selection.pi) throw new AftInputError('Expected the pinned AFT baseline and corresponding prepared Pi');
    const modules = join(inputs.pi.root, 'node_modules');
    if (!inputs.install?.modules || dependencyIdentity(modules) !== inputs.install.modules) throw new AftInputError('Prepared Pi dependency graph changed');
    const adapter = realpathSync(join(parent, 'adapter'));
    const admitted = admitAftInputs([join(parent, 'aft'), adapter, modules], JSON.stringify(selection));
    const runs = realpathSync(join(inputs.preparation, 'runs'));
    if (/^\/(?:var\/)?tmp(?:\/|$)/u.test(runs)) throw new AftInputError('Prepare AFT inputs outside /tmp and /var/tmp: the Edit backup path must be exercised');
    const staged = stagePreparedAdapter(runs, { ...admitted, manifest: readFileSync(join(adapter, 'package.json')) });
    return { actual: admitted.actual, executable: admitted.executable, staged, runs };
  } catch (error) {
    throw new Error(`AFT Edit terminal [input]: ${error instanceof AftInputError ? error.message : 'Cannot read the prepared AFT/Pi inputs'}`);
  }
}

const admitted = admit();
after(() => rmSync(admitted.staged.root, { recursive: true, force: true }));

function expectedScenario(mode, workspace) {
  const word = mode === 'default' ? 'DEFAULT' : 'HASHLINE';
  const diff = `-1 one\n+1 ${word}\n 2 two\n 3 three`;
  const readText = mode === 'default' ? '1: one\n2: two\n3: three\n'
    : `[${workspace}/${filename}#${initialTag}]\n1:one\n2:two\n3:three\n`;
  const editArgs = mode === 'default' ? { path: filename, edits: [{ oldString: 'one', newString: word }] }
    : { patch: `[${filename}#${initialTag}]\nPUT 1:\n+${word}` };
  return { word, diff, readText, requestedPath: join(workspace, filename), bytes: `${word}\ntwo\nthree\n`, calls: [
    { name: 'read', arguments: { path: filename } }, { name: 'edit', arguments: editArgs },
  ] };
}

function readResult(value, mode, { readText, requestedPath }) {
  assert.match(value?.details?.id ?? '', /^\d+$/u, 'AFT Read bridge request ID');
  return { name: 'read', content: text(readText), isError: false, details: {
    id: value.details.id, success: true, content: readText, complete: true, total_lines: 3,
    lines_read: 3, start_line: 1, end_line: 3, truncated: false,
    ...(mode === 'default' ? { read_output_tail: null } : { requested_path: requestedPath, hashline_tag: initialTag }),
    byte_size: Buffer.byteLength(initial), text: readText,
  } };
}

function editResult(value, mode, diff) {
  const single = { diff, firstChangedLine: 1, additions: 1, deletions: 1 };
  if (mode === 'default') return { name: 'edit', content: text('Edited (+1/-1).'), isError: false,
    details: { ...single, editsApplied: 1, formatted: false, formatSkippedReason: 'no_formatter_configured' } };
  const item = value?.details?.classifications?.[0];
  assert.match(item?.backup_id ?? '', /^backup-\d+$/u, 'Hashline Edit must have a backup');
  const operation = value?.content?.[0]?.text?.split('\n').at(-1);
  assert.match(operation ?? '', opLine, 'Hashline Edit operation ID');
  return { name: 'edit', isError: false,
    content: text(`1 of 1 files applied\nprimary ${filename}: applied (applied)\n[${filename}#${finalTag}]\n${operation}`),
    details: { ...single, files: [{ path: filename, diff, additions: 1, deletions: 1 }], complete: true, partial: false,
      classifications: [{ requested_path: filename, role: 'primary', classification: 'applied', mutation_state: 'applied',
        final_tag: finalTag, backup_id: item.backup_id, format_skipped_reason: null, tag_notice: null, remove_file: false }] } };
}

function assertTraffic(events, mode, expectedScenario) {
  const { calls, diff } = expectedScenario;
  const actualResults = events.filter(event => event.type === 'result');
  const results = [readResult(actualResults[0], mode, expectedScenario), editResult(actualResults[1], mode, diff)];
  const expected = [{ type: 'model_context', results: [] }];
  for (const [i, { name, arguments: input }] of calls.entries()) {
    expected.push({ type: 'call', name, input }, { type: 'result', ...results[i] },
      { type: 'model_context', results: results.slice(0, i + 1) });
  }
  check(events, expected, 'live.journal');
  return results;
}

function assertMessages(branch, calls, results) {
  const messages = branch.filter(entry => entry.type === 'message').map(entry => entry.message);
  check(messages.map(message => message.role), ['system', 'user', 'assistant', 'toolResult', 'assistant', 'toolResult', 'assistant'], 'saved.roles');
  assert.equal(messages[1].content[0].text, `run ${scenario}`, 'persisted user prompt');
  for (const [index, expected] of calls.entries()) {
    const call = messages[2 + index * 2], returned = messages[3 + index * 2];
    check(call.content, [{ type: 'toolCall', id: returned.toolCallId, ...expected }], `saved.call.${index}`);
    const { toolName: name, content, details, isError } = returned;
    check({ name, content, details, isError }, results[index], `saved.result.${index}`);
  }
  assert.notEqual(messages[3].toolCallId, messages[5].toolCallId, 'Read and Edit use distinct saved call IDs');
  check(messages.at(-1).content, text(`TERMINAL_DONE_${scenario}`), 'saved.final');
}

function normalizeResult(result) {
  if (result.name === 'read') return { ...result, details: { ...result.details, id: '<bridge-request-id>' } };
  const item = result.details.classifications?.[0];
  if (!item) return result;
  const report = result.content[0].text.split('\n');
  report[report.length - 1] = 'op_id: op-<id>';
  return { ...result, content: text(report.join('\n')), details: { ...result.details,
    classifications: [{ ...item, backup_id: 'backup-<id>' }] } };
}

function normalizeTraffic(events) {
  // Each ID and its positions were validated before comparison. Paths and result text otherwise stay exact.
  return events.map(event => event.type === 'result' ? normalizeResult(event)
    : event.type === 'model_context' ? { ...event, results: event.results.map(normalizeResult) } : event);
}

function executionMessages(branch) {
  return branch.filter(entry => entry.type === 'message' && entry.message.role !== 'system').map(({ message }) => {
    const { timestamp, durationMs, ...stable } = message;
    assert.ok(Number.isFinite(timestamp), 'persisted message timestamp');
    if (durationMs !== undefined) assert.ok(Number.isFinite(durationMs) && durationMs >= 0, 'persisted duration');
    if (stable.role !== 'toolResult') return stable;
    const { toolName, content, details, isError } = stable;
    const normalized = normalizeResult({ name: toolName, content, details, isError });
    return { ...stable, content: normalized.content, details: normalized.details };
  });
}

function disk(workspace, bytes) {
  check(readdirSync(workspace), [filename], 'disk.files');
  assert.ok(lstatSync(join(workspace, filename)).isFile(), 'edited path is an ordinary file');
  assert.ok(readFileSync(join(workspace, filename)).equals(Buffer.from(bytes)), 'disk file bytes');
}

function roleRgb(capture, role) {
  const rgb = /\x1b\[38;2;(\d+);(\d+);(\d+)m/u.exec(capture.summaryStyles[role]);
  assert.ok(rgb, `public ${role} color is RGB`);
  return Number(rgb[1]) * 65536 + Number(rgb[2]) * 256 + Number(rgb[3]);
}

function card(capture, word) {
  const edits = byName(capture, 'edit');
  assert.equal(edits.length, 1, 'owned Edit card count');
  assert.equal(edits[0].expanded, true, 'owned Edit card is expanded');
  const rows = lines(edits[0]);
  const title = rows.findIndex(row => row.trim() === `┃ ← Edited ${filename}`);
  assert.ok(title >= 0, 'owned Edit card title and path');
  const changedAt = rows.findIndex((row, index) => index > title && row.trim() === '┃  1 - one');
  assert.ok(changedAt > title, 'removed row follows the owned Edit title');
  const changed = rows.slice(changedAt, changedAt + 2);
  check(changed.map(row => row.trim()), ['┃  1 - one', `┃  1 + ${word}`], 'card.changed-rows');
  const screen = capture.screen.map(plain);
  const starts = screen.flatMap((_, index) => rows.every((row, i) => screen[index + i] === row) ? [index] : []);
  assert.equal(starts.length, 1, 'the complete owned Edit card appears once in the physical screen');
  // Pi's public classifier uses mdCodeBlock for this plain .txt fixture.
  const codeForeground = roleRgb(capture, 'mdCodeBlock');
  const paint = changed.map((row, i) => {
    const cells = capture.cells[starts[0] + changedAt + i];
    const sign = i === 0 ? '-' : '+';
    const column = row.indexOf(` ${sign} `) + 1;
    const glyphs = cells.slice(column, row.length);
    assert.equal(glyphs.map(cell => cell.text).join(''), row.slice(column), 'physical changed glyphs');
    const role = i === 0 ? 'toolDiffRemoved' : 'toolDiffAdded';
    assert.equal(glyphs[0].fg, roleRgb(capture, role), `physical ${role} sign color`);
    assert.equal(glyphs[0].fgMode, 0x3000000, `physical ${role} RGB mode`);
    for (const cell of glyphs.slice(2)) {
      assert.equal(cell.fg, codeForeground, `physical ${sign} code foreground`);
      assert.equal(cell.fgMode, 0x3000000, `physical ${sign} code RGB mode`);
    }
    assert.ok(glyphs.every(cell => cell.bgMode === 0x3000000 && !cell.inverse), 'changed glyphs have RGB diff backgrounds without inversion');
    return glyphs;
  });
  assert.notEqual(paint[0][0].bg, paint[1][0].bg, 'removed and added rows have different diff backgrounds');
  return { rows, paint };
}

let stop;

function verifyResourceFence() {
  const scope = scopeResources();
  const verified = scope.available && scope.pidsEvents?.max === 0 &&
    ['high', 'max', 'oom', 'oom_kill', 'oom_group_kill'].every(key => scope.memoryEvents?.[key] === 0);
  if (!verified) {
    stop = true;
    throw new Error('The kernel resource scope is unavailable or recorded a resource-limit event');
  }
}

async function checkMode(mode) {
  assert.equal(stop, undefined, `AFT Edit terminal [${mode}/setup]: a previous scope or shutdown fence failed`);
  const workspace = mkdtempSync(join(admitted.runs, `aft-edit-${mode}-`));
  const expected = expectedScenario(mode, workspace);
  const terminals = [], configs = [];
  let phase = 'workspace', primary;
  const start = async (name, tidyUi, session) => {
    verifyResourceFence();
    const xdg = mkdtempSync(join(admitted.runs, 'aft-edit-config-'));
    configs.push(xdg);
    const config = join(xdg, 'cortexkit');
    mkdirSync(config);
    writeFileSync(join(config, 'aft.jsonc'), JSON.stringify({ edit_mode: mode, disabled_tools: [],
      indexes: { semantic: false, callgraph: false, trigram: false }, file_access: { outside_project: 'refuse' } }));
    const terminal = new PiTerminal(`aft-edit-${mode}-${name}`, { tidyUi, session, workspace, seedFixtures: false,
      extensions: [admitted.staged.entry], mode: 'fullscreen', dimensions: { columns: 120, rows: 95 },
      tidyUiSettings: { nativeHighlightingEnabled: false, terminalColorsEnabled: false, syntaxTheme: { kind: 'pi' } },
      extraEnv: { AFT_BINARY_PATH: admitted.executable, XDG_CONFIG_HOME: xdg },
    });
    terminals.push(terminal);
    try { await terminal.ready(); }
    catch (error) { throw new Error(`${error.message}; retained terminal output: ${join(terminal.output, 'terminal.ansi')}`); }
    return terminal;
  };
  const close = async terminal => {
    try {
      await terminal.quit('\x04');
      await terminal.close();
      assert.equal(terminal.shutdown?.escalations, 0, 'normal bridge shutdown without escalation');
      verifyResourceFence();
    } catch (error) { stop = true; throw error; }
  };
  const live = async (name, owned) => {
    phase = `${name}/seed`;
    writeFileSync(join(workspace, filename), initial);
    disk(workspace, initial);
    phase = `${name}/startup`;
    const terminal = await start(name, owned);
    writeFileSync(join(terminal.output, 'highlighting-limits.json'), JSON.stringify({ calls: expected.calls, holdAfterRead: true }));
    phase = `${name}/read`;
    terminal.send(`run ${scenario}\r`);
    await terminal.event('highlighting_limits_read_ready');
    const read = traffic(terminal).find(event => event.type === 'result');
    check(read, { type: 'result', ...readResult(read, mode, expected) }, 'live.Read');
    disk(workspace, initial);
    writeFileSync(join(terminal.output, 'highlighting-limits-after-read'), 'go');
    phase = `${name}/edit`;
    await terminal.event('agent_end');
    await terminal.settle();
    if (owned) { terminal.send('\x0f'); await terminal.settle(); }
    const capture = await terminal.capture('physical-live');
    const results = assertTraffic(traffic(terminal), mode, expected);
    assertMessages(capture.branch, expected.calls, results);
    const paint = owned ? card(capture, expected.word) : undefined;
    disk(workspace, expected.bytes);
    assert.ok(capture.session && capture.cwd === workspace, 'live capture identifies the original workspace and session');
    const bytes = readFileSync(capture.session);
    const [header, ...saved] = bytes.toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    assert.equal(header.type, 'session', 'original Pi session header');
    check(saved, capture.branch, 'original.session-branch');
    phase = `${name}/close`;
    await close(terminal);
    assert.ok(readFileSync(capture.session).equals(bytes), 'live close leaves the original session unchanged');
    disk(workspace, expected.bytes);
    const events = readClosedTraffic(terminal.output);
    assertTraffic(events, mode, expected);
    return { capture, terminal, bytes, events, paint, saved };
  };
  try {
    const native = await live('aft-only', false), owned = await live('owned', true);
    phase = 'live-comparison';
    check(normalizeTraffic(owned.events), normalizeTraffic(native.events), 'live.parity.journal');
    check(executionMessages(owned.saved), executionMessages(native.saved), 'live.parity.saved-messages');
    const original = owned.capture.session;
    assert.notEqual(original, native.capture.session, 'independent live sessions');
    phase = 'replay/start';
    const replay = await start('replay', true, original);
    replay.send('\x0f'); await replay.settle();
    phase = 'replay/capture';
    const restored = await replay.capture('physical-restored');
    assert.equal(restored.session, original, 'replay uses the original owned session path');
    assert.equal(restored.cwd, workspace, 'replay uses the original workspace');
    check(card(restored, expected.word), owned.paint, 'replay.card');
    check(restored.branch, owned.capture.branch, 'replay.persisted');
    assert.ok(readFileSync(original).equals(owned.bytes), 'original session bytes before replay close');
    disk(workspace, expected.bytes);
    phase = 'replay/close';
    await close(replay);
    assert.ok(readFileSync(original).equals(owned.bytes), 'original session bytes after replay close');
    disk(workspace, expected.bytes);
    const replayTraffic = readClosedTraffic(replay.output).map(event => event.type);
    check(replayTraffic, [], 'replay.journal-through-close');
    console.log(JSON.stringify({ aftEditTerminal: mode, inputs: admitted.actual, diffVersion: admitted.staged.diff,
      terminals: [native.terminal.output, owned.terminal.output, replay.output],
      live: { calls: 2, results: 2, modelContexts: 3 }, replayTraffic: replayTraffic.length,
      originalSession: original, originalSha256: sha256(owned.bytes), diskSha256: sha256(expected.bytes) }));
  } catch (error) {
    primary = new Error(`AFT Edit terminal [${mode}/${phase}]: ${String(error.message).slice(0, 350)}`);
    throw primary;
  } finally {
    const failures = [];
    for (const terminal of terminals) {
      if (!terminal.closing) {
        try {
          await terminal.close();
          assert.equal(terminal.shutdown?.escalations, 0, 'bridge cleanup without escalation');
          assert.equal(terminal.exited?.signal, null, 'bridge cleanup without unexpected signal');
        } catch (error) { stop = true; failures.push(error); }
      }
      try { terminal.dispose(); } catch (error) { stop = true; failures.push(error); }
    }
    for (const path of [workspace, ...configs]) {
      try { rmSync(path, { recursive: true, force: true }); } catch (error) { stop = true; failures.push(error); }
    }
    if (failures.length) {
      const cleanup = `AFT Edit terminal [${mode}/cleanup]: ${failures.length} failure(s); ${String(failures[0].message).slice(0, 180)}`;
      if (primary) console.error(cleanup);
      else throw new Error(cleanup);
    }
  }
}

for (const mode of ['default', 'hashline']) {
  test(`AFT Edit terminal: ${mode} compares live tool traffic and restores the owned card`, { timeout: 120_000 }, () => checkMode(mode));
}
