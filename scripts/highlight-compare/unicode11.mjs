import { Unicode11Addon } from '@xterm/addon-unicode11';

export function enableComparisonUnicode11(term) {
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = '11';
}
