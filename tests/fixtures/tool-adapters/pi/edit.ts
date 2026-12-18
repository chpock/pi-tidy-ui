// Stock Edit responses and disk effects verified against Pi 1.0.1 and 1.10.0.
export const stockEditSource = 'const start = 1;\nconst before = 2;\nconst end = 3;\n';

export const stockEdits = [
  {
    args: { path: 'mixed.ts', edits: [{ oldText: 'const before = 2;', newText: 'const after = 20;\nconst extra = 21;' }] },
    after: 'const start = 1;\nconst after = 20;\nconst extra = 21;\nconst end = 3;\n',
    result: {
      content: [{ type: 'text' as const, text: 'Successfully replaced 1 block(s) in mixed.ts.' }],
      details: {
        diff: ' 1 const start = 1;\n-2 const before = 2;\n+2 const after = 20;\n+3 const extra = 21;\n 3 const end = 3;',
        patch: '--- mixed.ts\n+++ mixed.ts\n@@ -1,3 +1,4 @@\n const start = 1;\n-const before = 2;\n+const after = 20;\n+const extra = 21;\n const end = 3;\n',
        firstChangedLine: 2,
      },
    },
  },
  {
    args: { path: 'addition.ts', edits: [{ oldText: 'const before = 2;', newText: 'const before = 2;\nconst added = 20;' }] },
    after: 'const start = 1;\nconst before = 2;\nconst added = 20;\nconst end = 3;\n',
    result: {
      content: [{ type: 'text' as const, text: 'Successfully replaced 1 block(s) in addition.ts.' }],
      details: {
        diff: ' 1 const start = 1;\n 2 const before = 2;\n+3 const added = 20;\n 3 const end = 3;',
        patch: '--- addition.ts\n+++ addition.ts\n@@ -1,3 +1,4 @@\n const start = 1;\n const before = 2;\n+const added = 20;\n const end = 3;\n',
        firstChangedLine: 3,
      },
    },
  },
  {
    args: { path: 'removal.ts', edits: [{ oldText: 'const before = 2;\n', newText: '' }] },
    after: 'const start = 1;\nconst end = 3;\n',
    result: {
      content: [{ type: 'text' as const, text: 'Successfully replaced 1 block(s) in removal.ts.' }],
      details: {
        diff: ' 1 const start = 1;\n-2 const before = 2;\n 3 const end = 3;',
        patch: '--- removal.ts\n+++ removal.ts\n@@ -1,3 +1,2 @@\n const start = 1;\n-const before = 2;\n const end = 3;\n',
        firstChangedLine: 2,
      },
    },
  },
];
