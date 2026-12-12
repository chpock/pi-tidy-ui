import '../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import test from 'node:test';
import { fileHeading, readHeading } from '../../../src/cards/file-card.ts';
import { displayPath } from '../../../src/rendering/text/display-path.ts';
import { describeArgs } from '../../../src/rendering/text/summary-args.ts';
import { Tool, plain, setup } from '../../fixtures/contracts/sdk-contract-support.ts';

test('compact summaries and ready file headings agree across absolute and relative spellings', () => {
  const dir = join(homedir(), 'path-display-fixture');
  for (const [absolute, relative, label] of [
    [join(dir, 'app.ts'), './app.ts', 'app.ts'],
    [join(homedir(), 'notes.txt'), '../notes.txt', `~${sep}notes.txt`],
  ]) for (const path of [absolute, relative]) {
    assert.equal(describeArgs('read', { path }, dir), sep === '\\' && label.includes(sep) ? JSON.stringify(label) : label);
    assert.equal(readHeading(path, dir), `→ Read ${label}`);
    assert.equal(fileHeading(path, dir, 'Edited'), `← Edited ${label}`);
  }
  const absolute = join(homedir(), 'notes.txt');
  assert.equal(describeArgs('custom', { target: absolute }), sep === '\\' ? JSON.stringify(`~${sep}notes.txt`) : '~/notes.txt');
  assert.equal(describeArgs('custom', { url: absolute }), /[\s"\\\[\],]/u.test(absolute) ? JSON.stringify(absolute) : absolute);
});

for (const name of ['grep', 'write']) test(`tool paths: a foreign non-string directory is absent for ${name}`, () => {
  const path = '../../repo', absolute = JSON.stringify('C:\\repo');
  const foreignTool = (id: string, directory: unknown) => {
    const tool = new Tool(name, name === 'grep' ? { pattern: 'needle', path } : { path });
    Object.assign(tool, { toolCallId: id, getRenderContext: () => ({ cwd: directory }) });
    if (name === 'write') {
      tool.updateResult(undefined, true);
      tool.setExpanded(true);
    }
    return tool;
  };
  const missing = foreignTool('missing', undefined);
  const malformed = foreignTool('malformed', 42);
  const valid = foreignTool('valid', 'C:/work/project');
  const { controller } = setup([missing, malformed, valid]);
  const body = (tool: Tool) => tool.render(120).map(plain).filter(Boolean).join('\n');
  try {
    assert.equal(controller.active, true);
    const absent = body(missing), actual = body(malformed);
    assert.equal(controller.active, true, 'an unusable path base must not disable presentation');
    assert.ok(absent.includes(path));
    if (name === 'write') assert.match(absent, /Waiting for file content\./u);
    assert.equal(actual, absent);
    const neighbor = body(valid);
    assert.ok(neighbor.includes(absolute) && !neighbor.includes(path), neighbor);
    assert.equal(malformed.args.path, path);
    assert.equal(valid.args.path, path);
  } finally { controller.restore(); }
});

test('display paths: keep producer-specific aliases and URI schemes without guessing their filesystem meaning', () => {
  for (const path of ['/mnt/d/source/a.ts', '/cygdrive/d/source/a.ts', '/d/source/a.ts', '\\\\?\\D:\\source\\a.ts'])
    assert.equal(displayPath(path, 'C:\\work\\project'), path);
  for (const uri of ['file:/tmp/sub/../notes.md', 'issue://42', 'https://example.org/../a'])
    assert.equal(describeArgs('custom', { target: uri }, join(homedir(), 'project')), uri);
  assert.equal(displayPath('/profile/a.txt', 'C:\\work', '/profile'), 'C:\\profile\\a.txt');
});

test('display paths: Windows drive and UNC roots use their own separators and depth', () => {
  const directory = 'C:\\work\\project';
  assert.equal(displayPath('..\\..\\Users\\kot\\a.ts', directory), 'C:\\Users\\kot\\a.ts');
  assert.equal(displayPath('..\\..\\..\\Users\\kot\\a.ts', directory), 'C:\\Users\\kot\\a.ts');
  assert.equal(displayPath('../../Users/kot/a.ts', directory), 'C:\\Users\\kot\\a.ts');
  assert.equal(displayPath('../../Users/kot/a.ts', 'C:/work/project'), 'C:\\Users\\kot\\a.ts');
  assert.equal(displayPath('..\\..\\file.ts', '\\\\server\\share/project'), '\\\\server\\share\\file.ts');
  assert.equal(displayPath('..\\file.ts', '\\\\server\\share'), 'file.ts');
  assert.equal(displayPath('..\\sibling\\a.ts', directory), '..\\sibling\\a.ts');
  assert.equal(displayPath('C:/Users/Kot/a.ts', 'C:\\work', 'c:\\users\\kot\\'), '~\\a.ts');
  assert.equal(displayPath('C:\\work\\project\\a.ts', directory, ''), 'a.ts');
  assert.equal(displayPath('\\\\server\\one\\work\\a.ts', '\\\\server\\two\\work', ''), '\\\\server\\one\\work\\a.ts');
  assert.equal(displayPath('D:..\\..\\a.ts', directory), 'D:..\\..\\a.ts');
  assert.equal(displayPath('D:\\source\\a.ts', directory), 'D:\\source\\a.ts');
  assert.equal(displayPath('..\\a.ts', 'C:\\'), 'a.ts');
  assert.equal(displayPath('..\\..\\file.ts', '\\\\server\\share\\project'), '\\\\server\\share\\file.ts');
  assert.equal(displayPath('..\\file.ts', '\\\\server\\share\\parent\\project'), '..\\file.ts');
  assert.equal(displayPath('C:/work/folder/', 'C:\\work', ''), 'folder\\');
  assert.equal(describeArgs('read', { path: '..\\..\\Users\\kot\\a.ts' }, 'C:/work/project'), JSON.stringify('C:\\Users\\kot\\a.ts'));
});
