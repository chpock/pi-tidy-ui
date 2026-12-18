import '../../../../fixtures/test-guard.mjs';
import { createReadTool } from '@earendil-works/pi-coding-agent';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readInputs } from '../../../../../scripts/test/context.mjs';
import { stockReadLimits, stockReadLiveResult } from '../../../../fixtures/tool-adapters/pi/read-limits.ts';

test('stock Pi Read returns the exact SDK results at the byte limit without changing the inputs', async () => {
  assert.deepEqual(stockReadLimits.map(({ args }) => args.path), ['capped.txt', 'unreturned.txt'], 'two stock Read cases');
  const { pi } = readInputs();
  const directory = mkdtempSync(join(tmpdir(), 'tidy-ui-stock-read-'));
  try {
    const tool = createReadTool(directory);
    for (const { args, source, saved } of stockReadLimits) {
      const target = join(directory, args.path), bytes = Buffer.from(source);
      writeFileSync(target, bytes);
      const expected = stockReadLiveResult(saved, pi.version);
      const actual = await tool.execute(args.path, args);
      assert.deepEqual(new Set(Reflect.ownKeys(actual)), new Set(Reflect.ownKeys(expected)), `${args.path}: SDK result keys`);
      assert.deepEqual(actual, expected, `${args.path}: SDK result on Pi ${pi.version}`);
      assert.equal(readFileSync(target).equals(bytes), true, `${args.path}: file bytes unchanged`);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
