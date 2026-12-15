import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { crc32 } from 'node:zlib';

// AWS event-stream frames, delivered through the bundled provider's HTTP transport.
function frame(type, value) {
  const fields = [[':message-type', 'event'], [':event-type', type], [':content-type', 'application/json']];
  const headers = Buffer.concat(fields.map(([name, text]) => Buffer.concat([
    Buffer.from([name.length]), Buffer.from(name), Buffer.from([7, 0, text.length]), Buffer.from(text),
  ])));
  const payload = Buffer.from(JSON.stringify(value));
  const record = Buffer.alloc(16 + headers.length + payload.length);
  record.writeUInt32BE(record.length);
  record.writeUInt32BE(headers.length, 4);
  record.writeUInt32BE(crc32(record.subarray(0, 8)), 8);
  headers.copy(record, 12);
  payload.copy(record, 12 + headers.length);
  record.writeUInt32BE(crc32(record.subarray(0, -4)), record.length - 4);
  return record;
}

export async function bedrock(ai, visit, model, initial, replacement) {
  const contentBlockIndex = 0;
  const delta = input => frame('contentBlockDelta', { contentBlockIndex, delta: { toolUse: { input } } });
  const steps = [delta(initial), delta('abcdefghij'), delta('",' + replacement.slice(1)), Buffer.concat([
    frame('contentBlockStop', { contentBlockIndex }), frame('messageStop', { stopReason: 'tool_use' }),
  ])];
  let requests = 0, response;
  const server = createServer((request, reply) => {
    request.resume();
    requests++;
    if (requests !== 1 || request.method !== 'POST' || request.url !== '/model/offline/converse-stream') {
      reply.writeHead(400).end(); return;
    }
    response = reply;
    reply.writeHead(200, { 'content-type': 'application/vnd.amazon.eventstream' });
    reply.write(frame('messageStart', { role: 'assistant' }));
    reply.write(frame('contentBlockStart', { contentBlockIndex, start: { toolUse: { toolUseId: 'call', name: 'edit' } } }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const events = ai.stream({ ...model, provider: 'amazon-bedrock', api: 'bedrock-converse-stream',
      baseUrl: `http://127.0.0.1:${server.address().port}` },
    { messages: [{ role: 'user', content: 'offline', timestamp: 0 }] },
    { env: { AWS_BEDROCK_FORCE_HTTP1: '1', AWS_BEDROCK_SKIP_AUTH: '1' }, signal: AbortSignal.timeout(5000) });
    for await (const event of events) {
      if (event.type === 'error') throw new Error(`Offline Bedrock error: ${event.error.errorMessage?.slice(0, 200)}`);
      if (!event.type.startsWith('toolcall_')) continue;
      await visit(event);
      if (event.type === 'toolcall_end') continue;
      const next = steps.shift();
      assert.ok(next && response, 'unexpected Bedrock delivery milestone');
      if (steps.length) response.write(next);
      else response.end(next);
    }
    assert.equal(requests, 1);
    assert.equal(steps.length, 0);
  } finally {
    server.close();
    server.closeAllConnections();
    await once(server, 'close');
  }
}
