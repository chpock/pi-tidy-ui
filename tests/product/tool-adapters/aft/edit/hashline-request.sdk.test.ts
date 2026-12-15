import '../../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { captures } from '../../../../fixtures/tool-adapters/aft/edit/inputs.ts';
import test from 'node:test';
import { ToolExecutionComponent, type ToolRenderers } from '@earendil-works/pi-coding-agent';
import { Text, visibleWidth } from '@earendil-works/pi-tui';
import { initTheme } from '../../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
import { installTidyUi, plain, Root, spinnerFrames } from '../../../../fixtures/contracts/sdk-contract-support.ts';

initTheme('dark', false);
const renderers: ToolRenderers = {
  renderCall: () => new Text('NATIVE_CALL', 0, 0),
  renderResult: () => new Text('NATIVE_RESULT', 0, 0),
};
const failure = { content: [{ type: 'text', text: 'FAILURE_BODY' }], isError: true };
const muted = '\x1b[36m', error = '\x1b[31m';
const theme = { fg: (role: string, text: string) =>
  (role === 'muted' ? muted : role === 'error' ? error : '\x1b[37m') + text + '\x1b[0m' };

function call(root: Root, id: string, args: Record<string, unknown>, cwd = '/project') {
  const tool = new ToolExecutionComponent('edit', id, args, undefined, renderers, root as never, cwd);
  root.addChild(tool);
  return tool;
}

function request(patch: string, check: (tool: ToolExecutionComponent, builds: () => number) => void, cwd = '/project', padding = 1) {
  const root = new Root();
  const args = Object.freeze({ patch });
  const tool = call(root, 'request', args, cwd);
  const controller = installTidyUi(root, () => theme, { outputPad: () => padding });
  // Counts ordinary cache insertions, not parsing, prefix comparison or unpublished wrapping work.
  try { check(tool, () => controller.cacheStats().ordinary.builds); }
  finally { controller.restore(); }
}

function row(tool: ToolExecutionComponent, width = 140) {
  const rows = tool.render(width).map(plain);
  assert.equal(rows.length, 1, `one logical label at sufficient width: ${rows[0]?.slice(0, 60)}`);
  return rows[0]!.trim();
}

const edit = (path: string) => `[${path}#1234]\nPUT 1:\n+replacement`;
const list = (paths: string[]) => paths.map(edit).join('\n');
const pair = list(['a.ts', 'b.ts']);
const lateMove = `${pair}\n[a.ts#1234]\nMV c.ts`;

const examples = [
  ['L01 HW2 empty', '', '…'],
  ['L01 HP2 one', edit('src/a.ts'), 'src/a.ts'],
  ['L01 HR1 removal', '[old.ts#FFff]\nREM', 'old.ts'],
  ['L01 HG1 two', pair, 'a.ts, b.ts'],
  ['L01 SET-EEEEEEEEEEEE', list('abcdefghijkl'.split('')), 'a, b, c, d, e, f, g, h, i, j, k, l'],
  ['L03 HL14 first occurrence', list(['b.ts', 'a.ts']), 'b.ts, a.ts'],
  ['L03 HS9 interleaved repeat', `${pair}\n[a.ts#1234]\nCUT 2`, 'a.ts, b.ts'],
  ['L03 L06 HW12 group by display name, not raw spelling or basename',
    list(['src/./a.ts', 'b.ts', 'src/sub/../a.ts', '/project/src/a.ts', 'src/.a.ts', 'other/a.ts']),
    'src/a.ts, b.ts, src/.a.ts, other/a.ts'],
  ['L03 L06 HW12 different names cleaned to one label', list(['a  b.txt', 'a b.txt']), '"a b.txt"'],
  ['L03 L04 HW12 first move belongs to the original display slot',
    `${pair}\n[/project/a.ts#1234]\nMV first\n[./a.ts#1234]\nMV second`, 'a.ts → first, b.ts'],
  ['L03 L04 HW12 equal destinations do not merge distinct sources',
    '[a#1234]\nMV out\n[b#1234]\nMV /project/out', 'a → out, b → out'],
  ['L04 HM1 bare destination', '[a.ts#1234]\nMV b.ts', 'a.ts → b.ts'],
  ['L04 quoted destination', '[a.ts#1234]\nMV "b.ts"\n', 'a.ts → b.ts'],
  ['L04 L06 single-quoted spaced destination', "[a.txt#1234]\nMV 'a b'", 'a.txt → "a b"'],
  ['L04 L06 spaced destination uses ordinary whitespace cleanup', '[a.txt#1234]\nMV first  last.txt', 'a.txt → "first last.txt"'],
  ['L04 HTX17 repeated source', lateMove, 'a.ts → c.ts, b.ts'],
  ['L04 two moves', '[a#ABCD]\nMV b\n[c#AAAA]\nMV d', 'a → b, c → d'],
  ['L05 HS8 HI24 wrapper CRLF', '*** Begin Patch\r\n[a.ts#1234]\r\nCUT 1\r\n*** End Patch\r\n', 'a.ts'],
  ['L05 HW28 body imitates syntax', '[a#1234]\nPUT 1:\n+[f#FFFF]\n+MV fake.ts\n+--- old\n++++ new', 'a'],
  ['L06 HW21 comma and space', list(['foo,bar.ts', 'some file.ts', 'baz.ts']), '"foo,bar.ts", "some file.ts", baz.ts'],
  ['L06 HW22 HW23 Unicode and brackets', list(['код.ts', '[id].ts']), 'код.ts, "[id].ts"'],
  ['L06 render cwd on both sides', '[/project/src/a.ts#abcd]\nMV /project/lib/b.ts', 'src/a.ts → lib/b.ts'],
  ['L06 sanitized path', edit('src/a\x1b[4m.ts'), 'src/a.ts'],
  ['L06 blank normalized source is not a name', edit('/project/\u200b \u200b'), '…'],
  ['L04 L06 blank normalized destination is not a name', '[a.ts#1234]\nMV /project/\u200b \u200b', 'a.ts → …'],
] as const;
for (const [name, patch, expected] of examples) test(name, () => request(patch, tool => {
  tool.setArgsComplete();
  assert.doesNotMatch(tool.render(140).join(''), /\x1b\[4m/);
  assert.equal(row(tool, 480), `← edit ${expected}`);
}));

for (const { id, patch, label, error: reason } of captures.cases) {
  test(`P01 capture ${id} expansion adds only the waiting message`, () => request(patch, tool => {
    tool.setArgsComplete();
    const summary = tool.render(600).map(plain);
    tool.setExpanded(true);
    const expanded = tool.render(600).map(plain);
    assert.deepEqual(expanded.slice(0, summary.length), summary);
    assert.deepEqual(expanded.slice(summary.length).map(line => line.trim()), ['Waiting for file content.']);
  }, captures.cwd));

  for (const failed of reason === undefined ? [false] : [false, true]) {
    test(`${failed ? 'L07' : 'L01'} capture ${id} ${failed ? 'failure' : 'request'}`, () => request(patch, tool => {
      tool.setArgsComplete();
      if (failed) tool.updateResult({ content: [{ type: 'text', text: reason! }], isError: true });
      const painted = tool.render(600);
      const actual = painted.map(plain).join('\n').trim();
      assert.ok(actual === `← edit ${label}`, `expected ${label}; got ${actual.slice(0, 70)}`);
      if (failed) assertFailureColor(painted);
    }, captures.cwd));
  }
}

// Exercise every transition independently so one failing early frame cannot mask later frames.
const stream = [
  ['[a.t', 'a.t', 'a.t'],
  ['s#', 'a.ts', 'a.ts'],
  ['1234]\nPUT 1:\n+[f#FFFF]\n[b.ts#5678]\nCUT 5', 'a.ts, b.ts', ''],
  ['\n[a.ts', 'a.ts, b.ts, a.ts', 'a.ts'],
  ['#1234]', 'a.ts, b.ts, a.ts', 'a.ts'],
  ['\nMV c', 'a.ts → c, b.ts', 'c'],
  ['.ts', 'a.ts → c.ts, b.ts', 'c.ts'],
] as const;
for (const [i, [, expected, mutedName]] of stream.entries()) {
  test(`L02 L03 L04 QH frame ${i + 1}`, () => request('', tool => {
    let patch = '';
    for (const [fragment] of stream.slice(0, i + 1)) {
      tool.render(140);
      patch += fragment;
      tool.updateArgs({ patch });
    }
    const painted = tool.render(140).join('');
    assert.equal(plain(painted).trim(), `← edit ${expected}`);
    if (mutedName) {
      const solid = plain(painted).lastIndexOf(mutedName);
      assert.ok(solid >= 0);
      const before = painted.split(/(\x1b\[[0-9;]*m)/).filter(Boolean);
      let offset = 0, color = '';
      for (const span of before) {
        if (span.startsWith('\x1b')) { color = span; continue; }
        if (offset < solid + mutedName.length && offset + span.length > solid) assert.equal(color, muted);
        offset += span.length;
      }
    }
  }));
}

test('L02 L04 completion, not a partial path, permits cwd shortening', () => request('[/project/a', tool => {
  const frames = [row(tool)];
  tool.updateArgs({ patch: '[/project/a#' }); frames.push(row(tool));
  tool.updateArgs({ patch: '[/project/a#1234]\nMV /project/b' }); frames.push(row(tool));
  tool.setArgsComplete(); frames.push(row(tool));
  assert.deepEqual(frames, ['← edit /project/a', '← edit /project/a', '← edit a → /project/b', '← edit a → b']);
}));

test('L04 newline finishes a move before argument completion', () => request('[a#1234]\nMV /project/b', tool => {
  tool.render(140);
  tool.updateArgs({ patch: '[a#1234]\nMV /project/b\n' });
  assert.equal(row(tool), '← edit a → b');
}));

for (const [id, start, end] of [['HI9', 'a', ' b'], ['HI10', '"a', ' b"']] as const) {
  test(`L04 L06 ${id} spaced move stays in the source slot at line end`, () => {
    const prefix = `[a.txt#1234]\nMV ${start}`;
    request(prefix, tool => {
      tool.render(140);
      const line = `${prefix}${end}\n`;
      tool.updateArgs({ patch: line });
      const completed = row(tool);
      tool.updateArgs({ patch: line + edit('next.txt') });
      assert.deepEqual([completed, row(tool)], ['← edit a.txt → "a b"', '← edit a.txt → "a b", next.txt']);
    });
  });
}

test('L04 HI11 later moves stay hidden while streaming and do not hide the next source', () => {
  const first = '[a.txt#1234]\nMV x\n';
  request(first, tool => {
    const frames = [row(tool)];
    let patch = first;
    for (const chunk of ['MV y', '.txt\nMV z\n', '[b.txt#5678]\nMV c.txt']) {
      patch += chunk;
      tool.updateArgs({ patch });
      frames.push(row(tool));
    }
    tool.setArgsComplete();
    assert.deepEqual([...frames, row(tool)], [
      '← edit a.txt → x', '← edit a.txt → x', '← edit a.txt → x',
      '← edit a.txt → x, b.txt → c.txt', '← edit a.txt → x, b.txt → c.txt',
    ]);
  });
});

test('L03 L04 HI11 first move survives interleaved repeated sections per source', () => {
  const patch = `${pair}\n[a.ts#1234]\nMV first name\n[b.ts#1234]\nMV second\n[a.ts#1234]\nMV y\n[b.ts#1234]\nMV z`;
  request(patch, tool => {
    tool.setArgsComplete();
    assert.equal(row(tool, 300), '← edit a.ts → "first name", b.ts → second');
  });
});

test('L04 L08 HI11 a replacement can change the first destination', () => {
  const original = '[a.txt#1234]\nMV x\nMV y';
  request(original, tool => {
    const before = row(tool);
    tool.updateArgs({ patch: '[a.txt#1234]\nMV z\nMV y' });
    tool.setArgsComplete();
    assert.deepEqual([before, row(tool)], ['← edit a.txt → x', '← edit a.txt → z']);
  });
});

test('L06 changed render cwd updates both paths without new arguments', () => request('[/project/a#1234]\nMV /project/b', tool => {
  tool.setArgsComplete();
  const initial = row(tool);
  Object.assign(tool, { getRenderContext: () => ({ cwd: '/elsewhere' }) });
  assert.deepEqual([initial, row(tool)], ['← edit a → b', '← edit /project/a → /project/b']);
}));

test('L02 L03 HW12 group an alias only after its header is complete', () => {
  const patch = `${edit('a.ts')}\n[/project/a.ts#1234]`;
  request(patch, tool => {
    const provisional = row(tool);
    tool.updateArgs({ patch: `${patch}\n` });
    assert.deepEqual([provisional, row(tool)], ['← edit a.ts, /project/a.ts', '← edit a.ts']);
  });
});

test('L03 L04 L06 HW12 changing render cwd splits and regroups names with their own moves', () => {
  request('[a.ts#1234]\nMV x\n[/project/a.ts#1234]\nMV y', tool => {
    tool.setArgsComplete();
    const frames = [row(tool)];
    for (const cwd of ['/elsewhere', '/project']) {
      Object.assign(tool, { getRenderContext: () => ({ cwd }) });
      frames.push(row(tool));
    }
    assert.deepEqual(frames, ['← edit a.ts → x', '← edit a.ts → x, /project/a.ts → y', '← edit a.ts → x']);
  });
});

test('L03 disambiguate a growing duplicate', () => request(edit('foo.ts'), tool => {
  tool.render(140);
  tool.updateArgs({ patch: `${edit('foo.ts')}\n[foo.ts` });
  tool.render(140);
  tool.updateArgs({ patch: `${edit('foo.ts')}\n[foo.ts.bak#` });
  assert.equal(row(tool), '← edit foo.ts, foo.ts.bak');
}));

test('L02 L08 last # hides the suffix until the next separator', () => request('[foo', tool => {
  const frames = [row(tool)];
  let patch = '[foo';
  for (const chunk of ['#', 'bar', '#', '1234', ']', '\n']) {
    patch += chunk;
    tool.updateArgs({ patch });
    frames.push(row(tool));
  }
  assert.deepEqual(frames, [
    '← edit foo', '← edit foo', '← edit foo', '← edit foo#bar',
    '← edit foo#bar', '← edit foo#bar', '← edit foo#bar',
  ]);
}));

test('L02 L03 L08 last # recovers a tag-like fragment and keeps a distinct source', () => {
  const prefix = `${edit('foo')}\n[foo#1234`;
  request(prefix, tool => {
    const duplicate = row(tool);
    tool.updateArgs({ patch: `${prefix}#part` });
    const second = row(tool);
    tool.updateArgs({ patch: `${prefix}#part#abc]\nPUT 1:\n+X\n[next` });
    assert.deepEqual([duplicate, second, row(tool)], [
      '← edit foo, foo', '← edit foo, foo#1234', '← edit foo, foo#1234#part, next',
    ]);
  });
});

test('L08 replacing a header discards the hidden suffix and its separator', () => request('[foo#bar', tool => {
  tool.render(140);
  tool.updateArgs({ patch: '[another' });
  const replaced = row(tool);
  tool.updateArgs({ patch: '[another#name#1234]' });
  tool.setArgsComplete();
  assert.deepEqual([replaced, row(tool)], ['← edit another', '← edit another#name']);
}));

for (const [event, ending] of [['LF', '\n'], ['CRLF', '\r\n'], ['final arguments', '']] as const) {
  for (const [name, start, provisional, completed] of [
    ['L02 shorten', '[/project/a', '/project/a', 'a'],
    ['L03 merge', `${pair}\n[a.ts`, 'a.ts, b.ts, a.ts', 'a.ts, b.ts'],
  ] as const) {
    test(`${name} only on ${event}`, () => request(start, tool => {
      const frames = [row(tool)];
      let patch = start;
      for (const chunk of ['#', '12', '34', ']']) {
        patch += chunk;
        tool.updateArgs({ patch });
        frames.push(row(tool));
      }
      if (ending) tool.updateArgs({ patch: patch + ending });
      else tool.setArgsComplete();
      const final = row(tool);
      assert.deepEqual(frames, Array<string>(5).fill(`← edit ${provisional}`));
      assert.equal(final, `← edit ${completed}`);
    }));
  }
  for (const [name, patch, provisional, completed] of [
    ['shorten', '[/project/file#part.txt#2543', '/project/file#part.txt', 'file#part.txt'],
    ['merge without a tag', `${pair}\n[/project/a.ts`, 'a.ts, b.ts, /project/a.ts', 'a.ts, b.ts'],
  ] as const) {
    test(`L02 L03 missing ]: ${name} on ${event}`, () => request(patch, tool => {
      const before = row(tool);
      if (ending) tool.updateArgs({ patch: patch + ending });
      else tool.setArgsComplete();
      assert.deepEqual([before, row(tool)], [`← edit ${provisional}`, `← edit ${completed}`]);
    }));
  }
}

test('L02 L05 L07 missing ]: retain both requested sources in the error label', () => {
  request('[a.txt#2543\nPUT 1:\n+X\n[b.txt#1234]\nPUT 2:\n+Y', tool => {
    tool.setArgsComplete();
    const before = row(tool);
    tool.updateResult(failure);
    assert.deepEqual([before, row(tool)], ['← edit a.txt, b.txt', '← edit a.txt, b.txt']);
    assertFailureColor(tool.render(140));
  });
});

test('L02 L04 L08 missing ]: split CRLF attaches the move and starts a fresh header', () => {
  const prefix = '[/project/a.txt#bad\r';
  request(prefix, tool => {
    tool.render(140);
    tool.updateArgs({ patch: `${prefix}\nMV x.txt\r\n[b.txt` });
    tool.setArgsComplete();
    assert.equal(row(tool), '← edit a.txt → x.txt, b.txt');
  });
});

test('L02 L08 growing header 200 → 210 then next source', () => {
  const path = '/project/'.padEnd(199, 'a');
  const longer = path + '0123456789';
  request(`[${path}`, tool => {
    const before = row(tool, 500);
    tool.updateArgs({ patch: `[${longer}` });
    const after = row(tool, 500);
    tool.updateArgs({ patch: `${edit(longer)}\n[/project/b` });
    const next = row(tool, 500);
    assert.deepEqual([before, after, next], [
      `← edit ${path}`, `← edit ${longer}`, `← edit ${longer.slice('/project/'.length)}, /project/b`,
    ]);
  });
});

for (const pad of [0, 1]) test(`L06 narrow comma wrap and resize, padding ${pad}`, () => {
  request(list(['alpha.ts', 'beta.ts', 'gamma.ts']), tool => {
    const width = 22 + 2 * pad;
    const rows = tool.render(width);
    assert.ok(rows.every(line => visibleWidth(line) <= width - pad));
    assert.deepEqual(rows.map(plain), [' '.repeat(pad) + '← edit alpha.ts,', ' '.repeat(pad + 2) + 'beta.ts, gamma.ts']);
    assert.equal(row(tool), '← edit alpha.ts, beta.ts, gamma.ts');
  }, '/project', pad);
});

test('L07 only execution spins; partial results retain the list', () => request(pair, tool => {
  tool.setArgsComplete();
  const pending = row(tool);
  tool.markExecutionStarted();
  const running = row(tool);
  tool.updateResult(failure, true);
  const interim = row(tool);
  assert.equal(pending[0], '←');
  for (const text of [running, interim]) {
    assert.ok(spinnerFrames.includes(text[0]!));
    assert.equal(text.slice(1), ' edit a.ts, b.ts');
  }
}));

for (const phase of ['streaming', 'running', 'interim'] as const) {
  test(`P01 L07 ${phase} keeps the live list above waiting text`, () => request('[a', tool => {
    tool.setExpanded(true);
    tool.render(140);
    tool.updateArgs({ patch: pair });
    if (phase !== 'streaming') {
      tool.setArgsComplete();
      tool.markExecutionStarted();
    }
    if (phase === 'interim') tool.updateResult({
      content: [{ type: 'text', text: 'interim text' }], details: { diff: '+1 interim change' }, isError: false,
    }, true);
    const [header, ...details] = tool.render(140).map(line => plain(line).trim());
    assert.deepEqual(details, ['Waiting for file content.']);
    const glyph = header?.[0] ?? '';
    assert.deepEqual([spinnerFrames.includes(glyph) ? 'spinner' : glyph, header?.slice(1)],
      [phase === 'streaming' ? '←' : 'spinner', ' edit a.ts, b.ts']);
  }));
}

test('P01 L07 ordinary edit control retains the spinner when expanded', () => {
  const root = new Root(), tool = call(root, 'ordinary', { path: 'a.ts' });
  const controller = installTidyUi(root, () => theme);
  try {
    tool.setArgsComplete();
    tool.markExecutionStarted();
    const compact = row(tool);
    tool.setExpanded(true);
    const expanded = tool.render(140).map(line => plain(line).trim());
    tool.setExpanded(false);
    const collapsed = row(tool);
    assert.deepEqual(expanded.slice(1), ['Waiting for file content.']);
    const headers = [compact, expanded[0]!, collapsed];
    assert.deepEqual(headers.map(text => text.slice(1)), Array(3).fill(' edit a.ts'));
    assert.deepEqual(headers.map(text => spinnerFrames.includes(text[0]!) ? 'spinner' : text[0]),
      ['spinner', 'spinner', 'spinner']);
  } finally { controller.restore(); }
});

test('P01 final error replaces waiting text with saved error details', () => request(pair, tool => {
  tool.setExpanded(true);
  tool.setArgsComplete();
  tool.markExecutionStarted();
  assert.match(tool.render(140).map(plain).join('\n'), /Waiting for file content\./);
  tool.updateResult(failure);
  const result = tool.render(140).map(plain).join('\n');
  assert.match(result, /FAILURE_BODY/);
  assert.equal(result.split('\n').find(line => line.includes('←'))?.trim(), '┃ ← Edit');
  assert.doesNotMatch(result, /Waiting for file content|Requested patch|replacement/);
}));

for (const restored of [false, true]) test(`L07 ${restored ? 'restored' : 'live'} error retains requested paths`, () => {
  const root = new Root(), tool = call(root, 'failed', { patch: lateMove });
  if (!restored) tool.setArgsComplete();
  if (restored) tool.updateResult(failure);
  const controller = installTidyUi(root, () => theme);
  try {
    if (!restored) { tool.markExecutionStarted(); tool.render(140); tool.updateResult(failure); }
    assert.equal(row(tool), '← edit a.ts → c.ts, b.ts');
  } finally { controller.restore(); }
});

test('L08 restored error completes the final destination without a live setter', () => {
  const root = new Root(), tool = call(root, 'history', { patch: '[a.ts#1234]\nMV /project/done.ts' });
  const controller = installTidyUi(root, () => theme);
  try {
    tool.updateResult(failure);
    assert.equal(row(tool), '← edit a.ts → done.ts');
    assertFailureColor(tool.render(140));
  } finally { controller.restore(); }
});

test('L06 unfinished names preserve graphemes but not terminal controls on wrap', () => {
  const glyph = 'e\u0301界';
  request(`[src/\x1b[4m${glyph.repeat(12)}`, tool => {
    const rows = tool.render(18);
    assert.ok(rows.length > 1 && rows.every(line => visibleWidth(line) <= 18));
    assert.doesNotMatch(rows.join(''), /\x1b\[4m/u);
    const text = rows.map(line => plain(line).trim());
    assert.ok(text.every(line => !line.startsWith('\u0301')));
    assert.equal(text.join('').replace(/^← edit\s*/u, ''), `src/${glyph.repeat(12)}`);
  });
});

test('L07 every failure row is red and hides error detail', () => request(lateMove, tool => {
  tool.setArgsComplete(); tool.updateResult(failure);
  const rows = tool.render(24);
  assert.ok(rows.length > 1);
  assertFailureColor(rows);
  assert.doesNotMatch(rows.map(plain).join(''), /FAILURE_BODY/);
}));

function assertFailureColor(rows: readonly string[]) {
  for (const line of rows) {
    assert.ok(line.includes(error));
    assert.equal(line.replace(/\x1b\[31m[^\x1b]*\x1b\[0m/g, '').trim(), '');
  }
}

for (const [kind, path] of [['shorter', 'b'], ['equal', 'bar.ts'], ['longer', 'bar-long.ts']] as const) {
  test(`L08 ${kind} replacement forgets foo.ts`, () => request(edit('foo.ts'), tool => {
    tool.render(140);
    tool.updateArgs({ patch: edit(path) });
    assert.equal(row(tool), `← edit ${path}`);
  }));
}

test('L08 two unfinished calls advance independently', () => {
  const root = new Root(), a = call(root, 'a', { patch: '[a' }), b = call(root, 'b', { patch: '[b' });
  const controller = installTidyUi(root, () => theme);
  try {
    root.render(140);
    b.updateArgs({ patch: edit('b.ts') }); root.render(140);
    a.updateArgs({ patch: edit('a.ts') });
    assert.deepEqual([row(a), row(b)], ['← edit a.ts', '← edit b.ts']);
  } finally { controller.restore(); }
});

test('L09 body-only 200 → 210 must not republish the layout; next target changes it', () => {
  const prefix = edit('a.ts').padEnd(200, 'x');
  request(prefix, (tool, builds) => {
    const before = row(tool, 500);
    const cold = builds();
    const longer = prefix + '0123456789';
    tool.updateArgs({ patch: longer }); const after = row(tool, 500);
    const extra = builds() - cold;
    tool.updateArgs({ patch: `${longer}\n[b.ts#` });
    const changed = row(tool, 500);
    assert.ok(cold > 0);
    assert.equal(extra, 0, 'unchanged target list must not cause another cache insertion');
    assert.deepEqual([before, after], ['← edit a.ts', '← edit a.ts']);
    assert.equal(changed, '← edit a.ts, b.ts');
  });
});

test('L09 warm and spinner-only frames avoid cache insertions', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  t.mock.method(performance, 'now', () => Date.now());
  request(pair, (tool, builds) => {
    tool.setArgsComplete(); tool.markExecutionStarted();
    const first = row(tool), cold = builds();
    assert.ok(cold > 0 && spinnerFrames.includes(first[0]!));
    assert.equal(row(tool), first);
    t.mock.timers.tick(100);
    const next = row(tool);
    assert.notEqual(next[0], first[0]);
    assert.equal(next.slice(1), first.slice(1));
    assert.equal(builds(), cold);
  });
});

for (const [name, prefix] of [
  ['bare', ''], ['indented', ' \r\n\t '], ['wrapped', '  *** Begin Patch  \r\n\n  '],
] as const) {
  test(`L11 ${name} prefix shows the source before arguments finish`, () => request('', tool => {
    tool.render(140);
    tool.updateArgs({ patch: `${prefix}[` });
    const opening = row(tool);
    tool.updateArgs({ patch: `${prefix}[src/a` });
    assert.deepEqual([opening, row(tool)], ['← edit …', '← edit src/a']);
  }));
}

const wrapper = '*** Begin Patch';
test('L11 wrapper stays provisional through every prefix, split CRLF and blank lines', () => {
  request(' \n', tool => {
    let patch = ' \n';
    const frames: string[] = [];
    for (const ch of `  ${wrapper}  \r\n\t\r\n  [`) {
      patch += ch;
      tool.updateArgs({ patch });
      frames.push(row(tool));
    }
    tool.updateArgs({ patch: `${patch}src/a` });
    assert.equal(row(tool), '← edit src/a');
    assert.deepEqual(frames, Array<string>(frames.length).fill('← edit …'));
  });
});

for (const patch of ['*', '*** Begin Pa', wrapper, `${wrapper}\n  \n`]) {
  test(`L11 wrapper ${JSON.stringify(patch)} keeps the placeholder through completion and failure`, () => {
    request(patch, tool => {
      const forming = row(tool);
      tool.setArgsComplete();
      const complete = row(tool);
      tool.updateResult(failure);
      assert.deepEqual([forming, complete, row(tool)], ['← edit …', '← edit …', '← edit …']);
      assertFailureColor(tool.render(140));
    });
  });
}

for (const [prefix, divergence, ordinary] of [
  ['*** ', 'S', '*** S'],
  ['*** Begin Pa', '\n', '*** Begin Pa '],
  [wrapper, 'X', '*** Begin PatchX'],
  [`${wrapper}\n`, '*', '*** Begin Patch *'],
] as const) {
  test(`L11 wrapper mismatch at ${JSON.stringify(ordinary)} restores ordinary display immediately`, () => {
    request(prefix, tool => {
      const before = row(tool);
      tool.updateArgs({ patch: prefix + divergence });
      assert.equal(row(tool), `← edit [patch="${ordinary}"]`);
      assert.equal(before, '← edit …');
    });
  });
}

test('L11 wrapper mismatch persists on append, not on replacement', () => {
  const foreign = `${wrapper}\n*** Update File: foo.ts`;
  request(foreign, tool => {
    const before = row(tool);
    tool.updateArgs({ patch: `${foreign}\n[wrong.ts#1234]` });
    const appended = row(tool);
    tool.updateArgs({ patch: `${wrapper}\n[right.ts` });
    assert.deepEqual([before, appended, row(tool)], [
      '← edit [patch="*** Begin Patch *** Update File: foo.ts"]',
      '← edit [patch="*** Begin Patch *** Update File: foo.ts [wrong.ts#1234]"]',
      '← edit right.ts',
    ]);
  });
});

test('L11 wrapper cannot override a later path argument', () => request('*** Begin Pa', tool => {
  const before = row(tool);
  tool.updateArgs({ patch: '*** Begin Pa', path: 'real.ts' });
  assert.deepEqual([before, row(tool)], ['← edit …', '← edit real.ts']);
}));

test('L11 wrapper with a foreign inner directive keeps the ordinary failed summary', () => {
  request(`${wrapper}\n*** Update File: foo.ts`, tool => {
    tool.setArgsComplete();
    tool.updateResult(failure);
    assert.equal(row(tool), '← edit [patch="*** Begin Patch *** Update File: foo.ts"]');
    assertFailureColor(tool.render(140));
  });
});

const candidate = '[a.ts#1234]';
for (const [name, extra, ordinary] of [
  ['path', { path: '/project/real.ts' }, '← edit real.ts'],
  ['empty path', { path: '' }, '← edit [path="", patch="[a.ts#1234]"]'],
  ['false flag', { preview: false }, '← edit [preview=false, patch="[a.ts#1234]"]'],
] as const) {
  test(`L11 late ${name} revokes hashline immediately and through failure`, () => request(candidate, tool => {
    const initial = row(tool);
    tool.updateArgs({ patch: candidate, ...extra });
    const changed = row(tool);
    tool.setArgsComplete();
    tool.updateResult(failure);
    assert.deepEqual([changed, row(tool)], [ordinary, ordinary]);
    assertFailureColor(tool.render(140));
    assert.equal(initial, '← edit a.ts');
  }));

  test(`L11 earlier ${name} prevents hashline when patch arrives`, () => {
    const root = new Root(), tool = call(root, 'mixed', extra);
    const controller = installTidyUi(root, () => theme);
    try {
      tool.render(140);
      tool.updateArgs({ ...extra, patch: candidate });
      assert.equal(row(tool), ordinary);
    } finally { controller.restore(); }
  });
}

test('L11 in-place addition revokes the label even with the same patch', () => {
  const args: Record<string, unknown> = { patch: candidate };
  const root = new Root(), tool = call(root, 'mutable', args);
  const controller = installTidyUi(root, () => theme);
  try {
    const before = row(tool);
    args.path = 'real.ts';
    tool.updateArgs(args);
    assert.deepEqual([before, row(tool)], ['← edit a.ts', '← edit real.ts']);
  } finally { controller.restore(); }
});

for (const event of ['invalidate', 'setArgsComplete', 'error', 'copy', 'extra field'] as const) {
  test(`L11 ${event} observes a mutation of the last argument object`, () => {
    const args: Record<string, unknown> = { patch: edit('before.ts') };
    const root = new Root(), tool = call(root, 'mutable', args);
    const controller = installTidyUi(root, () => theme);
    try {
      assert.equal(row(tool), '← edit before.ts');
      if (event === 'extra field') args.path = 'real.ts';
      else args.patch = edit('after_.ts');
      if (event === 'copy') tool.updateArgs({ ...args });
      else if (event === 'error') tool.updateResult(failure);
      else if (event === 'setArgsComplete') tool.setArgsComplete();
      else tool.invalidate();
      const expected = event === 'extra field' ? '← edit real.ts' : '← edit after_.ts';
      assert.equal(row(tool), expected);
      if (event !== 'error') tool.updateResult(failure);
      assert.equal(row(tool), expected);
    } finally { controller.restore(); }
  });
}

test('L11 L08 replacement can enter, leave and reenter hashline without stale names', () => {
  request('--- a/file', tool => {
    const frames = [row(tool)];
    for (const patch of ['[first', '--- a/file', '[next']) {
      tool.updateArgs({ patch });
      frames.push(row(tool));
    }
    assert.deepEqual(frames, ['← edit [patch="--- a/file"]', '← edit first', '← edit [patch="--- a/file"]', '← edit next']);
  });
});

test('L11 foreign prefix stays ordinary even with a later header and final failure', () => {
  request('--- a/file', tool => {
    tool.render(140);
    tool.updateArgs({ patch: '--- a/file\n[a.ts#1234]' });
    const ordinary = '← edit [patch="--- a/file [a.ts#1234]"]';
    const before = row(tool);
    tool.setArgsComplete();
    tool.updateResult(failure);
    assert.deepEqual([before, row(tool)], [ordinary, ordinary]);
    assertFailureColor(tool.render(140));
  });
});

test('L11 non-string replacement cancels a matching patch', () => request(candidate, tool => {
  const before = row(tool);
  tool.updateArgs({ patch: null });
  assert.deepEqual([before, row(tool)], ['← edit a.ts', '← edit [patch=null]']);
}));

test('L11 another tool name does not opt into hashline display', () => {
  const root = new Root();
  const tool = new ToolExecutionComponent('Edit', 'other', { patch: candidate }, undefined, renderers, root as never, '/project');
  root.addChild(tool);
  const controller = installTidyUi(root, () => theme);
  try { assert.equal(row(tool), '⚙ Edit [patch="[a.ts#1234]"]'); } finally { controller.restore(); }
});

test('L11 restored failure with an extra field keeps its ordinary summary', () => {
  const root = new Root(), tool = call(root, 'restored', { patch: candidate, preview: false });
  tool.updateResult(failure);
  const controller = installTidyUi(root, () => theme);
  try {
    assert.equal(row(tool), '← edit [preview=false, patch="[a.ts#1234]"]');
    assertFailureColor(tool.render(140));
  } finally { controller.restore(); }
});

test('L01 HW6 control: path wins over an extra patch field', () => {
  const root = new Root(), tool = call(root, 'default', { path: '/project/real.ts', patch: edit('ignore.ts') });
  const controller = installTidyUi(root, () => theme);
  try { assert.equal(row(tool), '← edit real.ts'); } finally { controller.restore(); }
});

test('L01 DF1 ordinary edit control preserves the path and hides edits', () => {
  const root = new Root(), tool = call(root, 'default', { path: 'DF1/a.txt', edits: [{ oldString: 'one', newString: 'ONE' }] });
  const controller = installTidyUi(root, () => theme);
  try { assert.equal(row(tool), '← edit DF1/a.txt'); } finally { controller.restore(); }
});

test('L07 control: complete path uses the normal muted role; incoming payload is unchanged', () => {
  const args = { patch: lateMove };
  const root = new Root(), tool = call(root, 'original', args);
  const control = call(root, 'ordinary', { path: 'ordinary.ts' });
  const controller = installTidyUi(root, () => theme);
  try {
    tool.setArgsComplete(); tool.render(24); tool.markExecutionStarted(); tool.render(140);
    tool.updateResult(failure); tool.render(140);
    assert.deepEqual(args, { patch: lateMove });
    assert.ok(control.render(140).some(line => line.includes(muted + ' ordinary.ts')));
  } finally { controller.restore(); }
});

const incomplete = '… [list incomplete]';

// At the safety boundary, check the full logical label without relying on terminal wrapping.
function limitCase(name: string, patch: string, expected: string, split?: number) {
  assert.ok(expected.length <= 8192, `${name}: the expected list must itself fit`);
  test(`L10 ${name}`, () => request(split === undefined ? patch : patch.slice(0, split), tool => {
    if (split !== undefined) {
      tool.render(8300);
      tool.updateArgs({ patch });
      assert.equal(row(tool, 8300) === `← edit ${expected}`, true, 'enforce the limit before completion');
    }
    tool.setArgsComplete();
    const actual = row(tool, 8300);
    const want = `← edit ${expected}`;
    assert.equal(actual === want, true,
      `expected ${want.length} units ending ${JSON.stringify(want.slice(-36))}; got ${actual.length}: ${JSON.stringify(actual.slice(0, 60))}`);
  }));
}

limitCase('HI11 ignored move does not consume a destination slot or path budget',
  `[a#1234]\nMV x\nMV ${'y'.repeat(4097)}\n[b#5678]\nMV z`, 'a → x, b → z');
limitCase('HI11 ignored move still counts towards the patch ceiling',
  '[a#1234]\nMV x\nMV '.padEnd(1_048_577, 'y'), `a → x ${incomplete}`);
limitCase('streamed header beyond the ceiling', `${edit('a.ts').padEnd(1_048_576, 'x')}\n[b.ts#1234]\nREM`, `a.ts ${incomplete}`, 600_000);
const moveSuffix = '\nMV destination.ts';
const moveAtLimit = (room: number) => pair.padEnd(1_048_576 - room, 'x') + moveSuffix;
limitCase('first move ending at the ceiling', moveAtLimit(moveSuffix.length), 'a.ts, b.ts → destination.ts');
limitCase('first move cut by the ceiling', moveAtLimit(6), `a.ts ${incomplete}`);
limitCase('streamed first move cut by the ceiling', moveAtLimit(6), `a.ts ${incomplete}`, 1_048_576);

test('L06 L10 a clipped move stays excluded when its source separates from an earlier move', () => {
  const patch = '[a.ts#1234]\nMV first.ts\n[/project/a.ts#1234]\nPUT 1:\n+x'.padEnd(1_048_570, 'x') + moveSuffix;
  request(patch, tool => {
    tool.setArgsComplete();
    const expected = `← edit a.ts → first.ts ${incomplete}`;
    assert.equal(row(tool), expected);
    Object.assign(tool, { getRenderContext: () => ({ cwd: '/elsewhere' }) });
    assert.equal(row(tool), expected);
    tool.updateResult(failure);
    assert.equal(row(tool), expected);
  });
});

test('L11 replacing the patch on the same object revokes earlier paths', () => {
  const root = new Root(), args = { patch: edit('foo.ts') }, tool = call(root, 'reuse', args);
  const controller = installTidyUi(root, () => theme);
  try {
    assert.equal(row(tool), '← edit foo.ts');
    args.patch = edit('bar.ts');
    tool.updateArgs(args);
    assert.equal(row(tool), '← edit bar.ts');
  } finally { controller.restore(); }
});

for (const delta of [-1, 0, 1]) {
  const size = 1_048_576 + delta;
  const patch = edit('a.ts').padEnd(size, 'x');
  const label = delta > 0 ? `a.ts ${incomplete}` : 'a.ts';
  limitCase(`scan ${size}`, patch, label);
  limitCase(`streamed scan ${size}`, patch, label, 600_000);

  const length = 4096 + delta;
  const path = 'x'.repeat(length - 2) + '🙂';
  limitCase(`source ${length} UTF-16 units`, edit(path), delta > 0 ? incomplete : path);
  limitCase(`destination ${length} UTF-16 units`, `[a#1234]\nMV ${path}`, delta > 0 ? incomplete : `a → ${path}`);

  const paths = Array.from({ length: 64 + delta }, (_, i) => `file-${i}`);
  limitCase(`${paths.length} distinct sources`, list(paths), paths.slice(0, 64).join(', ') + (delta > 0 ? ` ${incomplete}` : ''));

  const a = 'a'.repeat(4095), b = 'b'.repeat(4095 + delta);
  limitCase(`formatted list ${8192 + delta}`, list([a, b]), delta > 0 ? `${a} ${incomplete}` : `${a}, ${b}`);

  // All three paths shorten under cwd. Only the raw-name ceiling can reject the last.
  const raw = ['/project/a'.padEnd(3000, 'a'), '/project/b'.padEnd(3000, 'b'), '/project/c'.padEnd(2192 + delta, 'c')];
  const visible = raw.map(path => path.slice('/project/'.length));
  limitCase(`retained names ${8192 + delta}`, list(raw), delta > 0 ? `${visible.slice(0, 2).join(', ')} ${incomplete}` : visible.join(', '));
}

limitCase('legacy value ceiling does not truncate', edit('x'.repeat(257)), 'x'.repeat(257));
const longList = Array.from({ length: 12 }, (_, i) => `file-${i}-` + 'x'.repeat(90));
limitCase('legacy list ceiling does not truncate', list(longList), longList.join(', '));
limitCase('64 repeated sources consume one slot', list([...Array<string>(64).fill('a'), 'b']), 'a, b');
const aliases = Array.from({ length: 65 }, (_, i) => './'.repeat(i) + 'a');
limitCase('HW12 distinct spellings of one label consume one slot', list([...aliases, 'b']), 'a, b');
limitCase('unclosed million-unit name', '[' + 'x'.repeat(1_100_000), incomplete);

test('L06 L10 overflowing a regrouped view does not destroy the accepted paths', () => {
  const names = Array.from({ length: 63 }, (_, index) => `f-${index}`);
  const all = list(['a', '/project/a', ...names]);
  request(all, tool => {
    tool.setArgsComplete();
    const before = row(tool, 1000);
    Object.assign(tool, { getRenderContext: () => ({ cwd: '/elsewhere' }) });
    const elsewhere = row(tool, 1000);
    Object.assign(tool, { getRenderContext: () => ({ cwd: '/project' }) });
    assert.equal(elsewhere, `← edit a, /project/a, ${names.slice(0, -1).join(', ')} ${incomplete}`);
    assert.equal(before, `← edit a, ${names.join(', ')}`);
    assert.equal(row(tool, 1000), before);
  });
});
limitCase('giant single grapheme', edit('x' + '\u0301'.repeat(20_000)), incomplete);
limitCase('never expose a name beyond the scan ceiling', edit('a').padEnd(1_048_576, 'x') + '\n' + edit('hidden'), `a ${incomplete}`);

const edge = 'a'.repeat(4096), tail = 'b'.repeat(4094);
limitCase('reserve marker only on overflow', list([edge, tail, 'c']), `${edge} ${incomplete}`);
limitCase('quote characters count toward rendered limit', list([edge, ',' + 'b'.repeat(4092)]), `${edge} ${incomplete}`);
limitCase('move arrow counts toward rendered limit', `[${edge}#1234]\nMV ${'b'.repeat(4094)}`, incomplete);
const directory = '/project/folder/../';
limitCase('move destination counts toward raw limit', `[${directory.padEnd(4096, 'a')}#1234]\nMV ${directory.padEnd(4096, 'b')}\n${edit('c')}`,
  `${'a'.repeat(4096 - directory.length)} → ${'b'.repeat(4096 - directory.length)} ${incomplete}`);

test('L10 unfinished oversize target is not retained after replacement', () => request('[a#1234]\nMV b', tool => {
  tool.render(140);
  tool.updateArgs({ patch: '[a#1234]\nMV ' + 'b'.repeat(4097) });
  const overflow = row(tool, 8300);
  tool.updateArgs({ patch: edit('recovered') });
  const recovered = row(tool);
  tool.updateArgs({ patch: '[' + 'z'.repeat(4097) });
  const nextOverflow = row(tool, 8300);
  tool.updateArgs({ patch: edit('clean') });
  assert.deepEqual([overflow, recovered, nextOverflow, row(tool)], [`← edit ${incomplete}`, '← edit recovered', `← edit ${incomplete}`, '← edit clean']);
}));
