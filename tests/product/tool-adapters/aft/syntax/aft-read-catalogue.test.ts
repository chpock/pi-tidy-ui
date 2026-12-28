import '../../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileToolReaderFixture, prepareFileToolCall } from '../../../../fixtures/tool-adapters/reader-fixture.ts';
import { loadCatalogue, type ReadContract } from '../../../../fixtures/tool-adapters/aft/read/catalogue.ts';

const catalogue = loadCatalogue();
function contract(id: string): ReadContract {
  const row = catalogue.contracts.get(id);
  assert.ok(row, `missing captured contract ${id}`);
  return row;
}
function syntheticFixture(id: string) {
  const row = catalogue.synthetic.get(id);
  assert.ok(row, `missing synthetic ${id}`);
  return { toolName: 'read', args: row.args, isPartial: false, result: row.result };
}
function fixture(row: ReadContract) {
  const result = row.result ?? { content: [{ type: 'text', text: row.error! }], isError: true };
  return { toolName: 'read', args: row.args, isPartial: false,
    result: { content: result.content, ...(result.details ? { details: result.details } : {}), ...(result.isError ? { isError: true } : {}) } };
}
function sourceText(row: ReadContract): string {
  const [source] = Object.values(row.seed.files);
  if (typeof source === 'string') return source;
  if ('line' in source) return source.line.repeat(source.repeats);
  return source.prefix + source.repeatChar.repeat(source.repeatCount) + source.suffix;
}
function plainLines(row: NonNullable<ReturnType<typeof prepareFileToolCall>>) {
  return row.view.lines.filter(line => line.kind !== 'gap');
}

test('captured AFT Read catalogue is paired, immutable and carries both baseline identities', () => {
  assert.deepEqual(catalogue.baseline, { aft: '0.77.0', pi: '1.10.0' });
  assert.deepEqual(catalogue.byMode, { default: 23, hashline: 23 });
  for (const id of ['full', 'span', 'offset', 'digit-boundary', 'special', 'empty', 'blank', 'trailing-blank', 'crlf', 'window', 'past-eof', 'many', 'cap', 'capstart', 'large', 'literal-suffix', 'literal-output-tail', 'negative-literal-truncated', 'directory', 'bad-range', 'empty-range', 'beyond-eof', 'scan-before-range']) {
    assert.ok(catalogue.contracts.has(`D-${id}`) && catalogue.contracts.has(`H-${id}`), `missing paired ${id}`);
    const stock = contract(`D-${id}`), hashline = contract(`H-${id}`);
    assert.equal(stock.family, hashline.family, id);
    assert.deepEqual(stock.seed, hashline.seed, id);
    assert.deepEqual(Object.fromEntries(Object.entries(stock.args).filter(([key]) => key !== 'path')),
      Object.fromEntries(Object.entries(hashline.args).filter(([key]) => key !== 'path')), id);
  }
  assert.equal(contract('D-bad-range').error, 'startLine must be between 1 and 9007199254740991');
  assert.equal(contract('H-bad-range').error, contract('D-bad-range').error);

  const cap = contract('H-cap').result!.details!;
  assert.equal(cap.scan_gap, 'line or response scan budget');
  assert.equal(cap.start_line, 100); assert.equal(cap.end_line, 179); assert.equal(cap.lines_read, 80);
  assert.equal(cap.truncated, true); assert.equal(cap.complete, false);
  const capStart = contract('H-capstart').result!.details!;
  assert.equal(capStart.scan_gap, undefined); assert.equal(capStart.read_output_tail, undefined);
  assert.equal(capStart.start_line, 1); assert.equal(capStart.end_line, 80); assert.equal(capStart.lines_read, 80);
  assert.equal(capStart.truncated, true); assert.equal(capStart.complete, false);
  assert.match(String(capStart.content), /output truncated at 50KB[\s\S]*lines 81-2000 are not addressable/u);
  const large = contract('H-large').result!.details!;
  assert.deepEqual([large.start_line, large.end_line, large.lines_read, large.total_lines], [1, 1, 1, 1]);
  assert.equal(large.truncated, true); assert.equal(large.complete, false); assert.equal(large.byte_size, 300000);
  assert.ok(String(large.content).endsWith('... (truncated)\n'), 'the returned inline suffix is followed by a display LF');
  const page = contract('H-many').result!.details!;
  assert.equal(page.truncated, true);
  assert.equal(page.scan_gap, undefined);
  assert.equal(page.read_output_tail, undefined);
  assert.equal(page.read_output_frozen, true);
  assert.equal(page.lines_read, 1898);
  assert.equal(contract('D-many').result!.details!.lines_read, 2000);
  assert.equal(contract('H-negative-literal-truncated').result!.details!.complete, true);
});
test('real read errors and directory listings preserve the captured Pi result boundary', () => {
  const beyondError = 'invalid_range: startLine 4 is past the end of the file (3 lines); no lines selected. Use a start line between 1 and 3.';
  for (const id of ['D-bad-range', 'H-bad-range']) {
    const input = fixture(contract(id));
    assert.equal(input.result.isError, true, id);
    assert.equal(fileToolReaderFixture(input).limitation, undefined, id);
  }
  for (const id of ['D-beyond-eof', 'H-beyond-eof']) {
    const row = contract(id), input = fixture(row);
    assert.equal(row.error, beyondError, id);
    assert.equal(input.result.isError, true, id);
    assert.equal(fileToolReaderFixture(input).limitation, undefined, id);
  }
  for (const id of ['D-directory', 'H-directory']) {
    const input = fixture(contract(id)), card = prepareFileToolCall(input)!;
    assert.deepEqual(card.sources, [{ side: 'next', text: 'entry.txt', rows: [0] }], id);
    assert.deepEqual(plainLines(card).map(line => [line.logical, line.next]), [['entry.txt', 1]], id);
    assert.equal(fileToolReaderFixture(input).limitation, undefined, id);
  }
});

test('captured and synthetic legacy scan-before-range results retain Default and Hashline warning evidence', async t => {
  const inputs = [
    fixture(contract('D-scan-before-range')),
    fixture(contract('H-scan-before-range')),
    syntheticFixture('D-scan-before-range-legacy'),
  ];
  for (const input of inputs) await t.test(String(input.args.path), () => {
    const reader = fileToolReaderFixture(input), saved = input.result!.content[0]!.text!;
    assert.equal(reader.limitation?.status, '[read output truncated: line or scan limit reached]', String(input.args.path));
    assert.equal(reader.limitation?.noBody, true, String(input.args.path));
    const details = Reflect.get(input.result, 'details');
    assert.ok(details && typeof details === 'object', String(input.args.path));
    assert.equal(saved, Reflect.get(details, 'content'), String(input.args.path));
  });
});

test('real paired full, ranged, special-path and newline reads decode only returned source rows', () => {
  const full = '#!/usr/bin/env node\nconst value = 1;\n  foo();\n\tbar();\n\n5: inner\n雪と emoji 👩‍💻\n// end';
  for (const id of ['D-full', 'H-full']) {
    const row = contract(id), card = prepareFileToolCall(fixture(row))!;
    assert.equal(card.sources[0]!.text, full);
    assert.deepEqual(plainLines(card).map(line => line.next), [1, 2, 3, 4, 5, 6, 7, 8]);
  }
  for (const id of ['D-span', 'H-span']) {
    const card = prepareFileToolCall(fixture(contract(id)))!;
    assert.equal(card.sources[0]!.text, '  foo();\n\tbar();\n');
    assert.deepEqual(plainLines(card).map(line => line.next), [3, 4, 5]);
  }
  for (const id of ['D-offset', 'H-offset']) {
    const card = prepareFileToolCall(fixture(contract(id)))!;
    assert.equal(card.sources[0]!.text, '  foo();\n\tbar();');
    assert.deepEqual(plainLines(card).map(line => line.next), [3, 4]);
  }
  for (const id of ['D-digit-boundary', 'H-digit-boundary']) {
    const card = prepareFileToolCall(fixture(contract(id)))!;
    assert.equal(card.sources[0]!.text, 'row 9\nrow 10');
    assert.deepEqual(plainLines(card).map(line => line.next), [9, 10]);
  }
  for (const id of ['D-special', 'H-special']) {
    const card = prepareFileToolCall(fixture(contract(id)))!;
    assert.ok(card.path.endsWith('relative/a #1].ts'));
    assert.equal(card.sources[0]!.text, '[literal #1]\nlines 1–5 are not addressable\n(Showing lines 1-2 of 3. Use startLine/endLine to read other sections.)\n... (truncated)');
    assert.deepEqual(plainLines(card).map(line => line.next), [1, 2, 3, 4]);
    assert.equal(fileToolReaderFixture(fixture(contract(id))).limitation, undefined,
      'literal lookalike words in complete source are not truncation evidence');
  }
  for (const id of ['D-window', 'H-window', 'D-past-eof', 'H-past-eof']) {
    const row = contract(id), card = prepareFileToolCall(fixture(row))!;
    const start = row.id.endsWith('past-eof') ? 18 : 4;
    const end = row.id.endsWith('past-eof') ? 20 : 6;
    assert.equal(card.sources[0]!.text, Array.from({ length: end - start + 1 }, (_, index) => `row ${start + index}`).join('\n'));
    assert.deepEqual(plainLines(card).map(line => line.next), Array.from({ length: end - start + 1 }, (_, index) => start + index));
    assert.equal(fileToolReaderFixture(fixture(row)).limitation, undefined);
  }
  for (const id of ['D-crlf', 'H-crlf']) {
    const card = prepareFileToolCall(fixture(contract(id)))!;
    assert.equal(card.sources[0]!.text, '#!/usr/bin/env node\nconst crlf = true;\n  indented();');
    assert.deepEqual(plainLines(card).map(line => line.next), [1, 2, 3]);
  }
  assert.equal(sourceText(contract('H-full')), `${full}\n`);
});

test('partial persisted metadata blocks fall back literally in both modes', async t => {
  for (const id of ['D-span', 'H-span']) {
    for (const boundary of ['no-terminator', 'LF'] as const) await t.test(`${id} ${boundary}`, () => {
      const row = structuredClone(contract(id)), result = row.result!, details = row.result!.details!;
      const saved = result.content[0]!.text!, next = saved.indexOf('4:');
      assert.ok(next > 0, `${id}: saved row 4 exists`);
      assert.equal(saved[next - 1], '\n', `${id}: fixture boundary is LF`);
      const end = next - Number(boundary === 'no-terminator'), metadata = saved.slice(0, end);
      details.content = metadata;
      assert.equal(metadata.endsWith('\n'), boundary === 'LF', `${id}: metadata has the requested boundary form`);
      const input = fixture(row), card = prepareFileToolCall(input)!;
      assert.equal(input.result!.content[0]!.text, saved, `${id}: saved result is unchanged`);
      assert.equal(input.result!.details!.text, saved, `${id}: only details.content was cut`);
      assert.equal(card.sources[0]!.text, saved, `${id}: every saved numbered row remains literal`);
    });
  }
});
test('empty ranged reads stay distinct from blank rows and real errors', async t => {
  for (const id of ['D-empty', 'H-empty', 'D-empty-range', 'H-empty-range']) await t.test(id, () => {
    const row = contract(id), card = prepareFileToolCall(fixture(row))!;
    assert.equal(card.sources.length, 0, `${id}: no source body`);
    assert.equal(plainLines(card).length, 0, `${id}: no phantom row`);
    assert.equal(fileToolReaderFixture(fixture(row)).limitation, undefined, id);
  });
  for (const id of ['D-blank', 'H-blank']) await t.test(id, () => {
    const card = prepareFileToolCall(fixture(contract(id)))!;
    assert.deepEqual(card.sources, [{ side: 'next', text: '', rows: [0] }], id);
    assert.deepEqual(plainLines(card).map(line => [line.logical, line.next]), [['', 1]], id);
  });
  const hashlineEmptyRange = contract('H-empty-range').result!.details!;
  assert.equal(hashlineEmptyRange.hashline_tag, undefined);
  assert.equal(hashlineEmptyRange.hashline_tag_unavailable_reason, 'requested range is empty');
});

test('real trailing blank and literal truncation-like source stay distinct', () => {
  for (const id of ['D-trailing-blank', 'H-trailing-blank']) {
    const card = prepareFileToolCall(fixture(contract(id)))!;
    assert.equal(card.sources[0]!.text, 'first\nsecond\n');
    assert.deepEqual(plainLines(card).map(line => [line.logical, line.next]), [['first', 1], ['second', 2], ['', 3]]);
  }
  for (const id of ['D-literal-suffix', 'H-literal-suffix', 'D-literal-output-tail', 'H-literal-output-tail']) {
    const row = contract(id), card = prepareFileToolCall(fixture(row))!;
    assert.equal(card.sources[0]!.text, sourceText(row).replace(/\n$/u, ''));
    assert.equal(fileToolReaderFixture(fixture(row)).limitation, undefined);
  }
  for (const id of ['D-negative-literal-truncated', 'H-negative-literal-truncated']) {
    const row = contract(id), card = prepareFileToolCall(fixture(row))!;
    assert.equal(card.sources[0]!.text, sourceText(row));
    assert.equal(fileToolReaderFixture(fixture(row)).limitation, undefined);
  }
});

const limitedReadCases = [
  ['D-capstart', 1, 100], ['D-cap', 100, 99], ['D-large', 1, 1], ['D-many', 1, 1998],
  ['H-capstart', 1, 80], ['H-cap', 100, 80], ['H-large', 1, 1], ['H-many', 1, 1898],
] as const;

test('bare AFT reader construction does not scan saved numbered rows or count the full envelope in bytes', async t => {
  for (const [id, , count] of limitedReadCases) await t.test(id, sub => {
    const row = contract(id), input = fixture(row), envelope = String(row.result!.details!.content);
    const saved = row.result!.content[0]!.text!;
    const returned = envelope.split(/\r\n|\r|\n/u).filter(value => /^ *\d+:/u.test(value));
    assert.equal(returned.length, id === 'D-many' ? 2000 : count, `${id}: captured metadata extent`);

    const watchedRows = new Set(returned), watchedBodies = new Set([envelope, saved]);
    let rowChecks = 0, envelopeByteCalls = 0;
    const exec = RegExp.prototype.exec, byteLength = Buffer.byteLength;
    sub.mock.method(RegExp.prototype, 'exec', function(this: RegExp, value: string) {
      if (watchedRows.has(value)) rowChecks++;
      return exec.call(this, value);
    });
    sub.mock.method(Buffer, 'byteLength', function(value: Parameters<typeof byteLength>[0], encoding?: BufferEncoding) {
      if (typeof value === 'string' && watchedBodies.has(value)) envelopeByteCalls++;
      return byteLength(value, encoding);
    });
    fileToolReaderFixture(input);
    const construction = { rowChecks, envelopeByteCalls };
    rowChecks = 0; envelopeByteCalls = 0;
    /^ *\d+:/u.exec(returned[0]!); Buffer.byteLength(envelope);
    assert.deepEqual({ rowChecks, envelopeByteCalls }, { rowChecks: 1, envelopeByteCalls: 1 }, 'real primitive controls');
    sub.diagnostic(`${id} bare reader work: ${JSON.stringify(construction)}`);
    assert.deepEqual(construction, { rowChecks: 0, envelopeByteCalls: 0 }, 'bare construction has no body funding');
  });
});

test('prepared AFT limit cases preserve the visible source extent and unnumbered notices', async t => {
  for (const [id, first, count] of limitedReadCases) await t.test(id, () => {
    const card = prepareFileToolCall(fixture(contract(id)))!;
    const clipped = id.endsWith('large'), many = id.endsWith('many');
    const line = clipped ? `${'x'.repeat(2000)}... (truncated)` : many ? 'row' : `  ${'c'.repeat(500)}`;
    const numbers = Array.from({ length: count }, (_, i) => first + i);
    const lines = plainLines(card);
    assert.deepEqual(lines.flatMap(row => row.next === undefined ? [] : [row.next]), numbers);
    assert.equal(card.sources.map(source => source.text).join('\n') === Array(count).fill(line).join('\n'), true,
      'highlighting sees only the source and retains the exact returned inline suffix');

    const notices = lines.filter(row => row.next === undefined && row.logical !== '').map(row => row.logical);
    if (id === 'H-capstart') assert.deepEqual(notices, [
      '... (output truncated at 50KB, use start_line/end_line to read sections; lines 81-2000 are not addressable)',
      '(Showing lines 1-80 of 3000. Use startLine/endLine or offset/limit to read other sections.)',
    ]);
    if (id === 'H-cap') assert.deepEqual(notices, [
      '... (output truncated at 50KB, use start_line/end_line to read sections; lines 180-2000 are not addressable)',
    ]);
    if (id === 'D-many') assert.deepEqual(notices, [
      '(Showing lines 1-1998 of 12000. Use startLine/endLine or offset/limit to read other sections.)',
    ]);
    if (id === 'H-many') assert.deepEqual(notices, [
      '... (output cut at 2,000 lines, use start_line/end_line to read sections; lines 1899-2000 are not addressable)',
      '(Showing lines 1-1898 of 12000. Use startLine/endLine or offset/limit to read other sections.)',
    ]);
  });
});

test('a shortened Default page needs a complete matching prefix, consecutive data and its own footer', () => {
  // A final text cut can leave the underlying read complete, including its nominal last row.
  const source = '8: first\n9: 9: inner\n', content = `${source}10: hidden\n11: hidden too\n`;
  const footer = '(Showing lines 8-9 of 11. Use startLine/endLine or offset/limit to read other sections.)';
  const saved = `${source}\n${footer}\nReminder`;
  function decode(text: string, raw = content) {
    const details = { success: true, complete: true, truncated: false, start_line: 8, end_line: 11,
      lines_read: 4, total_lines: 11, content: raw, read_output_tail: null, text };
    const result = { content: [{ type: 'text', text }], details, structuredContent: 'not the display' };
    return prepareFileToolCall({ toolName: 'read', args: { path: 'a.ts', offset: 8 }, result })!;
  }
  const card = decode(saved);
  assert.deepEqual(plainLines(card).map(row => [row.next, row.logical]), [
    [8, 'first'], [9, '9: inner'], [undefined, ''], [undefined, footer], [undefined, 'Reminder'],
  ]);
  assert.equal(card.sources[0]!.text, 'first\n9: inner');
  for (const [text, raw] of [
    [saved.replace('first', 'other'), content], [saved.replace('inner', 'inne'), content],
    [saved.replace('8-9', '7-9'), content], [saved.replace('8-9', '8-10'), content],
    [saved.replace('of 11', 'of 12'), content], [saved.replace(footer, ''), content],
    [saved, content.replace('10:', '12:')], [saved, content.replace('11: hidden too\n', '')],
    [saved, content + '12: extra\n'], [`${saved}\n10: extra`, content],
    [saved.replace('inner\n', 'inner\ninterruption\n'), content.replace('inner\n', 'inner\ninterruption\n')],
  ] as const) {
    const literal = decode(text, raw);
    assert.equal(literal.sources[0]!.text, text, 'a contradictory page must remain entirely literal');
  }
});

test('synthetic Hashline controls keep corrupt or conflicting producer fields untrusted', () => {
  const synthetic = (id: string) => {
    const row = catalogue.synthetic.get(id);
    assert.ok(row, `missing synthetic ${id}`);
    return { toolName: 'read', args: row.args, isPartial: false, result: row.result };
  };
  const header = prepareFileToolCall(synthetic('H-literal-hashline-header'))!;
  assert.deepEqual(header.sources, [{ side: 'next', text: ' [/project/literal-header.ts#1a2b]', rows: [0] }]);
  assert.deepEqual(plainLines(header).map(line => line.next), [1]);
  const conflicting = prepareFileToolCall(synthetic('H-conflicting-structured-content'))!;
  assert.equal(conflicting.sources[0]!.text, ' actual source');
  for (const id of ['H-missing-count', 'H-inconsistent-count', 'H-malformed-numbered-middle', 'H-extra-numbered-row']) {
    const input = synthetic(id), saved = input.result.content[0]!.text!;
    const card = prepareFileToolCall(input)!;
    assert.equal(card.sources[0]!.text, saved, `${id}: malformed metadata remains literal without partial stripping`);
  }
  for (const id of ['H-multibyte-no-byte-evidence', 'H-output-marker-wrong-range']) {
    assert.equal(fileToolReaderFixture(synthetic(id)).limitation, undefined, `${id}: incomplete byte or range evidence`);
  }
  const appended = prepareFileToolCall(synthetic('H-appended-notice'))!;
  assert.deepEqual(appended.sources, [{ side: 'next', text: ' first', rows: [0] }]);
  assert.deepEqual(plainLines(appended).map(line => [line.logical, line.next]), [
    [' first', 1], ['(Showing lines 1-1 of 1. Use startLine/endLine or offset/limit to read other sections.)', undefined],
  ]);
});
test('synthetic AFT read evidence rejects malformed headers, totals, empty proof, output tails and numbered rows', async t => {
  const synthetic = (id: string) => {
    const row = catalogue.synthetic.get(id);
    assert.ok(row, `missing synthetic ${id}`);
    return { toolName: 'read', args: row.args, isPartial: false, result: row.result };
  };
  for (const id of ['H-leading-space-numbered-prefix', 'H-multiline-header', 'H-inconsistent-total',
    'H-empty-missing-truncated', 'H-empty-truncated-string', 'D-extra-numbered-no-space']) await t.test(id, () => {
    const input = synthetic(id), saved = input.result.content[0]!.text!;
    const card = prepareFileToolCall(input)!;
    const source = card.sources.map(source => source.text).join('\n');
    assert.equal(source, saved, `${id}: reject partial or malformed decoding`);
  });
  await t.test('malformed default fallback retains the requested offset', () => {
    const card = prepareFileToolCall(synthetic('D-extra-numbered-no-space'))!;
    assert.deepEqual(plainLines(card).map(line => line.next), [17, 18],
      'literal result rows use the saved request offset instead of numbering from one');
  });
  await t.test('default output tail remains a neutral Hashline notice', () => {
    const tailCard = prepareFileToolCall(synthetic('H-default-output-tail'))!;
    assert.equal(tailCard.sources[0]!.text, 'x');
    assert.ok(plainLines(tailCard).some(line => line.next === undefined && line.logical ===
      '... (output truncated at 50KB, use start_line/end_line to read sections)'), 'keep unproven marker as neutral text');
  });
  for (const id of ['H-warning-wrong-numbered-row', 'H-large-extra-numbered-row', 'H-large-padded-continuation',
    'D-scan-wrong-numbered-row', 'H-scan-wrong-numbered-row']) await t.test(id, () => {
    const input = synthetic(id), saved = input.result.content[0]!.text!;
    assert.equal(prepareFileToolCall(input)!.sources[0]!.text, saved, `${id}: preserve literal saved text`);
  });
  await t.test('padded continuation after a complete Hashline range preserves every row literally', () => {
    const row = structuredClone(contract('H-span')), saved = row.result!.content[0]!;
    saved.text += ' 6: extra';
    const card = prepareFileToolCall(fixture(row))!;
    assert.equal(card.sources[0]!.text, saved.text);
  });
});
