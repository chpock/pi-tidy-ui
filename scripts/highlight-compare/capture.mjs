import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readInputs, toolPath } from '../test/context.mjs';
import { compareCaptures, digest, normalizeSource, renderReport } from './model.mjs';
import { compareDiffCaptures, normalizeDiff } from './diff.mjs';
import { renderDiffReport } from './report.mjs';
import { renderTerminalExcerpts } from './excerpts.mjs';
import { loadFixtures, prepareDiff } from './fixtures.mjs';
import { mapNumberedSource } from './alignment.mjs';
import { adapters } from './adapters/index.mjs';
const structuralThemeKeys = ['backgroundPanel', 'diffContextBg', 'diffAddedBg', 'diffRemovedBg', 'diffAddedLineNumberBg',
  'diffRemovedLineNumberBg', 'diffLineNumber', 'diffHighlightAdded', 'diffHighlightRemoved'];

export function approvedUnresolvedOpenCodeSweepFrame(raw, fixture, family, variant) {
  const readiness = raw?.readiness, witness = readiness?.themeWitness, modes = witness?.structuralModes;
  if (fixture.kind !== 'diff' || readiness?.status !== 'unresolved' ||
    readiness.method !== 'complete-native-plain-text-diff-with-equivalent-opposite-mode-palette' ||
    readiness.reasonCode !== 'equivalent-opposite-mode-structural-palette-has-no-discriminating-rgb-witness' ||
    readiness.viewIdentity !== raw.diffMap?.viewIdentity || readiness.logicalRows !== fixture.logicalRows.length ||
    raw.themeEvidence?.family !== family || raw.themeEvidence?.variant !== variant ||
    raw.themeEvidence.evidence?.selectedFamily !== family || raw.themeEvidence.evidence?.themeModeLock !== variant ||
    raw.themeSwitch?.family !== family || raw.themeSwitch?.variant !== variant ||
    witness?.status !== 'indistinguishable' || witness.family !== family || witness.variant !== variant ||
    witness.witnesses?.length !== 0 || !modes?.equal || JSON.stringify(modes.keys) !== JSON.stringify(structuralThemeKeys) ||
    !Array.isArray(raw.pages) || raw.pages.length < 2 || readiness.frames?.length !== raw.pages.length ||
    !Array.isArray(witness.observations) || witness.observations.length === 0) return false;
  const selected = modes[variant], opposite = modes[variant === 'dark' ? 'light' : 'dark'];
  if (!selected || !opposite || structuralThemeKeys.some(key => !Number.isSafeInteger(selected[key]) ||
    selected[key] < 0 || selected[key] > 0xffffff || selected[key] !== opposite[key])) return false;
  if (!raw.pages.every((page, index) => Number.isSafeInteger(page.frame) && page.frame === readiness.frames[index].frame &&
    page.rendering === false && page.width === raw.dimensions.columns && page.rows === raw.dimensions.rows &&
    readiness.frames[index].witnesses?.length === 0)) return false;
  return witness.observations.every(observation => {
    const expected = selected[observation.key];
    const oppositeAlternative = observation.alternatives?.find(item => item.family === family && item.variant === (variant === 'dark' ? 'light' : 'dark'));
    return structuralThemeKeys.includes(observation.key) && expected !== undefined && observation.expected === expected &&
      oppositeAlternative?.expected === expected && observation.exclusive === false && observation.matched === false &&
      observation.observed?.length === 1 && observation.observed[0].color?.mode === 'rgb' &&
      observation.observed[0].color.value === expected && Number.isSafeInteger(observation.observed[0].count) && observation.observed[0].count > 0;
  });
}

function saveUnresolvedOpenCodeSweepFrame({ raw, fixture, family, variant, output }) {
  if (!approvedUnresolvedOpenCodeSweepFrame(raw, fixture, family, variant)) {
    throw new Error('OpenCode unresolved sweep frame did not meet the exact equivalent-mode exception');
  }
  const evidenceFile = (name, value) => {
    save(join(output, name), value);
    return { path: name, sha256: digest(readFileSync(join(output, name))) };
  };
  const evidence = {
    pages: evidenceFile('pages.json', raw.pages), readiness: evidenceFile('readiness.json', raw.readiness),
    diffMap: evidenceFile('diff-map.json', raw.diffMap), geometry: evidenceFile('geometry.json', raw.geometry),
    theme: evidenceFile('theme-evidence.json', { effectiveTheme: raw.effectiveTheme, themeEvidence: raw.themeEvidence, themeSwitch: raw.themeSwitch }),
  };
  const record = { schema: 1, status: 'noncomparable', classification: 'equivalent-opposite-mode-structural-palette',
    reasonCode: raw.readiness.reasonCode, reason: raw.readiness.reason, fixture: { id: fixture.id, sha256: fixture.sha256 },
    theme: { family, variant }, viewIdentity: raw.readiness.viewIdentity, logicalRows: raw.readiness.logicalRows,
    mappedSurfaceObservations: raw.readiness.themeWitness.observations.length, evidence };
  save(join(output, 'unresolved.json'), record);
  return record;
}

const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));

function saveCapture({ options, inputs, corpus, fixture, raw, output }) {
  save(join(output, 'pages.json'), raw.pages);
  save(join(output, 'readiness.json'), raw.readiness);
  if (raw.readiness?.status !== 'ready') throw new Error('Adapter did not establish ready highlighting or structural surfaces');
  if (raw.effectiveTheme?.family !== options.theme || raw.effectiveTheme?.variant !== options.variant) {
    throw new Error(`Adapter effective theme mismatch: expected ${options.theme}/${options.variant}, observed ${raw.effectiveTheme?.family}/${raw.effectiveTheme?.variant}`);
  }
  assert.ok(Array.isArray(raw.pages) && raw.pages.length, 'Adapter returned no physical pages');
  for (const [index, page] of raw.pages.entries()) {
    assert.equal(page.width, options.columns, `page ${index} has unexpected terminal width`);
    assert.equal(page.rows, options.rows, `page ${index} has unexpected terminal height`);
    if (options.adapter === 'opencode') assert.equal(page.rendering, false, `page ${index} was captured during an incomplete frame`);
    if (options.adapter === 'pi-tidy-ui') assert.ok(Number.isSafeInteger(page.receipt?.id), `page ${index} lacks a Pi frame receipt`);
  }
  if (fixture.kind === 'diff' && raw.diffMap) save(join(output, 'diff-map.json'), raw.diffMap);
  let normalized, mapping;
  if (fixture.kind === 'diff') {
    normalized = normalizeDiff(fixture, raw.pages, raw.diffMap);
    mapping = { diffMap: { path: 'diff-map.json', sha256: digest(readFileSync(join(output, 'diff-map.json'))) } };
  } else {
    const alignment = raw.sourceMap ?? mapNumberedSource(fixture.content, raw.pages, { tabSize: raw.tabSize ?? 4, tabMode: raw.tabMode ?? 'stops' });
    save(join(output, 'source-map.json'), alignment);
    normalized = normalizeSource(fixture.content, raw.pages, alignment.maps, { tabSize: alignment.tabSize, tabMode: alignment.tabMode });
    mapping = { sourceMap: { path: 'source-map.json', sha256: digest(readFileSync(join(output, 'source-map.json'))) } };
  }
  const capture = { ...normalized, schema: 1, status: 'ready', application: options.adapter,
    fixture: { id: fixture.id, kind: fixture.kind, sha256: fixture.sha256, manifestSha256: corpus.manifestSha256, cases: fixture.cases },
    source: fixture.content, theme: { family: options.theme, variant: options.variant }, effectiveTheme: raw.effectiveTheme,
    readiness: raw.readiness, runtimeAssets: raw.runtimeAssets,
    identity: { application: raw.identity, source: inputs.source, node: inputs.node.version, pi: inputs.pi.version,
      hostLockSha256: inputs.pi.lockSha256, nativeSha256: inputs.native?.sha256 },
    evidence: { pages: { path: 'pages.json', sha256: digest(readFileSync(join(output, 'pages.json'))) }, ...mapping } };
  if (raw.geometry) {
    save(join(output, 'geometry.json'), raw.geometry);
    capture.evidence.geometry = { path: 'geometry.json', sha256: digest(readFileSync(join(output, 'geometry.json'))) };
  }
  save(join(output, 'capture.json'), capture);
  return capture;
}

function writeComparison(left, right, fixture, output) {
  const report = fixture.kind === 'diff' ? compareDiffCaptures(left, right) : compareCaptures(left, right);
  writeFileSync(join(output, 'comparison.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  writeFileSync(join(output, 'comparison.md'), fixture.kind === 'diff' ? renderDiffReport(report) : renderReport(report), { flag: 'wx' });
  writeFileSync(join(output, 'comparison.ansi'), renderTerminalExcerpts(report), { flag: 'wx' });
  return report;
}
function readVerifiedCapture(frame, adapter) {
  const bytes = readFileSync(join(frame.output, 'capture.json'));
  assert.equal(digest(bytes), frame.captureSha256, `${adapter} ${frame.family} saved capture digest mismatch`);
  return JSON.parse(bytes.toString('utf8'));
}

export function isApprovedDiffViewIdentityMismatch(error, kind) {
  return kind === 'diff' && error?.name === 'Error' && error.message === 'Diff view identity mismatch';
}

function compareSameApplication(left, right, fixture) {
  const themedRight = { ...right, theme: left.theme };
  return fixture.kind === 'diff' ? compareDiffCaptures(left, themedRight) : compareCaptures(left, themedRight);
}

export function summarizeComparison(report, kind) {
  if (kind === 'diff') {
    const channelDifferences = {};
    for (const difference of report.differences) {
      channelDifferences[difference.channel] = (channelDifferences[difference.channel] ?? 0) + 1;
    }
    return { changedStructuralChannelEntries: report.differences.length, structuralRowsCompared: report.rowsCompared,
      channelDifferences, sourceProjectionWidthDifferences: report.geometryDifferences.sourceProjectionDifferences.length };
  }
  return { changedSourcePositions: report.changed.length, sourcePositionsCompared: report.positionsCompared,
    channelDifferences: { ...report.differences }, sourceProjectionWidthDifferences: report.geometryDifferences.length };
}

export function assertSweepGeometryUnchanged(report, kind, adapter, phase) {
  if (kind !== 'diff') {
    assert.equal(report.geometryDifferences.length, 0, `${adapter} ${phase} changed source projection width`);
    return;
  }
  const geometry = report.geometryDifferences;
  assert.equal(geometry.sourceProjectionDifferences.length, 0, `${adapter} ${phase} changed diff source projection width`);
  assert.deepEqual(geometry.leftScreen, geometry.rightScreen, `${adapter} ${phase} changed terminal page geometry`);
  assert.deepEqual(geometry.leftSurfaces, geometry.rightSurfaces, `${adapter} ${phase} changed structural surface geometry`);
  assert.deepEqual(geometry.leftTab, geometry.rightTab, `${adapter} ${phase} changed diff tab projection`);
}

export function verifySweepRoundTrip(frames, fixture, adapter = 'adapter') {
  assert.equal(frames.length, 3, `${adapter} round trip requires exactly three captures`);
  const [first, middle, last] = frames;
  assert.equal(first.theme.family, last.theme.family, `${adapter} A→B→A did not return to the original family`);
  assert.notEqual(first.theme.family, middle.theme.family, `${adapter} A→B→A did not switch to a distinct middle family`);
  assert.equal(first.theme.variant, middle.theme.variant, `${adapter} A→B→A changed variant`);
  assert.equal(first.theme.variant, last.theme.variant, `${adapter} A→B→A changed variant`);

  const repeat = compareSameApplication(first, last, fixture), transition = compareSameApplication(first, middle, fixture);
  assertSweepGeometryUnchanged(repeat, fixture.kind, adapter, 'A→A repeat');
  assertSweepGeometryUnchanged(transition, fixture.kind, adapter, 'A→B transition');
  const repeatDifferences = fixture.kind === 'diff' ? repeat.differences.length : repeat.changed.length;
  const transitionDifferences = fixture.kind === 'diff' ? transition.differences.length : transition.changed.length;
  assert.equal(repeatDifferences, 0, `${adapter} A→B→A did not restore the original physical styles`);
  assert.ok(transitionDifferences > 0, `${adapter} B switch produced no distinguishable physical style change`);
  return { family: first.theme.family, intermediateFamily: middle.theme.family,
    repeat: summarizeComparison(repeat, fixture.kind), transition: summarizeComparison(transition, fixture.kind) };
}

export async function executeSweep(options, inputs, corpus, fixture, registry = adapters) {
  const implementations = new Map();
  for (const adapter of ['opencode', 'pi-tidy-ui']) {
    const registration = registry[adapter], implementation = await registration.load();
    if (!registration.collectSweep || typeof implementation[registration.collectSweep] !== 'function') throw new Error(`${adapter} does not implement same-process theme sweeps`);
    if (typeof implementation.supportsThemeFamily !== 'function') throw new Error(`${adapter} cannot validate supported theme families`);
    const unsupported = options.families.filter(family => !implementation.supportsThemeFamily(family));
    if (unsupported.length) throw new Error(`Theme sweep families must be supported by both OpenCode and pi-tidy-ui; ${adapter} does not support: ${unsupported.join(', ')}`);
    implementations.set(adapter, { registration, implementation });
  }
  const prepared = readJson(options.prepared), collected = {};
  for (const adapter of ['opencode', 'pi-tidy-ui']) {
    const { registration, implementation } = implementations.get(adapter);
    const root = join(options.output, adapter), frames = [];
    let next = 0;
    await implementation[registration.collectSweep]({ inputs, binary: options.binary, prepared, fixture, families: options.families,
      variant: options.variant, dimensions: { columns: options.columns, rows: options.rows }, output: root,
      onFrame: ({ family, raw }) => {
        assert.equal(family, options.families[next], `${adapter} changed the requested theme order`);
        const output = join(root, 'frames', `${String(next).padStart(2, '0')}-${family}`);
        mkdirSync(output, { recursive: true, mode: 0o700 });
        if (raw.readiness?.status === 'unresolved') {
          assert.equal(adapter, 'opencode', 'Only the OpenCode equivalent-mode diff exception is non-comparable');
          const record = saveUnresolvedOpenCodeSweepFrame({ raw, fixture, family, variant: options.variant, output });
          frames.push({ family, output, status: record.status, classification: record.classification,
            reasonCode: record.reasonCode, artifactSha256: digest(readFileSync(join(output, 'unresolved.json'))) });
        } else {
          saveCapture({ options: { ...options, adapter, theme: family, output }, inputs, corpus, fixture, raw, output });
          frames.push({ family, output, status: 'ready', captureSha256: digest(readFileSync(join(output, 'capture.json'))) });
        }
        next++;
      } });
    assert.equal(next, options.families.length, `${adapter} did not write one frame per requested theme`);
    collected[adapter] = frames;
  }
  const comparisons = [];
  for (const [index, family] of options.families.entries()) {
    const openCode = collected.opencode[index], tidyUi = collected['pi-tidy-ui'][index];
    assert.equal(openCode.family, tidyUi.family, `application theme order differs at frame ${index}`);
    const output = join(options.output, 'comparisons', `${String(index).padStart(2, '0')}-${family}`);
    mkdirSync(output, { recursive: true, mode: 0o700 });
    const frameEvidence = frame => ({ status: frame.status, output: relative(options.output, frame.output),
      artifact: frame.status === 'ready' ? 'capture.json' : 'unresolved.json',
      sha256: frame.status === 'ready' ? frame.captureSha256 : frame.artifactSha256,
      ...(frame.reasonCode ? { reasonCode: frame.reasonCode } : {}) });
    if (openCode.status !== 'ready' || tidyUi.status !== 'ready') {
      const record = { schema: 1, status: 'noncomparable', classification: openCode.status !== 'ready'
        ? openCode.classification : 'unexpected-noncomparable-application-capture',
        ...(openCode.status !== 'ready' ? { reasonCode: openCode.reasonCode } : {}),
        fixture: { id: fixture.id, sha256: fixture.sha256 }, theme: { family, variant: options.variant },
        left: frameEvidence(openCode), right: frameEvidence(tidyUi), comparisonAttempted: false };
      save(join(output, 'noncomparable.json'), record);
      comparisons.push({ family, status: 'noncomparable', classification: record.classification,
        output: relative(options.output, output) });
      continue;
    }
    const leftCapture = readVerifiedCapture(openCode, 'opencode');
    const rightCapture = readVerifiedCapture(tidyUi, 'pi-tidy-ui');
    let report;
    try { report = writeComparison(leftCapture, rightCapture, fixture, output); }
    catch (error) {
      if (!isApprovedDiffViewIdentityMismatch(error, fixture.kind)) throw error;
      const record = { schema: 1, status: 'noncomparable', classification: 'diff-view-identity-mismatch',
        reason: error.message, fixture: { id: fixture.id, sha256: fixture.sha256 }, theme: { family, variant: options.variant },
        left: { ...frameEvidence(openCode), viewIdentity: leftCapture.viewIdentity },
        right: { ...frameEvidence(tidyUi), viewIdentity: rightCapture.viewIdentity }, comparisonAttempted: true };
      save(join(output, 'noncomparable.json'), record);
      comparisons.push({ family, status: 'noncomparable', classification: record.classification,
        output: relative(options.output, output) });
      continue;
    }
    comparisons.push({ family, status: 'compared', output: relative(options.output, output), ...summarizeComparison(report, fixture.kind) });
  }
  let roundTrip;
  if (options.families.length === 3 && options.families[0] === options.families[2] && options.families[0] !== options.families[1] &&
    Object.values(collected).every(frames => frames.every(frame => frame.status === 'ready'))) {
    roundTrip = {};
    for (const adapter of ['opencode', 'pi-tidy-ui']) {
      const frames = collected[adapter].map(frame => readVerifiedCapture(frame, adapter));
      roundTrip[adapter] = verifySweepRoundTrip(frames, fixture, adapter);
    }
  }
  save(join(options.output, 'sweep.json'), { schema: 1, fixture: { id: fixture.id, sha256: fixture.sha256 }, sequence: options.families,
    variant: options.variant, dimensions: { columns: options.columns, rows: options.rows },
    applications: Object.fromEntries(Object.entries(collected).map(([name, frames]) => [name, frames.map(frame => ({ family: frame.family,
      status: frame.status, output: relative(options.output, frame.output),
      ...(frame.captureSha256 ? { captureSha256: frame.captureSha256 } : {}),
      ...(frame.artifactSha256 ? { artifactSha256: frame.artifactSha256, classification: frame.classification, reasonCode: frame.reasonCode } : {}) }))])),
    comparisons, ...(roundTrip ? { roundTrip } : {}) });
}
export async function execute(options, inputs = readInputs(), registry = adapters) {
  const output = options.output;
  if (options.command === 'compare') {
    const left = readJson(options.left), right = readJson(options.right), diff = left.fixture?.kind === 'diff';
    const report = diff ? compareDiffCaptures(left, right) : compareCaptures(left, right);
    save(join(output, 'comparison.json'), report);
    writeFileSync(join(output, 'comparison.md'), diff ? renderDiffReport(report) : renderReport(report), { flag: 'wx' });
    writeFileSync(join(output, 'comparison.ansi'), renderTerminalExcerpts(report), { flag: 'wx' });
    return;
  }
  const corpus = loadFixtures(join(inputs.pi.root, 'tests/fixtures/highlight-compare'));
  if (options.command === 'fixtures') { save(join(output, 'fixtures.json'), corpus); return; }
  if (options.command === 'prepare') {
    let fixture;
    if (options.fixture !== undefined) {
      fixture = corpus.fixtures.find(value => value.id === options.fixture);
      if (!fixture) throw new Error('Unknown fixture: ' + options.fixture);
      if (fixture.kind !== 'source') throw new Error('Preparation fixture must be a source fixture');
    }
    const registration = registry[options.adapter], implementation = await registration.load();
    const prepared = await implementation[registration.prepare]({ inputs, binary: options.binary, output,
      theme: options.theme, variant: options.variant, fixture, manifestSha256: corpus.manifestSha256 });
    save(join(output, 'prepared.json'), prepared);
    return;
  }
  let fixture = corpus.fixtures.find(value => value.id === options.fixture);
  if (!fixture) throw new Error('Unknown fixture: ' + options.fixture);
  if (fixture.kind === 'diff') fixture = prepareDiff(fixture, join(output, 'diff-input'), toolPath('git', inputs), process.env);
  save(join(output, 'fixture.json'), fixture);
  if (options.command === 'sweep') { await executeSweep(options, inputs, corpus, fixture, registry); return; }
  const registration = adapters[options.adapter], implementation = await registration.load();
  const raw = await implementation[registration.collect]({ inputs, binary: options.binary,
    prepared: options.prepared ? readJson(options.prepared) : undefined, fixture, theme: options.theme, variant: options.variant,
    dimensions: { columns: options.columns, rows: options.rows }, output });
  saveCapture({ options, inputs, corpus, fixture, raw, output });
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const options = readJson(process.argv[2]);
  try {
    await execute(options);
    console.log(join(options.output, { collect: 'capture.json', prepare: 'prepared.json', compare: 'comparison.json', fixtures: 'fixtures.json', sweep: 'sweep.json' }[options.command]));
  } catch (error) {
    save(join(options.output, 'failure.json'), { schema: 1, status: 'failed', name: error.name, message: String(error.message).slice(0, 4000) });
    throw error;
  }
}
