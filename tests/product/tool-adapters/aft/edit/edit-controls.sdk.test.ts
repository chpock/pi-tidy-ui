import '../../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ToolExecutionComponent } from '@earendil-works/pi-coding-agent';
import { initTheme } from '../../../../../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js';
import { cardInputTheme, installTidyUi, plain, Root } from '../../../../fixtures/contracts/sdk-contract-support.ts';
import { checkFramePaint, frame, renderers, renderResult } from '../../../../fixtures/presentation/edit-card-fixture.ts';
import { captures, contract, savedDefault074 } from '../../../../fixtures/tool-adapters/aft/edit/inputs.ts';

initTheme('dark', false);

// These are presentation decisions. A change in a saved reply must not reclassify its test.
const ordinary = `DF1 DF2 DF5 DF6 DF11 DR1 DR2 DR3 DR4 DB1 DB2 DB3 DB6 DA1 DA2 DA4 DA5 DS1 DS2 DG7 DC1 DC2 DC3 DC4
  DZ3 DR7 DR8 DB8 DB9 DB10 DB11 DA6 DA7 DA8 DA9 DG12 DG13 DC5 DC7 DC9 DC10 DC11 DZ4 DZ5 DZ6 DZ7 DZ8 DZ9
  DP2 DP3 DP5 DP6 DP8 DP9 DP10 DP12 DP13 DP14 DP15 DL3 DL5 DL6 BATCH-FF BATCH-FA BATCH-FK BATCH-FL BATCH-FD
  BATCH-AF BATCH-AA BATCH-AK BATCH-AL BATCH-AD BATCH-KF BATCH-KA BATCH-KK BATCH-KL BATCH-KD BATCH-LF BATCH-LA
  BATCH-LK BATCH-LL BATCH-LD BATCH-DF BATCH-DA BATCH-DK BATCH-DL BATCH-DD DL9 DL10 DL7 DL8`.split(/\s+/u);
const single = `HP1 HP2 HP3 HP4 HP5 HP6 HP7 HP8 HP9 HP10 HP11 HP12 HT2 HT4 HT5 HT6 HC1 HC3 HC4 HC9 HC10 HS8 HX12 HZ3
  HT7 HT8 HT9 HT10 HT13 HC11 HC13 HC14 HI16 HI19 HI20 HI23 HI24 HI31 HI32 HI33 HZ5 HW21 HW22 HW23 HW24 HW25 HW30 HW31
  HL1 HL2 HL13 HTX4 HTX5 HTX7 HTX14 HTX15 HT3 HC2 HR3 HS1 HS2 HW12 HW14 HW16 HW18 HW19 HW20 HW28 SAME-EE SAME-EC
  SAME-NE SAME-NC HTX1 HTX2 HTX3 HTX6 HTX9 HTX10 HTX16`.split(/\s+/u);
const errors = `DF3 DF7 DF8 DF9 DF10 DB4 DB5 DA3 DS3 DG2 DG4 DG5 DG6 DX1 DX2 DX3 DX4 DX5 DX6 DX7 DX8 DX9 DX10 DX11 DX12
  DR5 DG11 DG15 DS6 DS7 DS8 DC8 DI1 DI2 DI3 DI4 DI5 DI6 DI7 DI8 DI9 DI10 DI11 DI12 DI13 DI14 DI15 DI16 DI17 DI18
  DP1 DP4 DP7 DP11 DP17 DP20 DJ1 DJ2 DJ3 DJ4 DJ5 HW1 HW4 HW5 HW6 HW7 HW8 HW9 HW10`.split(/\s+/u);
const inline = 'DG1 DG3 DG8 DG9 DG14 DP16 DP18 DP19'.split(' ');
const unchanged = ['DF4', 'DR6', 'DS4', 'DG10'];
const controls = [...ordinary, ...errors, ...inline, ...unchanged, 'DC6', 'DS5', 'DB7', 'DZ1', 'DZ2', 'DL1', 'DL2', 'DL4'];
assert.equal(new Set([...controls, ...captures.cases.map(row => row.id)]).size, 470);

function view(id: string, expanded: boolean, error?: string) {
  const root = new Root();
  const tool = new ToolExecutionComponent('edit', id, contract(id).args, undefined, renderers, root as never, '/project');
  root.addChild(tool);
  const controller = installTidyUi(root, () => cardInputTheme);
  try {
    tool.setArgsComplete();
    if (error !== undefined) tool.updateResult({ isError: true, content: [{ type: 'text', text: error }] });
    tool.setExpanded(expanded);
    return tool.render(600);
  } finally { controller.restore(); }
}

function displayed(id: string, path: string) {
  return ['DG7', 'DG12', 'DG13', 'DP17', 'DP18', 'DP20', 'DZ7'].includes(id) ? `"${path}"` : path;
}

function summary(id: string, row: string) {
  const { args } = contract(id);
  if (typeof args.path === 'string' && args.path) {
    const path = args.path.replace(/^\/project\//u, '');
    assert.equal(row, `← edit ${displayed(id, path)}`);
  } else if (!Object.keys(args).length) assert.equal(row, '← edit');
  else {
    assert.ok(row.startsWith('← edit [') && row.endsWith(']'), row.slice(0, 100));
    const fields = row.slice('← edit ['.length, -1).split(', ');
    assert.deepEqual(fields.sort(), Object.entries(args).map(([key, value]) => `${key}=${JSON.stringify(value)}`).sort());
  }
}

for (const expanded of [false, true]) {
  for (const id of controls) test(`P01 control ${id} pending expanded=${expanded}`, () => {
    const [first, ...rest] = view(id, expanded).map(row => plain(row).trim());
    summary(id, first!);
    if (!expanded) assert.deepEqual(rest, []);
    else if (id === 'DC5' || id === 'DX5') {
      const [oldText, newText] = id === 'DC5' ? ['unused', 'unused'] : ['one', '1'];
      assert.deepEqual(rest.filter(Boolean), ['Original file content:', oldText, 'Requested replacement:', newText]);
    } else if (id === 'DI10') assert.deepEqual(rest, ['… additional file content is omitted from this bounded view']);
    else assert.deepEqual(rest, ['Waiting for file content.']);
  });

  const failures = expanded ? [...errors, ...captures.cases.filter(row => row.error !== undefined).map(row => row.id)] : errors;
  const failureCases = failures.map(id => ({ id, load: contract, version: 'current' }));
  for (const id of [...unchanged, 'DB4']) failureCases.push({ id, load: savedDefault074, version: '0.74.0' });
  for (const { id, load, version } of failureCases) test(`R01 ${version} control ${id} failure expanded=${expanded}`, async () => {
    const { error, args } = load(id);
    assert.ok(error);
    const raw = view(id, expanded, error);
    const rows = raw.map(row => plain(row).trim());
    if (!expanded) {
      assert.equal(rows.length, 1);
      summary(id, rows[0]!);
      await checkFramePaint(raw, undefined, [[rows[0]!, 'error']]);
      return;
    }
    frame(rows);
    const path = args.path ?? args.file_path;
    const title = typeof path === 'string' && path ? `← Edit ${displayed(id, path)}` : '← Edit';
    assert.deepEqual(rows, ['┃', `┃ ${title}`, '┃', ...error.split('\n').map(line => `┃ ${line}`.trimEnd()),
      '┃', '┃ [error: tool call failed]', '┃']);
  });

  for (const id of unchanged) test(`Default ${id} confirms no net change expanded=${expanded}`, async () => {
    const { args, content, details } = contract(id);
    assert.equal(details?.noOp, true);
    const rows = await renderResult(id, args, details!, 120, expanded, content);
    assert.deepEqual(rows.map(row => row.trim()), [`← edit ${args.path} [no changes]`]);
  });

  for (const id of [...inline, 'DG2', 'DC6']) test(`${id === 'DC6' ? 'T:NATIVE' : 'T:INLINE'} control ${id} bodyless result expanded=${expanded}`, async () => {
    const { args, content, details } = id === 'DG2' ? savedDefault074(id) : contract(id);
    const rows = (await renderResult(id, args, details!, 120, expanded, content)).map(row => row.trim());
    if (id === 'DC6') assert.ok(rows.includes('NATIVE_RESULT') && !rows.join('').includes('┃'));
    else assert.deepEqual(rows, [`← Edited ${args.path}`]);
  });

  // The first changed line alone cannot detect a lost ++ addition after a valid deletion (AFT #1877).
  const signedRows: Record<string, string[]> = {
    HTX1: ['1 - --old', '1 + ++new'], HTX2: ['1 - --old', '1 + new'], HTX3: ['1 - old', '1 + ++new'],
    HTX6: ['1 - ---', '1 + +++'], HTX9: ['1 - ordinary', '1 + ++'], HTX10: ['1 - --', '1 + ordinary'],
    HW28: ['1 - one', '1 + --- old', '2 + +++ new', '3 + @@ -1 +1 @@', '4 + [f#FFFF]'],
    DL6: ['1 - a␀b', '1 + y␀b'],
  };

  for (const id of [...ordinary, ...single]) test(`${id === 'DL6' ? 'D01' : 'V01'} control ${id} single diff expanded=${expanded}`, async () => {
    const { args, content, details } = contract(id);
    const file = single.includes(id) ? (details!.files as { path: string; diff: string }[])[0]! : undefined;
    const path = file?.path ?? args.path ?? args.filePath;
    const diff = file ? file.diff : details!.diff;
    assert.ok(typeof path === 'string' && typeof diff === 'string' && diff);
    const rows = await renderResult(id, args, details!, 120, expanded, content);
    frame(rows);
    const display = path.replace(/^\/project\//u, '').replace(/\s+/gu, ' ');
    assert.equal(rows[1]!.trim(), `┃ ← Edited ${display}`);
    const first = /^([+-]) *(\d+) (.*)$/mu.exec(diff);
    assert.ok(first, id);
    const expected = signedRows[id] ?? [`${first[2]} ${first[1]} ${first[3]!.trimEnd()}`.trimEnd()];
    const changed = rows.slice(3).map(row => row.replace(/^\s*┃\s*/u, '')).filter(row => /^\d+ [+-](?: |$)/u.test(row));
    assert.deepEqual(changed.slice(0, expected.length), expected, id);
    assert.doesNotMatch(rows.join('\n'), /NATIVE_RESULT|Diff unavailable|Waiting for file content/u);
    if (!file) return;
    // Require the existing ordinary projection of just this file, not the aggregate report or the request.
    const reference = await renderResult('reference', { path }, { diff }, 120, expanded);
    assert.equal(rows.length, reference.length);
    for (let i = 0; i < rows.length; i++) assert.equal(rows[i], reference[i], `row ${i}`);
  });
}
