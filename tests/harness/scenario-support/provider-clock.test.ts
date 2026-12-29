import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Clock } from '../../fixtures/native/provider-clock.ts';

for (const mode of ['advance', 'jump'] as const) {
  test(`a due callback can cancel another timer in the same wake (${mode})`, async () => {
    const clock = new Clock(), calls: string[] = [];
    clock.setTimeout(() => { calls.push('first'); second.cancel(); }, 10);
    const second = clock.setTimeout(() => calls.push('cancelled'), 10);
    await clock[mode](40);
    assert.deepEqual(calls, ['first']);
    assert.equal(clock.timers.size, 0);
  });

  test(`provider clock: ${mode} preserves order and schedules relative to actual delivery`, async () => {
    const clock = new Clock(), calls: string[] = [];
    const record = (name: string) => calls.push(`${name}:${clock.now()}`);
    clock.setTimeout(() => record('B'), 20);
    clock.setTimeout(() => {
      record('A');
      queueMicrotask(() => clock.setTimeout(() => record('C'), 5));
    }, 10);
    await clock[mode](40);
    assert.equal(clock.now(), 40);
    if (mode === 'advance') assert.deepEqual(calls, ['A:10', 'C:15', 'B:20']);
    else {
      assert.deepEqual(calls, ['A:40', 'B:40']);
      clock.elapse(5);
      assert.deepEqual(calls, ['A:40', 'B:40'], 'clock movement alone cannot dispatch a wake');
      await clock.jump(0);
      assert.deepEqual(calls, ['A:40', 'B:40', 'C:45']);
    }
    assert.equal(clock.timers.size, 0);
  });
}
