import '../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { readNpmMetadata } from '../../scripts/test/npm-metadata.mjs';

const url = 'https://registry.npmjs.org/example/latest';
const metadata = { name: 'example', version: '1.2.3' };
const wall = Date.UTC(2026, 0, 1);
const rejected = (status, after) => new Response('unavailable', {
  status, headers: after === undefined ? {} : { 'Retry-After': after },
});

function read(outcomes) {
  let time = 0;
  const pauses = [], starts = [];
  const result = readNpmMetadata(url, 'Fixture metadata', { redirect: 'error', fetcher: async (actual, options) => {
    assert.equal(actual, url);
    assert.equal(options.redirect, 'error');
    assert.equal(options.signal.aborted, false);
    const outcome = outcomes[starts.length]; starts.push(time);
    assert.ok(outcome, 'unexpected additional request');
    return outcome(value => { time += value; });
  } }, {
    now: () => time, wallNow: () => wall + time, random: () => 0.5,
    wait: async delay => { pauses.push(delay); time += delay; },
  });
  return { result, pauses, starts };
}

const success = () => Response.json(metadata);

test('npm metadata recovers from rate limiting, transient HTTP responses and recognized transport faults', async () => {
  for (const status of [429, 500, 502, 503, 504]) {
    const run = read([() => rejected(status), success]);
    assert.deepEqual(await run.result, metadata);
    assert.deepEqual(run.starts, [0, 1250]);
  }
  const run = read([
    () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }); },
    () => new Response(new ReadableStream({ start: controller => controller.error(new TypeError('terminated', { cause: { code: 'UND_ERR_SOCKET' } })) })),
    () => rejected(503, new Date(wall + 8000).toUTCString()),
    success,
  ]);
  assert.deepEqual(await run.result, metadata);
  assert.deepEqual(run.starts, [0, 1250, 3750, 8000]);
  assert.deepEqual(run.pauses, [1250, 2500, 4250]);
});

test('npm metadata applies Retry-After in seconds and uses increasing randomized delays for unusable headers', async () => {
  const run = read([() => rejected(429, 'invalid'), () => rejected(429, '3.5'), () => rejected(429, '8'), success]);
  assert.deepEqual(await run.result, metadata);
  assert.deepEqual(run.pauses, [1250, 2500, 8000]);
});

test('npm metadata does not retry permanent HTTP, redirect, certificate or JSON errors', async () => {
  for (const outcome of [
    ...[302, 400, 401, 403, 404, 501].map(code => () => rejected(code, '0')),
    () => { throw new TypeError('fetch failed', { cause: { code: 'CERT_HAS_EXPIRED' } }); },
    () => new Response('invalid JSON'),
  ]) {
    const run = read([outcome]);
    await assert.rejects(run.result);
    assert.deepEqual(run.starts, [0]);
    assert.deepEqual(run.pauses, []);
  }
});

test('npm metadata stops after four attempts or when Retry-After exceeds the remaining budget', async () => {
  const repeated = read(Array.from({ length: 4 }, () => () => rejected(503, '0')));
  await assert.rejects(repeated.result, /HTTP status 503/);
  assert.equal(repeated.starts.length, 4);
  const delayed = read([advance => { advance(2000); return rejected(429, '59'); }]);
  await assert.rejects(delayed.result, /HTTP status 429/);
  assert.deepEqual(delayed.starts, [0]);
  assert.deepEqual(delayed.pauses, []);
});

test('npm metadata rejects late headers and bodies and never resets the deadline', async () => {
  const lateHeaders = read([advance => { advance(30_100); return Response.json({ stale: true }); }, success]);
  assert.deepEqual(await lateHeaders.result, metadata);
  assert.deepEqual(lateHeaders.starts, [0, 31_350]);
  const lateBody = read([
    () => rejected(429, '45'),
    advance => ({ ok: true, json: async () => { advance(15_100); return metadata; } }),
  ]);
  await assert.rejects(lateBody.result, /timed out/);
  assert.deepEqual(lateBody.starts, [0, 45_000]);
  assert.deepEqual(lateBody.pauses, [45_000]);
});

test('npm metadata aborts a stalled native fetch body before retrying', { timeout: 5000 }, async t => {
  let requests = 0;
  let firstClosed;
  const closed = new Promise(resolve => { firstClosed = resolve; });
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'application/json');
    if (++requests === 1) {
      response.once('close', firstClosed);
      response.write('{'); // Keep this body open until the client aborts it.
    } else response.end(JSON.stringify(metadata));
  });
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const local = `http://127.0.0.1:${server.address().port}`;
  const timeout = new AbortController();
  let attempts = 0;
  const value = await readNpmMetadata(local, 'Loopback metadata', { fetcher: async (url, options) => {
    const response = await fetch(url, options);
    if (attempts === 1) setImmediate(() => timeout.abort(new DOMException('Fixture timeout', 'TimeoutError')));
    return response;
  } }, {
    wait: async () => {},
    timeoutSignal: ms => ++attempts === 1 ? timeout.signal : AbortSignal.timeout(ms),
  });
  await closed;
  assert.deepEqual(value, metadata);
  assert.equal(attempts, 2);
  assert.equal(requests, 2);
});
