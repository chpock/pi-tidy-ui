import { setTimeout, clearTimeout } from 'node:timers';

/** Keep a real deadline even if all remaining work uses unreferenced timers or sockets. */
export async function awaitFixture<T>(promise: Promise<T>, milliseconds = 3000, message = 'fixture activity deadline'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), milliseconds);
  });
  try { return await Promise.race([promise, deadline]); }
  finally { if (timer) clearTimeout(timer); }
}
