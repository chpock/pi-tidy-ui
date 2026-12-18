// The stock SDK responses for one ordered write sequence, verified against Pi 1.0.1 and 1.10.0.
const source = Array.from({ length: 22 }, (_, i) => `const stock_${i + 1} = ${i + 1};`).join('\n');

export const stockWrites = [
  {
    args: { path: 'new.ts', content: source }, previous: null,
    result: { content: [{ type: 'text' as const, text: 'Successfully wrote to new.ts' }], details: undefined },
  },
  {
    args: { path: 'empty.ts', content: source }, previous: '',
    result: { content: [{ type: 'text' as const, text: 'Successfully wrote to empty.ts' }], details: undefined },
  },
  {
    args: { path: 'existing.ts', content: source }, previous: 'OLD_CONTENT',
    result: { content: [{ type: 'text' as const, text: 'Successfully wrote to existing.ts' }], details: undefined },
  },
  {
    args: { path: 'existing.ts', content: '' }, previous: source,
    result: { content: [{ type: 'text' as const, text: 'Successfully wrote to existing.ts' }], details: undefined },
  },
];
