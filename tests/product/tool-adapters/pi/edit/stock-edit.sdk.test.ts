import '../../../../fixtures/test-guard.mjs';
import { createEditTool } from '@earendil-works/pi-coding-agent';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { stockEdits, stockEditSource } from '../../../../fixtures/tool-adapters/pi/edit.ts';

test('stock Pi Edit returns exact replacement, insertion and removal results and writes the expected bytes', async () => {
  assert.deepEqual(stockEdits.map(({ args }) => args.path), ['mixed.ts', 'addition.ts', 'removal.ts'], 'stock Edit success inventory');
  const directory = mkdtempSync(join(tmpdir(), 'tidy-ui-stock-edit-'));
  try {
    const tool = createEditTool(directory);
    const before = Buffer.from(stockEditSource);
    for (const { args, result, after } of stockEdits) {
      const target = join(directory, args.path), expectedBytes = Buffer.from(after);
      writeFileSync(target, before);
      assert.equal(readFileSync(target).equals(before), true, `${args.path}: original file bytes`);
      const actual = await tool.execute(args.path, structuredClone(args));
      assert.deepEqual(new Set(Reflect.ownKeys(actual)), new Set(Reflect.ownKeys(result)), `${args.path}: SDK result keys`);
      assert.ok(actual.details, `${args.path}: SDK details present`);
      assert.deepEqual(new Set(Reflect.ownKeys(actual.details)), new Set(Reflect.ownKeys(result.details)), `${args.path}: SDK details keys`);
      assert.deepEqual(actual, result, `${args.path}: SDK result`);
      assert.equal(readFileSync(target).equals(expectedBytes), true, `${args.path}: edited file bytes`);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('stock Pi Edit rejects a missing match without changing the file', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'tidy-ui-stock-edit-rejection-'));
  try {
    const path = 'missing-match.ts', target = join(directory, path), bytes = Buffer.from(stockEditSource);
    writeFileSync(target, bytes);
    const tool = createEditTool(directory);
    await assert.rejects(tool.execute(path, { path, edits: [{ oldText: 'const absent = 99;', newText: 'const invented = 42;' }] }), {
      name: 'Error', message: 'Could not find the exact text in missing-match.ts. The old text must match exactly including all whitespace and newlines.',
    });
    assert.equal(readFileSync(target).equals(bytes), true, `${path}: rejected edit preserves the file bytes`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
