import { setImmediate as turn } from 'node:timers/promises';
import type { ProviderClock } from '../../../src/occipital/provider.ts';

type Pending = { readonly at: number; readonly callback: () => void };

/** Test-local time for the broker, client and SOURCE scheduler. No global timer replacement. */
export class Clock implements ProviderClock {
  private current = 0;
  private readonly pending = new Map<number, Pending>();
  serial = 0;
  unrefs = 0;

  get timers(): ReadonlyMap<number, Pending> { return this.pending; }
  now() { return this.current; }
  setTimeout(callback: () => void, ms: number) {
    const id = ++this.serial;
    this.pending.set(id, { at: this.current + ms, callback });
    return { cancel: () => { this.pending.delete(id); }, unref: () => { this.unrefs++; } };
  }

  private due(end: number) {
    // Stable sort preserves registration order for equal deadlines.
    return [...this.pending].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at);
  }

  /** Visit every deadline, including timers scheduled by earlier callbacks. */
  async advance(ms: number) {
    const end = this.current + ms;
    for (;;) {
      const next = this.due(end)[0];
      if (!next) break;
      const [id, timer] = next;
      this.current = Math.max(this.current, timer.at);
      this.pending.delete(id);
      timer.callback();
      // Let promise continuations arm the next deadline before choosing it.
      await turn();
    }
    this.current = Math.max(this.current, end);
    await turn();
  }

  /** The host was asleep: deliver one batch at wake time, without replaying missed slots. */
  async jump(ms: number) {
    this.elapse(ms);
    for (const [id, timer] of this.due(this.current)) {
      // A previous callback may have cancelled this member of the due batch.
      if (this.pending.delete(id)) timer.callback();
    }
    await turn();
  }

  /** Time passed, but the host has not dispatched the timers yet. */
  elapse(ms: number) { this.current += ms; }
}
