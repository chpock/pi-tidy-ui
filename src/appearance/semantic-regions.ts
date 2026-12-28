// The client's rule definitions use each region's position as its binding slot.
export const SEMANTIC_REGIONS = Object.freeze([
  'syntax-comment', 'syntax-regexp', 'syntax-string', 'syntax-keyword', 'syntax-primitive', 'syntax-operator',
  'syntax-variable', 'syntax-property', 'syntax-type', 'syntax-constant', 'syntax-punctuation', 'syntax-warning',
  'syntax-critical', 'syntax-diff-add', 'syntax-diff-delete', 'syntax-diff-unknown',
  'markdown-heading', 'markdown-link', 'markdown-link-text', 'markdown-code', 'markdown-block-quote', 'markdown-strong',
  'markdown-horizontal-rule', 'markdown-list-item', 'markdown-list-enumeration', 'markdown-image', 'markdown-image-text',
  'markdown-code-block',
  'syntax-number', 'syntax-language-constant', 'syntax-parameter', 'syntax-function-builtin', 'syntax-command',
  'syntax-escape', 'syntax-string-delimiter', 'syntax-tag', 'syntax-attribute', 'syntax-preprocessor', 'syntax-diff-header',
  'markdown-heading-marker', 'markdown-code-delimiter', 'markdown-link-delimiter', 'markdown-code-fence', 'markdown-quote-border',
  'syntax-receiver', 'syntax-member', 'syntax-call', 'syntax-macro-name',
] as const);
export type SemanticRegion = typeof SEMANTIC_REGIONS[number];
