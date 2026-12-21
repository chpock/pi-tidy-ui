import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mapOpenCodeSource, styledSourceWitness } from './opencode-source.mjs';
import { observeOpenCodeDiff } from './opencode-diff.mjs';
import { assessOpenCodeSourceTheme, loadOpenCodeTheme, prepareOpenCodeTheme } from './opencode-theme.mjs';
import { digest, normalizeSource } from '../model.mjs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StringDecoder } from 'node:string_decoder';
import { createRequire } from 'node:module';
import { isolatedCommand } from '../../test/run.mjs';
import { childEnv, toolPath } from '../../test/context.mjs';
import { detachTerminalScreen, observeRenderFrames } from '../../../tests/fixtures/terminal/terminal-harness.mjs';
import { enableComparisonUnicode11 } from '../unicode11.mjs';

const PINNED_VERSION = '1.19.5';
const PINNED_SHA256 = '7df4e4136301f16589b0f30bf91a61380fca5f8ef22dd36570f5ebe1d4ec802c';
const OPEN_CODE_COMMIT = '810c0eba1a7348036f8bdf61e6632d0c36c6876c';
const OPEN_TUI_COMMIT = '0c8c4f7cff2927e3df63a9757a45eff9a343611c';
const OPEN_TUI_CODE_SOURCE = 'packages/core/src/renderables/Code.ts';
const OPEN_TUI_CODE_LINES = '317-421';
// Unknown native names silently fall back, so the accepted catalogue belongs to the pinned executable profile.
const nativeThemeMetadata = JSON.parse(readFileSync(new URL('../../../tests/fixtures/opencode-tui/metadata.json', import.meta.url), 'utf8'));
assert.ok(Array.isArray(nativeThemeMetadata.builtinThemeNames) && nativeThemeMetadata.builtinThemeNames.length > 0 &&
  nativeThemeMetadata.builtinThemeNames.every(name => typeof name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name)) &&
  new Set(nativeThemeMetadata.builtinThemeNames).size === nativeThemeMetadata.builtinThemeNames.length,
  'Pinned OpenCode metadata requires unique built-in theme families');
export const nativeThemeFamilies = Object.freeze([...nativeThemeMetadata.builtinThemeNames]);
const NATIVE_THEMES = new Set(nativeThemeFamilies);
export function supportsThemeFamily(family) { return NATIVE_THEMES.has(family); }
const ASSET_EXTENSIONS = new Set(['.wasm', '.scm']);
const SAVED_MODEL = { providerID: 'opencode', modelID: 'big-pickle' };
const BRIDGE_PATH = fileURLToPath(new URL('../../../tests/fixtures/terminal/pty_bridge.py', import.meta.url));

function readInputs(value) {
  const inputs = typeof value === 'string' ? JSON.parse(readFileSync(value, 'utf8')) : value;
  assert.ok(inputs && typeof inputs === 'object' && inputs.schema === 1, 'OpenCode capture requires prepared test inputs');
  assert.ok(inputs.tools?.python3 && inputs.tools?.bwrap && inputs.pi?.root, 'prepared inputs must declare Python, bwrap and the selected Pi graph');
  return inputs;
}

async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function runProcess(command, args, { cwd, env, timeoutMs = 20000, outputLimit = 4 * 1024 * 1024 } = {}) {
  return await new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const stdout = [], stderr = [];
    let size = 0, timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    const collect = (target) => (chunk) => {
      size += chunk.length;
      if (size > outputLimit) {
        child.kill('SIGKILL');
        reject(new Error(`${command} exceeded its ${outputLimit}-byte output limit`));
        return;
      }
      target.push(chunk);
    };
    child.stdout.on('data', collect(stdout));
    child.stderr.on('data', collect(stderr));
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => {
      clearTimeout(timer);
      const result = { code, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8') };
      if (timedOut) return reject(new Error(`${command} timed out after ${timeoutMs}ms`));
      if (code !== 0) return reject(new Error(`${command} exited ${code}: ${result.stderr || result.stdout}`));
      resolvePromise(result);
    });
  });
}

async function inspectBinary(binary, expectedSha256 = PINNED_SHA256) {
  assert.equal(typeof binary, 'string', 'binary must name the pinned OpenCode executable');
  assert.equal(expectedSha256, PINNED_SHA256, 'prepared OpenCode descriptor must name the pinned executable');
  const actual = realpathSync(binary), stat = statSync(actual);
  assert.ok(stat.isFile(), 'OpenCode executable must be a regular file');
  const hash = await sha256File(actual);
  assert.equal(hash, PINNED_SHA256, 'installed OpenCode executable hash differs from the pinned 1.19.5 binary');
  assert.equal(hash, expectedSha256, 'collection binary differs from the prepared OpenCode binary');
  return { path: actual, sha256: hash, bytes: stat.size };
}

async function verifyBinary(binary, env, expectedSha256 = PINNED_SHA256) {
  const executable = await inspectBinary(binary, expectedSha256);
  const versionResult = await runProcess(executable.path, ['--version'], { cwd: env.OPENCODE_TEST_HOME, env, timeoutMs: 10000, outputLimit: 4096 });
  const version = versionResult.stdout.trim().split(/\s+/).at(-1);
  assert.equal(version, PINNED_VERSION, `expected OpenCode ${PINNED_VERSION}`);
  return { ...executable, version };
}

function privateEnvironment(root, theme, variant, inputs, diffStyle = 'stacked') {
  const dirs = {
    root,
    home: join(root, 'home'),
    configHome: join(root, 'config'),
    cacheHome: join(root, 'cache'),
    dataHome: join(root, 'data'),
    stateHome: join(root, 'state'),
    runtime: join(root, 'run'),
    tmp: join(root, 'tmp'),
    config: join(root, 'config', 'opencode'),
    cache: join(root, 'cache', 'opencode'),
    data: join(root, 'data', 'opencode'),
    state: join(root, 'state', 'opencode'),
  };
  for (const path of Object.values(dirs)) mkdirSync(path, { recursive: true, mode: 0o700 });
  const configPath = join(dirs.config, 'tui.json');
  const kvPath = join(dirs.state, 'kv.json');
  writeFileSync(join(dirs.config, 'opencode.json'), '{}\n', { mode: 0o600 });
  writeFileSync(configPath, JSON.stringify({ theme, mouse: false, diff_style: diffStyle }, null, 2) + '\n', { mode: 0o600 });
  writeFileSync(kvPath, JSON.stringify({ theme, theme_mode_lock: variant, tool_details_visibility: true, sidebar: 'hide' }, null, 2) + '\n', { mode: 0o600 });
  const env = childEnv(root, {
    XDG_CONFIG_HOME: dirs.configHome,
    XDG_CACHE_HOME: dirs.cacheHome,
    XDG_DATA_HOME: dirs.dataHome,
    XDG_STATE_HOME: dirs.stateHome,
    XDG_RUNTIME_DIR: dirs.runtime,
    HOME: dirs.home,
    USERPROFILE: dirs.home,
    TMPDIR: dirs.tmp,
    TMP: dirs.tmp,
    TEMP: dirs.tmp,
    OPENCODE_DISABLE_AUTOUPDATE: '1',
    OPENCODE_DISABLE_TELEMETRY: '1',
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    OPENCODE_TEST_HOME: dirs.home,
    OPENCODE_CONFIG_DIR: dirs.config,
    OPENCODE_TUI_CONFIG: configPath,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
  }, inputs);
  return { dirs, configPath, kvPath, env };
}

export function validateTheme(theme, variant) {
  assert.equal(typeof theme, 'string', 'theme must be a native OpenCode family id');
  assert.ok(NATIVE_THEMES.has(theme), 'theme must be a built-in family in the pinned OpenCode TUI catalogue');
  assert.ok(['dark', 'light'].includes(variant), 'variant must be dark or light');
}

function validateFilename(filename) {
  assert.equal(typeof filename, 'string', 'fixture filename is required');
  assert.ok(filename.length > 0 && !filename.includes('\0') && !filename.includes('\n') && !filename.includes('\r'), 'fixture filename must be a plain relative path');
  assert.ok(!isAbsolute(filename), 'fixture filename must be relative to the isolated project');
  const components = filename.split(/[\\/]/);
  assert.ok(components.every(part => part && part !== '.' && part !== '..'), 'fixture filename may not contain empty or traversal path components');
  return components.join(sep);
}

function makeId(prefix) {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
  const bytes = randomBytes(26);
  return `${prefix}_${Array.from(bytes, byte => chars[byte % chars.length]).join('')}`;
}

function nativeSession(fixture, workspace, sessionId) {
  const now = Date.now();
  const userId = makeId('msg');
  const assistantId = makeId('msg');
  const userPartId = makeId('prt');
  const toolPartId = makeId('prt');
  const filename = validateFilename(fixture.filename);
  const filePath = join(workspace, filename);
  const isSource = fixture.kind === 'source';
  const tool = isSource ? 'write' : 'edit';
  const input = isSource
    ? { filePath, content: fixture.content }
    : { filePath, oldString: fixture.before, newString: fixture.after };
  const toolMetadata = isSource ? { diagnostics: {} } : { diff: fixture.patch };
  const session = {
    info: {
      id: sessionId,
      slug: `highlight-${fixture.id}`,
      projectID: makeId('prj'),
      directory: workspace,
      path: '.',
      title: `Highlight comparison ${fixture.id}`,
      version: PINNED_VERSION,
      time: { created: now, updated: now },
    },
    messages: [
      {
        info: {
          id: userId,
          sessionID: sessionId,
          role: 'user',
          time: { created: now },
          agent: 'build',
          model: { ...SAVED_MODEL },
        },
        parts: [{ id: userPartId, sessionID: sessionId, messageID: userId, type: 'text', text: `Render the completed ${tool} call for ${fixture.filename}.` }],
      },
      {
        info: {
          id: assistantId,
          sessionID: sessionId,
          role: 'assistant',
          time: { created: now + 1, completed: now + 2 },
          parentID: userId,
          ...SAVED_MODEL,
          mode: 'build',
          agent: 'build',
          path: { cwd: workspace, root: workspace },
          cost: 0,
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        },
        parts: [{
          id: toolPartId,
          sessionID: sessionId,
          messageID: assistantId,
          type: 'tool',
          callID: makeId('call'),
          tool,
          state: {
            status: 'completed',
            input,
            output: `${isSource ? 'Wrote' : 'Edited'} ${fixture.filename}`,
            title: `${tool} ${fixture.filename}`,
            metadata: toolMetadata,
            time: { start: now, end: now + 1 },
          },
        }],
      },
    ],
  };
  return { session, filePath };
}

const SOURCE_PROFILE_OVERRIDES = new Map([
  ['.ts', { language: 'typescript', nativeFiletype: 'typescript', parserKind: 'bundled' }],
  ['.js', { language: 'javascript', nativeFiletype: 'typescript', parserKind: 'bundled' }],
  ['.md', { language: 'markdown', nativeFiletype: 'markdown', parserKind: 'bundled' }],
  ['.sh', { language: 'bash', nativeFiletype: 'shellscript', parserKind: 'external' }],
]);

export function sourceProfileForFixture(fixture) {
  assert.equal(fixture?.kind, 'source', 'OpenCode parser profile requires a source fixture');
  const extension = extname(fixture.filename).toLowerCase(), override = SOURCE_PROFILE_OVERRIDES.get(extension);
  if (override) {
    assert.equal(fixture.language, override.language, `OpenCode has no approved ${extension} mapping for manifest language ${fixture.language}`);
    return { ...override };
  }
  assert.match(fixture.language, /^[a-z][a-z0-9_-]*$/u, 'OpenCode source fixture declares an invalid native filetype');
  return { language: fixture.language, nativeFiletype: fixture.language, parserKind: 'external' };
}

function validateFixture(fixture) {
  assert.ok(fixture && typeof fixture === 'object', 'fixture must be supplied');
  assert.equal(typeof fixture.id, 'string');
  validateFilename(fixture.filename);
  if (fixture.kind === 'source') {
    assert.equal(typeof fixture.language, 'string', 'source fixture must declare its parser language');
    assert.equal(typeof fixture.version, 'string', 'source fixture must declare its language version');
    assert.equal(typeof fixture.content, 'string');
    assert.match(fixture.sha256, /^[a-f\d]{64}$/u, 'source fixture must carry its manifest content digest');
    assert.equal(digest(fixture.content), fixture.sha256, 'source fixture content differs from its manifest digest');
    sourceProfileForFixture(fixture);
  } else if (fixture.kind === 'diff') {
    assert.equal(typeof fixture.before, 'string');
    assert.equal(typeof fixture.after, 'string');
    assert.equal(typeof fixture.patch, 'string');
    assert.match(fixture.patch, /^(?:diff --git .*\n)?--- .*\n\+\+\+ .*\n@@ /m, 'diff fixture must contain a standard unified patch');
    assert.match(fixture.patch, /(?:^|\n)[ +\\-]/, 'unified patch must contain at least one hunk row');
  } else {
    throw new Error(`unsupported OpenCode fixture kind: ${fixture.kind}`);
  }
}

export function writeSessionFixture(fixture, workspace, sessionId, sessionPath) {
  mkdirSync(workspace, { recursive: true, mode: 0o700 });
  const { session, filePath } = nativeSession(fixture, workspace, sessionId);
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  if (fixture.kind === 'source') writeFileSync(filePath, fixture.content, { mode: 0o600 });
  else writeFileSync(filePath, fixture.after, { mode: 0o600 });
  writeFileSync(sessionPath, JSON.stringify(session, null, 2) + '\n', { mode: 0o600 });
  return { session, filePath };
}

function walkAssets(root, base = root, found = []) {
  if (!existsSync(root)) return found;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) walkAssets(path, base, found);
    else if (entry.isFile() && ASSET_EXTENSIONS.has(extname(entry.name).toLowerCase())) found.push(path);
  }
  return found;
}

async function runtimeAssets(dirs) {
  const roots = [dirs.home, dirs.configHome, dirs.cacheHome, dirs.dataHome, dirs.stateHome];
  const paths = [...new Set(roots.flatMap(root => walkAssets(root)))].sort();
  const assets = [];
  for (const path of paths) {
    const stat = statSync(path);
    assets.push({ path, sha256: await sha256File(path), bytes: stat.size });
  }
  return assets;
}

function matchesNativeAsset(path, profile) {
  const name = basename(path).toLowerCase(), type = profile.nativeFiletype.toLowerCase();
  if (name.endsWith('.wasm')) return name === `tree-sitter-${type}.wasm`;
  return name === `${type}.scm` || name.startsWith(`${type}-`) && name.endsWith('.scm') ||
    name.startsWith(`${type}_`) && name.endsWith('.scm');
}

async function waitForWarmRuntimeAssets(dirs, profile, timeoutMs = 45000) {
  if (profile.parserKind === 'bundled') return runtimeAssets(dirs);
  const roots = [dirs.home, dirs.configHome, dirs.cacheHome, dirs.dataHome, dirs.stateHome];
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const paths = [...new Set(roots.flatMap(root => walkAssets(root)))];
    if (paths.some(path => extname(path).toLowerCase() === '.wasm' && matchesNativeAsset(path, profile)) &&
      paths.some(path => extname(path).toLowerCase() === '.scm' && matchesNativeAsset(path, profile))) {
      const assets = await runtimeAssets(dirs);
      verifyRuntimeAssets(assets, profile);
      return assets;
    }
    await sleep(250);
  }
  throw new Error(`OpenCode warmup acquired no matching private ${profile.nativeFiletype} WASM/highlight-query pair within ${timeoutMs}ms`);
}

function verifyPreparedRuntimeAssets(assets, prepared) {
  assert.equal(prepared?.binary?.sha256, PINNED_SHA256, 'Prepared OpenCode descriptor requires the pinned executable');
  if (assets.length === 0) return;
  assert.ok(typeof prepared.root === 'string' && isAbsolute(prepared.root), 'Prepared OpenCode root must be an absolute path');
  const root = realpathSync(prepared.root);
  assert.ok(statSync(root).isDirectory(), 'Prepared OpenCode root must be a directory');
  for (const [index, asset] of assets.entries()) {
    assert.ok(asset && typeof asset === 'object' && !Array.isArray(asset), `OpenCode runtime asset descriptor ${index} must be an object`);
    assert.ok(typeof asset.path === 'string' && isAbsolute(asset.path), `OpenCode runtime asset ${index} must use an absolute path`);
    assert.ok(Number.isSafeInteger(asset.bytes) && asset.bytes >= 0, `OpenCode runtime asset has an invalid size: ${asset.path}`);
    assert.ok(typeof asset.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(asset.sha256), `OpenCode runtime asset has an invalid SHA-256: ${asset.path}`);
    assert.ok(existsSync(asset.path), `Prepared runtime asset is missing: ${asset.path}`);
    const stat = lstatSync(asset.path);
    assert.ok(stat.isFile(), `Prepared runtime asset is not a regular file: ${asset.path}`);
    const actual = realpathSync(asset.path), relativePath = relative(root, actual);
    assert.ok(relativePath && !relativePath.startsWith(`..${sep}`) && relativePath !== '..' && !isAbsolute(relativePath),
      `Prepared runtime asset escaped the prepared OpenCode root: ${asset.path}`);
    assert.equal(stat.size, asset.bytes, `Prepared runtime asset size changed: ${asset.path}`);
    assert.equal(createHash('sha256').update(readFileSync(actual)).digest('hex'), asset.sha256,
      `Prepared runtime asset hash changed: ${asset.path}`);
  }
}

export function verifyRuntimeAssets(assets, profile, { prepared, warmupWitness } = {}) {
  assert.ok(Array.isArray(assets), 'OpenCode runtime asset inventory must be an array');
  if (prepared) verifyPreparedRuntimeAssets(assets, prepared);
  if (profile?.parserKind === 'bundled') {
    assert.equal(prepared?.openCode?.commit, OPEN_CODE_COMMIT, 'Bundled OpenCode parser evidence requires the pinned TUI source');
    assert.equal(prepared?.openTui?.commit, OPEN_TUI_COMMIT, 'Bundled OpenCode parser evidence requires the pinned renderer source');
    assert.ok(Number.isSafeInteger(warmupWitness?.frame) && warmupWitness.frame > 0 && warmupWitness.styles?.length > 1 &&
      warmupWitness.observations?.length > 0, 'Bundled OpenCode parser requires mapped foreground/font evidence from a completed frame');
    return;
  }
  if (profile?.parserKind === 'external') {
    assert.ok(assets.some(asset => extname(asset.path).toLowerCase() === '.wasm' && matchesNativeAsset(asset.path, profile)),
      `OpenCode did not persist the ${profile.nativeFiletype} Tree-sitter WASM grammar`);
    assert.ok(assets.some(asset => extname(asset.path).toLowerCase() === '.scm' && matchesNativeAsset(asset.path, profile)),
      `OpenCode did not persist the ${profile.nativeFiletype} highlight query`);
    return;
  }
  assert.ok(assets.length > 0, 'OpenCode prepared no runtime Tree-sitter WASM/query assets');
  assert.ok(assets.some(asset => extname(asset.path).toLowerCase() === '.wasm'), 'OpenCode did not persist the runtime Tree-sitter WASM grammar');
  assert.ok(assets.some(asset => extname(asset.path).toLowerCase() === '.scm'), 'OpenCode did not persist the runtime Tree-sitter query');
}

function debugPathsMatch(output, dirs) {
  const expected = new Map([
    ['home', dirs.home], ['config', dirs.config], ['cache', dirs.cache], ['data', dirs.data], ['state', dirs.state],
  ]);
  const actual = new Map(output.split(/\r?\n/).map(line => line.trim().split(/\s+/, 2)).filter(parts => parts.length === 2));
  for (const [name, path] of expected) assert.equal(actual.get(name), path, `OpenCode debug paths did not resolve the private ${name} directory`);
}

export function neutralWorkspace(parent) {
  assert.ok(isAbsolute(parent ?? ''), 'OpenCode workspace requires the explicit prepared neutral run root');
  const workspace = mkdtempSync(join(parent, 'tidy-opencode-compare-'));
  try {
    for (let current = workspace; ; current = dirname(current)) {
      assert.ok(!existsSync(join(current, '.opencode')), 'OpenCode workspace has a foreign .opencode ancestor');
      if (dirname(current) === current) break;
    }
    return workspace;
  } catch (error) {
    rmSync(workspace, { recursive: true, force: true });
    throw error;
  }
}

function sleep(ms) { return new Promise(resolvePromise => setTimeout(resolvePromise, ms)); }

class OpenCodePty {
  constructor({ inputs, binary, cwd, env, dimensions, output, networkIsolated }) {
    this.inputs = inputs;
    this.binary = binary;
    this.cwd = cwd;
    this.env = env;
    this.dimensions = dimensions;
    this.output = output;
    this.networkIsolated = networkIsolated;
    this.term = null;
    this.state = { completedRenders: 0, rendering: false };
    this.raw = [];
    this.events = [];
    this.sequence = 0;
    this.decoder = new StringDecoder('utf8');
    this.pending = '';
    this.failed = null;
  }

  async start(sessionId) {
    this.sessionId = sessionId;
    this.spawnArgs = this.networkIsolated
      ? isolatedCommand(this.binary, ['--pure', '--session', sessionId, '.'], this.inputs)
      : { command: this.binary, args: ['--pure', '--session', sessionId, '.'] };
    const xtermModule = createXterm(this.inputs);
    this.term = new xtermModule.Terminal({ cols: this.dimensions.columns, rows: this.dimensions.rows, scrollback: 3000, allowProposedApi: true });
    enableComparisonUnicode11(this.term);
    observeRenderFrames(this.term, this.state);
    this.child = spawn(toolPath('python3', this.inputs), ['-I', '-S', BRIDGE_PATH, String(this.dimensions.columns), String(this.dimensions.rows), this.cwd, this.spawnArgs.command, ...this.spawnArgs.args], {
      cwd: this.cwd,
      env: this.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.ready = new Promise((resolvePromise, reject) => {
      let stderr = '';
      this.child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
      this.child.once('error', reject);
      this.child.once('close', code => {
        this.closed = true;
        if (!this.stopping) this.failed ??= new Error(`OpenCode PTY bridge exited unexpectedly (${code}): ${stderr}`);
      });
      this.child.stdout.on('data', chunk => {
        this.pending += this.decoder.write(chunk);
        let end;
        while ((end = this.pending.indexOf('\n')) >= 0) {
          const line = this.pending.slice(0, end);
          this.pending = this.pending.slice(end + 1);
          if (!line) continue;
          let event;
          try { event = JSON.parse(line); } catch (error) { this.failed = new Error(`invalid PTY bridge event: ${error.message}`); continue; }
          this.events.push(event);
          if (event.error) this.failed = new Error(`PTY bridge: ${event.error}`);
          if (event.ready) resolvePromise(event);
          if (event.data) {
            const bytes = Buffer.from(event.data, 'base64');
            this.raw.push(bytes);
            this.term.write(bytes);
          }
        }
      });
      setTimeout(() => reject(new Error('OpenCode PTY bridge did not become ready')), 10000).unref();
    });
    return await this.ready;
  }

  check() { if (this.failed) throw this.failed; }

  async waitFrame(after, timeoutMs = 5000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      this.check();
      if (this.state.completedRenders > after && !this.state.rendering) return this.state.completedRenders;
      await sleep(20);
    }
    throw new Error(`OpenCode produced no completed synchronized render after PTY input; observed ${this.state.completedRenders} complete frames`);
  }

  async sendInput(bytes, kind) {
    this.check();
    const before = this.state.completedRenders;
    const sequence = { sequence: ++this.sequence, kind, bytes: Buffer.from(bytes).toString('base64'), frameBefore: before };
    this.events.push({ input: sequence });
    this.child.stdin.write(JSON.stringify({ input: sequence.bytes }) + '\n');
    return before;
  }

  async resize(columns, rows) {
    this.check();
    this.term.resize(columns, rows);
    const id = ++this.sequence;
    this.events.push({ resize: { id, columns, rows } });
    this.child.stdin.write(JSON.stringify({ resize: [columns, rows], id }) + '\n');
    const end = Date.now() + 3000;
    while (Date.now() < end) {
      this.check();
      if (this.events.some(event => event.resized?.[0] === columns && event.resized?.[1] === rows && event.id === id)) return;
      await sleep(10);
    }
    throw new Error(`PTY bridge did not acknowledge resize ${columns}x${rows}`);
  }

  snapshot() {
    this.check();
    const page = detachTerminalScreen(this.term);
    return { ...page, frame: this.state.completedRenders, rendering: this.state.rendering };
  }

  async stop() {
    this.stopping = true;
    if (this.child && !this.closed) {
      this.child.stdin.write(JSON.stringify({ stop: true }) + '\n');
      this.child.stdin.end();
      await new Promise(resolvePromise => {
        const timer = setTimeout(() => { this.child.kill('SIGTERM'); resolvePromise(); }, 5000);
        this.child.once('close', () => { clearTimeout(timer); resolvePromise(); });
      });
    }
    if (this.term) {
      writeFileSync(join(this.output, 'last-native-screen.json'), JSON.stringify({ ...detachTerminalScreen(this.term),
        frame: this.state.completedRenders, rendering: this.state.rendering }), { mode: 0o600 });
      this.term.dispose();
    }
    writeFileSync(join(this.output, 'raw-pty.bin'), Buffer.concat(this.raw), { mode: 0o600 });
    writeFileSync(join(this.output, 'pty-events.json'), JSON.stringify({ events: this.events, bridge: this.events.filter(event => event.shutdown || event.exit) }, null, 2) + '\n', { mode: 0o600 });
  }
}

function createXterm(inputs) {
  // Resolve the already-prepared test dependency from its owned graph, not from operator state.
  const require = createRequire(join(inputs.pi.root, 'package.json'));
  const loaded = require('@xterm/headless');
  return loaded.default ?? loaded;
}

async function importSession(binary, sessionPath, workspace, env, output) {
  const result = await runProcess(binary, ['--pure', 'import', sessionPath], { cwd: workspace, env, timeoutMs: 30000 });
  writeFileSync(join(output, 'import.stdout.txt'), result.stdout, { mode: 0o600 });
  writeFileSync(join(output, 'import.stderr.txt'), result.stderr, { mode: 0o600 });
  assert.match(result.stdout, /Imported session:/, 'OpenCode did not confirm importing the native saved session');
}

function loadPrepared(prepared) {
  if (typeof prepared === 'string') return JSON.parse(readFileSync(prepared, 'utf8'));
  if (prepared && typeof prepared === 'object' && prepared.descriptorPath && !prepared.root) return JSON.parse(readFileSync(prepared.descriptorPath, 'utf8'));
  return prepared;
}

export function validatePreparedSourceProfile(prepared, fixture) {
  const requested = fixture.kind === 'source' ? sourceProfileForFixture(fixture) : undefined;
  const profile = prepared.sourceProfile;
  if (!profile) {
    if (requested && requested.language !== 'python') {
      throw new Error('Legacy OpenCode preparation has no source profile; only Python source and diff fixtures may reuse it');
    }
    return requested;
  }
  assert.ok(['bundled', 'external'].includes(profile.parserKind), 'Prepared OpenCode parser kind is invalid');
  assert.equal(typeof profile.language, 'string', 'Prepared OpenCode language is missing');
  assert.equal(typeof profile.nativeFiletype, 'string', 'Prepared OpenCode native filetype is missing');
  const origin = profile.warmup;
  assert.ok(origin && typeof origin.fixtureId === 'string', 'Prepared OpenCode warmup provenance is missing');
  validateFilename(origin.filename);
  assert.match(origin.fixtureSha256, /^[a-f\d]{64}$/u, 'Prepared OpenCode warmup content digest is invalid');
  if (origin.manifestSha256 !== undefined) assert.match(origin.manifestSha256, /^[a-f\d]{64}$/u, 'Prepared OpenCode warmup manifest digest is invalid');
  const derived = sourceProfileForFixture({ kind: 'source', id: origin.fixtureId, filename: origin.filename, language: profile.language });
  assert.equal(profile.nativeFiletype, derived.nativeFiletype, 'Prepared OpenCode native filetype does not match its warmup language');
  assert.equal(profile.parserKind, derived.parserKind, 'Prepared OpenCode parser kind does not match its warmup language');
  if (requested) {
    assert.equal(profile.language, requested.language, `Prepared OpenCode source language mismatch: expected ${requested.language}, got ${profile.language}`);
    assert.equal(profile.nativeFiletype, requested.nativeFiletype, `Prepared OpenCode native filetype mismatch: expected ${requested.nativeFiletype}, got ${profile.nativeFiletype}`);
    assert.equal(profile.parserKind, requested.parserKind, `Prepared OpenCode parser kind mismatch: expected ${requested.parserKind}, got ${profile.parserKind}`);
  }
  return profile;
}

function verifyPreparedBundledWarmup(prepared, profile) {
  assert.ok(isAbsolute(prepared.root), 'Prepared OpenCode root must be absolute');
  const directory = join(prepared.root, 'warmup');
  const session = JSON.parse(readFileSync(join(directory, 'session.json'), 'utf8'));
  const part = session.messages.find(message => message.info.role === 'assistant')?.parts.find(value => value.type === 'tool' && value.tool === 'write');
  assert.equal(session.info.slug, `highlight-${profile.warmup.fixtureId}`, 'Prepared OpenCode warmup session identity changed');
  assert.equal(typeof part?.state?.input?.content, 'string', 'Prepared OpenCode warmup did not contain a Write source');
  assert.equal(basename(part.state.input.filePath), profile.warmup.filename, 'Prepared OpenCode warmup filename changed');
  assert.equal(digest(part.state.input.content), profile.warmup.fixtureSha256, 'Prepared OpenCode warmup content changed');
  const page = JSON.parse(readFileSync(join(directory, 'prepared-screen.json'), 'utf8'));
  assert.equal(page.width, 180, 'Prepared OpenCode warmup witness has an unexpected terminal width');
  assert.equal(page.rows, 150, 'Prepared OpenCode warmup witness has an unexpected terminal height');
  assert.equal(page.rendering, false, 'Prepared OpenCode warmup witness is not a completed frame');
  assert.ok(page.screen.some(row => row.includes('# Wrote ') && row.includes(profile.warmup.filename)), 'Prepared OpenCode warmup Write header is not visible');
  const alignment = mapOpenCodeSource(part.state.input.content, [page]);
  const witness = styledSourceWitness(part.state.input.content, page, alignment);
  assert.deepEqual(witness, profile.warmup.witness, 'Prepared OpenCode mapped style evidence changed');
  return witness;
}

function safeCopyRuntimeAssets(prepared, destinationRoot, profile, warmupWitness) {
  const assets = prepared.runtimeAssets;
  verifyRuntimeAssets(assets, profile, { prepared, warmupWitness });
  const sourceRoot = assets.length > 0 ? realpathSync(prepared.root) : undefined;
  const copied = [];
  for (const asset of assets) {
    const source = realpathSync(asset.path), relativePath = relative(sourceRoot, source);
    assert.ok(relativePath && !relativePath.startsWith(`..${sep}`) && relativePath !== '..' && !isAbsolute(relativePath),
      'runtime asset escaped the prepared OpenCode root');
    assert.ok(lstatSync(asset.path).isFile(), `prepared runtime asset is not a regular file: ${asset.path}`);
    const content = readFileSync(source);
    assert.equal(content.byteLength, asset.bytes, `prepared runtime asset size changed: ${asset.path}`);
    assert.equal(createHash('sha256').update(content).digest('hex'), asset.sha256, `prepared runtime asset hash changed: ${asset.path}`);
    const destination = join(destinationRoot, relativePath);
    mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
    writeFileSync(destination, content, { mode: 0o600 });
    copied.push({ ...asset, path: destination });
  }
  return copied;
}

async function runWarmup(root, inputs, binary, theme, variant, fixture, profile) {
  const warmOutput = join(root, 'warmup');
  const envState = privateEnvironment(root, theme, variant, inputs);
  const workspace = neutralWorkspace(inputs.runRoot);
  let pty;
  try {
    const sessionId = makeId('ses'), sessionPath = join(warmOutput, 'session.json');
    mkdirSync(warmOutput, { recursive: true, mode: 0o700 });
    writeSessionFixture(fixture, workspace, sessionId, sessionPath);
    await importSession(binary, sessionPath, workspace, envState.env, warmOutput);
    pty = new OpenCodePty({ inputs, binary, cwd: workspace, env: envState.env,
      dimensions: { columns: 180, rows: 150 }, output: warmOutput, networkIsolated: false });
    await pty.start(sessionId);
    await pty.waitFrame(0, 15000);
    const deadline = Date.now() + 30000;
    let witness, witnessPage;
    while (Date.now() < deadline) {
      const page = pty.snapshot();
      const headerSeen = page.screen.some(row => row.includes('# Wrote ') && row.includes(fixture.filename));
      if (!page.rendering && headerSeen) {
        try {
          const alignment = mapOpenCodeSource(fixture.content, [page]);
          witness = styledSourceWitness(fixture.content, page, alignment);
          if (witness) { witnessPage = page; break; }
        } catch (error) {
          if (!/Ambiguous or missing native source gutter|Incomplete source coverage/u.test(error.message)) throw error;
        }
      }
      const frame = pty.state.completedRenders;
      try { await pty.waitFrame(frame, 1000); } catch { await pty.sendInput('\x1b[5~', 'warmup-page-up'); }
    }
    assert.ok(witness && witnessPage, `OpenCode ${profile.nativeFiletype} warmup did not produce mapped foreground/font evidence`);
    await waitForWarmRuntimeAssets(envState.dirs, profile);
    writeFileSync(join(warmOutput, 'prepared-screen.json'), JSON.stringify(witnessPage), { flag: 'wx', mode: 0o600 });
    return { witness };
  } finally {
    try { await pty?.stop(); } finally { rmSync(workspace, { recursive: true, force: true }); }
  }
}

export async function prepareOpenCode({ inputs: inputValue, binary = '/usr/bin/opencode', theme, variant, output, fixture, manifestSha256 }) {
  const inputs = readInputs(inputValue);
  validateTheme(theme, variant);
  assert.ok(typeof output === 'string' && output.length > 0 && isAbsolute(output), 'prepare output must be absolute');
  if (fixture) {
    validateFixture(fixture);
    assert.equal(fixture.kind, 'source', 'OpenCode preparation requires a source fixture');
    assert.match(manifestSha256, /^[a-f\d]{64}$/u, 'source preparation requires the loaded fixture-manifest digest');
  }
  const root = resolve(output);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const themeInputs = prepareOpenCodeTheme({ inputs, output: root, theme, variant, commit: OPEN_CODE_COMMIT, version: PINNED_VERSION });
  const envState = privateEnvironment(root, theme, variant, inputs);
  const app = await verifyBinary(binary, envState.env);
  const paths = await runProcess(app.path, ['debug', 'paths'], { cwd: root, env: envState.env, timeoutMs: 10000 });
  writeFileSync(join(root, 'debug-paths.txt'), paths.stdout, { mode: 0o600 });
  debugPathsMatch(paths.stdout, envState.dirs);
  const warmupFixture = fixture ?? { kind: 'source', id: 'runtime-asset-warmup', language: 'python', version: '3.14',
    filename: 'warmup.py', content: 'def highlight_ready():\n    value = "prepared"\n    return value\n' };
  if (!warmupFixture.sha256) warmupFixture.sha256 = digest(warmupFixture.content);
  const profile = sourceProfileForFixture(warmupFixture);
  const warmupEvidence = await runWarmup(root, inputs, app.path, theme, variant, warmupFixture, profile);
  const assets = await runtimeAssets(envState.dirs);
  const descriptor = {
    schema: 1,
    application: 'OpenCode TUI',
    binary: app,
    root,
    paths: envState.dirs,
    configPath: envState.configPath,
    kvPath: envState.kvPath,
    runtimeAssets: assets,
    sourceProfile: { ...profile, warmup: { fixtureId: warmupFixture.id, filename: warmupFixture.filename,
      fixtureSha256: warmupFixture.sha256, ...(fixture ? { manifestSha256 } : {}), witness: warmupEvidence.witness } },
    themeInputs,
    openCode: { commit: OPEN_CODE_COMMIT, themeCatalogue: 'packages/tui/src/theme/index.ts' },
    openTui: { commit: OPEN_TUI_COMMIT, codeSource: OPEN_TUI_CODE_SOURCE, lines: OPEN_TUI_CODE_LINES },
    preparedAt: new Date().toISOString(),
  };
  verifyRuntimeAssets(assets, profile, { prepared: descriptor, warmupWitness: warmupEvidence.witness });
  return descriptor;
}

export function verifyThemeState(theme, variant, configPath, kvPath, nativeLog, diffStyle = 'stacked', configTheme = theme) {
  const configBytes = readFileSync(configPath), config = JSON.parse(configBytes), kv = JSON.parse(readFileSync(kvPath, 'utf8'));
  assert.equal(config.theme, configTheme, 'OpenCode immutable TUI configuration changed from its initial theme');
  assert.equal(config.mouse, false, 'OpenCode source capture must disable native mouse selection');
  assert.equal(config.diff_style, diffStyle, 'OpenCode capture must retain the declared native diff style');
  assert.equal(kv.theme, theme, 'OpenCode KV state does not select the requested native theme');
  assert.equal(kv.theme_mode_lock, variant, 'OpenCode KV variant lock does not match the requested variant');
  assert.equal(kv.tool_details_visibility, true, 'OpenCode must retain the native detailed Write view');
  assert.equal(kv.sidebar, 'hide', 'OpenCode source collection requires the native sidebar hidden');
  const evidence = { configPath, configSha256: digest(configBytes), kvPath, configTheme: config.theme, selectedFamily: kv.theme,
    themeModeLock: kv.theme_mode_lock, mouse: config.mouse, diffStyle: config.diff_style };
  if (nativeLog !== undefined) {
    const applied = nativeLog.split('\n').filter(line => line.includes('message="applying tui config"'));
    assert.ok(applied.length, 'native TUI did not confirm applying its private configuration');
    for (const line of applied) {
      const value = /\bpath=("(?:[^"\\]|\\.)*"|\S+)/.exec(line)?.[1];
      assert.equal(value?.startsWith('"') ? JSON.parse(value) : value, configPath, 'native TUI applied an undeclared configuration');
    }
    evidence.nativeApplied = { sha256: digest(nativeLog), records: applied.length };
  }
  return { family: theme, variant, evidence };
}

function compactThemeText(value) { return value.toLowerCase().replace(/[^a-z0-9]/gu, ''); }

function themePickerTitle(page) {
  for (const [row, line] of page.screen.entries()) {
    const left = line.indexOf('Themes'), right = line.indexOf('esc', left);
    if (left >= 0 && right > left) return { titleRow: row, left, right };
  }
  return undefined;
}

function themePickerLayout(page) {
  const title = themePickerTitle(page);
  if (!title) return undefined;
  const searchRow = page.screen.findIndex((line, row) => row > title.titleRow &&
    /^Search(?:\s|$)/u.test(line.slice(title.left, title.right).trim()));
  return searchRow < 0 ? undefined : { ...title, searchRow };
}

export function themePickerRows(page, layout = themePickerLayout(page)) {
  const title = themePickerTitle(page);
  if (!layout || !title || title.titleRow !== layout.titleRow || title.left !== layout.left || title.right !== layout.right) return [];
  const searchRow = page.screen.findIndex((line, row) => row > title.titleRow &&
    /^Search(?:\s|$)/u.test(line.slice(layout.left, layout.right).trim()));
  const rows = [];
  for (let row = (searchRow < 0 ? layout.searchRow : searchRow) + 1; row < page.screen.length; row++) {
    const content = page.screen[row].slice(layout.left, layout.right).trim();
    if (!content) { if (rows.length) break; continue; }
    const current = /^●\s*/u.test(content);
    const label = content.replace(/^[●›>❯→*•·]\s*/u, '').replace(/^\d+[.)]?\s+/u, '')
      .replace(/\s+(?:selected|current)$/iu, '').trim();
    const family = [...NATIVE_THEMES].find(name => compactThemeText(name) === compactThemeText(label));
    if (family) rows.push({ family, current, row, label });
    else if (rows.length) break;
  }
  return rows;
}

function themeCommandAutocompleteVisible(page) {
  return page.screen.some(line => /^\/themes\s+Switch theme(?:\s|$)/u.test(line.trim().replace(/^[┃│]\s*/u, '').trim()));
}

function themePickerVisible(page, minimumRows = 1, layout) {
  const title = themePickerTitle(page);
  return Boolean(title && (!layout || (title.titleRow === layout.titleRow && title.left === layout.left && title.right === layout.right)) &&
    themePickerRows(page, layout).length >= minimumRows);
}

async function waitForOpenCodeFrame(pty, afterFrame, predicate, description, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let observed = afterFrame, latest = pty.snapshot();
  while (Date.now() < deadline) {
    pty.check();
    if (pty.state.completedRenders > observed && !pty.state.rendering) {
      observed = pty.state.completedRenders;
      latest = pty.snapshot();
      if (!latest.rendering && predicate(latest)) return latest;
    }
    await sleep(20);
  }
  const error = new Error(`OpenCode did not reach ${description} in a completed frame after ${afterFrame}; last frame ${latest.frame}: ${latest.screen.join('\n')}`);
  error.page = latest;
  throw error;
}

export async function waitForOpenCodeTheme(pty, family, variant, envState, diffStyle, configTheme, afterFrame, pickerLayout) {
  const page = await waitForOpenCodeFrame(pty, afterFrame, current => !themePickerVisible(current, 1, pickerLayout),
    `the completed frame with the ${family}/${variant} picker closed`, 8000);
  const deadline = Date.now() + 8000;
  let kv;
  while (true) {
    pty.check();
    kv = JSON.parse(readFileSync(envState.kvPath, 'utf8'));
    if (kv.theme === family && kv.theme_mode_lock === variant) break;
    if (Date.now() >= deadline) throw new Error(`OpenCode did not persist ${family}/${variant} in KV after the picker closed`);
    await sleep(20);
  }
  const current = pty.snapshot();
  assert.ok(pty.state.completedRenders > afterFrame && !pty.state.rendering,
    `OpenCode lost the completed post-confirm frame while waiting for ${family}/${variant} KV`);
  assert.ok(Number.isSafeInteger(current.frame) && current.frame >= page.frame && current.rendering === false,
    `OpenCode current frame is not complete and monotonic after applying ${family}/${variant}`);
  assert.equal(themePickerVisible(current, 1, pickerLayout), false, `OpenCode reopened the theme picker for ${family}/${variant}`);
  return { page: current, effectiveTheme: verifyThemeState(family, variant, envState.configPath, envState.kvPath, undefined, diffStyle, configTheme) };
}

async function selectOpenCodeTheme(pty, family, variant, envState, diffStyle, configTheme, output) {
  const writeFailure = (stage, error, page) => writeFileSync(join(output, 'theme-picker-failure.json'), JSON.stringify({
    stage, error: error?.message, frame: page, inputs: pty.events.filter(event => event.input).slice(-4).map(event => event.input),
  }, null, 2), { flag: 'wx', mode: 0o600 });
  const wait = async (stage, afterFrame, predicate, description, timeoutMs = 5000) => {
    try { return await waitForOpenCodeFrame(pty, afterFrame, predicate, description, timeoutMs); }
    catch (error) { writeFailure(stage, error, error.page ?? pty.snapshot()); throw error; }
  };

  const beforeCommand = await pty.sendInput('/themes', 'type-native-theme-command');
  const autocomplete = await wait('autocomplete', beforeCommand, themeCommandAutocompleteVisible, 'the exact /themes autocomplete');
  const beforePicker = await pty.sendInput('\r', 'select-native-theme-command');
  const picker = await wait('dialog', beforePicker, page => Boolean(themePickerLayout(page)), 'the native Themes dialog with its Search field');
  const layout = themePickerLayout(picker);
  const availableRows = themePickerRows(picker, layout);
  assert.ok(availableRows.length >= 2, 'OpenCode theme dialog did not expose multiple native family rows');

  const beforeSearch = await pty.sendInput(family, `search-native-theme-${family}`);
  const selected = await wait('selection', beforeSearch, page => {
    const rows = themePickerRows(page, layout);
    return themePickerVisible(page, 1, layout) && rows.some(row => row.family === family);
  }, `the exact native family result ${family}`);
  const resultRows = themePickerRows(selected, layout);
  assert.ok(resultRows.some(row => row.family === family), `OpenCode filtered results omitted exact native family ${family}`);
  const frameBeforeSelection = pty.state.completedRenders;
  await pty.sendInput('\r', `confirm-native-theme-${family}`);
  let applied;
  try { applied = await waitForOpenCodeTheme(pty, family, variant, envState, diffStyle, configTheme, frameBeforeSelection, layout); }
  catch (error) { writeFailure('confirmation', error, error.page ?? pty.snapshot()); throw error; }
  const evidence = { method: 'native-theme-picker', command: '/themes', query: family,
    availableRows: availableRows.map(({ family: id, current }) => ({ family: id, current })),
    resultRows: resultRows.map(({ family: id, current }) => ({ family: id, current })),
    autocompleteFrame: autocomplete.frame, pickerFrame: picker.frame, selectedFrame: selected.frame, appliedFrame: applied.page.frame,
    family, variant, effectiveTheme: applied.effectiveTheme, inputs: pty.events.filter(event => event.input).slice(-4).map(event => event.input) };
  writeFileSync(join(output, 'theme-picker.json'), JSON.stringify({ evidence, picker, selected }, null, 2), { flag: 'wx', mode: 0o600 });
  return evidence;
}



async function collectOpenCodeFrame({ inputs, prepared, app, pty, fixture, family, variant, dimensions, envState,
  copiedAssets, session, diffStyle, configTheme, firstFamily, previousThemeProfile, preparedThemeProfile, oneShot = false,
  output, themeSwitch, allowEquivalentUnresolved = false }) {
  mkdirSync(output, { recursive: true, mode: 0o700 });
  const themeInputs = preparedThemeProfile ? undefined : prepareOpenCodeTheme({ inputs, output, theme: family, variant, commit: OPEN_CODE_COMMIT, version: PINNED_VERSION });
  const themeProfile = preparedThemeProfile ?? loadOpenCodeTheme({ ...prepared, root: output, themeInputs }, family, variant, OPEN_CODE_COMMIT, PINNED_VERSION);
  const themeEvidence = verifyThemeState(family, variant, envState.configPath, envState.kvPath, undefined, diffStyle, configTheme);
  if (!oneShot) writeFileSync(join(output, 'native-config-evidence.json'), JSON.stringify(themeEvidence, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const identity = { binary: app, openCode: { commit: OPEN_CODE_COMMIT }, openTui: prepared.openTui, themeInputs: themeProfile.provenance };
  let pages, readiness, diffMap, sourceMap, geometry, tabSize, tabMode, witness, preliminaryFrames = 0;
  if (fixture.kind === 'diff') {
    const deadline = Date.now() + 15000;
    let page, initial, failure;
    while (Date.now() < deadline) {
      page = pty.snapshot(); preliminaryFrames++;
      try { initial = observeOpenCodeDiff(fixture, [page], themeProfile, { allowEquivalentUnresolved }); break; }
      catch (error) { failure = error.message; }
      const before = !page.rendering && !page.screen.some(row => row.includes('← Edit ') && row.includes(fixture.filename))
        ? await pty.sendInput('\x1b[5~', `diff-header-page-up-${family}`) : pty.state.completedRenders;
      try { await pty.waitFrame(before, 1000); } catch { pty.check(); }
    }
    if (!initial) {
      if (!oneShot) assert.ok(initial, `OpenCode ${family} diff theme did not produce a ready frame: ${failure}`);
      pages = [page];
      readiness = { status: 'unresolved', reason: failure ?? 'OpenCode did not produce an observable native diff frame', preliminaryFrames };
    } else {
      const alternate = dimensions.columns === 240 ? dimensions.columns - 1 : dimensions.columns + 1;
      let before = pty.state.completedRenders;
      await pty.resize(alternate, dimensions.rows); await pty.waitFrame(before, 3000);
      before = pty.state.completedRenders;
      await pty.resize(dimensions.columns, dimensions.rows); await pty.waitFrame(before, 5000);
      const repeated = pty.snapshot(); pages = [page, repeated];
      let observation;
      try {
        assert.equal(repeated.rendering, false, `OpenCode ${family} repeated diff frame is incomplete`);
        assert.equal(repeated.width, dimensions.columns, `OpenCode ${family} diff geometry was not restored`);
        observation = observeOpenCodeDiff(fixture, pages, themeProfile, { allowEquivalentUnresolved });
      } catch (error) {
        if (!oneShot) throw error;
        readiness = { status: 'unresolved', reason: error.message, preliminaryFrames, initial: initial.readiness };
      }
      if (observation) {
        diffMap = observation.diffMap;
        readiness = { ...observation.readiness, preliminaryFrames };
        geometry = { requested: dimensions, originalFrames: pages.map(item => item.frame),
          alternate: { columns: alternate, rows: dimensions.rows }, restored: { columns: repeated.width, rows: repeated.rows, frame: repeated.frame } };
      }
    }
  } else {
    if (!firstFamily) {
      let rewound = false;
      for (let navigation = 0; navigation < 256; navigation++) {
        const page = pty.snapshot();
        let alignment;
        try { alignment = mapOpenCodeSource(fixture.content, [page]); }
        catch (error) { if (!/Ambiguous or missing native source gutter/.test(error.message)) throw error; }
        if (alignment && Math.min(...alignment.maps[0].map(range => range.line)) === 1) { rewound = true; break; }
        const before = await pty.sendInput('\x1b[5~', `source-rewind-${family}`);
        await pty.waitFrame(before, 3000);
      }
      assert.ok(rewound, `OpenCode could not return to the first source page before capturing ${family}`);
    }
    const deadline = Date.now() + 30000;
    let headerSeen = false;
    while (Date.now() < deadline) {
      const page = pty.snapshot(); preliminaryFrames++;
      headerSeen ||= page.screen.some(row => row.includes('# Wrote ') && row.includes(fixture.filename));
      let alignment;
      if (!page.rendering) {
        try { alignment = mapOpenCodeSource(fixture.content, [page]); }
        catch (error) { if (!/Ambiguous or missing native source gutter/.test(error.message)) throw error; }
      }
      if (alignment && headerSeen) witness = styledSourceWitness(fixture.content, page, alignment);
      if (witness) break;
      const before = alignment && !headerSeen ? await pty.sendInput('\x1b[5~', `source-header-page-up-${family}`) : pty.state.completedRenders;
      try { await pty.waitFrame(before, 1000); } catch { pty.check(); }
    }
    assert.ok(witness && headerSeen, `OpenCode ${family} source publication is unresolved`);
    pages = []; const maps = []; let bodyColumn, normalized;
    for (let navigation = 0; navigation < 256; navigation++) {
      const current = pty.snapshot(), alignment = mapOpenCodeSource(fixture.content, [current]);
      assert.equal(current.rendering, false, `OpenCode ${family} source frame is incomplete`);
      bodyColumn ??= alignment.bodyColumn;
      assert.equal(alignment.bodyColumn, bodyColumn, 'native Write source gutter changed during collection');
      pages.push(current); maps.push(alignment.maps[0]);
      try { normalized = normalizeSource(fixture.content, pages, maps, { tabSize: alignment.tabSize, tabMode: alignment.tabMode }); }
      catch (error) { if (!error.message.startsWith('Incomplete source coverage:')) throw error; }
      if (normalized) break;
      const before = await pty.sendInput('\x1b[6~', `source-page-down-${family}`);
      await pty.waitFrame(before, 3000);
    }
    assert.ok(normalized, 'OpenCode navigation did not expose the complete immutable source within the bounded page count');
    const alternate = dimensions.columns === 240 ? dimensions.columns - 1 : dimensions.columns + 1;
    let before = pty.state.completedRenders;
    await pty.resize(alternate, dimensions.rows); await pty.waitFrame(before, 3000);
    before = pty.state.completedRenders;
    await pty.resize(dimensions.columns, dimensions.rows); await pty.waitFrame(before, 5000);
    const repeated = pty.snapshot(), repeatedMap = mapOpenCodeSource(fixture.content, [repeated]);
    assert.equal(repeated.rendering, false, 'Repeated OpenCode source frame is incomplete');
    assert.equal(repeatedMap.bodyColumn, bodyColumn, 'repeated native frame changed source gutter');
    assert.equal(repeated.width, dimensions.columns, 'OpenCode source geometry was not restored');
    pages.push(repeated); maps.push(repeatedMap.maps[0]);
    normalized = normalizeSource(fixture.content, pages, maps, { tabSize: normalized.tabSize, tabMode: normalized.tabMode });
    const themeCheck = assessOpenCodeSourceTheme(normalized, themeProfile, previousThemeProfile);
    if (themeCheck.status !== 'ready' && !oneShot) throw new Error(themeCheck.reason);
    geometry = { requested: dimensions, originalFrames: pages.map(item => item.frame),
      alternate: { columns: alternate, rows: dimensions.rows }, restored: { columns: repeated.width, rows: repeated.rows, frame: repeated.frame } };
    sourceMap = { maps, bodyColumn, tabSize: normalized.tabSize, tabMode: normalized.tabMode };
    tabSize = normalized.tabSize; tabMode = normalized.tabMode;
    readiness = { ...themeCheck, sourceSha256: digest(fixture.content), witness, preliminaryFrames,
      sourceCoveredLines: normalized.coveredLines, repeatedSourceFrame: pages.at(-1).frame,
      fixedTheme: { theme: family, modeLock: variant, providerMountGates: 'KV.ready and Theme.ready',
        input: themeSwitch.method === 'native-theme-picker' ? '/themes, page-navigation and resize' : 'initial private TUI config, page-navigation and resize' } };
  }
  return { family, themeProfile, raw: { application: 'OpenCode TUI', identity, dimensions, session, runtimeAssets: copiedAssets,
    pages, readiness, ...(diffMap ? { diffMap } : {}), ...(sourceMap ? { sourceMap, tabSize, tabMode } : {}), ...(geometry ? { geometry } : {}),
    effectiveTheme: themeEvidence, themeSwitch, themeEvidence, viewportSequence: pty.events.filter(event => event.input || event.resize) } };
}

async function collectOpenCodeFrames({ inputs: inputValue, binary = '/usr/bin/opencode', prepared: preparedValue, fixture,
  families, variant, dimensions, output, onFrame, oneShot = false, allowEquivalentUnresolved = false }) {
  const inputs = readInputs(inputValue);
  for (const family of families) validateTheme(family, variant);
  validateFixture(fixture);
  assert.ok(dimensions && Number.isInteger(dimensions.columns) && dimensions.columns >= 24 && dimensions.columns <= 240, 'columns must be an integer from 24 to 240');
  assert.ok(Number.isInteger(dimensions.rows) && dimensions.rows >= 10 && dimensions.rows <= 150, 'rows must be an integer from 10 to 150');
  assert.ok(typeof output === 'string' && isAbsolute(output), 'collection output must be an absolute path');
  const prepared = loadPrepared(preparedValue);
  assert.equal(prepared?.schema, 1, 'invalid OpenCode prepared descriptor');
  assert.equal(prepared.openTui?.commit, OPEN_TUI_COMMIT, 'prepared OpenTUI does not match the publication protocol');
  const parserProfile = validatePreparedSourceProfile(prepared, fixture);
  const bundledWarmupWitness = parserProfile?.parserKind === 'bundled' ? verifyPreparedBundledWarmup(prepared, parserProfile) : undefined;
  if (oneShot) assert.equal(families.length, 1, 'One-shot OpenCode collection requires exactly one family');
  const oneShotThemeProfile = oneShot ? loadOpenCodeTheme(prepared, families[0], variant, OPEN_CODE_COMMIT, PINNED_VERSION) : undefined;
  verifyRuntimeAssets(prepared.runtimeAssets, parserProfile, { prepared, warmupWitness: bundledWarmupWitness });
  await inspectBinary(binary, prepared.binary.sha256);

  const captureRoot = resolve(output);
  mkdirSync(captureRoot, { recursive: true, mode: 0o700 });
  const environmentRoot = join(captureRoot, 'environment'), diffStyle = fixture.kind === 'diff' ? 'auto' : 'stacked';
  const envState = privateEnvironment(environmentRoot, families[0], variant, inputs, diffStyle);
  const originalConfig = readFileSync(envState.configPath), configTheme = families[0], originalConfigSha256 = digest(originalConfig);
  const app = await verifyBinary(binary, envState.env, prepared.binary.sha256);
  assert.equal(app.sha256, prepared.binary.sha256, 'collection binary differs from the prepared OpenCode binary');
  const copiedAssets = safeCopyRuntimeAssets(prepared, environmentRoot, parserProfile, bundledWarmupWitness), workspace = neutralWorkspace(inputs.runRoot);
  const results = [];
  let pty, stopped = false, previousThemeProfile;
  try {
    const sessionId = makeId('ses'), sessionPath = join(captureRoot, 'session.json');
    const { filePath } = writeSessionFixture(fixture, workspace, sessionId, sessionPath);
    const session = { id: sessionId, sessionPath, filePath };
    await importSession(app.path, sessionPath, workspace, envState.env, captureRoot);
    verifyThemeState(families[0], variant, envState.configPath, envState.kvPath, undefined, diffStyle, configTheme);
    pty = new OpenCodePty({ inputs, binary: app.path, cwd: workspace, env: envState.env, dimensions, output: captureRoot, networkIsolated: true });
    await pty.start(sessionId); await pty.waitFrame(0, 15000);
    for (const [index, family] of families.entries()) {
      const frameRoot = join(captureRoot, 'frames', `${String(index).padStart(2, '0')}-${family}`);
      mkdirSync(frameRoot, { recursive: true, mode: 0o700 });
      const themeSwitch = index === 0 ? { method: 'prepared-private-config', family, variant, configSha256: originalConfigSha256 }
        : await selectOpenCodeTheme(pty, family, variant, envState, diffStyle, configTheme, frameRoot);
      const frame = await collectOpenCodeFrame({ inputs, prepared, app, pty, fixture, family, variant, dimensions,
        envState, copiedAssets, session, diffStyle, configTheme, firstFamily: index === 0, previousThemeProfile,
        preparedThemeProfile: oneShotThemeProfile, oneShot, output: frameRoot, themeSwitch, allowEquivalentUnresolved });
      previousThemeProfile = frame.themeProfile;
      if (onFrame) await onFrame(frame); else results.push(frame);
    }
    await pty.stop(); stopped = true;
    const nativeLog = readFileSync(join(envState.dirs.data, 'log', 'opencode.log'), 'utf8');
    const effectiveTheme = verifyThemeState(families.at(-1), variant, envState.configPath, envState.kvPath, nativeLog, diffStyle, configTheme);
    assert.equal(digest(readFileSync(envState.configPath)), originalConfigSha256, 'OpenCode theme switching modified the immutable original TUI configuration');
    const finalAssets = await runtimeAssets(envState.dirs), assetIds = assets => assets.map(asset => `${relative(environmentRoot, asset.path)}:${asset.sha256}:${asset.bytes}`).sort();
    assert.deepEqual(assetIds(finalAssets), assetIds(copiedAssets), 'network-isolated OpenCode collection changed runtime parser assets');
    const evidencePath = join(captureRoot, oneShot ? 'native-config-evidence.json' : 'final-environment.json');
    writeFileSync(evidencePath, JSON.stringify(oneShot ? effectiveTheme : { effectiveTheme, originalConfigSha256, runtimeAssets: finalAssets }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return results;
  } finally {
    try { if (!stopped) await pty?.stop(); }
    finally { rmSync(workspace, { recursive: true, force: true }); }
  }
}

export async function collectOpenCode({ inputs, binary = '/usr/bin/opencode', prepared, fixture, theme, variant, dimensions, output }) {
  const [frame] = await collectOpenCodeFrames({ inputs, binary, prepared, fixture, families: [theme], variant, dimensions, output, oneShot: true });
  return frame.raw;
}

export async function collectOpenCodeSweep({ inputs, binary = '/usr/bin/opencode', prepared, fixture, families, variant, dimensions, output, onFrame }) {
  if (typeof onFrame !== 'function') throw new Error('Theme sweep requires an immediate frame writer');
  await collectOpenCodeFrames({ inputs, binary, prepared, fixture, families, variant, dimensions, output, onFrame,
    allowEquivalentUnresolved: fixture.kind === 'diff' });
}
