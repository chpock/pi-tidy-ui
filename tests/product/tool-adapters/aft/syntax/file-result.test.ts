import '../../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { captureToolCall, createToolReader } from '../../../../../src/tool-adapters/registry.ts';
import { Tool, plain, setup } from '../../../../fixtures/contracts/sdk-contract-support.ts';

for (const hiddenHeader of [false, true]) test(`AFT preview uses the same saved format as full (header=${hiddenHeader})`, () => {
  const prefix = Array.from({ length: 1200 }, (_, index) => `+${index + 1} NUMBERED_${index + 1}`).join('\n');
  const diff = hiddenHeader ? `${prefix}\n@@ -1 +1 @@\n-OLD_SOURCE\n+NEW_SOURCE\n` : prefix;
  const reader = createToolReader(captureToolCall({ name: 'write', id: 'saved-format', args: { path: 'a.ts' },
    result: { content: [], details: { diff } }, partial: false, expanded: false, executionStarted: true, argsComplete: true }));
  assert.ok(reader?.kind === 'write');
  const full = reader.prepareFile('full'), preview = reader.prepareFile('preview');
  assert.equal(full?.view.label, hiddenHeader ? 'Replaced' : 'Created');
  assert.equal(preview?.view.label, full?.view.label);
  assert.deepEqual(preview?.previewBody?.unified.map(line => line.kind === 'gap' ? '' : line.text),
    hiddenHeader ? ['OLD_SOURCE', 'NEW_SOURCE'] : Array.from({ length: 10 }, (_, i) => `NUMBERED_${i + 1}`));
});

test('AFT preview detects a late unified hunk in its single saved-row pass', t => {
  const prefix = Array.from({ length: 1200 }, (_, index) => `+${index + 1} PREAMBLE_${index + 1}`).join('\n');
  const diff = `${prefix}\n@@ -1 +1 @@\n-OLD_SOURCE\n+NEW_SOURCE\n`;
  const reader = createToolReader(captureToolCall({ name: 'write', id: 'exact-format', args: { path: 'a.ts' },
    result: { content: [], details: { diff } }, partial: false, expanded: false, executionStarted: true, argsComplete: true }));
  assert.ok(reader?.kind === 'write');
  const exec = RegExp.prototype.exec;
  let rowStarts = 0, fullFormatScans = 0;
  t.mock.method(RegExp.prototype, 'exec', function(this: RegExp, value: string) {
    if (value === diff) {
      if (this.source === '[\\r\\n]') { if (this.lastIndex === 0) rowStarts++; }
      else fullFormatScans++;
    }
    return exec.call(this, value);
  });
  assert.equal(reader.prepareFile('preview', true)?.view.label, 'Replaced');
  assert.deepEqual({ rowStarts, fullFormatScans }, { rowStarts: 1, fullFormatScans: 0 });
});

for (const ending of ['\n', '\r', '\r\n']) test(`AFT preserves distinct numbered and unified final-newline rules (${JSON.stringify(ending)})`, () => {
  const read = (diff: string) => {
    const reader = createToolReader(captureToolCall({ name: 'write', id: 'diff-ending', args: { path: 'a.ts' },
      result: { content: [], details: { diff } }, partial: false, expanded: false, executionStarted: true, argsComplete: true }));
    assert.ok(reader?.kind === 'write'); return reader;
  };
  const numbered = read(`+1 CONTENT${ending}`);
  assert.equal(numbered.prepareFile('preview'), undefined);
  assert.equal(numbered.prepareFile('full'), undefined);
  const unified = read(['-1 NUMBERED_LIKE_PREAMBLE', '@@ -0,0 +1 @@', '+UNIFIED_CONTENT', ''].join(ending));
  assert.equal(unified.prepareFile('preview')?.view.label, 'Created', 'only hunk rows determine a unified title');
  assert.equal(unified.prepareFile('full')?.view.label, 'Created');
});

for (const kind of ['write', 'edit'] as const) test(`AFT ${kind} preview observes diagnostics consistently across no-op expansion and invalidation`, async t => {
  const diagnostics: { severity: string; message: string }[] = [];
  const tool = new Tool(kind, { path: 'a.ts', content: 'const stableSource=1;' });
  tool.result = { content: [], details: { diagnostics, ...(kind === 'edit' ? { diff: '+1 const stableSource=1;' } : {}) } };
  const fixture = setup([tool]);
  t.after(() => fixture.controller.restore());
  const rows = () => tool.render(80).map(plain).join('\n');
  rows(); await new Promise<void>(resolve => setImmediate(resolve));
  assert.doesNotMatch(rows(), /Diagnostics available|CHANGED_DIAGNOSTIC/);
  diagnostics.push({ severity: 'error', message: 'CHANGED_DIAGNOSTIC' });
  tool.setExpanded(false);
  tool.invalidate();
  if (kind === 'write') {
    assert.match(rows(), /Diagnostics available in the full file view/);
    assert.doesNotMatch(rows(), /CHANGED_DIAGNOSTIC/);
  } else assert.match(rows(), /Error: CHANGED_DIAGNOSTIC/);
  diagnostics.length = 0;
  tool.setExpanded(false);
  tool.invalidate();
  assert.doesNotMatch(rows(), /Diagnostics available|CHANGED_DIAGNOSTIC/);
});
