import { awaitFixture } from './await-fixture.ts';

/** The SDK host can announce a render during an action or before the observer attaches.
 * Evaluate the current state first, then only on notifications, outside the producer's stack. */
export function renderProgress() {
  const listeners = new Set<() => void>();
  return {
    notify() { for (const wake of listeners) wake(); },
    async until(ready: () => boolean) {
      if (ready()) return;
      let wake!: () => void;
      const completed = new Promise<void>((resolve, reject) => {
        wake = () => queueMicrotask(() => {
          if (!listeners.has(wake)) return;
          try { if (ready()) resolve(); } catch (error) { reject(error); }
        });
        listeners.add(wake);
      });
      try { await awaitFixture(completed, 5000); }
      finally { listeners.delete(wake); }
    },
  };
}
