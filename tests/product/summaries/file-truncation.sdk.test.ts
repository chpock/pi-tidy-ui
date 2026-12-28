import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { visibleWidth } from '@earendil-works/pi-tui';
import { cardInputTheme, installTidyUi, mouse, plain, Root, Tool } from '../../fixtures/contracts/sdk-contract-support.ts';
import { loadCatalogue, type ReadResult } from '../../fixtures/tool-adapters/aft/read/catalogue.ts';
import { SourceExecution } from '../../../src/highlighting/source-execution.ts';
import { readInputs } from '../../../scripts/test/context.mjs';
import { stockReadLimits, stockReadLiveResult } from '../../fixtures/tool-adapters/pi/read-limits.ts';
const readCatalogue = loadCatalogue();
const saved074: Record<string, ReadResult> = JSON.parse(readFileSync(
  new URL('../../fixtures/tool-adapters/aft/read-history-0740.json', import.meta.url), 'utf8')).results;
function readExample(origin: 'captured' | 'synthetic' | '0.74.0', id: string) {
  if (origin === '0.74.0') {
    const args = readCatalogue.contracts.get(id)?.args, result = saved074[id];
    assert.ok(args && result, `missing AFT 0.74.0 Read result ${id}`);
    return { args, result };
  }
  const catalogue = origin === 'captured' ? readCatalogue.contracts : readCatalogue.synthetic;
  const row = catalogue.get(id);
  assert.ok(row?.result, `missing ${origin} AFT Read result ${id}`);
  return { args: row.args, result: row.result };
}

const readStatus = '[read output truncated]';
const readLineLimit = '[read output truncated: line limit reached]';
const readSizeLimit = '[read output truncated: output size limit reached]';
const readScanLimit = '[read output truncated: line or scan limit reached]';
const readFirstLineLimit = '[read output truncated: first requested line exceeds the size limit]';
const readUnknownLimit = '[read output truncated: reason not reported]';
const writeStatus = '[diff unavailable]';
const result = (text: string, details: unknown) => ({ content: [{ type: 'text', text }], details });
function fixture(kind: string, args: Record<string, unknown>) {
  const root = new Root(), tool = new Tool(kind, args);
  root.addChild(tool);
  const controller = installTidyUi(root, () => cardInputTheme);
  return { tool, close: () => controller.restore(), rows: (width = 120) => tool.render(width).map(plain).join('\n') };
}

type WorkPhase = 'receipt' | 'render' | 'expand' | 'expandRender' | 'warm' | 'resize' | 'unchanged' | 'unchangedRender' |
  'recovery' | 'recoveryRender' | 'control';
type Refusal = 'none' | 'no-funding' | 'grant-denied';
type Work = { distinctRows: number; rowChecks: number; checksWithoutScratch: number; fundingCalls: number;
  fundingRefusals: number; grantCalls: number; acceptedGrants: number; acceptedBytes: number; deniedGrants: number };
const zeroWork = (): Work => ({ distinctRows: 0, rowChecks: 0, checksWithoutScratch: 0, fundingCalls: 0,
  fundingRefusals: 0, grantCalls: 0, acceptedGrants: 0, acceptedBytes: 0, deniedGrants: 0 });
function observeAftWork(saved: ReturnType<typeof readExample>['result']) {
  const numberedRows = new Set<string>();
  for (const part of saved.content) if (part.type === 'text' && typeof part.text === 'string') {
    for (const row of part.text.split(/\r\n|\r|\n/u)) if (/^ *\d+:/u.test(row)) numberedRows.add(row);
  }
  const phases: WorkPhase[] = ['receipt', 'render', 'expand', 'expandRender', 'warm', 'resize', 'unchanged', 'unchangedRender',
    'recovery', 'recoveryRender', 'control'];
  const counters = Object.fromEntries(phases.map(name => [name, zeroWork()])) as Record<WorkPhase, Work>;
  const visited = Object.fromEntries(phases.map(name => [name, new Set<string>()])) as Record<WorkPhase, Set<string>>;
  let phase: WorkPhase | undefined, refusal: Refusal = 'none';
  let budget: NonNullable<ReturnType<SourceExecution['geometryFunding']>>['budget'] | undefined;
  const execDescriptor = Object.getOwnPropertyDescriptor(RegExp.prototype, 'exec')!;
  const originalExec = RegExp.prototype.exec;
  const fundingDescriptor = Object.getOwnPropertyDescriptor(SourceExecution.prototype, 'geometryFunding')!;
  const originalFunding = SourceExecution.prototype.geometryFunding;
  Object.defineProperty(RegExp.prototype, 'exec', { ...execDescriptor, value: function(this: RegExp, input: string) {
    if (phase && numberedRows.has(input)) {
      const work = counters[phase];
      work.rowChecks++;
      // This sees outstanding scratch, not descriptor storage already charged during expansion.
      if (!budget?.stats().outstandingPeakBytes) work.checksWithoutScratch++;
      visited[phase].add(input);
      work.distinctRows = visited[phase].size;
    }
    return Reflect.apply(originalExec, this, [input]) as RegExpExecArray | null;
  } });
  SourceExecution.prototype.geometryFunding = function(this: SourceExecution, ...args: Parameters<SourceExecution['geometryFunding']>) {
    if (!phase && refusal === 'none') return originalFunding.apply(this, args);
    const work = phase && counters[phase];
    if (work) work.fundingCalls++;
    if (refusal === 'no-funding') { if (work) work.fundingRefusals++; return undefined; }
    const funding = originalFunding.apply(this, args);
    if (!funding) { if (work) work.fundingRefusals++; return undefined; }
    budget = funding.budget;
    return { budget: funding.budget, grant: (bytes: number) => {
      if (work) work.grantCalls++;
      const grant = refusal === 'grant-denied' ? undefined : funding.grant(bytes);
      if (work && grant) { work.acceptedGrants++; work.acceptedBytes += bytes; }
      else if (work) work.deniedGrants++;
      return grant;
    } };
  };
  return {
    counters,
    setPhase(value: WorkPhase | undefined) { phase = value; },
    setRefusal(value: Refusal) { refusal = value; },
    control() {
      const row = numberedRows.values().next().value;
      assert.ok(row, 'captured numbered row exists');
      /^ *\d+:/u.exec(row);
    },
    restore() {
      phase = undefined;
      Object.defineProperty(RegExp.prototype, 'exec', execDescriptor);
      Object.defineProperty(SourceExecution.prototype, 'geometryFunding', fundingDescriptor);
    },
  };
}

function observedAftRead({ args, result }: ReturnType<typeof readExample>) {
  const view = fixture('read', args), observer = observeAftWork(result);
  return { ...view, observer, update() {
    view.tool.updateResult(result);
    assert.equal(view.tool.result === result, true, 'the SDK receives the same saved result object');
  } };
}

const occurrences = (text: string, value: string) => text.split(value).length - 1;
const anyReadWarning = /\[read output truncated(?::[^\]]+)?\]/u;
const warningCases = [
  ['H-capstart', readSizeLimit, 80], ['H-large', readSizeLimit, 1], ['H-cap', readScanLimit, 80],
  ['D-capstart', readSizeLimit, 100], ['D-large', readSizeLimit, 1], ['D-cap', readScanLimit, 99],
  ['H-many', readLineLimit, 1898], ['D-many', readUnknownLimit, 1998],
] as const;

function assertFundedRows(work: Work, expectedRows: number) {
  assert.ok(work.acceptedGrants > 0 && work.acceptedBytes > 0, `positive scratch grant: ${JSON.stringify(work)}`);
  assert.equal(work.distinctRows, expectedRows, 'verification inspects every returned row');
  assert.equal(work.checksWithoutScratch, 0, 'warning verification at receipt or retry holds a scratch grant');
}

function assertNoVerification(work: Work) {
  assert.equal(work.rowChecks, 0, 'no saved row is checked again');
  assert.equal(work.grantCalls, 0, 'no compact verification scratch is requested');
}

test('a fully delivered AFT range is ordinary Read even with truncated true', () => {
  const { tool, rows, close } = fixture('read', { path: 'range.txt', offset: 2, limit: 2 });
  try {
    const content = '2: FIRST_SAVED\n3: LAST_SAVED\n';
    tool.updateResult(result(content, { success: true, content, start_line: 2, end_line: 3, lines_read: 2,
      truncated: true, complete: false, total_lines: 100, scan_gap: null, read_output_tail: null }));
    assert.doesNotMatch(rows(), /truncat|Showing lines/);
    tool.setExpanded(true);
    assert.match(rows(), /2 FIRST_SAVED/);
    assert.match(rows(), /3 LAST_SAVED/);
    assert.doesNotMatch(rows(), /truncat|Showing lines/);
  } finally { close(); }
});

test('a final Default cut can shorten a complete read; replacing only the hidden data invalidates the proof', () => {
  const { tool, rows, close } = fixture('read', { path: 'page.txt' });
  const prefix = '1: SOURCE\n', footer = '(Showing lines 1-1 of 2. Use startLine/endLine or offset/limit to read other sections.)';
  const details = { success: true, complete: true, truncated: false, start_line: 1, end_line: 2,
    total_lines: 2, lines_read: 2, read_output_tail: null, content: `${prefix}2: HIDDEN\n` };
  const saved = result(`${prefix}\n${footer}`, details);
  try {
    tool.updateResult(saved);
    assert.ok(rows().includes(readStatus));
    tool.setExpanded(true);
    assert.match(rows(), /1 SOURCE/u);
    assert.ok(rows().includes(readUnknownLimit));
    assert.doesNotMatch(rows(), /HIDDEN/u);
    details.content = `${prefix}3: HIDDEN\n`;
    tool.updateResult(saved);
    assert.match(rows(), /1: SOURCE/u);
    assert.doesNotMatch(rows(), anyReadWarning);
  } finally { close(); }
});

test('Pi read reports its actual limit without treating the tool notice as source', () => {
  const { tool, rows, close } = fixture('read', { path: 'pi.txt', offset: 11 });
  try {
    const content = 'PI_SAVED';
    const details = { truncation: { truncated: true, content, truncatedBy: 'lines', outputLines: 1, totalLines: 20,
      maxLines: 1, maxBytes: 51200, firstLineExceedsLimit: false } };
    const saved = result(`${content}\n\n[Showing lines 11-11 of 30. Use offset=12 to continue.]`, details);
    tool.updateResult(saved);
    assert.ok(tool.render(120).some(row => row.includes(cardInputTheme.fg('warning', readStatus))));
    assert.doesNotMatch(rows(), /line limit|PI_SAVED/);
    tool.setExpanded(true);
    assert.match(rows(), /11 PI_SAVED/);
    assert.ok(rows().split('\n').some(row => row.includes(readLineLimit)));
    assert.doesNotMatch(rows(), /Use offset|\[error:/);
    assert.ok(tool.render(24).every(row => visibleWidth(row) <= 24));

    details.truncation.truncatedBy = 'bytes';
    tool.updateResult(saved);
    assert.ok(rows().includes(readSizeLimit));
    assert.ok(!rows().includes(readLineLimit));
  } finally { close(); }
});
test('stock Pi Read live results preserve returned text and the two byte-limit warnings', () => {
  const { pi } = readInputs();
  const [capped, unreturned] = stockReadLimits;
  for (const [input, warning] of [[capped, readSizeLimit], [unreturned, readFirstLineLimit]] as const) {
    const { tool, rows, close } = fixture('read', input.args);
    try {
      const live = stockReadLiveResult(input.saved, pi.version);
      tool.updateResult({ ...live, isError: false });
      const compact = rows();
      assert.equal(occurrences(compact, input === capped ? readStatus : warning), 1);
      assert.doesNotMatch(compact, /RETURNED_BY_PI|UNRETURNED_PI_LINE|Showing lines|Use bash|\[error:/);
      tool.setExpanded(true);
      const expanded = rows();
      assert.equal(occurrences(expanded, warning), 1);
      assert.doesNotMatch(expanded, /UNRETURNED_PI_LINE|Showing lines|Use offset=|Use bash|\[error:/);
      if (input === capped) assert.match(expanded, /1 RETURNED_BY_PI/);
      else assert.equal(expanded, compact, 'no file text was returned');
    } finally { close(); }
  }
});


test('AFT read warns for a confirmed output cap but not when an explicit range ends at EOF', () => {
  const { tool, rows, close } = fixture('read', { path: 'aft.txt', startLine: 4, endLine: 11 });
  try {
    const source = ' 4: AFT_SAVED_Ω\n';
    const content = `${source}... (output truncated at 50KB, use start_line/end_line to read sections)\n`;
    const details = { success: true, truncated: true, start_line: 4, end_line: 4, lines_read: 1,
      content, read_output_tail: Buffer.byteLength(source), total_lines: 50 };
    tool.updateResult(result(content, details));
    tool.setExpanded(true);
    assert.match(rows(), /4 AFT_SAVED/);
    assert.ok(rows().includes(readSizeLimit));
    assert.doesNotMatch(rows(), /use start_line/);
    tool.updateResult(result(source, { ...details, content: source, read_output_tail: null, total_lines: 4 }));
    assert.doesNotMatch(rows(), /truncat|Showing lines/);
    tool.updateResult(result(source, { ...details, content: source, read_output_tail: null }));
    assert.ok(rows().includes(readUnknownLimit));
    tool.updateResult(result(' 4: DIFFERENT_SAVED_TEXT\n', { ...details, content: source, read_output_tail: null }));
    assert.match(rows(), /DIFFERENT_SAVED_TEXT/);
    assert.doesNotMatch(rows(), /\[read output truncated[:\]]/);
  } finally { close(); }
});
test('AFT SDK warnings require funded returned-row verification and preserve scan priority', async t => {
  for (const [id, expected, expectedRows] of warningCases) await t.test(id, async sub => {
    const { tool, rows, close, observer, update } = observedAftRead(readExample('captured', id));
    try {
      observer.setPhase('receipt'); update();
      observer.setPhase('render'); const compact = rows();
      observer.setPhase('expand'); tool.setExpanded(true);
      observer.setPhase('expandRender'); const expanded = rows(200);
      observer.setPhase('warm'); rows(200);
      observer.setPhase('resize'); rows(34);
      observer.setPhase(undefined); tool.setExpanded(false);
      observer.setPhase('unchanged'); update();
      observer.setPhase('unchangedRender'); const unchanged = rows();
      observer.setPhase('control'); observer.control(); observer.setPhase(undefined);
      const work = observer.counters;
      sub.diagnostic(`${id} warning and body phases: ${JSON.stringify(work)}`);
      await sub.test('compact warning is shown exactly once and survives an unchanged update', () => {
        assert.equal(occurrences(compact, readStatus), 1, 'compact warning');
        assert.equal(occurrences(compact, expected), 0, 'compact view uses the short label');
        assert.equal(occurrences(unchanged, readStatus), 1, 'unchanged compact warning');
      });
      await sub.test('expanded view keeps the returned body and one full warning', () => {
        const body = id.endsWith('many') ? new RegExp(`\\b${expectedRows} row\\b`, 'u') : id.endsWith('large') ? /x{12}/u : /c{12}/u;
        assert.equal(body.test(expanded), true, 'the actual saved source is visible');
        if (id === 'H-large') assert.ok(expanded.includes('... (truncated)'), 'the inline suffix remains visible');
        assert.equal(occurrences(expanded, expected), 1, 'expanded reason');
        assert.equal(occurrences(expanded, readStatus), 0, 'full reason replaces compact label');
        if (expected === readScanLimit) assert.equal(occurrences(expanded, readSizeLimit), 0, 'scan gap has priority');
      });
      await sub.test('receipt verifies all returned rows under an accepted scratch grant', () => {
        assert.equal(work.control.distinctRows, 1, 'numbered-row counter observes the real primitive');
        assertFundedRows(work.receipt, expectedRows);
      });
      await sub.test('cold expansion materializes source instead of reusing the verification scan', () => {
        assert.equal(work.expand.rowChecks + work.expandRender.rowChecks >= expectedRows, true,
          'full preparation independently visits returned rows');
      });
      await sub.test('compact, warm and width-only visits do not recheck saved rows', () => {
        for (const name of ['render', 'unchanged', 'unchangedRender'] as const) assertNoVerification(work[name]);
        assert.equal(work.warm.rowChecks, 0, 'same-width warm render reuses the expanded body');
        assert.equal(work.resize.rowChecks, 0, 'resize may fund geometry but does not recheck returned rows');
      });
    } finally { observer.restore(); close(); }
  });
});

test('AFT SDK negative evidence never adds an unsupported warning', async t => {
  const cases = [
    ['synthetic', 'H-warning-wrong-numbered-row', 'verify'], ['synthetic', 'H-large-extra-numbered-row', 'reject'],
    ['synthetic', 'H-large-padded-continuation', 'reject'], ['synthetic', 'D-scan-wrong-numbered-row', 'verify'],
    ['synthetic', 'H-scan-wrong-numbered-row', 'verify'], ['synthetic', 'H-default-output-tail', 'ordinary'],
    ['synthetic', 'H-multibyte-no-byte-evidence', 'reject'], ['synthetic', 'H-output-marker-wrong-range', 'reject'],
    ['captured', 'H-negative-literal-truncated', 'ordinary'], ['0.74.0', 'H-many', 'ordinary'],
    ['captured', 'H-window', 'ordinary'], ['captured', 'H-past-eof', 'ordinary'],
    ['0.74.0', 'D-many', 'ordinary'], ['captured', 'D-window', 'ordinary'], ['captured', 'D-past-eof', 'ordinary'],
  ] as const;
  for (const [origin, id, verification] of cases) await t.test(id, async sub => {
    const { tool, rows, close, observer, update } = observedAftRead(readExample(origin, id));
    try {
      observer.setPhase('receipt'); update();
      observer.setPhase('render'); const compact = rows();
      observer.setPhase('expand'); tool.setExpanded(true);
      observer.setPhase('expandRender'); const expanded = rows(); observer.setPhase(undefined);
      if (origin === '0.74.0') {
        assert.match(expanded, /\b2000 row\b/u);
        assert.match(expanded, /┃\s+\(Showing lines 1-2000 of 12000\./u);
      }
      const work = observer.counters;
      sub.diagnostic(`${id} negative receipt: ${JSON.stringify(work.receipt)}`);
      await sub.test('neither view adds a warning', () => {
        assert.deepEqual({ compact: anyReadWarning.test(compact), expanded: anyReadWarning.test(expanded) },
          { compact: false, expanded: false });
        assertNoVerification(work.render);
      });
      if (verification === 'verify') await sub.test('plausible limit evidence reaches funded row verification before rejection', () => {
        assertFundedRows(work.receipt, 1);
      });
      if (verification === 'ordinary') await sub.test('ordinary output avoids a compact body scan', () => {
        assertNoVerification(work.receipt);
      });
    } finally { observer.restore(); close(); }
  });
});

test('AFT warning verification withholds warnings on refusal and retries the same result', async t => {
  const cases = [['D-cap', 'no-funding', readScanLimit, 99], ['H-capstart', 'grant-denied', readSizeLimit, 80],
    ['D-many', 'grant-denied', readUnknownLimit, 1998], ['H-many', 'grant-denied', readLineLimit, 1898]] as const;
  for (const [id, refusal, expected, expectedRows] of cases) await t.test(id, async sub => {
    const { tool, rows, close, observer, update } = observedAftRead(readExample('captured', id));
    try {
      observer.setRefusal(refusal);
      observer.setPhase('receipt'); update();
      observer.setPhase('render'); const compact = rows();
      observer.setPhase('expand'); tool.setExpanded(true);
      observer.setPhase('expandRender'); const expanded = rows();
      observer.setPhase(undefined); tool.setExpanded(false);

      observer.setRefusal('none');
      observer.setPhase('recovery'); update();
      observer.setPhase('recoveryRender'); const recoveredCompact = rows();
      observer.setPhase(undefined); tool.setExpanded(true); const recoveredFull = rows();
      const work = observer.counters;
      sub.diagnostic(`${id} refusal/recovery phases: ${JSON.stringify(work)}`);
      await sub.test('no warning can appear while verification is refused', () => {
        assert.doesNotMatch(compact, anyReadWarning);
        assert.doesNotMatch(expanded, anyReadWarning);
        assertNoVerification(work.render);
      });
      await sub.test('refusal is reached before any row check', () => {
        assert.ok(refusal === 'no-funding' ? work.receipt.fundingRefusals > 0 : work.receipt.deniedGrants > 0,
          `refusal at the funding boundary: ${JSON.stringify(work.receipt)}`);
        assert.equal(work.receipt.rowChecks, 0);
      });
      await sub.test('successful cold retry verifies and refreshes both views', () => {
        assertFundedRows(work.recovery, expectedRows);
        assertNoVerification(work.recoveryRender);
        assert.equal(occurrences(recoveredCompact, readStatus), 1);
        assert.equal(occurrences(recoveredFull, expected), 1);
      });
    } finally { observer.restore(); close(); }
  });
});

test('AFT scan budget warnings preserve numbered rows and drop only the qualified trailer', () => {
  const { tool, rows, close } = fixture('read', { path: 'scan.txt', offset: 5, limit: 2 });
  try {
    const source = '5: THIS_WAS_RETURNED\n';
    const content = `${source}\nshown 1 of at least 5 examined lines (line or response scan budget) · narrow: start_line/end_line; 180 bytes scanned\n`;
    tool.updateResult(result(content, { success: true, content, truncated: true, lines_read: 1, start_line: 5, end_line: 5,
      scan_gap: 'line or response scan budget', read_output_tail: Buffer.byteLength(source) }));
    assert.ok(tool.render(120).some(row => row.includes(cardInputTheme.fg('warning', readStatus))));
    assert.doesNotMatch(rows(), /line or scan limit|THIS_WAS_RETURNED/);
    tool.setExpanded(true);
    assert.match(rows(), /5 THIS_WAS_RETURNED/);
    assert.ok(rows().split('\n').some(row => row.includes(readScanLimit)));
    assert.doesNotMatch(rows(), /narrow: start_line|before returning all the requested text/);
    assert.ok(!rows().includes(readStatus));
    const narrow = rows(31).split('\n');
    assert.ok(!narrow.some(row => row.includes(readScanLimit)));
    assert.ok(narrow.map(row => row.replace(/^[\s┃]+/, '').trimEnd()).join(' ').includes(readScanLimit));
  } finally { close(); }
});

test('unqualified Pi truncation metadata neither warns nor hides saved text', () => {
  const { tool, rows, close } = fixture('read', { path: 'malformed.txt' });
  try {
    for (const truncation of [{ truncated: true }, { truncated: true, content: '', truncatedBy: 'bytes', outputLines: 0,
      firstLineExceedsLimit: true, totalLines: 1 }]) {
      tool.updateResult(result('LITERAL_SAVED_TEXT', { truncation }));
      assert.doesNotMatch(rows(), /\[read output truncated[:\]]/);
      tool.setExpanded(true);
      assert.match(rows(), /1 LITERAL_SAVED_TEXT/);
      assert.doesNotMatch(rows(), /\[read output truncated[:\]]/);
      tool.setExpanded(false);
    }
  } finally { close(); }
});

test('successful file limitations without body never open an empty view', () => {
  for (const [kind, status, output] of [
    ['read', readFirstLineLimit, result("[Line 1 is 70.0KB, exceeds 50.0KB limit. Use bash: sed -n '1p' no-body.txt | head -c 51200]", { truncation: {
      truncated: true, content: '', truncatedBy: 'bytes', outputLines: 0, totalLines: 1, firstLineExceedsLimit: true,
    } })],
    ['read', readScanLimit, readExample('synthetic', 'D-scan-before-range-legacy').result],
    ['write', writeStatus, result('success', { truncated: true })],
  ] as const) {
    const { tool, rows, close } = fixture(kind, { path: 'no-body.txt' });
    try {
      tool.updateResult(output);
      const before = rows();
      assert.ok(before.includes(status), before);
      if (kind === 'write') assert.match(before, /did not return a complete diff/);
      assert.doesNotMatch(before, /Use bash|narrow:|Click to expand|\[error:/);
      assert.equal(tool.handleMouse(mouse(2, 120)), undefined);
      assert.equal(tool.expanded, false);
      tool.setExpanded(true);
      assert.equal(rows(), before);
    } finally { close(); }
  }
});

test('AFT SDK captured and synthetic legacy scan-before-range results stay non-expandable warnings', async t => {
  const cases = [['captured', 'D-scan-before-range'], ['captured', 'H-scan-before-range'],
    ['0.74.0', 'D-scan-before-range'], ['0.74.0', 'H-scan-before-range'],
    ['synthetic', 'D-scan-before-range-legacy']] as const;
  for (const [origin, id] of cases) await t.test(`${origin} ${id}`, async sub => {
    const { tool, rows, close, observer, update } = observedAftRead(readExample(origin, id));
    try {
      observer.setPhase('receipt'); update(); observer.setPhase(undefined);
      observer.setPhase('render'); const before = rows(); observer.setPhase(undefined);
      assert.equal(tool.handleMouse(mouse(2, 120)), undefined, id);
      assert.equal(tool.expanded, false, `${id}: click does not expand the service-only read`);
      observer.setPhase('expand'); tool.setExpanded(true);
      observer.setPhase('expandRender'); const expanded = rows(); observer.setPhase(undefined);
      const { receipt, render, expand, expandRender } = observer.counters;
      sub.diagnostic(`${id} service-only phases: ${JSON.stringify({ receipt, render, expand, expandRender })}`);
      await sub.test('full confirmed scan reason remains unchanged in the zero-row service panel', () => {
        assert.equal(occurrences(before, readScanLimit), 1, `${id}: one full reason`);
        assert.equal(occurrences(before, readStatus), 0, `${id}: compact panel does not use a short label`);
        assert.equal(expanded, before, `${id}: no returned body remains service-only`);
        assert.doesNotMatch(before, /Click to expand|narrow:|hashline tag unavailable|\[empty file\]/);
      });
      await sub.test('zero-row scan presentation requests no verification grants', () => {
        for (const work of [receipt, render, expand, expandRender]) assertNoVerification(work);
      });
    } finally { observer.restore(); close(); }
  });
});

for (const version of ['captured', '0.74.0'] as const) test(`${version} zero-row scans preserve contradictory results verbatim`, () => {
  const original = readExample(version, 'D-scan-before-range');
  const { tool, rows, close } = fixture('read', original.args);
  try {
    for (const conflict of [{ end_line: 100998 }, { complete: true }, { scan_gap: null }, { hashline_tag: 'ABCD' }]) {
      tool.updateResult({ ...original.result, details: { ...original.result.details, ...conflict } });
      tool.setExpanded(true);
      assert.ok(rows().includes('shown 0 of at least 51200'));
      assert.doesNotMatch(rows(), anyReadWarning);
    }
  } finally { close(); }
});

test('Hashline line limits require frozen rows and the exact omitted interval, even after in-place updates', () => {
  const { args, result: saved } = structuredClone(readExample('captured', 'H-many'));
  const { tool, rows, close } = fixture('read', args);
  const details = saved.details!, part = saved.content[0]!, text = part.text!, content = String(details.content);
  try {
    tool.updateResult(saved);
    assert.ok(rows().includes(readStatus));
    for (const replacement of ['1900-2000', '1899-1898', '1899-12001']) {
      details.content = content.replace('1899-2000', replacement);
      details.text = part.text = text.replace('1899-2000', replacement);
      tool.updateResult(saved);
      assert.doesNotMatch(rows(), anyReadWarning);
    }
    details.content = content;
    details.text = part.text = text;
    tool.updateResult(saved);
    assert.ok(rows().includes(readStatus));
    delete details.read_output_frozen;
    tool.updateResult(saved);
    assert.doesNotMatch(rows(), anyReadWarning);
  } finally { close(); }
});

test('AFT SDK scan-before-range multipart text does not qualify the same warning as one part', () => {
  const { args, result: saved } = readExample('captured', 'H-scan-before-range');
  const [part] = saved.content;
  assert.equal(saved.content.length, 1);
  const text = part?.text;
  assert.ok(part?.type === 'text' && typeof text === 'string' && text.endsWith('\n'), 'captured text ends in a newline');
  const content = [{ ...part, text: text.slice(0, -1) }, { type: 'text', text: '' }];
  assert.equal(content.map(part => part.text).join('\n'), text, 'joining the parts would reproduce the captured text');
  const { tool, rows, close, observer, update } = observedAftRead({ args, result: { ...saved, content } });
  try {
    update();
    assert.doesNotMatch(rows(), anyReadWarning);
    tool.setExpanded(true);
    assert.doesNotMatch(rows(), anyReadWarning);
  } finally { observer.restore(); close(); }
});

test('Write displays the submitted body and a warning distinct from preview overflow', async () => {
  const { tool, rows, close } = fixture('write', { path: 'write.txt', content: 'SUBMITTED_TEXT' });
  try {
    tool.updateResult(result('success', { truncated: true, diff: '+1 NOT_COMPLETE_DIFF' }));
    for (const expanded of [false, true]) {
      tool.setExpanded(expanded);
      rows();
      await Promise.resolve();
      assert.match(rows(), /Wrote write.txt/);
      assert.match(rows(), /SUBMITTED_TEXT/);
      assert.doesNotMatch(rows(), /NOT_COMPLETE_DIFF|Click to expand|\[error:/);
      assert.ok(rows().includes(writeStatus));
      assert.match(rows(), /what was submitted/);
    }
    tool.updateResult(result('success', undefined));
    assert.doesNotMatch(rows(), /diff unavailable|what was submitted/);
  } finally { close(); }
});
