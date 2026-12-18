import '../../../../fixtures/test-guard.mjs';
import { createWriteTool } from '@earendil-works/pi-coding-agent';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { stockWrites } from '../../../../fixtures/tool-adapters/pi/write.ts';

test('stock Pi Write returns the exact SDK results and writes the submitted bytes in order', async () => {
  assert.deepEqual(stockWrites.map(({ args }) => [args.path, args.content !== '']), [
    ['new.ts', true], ['empty.ts', true], ['existing.ts', true], ['existing.ts', false],
  ], 'ordered stock Write cases');
  const directory = mkdtempSync(join(tmpdir(), 'tidy-ui-stock-write-'));
  try {
    writeFileSync(join(directory, 'empty.ts'), '');
    writeFileSync(join(directory, 'existing.ts'), 'OLD_CONTENT');
    const tool = createWriteTool(directory);
    for (const [index, { args, previous, result }] of stockWrites.entries()) {
      const target = join(directory, args.path);
      const label = `write ${index + 1}: ${args.path}`;
      if (previous === null) assert.equal(existsSync(target), false, `${label}: target did not exist`);
      else assert.deepEqual(readFileSync(target), Buffer.from(previous), `${label}: previous bytes`);
      const submittedBytes = Buffer.from(args.content);
      const actual = await tool.execute(`write-${index}`, args);
      assert.deepEqual(new Set(Reflect.ownKeys(actual)), new Set(Reflect.ownKeys(result)), `${label}: SDK result keys`);
      assert.deepEqual(actual, result, `${label}: SDK result`);
      assert.deepEqual(readFileSync(target), submittedBytes, `${label}: written bytes`);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
