import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { childEnv, readInputs, validateNative } from '../../../../scripts/test/context.mjs';
import { createLocalOwnedFactory } from '../../../../src/occipital/factories.ts';
import { StdioTransport } from '../../../../src/occipital/stdio.ts';

const binary = validateNative(readInputs()).path;

test('real owned spawn reports Linux ETXTBSY without retaining launch inputs or blocking the next owner', async t => {
  const root = await mkdtemp(join(tmpdir(), 'occipital-spawn-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const command = join(root, 'private-executable');
  await copyFile(binary, command);
  const failures: unknown[] = [];
  const acquire = createLocalOwnedFactory({ command, cwd: root, env: childEnv(root), requestDeadlineMs: 3000, terminateGraceMs: 100,
    diagnostic: (level, area, message, fields) => { if (level === 'ERROR') failures.push({ area, message, fields }); } });
  const signal = new AbortController().signal;
  const writer = await open(command, 'r+');
  const failed = await acquire(signal).finally(() => writer.close());
  t.after(() => failed.close());
  assert.ok(failed instanceof StdioTransport);
  assert.equal(await failed.ended, 'lost');
  assert.equal(failed.stats().pid, undefined);
  assert.equal(failed.stats().childState, 'exited');
  const failure = { phase: 'throw', code: 'ETXTBSY' };
  assert.deepEqual(failed.stats().spawnFailure, failure);
  assert.deepEqual(failures, [{ area: 'occipital', message: 'Owned helper spawn failed before PID assignment', fields: failure }]);

  const next = await acquire(signal);
  t.after(() => next.close());
  assert.ok(next instanceof StdioTransport);
  const reply = await next.request({ v: 4, op: 'describe', ticket: 'recovered' }) as { status: string };
  assert.equal(reply.status, 'ok');
  assert.equal(next.stats().spawnFailure, undefined);
  const pid = next.stats().pid;
  assert.ok(pid !== undefined && pid > 1);
  await next.close();
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  assert.equal(failures.length, 1);
});

test('real Linux descriptor exhaustion reports async EMFILE and cleans up without child pipes', async () => {
  // Only the disposable probe exhausts descriptors, under its own hard limit.
  const script = `
    import assert from 'node:assert/strict';
    import { closeSync, openSync } from 'node:fs';
    const { StdioTransport } = await import(process.argv[1]);
    const fds = [];
    let transport;
    try {
      assert.throws(() => {
        for (let i = 0; i < 64; i++) fds.push(openSync('/dev/null', 'r'));
      }, { code: 'EMFILE' });
      transport = new StdioTransport({ command: process.argv[2], requestDeadlineMs: 3000, terminateGraceMs: 100 });
    } finally {
      for (const fd of fds) closeSync(fd);
    }
    if (transport.stats().pid !== undefined) {
      await transport.close();
      assert.fail('The helper launched despite the exhausted descriptor limit');
    }
    assert.equal(await transport.ended, 'lost');
    await transport.close();
    const { pid, spawnFailure, childState, ownedListeners, liveTimers } = transport.stats();
    assert.deepEqual({ pid, spawnFailure, childState, ownedListeners, liveTimers }, {
      pid: undefined, spawnFailure: { phase: 'error', code: 'EMFILE' }, childState: 'exited', ownedListeners: 0, liveTimers: 0,
    });
  `;
  const module = new URL('../../../../src/occipital/stdio.ts', import.meta.url);
  await promisify(execFile)('/bin/bash', ['-c', 'ulimit -n 64 && exec "$@"', 'bash',
    process.execPath, '--input-type=module', '--eval', script, module.href, binary], { timeout: 10_000, maxBuffer: 16_384 });
});