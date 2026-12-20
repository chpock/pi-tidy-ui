import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mapNumberedDiff } from './numbered-diff.mjs';
import { normalizeDiff } from '../diff.mjs';
import { observeOpenCodeTheme } from './opencode-theme.mjs';

const { parsePatch } = createRequire(import.meta.resolve('@earendil-works/pi-coding-agent'))('diff');
const structuralKeys = ['backgroundPanel', 'diffContextBg', 'diffAddedBg', 'diffRemovedBg', 'diffAddedLineNumberBg',
  'diffRemovedLineNumberBg', 'diffLineNumber', 'diffHighlightAdded', 'diffHighlightRemoved'];

function splitRowCount(patch) {
  let count = 0;
  for (const hunk of parsePatch(patch)[0].hunks) {
    let removed = 0, added = 0;
    const flush = () => { count += Math.max(removed, added); removed = added = 0; };
    for (const line of hunk.lines) {
      if (line[0] === '-') removed++;
      else if (line[0] === '+') added++;
      else {
        // Native EOF markers separate changed blocks without adding a visible row.
        flush();
        if (line[0] === ' ') count++;
      }
    }
    flush();
  }
  return count;
}

export function mapOpenCodeDiff(fixture, pages, viewIdentity = 'unified') {
  const nativeRows = viewIdentity === 'split' && fixture.patch ? splitRowCount(fixture.patch) : undefined;
  return mapNumberedDiff(fixture, pages, { header: '← Edit ', viewIdentity,
    contentInset: 4, cardRightInset: 2, bodyRightInset: 2, tabSize: 2, tabMode: 'fixed',
    gutter: ({ alignedRows, maxNumber, hasSign }) => ({
      digits: String(Math.max(1, nativeRows ?? alignedRows, maxNumber)).length, after: hasSign ? 2 : 0,
    }) });
}

export function hasEquivalentStructuralThemeWithoutRgbWitness(fixture, normalized, themeWitness) {
  const modes = themeWitness?.structuralModes, variant = themeWitness?.variant;
  if (themeWitness?.status !== 'indistinguishable' || themeWitness.witnesses?.length !== 0 ||
    !['dark', 'light'].includes(variant) || !modes?.equal ||
    JSON.stringify(modes.keys) !== JSON.stringify(structuralKeys) ||
    !Array.isArray(fixture.logicalRows) || normalized.logicalRows?.length !== fixture.logicalRows.length ||
    !Array.isArray(normalized.surfaces) || !normalized.surfaces.length ||
    !Array.isArray(themeWitness.observations) || themeWitness.observations.length !== normalized.surfaces.length ||
    themeWitness.provenance?.requested?.family !== themeWitness.family ||
    themeWitness.provenance?.requested?.variant !== variant) return false;
  const selected = modes[variant], oppositeVariant = variant === 'dark' ? 'light' : 'dark';
  const opposite = modes[oppositeVariant];
  if (!selected || !opposite || structuralKeys.some(key => !Number.isSafeInteger(selected[key]) ||
    selected[key] < 0 || selected[key] > 0xffffff || selected[key] !== opposite[key])) return false;
  return normalized.surfaces.every((surface, index) => {
    const observation = themeWitness.observations[index], expected = selected[observation?.key];
    const oppositeAlternative = observation?.alternatives?.find(item => item.family === themeWitness.family && item.variant === oppositeVariant);
    const channel = ['line-number', 'sign'].includes(surface.kind) ? 'foreground' : 'background';
    return observation?.sample === index && observation.page === surface.page && observation.row === surface.row &&
      observation.kind === surface.kind && observation.role === surface.role && observation.side === surface.side &&
      observation.logicalRow === surface.logicalRow && structuralKeys.includes(observation.key) && observation.channel === channel &&
      expected !== undefined && observation.expected === expected && oppositeAlternative?.expected === expected &&
      observation.exclusive === false && observation.matched === false && observation.observed?.length === 1 &&
      observation.observed[0].color?.mode === 'rgb' && observation.observed[0].color.value === expected &&
      Number.isSafeInteger(observation.observed[0].count) && observation.observed[0].count > 0;
  });
}

export function observeOpenCodeDiff(fixture, pages, themeProfile, { allowEquivalentUnresolved = false } = {}) {
  let previousFrame = 0;
  for (const page of pages) {
    assert.ok(Number.isSafeInteger(page.frame) && page.frame > previousFrame && page.rendering === false,
      'OpenCode diff requires distinct completed native synchronized frames');
    previousFrame = page.frame;
  }
  const candidates = [], failures = [];
  for (const view of ['unified', 'split']) {
    try {
      const diffMap = mapOpenCodeDiff(fixture, pages, view), normalized = normalizeDiff(fixture, pages, diffMap);
      for (const page of pages) normalizeDiff(fixture, [page], mapOpenCodeDiff(fixture, [page], view));
      candidates.push({ diffMap, normalized });
    } catch (error) { failures.push(view + ': ' + error.message); }
  }
  assert.equal(candidates.length, 1, 'OpenCode diff needs one complete unambiguous native view; ' + failures.join('; '));
  const { diffMap, normalized } = candidates[0], themeWitness = observeOpenCodeTheme(normalized, themeProfile);
  const frames = pages.map((page, index) => {
    const witnesses = themeWitness.observations.filter(item => item.page === index && item.matched).map(item => item.sample);
    return { frame: page.frame, witnesses };
  });
  if (allowEquivalentUnresolved && frames.every(frame => frame.witnesses.length === 0) &&
    hasEquivalentStructuralThemeWithoutRgbWitness(fixture, normalized, themeWitness)) {
    return { diffMap, readiness: { status: 'unresolved', method: 'complete-native-plain-text-diff-with-equivalent-opposite-mode-palette',
      reasonCode: 'equivalent-opposite-mode-structural-palette-has-no-discriminating-rgb-witness',
      reason: 'Mapped structural observations match the selected native palette, whose nine structural colors are identical in both modes.',
      viewIdentity: diffMap.viewIdentity, logicalRows: fixture.logicalRows.length, frames, themeWitness,
      syntaxCompletion: 'Structural plain-text diff only; no syntax-parser readiness claim' } };
  }
  for (const [index, frame] of frames.entries()) assert.ok(frame.witnesses.length,
    'OpenCode diff has no discriminating structural RGB theme witness on page ' + index);
  return { diffMap, readiness: { status: 'ready', method: 'complete-native-plain-text-diff-and-structural-theme',
    viewIdentity: diffMap.viewIdentity, logicalRows: fixture.logicalRows.length, frames, themeWitness,
    syntaxCompletion: 'Structural plain-text diff only; no syntax-parser readiness claim' } };
}
