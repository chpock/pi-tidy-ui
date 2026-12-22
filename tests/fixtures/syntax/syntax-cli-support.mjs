// Shared syntax-CLI preparation/assertions. Importing this module registers no tests.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { PiTerminal } from '../terminal/terminal-harness.mjs';
import { closeTerminals, runCleanupSteps } from '../terminal/terminal-cleanup.mjs';
import { createSyntaxStockReferences } from './syntax-stock-reference.mjs';
import { readPendingJson, nativeReady, themePhaseReady, semanticStyle, semanticPhaseReady } from './syntax-observation.mjs';
import { cleanupEvidence, readinessEvidence } from './syntax-failure-evidence.mjs';
import { PI_REGION_ROLES } from '../../../src/syntax/pi-adapter.ts';
import { SEMANTIC_REGIONS } from '../../../src/appearance/semantic-regions.ts';
import { samplePiPrefix } from '../../../src/appearance/terminal-ink.ts';
import { THEME_CATALOGUE, THEME_FAMILIES, themeFamilyHasSelectableLight } from '../../../src/themes/catalogue.ts';
import { themeLabels } from '../../../src/application/menu-model.ts';
import { sampleOwnedPalette } from '../../../src/themes/owned-palette.ts';
import { childEnv, readInputs, validateNative } from '../../../scripts/test/context.mjs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { after } from 'node:test';
import { stageExtensionPackage } from '../../../scripts/release/extension-release.mjs';

const inputs = readInputs();
function requiredSharedHost() {
  if (!inputs.sharedHost?.path) throw new Error('Shared syntax terminal profile requires a prepared shared host');
  return inputs.sharedHost.path;
}
async function prepareSyntaxPackage() {
  await mkdir(resolve('.test-artifacts'), { recursive: true });
  const directory = await mkdtemp(resolve('.test-artifacts/syntax-package-')), source = join(directory, 'extension');
  after(() => rm(directory, { recursive: true, force: true }));
  // A real-version copy exercises published bootstrap without weakening source 0.0.0's local-only rule.
  const release = JSON.parse(await readFile(resolve('tests/fixtures/packaging/occipital-release-0.1.4.json'), 'utf8'));
  await stageExtensionPackage({ root: resolve('.'), output: source, version: '0.0.0-cli', release });
  const fixture = 'tests/fixtures/syntax/syntax-driver.ts', loggingFixture = 'tests/fixtures/pi-drivers/logging-driver.ts';
  for (const file of [fixture, loggingFixture, 'tests/fixtures/syntax/syntax-local-work.ts',
    'tests/fixtures/syntax/syntax-suspend-probe.ts', 'tests/fixtures/syntax/owned-launch-probe.ts', 'tests/fixtures/pi-drivers/presentation-driver.ts',
    'tests/fixtures/terminal/terminal-capture.mjs', 'tests/fixtures/terminal/terminal-output.ts']) {
    const target = join(source, file);
    await mkdir(dirname(target), { recursive: true });
    await cp(resolve(file), target);
  }
  return { extensionRoot: source, fixture: join(source, fixture), loggingFixture: join(source, loggingFixture) };
}
async function prepareSyntaxNative() {
  const binary = validateNative(inputs).path;
  const prepared = await prepareSyntaxPackage();
  const helperVersion = binary ? execFileSync(resolve(binary), ['--version'], { encoding: 'utf8', timeout: 30000, env: childEnv(resolve('.test-artifacts/syntax-version')) }).trim().match(/^occipital (\S+)$/)?.[1] : undefined;
  if (!helperVersion) throw new Error('Unexpected local artifact version output');
  assert.equal(helperVersion, inputs.native.version, 'actual helper matches the prepared native identity');
  const descriptor = binary ? { TIDY_UI_TEST_OCCIPITAL_BIN: resolve(binary), TIDY_UI_TEST_OCCIPITAL_VERSION: helperVersion,
    TIDY_UI_TEST_OCCIPITAL_SHA: createHash('sha256').update(readFileSync(binary)).digest('hex'),
    TIDY_UI_TEST_OCCIPITAL_BYTES: String(statSync(binary).size), TIDY_UI_TEST_SYNTAX_CARDS: '1' } : undefined;

  return { ...prepared, binary, descriptor };
}

const pause = ms => new Promise(done => setTimeout(done, ms));

async function until(check, label) {
  for (let end = Date.now() + 12000; Date.now() < end;) { const result = await check(); if (result) return result; await pause(30); }
  throw new Error('Timed out: ' + label);
}

async function stats(terminal, name) {
  terminal.send(`/tidy-ui-syntax-stats ${name}\r`);
  return until(() => {
    terminal.health();
    return readPendingJson(`${terminal.output}/syntax-stats-${name}.json`);
  }, 'actual syntax counters ' + name);
}

async function previewStats(terminal, name) {
  writeFileSync(join(terminal.output, 'syntax-preview-request'), name); terminal.send('\x1b\x10');
  return until(() => { terminal.health(); return readPendingJson(join(terminal.output, `syntax-preview-${name}.json`)); }, `draft-safe syntax counters ${name}`);
}

const work = snapshot => { const s = snapshot.source; return s && { dispatches: s.dispatches,
  sourceRequests: snapshot.counts.sourceRequests, styleRequests: snapshot.counts.styleRequests, closeRequests: snapshot.counts.closeRequests,
  localWork: snapshot.localWork,
  committedLineCalls: s.committedLineCalls, committedLineBytes: s.committedLineBytes, tailCalls: s.tailCalls, preparedBytes: s.preparedBytes }; };

function sourceColors(dump) {
  const rgb = role => { const match = dump.summaryStyles[role].match(/38;2;(\d+);(\d+);(\d+)m/); assert.ok(match); return Number(match[1]) * 65536 + Number(match[2]) * 256 + Number(match[3]); };
  const y = dump.screen.findIndex(row => row.includes('const x=2;')); assert.ok(y >= 0);
  const x = dump.screen[y].indexOf('const x=2;');
  assert.equal(dump.cells[y][x].fg, rgb('syntaxKeyword')); assert.equal(dump.cells[y][x + 8].fg, rgb('syntaxNumber'));
}

const body = dump => dump.tools.map(({ name, lines }) => ({ name, lines: lines.map(stripVTControlCharacters)
  .map(row => row.replace(/Took \d+(?:\.\d+)?s/g, 'Took <runtime>s')) }));

function assertRestoredFilePreview(dump) {
  for (const [name, title] of [['write', /← Wrote syntax\.ts/u], ['edit', /← Edited syntax\.ts/u]]) {
    const card = dump.tools.find(tool => tool.name === name);
    assert.ok(card, `restored ${name} card exists`);
    assert.equal(card.expanded, false, `Pi has not expanded the restored ${name} card`);
    assert.match(card.lines.map(stripVTControlCharacters).join('\n'), title);
  }
}

const traffic = terminal => terminal.events().filter(e => ['call', 'result', 'model_context'].includes(e.type));

const persisted = dump => dump.branch.filter(e => e.type === 'message').flatMap(({ message }) => {
  if (message.role === 'toolResult') return [{ role: message.role, toolName: message.toolName, content: message.content,
    details: message.details, isError: message.isError }];
  if (message.role === 'assistant') return message.content.filter(c => c.type === 'toolCall')
    .map(({ name, arguments: args }) => ({ name, arguments: args }));
  return [];
});

export function ownedSpawnFailures(terminal) {
  try { return readFileSync(join(terminal.output, 'syntax-spawn-failures.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

export function ownedSpawnFailureSummary(terminal) {
  const failures = ownedSpawnFailures(terminal);
  if (failures.length) return `Occipital launch failed before PID assignment (${failures.length} attempt(s); first: ${JSON.stringify(failures[0])})`;
}

const writeSyntaxDiagnostic = (label, value) => console.log(`${label} ${JSON.stringify(value)}`);

function reportSyntaxDiagnostic(report, label, evidence) {
  try { report(label, evidence()); }
  catch { /* Diagnostics must not replace the original test failure. */ }
}

export async function withSyntaxTerminal(terminal, run, report = writeSyntaxDiagnostic) {
  let failed = false;
  try { return await run(); }
  catch (error) { failed = true; throw error; }
  finally {
    if (!failed) await closeTerminals([terminal]);
    else {
      const failures = [];
      let spawnFailures = [];
      try { await terminal.close(); } catch (error) { failures.push({stage:'close', error}); }
      try { spawnFailures = ownedSpawnFailures(terminal); } catch (error) { failures.push({stage:'spawn-receipt', error}); }
      try { terminal.dispose(); } catch (error) { failures.push({stage:'dispose', error}); }
      if (failures.length || spawnFailures.length) {
        reportSyntaxDiagnostic(report, 'syntax-cleanup', () => cleanupEvidence(failures, spawnFailures));
      }
    }
  }
}

async function finish(terminal) {
  let closed = false, launchFailure;
  await runCleanupSteps(async () => { await terminal.close(); closed = true; }, () => {
    launchFailure = ownedSpawnFailureSummary(terminal);
    if (!closed) return;
    const snapshot = JSON.parse(readFileSync(`${terminal.output}/syntax-shutdown.json`, 'utf8'));
    for (const transport of snapshot.transports) {
      assert.equal(transport.childState, 'exited'); assert.equal(transport.retainedBytes, 0); assert.equal(transport.liveTimers, 0);
      if (transport.pid === undefined && launchFailure) continue;
      assert.ok(Number.isSafeInteger(transport.pid) && transport.pid > 1, 'Owned transport has no valid PID and no recorded launch error');
      assert.throws(() => process.kill(transport.pid, 0), { code: 'ESRCH' });
    }
    assert.equal(snapshot.source?.globalUnsettledJobs ?? 0, 0);
  }, () => { if (launchFailure) assert.fail(launchFailure); });
}

async function intermediateStats(terminal, name, condition) {
  let observation = 0;
  return until(async () => {
    const current = await stats(terminal, `${name}-${observation++}`);
    return condition(current) ? current : false;
  }, name);
}

async function settledStats(terminal, name, condition = () => true, report = writeSyntaxDiagnostic) {
  const capture = await terminal.captureSettled(name, { screen: false });
  try { assert.ok(condition(capture.sample), `${name}: completed syntax result`); }
  catch (error) {
    reportSyntaxDiagnostic(report, name === 'startup' ? 'syntax-startup' : 'syntax-settled-result', () => readinessEvidence(capture));
    throw error;
  }
  return capture.sample;
}

async function captureThenRenderDiagnostics(terminal, name) {
  // Component rendering must not warm away work owed by the natural frame.
  const capture = await terminal.captureSettled(name);
  await terminal.command(`/tidy-ui-dump ${name}`);
  const diagnostic = JSON.parse(readFileSync(join(terminal.output, `${name}.json`), 'utf8'));
  terminal.session = diagnostic.session;
  return { ...diagnostic, ...capture };
}

function syntaxReady(terminal, report) {
  return settledStats(terminal, 'startup', ready => {
    if (!nativeReady(ready)) return false;
    assert.equal(ready.node, inputs.node.version);
    assert.equal(ready.counts.describeReplies, 1); assert.equal(ready.counts.downloads, 0);
    return true;
  }, report);
}

async function scenario(terminal, native, awaitClassification = true, { ownedFallback = false } = {}) {
  await terminal.ready();
  if (native) await syntaxReady(terminal);
  terminal.send('run syntax-cards\r');
  const prefixes = [];
  for (let phase = 0; phase < 5; phase++) {
    await terminal.event('syntax_prefix', phase + 1);
    const offered = terminal.events().find(e => e.type === 'syntax_prefix' && e.phase === phase);
    const display = await terminal.capture(`syntax-prefix-${phase}`);
    assert.equal(display.tools.find(t => t.name === 'bash').argsComplete, false);
    if (native) {
      const snapshot = await settledStats(terminal, `prefix-${phase}`); assert.equal(snapshot.source.globalUnsettledJobs, 0);
      assert.equal(snapshot.counts.piBridges, 0);
      assert.equal(snapshot.source.preparedBytes, offered.bytes + (phase === 4 ? prefixes[3].preparedBytes : 0),
        'wire source bytes are append-only except the explicitly counted nonappend resynchronization');
      prefixes.push(work(snapshot));
    }
    writeFileSync(`${terminal.output}/syntax-prefix-go-${phase}`, 'go');
  }
  if (native) {
    assert.equal(prefixes[1].committedLineCalls, 1); assert.equal(prefixes[2].committedLineCalls, prefixes[1].committedLineCalls);
    assert.equal(prefixes[2].committedLineBytes, prefixes[1].committedLineBytes, 'one-byte append reparses no completed prefix');
    assert.equal(prefixes[3].committedLineCalls, 2, 'append commits only the new completed line');
    assert.equal(prefixes[4].committedLineCalls, 4, 'named nonappend correction performs one source resynchronization');
    console.log(JSON.stringify({ gradual: terminal.output, prefixes }));
  }
  await terminal.event('provider_gate');
  const pending = await terminal.capture('syntax-pending');
  const bash = pending.tools.find(t => t.name === 'bash'); assert.ok(bash); assert.equal(bash.argsComplete, false); assert.equal(bash.executionStarted, false);
  if (native) { const s = await settledStats(terminal, 'pending'); assert.equal(s.counts.piBridges, 0); assert.ok(s.source.dispatches >= 1); }
  writeFileSync(`${terminal.output}/provider-go`, 'go');
  await until(() => existsSync(`${terminal.output}/syntax-shell-ready`), 'real Bash is running');
  const running = await terminal.capture('syntax-running');
  const active = running.tools.find(t => t.name === 'bash'); assert.equal(active.argsComplete, true); assert.equal(active.executionStarted, true);
  if (native) { const s = await settledStats(terminal, 'running'); assert.equal(s.source.globalUnsettledJobs, 0); assert.equal(s.counts.piBridges, 0); }
  writeFileSync(`${terminal.output}/syntax-shell-final`, 'go'); await terminal.event('agent_end'); await terminal.settle();
  const calls = terminal.events().filter(e => e.type === 'call'), results = terminal.events().filter(e => e.type === 'result');
  assert.deepEqual(calls.map(e => e.name), ['bash', 'write', 'edit']); assert.equal(results.length, 3);
  assert.equal(terminal.events().filter(e => e.type === 'model_context').length, 4);
  if (!awaitClassification || !native && !ownedFallback) return terminal.capture('syntax-final');
  const result = await captureThenRenderDiagnostics(terminal, 'syntax-final');
  if (native) assert.ok(nativeReady(result.sample), 'completed native scenario');
  return result;
}

async function shebangScenario(terminal) {
  await terminal.ready(); await syntaxReady(terminal);
  const turn = terminal.events().filter(event => event.type === 'agent_end').length;
  terminal.send('run syntax-shebang\r'); await terminal.event('agent_end', turn + 1); await terminal.settle();
  const result = await captureThenRenderDiagnostics(terminal, 'shebang-final');
  assert.ok(nativeReady(result.sample), 'completed native shebang scenario');
  return result;
}
function shebangContextColors(dump) {
  const colors = [];
  for (const [y, row] of dump.screen.entries()) {
    let at = -1;
    while ((at = row.indexOf('echo "same"', at + 1)) >= 0) colors.push(dump.cells[y][at].fg);
  }
  return colors;
}
function shebangStringColors(dump) {
  const colors = [], role = dump.summaryStyles.syntaxString.match(/38;2;(\d+);(\d+);(\d+)m/);
  assert.ok(role, 'Pi syntaxString role is measurable');
  const expected = Number(role[1]) * 65536 + Number(role[2]) * 256 + Number(role[3]);
  for (const [y, row] of dump.screen.entries()) {
    let at = -1;
    while ((at = row.indexOf('echo "same"', at + 1)) >= 0) colors.push(dump.cells[y][at + 6].fg);
  }
  return { colors, expected };
}

const stockReference = createSyntaxStockReferences(async mode => {
  const terminal = new PiTerminal(`syntax-stock-reference-${mode}`, { mode, tidyUi: false,
    extraEnv: { TIDY_UI_TEST_SYNTAX_CARDS: '1' } });
  try {
    const shown = await scenario(terminal, false);
    const evidence = { traffic: traffic(terminal), persisted: persisted(shown), output: terminal.output };
    await terminal.close();
    console.log(JSON.stringify({ stockReference: terminal.output, mode }));
    return evidence;
  } finally { await closeTerminals([terminal]); }
});

let menuSequence = 0;

async function menuAction(terminal, action) {
  await terminal.openTidyMenu();
  if (action === 'status') { await terminal.selectTidyItem('Status & troubleshooting'); await terminal.selectTidyItem('Highlighting service details'); }
  else if (action === 'refresh') { await terminal.selectTidyItem('Code color theme'); await terminal.selectTidyItem('Refresh theme list'); }
  else throw Error('Unknown test menu action');
}

function familyLabel(paletteId) {
  if (paletteId === 'pi') return { query: 'pi', paintedLabel: 'Follow Pi theme' };
  const theme = THEME_CATALOGUE.find(candidate => candidate.id === paletteId);
  if (!theme) return undefined;
  const familyId = theme.id.replace(/-(?:dark|light)$/u, '');
  const family = THEME_FAMILIES.find(candidate => candidate.id === familyId);
  if (!family) return undefined;
  const paintedLabel = themeLabels(THEME_FAMILIES)[THEME_FAMILIES.indexOf(family)];
  assert.ok(paintedLabel, `theme family ${familyId} has a picker label`);
  return { query: family.id, paintedLabel, familyId: family.id,
    variant: paletteId.endsWith('-light') ? 'light' : 'dark' };
}
async function waitForSavedThemePreference(readSettings, selection, { includeVariant = true } = {}) {
  return until(() => {
    const current = readSettings();
    const savedTheme = current?.syntaxTheme;
    if (!selection.familyId) return savedTheme?.kind === 'pi' ? current : false;
    if (savedTheme?.kind !== 'theme' || savedTheme.id !== selection.familyId) return false;
    return !includeVariant || current.syntaxThemeVariant === selection.variant ? current : false;
  }, `saved theme ${selection.familyId ?? 'Pi'}${includeVariant && selection.variant ? `/${selection.variant}` : ''}`);
}

async function chooseTheme(terminal, paletteId) {
  const selection = familyLabel(paletteId);
  assert.ok(selection, `known local theme choice ${paletteId}`);
  await terminal.openTidyMenu();
  await terminal.selectTidyItem('Code color theme', false);
  terminal.send('\r');
  await terminal.waitForScreen(() => terminal.tidyRows().some(row => row.includes('Search:')), 'public searchable theme picker installed');
  // One complete search avoids exercising every intervening preview in controls
  // whose counters are specifically about a single local palette change.
  terminal.send(selection.query);
  const restrictedFamily = selection.familyId && !themeFamilyHasSelectableLight(selection.familyId);
  const allowedLabels = restrictedFamily
    ? [`${selection.paintedLabel} (Dark only)`, `${selection.paintedLabel} (legacy Light)`]
    : [selection.paintedLabel];
  const expectedLabel = restrictedFamily
    ? `${selection.paintedLabel} (${selection.variant === 'light' ? 'legacy Light' : 'Dark only'})`
    : selection.paintedLabel;
  assert.ok(allowedLabels.includes(expectedLabel), `expected picker label for ${paletteId}`);
  const selectedLabelEvidence = () => {
    const row = terminal.tidyRows().find(candidate => candidate.startsWith('→ '));
    const visibleLabel = row?.slice(2).split(/ {2,}/u)[0]?.replace(/\s+›$/u, '').trimEnd();
    if (visibleLabel === expectedLabel) return { visibleLabel, expectedLabel, ellipsized: false };
    if (!visibleLabel?.endsWith('…')) return false;
    const matches = allowedLabels.filter(label => label.startsWith(visibleLabel.slice(0, -1)));
    return matches.length === 1 && matches[0] === expectedLabel
      ? { visibleLabel, expectedLabel, ellipsized: true }
      : false;
  };
  const labelEvidence = await terminal.waitForScreen(() => selectedLabelEvidence(), 'searched theme selected unambiguously');
  await terminal.selectTidyItem(expectedLabel, false);
  terminal.send('\r');
  const file = join(terminal.agent, 'extensions/pi-tidy-ui/config.json');
  const readSettings = () => readPendingJson(file);
  const saved = await waitForSavedThemePreference(readSettings, selection, { includeVariant: !!restrictedFamily });
  await terminal.closeTidyMenu();
  if (!restrictedFamily && selection.familyId && saved.syntaxThemeVariant !== selection.variant) {
    await terminal.openTidyMenu();
    await terminal.selectTidyItem('Code color variant');
    await terminal.closeTidyMenu();
  }
  const persisted = restrictedFamily ? saved : await waitForSavedThemePreference(readSettings, selection);
  return { ...labelEvidence, saved: persisted };
}


async function peerSource(client) {
  assert.equal(client.sourceWork.observe({ key: 'peer', version: 1, text: 'echo peer\n', language: 'bash', complete: true }), true);
  await client.sourcePump.flush();
  assert.equal(await client.whenSettled(), true, 'actual peer work and delivery completed');
  assert.ok(client.sourceWork.status('peer')?.exact, 'actual peer classification');
}

async function keywordColor(terminal, color, name) {
  const dump = await captureThenRenderDiagnostics(terminal, name);
  const y = dump.screen.findIndex(row => row.includes('const x=2;'));
  assert.ok(y >= 0, 'the completed source is physically visible');
  const x = dump.screen[y].indexOf('const x=2;');
  assert.equal(dump.cells[y][x].fg, color, 'actual source foreground ' + color.toString(16));
  return dump;
}

async function loggingFrame(terminal) {
  const count = terminal.events().filter(event => event.type === 'logging_frame').length;
  terminal.send('\x1b\x0c');
  await terminal.event('logging_frame', count + 1);
  const status = terminal.events().filter(event => event.type === 'logging_frame').at(-1).logging;
  assert.ok(status); assert.equal(status.state, 'active'); return status;
}

async function loggingIdle(terminal) {
  await terminal.tidyPage(['Status & troubleshooting', 'Diagnostic logs', 'Write state snapshot']);
  return until(async () => {
    const status = await loggingFrame(terminal);
    return status.pendingBytes === 0 && status.inFlightBytes === 0 && !status.timer ? status : false;
  }, 'actual active journal drained');
}

const loggerWork = status => ({ records: status.records, writes: status.writes, rotations: status.rotations, scans: status.scans, writeErrors: status.writeErrors });

function loggingPrivacy(text, events) {
  for (const event of events.filter(event => event.type === 'call')) {
    for (const value of [event.input.command, event.input.content, ...(event.input.edits ?? []).flatMap(edit => [edit.oldText, edit.newText])]) {
      if (typeof value === 'string' && value.length >= 8) {
        assert.equal(text.includes(value), false, 'journal contains no full command/source');
        assert.equal(text.includes(JSON.stringify(value).slice(1, -1)), false, 'journal contains no escaped full command/source');
      }
    }
  }
}

const themeMarkers = ['THEME_BASH_0', 'THEME_BASH_1', 'const THEME_OLD', 'const THEME_NEW', 'const THEME_WRITE'];

async function initialThemeStats(terminal, name) {
  const current = await settledStats(terminal, name);
  assert.ok(await themePhaseReady(() => current, () => terminal.events(), 'initial', themeMarkers.filter(marker => marker.startsWith('THEME_BASH_'))),
    'initial native scene sources');
  return current;
}

async function retainedNativeThemeStats(terminal, name) {
  const initial = await settledStats(terminal, `${name}-before`);
  const paletteId = 'catppuccin-dark', palette = THEME_CATALOGUE.find(theme => theme.id === paletteId); assert.ok(palette);
  const selection = familyLabel(paletteId);
  assert.ok(selection, `known local theme choice ${paletteId}`);
  // Restored FILEs may initially have only Pi paint. Preview a local palette
  // once to establish the first generic semantic group before warm-change checks.
  writeFileSync(join(terminal.output, 'syntax-theme-phase'), 'owned-prerequisite');
  await terminal.openTidyMenu(); await terminal.selectTidyItem('Code color theme'); terminal.send(selection.query);
  const ready = async id => {
    const current = await settledStats(terminal, `${name}-${id}`);
    assert.ok(await semanticPhaseReady(() => current, () => terminal.events(), themeMarkers, id), 'retained generic semantics for every marker');
    return current;
  };
  await ready(paletteId);
  terminal.send('\x1b'); await until(() => terminal.tidyHeading('Tidy UI'), 'prerequisite palette preview cancelled'); await terminal.closeTidyMenu();
  writeFileSync(join(terminal.output, 'syntax-theme-phase'), 'initial');
  const baseline = await ready('pi');
  assert.equal(baseline.counts.themeSaves, 0, 'prerequisite preview never persists settings');
  return baseline;
}

function themeForegrounds(dump) {
  return themeMarkers.map(marker => {
    const y = dump.screen.findIndex(row => row.includes(marker)); assert.ok(y >= 0, `physically visible ${marker}`);
    return dump.cells[y][dump.screen[y].indexOf(marker)].fg;
  });
}

function expressionForeground(expression, dump, paletteId, inherited = 'toolOutput') {
  const ink = expression.foreground;
  if (ink.kind === 'rgb') return ink.r * 65536 + ink.g * 256 + ink.b;
  assert.ok(ink.kind === 'binding' || ink.kind === 'inherit', `explicit expected foreground ${ink.kind}`);
  if (paletteId !== 'pi') {
    const palette = sampleOwnedPalette(paletteId, 'truecolor');
    const color = ink.kind === 'binding' ? palette.bindings[ink.slot]?.ink : palette.roles[inherited === 'toolTitle' ? 'title' : 'output']?.foreground;
    assert.equal(color?.kind, 'rgb', `owned palette provides RGB for ${paletteId}`);
    return color.r * 65536 + color.g * 256 + color.b;
  }
  const region = ink.kind === 'binding' ? SEMANTIC_REGIONS[ink.slot] : undefined;
  const role = region ? PI_REGION_ROLES[region] : inherited;
  assert.ok(role, `Pi adapter role for semantic region ${region}`);
  const rgb = dump.summaryStyles[role].match(/38;2;(\d+);(\d+);(\d+)m/); assert.ok(rgb, `actual Pi role ${role}`);
  return Number(rgb[1]) * 65536 + Number(rgb[2]) * 256 + Number(rgb[3]);
}
export function expressionAttributes(expression, dump, paletteId, inherited = 'toolOutput') {
  let selected;
  if (paletteId === 'pi') {
    const region = expression.foreground.kind === 'binding' ? SEMANTIC_REGIONS[expression.foreground.slot] : undefined;
    const role = region ? PI_REGION_ROLES[region] : inherited;
    assert.ok(role, `Pi adapter role for semantic region ${region}`);
    const summary = dump.summaryStyles[role], probe = summary?.indexOf('X');
    assert.ok(probe > 0, `public Pi summary probe ${role}`);
    selected = samplePiPrefix(summary.slice(0, probe));
  } else {
    const palette = sampleOwnedPalette(paletteId, 'truecolor');
    selected = expression.foreground.kind === 'binding'
      ? palette.bindings[expression.foreground.slot]
      : palette.roles[inherited === 'toolTitle' ? 'title' : 'output'];
  }
  assert.ok(selected, 'selected palette provides typography');
  return selected.attributes & ~expression.attribute_mask | expression.attributes & expression.attribute_mask;
}

function expectedThemeColors(terminal, phase, dump, paletteId) {
  assert.ok(paletteId, 'explicit selected palette identity is required');
  return themeMarkers.map(marker => {
    const style = semanticStyle(terminal.events(), marker); assert.ok(style, `actual generic SOURCE/STYLE for ${phase} ${marker}`);
    return expressionForeground(style.expression, dump, paletteId, marker.startsWith('THEME_BASH') ? 'toolTitle' : 'toolOutput');
  });
}

async function savedThemeSession() {
    const directory = await mkdtemp(resolve('.test-artifacts/theme-session-'));
    const manager = SessionManager.create(directory, join(directory, 'sessions'));
    manager.appendModelChange('tidy-ui-offline', 'scripted'); manager.appendThinkingLevelChange('off');
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
    const cards = [
      { name: 'bash', arguments: { command: "printf 'THEME_BASH_0\\n'" }, details: { exit_code: 0 } },
      { name: 'bash', arguments: { command: "printf 'THEME_BASH_1\\n'" }, details: { exit_code: 0 } },
      { name: 'edit', arguments: { path: 'theme-edit.ts', oldText: 'const THEME_OLD=1;', newText: 'const THEME_NEW=2;' }, details: { diff: '-1 const THEME_OLD=1;\n+1 const THEME_NEW=2;' } },
      { name: 'write', arguments: { path: 'theme-write.ts', content: 'const THEME_WRITE=3;' }, details: {} },
    ];
    for (const [i, card] of cards.entries()) {
      manager.appendMessage({ role: 'user', content: [{ type: 'text', text: `saved theme card ${i}` }], timestamp: Date.now() });
      manager.appendMessage({ role: 'assistant', content: [{ type: 'toolCall', id: `theme-${i}`, name: card.name, arguments: card.arguments }],
        api: 'openai-completions', provider: 'tidy-ui-offline', model: 'scripted', usage, stopReason: 'toolUse', timestamp: Date.now() });
      manager.appendMessage({ role: 'toolResult', toolCallId: `theme-${i}`, toolName: card.name, content: [{ type: 'text', text: `saved result ${i}` }],
        details: card.details, isError: false, timestamp: Date.now() });
    }
    const session = manager.getSessionFile();
    return { directory, cards, session, bytes: readFileSync(session) };
}

export { inputs, requiredSharedHost, prepareSyntaxPackage, prepareSyntaxNative, pause, until, stats, work, sourceColors, body, assertRestoredFilePreview, traffic, persisted, finish, settledStats, intermediateStats, captureThenRenderDiagnostics, syntaxReady, scenario, stockReference, previewStats, menuSequence, menuAction, chooseTheme, waitForSavedThemePreference, peerSource, keywordColor, loggingFrame, loggingIdle, loggerWork, loggingPrivacy, themeMarkers, initialThemeStats, retainedNativeThemeStats, themeForegrounds, expectedThemeColors, expressionForeground, savedThemeSession, shebangScenario, shebangContextColors, shebangStringColors }
