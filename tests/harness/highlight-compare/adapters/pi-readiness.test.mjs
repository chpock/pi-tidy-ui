import '../../../fixtures/test-guard.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest } from '../../../../scripts/highlight-compare/model.mjs';
import { validatePiReadiness, waitForSelectedTheme } from '../../../../scripts/highlight-compare/adapters/pi-tidy-ui.mjs';

const fixture = { kind: 'source', filename: 'example.py', content: 'def f():\n    return "界"\n' };
fixture.sha256 = digest(fixture.content);
const bytes = Buffer.byteLength(fixture.content), call = 'comparison-call';
const current = () => ({
  client: { enabled: true, provider: { availability: 'ready' }, selected: { kind: 'theme', id: 'github', variant: 'dark' },
    effective: { kind: 'theme', id: 'github-dark', fingerprint: 'test-palette' } },
  preparations: [{ call, phase: 'updated' }, { call, phase: 'prepared', sourceEligible: true, applied: true, outcomes: ['waiting'] }, { call, phase: 'updated' }],
  views: [{ kind: 'file', path: fixture.filename, accepted: true, preview: false, error: false, origin: 'owned', mode: 'truecolor',
    sources: [{ key: 'source-key', version: 7, complete: true, basisAccepted: true, rangesAccepted: true, textSha256: fixture.sha256,
      source: { version: 7, complete: true, sha256: fixture.sha256, bytes },
      status: { exact: true, complete: true, availability: 'ready', protective: false, execution: 'acknowledged' },
      work: { fallbackEligible: true }, display: { version: 7, complete: true, palette: 'theme:github-dark:test-palette:truecolor' }, ranges: [[0, bytes]] }] }],
});
const check = sample => validatePiReadiness(sample, fixture, 'github', 'dark', call);

// A lost preview can leave execution unknown even after the expanded source was acknowledged.
function expanded() {
  const sample = current(), item = sample.views[0].sources[0];
  sample.source = { unsettledJobs: 0 };
  item.source.generation = 3;
  Object.assign(item.status, { generation: 3, version: 7, acknowledgedVersion: 7, classificationVersion: 7,
    execution: 'unknown', committedBytes: bytes });
  Object.assign(item.display, { generation: 3, exactVersion: 7 });
  return sample;
}

test('Pi accepts settled current paint despite unknown preview history and keeps the original evidence', () => {
  const sample = expanded(), original = structuredClone(sample);
  const result = check(sample);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.sample, original);
  assert.equal(result.sample.views[0].sources[0].status.execution, 'unknown');
});

test('Pi acknowledged paint still accepts either display version without extra history evidence', () => {
  for (const display of [{ version: 7, exactVersion: 6 }, { version: 6, exactVersion: 7 }]) {
    const sample = current(); Object.assign(sample.views[0].sources[0].display, display);
    assert.equal(check(sample).status, 'ready');
  }
});

test('Pi refuses unknown history without every current proof, or with pending or partial paint', () => {
  const violations = {
    'missing acknowledgement': item => { delete item.status.acknowledgedVersion; },
    'old acknowledgement': item => { item.status.acknowledgedVersion--; },
    'missing classification': item => { delete item.status.classificationVersion; },
    'late classification': item => { item.status.classificationVersion--; },
    'different status version': item => { item.status.version--; },
    'different snapshot': item => { item.source.version--; },
    'display alias only': item => { item.display.version--; },
    'no exact display': item => { delete item.display.exactVersion; },
    'stale exact display': item => { item.display.exactVersion--; },
    'no generation': item => { delete item.status.generation; },
    'prior snapshot generation': item => { item.source.generation--; },
    'prior display generation': item => { item.display.generation--; },
    'missing protection state': item => { delete item.status.protective; },
    'protective': item => { item.status.protective = true; },
    'uncommitted suffix': item => { item.status.committedBytes--; },
    'overcommit': item => { item.status.committedBytes++; },
    'partial paint': item => { item.display.complete = false; },
    'wrong palette': item => { item.display.palette = 'stale'; },
    'no compiled paint': item => { item.basisAccepted = false; },
    'borrowed wrong text': item => { item.textSha256 = digest('other'); },
    'invalid ranges': item => { item.ranges = [[0, bytes + 1]]; },
    'refused ranges': item => { item.rangesAccepted = false; },
    'incomplete status': item => { item.status.complete = false; },
    'approximate status': item => { item.status.exact = false; },
    'unavailable status': item => { item.status.availability = 'unavailable'; },
    'preview only': (_, sample) => { sample.views[0].preview = true; },
    'fallback origin': (_, sample) => { sample.views[0].origin = 'pi'; },
    'wrong effective theme': (_, sample) => { sample.client.effective.id = 'github-light'; },
    'ineligible preparation': (_, sample) => { sample.preparations[1].sourceEligible = false; },
    'missing job count': (_, sample) => { delete sample.source; },
    'pending publication': (_, sample) => { sample.source.unsettledJobs = 1; },
  };
  for (const [label, violate] of Object.entries(violations)) {
    const sample = expanded(); violate(sample.views[0].sources[0], sample);
    assert.throws(() => check(sample), /Pi readiness rejected:/, label);
  }
  for (const version of [undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const sample = expanded(), item = sample.views[0].sources[0];
    item.version = item.source.version = item.display.version = item.display.exactVersion = version;
    item.status.version = item.status.acknowledgedVersion = item.status.classificationVersion = version;
    assert.throws(() => check(sample), /invalid-version/, `invalid matching version ${version}`);
  }
  for (const generation of [undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const sample = expanded(), item = sample.views[0].sources[0];
    item.source.generation = item.display.generation = item.status.generation = generation;
    assert.throws(() => check(sample), /source-generation/, `invalid matching generation ${generation}`);
  }
  for (const execution of ['started', 'not_started', 'unsettled', undefined]) {
    const sample = expanded(); sample.views[0].sources[0].status.execution = execution;
    assert.throws(() => check(sample), /Pi readiness rejected: execution/, `execution ${execution}`);
  }
});

for (const index of [0, 3]) test(`Pi validator retains bounded same-sample refusal facts at index ${index}`, t => {
  const output = mkdtempSync(join(tmpdir(), 'pi-readiness-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const sample = expanded(), item = sample.views[0].sources[0];
  const path = join(output, 'failed-readiness.json');
  const validate = () => validatePiReadiness(sample, fixture, 'github', 'dark', call, { output, index, frame: 23 });
  assert.equal(validatePiReadiness(current(), fixture, 'github', 'dark', call, { output, index }).status, 'ready');
  assert.equal(existsSync(path), false);
  sample.views[0].rows = Array(2000).fill({ text: fixture.content });
  sample.preparations[1].outcomes = Array(5000).fill('do-not-store');
  item.ranges = Array.from({ length: bytes }, (_, start) => [start, start + 1]);
  item.key = 'do-not-store'.repeat(1000);
  if (index) item.status.classificationVersion--; else sample.source.unsettledJobs++;
  assert.throws(validate, index ? /classification-version/ : /unsettled-jobs/);
  const text = readFileSync(path, 'utf8'), evidence = JSON.parse(text);
  assert.ok(Buffer.byteLength(text) < 2048);
  assert.equal(text.includes('do-not-store'), false);
  assert.equal(text.includes('界'), false);
  assert.equal(Object.values(evidence).some(Array.isArray), false);
  assert.equal(evidence.index, index); assert.equal(evidence.theme, 'github'); assert.equal(evidence.frame, 23);
  assert.equal(evidence.reason, index ? 'classification-version' : 'unsettled-jobs');
  assert.equal(evidence.execution, 'unknown'); assert.equal(evidence.version, 7);
  assert.equal(evidence.classificationVersion, index ? 6 : 7);
  assert.equal(evidence.unsettledJobs, index ? 0 : 1);
  assert.equal(evidence.committedBytes, bytes);
  assert.equal(existsSync(join(output, 'native-readiness.json')), false);
  assert.equal(existsSync(join(output, `native-readiness-${index}-github.json`)), false);
  assert.equal(existsSync(join(output, 'capture.json')), false);
});

test('Pi theme selection takes fresh screenless samples until selected and effective pairs both match', async () => {
  const signal = AbortSignal.timeout(5000), target = { family: 'aura', variant: 'light' };
  const captures = [
    { sample: { client: { selected: { kind: 'theme', id: 'github', variant: 'light' }, effective: { kind: 'theme', id: 'github-light' } } }, receipt: { frames: 1 } },
    { sample: { client: { selected: { kind: 'theme', id: target.family, variant: target.variant }, effective: { kind: 'theme', id: 'github-light' } } }, receipt: { frames: 2 } },
    { sample: { client: { selected: { kind: 'theme', id: target.family, variant: target.variant }, effective: { kind: 'theme', id: 'aura-light' } } }, receipt: { frames: 3 } },
  ];
  const requests = [];
  const result = await waitForSelectedTheme(async (name, options) => {
    requests.push({ name, options });
    return captures[requests.length - 1];
  }, 'selection', target.family, target.variant, signal);
  assert.strictEqual(result, captures[2], 'only the latest exact pair is accepted');
  assert.deepEqual(requests.map(request => request.name), ['selection-1', 'selection-2', 'selection-3']);
  assert.equal(requests.every(request => request.options.screen === false && request.options.signal === signal), true,
    'every fresh sample shares the same bounded deadline');
});

test('Pi theme-selection capture errors propagate without retry', async () => {
  const signal = AbortSignal.timeout(5000), failure = new Error('capture failed');
  let calls = 0;
  await assert.rejects(() => waitForSelectedTheme(async () => { calls++; throw failure; }, 'selection', 'aura', 'light', signal),
    error => error === failure);
  assert.equal(calls, 1, 'a failed capture is surfaced instead of retried');
});

test('Pi capture readiness uses current compiled whole-source paint rather than historical preparation outcomes', () => {
  for (const outcome of ['waiting', 'neutral', 'native']) {
    const sample = current(); sample.preparations[1].outcomes = [outcome];
    assert.equal(check(sample).status, 'ready');
  }
  const neutralGaps = current(); neutralGaps.views[0].sources[0].ranges = [[1, 3], [4, bytes]];
  assert.equal(check(neutralGaps).status, 'ready', 'native byte-range gaps are neutral by the FlatRangeReader contract');
});

test('Pi capture rejects stale, partial, foreign-palette or unpainted source even with native historical receipt and idle counters', () => {
  const violations = {
    'missing paint': sample => { sample.views = []; },
    'preview only': sample => { sample.views[0].preview = true; },
    'fallback paint': sample => { sample.views[0].origin = 'pi'; },
    'rejected outer borrow': sample => { sample.views[0].accepted = false; },
    'missing compiled group': sample => { sample.views[0].sources[0].basisAccepted = false; },
    'invalidated range reader': sample => { sample.views[0].sources[0].rangesAccepted = false; },
    'old text painted': sample => { sample.views[0].sources[0].textSha256 = digest('old'); },
    'prefix only': sample => { sample.views[0].sources[0].source.bytes--; },
    'incomplete classification': sample => { sample.views[0].sources[0].status.exact = false; },
    'source not complete': sample => { sample.views[0].sources[0].source.complete = false; },
    'unsettled native source': sample => { sample.views[0].sources[0].status.execution = 'unsettled'; },
    'older palette': sample => { sample.views[0].sources[0].display.palette = 'theme:github-light:test-palette:truecolor'; },
    'older source version': sample => { sample.views[0].sources[0].display.version--; },
    'wrong effective theme': sample => { sample.client.effective.id = 'github-light'; },
    'unavailable helper': sample => { sample.client.provider.availability = 'unavailable'; },
    'out-of-bounds native range': sample => { sample.views[0].sources[0].ranges = [[0, bytes + 1]]; },
  };
  for (const [label, violate] of Object.entries(violations)) {
    const sample = current(); sample.preparations[1].outcomes = ['native'];
    sample.source = { unsettledJobs: 0, stylePublications: 10 }; violate(sample);
    assert.throws(() => check(sample), Error, label);
  }
});

test('Pi saved edit metadata preserves original context coordinates after a net line removal', async () => {
  const { savedPiSession } = await import('../../../../scripts/highlight-compare/adapters/pi-tidy-ui.mjs');
  const { prepareFileCard } = await import('../../../../src/cards/file-input.ts');
  const directory = mkdtempSync(join(tmpdir(), 'hc-pi-diff-'));
  const input = { kind: 'diff', id: 'net-removal', filename: 'example.txt', before: 'first\nold\n\nshared\n', after: 'first\nnew\nshared\n',
    logicalRows: [
      { role: 'context', oldLine: 1, newLine: 1, text: 'first' }, { role: 'removed', oldLine: 2, text: 'old' },
      { role: 'removed', oldLine: 3, text: '' }, { role: 'added', newLine: 2, text: 'new' },
      { role: 'context', oldLine: 4, newLine: 3, text: 'shared' },
    ] };
  try {
    const saved = savedPiSession(directory, input);
    const card = prepareFileCard({ kind: 'edit', path: input.filename, complete: true, failed: false, viewMode: 'full',
      saved: { format: 'numbered', value: saved.details.diff } });
    assert.deepEqual(card?.view.lines.map(row => [row.kind, row.old, row.next, row.text]), [
      [' ', 1, 1, 'first'], ['-', 2, undefined, 'old'], ['-', 3, undefined, ''], ['+', undefined, 2, 'new'], [' ', 4, 3, 'shared'],
    ]);
    assert.equal(saved.args.oldText, input.before);
    assert.equal(saved.args.newText, input.after);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('Pi comparison observer module loads and exports a default function', async () => {
  const { default: observer } = await import('../../../../scripts/highlight-compare/adapters/pi-observer.ts');
  assert.equal(typeof observer, 'function');
});
