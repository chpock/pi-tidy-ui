import type { TestContext } from 'node:test';

/** The SDK schedules via setTimeout but samples animation phase via performance.now().
 * Node's timer mock controls Date, not performance. Both must follow the same test-local ticks. */
export function mockAnimationClock(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  t.mock.method(performance, 'now', () => Date.now());
}
