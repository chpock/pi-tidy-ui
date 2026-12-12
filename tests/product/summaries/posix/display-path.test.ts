import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileHeading, readHeading } from '../../../../src/cards/file-card.ts';
import { displayPath } from '../../../../src/rendering/text/display-path.ts';
import { describeArgs } from '../../../../src/rendering/text/summary-args.ts';
import { Tool, plain, setup } from '../../../fixtures/contracts/sdk-contract-support.ts';

const cwd = '/w/projects/pi-toolview';

test('file headings: local paths stay relative, and outside paths obey the shared shortening rule', () => {
  for (const path of ['/home/kot/recovery.md', '../../../home/kot/recovery.md', '../../../../home/kot/recovery.md']) {
    assert.equal(fileHeading(path, cwd, 'Edited'), '← Edited /home/kot/recovery.md');
    assert.equal(fileHeading(path, cwd, 'Created'), '← Created /home/kot/recovery.md');
    assert.equal(readHeading(path, cwd), '→ Read /home/kot/recovery.md');
  }
  assert.equal(fileHeading('/w/projects/pi-toolview/src/app.ts', cwd, 'Edited'), '← Edited src/app.ts');
  assert.equal(fileHeading('../neighbor/app.ts', cwd, 'Edited'), '← Edited ../neighbor/app.ts');
  assert.equal(readHeading('../../shared/app.ts', cwd), '→ Read /w/shared/app.ts');
  assert.equal(readHeading('../../../home/kot/recovery.md', undefined), '→ Read ../../../home/kot/recovery.md');
});

test('compact summaries: every owned file tool uses its render cwd without changing arguments', async () => {
  for (const name of ['read', 'write', 'edit', 'custom']) {
    const tool = new Tool(name, { path: '../../../../home/kot/recovery.md' });
    tool.getRenderContext = () => ({ cwd });
    const snapshot = structuredClone(tool.args);
    const { controller } = setup([tool]);
    try {
      tool.render(120); await Promise.resolve();
      const rows = tool.render(120).map(plain).join('\n');
      assert.ok(rows.includes(`${name} /home/kot/recovery.md`), rows);
      assert.deepEqual(tool.args, snapshot);
    } finally { controller.restore(); }
  }
});

test('compact summaries: path arrays and nested path fields normalize without rewriting payload or URLs', () => {
  const raw = '../../../tmp/body.txt';
  const tool = new Tool('custom', {
    pattern: raw, path: raw, paths: [raw, '../neighbor'], destination: '../../../tmp/moved.txt',
    args: { file_path: raw, content: raw, url: raw }, url: 'https://example.org/../../source',
  });
  tool.getRenderContext = () => ({ cwd });
  const snapshot = structuredClone(tool.args);
  const { controller } = setup([tool]);
  try {
    const rows = tool.render(200).map(plain).join('');
    assert.ok(rows.includes(`"${raw}" in /tmp/body.txt`), rows);
    assert.ok(rows.includes('paths=["/tmp/body.txt","../neighbor"]'), rows);
    assert.ok(rows.includes('destination="/tmp/moved.txt"'), rows);
    assert.ok(rows.includes('"file_path":"/tmp/body.txt"'), rows);
    assert.ok(rows.includes(`"content":"${raw}"`), rows);
    assert.ok(rows.includes(`"url":"${raw}"`), rows);
    assert.ok(rows.includes('https://example.org/../../source'), rows);
    assert.deepEqual(tool.args, snapshot);
  } finally { controller.restore(); }
});

test('compact summaries: a changed render cwd invalidates the displayed path, warm frames reuse it', () => {
  const tool = new Tool('read', { path: '/w/projects/pi-toolview/recovery.md' });
  let directory = cwd;
  tool.getRenderContext = () => ({ cwd: directory });
  const { controller } = setup([tool]);
  try {
    const first = tool.render(120).map(plain);
    assert.ok(first.join('').includes('read recovery.md'));
    const builds = controller.cacheStats().builds;
    assert.deepEqual(tool.render(120).map(plain), first);
    assert.equal(controller.cacheStats().builds, builds);
    directory = '/tmp/unrelated';
    assert.ok(tool.render(120).map(plain).join('').includes('read /w/projects/pi-toolview/recovery.md'));
  } finally { controller.restore(); }
});

test('display paths: normalize full inputs but keep unknown locations unchanged', () => {
  for (const path of ['../../../tmp/a.ts', '../../../../tmp/a.ts', './../../../tmp/a.ts', 'child/../../../../tmp/a.ts', '..//..//..//tmp/a.ts'])
    assert.equal(displayPath(path, cwd), '/tmp/a.ts');
  assert.equal(displayPath('../../..', cwd), '/');
  assert.equal(displayPath('../tmp/a.ts', '/'), 'tmp/a.ts');
  assert.equal(displayPath('a.ts', '/'), 'a.ts');
  assert.equal(displayPath('../../../tmp/../etc/a.ts', cwd), '/etc/a.ts');
  assert.equal(displayPath('../a.ts', cwd), '../a.ts');
  assert.equal(displayPath('../../a.ts', cwd), '/w/a.ts');
  for (const path of ['', 'a.ts', '/tmp/a.ts', '~/../../../a.ts', '..file/a.ts'])
    assert.equal(displayPath(path, cwd), path);
  for (const directory of [undefined, '', 'project']) {
    assert.equal(displayPath('../../../tmp/a.ts', directory), '../../../tmp/a.ts');
    assert.equal(readHeading('/tmp/a.ts', directory), '→ Read /tmp/a.ts');
  }
});

test('display paths: use home only for whole directory components, after cwd relativization', () => {
  const directory = '/home/fixture/project';
  const home = '/home/fixture/';
  assert.equal(displayPath('/home/fixture/project/src/a.ts', directory, home), 'src/a.ts');
  assert.equal(displayPath('/home/fixture/project', directory, home), '.');
  assert.equal(displayPath('../notes/a.txt', directory, home), '~/notes/a.txt');
  assert.equal(displayPath('/home/fixture', directory, home), '~');
  assert.equal(displayPath('/home/fixture-other/a.txt', directory, home), '/home/fixture-other/a.txt');
  assert.equal(displayPath('/etc/passwd', directory, '/'), '/etc/passwd');
  assert.equal(displayPath('/project/~/note', '/project', home), './~/note');
  assert.equal(displayPath('issue://42', directory, home), 'issue://42');
});

test('display paths: POSIX dot segments and literal leading tildes remain filesystem names', () => {
  assert.equal(displayPath('//./work/project/a.ts', '/work/project'), 'a.ts');
  for (const path of ['~$draft.txt', '/work/project/~$draft.txt'])
    assert.equal(displayPath(path, '/work/project'), '~$draft.txt');
  assert.equal(displayPath('..\\..\\file.ts', cwd), '..\\..\\file.ts', 'backslashes remain filename characters on POSIX');
});

test('display paths: climbs must be nearby, shorter in terminal cells and no deeper than three', () => {
  const label = (path: string, directory: string) => displayPath(path, directory, '');
  assert.equal(label('/var/log/a.log', '/var/lib'), '../log/a.log');
  assert.equal(label('/var/log/a.log', '/var/lib/pi/cache'), '/var/log/a.log');
  assert.equal(label('/very-long-shared-directory/file', '/very-long-shared-directory/a/b/c'), '../../../file');
  assert.equal(label('../../../../file', '/very-long-shared-directory/a/b/c/d'), '/very-long-shared-directory/file');
  assert.equal(label('/界/a', '/界/b'), '../a');
  assert.equal(label('/ab/a', '/ab/b'), '../a');
  assert.equal(label('/a/a', '/a/b'), '/a/a');
});

test('file labels: parent-relative form must be shorter after display cleanup', () => {
  const path = '/a      b/file', directory = '/a      b/x/y/z';
  assert.equal(readHeading(path, directory), '→ Read /a b/file');
  assert.equal(describeArgs('read', { path }, directory), '"/a b/file"');
});

test('display paths: preserve a trailing separator on directory labels', () => {
  const home = '/var/home';
  const dir = '/var/lib';
  assert.equal(displayPath('/var/lib/folder/', dir, home), 'folder/');
  assert.equal(displayPath('/var/home/folder/', dir, home), '~/folder/');
  assert.equal(displayPath('/var/log/folder/', dir, home), '../log/folder/');
  assert.equal(displayPath('/etc/folder/', dir, home), '/etc/folder/');
});

test('compact summaries: truncated path prefixes are never resolved as if complete', () => {
  const raw = '../../../' + 'segment/'.repeat(40) + '..filename.ts';
  const value = describeArgs('edit', { path: raw }, cwd);
  assert.equal(value, raw.slice(0, 255) + '…');
  assert.equal(describeArgs('edit', { path: '../../../tmp/..filename.ts' }, cwd), '/tmp/..filename.ts');
  assert.equal(describeArgs('custom', { target: '../../../tmp/a.ts' }, cwd), '/tmp/a.ts');
  assert.equal(describeArgs('custom', { scope: ['../../../tmp/a.ts'] }, cwd), '[scope=["/tmp/a.ts"]]');
  assert.equal(describeArgs('custom', { url: '../../../tmp/a.ts' }, cwd), '../../../tmp/a.ts');
  assert.equal(describeArgs('custom', { command: '../../../bin/sh' }, cwd), '[command="../../../bin/sh"]');
});

test('compact summaries: named file locations and path collections share normalization', () => {
  for (const key of ['file_path', 'filePath', 'destination', 'cwd', 'workdir', 'dir', 'toPath', 'handoffPath', 'sessionDir'])
    assert.equal(describeArgs('custom', { [key]: '../../../tmp/a.ts' }, cwd), `[${key}="/tmp/a.ts"]`);
  for (const key of ['paths', 'targets', 'scope', 'files', 'outputPaths'])
    assert.equal(describeArgs('custom', { [key]: ['../../../tmp/a.ts', '../a.ts'] }, cwd), `[${key}=["/tmp/a.ts","../a.ts"]]`);
});

test('display paths: the native POSIX home is not reused for UNC labels', () => {
  const module = new URL('../../../../src/rendering/text/display-path.ts', import.meta.url).href;
  const script = `import { displayPath } from ${JSON.stringify(module)}; process.stdout.write(displayPath(process.argv[1]));`;
  const path = '\\\\server\\share\\alice\\notes.txt';
  const child = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', script, path], {
    env: { ...process.env, HOME: '//server/share/alice' }, encoding: 'utf8', timeout: 10_000,
  });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout, path);
});
