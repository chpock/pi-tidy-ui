import '../../fixtures/test-guard.mjs';
import { deferred, release, setup } from '../../fixtures/contracts/factory-contract-support.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { childEnv, readInputs, validateNative } from '../../../scripts/test/context.mjs';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createLocalOwnedFactory, createOwnedFactory } from '../../../src/occipital/factories.ts';
import { StdioTransport } from '../../../src/occipital/stdio.ts';
import { SEMANTIC_PROTOCOL_VERSION } from '../../../src/occipital/wire/semantic-protocol.ts';
import { awaitFixture } from '../../fixtures/contracts/await-fixture.ts';

const binary = validateNative(readInputs()).path;
test('real exact helper: zero acquisition requests; repeated owners wait actual public close settlement', {}, async t => {
  const f = await setup(t), installedPath = binary!;
  const hash = createHash('sha256'); for await (const chunk of createReadStream(installedPath)) hash.update(chunk);
  const nativeRelease = Object.freeze({ ...release, sha256: hash.digest('hex'), maxBytes: (await stat(installedPath)).size });
  let fetches = 0;
  const env = childEnv(f.cacheDir);
  Object.assign(env, { HOME: f.cacheDir, XDG_CONFIG_HOME: join(f.cacheDir, 'config'), XDG_DATA_HOME: join(f.cacheDir, 'data'), XDG_CACHE_HOME: join(f.cacheDir, 'cache'), XDG_RUNTIME_DIR: join(f.cacheDir, 'run') });
  const options = { cacheDir: f.cacheDir, release: nativeRelease, installedPath, env, cwd: f.cacheDir, requestDeadlineMs: 3000, terminateGraceMs: 30,
    fetcher: async () => { fetches++; throw new Error('must not fetch installed helper'); } };
  const callers = [new AbortController(), new AbortController()];
  const contenders = callers.map((caller, index) => createOwnedFactory(options)(caller.signal).then(transport => ({ transport, index })));
  const winner = await Promise.race(contenders), first = winner.transport;
  const losing = assert.rejects(contenders[1 - winner.index], /owned factory unavailable/);
  callers[1 - winner.index].abort(); await losing;
  callers[winner.index].abort(); // Transfer removed the abort listener; this cannot close the winner.
  const realClose = first.close.bind(first);
  t.after(realClose);
  assert.ok(first instanceof StdioTransport); assert.equal(f.spawns(), 1); assert.equal(fetches, 0);
  assert.deepEqual(f.calls[0], [installedPath, ['--stdio'], { cwd: f.cacheDir, env, stdio: ['pipe', 'pipe', 'pipe'], shell: false }]);
  assert.equal(first.stats().unsettledControl, 0); assert.equal(first.stats().unsettledData, 0);
  const described = await first.request({ v: SEMANTIC_PROTOCOL_VERSION, op: 'describe', ticket: 'fixture:first' }) as { status: string };
  assert.equal(described.status, 'ok');
  const held = deferred<void>();
  t.after(() => held.resolve());
  t.mock.method(first, 'close', () => { void realClose(); return held.promise; });
  const closing = first.close(); await first.ended;
  const cancelled = new AbortController();
  const refused = assert.rejects(createOwnedFactory(options)(cancelled.signal), /owned factory unavailable/);
  cancelled.abort(); await refused; assert.equal(f.spawns(), 1);
  // Hold the public close even after the OS process has exited. A competing
  // acquisition must expire behind that same owner while the successor waits.
  await realClose();
  const secondPending = createOwnedFactory(options)(new AbortController().signal);
  t.after(async () => { held.resolve(); await (await secondPending).close(); });
  const expired = assert.rejects(createOwnedFactory({ ...options, attemptDeadlineMs: 30 })(new AbortController().signal), /owned factory unavailable/);
  const firstResult = await awaitFixture(Promise.race([expired.then(() => 'expired'), secondPending.then(() => 'returned')]));
  assert.equal(firstResult, 'expired'); assert.equal(f.spawns(), 1); assert.equal(fetches, 0);
  held.resolve(); await closing;
  const second = await secondPending;
  assert.ok(second instanceof StdioTransport); assert.equal(f.spawns(), 2); assert.equal(fetches, 0);
  const secondReply = await second.request({ v: SEMANTIC_PROTOCOL_VERSION, op: 'describe', ticket: 'fixture:second' }) as { status: string };
  assert.equal(secondReply.status, 'ok'); await second.close();
  assert.equal(second.stats().childState, 'exited'); assert.equal(second.stats().ownedListeners, 0);
});

test('real owned factory releases the slot after a synchronous spawn failure', async t => {
  const f = await setup(t);
  const options = { command: binary, cwd: f.cacheDir, env: childEnv(f.cacheDir), attemptDeadlineMs: 1500,
    requestDeadlineMs: 3000, terminateGraceMs: 30 };
  const signal = new AbortController().signal;
  // Node rejects NUL in cwd before it can return a child or emit an async spawn error.
  const failed = await createLocalOwnedFactory({ ...options, cwd: `${f.cacheDir}\0` })(signal);
  t.after(() => failed.close());
  assert.ok(failed instanceof StdioTransport);
  assert.equal(failed.endReason, 'lost');
  assert.equal(failed.stats().spawnCount, 0);
  assert.equal(failed.stats().childState, 'exited');
  assert.equal(failed.stats().ownedListeners, 0);
  assert.equal(f.spawns(), 1);

  // The first consumer has not called close; the factory must observe already-finished cleanup.
  const next = await awaitFixture(createLocalOwnedFactory(options)(signal));
  t.after(() => next.close());
  assert.equal(f.spawns(), 2);
  const reply = await next.request({ v: SEMANTIC_PROTOCOL_VERSION, op: 'describe', ticket: 'fixture:after-spawn-failure' }) as { status: string };
  assert.equal(reply.status, 'ok');
});
