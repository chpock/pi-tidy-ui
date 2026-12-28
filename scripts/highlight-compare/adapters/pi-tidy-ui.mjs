import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { PiTerminal, root } from '../../../tests/fixtures/terminal/terminal-harness.mjs';
import { validateNative } from '../../test/context.mjs';
import { digest } from '../model.mjs';
import { mapPiDiffView, verifyPiDiffPaint } from './pi-diff.mjs';

import { chooseTheme } from '../../../tests/fixtures/syntax/syntax-cli-support.mjs';
import { THEME_FAMILIES, themeFamilyHasSelectableLight } from '../../../src/themes/catalogue.ts';
import { enableComparisonUnicode11 } from '../unicode11.mjs';

export function supportsThemeFamily(family) { return THEME_FAMILIES.some(entry => entry.id === family); }
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

// Execution includes earlier uncertain attempts, even when the current version has a
// native receipt. This exception is for comparing settled paint, never for authorizing fallback.
function unknownRejection({ version, status, source, display }, bytes, jobs) {
  if (!Number.isSafeInteger(version) || version <= 0) return 'invalid-version';
  if (status.version !== version) return 'status-version';
  if (status.acknowledgedVersion !== version) return 'acknowledged-version';
  if (status.classificationVersion !== version) return 'classification-version';
  if (display.version !== version || display.exactVersion !== version) return 'exact-display-version';
  if (!Number.isSafeInteger(status.generation) || status.generation <= 0 ||
    source.generation !== status.generation || display.generation !== status.generation) return 'source-generation';
  if (status.protective !== false) return 'protective-state';
  if (status.committedBytes !== bytes) return 'committed-bytes';
  if (jobs !== 0) return 'unsettled-jobs';
}

export function validatePiReadiness(sample, fixture, theme, variant, call, evidence) {
  const selected = sample?.client?.selected, effective = sample?.client?.effective;
  const views = sample?.views?.filter(view => view.kind === 'file' && view.path === fixture.filename) ?? [];
  const view = views.length === 1 ? views[0] : undefined;
  const item = view?.sources?.length === 1 ? view.sources[0] : undefined;
  const status = item?.status, jobs = sample?.source?.unsettledJobs;
  function reject(reason) {
    if (evidence) {
      // Only scalar witnesses from this borrow: no terminal, source, row or range dumps.
      const facts = { reason, index: evidence.index, theme, variant, frame: evidence.frame,
        selected: selected?.id, selectedVariant: selected?.variant, effective: effective?.id,
        availability: sample?.client?.provider?.availability, views: views.length,
        origin: view?.origin, accepted: view?.accepted, preview: view?.preview, sources: view?.sources?.length,
        basisAccepted: item?.basisAccepted, rangesAccepted: item?.rangesAccepted,
        textMatches: item?.textSha256 === fixture.sha256, sourceMatches: item?.source?.sha256 === fixture.sha256,
        paletteMatches: item?.display?.palette === palette,
        execution: status?.execution, version: item?.version, statusVersion: status?.version,
        acknowledgedVersion: status?.acknowledgedVersion, classificationVersion: status?.classificationVersion,
        sourceVersion: item?.source?.version, displayVersion: item?.display?.version, exactVersion: item?.display?.exactVersion,
        generation: status?.generation, sourceGeneration: item?.source?.generation, displayGeneration: item?.display?.generation,
        exact: status?.exact, complete: status?.complete, protective: status?.protective, committedBytes: status?.committedBytes,
        bytes: item?.source?.bytes, unsettledJobs: jobs };
      const bounded = JSON.stringify(facts, (key, value) => {
        if (!key) return value;
        if (typeof value === 'string') return value.slice(0, 64);
        return typeof value === 'boolean' || Number.isSafeInteger(value) ? value : null;
      });
      writeFileSync(join(evidence.output, 'failed-readiness.json'), bounded, { flag: 'wx' });
    }
    throw new Error(`Pi readiness rejected: ${reason}`);
  }
  const palette = `theme:${effective?.id}:${effective?.fingerprint}:${view?.mode}`;
  if (selected?.kind !== 'theme' || selected.id !== theme || selected.variant !== variant ||
    effective?.kind !== 'theme' || effective.id !== `${theme}-${variant}`) reject('theme-variant');
  if (!sample.client.enabled || sample.client.provider?.availability !== 'ready') reject('provider-unavailable');
  const preparation = sample.preparations?.findLast(item => item.call === call && item.phase === 'prepared');
  if (!preparation?.sourceEligible || preparation.applied !== true) reject('card-preparation');
  if (!view?.accepted || view.preview || view.omitted || view.error || view.origin !== 'owned') reject('owned-card');
  if (fixture.kind === 'source') {
    const bytes = Buffer.byteLength(fixture.content);
    if (!item?.complete || !item.basisAccepted || !item.rangesAccepted) reject('source-borrow');
    if (item.textSha256 !== fixture.sha256 || item.source?.sha256 !== fixture.sha256) reject('source-hash');
    if (item.source.bytes !== bytes || !item.source.complete) reject('source-bytes');
    if (item.source.version !== item.version) reject('source-version');
    if (!status?.exact || !status.complete || status.availability !== 'ready' || status.protective) reject('native-status');
    if (!item.display?.complete || (item.display.version !== item.version && item.display.exactVersion !== item.version)) reject('display-version');
    if (item.display.palette !== palette) reject('display-palette');
    if (status.execution === 'unknown') {
      const reason = unknownRejection(item, bytes, jobs);
      if (reason) reject(reason);
    } else if (status.execution !== 'acknowledged') reject('execution');
    let end = 0;
    for (const range of item.ranges ?? []) {
      if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isSafeInteger) ||
        range[0] < end || range[1] <= range[0] || range[1] > bytes) reject('paint-byte-ranges');
      end = range[1];
    }
  }
  return { status: 'ready', method: 'producer-settle-frame-and-current-compiled-paint-borrow',
    preparationSemantics: 'Request-time outcomes are history, not final paint authority.', sample };
}

export async function waitForSelectedTheme(captureSettled, name, family, variant, signal) {
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    const capture = await captureSettled(`${name}-${attempt}`, { screen: false, signal });
    const client = capture.sample?.client;
    if (client?.selected?.kind === 'theme' && client.selected.id === family && client.selected.variant === variant &&
      client.effective?.kind === 'theme' && client.effective.id === `${family}-${variant}`) return capture;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
}

export function savedPiSession(directory, fixture) {
  mkdirSync(directory, { recursive: true });
  const manager = SessionManager.create(directory, join(directory, 'sessions'));
  manager.appendModelChange('tidy-ui-offline', 'scripted'); manager.appendThinkingLevelChange('off');
  const call = 'hc-' + fixture.id, name = fixture.kind === 'source' ? 'write' : 'edit';
  const args = name === 'write' ? { path: fixture.filename, content: fixture.content }
    : { path: fixture.filename, oldText: fixture.before, newText: fixture.after };
  const details = name === 'write' ? {} : { diff: fixture.logicalRows.map(row => {
    const sign = row.role === 'added' ? '+' : row.role === 'removed' ? '-' : ' ';
    // Stock numbered metadata stores context in old-file coordinates; its presenter applies the delta.
    return `${sign}${row.role === 'added' ? row.newLine : row.oldLine} ${row.text}`;
  }).join('\n') };
  const now = 1760000000000;
  manager.appendMessage({ role: 'user', content: [{ type: 'text', text: `Saved comparison input: ${fixture.id}` }], timestamp: now });
  manager.appendMessage({ role: 'assistant', content: [{ type: 'toolCall', id: call, name, arguments: args }],
    api: 'openai-completions', provider: 'tidy-ui-offline', model: 'scripted', usage, stopReason: 'toolUse', timestamp: now });
  manager.appendMessage({ role: 'toolResult', toolCallId: call, toolName: name,
    content: [{ type: 'text', text: 'Saved successful comparison result.' }], details, isError: false, timestamp: now });
  return { file: manager.getSessionFile(), call, args, details };
}

export function withSavedThemePreference(settings, family, variant) {
  return { ...settings, syntaxTheme: { kind: 'theme', id: family }, syntaxThemeVariant: variant };
}

function setHiddenLightPreference(path, family) {
  assert.ok(supportsThemeFamily(family), `known Pi theme family ${family}`);
  assert.equal(themeFamilyHasSelectableLight(family), false, `${family} remains hidden from new Light selection`);
  const current = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify(withSavedThemePreference(current, family, 'light')));
}

async function collectPiFrames({ inputs, fixture, families, variant, dimensions, output, onFrame }) {
  const helper = validateNative(inputs), colocated = join(root, process.platform === 'win32' ? 'occipital.exe' : 'occipital');
  if (!existsSync(colocated)) { copyFileSync(helper.path, colocated); chmodSync(colocated, 0o700); }
  if (digest(readFileSync(colocated)) !== helper.sha256) throw new Error('Prepared colocated helper differs from admitted native bytes');
  mkdirSync(output, { recursive: true });
  const saved = savedPiSession(join(output, 'native-session'), fixture), original = readFileSync(saved.file);
  const terminal = new PiTerminal(`highlight-${fixture.id}-${process.pid}`, { session: saved.file, mode: 'fullscreen', dimensions,
    seedFixtures: false, extensions: [join(root, 'scripts/highlight-compare/adapters/pi-observer.ts')],
    tidyUiSettings: { syntaxTheme: { kind: 'theme', id: families[0] }, syntaxThemeVariant: variant } });
  const controls = [], send = terminal.send.bind(terminal);
  terminal.send = data => { controls.push({ sequence: controls.length, base64: Buffer.from(data).toString('base64') }); send(data); };
  const results = [];
  let failure;
  try {
    enableComparisonUnicode11(terminal.term);
    await terminal.ready();
    const configPath = join(terminal.agent, 'extensions/pi-tidy-ui/config.json');
    for (const [index, family] of families.entries()) {
      if (index) {
        if (variant === 'light' && !themeFamilyHasSelectableLight(family)) {
          setHiddenLightPreference(configPath, family);
          const selection = await waitForSelectedTheme(
            (name, options) => terminal.captureSettled(name, options),
            `sweep-${index}-${family}-selection`, family, variant, AbortSignal.timeout(12_000));
          assert.deepEqual(selection.sample.client.selected, { kind: 'theme', id: family, variant },
            `Pi selected the saved hidden Light preference for ${family}`);
          assert.equal(selection.sample.client.effective.id, `${family}-${variant}`,
            `Pi applied the saved hidden Light preference for ${family}`);
        } else await chooseTheme(terminal, `${family}-${variant}`);
      }
      const capture = await terminal.captureSettled(`sweep-${index}-${family}`, index === 0 ? { action: async () => terminal.send('\x0f') } : {});
      let readiness = validatePiReadiness(capture.sample, fixture, family, variant, saved.call, { output, index, frame: capture.receipt.id }), diffMap, geometry;
      const pages = [{ screen: capture.screen, cells: capture.cells, width: dimensions.columns, rows: dimensions.rows, receipt: capture.receipt }];
      const receiptName = families.length === 1 ? 'native-readiness.json' : `native-readiness-${index}-${family}.json`;
      writeFileSync(join(output, receiptName), JSON.stringify({ sample: capture.sample, receipt: capture.receipt }, null, 2), { flag: 'wx' });
      if (fixture.kind === 'diff') {
        diffMap = mapPiDiffView(fixture, pages);
        await verifyPiDiffPaint(fixture, pages, diffMap, readiness);
        const alternate = dimensions.columns === 240 ? dimensions.columns - 1 : dimensions.columns + 1;
        const away = await terminal.captureSettled(`sweep-${index}-resize-away`, { action: async () => terminal.resize(alternate, dimensions.rows) });
        const repeated = await terminal.captureSettled(`sweep-${index}-repeat-full`, { action: async () => terminal.resize(dimensions.columns, dimensions.rows) });
        assert.equal(away.cells.length, dimensions.rows, 'Pi did not capture the alternate screen height');
        assert.ok(away.cells.every(row => row.length === alternate), 'Pi did not capture the alternate cell-grid width');
        assert.equal(repeated.cells.length, dimensions.rows, 'Pi did not restore the requested screen height');
        assert.ok(repeated.cells.every(row => row.length === dimensions.columns), 'Pi did not restore the requested cell-grid width');
        const current = validatePiReadiness(repeated.sample, fixture, family, variant, saved.call, { output, index, frame: repeated.receipt.id });
        pages.push({ screen: repeated.screen, cells: repeated.cells, width: dimensions.columns, rows: dimensions.rows, receipt: repeated.receipt });
        const repeatedMap = mapPiDiffView(fixture, [pages.at(-1)]);
        if (repeatedMap.viewIdentity !== diffMap.viewIdentity) throw new Error('Pi repeated native diff view changed');
        diffMap = mapPiDiffView(fixture, pages);
        readiness = await verifyPiDiffPaint(fixture, pages, diffMap, current);
        readiness.diff.repeatedFrame = repeated.receipt;
        geometry = { requested: dimensions, originalFrames: [capture.receipt, repeated.receipt],
          alternate: { columns: alternate, rows: dimensions.rows, receipt: away.receipt } };
      }
      const raw = { pages, readiness, ...(diffMap ? { diffMap } : {}), ...(geometry ? { geometry } : {}),
        effectiveTheme: { family, variant, evidence: readiness.sample.client.effective },
        identity: { application: 'pi-tidy-ui', version: inputs.pi.version,
          helper: { sha256: helper.sha256, nativeTree: helper.nativeTree } },
        runtimeAssets: [{ path: helper.path, sha256: helper.sha256, bytes: helper.bytes, nativeTree: helper.nativeTree }] };
      if (onFrame) await onFrame({ family, raw }); else results.push({ family, raw });
    }
    if (terminal.events().some(event => ['call', 'result', 'model_context'].includes(event.type))) throw new Error('Theme switching unexpectedly executed tools or submitted model traffic');
    await terminal.quit();
    if (digest(readFileSync(saved.file)) !== digest(original)) throw new Error('Pi changed the saved session during theme sweep');
    return results;
  } catch (error) { failure = error; throw error; }
  finally {
    try { await terminal.close(); }
    catch (error) { if (failure) throw new AggregateError([failure, error], 'Pi capture and cleanup failed'); throw error; }
    finally {
      try {
        cpSync(terminal.output, join(output, 'terminal'), { recursive: true, errorOnExist: true, force: false });
        writeFileSync(join(output, 'controls.json'), JSON.stringify(controls, null, 2));
      } finally { terminal.dispose(); rmSync(terminal.output, { recursive: true, force: true }); }
    }
  }
}

export async function collectPi({ inputs, fixture, theme, variant, dimensions, output }) {
  const [frame] = await collectPiFrames({ inputs, fixture, families: [theme], variant, dimensions, output });
  return frame.raw;
}

export async function collectPiSweep({ inputs, fixture, families, variant, dimensions, output, onFrame }) {
  if (typeof onFrame !== 'function') throw new Error('Theme sweep requires an immediate frame writer');
  await collectPiFrames({ inputs, fixture, families, variant, dimensions, output, onFrame });
}
