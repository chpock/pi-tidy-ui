import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, linkSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { bindArguments, bindExpected } from './bind.mjs';
import { compare, normalize } from './compare.mjs';

const session = 'matrix';
const digest = data => createHash('sha256').update(data).digest('hex');
const key = text => digest(text).slice(0, 16);

function save(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}

function snapshot(folder) {
  const files = Object.create(null);
  for (const name of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (name.isDirectory()) continue;
    assert.ok(name.isFile(), 'Unexpected non-file');
    const path = resolve(name.parentPath, name.name);
    files[path.slice(resolve(folder).length + 1)] = digest(readFileSync(path));
  }
  return files;
}

async function prepare({ setup, folder, mode }, call) {
  mkdirSync(folder);
  for (const [name, data] of Object.entries(setup.files)) {
    const path = resolve(folder, name);
    assert.ok(path.startsWith(resolve(folder) + sep));
    const body = typeof data === 'string' ? data : data.line.repeat(data.count);
    const initial = setup.readBeforeChange ?? body;
    // An earlier write through the other name changes this baseline without racing a second process.
    if (setup.hardLink?.alias === name) {
      const source = resolve(folder, setup.hardLink.source);
      assert.ok(source.startsWith(resolve(folder) + sep));
      linkSync(source, path);
      assert.equal(readFileSync(path, 'utf8'), initial);
    } else save(path, initial);
    if (mode === 'hashline' && name !== setup.skipRead) {
      const n = setup.paged ? Math.max(1, initial.split('\n').length - 1) : 1;
      for (let startLine = 1; startLine <= n; startLine += 200) {
        const range = setup.readLine ? { startLine: setup.readLine, endLine: setup.readLine } :
          n > 200 ? { startLine, endLine: Math.min(startLine + 199, n) } : {};
        const reply = await call(session, 'read', { path: `${folder}/${name}`, ...range });
        assert.ok(reply.success && /^\[.*#[0-9a-f]{4}\]/im.test(reply.text), `read ${folder}/${name}`);
      }
    }
    if (initial !== body) save(path, body);
  }
  if (setup.blockBackup) {
    // Obstruct only the target's backup directory, not the file operation itself.
    const disk = resolve(process.env.HOME, '.local/share/cortexkit/aft/pi/backups', key(session));
    mkdirSync(disk, { recursive: true });
    writeFileSync(resolve(disk, key(resolve(folder, setup.blockBackup))), 'not a directory', { flag: 'wx' });
  }
}

export async function exercise(row, edit, root, validateToolArguments, executedIds) {
  const { folder, id } = row;
  const args = bindArguments(row.args, row.mode, root);
  const ctx = { cwd: root, hasUI: true, sessionManager: { getSessionId: () => session } };
  let stage = 'prepare';
  let result;
  if (row.setup.readOnly) {
    chmodSync(`${folder}/ro/a.txt`, 0o444);
    chmodSync(`${folder}/ro`, 0o555);
  }
  try {
    executedIds.push(id);
    const prepared = edit.prepareArguments?.(args) ?? args;
    stage = 'schema';
    const input = validateToolArguments(edit, { id, name: 'edit', arguments: prepared, type: 'toolCall' });
    stage = 'execute';
    result = await edit.execute(id, input, undefined, undefined, ctx);
  } catch (error) {
    if (!(error instanceof Error) || error instanceof TypeError || error instanceof ReferenceError) throw error;
    result = { error: error.message };
  } finally {
    if (row.setup.readOnly) chmodSync(`${folder}/ro`, 0o755);
  }
  compare(row.stage, stage, 'stage');
  compare(row.after, snapshot(folder), 'disk');
  compare(bindExpected(row.result, root), normalize(result), `${stage}.result`);
}

export async function runSession({ executable, adapter, sdk, rows, root, failures, executedIds }) {
  const mode = rows[0].mode;
  const config = { edit_mode: mode, disabled_tools: [], indexes: { semantic: false, callgraph: false, trigram: false } };
  save(resolve(process.env.HOME, '.config/cortexkit/aft.jsonc'), JSON.stringify(config));
  mkdirSync(root, { recursive: true });
  process.chdir(root);
  const engine = spawn(executable, [], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 120_000, killSignal: 'SIGKILL' });
  const exited = once(engine, 'exit');
  const lines = createInterface({ input: engine.stdout })[Symbol.asyncIterator]();
  let seq = 0;
  let current = 'configure';
  let transportError;
  engine.stdin.on('error', error => { transportError = error; });
  async function send(command, params) {
    const id = `test${++seq}`;
    try {
      engine.stdin.write(JSON.stringify({ command, id, session_id: session, edit_slot_survives: mode === 'hashline', ...params }) + '\n');
      for (;;) {
        const line = await lines.next();
        if (line.done) throw Error('AFT closed the bridge');
        const reply = JSON.parse(line.value);
        if (reply.id === id) return reply;
      }
    } catch (error) {
      transportError = error;
      throw error;
    }
  }
  const bridge = { toolCall: (_, name, args, opts) => send('tool_call', {
    name, arguments: args, ...(opts?.preview && { preview: true }),
  }) };
  try {
    const configured = await send('configure', { project_root: root, harness: 'pi', ...adapter.buildConfigTierConfigureParams(root) });
    assert.ok(configured.success, 'AFT configuration failed');
    let edit;
    adapter.registerHoistedTools({ registerTool(tool) { if (tool.name === 'edit') edit = tool; } },
      { pool: { getBridge: () => bridge }, config, hashlineEffective: mode === 'hashline' },
      { hoistRead: true, hoistWrite: false, hoistEdit: true, hoistGrep: false, restrictToProjectRoot: true });
    assert.ok(edit, 'AFT did not register edit');
    for (const row of rows) {
      current = row.id;
      try {
        await prepare(row, bridge.toolCall);
        await exercise(row, edit, root, sdk.validateToolArguments, executedIds);
      } catch (error) {
        if (!transportError) failures.push({id:row.id, phase:'case', message:error.message});
      }
      if (transportError) throw Error(`${current}: bridge failure`, { cause: transportError });
    }
    // Also catch unexpected destinations outside the current case or changes to a previous folder.
    const expected = Object.create(null);
    for (const row of rows) {
      for (const [name, hash] of Object.entries(row.after)) expected[`${row.folder}/${name}`] = hash;
    }
    try {
      compare(expected, snapshot(root), `session.${mode}.disk`);
    } catch (error) {
      failures.push({id:rows[0].id, phase:'session-disk', message:error.message});
    }
  } finally {
    engine.stdin.end();
    const [code, signal] = await exited;
    if (code !== 0) throw Error(`${current}: AFT exited ${code ?? signal}`);
  }
}
