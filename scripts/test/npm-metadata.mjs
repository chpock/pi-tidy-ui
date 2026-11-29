import { setTimeout as sleep } from 'node:timers/promises';

const maxAttempts = 4;
const totalMs = 60_000;
const requestMs = 30_000;
const transientStatus = new Set([429, 500, 502, 503, 504]);
const transientCode = new Set([
  'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET',
]);
const httpDate = /^(?:[a-z]{3}, \d{2} [a-z]{3} \d{4} \d\d:\d\d:\d\d GMT|[a-z]+, \d{2}-[a-z]{3}-\d{2} \d\d:\d\d:\d\d GMT|[a-z]{3} [a-z]{3} [\d ]\d \d\d:\d\d:\d\d \d{4})$/i;

function retryAfterMs(header, wallNow) {
  if (header === null) return undefined;
  if (/^\d+$/.test(header)) return Number(header) * 1000;
  if (!httpDate.test(header)) return undefined;
  const date = Date.parse(/ GMT$/i.test(header) ? header : header + ' GMT');
  return Number.isFinite(date) ? Math.max(0, date - wallNow()) : undefined;
}

/** The fetcher must honor AbortSignal through body consumption, like native fetch. Callers validate the JSON. */
export async function readNpmMetadata(url, label, { fetcher = fetch, redirect } = {}, {
  now = () => performance.now(), wallNow = Date.now, wait = sleep, random = Math.random,
  timeoutSignal = ms => AbortSignal.timeout(ms),
} = {}) {
  const deadline = now() + totalMs;
  let failure;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const start = now();
    const timeout = Math.floor(Math.min(requestMs, deadline - start));
    if (timeout < 1) throw failure ?? new Error(`${label}: request deadline exhausted`);
    const signal = timeoutSignal(timeout);
    const expired = () => signal.aborted || now() >= start + timeout;
    let retryAfter, response;
    try {
      response = await fetcher(url, { signal, redirect });
      if (response.ok && !expired()) {
        const value = await response.json();
        if (!expired()) return value;
      }
    } catch (error) {
      if (!expired() && !transientCode.has(error?.cause?.code ?? error?.code)) throw error;
      failure = error;
    }
    // Discard failed or late responses without delaying the next decision.
    void response?.body?.cancel().catch(() => {});
    if (expired()) {
      failure = new Error(`${label}: request timed out`);
    } else if (response && !response.ok) {
      failure = new Error(`${label} HTTP status ${response.status}`);
      if (!transientStatus.has(response.status)) throw failure;
      retryAfter = retryAfterMs(response.headers.get('Retry-After'), wallNow);
    }
    if (attempt + 1 === maxAttempts) throw failure;
    const delay = retryAfter ?? 1000 * 2 ** attempt * (1 + random() / 2);
    if (delay >= deadline - now()) throw failure;
    if (delay > 0) await wait(delay);
  }
}
