import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { draftRecords, entry, verifyCheckout, verifyRegistration } from './sources.mjs';

try {
  const command = process.argv[2];
  const draft = command === 'draft' && process.argv.length === 4;
  if (!draft && (!['check', 'provision', 'ci', 'registration'].includes(command) || process.argv.length !== 3)) {
    throw new Error('Usage: node crates/occipital/grammars/cli.mjs provision|check|draft OUT');
  }
  // A whole-checkout alias is valid. Locate its root before following links
  // so that a link below it cannot redirect verification to another checkout.
  const project = realpathSync(resolve(dirname(process.argv[1]), '../../..'));
  if (draft) {
    const records = draftRecords(project);
    execFileSync('cargo', [
      'run', '--frozen', '-p', 'occipital-grammars', '--features', 'compiler', '--bin', 'grammar-maintain',
      '--', 'draft', project, resolve(process.argv[3]),
    ], { cwd: project, input: JSON.stringify(records), stdio: ['pipe', 'inherit', 'inherit'] });
  } else if (command === 'registration') {
    verifyRegistration(project);
  } else if (command === 'ci') {
    if (!entry(project, 'crates/occipital/grammars/producer.mjs').isFile()) throw new Error('Expected regular producer.mjs');
    const { provisionRunner } = await import('./producer.mjs');
    provisionRunner(project);
  } else {
    const { bat, modules, inputs } = verifyCheckout(project, command === 'provision');
    console.log(`bat ${bat}: ${modules.length} syntax submodules, ${inputs.length} source inputs verified`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
