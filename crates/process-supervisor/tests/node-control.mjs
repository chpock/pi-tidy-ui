// Exercise libuv's actual inherited handles, not just a Rust-created pipe pair.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { test } from 'node:test';

const [, , executable, version] = process.argv;
assert.equal(process.versions.node, version);
const windows = process.platform === 'win32';
const identity = { v: 1, run: 'node', file: 'controls', case: 1, lifetime: 'root', generation: 1 };
const native = value => windows
  ? { wide: Buffer.from(value, 'utf16le').toString('base64') }
  : { bytes: Buffer.from(value).toString('base64') };

function frame(seq, type, body) {
  const data = Buffer.from(JSON.stringify({ ...identity, seq, type, body }));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(data.length);
  return Buffer.concat([header, data]);
}

function start(hold) {
  // The payload has its own last-resort limit beyond the test deadline.
  const code = hold ? 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,30000)' : 'process.exit(37)';
  return frame(1, 'START', {
    program: native(process.execPath), args: ['-e', code].map(native), cwd: native(process.cwd()),
    env: windows ? [[native('SystemRoot'), native(process.env.SystemRoot)]] : [],
    budgetMs: 2000, stdio: 'null', shutdown: 'discard', require: 'root',
  });
}

async function* receipts(stream) {
  let pending = Buffer.alloc(0);
  for await (const chunk of stream) {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4) {
      const length = pending.readUInt32LE();
      assert.ok(length > 0 && length <= 1048576);
      if (pending.length < length + 4) break;
      yield JSON.parse(pending.subarray(4, length + 4));
      pending = pending.subarray(length + 4);
    }
  }
  assert.equal(pending.length, 0);
}

for (const mode of ['normal', 'receipt-loss', 'partial-command', 'before-start']) {
  test(`Node ${version} ${mode}`, { timeout: 12000 }, async t => {
    const child = spawn(resolve(executable), ['--control-v1', 'node', 'controls', '1', 'root', '1'], {
      stdio: ['overlapped', 'overlapped', 'pipe'], windowsHide: true,
    });
    const exit = once(child, 'exit');
    const cleanup = () => {
      child.stdin.destroy();
      child.stderr.destroy();
      child.stdout.destroy();
    };
    t.signal.addEventListener('abort', cleanup, { once: true });
    t.after(async () => {
      cleanup();
      // A broken helper may ignore owner EOF. Allow its two-second disposal
      // budget, then force exit and collect it without turning failure into success.
      if (child.exitCode === null && child.signalCode === null && child.pid) {
        try {
          await once(child, 'exit', { signal: AbortSignal.timeout(2500) });
        } catch (error) {
          if (error.name !== 'AbortError') throw error;
          child.kill('SIGKILL');
          await exit;
          throw new Error('Supervisor failed to stop after owner EOF');
        }
      }
      await exit;
    });
    const replies = receipts(child.stdout);
    let seq = 0;
    async function receive(type) {
      const { value, done } = await replies.next();
      assert.equal(done, false, `missing ${type}`);
      assert.deepEqual(value, { ...identity, seq: ++seq, type, body: value.body });
      return value.body;
    }
    await receive('HELLO');
    if (mode === 'before-start') {
      child.stdin.destroy();
      await receive('START_FAILED');
      assert.equal((await receive('FINAL')).cause, 'ownerLost');
    } else {
      child.stderr.write(start(mode !== 'normal'));
      await receive('STARTED');
      if (mode === 'receipt-loss') {
        // Do not close the owner or command writer until the helper exits.
        child.stdout.destroy();
      } else if (mode === 'partial-command') {
        await new Promise((accept, reject) => child.stderr.write(Buffer.from([42, 0]), e => e ? reject(e) : accept()));
        child.stdin.destroy();
        await receive('INTERVENTION');
        assert.equal((await receive('EXIT')).forced, true);
        await receive('COLLECTED');
        assert.equal((await receive('FINAL')).cause, 'ownerLost');
      } else {
        assert.equal((await receive('EXIT')).code, 37);
        await receive('COLLECTED');
        child.stderr.write(frame(2, 'DISPOSE', {}));
        await receive('ACK');
        assert.equal((await receive('FINAL')).complete, true);
      }
    }
    if (mode !== 'receipt-loss') assert.equal((await replies.next()).done, true);
    assert.deepEqual(await exit, [mode === 'normal' ? 0 : 1, null]);
  });
}
