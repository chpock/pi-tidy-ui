import '../../fixtures/test-guard.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readInputs } from '../../../scripts/test/context.mjs';
import { normalizeSource } from '../../../scripts/highlight-compare/model.mjs';
import { detachTerminalScreen } from '../../fixtures/terminal/terminal-harness.mjs';
import { enableComparisonUnicode11 } from '../../../scripts/highlight-compare/unicode11.mjs';

const inputs = readInputs();
const require = createRequire(`${inputs.pi.root}/package.json`);
const xterm = require('@xterm/headless');
const { Terminal } = xterm.default ?? xterm;

function write(term, data) {
  return new Promise(resolve => term.write(data, resolve));
}

test('OpenCode source projection retains Unicode 11 wide-cell semantics across streamed and absolute PTY output', async () => {
  const term = new Terminal({ cols: 180, rows: 150, allowProposedApi: true });
  try {
    enableComparisonUnicode11(term);
    assert.equal(term.unicode.activeVersion, '11');
    const source = 'constexpr std::u8string_view utf8 = u8"café 🌿";';
    const prefix = source.slice(0, source.indexOf('🌿'));
    const sourceMap = [[{ row: 42, line: 1, start: 0, end: source.length, column: 9 }]];

    await write(term, `\x1b[1;1H${prefix}🌿`);
    await write(term, '";');
    const sequential = term.buffer.active.getLine(0);
    const sequentialGlyph = prefix.length;
    assert.equal(sequential.getCell(sequentialGlyph).getChars(), '🌿');
    assert.equal(sequential.getCell(sequentialGlyph).getWidth(), 2);
    assert.equal(sequential.getCell(sequentialGlyph + 1).getWidth(), 0);
    assert.equal(sequential.getCell(sequentialGlyph + 2).getChars(), '"');
    assert.equal(sequential.getCell(sequentialGlyph + 3).getChars(), ';');

    await write(term, `\x1b[43;10H${prefix}🌿`);
    await write(term, '\x1b[43;56H";');
    const page = detachTerminalScreen(term);
    const absolute = term.buffer.active.getLine(42);
    const absoluteGlyph = 9 + prefix.length;
    assert.equal(absolute.getCell(absoluteGlyph).getChars(), '🌿');
    assert.equal(absolute.getCell(absoluteGlyph).getWidth(), 2);
    assert.equal(absolute.getCell(absoluteGlyph + 1).getChars(), '');
    assert.equal(absolute.getCell(absoluteGlyph + 1).getWidth(), 0);
    assert.equal(absolute.getCell(absoluteGlyph + 2).getChars(), '"');
    assert.equal(absolute.getCell(absoluteGlyph + 3).getChars(), ';');

    const normalized = normalizeSource(source, [page], sourceMap, { tabSize: 2, tabMode: 'fixed' });
    assert.equal(normalized.spans.map(span => span.text).join(''), source);
    assert.equal(normalized.spans.find(span => span.text === '🌿').columns, 2);

    const missingContinuation = structuredClone(page);
    missingContinuation.cells[42][absoluteGlyph + 1].width = 1;
    assert.throws(() => normalizeSource(source, [missingContinuation], sourceMap, { tabSize: 2, tabMode: 'fixed' }),
      /Missing wide-glyph continuation cell/);
    const missingText = structuredClone(page);
    missingText.cells[42][absoluteGlyph + 2].text = '';
    assert.throws(() => normalizeSource(source, [missingText], sourceMap, { tabSize: 2, tabMode: 'fixed' }), /Source text mismatch/);

    await write(term, '\x1b[44;1He\u0301界x');
    const controls = term.buffer.active.getLine(43);
    assert.equal(controls.getCell(0).getChars(), 'e\u0301');
    assert.equal(controls.getCell(0).getWidth(), 1);
    assert.equal(controls.getCell(1).getChars(), '界');
    assert.equal(controls.getCell(1).getWidth(), 2);
    assert.equal(controls.getCell(2).getWidth(), 0);
    assert.equal(controls.getCell(3).getChars(), 'x');
  } finally {
    term.dispose();
  }
});
