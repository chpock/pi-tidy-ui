import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { SourceExecution } from '../../../src/highlighting/source-execution.ts';
import presentationDriver from '../pi-drivers/presentation-driver.ts';
import { createEventRecorder } from '../terminal/terminal-output.ts';

export default function editPreparationControl(pi: ExtensionAPI) {
  const record = createEventRecorder(process.env.TIDY_UI_TEST_OUTPUT!);
  const original = { continueWork: SourceExecution.prototype.continueWork, resumePreparation: SourceExecution.prototype.resumePreparation };
  const deferred: { owner: WeakRef<SourceExecution>; method: keyof typeof original }[] = [];
  let holding = false;
  for (const method of ['continueWork', 'resumePreparation'] as const) {
    SourceExecution.prototype[method] = function () {
      if (!holding) return original[method].call(this);
      if (deferred.length >= 16) throw new Error('Unexpected continuation count');
      deferred.push({ owner: new WeakRef(this), method });
      record({ type: 'preparation_control', phase: 'held', count: deferred.length });
    };
  }
  const release = () => {
    holding = false;
    const pending = deferred.splice(0);
    record({ type: 'preparation_control', phase: 'released', count: pending.length });
    for (const entry of pending) { const owner = entry.owner.deref(); if (owner) original[entry.method].call(owner); }
  };
  pi.registerCommand('hold-preparation', { description: 'Retain real scheduled continuations without completing their work', handler: async () => {
    if (holding || deferred.length) throw new Error('Preparation hold is already active');
    holding = true;
    record({ type: 'preparation_control', phase: 'armed' });
  } });
  pi.registerCommand('release-preparation', { description: 'Deliver each retained real continuation once', handler: async () => release() });
  pi.on('session_shutdown', () => {
    release();
    for (const method of ['continueWork', 'resumePreparation'] as const) SourceExecution.prototype[method] = original[method];
  });
  return presentationDriver(pi);
}
