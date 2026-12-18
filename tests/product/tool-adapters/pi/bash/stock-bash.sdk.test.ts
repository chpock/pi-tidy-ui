import '../../../../fixtures/test-guard.mjs';
import { createBashTool } from '@earendil-works/pi-coding-agent';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assertStockBashStructuredContent, checkedStockBashOutputPath, stockBashFinals, stockBashSavedTruncation,
  stockBashTruncation } from '../../../../fixtures/tool-adapters/pi/bash.ts';

test('stock Pi Bash returns exact success and nonzero results after real shell effects', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tidy-ui-stock-bash-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const tool = createBashTool(directory);
  assert.deepEqual(stockBashFinals.map(({ id }) => id), ['final', 'nonzero']);
  for (const { id, args, output, exitCode, result, effect } of stockBashFinals) {
    const { structuredContent, ...actual } = await tool.execute(id, { ...args });
    assert.deepEqual(actual, result, `${id}: exact SDK model-facing result`);
    assertStockBashStructuredContent(structuredContent, output, exitCode);
    assert.deepEqual(readFileSync(join(directory, effect)), Buffer.from('once\n'), `${id}: command ran exactly once`);
  }
});

test('stock Pi Bash returns the exact byte-limit tail and saves the complete shell output', async (t) => {
  const temporary = tmpdir();
  const directory = mkdtempSync(join(temporary, 'tidy-ui-stock-bash-cap-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const { structuredContent, ...actual } = await createBashTool(directory).execute('truncated', { ...stockBashTruncation.args });
  const path = checkedStockBashOutputPath(actual.details?.fullOutputPath, temporary);
  t.after(() => rmSync(path));
  const { content, details } = stockBashSavedTruncation(path);
  assert.deepEqual(actual, { content, details }, 'exact model-facing truncation and path; successful SDK reply has no error flag');
  assertStockBashStructuredContent(structuredContent, stockBashTruncation.output, 0);
  assert.deepEqual(readFileSync(join(directory, stockBashTruncation.effect)), Buffer.from('once\n'));
});
