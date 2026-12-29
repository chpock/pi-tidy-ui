import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, test } from 'node:test';
import xterm from '@xterm/headless';
import { foregroundInkAnsi } from '../../../../src/appearance/style-ansi.ts';
import { SEMANTIC_REGIONS } from '../../../../src/appearance/semantic-regions.ts';
import type { FileEditOperation } from '../../../../src/cards/file-model.ts';
import { HIGHLIGHT_LIMITS } from '../../../../src/highlighting/limits.ts';
import { sampleOwnedPalette } from '../../../../src/themes/owned-palette.ts';
import { disposeCardFixtures, edited, fixture, inspect, settle, type Owner } from './support/card-fixture.ts';

afterEach(disposeCardFixtures);

const script = (after: string): FileEditOperation => ({ action: 'edit', path: 'script.py', diff: `-1 print('before')\n+1 print('${after}')` });
const prose: FileEditOperation = { action: 'edit', path: 'notes.md', diff: '-1 # Old heading\n+1 # New heading' };

function group(operations: readonly FileEditOperation[], revision = 1, viewMode: 'full' | 'preview' = 'full', diffOmitted = false) {
  const input = edited(undefined, revision);
  return { ...input, viewMode, reader: { ...input.reader,
    language: path => path === 'script.py' ? 'python' : path === 'notes.md' ? 'markdown' : undefined,
    editGroup: { state: 'complete', operations, unknownOperations: false, diffOmitted },
  } } satisfies typeof input;
}

test('collapsed group with no selected body retires the pending sources from its full view', async () => {
  const f = fixture(true), owner: Owner = {};
  const operations: FileEditOperation[] = [{ action: 'delete', path: 'obsolete.txt' }, script('after')];
  f.use(owner, group(operations));
  await settle();
  const held = f.calls.map(({ request }, index) => ({ request, index }));
  assert.ok(held.length > 0 && held.every(({ request }) => request.op === 'highlight' && request.sources[0]?.hint?.path === 'script.py'),
    'the full view schedules real work for the second section before collapse');
  assert.equal(f.cards.identities(owner).length, 2);

  f.use(owner, group(operations, 2, 'preview'));
  await settle();
  inspect(f, owner, display => {
    if (display.kind !== 'file' || !display.group) assert.fail('expected edited group');
    assert.equal(display.group.sections[0]?.heading.text, '← Deleted obsolete.txt');
    assert.match(display.group.sections[1]?.heading.text ?? '', /Edited script\.py \(…\)/u);
    assert.equal(display.rows.length, 0);
  });
  for (const { request, index } of held) f.answerSource(index, request.sources[0].text);
  await settle();
  assert.equal(f.cards.identities(owner).length, 0, 'no sources of the hidden body remain attached');
  assert.equal(f.calls.length, held.length, 'late source replies do not admit STYLE for hidden text');
  assert.equal(f.sources.stats().globalUnsettledJobs, 0);
});

test('a replacement of only the second section does not reclassify the unchanged first section', async () => {
  const f = fixture(), owner: Owner = {};
  f.use(owner, group([prose, script('first')]));
  await settle();
  const before = f.env.classifications.slice();
  assert.ok(before.some(text => text.includes('New heading')));
  assert.ok(before.some(text => text.includes("print('first')")));

  f.use(owner, group([prose, script('second')], 2));
  await settle();
  assert.deepEqual(f.env.classifications.slice(before.length), ["print('second')"]);
  inspect(f, owner, (display, paint) => {
    if (display.kind !== 'file' || !display.group) assert.fail('expected edited group');
    const lines = display.rows.map(row => row.region?.text);
    assert.ok(lines.includes('# New heading'));
    assert.ok(lines.includes("print('second')"));
    assert.ok(!lines.includes("print('first')"));
    assert.equal(f.cards.identities(owner).filter(source => Boolean(paint.ranges(source.key))).length, 4,
      'retained and replaced fragments all have applicable paint');
  });
});

function nativeFileWork(binding?: number) {
  const f = fixture(true);
  f.theme();
  const drain = async () => {
    for (let round = 0; round < 12; round++) {
      await settle();
      const pending = f.calls.flatMap((call, i) => call.done ? [] : [{ call, i }]);
      if (!pending.length) return;
      for (const { call, i } of pending) {
        if (call.request.op === 'styles.resolve') f.answerStyle(i, 11, false, binding);
        else f.answerSource(i, call.request.sources[0].text);
      }
    }
    assert.fail('native work did not settle');
  };
  const paths = () => f.calls.filter(c => c.request.op === 'highlight').map(c => c.request.sources[0].hint?.path);
  return { f, drain, paths };
}

test('a pause during group expansion preserves both admitted sides of the unchanged first section', async () => {
  const owner: Owner = {}, operations = [prose, script('after')];
  let seen = 0;
  const f = fixture(false, {}, undefined, (_level, _area, message) => {
    if (f.env.ready && message === 'Syntax work evaluated outside render' && ++seen === 2) f.cards.pause(owner);
  });
  f.theme();
  f.use(owner, group(operations, 1, 'preview')); await settle();
  assert.equal(f.calls.length, 0);
  f.env.ready = true;
  f.cards.metadataChanged();
  f.use(owner, group(operations, 2)); await settle();
  assert.equal(seen, 2);
  const sources = f.calls.map(c => c.request.sources[0]);
  assert.deepEqual(sources.map(s => s.text), ['# Old heading', '# New heading']);
  assert.deepEqual(sources.map(s => s.source_version), [1, 1]);
  for (const [i, source] of sources.entries()) f.answerSource(i, source.text);
  await settle();
  assert.equal(f.sources.stats().globalUnsettledJobs, 0);
});

test('view changes submit only newly visible fragments and keep an unchanged first diff', async () => {
  const { f, drain, paths } = nativeFileWork(), owner: Owner = {}, operations = [prose, script('after')];
  f.use(owner, group(operations, 1, 'preview')); await drain();
  assert.deepEqual(paths(), ['notes.md', 'notes.md']);
  f.use(owner, group(operations, 2)); await drain();
  assert.deepEqual(paths().slice(2), ['script.py', 'script.py']);
  f.use(owner, group(operations, 3, 'preview')); await drain();
  assert.equal(paths().length, 4, 'collapse does not submit the unchanged first section');
  assert.equal(f.cards.identities(owner).length, 2);
  f.use(owner, group(operations, 4)); await drain();
  assert.deepEqual(paths().slice(4), ['script.py', 'script.py'], 'the released hidden section is new demand again');
});

async function evictFirstSection(f: ReturnType<typeof fixture>, owner: Owner) {
  const keys = f.cards.identities(owner).map(slot => slot.key);
  const first = keys.slice(0, 2), second = keys.slice(2);
  assert.equal(first.length, 2);
  assert.ok(keys.every(key => f.sources.borrowSource(key)));
  const funding = f.sources.geometryFunding()!;
  const { limit, retainedBytes, outstandingPeakBytes } = funding.budget.stats();
  const pressure = funding.grant(limit - retainedBytes - outstandingPeakBytes + 1);
  assert.ok(pressure, 'admission must evict a snapshot');
  pressure.close(); await settle();
  const evicted = first.filter(key => !f.sources.borrowSource(key));
  assert.ok(evicted.length);
  assert.ok(second.every(key => f.sources.borrowSource(key)));
  return evicted;
}

function assertPaintedRows(f: ReturnType<typeof fixture>, owner: Owner, expected: readonly string[]) {
  inspect(f, owner, (display, paint) => {
    if (display.kind !== 'file' || !display.group) assert.fail('expected grouped edit');
    const rows = display.rows.filter(row => row.kind === '-' || row.kind === '+');
    assert.deepEqual(rows.map(row => row.region?.text), expected);
    for (const row of rows) {
      const source = row.kind === '-' ? row.oldSource : row.nextSource;
      assert.ok(source, 'visible changed row has source coordinates');
      const text = row.region!.text;
      assert.equal(paint.basis(source.key, (submitted, visit) => {
        assert.equal(submitted.trimEnd(), text, 'ranges apply to the current text, not the previous version');
        let covered = 0;
        assert.equal(visit((start, end) => { if (start <= source.byte) covered = Math.max(covered, end - source.byte); }), true);
        assert.ok(covered >= Buffer.byteLength(text), 'the changed row received actual syntax ranges');
      }), true, `expected accepted paint for ${text}`);
    }
  });
}

for (const action of ['replace second section', 'expand', 'collapse'] as const) test(`group ${action} retains exact published paint after snapshot eviction`, async () => {
  const { f, drain, paths } = nativeFileWork(), owner: Owner = {}, operations = [prose, script('initial')];
  f.use(owner, group(operations, 1, action === 'expand' ? 'preview' : 'full')); await drain();
  const original = paths();
  const first = ['# Old heading', '# New heading'];
  const evicted = await evictFirstSection(f, owner);
  const authority = evicted.map(key => f.sources.workStatus(key));
  assert.deepEqual(paths(), original, 'eviction alone sends no new work');
  assertPaintedRows(f, owner, action === 'expand' ? first : [...first, "print('before')", "print('initial')"]);

  const next = action === 'replace second section' ? [prose, script('after')] : operations;
  f.use(owner, group(next, 2, action === 'collapse' ? 'preview' : 'full')); await drain();
  assertPaintedRows(f, owner, action === 'collapse' ? first : [...first, "print('before')", `print('${action === 'expand' ? 'initial' : 'after'}')`]);
  const submitted = action === 'expand' ? ['script.py', 'script.py'] : action === 'collapse' ? [] : ['script.py'];
  assert.deepEqual(paths().slice(original.length), submitted, 'reconstruction does not replay an unchanged already painted source');
  assert.deepEqual(evicted.map(key => f.sources.workStatus(key)), authority, 'retained paint is not a new SOURCE observation');
  assert.ok(evicted.every(key => f.sources.status(key)?.generation === undefined), 'no snapshot was restored');
});

for (const phase of ['SOURCE', 'SOURCE with paint denied', 'STYLE'] as const) {
  test(`eviction during sibling ${phase} still permits one current group paint`, async () => {
    const { f, drain, paths } = nativeFileWork(), owner: Owner = {};
    f.use(owner, group([prose, script('initial')])); await drain();
    const before = paths().length, request = f.calls.length, previous = f.cards.displayStamp(owner);
    const next = group([prose, script('current')], 2), funding = f.sources.geometryFunding.bind(f.sources);
    let refused = 0;
    if (phase === 'SOURCE with paint denied') f.sources.geometryFunding = group => {
      const current = funding(group);
      return current && { ...current, grant: bytes => {
        if (bytes === 4096) { refused++; return; }
        return current.grant(bytes);
      } };
    };
    try {
      f.use(owner, next); await settle();
      assert.deepEqual(paths().slice(before), ['script.py'], 'the replacement request starts before pressure');
      if (phase === 'STYLE') {
        f.answerSource(request, "print('current')", 2); await settle();
        assert.equal(f.calls[request + 1]?.request.op, 'styles.resolve');
      }
      await evictFirstSection(f, owner);
      await drain();
      if (phase === 'SOURCE with paint denied') {
        assert.ok(refused > 0, 'the card tried to replace its prior paint');
        assert.equal(f.cards.displayStamp(owner), previous, 'denied funding preserves the previous publication');
      }
    } finally { f.sources.geometryFunding = funding; }
    if (phase === 'SOURCE with paint denied') f.use(owner, next);
    await drain();
    assertPaintedRows(f, owner, ['# Old heading', '# New heading', "print('before')", "print('current')"]);
    assert.deepEqual(paths().slice(before), ['script.py']);
  });
}

test('replacing an evicted fragment submits and paints its changed text', async () => {
  const { f, drain, paths } = nativeFileWork(), owner: Owner = {}, second = script('initial');
  f.use(owner, group([prose, second])); await drain();
  await evictFirstSection(f, owner);
  const before = paths().length;
  const updated: FileEditOperation = { action: 'edit', path: 'notes.md', diff: '-1 # Old preface\n+1 # New preface' };
  f.use(owner, group([updated, second], 2)); await drain();
  assert.deepEqual(paths().slice(before), ['notes.md', 'notes.md']);
  assertPaintedRows(f, owner, ['# Old preface', '# New preface', "print('before')", "print('initial')"]);
});

for (const variant of ['tail after eviction', 'prefix after eviction', 'tail with snapshot'] as const) {
  test(`group replacement: ${variant} respects the submitted SOURCE prefix`, async () => {
    const { f, drain } = nativeFileWork(), owner: Owner = {};
    const cap = HIGHLIGHT_LIMITS.sourceBytes, repetition = Math.ceil((cap - 2) / 6);
    const notes = (row: string): FileEditOperation => ({ action: 'edit', path: 'notes.md', diff: `-1 # Old heading\n+1 ${row}` });
    const project = (row: string) => row.replaceAll('\u0085', '\\u0085');
    const digest = (text: string) => createHash('sha256').update(text).digest('hex');
    const before = '# ' + '\u0085'.repeat(repetition) + 'X';
    const after = variant === 'prefix after eviction' ? '# AAAAAA' + '\u0085'.repeat(repetition - 1) + 'Y' : before.slice(0, -1) + 'Y';
    const originalPrefix = project(before).slice(0, cap), nextPrefix = project(after).slice(0, cap);
    const requests = (start = 0) => f.calls.slice(start).flatMap(({ request }) => request.op === 'highlight'
      ? request.sources.map((source: { hint?: { path?: string }; text: string }) => ({
        path: source.hint?.path, size: Buffer.byteLength(source.text), digest: digest(source.text),
      })) : []);
    const readNotes = (key: string, row: string, prefix: string) => inspect(f, owner, (display, paint) => {
      if (display.kind !== 'file') assert.fail('expected file card');
      const visible = display.rows.find(line => line.nextSource?.key === key && line.kind === '+');
      assert.equal(digest(visible?.region?.text ?? ''), digest(project(row)), 'display keeps the uncapped text');
      assert.equal(paint.basis(key, (submitted, visit) => {
        assert.equal(digest(submitted), digest(prefix));
        let covered = 0;
        assert.equal(visit((start, end) => { if (!start) covered = Math.max(covered, end); }), true);
        assert.equal(covered, cap, 'accepted colors cover only the submitted prefix');
      }), true);
    });

    f.use(owner, group([notes(before), script('initial')])); await drain();
    const { key, version } = f.cards.identities(owner)[1]!;
    assert.deepEqual(requests().filter(r => r.path === 'notes.md' && r.size === cap),
      [{ path: 'notes.md', size: cap, digest: digest(originalPrefix) }]);
    readNotes(key, before, originalPrefix);
    if (variant.endsWith('eviction')) {
      const funding = f.sources.geometryFunding()!;
      const { limit, retainedBytes, outstandingPeakBytes } = funding.budget.stats();
      const pressure = funding.grant(limit - retainedBytes - outstandingPeakBytes + cap);
      assert.ok(pressure, 'the pool must reclaim parser data');
      pressure.close(); await settle();
      assert.equal(Boolean(f.sources.borrowSource(key)), false, 'the capped snapshot was evicted');
      readNotes(key, before, originalPrefix);
    }

    const mark = f.calls.length;
    f.use(owner, group([notes(after), script('current')], 2)); await drain();
    const sent = requests(mark);
    assert.ok(sent.some(r => r.path === 'script.py' && r.digest === digest("print('current')")), 'the changed sibling must still dispatch');
    assert.deepEqual(sent.filter(r => r.path === 'notes.md'), variant === 'prefix after eviction'
      ? [{ path: 'notes.md', size: cap, digest: digest(nextPrefix) }] : []);
    assert.equal(f.cards.identities(owner).find(slot => slot.key === key)?.version === version,
      variant !== 'prefix after eviction', 'the version follows the bounded input, not the display or the pool');
    readNotes(key, after, nextPrefix);
  });
}

test('a hidden successor beyond the SOURCE cap preserves the in-flight version without ready paint', async () => {
  const { f, drain } = nativeFileWork(), owner: Owner = {};
  const diffPrefix = '# Old heading\none\ntwo\n';
  const padding = 'x'.repeat(HIGHLIGHT_LIMITS.sourceBytes - diffPrefix.length);
  const base = `-1 # Old heading\n+1 # New heading\n 2 one\n 3 two\n 4 ${padding}`;
  const notes = (diff: string): FileEditOperation => ({ action: 'edit', path: 'notes.md', diff });
  f.use(owner, group([notes(base), script('initial')])); await settle();
  const old = f.cards.identities(owner);
  const pending = f.calls.filter(c => !c.done && c.request.op === 'highlight');
  assert.equal(pending.length, 2, 'both notes fragments have pending SOURCE, not accepted paint');
  assert.ok(pending.every(c => c.request.sources[0].hint?.path === 'notes.md'
    && Buffer.byteLength(c.request.sources[0].text) === HIGHLIGHT_LIMITS.sourceBytes
    && c.request.sources[0].text.endsWith('x')));

  f.use(owner, group([notes(base + '\n 5 hidden successor'), script('initial')], 2)); await settle();
  for (const { key, version } of old.slice(0, 2))
    assert.equal(f.cards.identities(owner).find(slot => slot.key === key)?.version, version);
  await drain();
  assert.equal(f.calls.filter(c => c.request.op === 'highlight' && c.request.sources[0].hint?.path === 'notes.md').length, 2);
});

test('retained FILE paint does not accept a late STYLE reply for a removed group member', async () => {
  const { f, drain, paths } = nativeFileWork(), owner: Owner = {};
  f.use(owner, group([prose, script('initial')])); await drain();
  await evictFirstSection(f, owner);
  const before = f.calls.length, outbound = paths().length;
  f.use(owner, group([prose, script('obsolete')], 2)); await settle();
  assert.deepEqual(paths().slice(outbound), ['script.py']);
  f.answerSource(before, "print('obsolete')", 2); await settle();
  assert.equal(f.calls[before + 1]?.request.op, 'styles.resolve');
  f.use(owner, group([prose, script('obsolete')], 3, 'preview')); await settle();
  const visible = ['# Old heading', '# New heading'];
  assertPaintedRows(f, owner, visible);
  const stamp = f.cards.displayStamp(owner);
  f.answerStyle(before + 1, 220); await drain();
  assert.equal(f.cards.displayStamp(owner), stamp, 'late removed-member STYLE cannot change the preview');
  assertPaintedRows(f, owner, visible);
  f.use(owner, group([prose, script('current')], 4)); await drain();
  assertPaintedRows(f, owner, [...visible, "print('before')", "print('current')"]);
  assert.deepEqual(paths().slice(outbound), ['script.py', 'script.py', 'script.py']);
});

test('a matching style vocabulary cannot rescue retained ranges from different classifier assets', async () => {
  const { f, drain, paths } = nativeFileWork(), owner: Owner = {};
  f.use(owner, group([prose, script('initial')])); await drain();
  const evicted = await evictFirstSection(f, owner), before = paths().length;
  f.env.assets = 'replacement-assets'; f.env.generation++; f.cards.metadataChanged();
  f.use(owner, group([prose, script('current')], 2)); await settle();
  inspect(f, owner, (_display, paint) => {
    for (const key of evicted) assert.equal(paint.ranges(key), undefined, 'obsolete classifier ranges are not applicable');
  });
  await drain();
  assert.ok(paths().slice(before).includes('notes.md'), 'the new classifier actually received source');
  assertPaintedRows(f, owner, ['# Old heading', '# New heading', "print('before')", "print('current')"]);
});

test('Native Off withdraws carried FILE paint without new native work', async () => {
  const { f, drain, paths } = nativeFileWork(), owner: Owner = {}, operations = [prose, script('initial')];
  f.use(owner, group(operations)); await drain();
  const evicted = await evictFirstSection(f, owner);
  f.use(owner, group(operations, 2, 'preview')); await drain();
  assertPaintedRows(f, owner, ['# Old heading', '# New heading']);
  const before = paths().length;
  f.env.enabled = false; f.sources.setEnabled(false); f.cards.metadataChanged(); await settle();
  inspect(f, owner, (_display, paint) => {
    for (const key of evicted) assert.equal(paint.ranges(key), undefined);
  });
  assert.equal(paths().length, before);
});

test('a new binding recolors carried ranges without reclassifying the file', async () => {
  const { f, drain, paths } = nativeFileWork(SEMANTIC_REGIONS.indexOf('syntax-comment'));
  const owner: Owner = {}, operations = [prose, script('initial')];
  f.use(owner, group(operations)); await drain();
  const [evicted] = await evictFirstSection(f, owner);
  f.use(owner, group(operations, 2, 'preview')); await drain();
  const color = () => {
    let foreground: string | undefined;
    inspect(f, owner, (_display, paint) => {
      assert.equal(paint.ranges(evicted!)?.((_start, _end, style) => { foreground = style.open; }), true);
    });
    assert.ok(foreground);
    return foreground;
  };
  const original = color(), before = paths().length;
  f.theme('catppuccin-light'); await drain();
  assert.notEqual(color(), original, 'the carried syntax expression uses the new binding');
  assert.equal(paths().length, before);
  assertPaintedRows(f, owner, ['# Old heading', '# New heading']);
});

test('denied paint compilation cannot publish only the live part of a combined group', async () => {
  const { f, drain, paths } = nativeFileWork(), owner: Owner = {};
  f.use(owner, group([prose, script('initial')])); await drain();
  await evictFirstSection(f, owner);
  const next = [prose, script('current')], before = paths().length;
  f.use(owner, group(next, 2)); await settle();
  const previous = f.cards.displayStamp(owner), funding = f.sources.geometryFunding.bind(f.sources);
  let refused = 0;
  f.sources.geometryFunding = group => {
    const current = funding(group);
    return current && { ...current, grant: bytes => {
      if (bytes === 4096) { refused++; return; }
      return current.grant(bytes);
    } };
  };
  try {
    await drain();
    assert.ok(refused > 0, 'the card reached a denied paint attempt');
    assert.equal(f.cards.displayStamp(owner), previous);
  } finally { f.sources.geometryFunding = funding; }
  f.use(owner, group(next, 3)); await drain();
  assertPaintedRows(f, owner, ['# Old heading', '# New heading', "print('before')", "print('current')"]);
  assert.deepEqual(paths().slice(before), ['script.py']);
});

test('appending a non-source deletion during held STYLE preserves current paint without replaying SOURCE', async () => {
  const { f, drain, paths } = nativeFileWork(), owner: Owner = {};
  f.use(owner, group([prose, script('initial')])); await drain();
  await evictFirstSection(f, owner);
  const before = f.calls.length, outbound = paths().length, next = [prose, script('current')];
  f.use(owner, group(next, 2)); await settle();
  f.answerSource(before, "print('current')", 2); await settle();
  assert.equal(f.calls[before + 1]?.request.op, 'styles.resolve');
  assert.equal(f.update(owner, group([...next, { action: 'delete', path: 'obsolete.txt' }], 3)), true);
  f.answerStyle(before + 1); await settle();
  f.cards.useful(owner, 3); await drain();
  assertPaintedRows(f, owner, ['# Old heading', '# New heading', "print('before')", "print('current')"]);
  assert.deepEqual(paths().slice(outbound), ['script.py']);
});

test('returning to an already bound owned palette can publish carried and live rows together', async () => {
  const { f, drain, paths } = nativeFileWork(), owner: Owner = {};
  f.use(owner, group([prose, script('initial')])); await drain();
  await evictFirstSection(f, owner);
  const before = paths().length;
  f.cards.pause(owner); f.theme('catppuccin-light'); await settle(); f.theme(); await settle();
  f.use(owner, group([prose, script('current')], 2)); await drain();
  assertPaintedRows(f, owner, ['# Old heading', '# New heading', "print('before')", "print('current')"]);
  assert.deepEqual(paths().slice(before), ['script.py']);
});

test('compatible provider recovery leaves an evicted painted fragment unobserved', async () => {
  const { f, drain, paths } = nativeFileWork(), owner: Owner = {}, operations = [prose, script('initial')];
  f.use(owner, group(operations)); await drain();
  const evicted = await evictFirstSection(f, owner);
  f.use(owner, group(operations, 2, 'preview')); await drain();
  const before = paths().length;
  f.env.ready = false; f.env.generation++; f.cards.metadataChanged(); await settle();
  f.use(owner, group(operations, 3)); await settle();
  assert.ok(evicted.every(key => f.sources.status(key)?.generation === undefined), 'the view change does not admit a snapshot while compatibility is unconfirmed');
  f.env.ready = true; f.cards.metadataChanged(); await drain();
  assert.deepEqual(paths().slice(before), ['script.py', 'script.py']);
  assert.ok(evicted.every(key => f.sources.status(key)?.generation === undefined));
  assertPaintedRows(f, owner, ['# Old heading', '# New heading', "print('before')", "print('initial')"]);
});

test('an evicted empty excerpt has no classifier work and cannot block a changed sibling', async () => {
  const { f, drain, paths } = nativeFileWork(), owner: Owner = {};
  const empty: FileEditOperation = { action: 'edit', path: 'notes.md', diff: '-1 \n+1 # New heading' };
  f.use(owner, group([empty, script('initial')])); await drain();
  const blank = f.cards.identities(owner)[0]!.key;
  assert.equal(f.sources.borrowSource(blank)?.text, '');
  assert.ok((await evictFirstSection(f, owner)).includes(blank), 'pressure evicts the empty excerpt');
  const before = paths().length;
  f.use(owner, group([empty, script('current')], 2)); await drain();
  assertPaintedRows(f, owner, ['', '# New heading', "print('before')", "print('current')"]);
  assert.deepEqual(paths().slice(before), ['script.py']);
});

test('a group omission explanation rebinds to the selected comment color with Native Off', async () => {
  const f = fixture(), owner: Owner = {};
  f.env.enabled = false; f.sources.setEnabled(false);
  const operations: FileEditOperation[] = [
    { action: 'edit', path: 'script.py', diff: undefined, counts: { additions: 3, deletions: 2 } },
    { action: 'delete', path: 'obsolete.txt' },
  ];
  f.use(owner, group(operations, 1, 'preview', true)); await settle();
  let geometry: number | undefined;
  const check = async (origin: 'pi' | 'owned', reference: string) => {
    const styles: string[] = [];
    inspect(f, owner, (display, paint) => {
      if (display.kind !== 'file' || !display.group?.explanation) assert.fail('expected group omission explanation');
      assert.equal(paint.origin, origin);
      assert.ok(paint.groupComment);
      styles.push(paint.groupComment.open, paint.roles.muted.open);
      geometry ??= display.geometryStamp;
      assert.equal(display.geometryStamp, geometry);
    });
    const terminal = new xterm.Terminal({ cols: 4, rows: 1, allowProposedApi: true });
    try {
      await new Promise<void>(done => terminal.write([reference, ...styles].map(style => `\x1b[0m${style}x`).join(''), done));
      const line = terminal.buffer.active.getLine(0)!;
      const color = (i: number) => [line.getCell(i)!.getFgColorMode(), line.getCell(i)!.getFgColor()];
      assert.deepEqual(color(1), color(0));
      if (origin === 'owned') assert.notDeepEqual(color(1), color(2));
    } finally { terminal.dispose(); }
  };
  await check('pi', f.sampled.getFgAnsi('syntaxComment'));
  for (const id of ['vesper-light', 'vesper-dark']) {
    f.theme(id); await settle();
    const { ink } = sampleOwnedPalette(id, 'truecolor').bindings[SEMANTIC_REGIONS.indexOf('syntax-comment')]!;
    if (ink.kind === 'inherit') assert.fail('expected a distinct owned comment color');
    await check('owned', foregroundInkAnsi(ink, 'truecolor'));
  }
  assert.equal(f.calls.length, 0);
  assert.equal(f.env.classifications.length, 0);
});
