import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { dirname, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { compare, normalize } from './compare.mjs';

const sessionId = 'aft-read-contract';
const digest = data => createHash('sha256').update(data).digest('hex');

function seedText(seed) {
  if (typeof seed === 'string') return seed;
  if ('line' in seed) return seed.line.repeat(seed.repeats);
  return seed.prefix + seed.repeatChar.repeat(seed.repeatCount) + seed.suffix;
}

function snapshot(folder) {
  const files = Object.create(null);
  const visit = (directory, prefix = '') => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const relativePath = `${prefix}${entry.name}`;
      if (entry.isDirectory()) visit(resolve(directory, entry.name), `${relativePath}/`);
      else if (entry.isFile()) files[relativePath] = digest(readFileSync(resolve(directory, entry.name)));
      else throw Error(`Unexpected source entry ${relativePath}`);
    }
  };
  visit(folder);
  return files;
}

function validateMode(row, result, root) {
  const details = result?.details;
  if (!details || details.success !== true || !Object.hasOwn(details, 'lines_read')) return;
  if (row.mode === 'default') {
    assert.ok(!Object.hasOwn(details, 'hashline_tag'), `${row.id}: default read unexpectedly returned a Hashline tag`);
    return;
  }
  if (row.id === 'H-empty-range' || row.id === 'H-scan-before-range') {
    const reason = row.id === 'H-empty-range'
      ? 'requested range is empty'
      : 'file is too large for a snapshot (104857600 > 67108864 bytes)';
    assert.ok(!Object.hasOwn(details, 'hashline_tag'), `${row.id}: tagless response unexpectedly has a Hashline tag`);
    assert.equal(details.hashline_tag_unavailable_reason, reason, `${row.id}: Hashline unavailable reason changed`);
    assert.equal(typeof details.requested_path, 'string', `${row.id}: tagless response omitted its returned path`);
    assert.equal(details.requested_path, resolve(root, row.args.path), `${row.id}: tagless path changed`);
    return;
  }
  assert.match(details.hashline_tag, /^[0-9a-f]{4}$/iu, `${row.id}: Hashline read has no four-digit tag`);
  assert.equal(typeof details.requested_path, 'string', `${row.id}: Hashline read omitted its returned path`);
  const header = `[${details.requested_path}#${details.hashline_tag}]`;
  assert.ok(details.requested_path.startsWith(root + sep), `${row.id}: Hashline returned path escaped the case project`);
  for (const [name, value] of [['details.content', details.content], ['saved text', result.content?.find(part => part.type === 'text')?.text]]) {
    assert.equal(typeof value, 'string', `${row.id}: ${name} is not text`);
    assert.ok(value.startsWith(`${header}\n`) || value.startsWith(`${header}\r\n`), `${row.id}: ${name} omitted its exact terminated Hashline header`);
  }
}

export async function runSession({ executable, adapter, sdk, rows, mode, root, home }) {
  const config = { edit_mode: mode, disabled_tools: [], indexes: { semantic: false, callgraph: false, trigram: false } };
  const surface = { hoistRead: true, hoistWrite: false, hoistEdit: true, hoistGrep: false, restrictToProjectRoot: true };
  const hashlineEffective = adapter.piHashlineEffective(config, surface);
  assert.equal(hashlineEffective, mode === 'hashline', `${mode}: unexpected effective Hashline mode`);
  mkdirSync(resolve(home, '.config/cortexkit'), { recursive: true });
  writeFileSync(resolve(home, '.config/cortexkit/aft.jsonc'), JSON.stringify(config));
  mkdirSync(root, { recursive: true });
  process.env.HOME = home;
  process.chdir(root);

  const engine = spawn(executable, [], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 120_000, killSignal: 'SIGKILL' });
  const exited = once(engine, 'exit');
  const lines = createInterface({ input: engine.stdout })[Symbol.asyncIterator]();
  let sequence = 0, transportError, current = 'configure';
  engine.stdin.on('error', error => { transportError = error; });

  async function send(command, params) {
    const id = `read${++sequence}`;
    try {
      engine.stdin.write(JSON.stringify({ command, id, session_id: sessionId, edit_slot_survives: hashlineEffective, ...params }) + '\n');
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

  const bridge = { toolCall: (_, name, args, options) => send('tool_call', {
    name, arguments: args, ...(options?.preview && { preview: true }),
  }) };
  const failures = [], executedIds = [];
  try {
    const configured = await send('configure', { project_root: root, harness: 'pi', ...adapter.buildConfigTierConfigureParams(root) });
    assert.ok(configured.success, 'AFT configuration failed');
    const registeredTools = new Map();
    adapter.registerHoistedTools({ registerTool(candidate) { registeredTools.set(candidate.name, candidate); } },
      { pool: { getBridge: () => bridge }, config, hashlineEffective }, surface);
    const readTool = registeredTools.get('read'), editTool = registeredTools.get('edit');
    assert.ok(readTool && readTool.name === 'read', 'AFT did not register the Pi read tool');
    assert.ok(editTool && editTool.name === 'edit', 'AFT did not register the Pi edit tool');
    const context = { cwd: root, hasUI: true, sessionManager: { getSessionId: () => sessionId } };

    for (const row of rows) {
      current = row.id;
      const folder = row.args.path.split('/')[0];
      const caseRoot = resolve(root, folder);
      mkdirSync(caseRoot, { recursive: true });
      for (const [name, seed] of Object.entries(row.seed.files)) {
        const path = resolve(caseRoot, name);
        assert.ok(path.startsWith(caseRoot + sep), `${row.id}: source seed escaped its project`);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, seedText(seed));
      }
      let before;
      try {
        before = snapshot(caseRoot);
        compare(row.sourceSha256, before, `${row.id}.sourceSha256.before`);
      } catch (error) {
        failures.push({ id: row.id, phase: 'seed', message: error.message });
      }

      let stage = 'prepare', result, errorMessage;
      try {
        const args = structuredClone(row.args);
        const prepared = readTool.prepareArguments?.(args) ?? args;
        stage = 'schema';
        const input = sdk.validateToolArguments(readTool, { id: row.id, name: 'read', arguments: prepared, type: 'toolCall' });
        stage = 'execute';
        executedIds.push(row.id);
        result = await readTool.execute(row.id, input, undefined, undefined, context);
        validateMode(row, result, root);
      } catch (thrown) {
        if (!(thrown instanceof Error)) throw thrown;
        errorMessage = thrown.message;
      }
      if (transportError) throw Error(`${current}: AFT bridge failure`, { cause: transportError });

      try {
        compare(row.stage, stage, `${row.id}.stage`);
        if (Object.hasOwn(row, 'error')) {
          if (errorMessage === undefined) throw Error(`${row.id}.error: expected a thrown error`);
          compare(row.error, errorMessage, `${row.id}.error`);
        } else {
          if (errorMessage !== undefined) throw Error(`${row.id}.result: unexpected error ${JSON.stringify(errorMessage.slice(0, 120))}`);
          compare(row.result, normalize(result, root), `${row.id}.result`);
        }
        compare(row.sourceSha256, snapshot(caseRoot), `${row.id}.sourceSha256.after`);
      } catch (error) {
        failures.push({ id: row.id, phase: stage, message: error.message });
      }
    }
  } finally {
    engine.stdin.end();
    const [code, signal] = await exited;
    if (code !== 0) throw Error(`${current}: AFT exited ${code ?? signal}`);
  }
  return { mode, expected: rows.length, executedIds, failures };
}
