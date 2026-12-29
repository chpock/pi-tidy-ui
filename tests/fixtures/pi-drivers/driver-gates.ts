import type { Duplex } from 'node:stream';
import { awaitFixture } from '../contracts/await-fixture.ts';

// One private stream per gated terminal, independent of keyboard input and frame receipts.
// A driver sends "id name\n" to wait or "-id\n" to withdraw. Only "id\n" grants permission.
const validName = /^[a-z0-9-]{1,80}$/;
function receive(stream: Duplex, message: (line: string) => void, closed: (error?: Error) => void) {
  let tail = '', done = false;
  function stop(error?: Error) {
    if (done) return;
    done = true;
    stream.destroy();
    closed(error ?? (tail ? new Error('Incomplete terminal gate message') : undefined));
  }
  // readline would also deliver a truncated last number at EOF as a complete grant.
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    const lines = (tail + chunk).split('\n');
    tail = lines.pop()!;
    try {
      for (const line of lines) message(line);
      if (tail.length > 100) throw new Error('Oversized terminal gate message');
    } catch (error) { stop(error as Error); }
  });
  stream.on('error', stop);
  stream.once('end', stop);
  stream.once('close', () => stop());
}

export function controlGates(stream: Duplex, closed: (error?: Error) => void) {
  const open = new Set<string>(), waiting = new Map<number, string>();
  let last = 0;
  receive(stream, line => {
    const match = /^(-?)([1-9]\d*)(?: ([a-z0-9-]+))?$/.exec(line);
    const id = Number(match?.[2]), name = match?.[3];
    if (!match || !Number.isSafeInteger(id)) throw new Error('Invalid terminal gate message');
    if (match[1]) {
      if (name || id > last) throw new Error('Invalid terminal gate withdrawal');
      waiting.delete(id); // A grant can already be on its way.
      return;
    }
    if (id !== last + 1 || !name || !validName.test(name)) throw new Error('Invalid terminal gate request');
    last = id;
    if (open.has(name)) stream.write(`${id}\n`);
    else waiting.set(id, name);
  }, error => {
    waiting.clear();
    open.clear();
    closed(error);
  });
  return {
    release(name: string) {
      if (!stream.writable) throw new Error('Terminal gate channel closed');
      if (!validName.test(name)) throw new Error('Invalid terminal gate name');
      open.add(name);
      for (const [id, key] of waiting) if (key === name) {
        waiting.delete(id);
        stream.write(`${id}\n`);
      }
    },
    reset(name: string) {
      if (!open.delete(name)) throw new Error(`Terminal gate was not open: ${name}`);
    },
  };
}

// The preload owns the reader. Reloaded extensions and the staged syntax package import
// distinct copies of this module, but must share one sequence and one set of live waits.
const gateKey = Symbol.for('pi-tidy-ui.test.terminal-gates');
type Wait = (name: string, signal: AbortSignal | undefined, timeout: number) => Promise<void>;
const host = globalThis as typeof globalThis & { [gateKey]?: Wait };

export function installGateReader(stream: Duplex) {
  if (host[gateKey]) throw new Error('Terminal gate reader already installed');
  let last = 0;
  const pending = new Map<number, { grant(): void; reject(reason: unknown): void }>();
  receive(stream, line => {
    const id = Number(line);
    if (!/^[1-9]\d*$/.test(line) || id > last) throw new Error('Invalid terminal gate grant');
    // Retired numbers are never reused, even for the same name after reset or /reload.
    pending.get(id)?.grant();
  }, error => {
    delete host[gateKey];
    for (const wait of pending.values()) wait.reject(error ?? new Error('Terminal gate channel closed'));
    pending.clear();
  });
  host[gateKey] = async (name, signal, timeout) => {
    const id = ++last;
    const abort = () => pending.get(id)?.reject(signal!.reason);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const permission = new Promise<void>((grant, reject) => {
        pending.set(id, { grant, reject });
        stream.write(`${id} ${name}\n`);
      });
      await awaitFixture(permission, timeout, `Fixture gate expired: ${name}`);
      signal?.throwIfAborted();
    } catch (error) {
      if (!stream.destroyed) stream.write(`-${id}\n`);
      throw error;
    } finally {
      pending.delete(id);
      signal?.removeEventListener('abort', abort);
    }
  };
}

export async function gate(name: string, signal?: AbortSignal, timeout = 15000) {
  signal?.throwIfAborted();
  if (!validName.test(name)) throw new Error('Invalid terminal gate name');
  if (!host[gateKey]) throw new Error(`No terminal gate channel for ${name}`);
  return host[gateKey](name, signal, timeout);
}
