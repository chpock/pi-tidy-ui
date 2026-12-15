// Exercise packaged providers with offline transports and a minimal interactive host.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { bedrock } from './hashline-bedrock.mjs';

const model = { id: 'offline', name: 'offline', provider: 'openai', api: 'openai-responses',
  baseUrl: 'https://offline.invalid/v1', reasoning: false, input: ['text'], contextWindow: 8192, maxTokens: 1024,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
const noop = () => {};
const item = args => ({ type: 'function_call', name: 'edit', id: 'item', call_id: 'call', arguments: args });
const delta = text => ({ type: 'response.function_call_arguments.delta', delta: text });
const patch = path => `[${path}#1234]\nPUT 1:\n+`.padEnd(200, 'x');
const initial = JSON.stringify({ patch: patch('one.ts') }).slice(0, -2);
const replacement = JSON.stringify({ patch: patch('two.ts') + 'abcdefghij' });
const final = JSON.stringify({ patch: patch('end.ts') + 'abcdefghij' });

// Hold the next network chunk until the component receives the previous one. Pi's partial is live.
async function responses(ai, visit, header) {
  let source, requests = 0;
  const body = new ReadableStream({ start(controller) { source = controller; } });
  const fetch = async () => {
    requests++;
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  };
  const events = ai.stream(model, { messages: [{ role: 'user', content: 'offline', timestamp: 0 }] },
    { apiKey: 'sk-offline', fetch, maxRetries: 0 });
  const steps = [
    { type: 'response.output_item.added', item: item('') },
    delta(header ? JSON.stringify({ patch: '[one.ts'.padEnd(200, 'a') }).slice(0, -2) : initial), delta('abcdefghij'),
    delta('",' + replacement.slice(1)), { type: 'response.output_item.done', item: item(final) },
    { type: 'response.completed', response: { status: 'completed', output: [] } },
  ];
  function send() {
    const event = steps.shift();
    assert.ok(event, 'unexpected extra provider milestone');
    source.enqueue(Buffer.from(`data: ${JSON.stringify({ output_index: 0, ...event })}\n\n`));
    if (!steps.length) source.close();
  }
  send();
  for await (const event of events) {
    if (event.type === 'error') throw new Error(`Offline provider error: ${event.error.errorMessage?.slice(0, 200)}`);
    if (!event.type.startsWith('toolcall_')) continue;
    await visit(event);
    send();
  }
  assert.equal(requests, 1);
  assert.equal(steps.length, 0);
}

// Observe the parser's own changes independently of the extension. Never supply evidence to the extension.
function observeHost(ai) {
  const prototype = ai.StreamingJsonParser?.prototype;
  const changes = new WeakMap(), snapshots = new WeakMap();
  if (!prototype) return { snapshots, restore: noop };
  const { append, snapshot } = prototype;
  prototype.append = function (text) {
    const result = append.call(this, text);
    const patchChanges = result.filter(c => c.path.length === 1 && c.path[0] === 'patch');
    if (patchChanges.length) changes.set(this, patchChanges.map(c => c.kind));
    return result;
  };
  prototype.snapshot = function () {
    const value = snapshot.call(this);
    if (value && typeof value === 'object' && !snapshots.has(value)) snapshots.set(value, changes.get(this));
    changes.delete(this);
    return value;
  };
  return { snapshots, restore() { Object.assign(prototype, { append, snapshot }); } };
}

async function exercise({ ai, pi, support }, { host, copy, header, sibling, feed = responses } = {}) {
  const { InteractiveMode, ToolExecutionComponent } = pi;
  const { cardInputTheme, installTidyUi, plain, Root, Text } = support;
  const root = new Root(), rows = [], work = [], layout = [];
  const view = { isInitialized: true, footer: { invalidate: noop }, programStatus: { handleEvent: noop },
    maybeShowThinkingDropNotice: noop, maybeShowCacheMissNotice: noop,
    streamingComponent: { updateContent: noop }, pendingTools: new Map(), chatContainer: root, ui: root,
    sessionManager: { getCwd: () => '/project' }, settingsManager: { getShowImages: () => false, getImageWidthCells: () => 60 },
    getRegisteredToolDefinition: () => ({ renderCall: () => new Text('NATIVE', 0, 0) }), toolOutputExpanded: false };
  const controller = host ? undefined : installTidyUi(root, () => cardInputTheme, {
    observeHashlineWork: ({ parsed, compared, continued }) => work.push({ parsed, compared, continued }),
    observeHashlineLayout: phase => layout.push(phase),
  });
  try {
    if (controller) assert.equal(controller.active, true);
    await feed(ai, async event => {
      const message = copy ? structuredClone(event.partial) : event.partial;
      let update = event;
      if (sibling && event.type === 'toolcall_end') {
        // Deliver the corrected first value only in a sibling's update, before message_end.
        const partial = { ...message, content: [...message.content, { type: 'toolCall', name: 'edit', id: 'other', arguments: {} }] };
        update = { type: 'toolcall_start', contentIndex: 1, partial };
      }
      await InteractiveMode.prototype.handleEvent.call(view, { type: 'message_update', message: update === event ? message : update.partial,
        assistantMessageEvent: update });
      const tool = view.pendingTools.get(message.content[0].id);
      assert.ok(tool instanceof ToolExecutionComponent);
      if (event.type === 'toolcall_start') { work.length = 0; layout.length = 0; return; }
      if (event.type === 'toolcall_end') {
        // The host finalizes every pending owner at message_end, not at toolcall_end.
        assert.equal(tool.argsComplete, false);
        if (sibling) {
          assert.ok(view.pendingTools.has('other'));
          assert.equal(tool.args.patch.slice(1, 7), 'end.ts');
          rows.push(tool.render(120).map(plain).join('').trim().slice(0, 100));
          return;
        }
        await InteractiveMode.prototype.handleEvent.call(view, { type: 'message_end', message });
        assert.equal(tool.argsComplete, true);
      }
      const entry = { path: tool.args.patch.slice(1, 7), units: tool.args.patch.length,
        changes: host?.snapshots.get(tool.args), work: work.splice(0) };
      if (controller) {
        entry.preparation = layout.splice(0);
        entry.label = tool.render(320).map(plain).join('').trim().slice(0, 240);
        entry.firstPaint = layout.splice(0);
        tool.render(320);
        entry.warmPaint = layout.splice(0);
        tool.render(120);
        tool.render(121);
        entry.resize = layout.splice(0);
        tool.render(320);
        layout.length = 0;
        assert.equal(work.length, 0, 'initial paint, warm paint and resize must not read the patch');
      }
      rows.push(entry);
    }, header);
    return rows;
  } finally { controller?.restore(); }
}

function loseReplacementSignal(prototype) {
  const original = prototype.append, seen = new WeakSet();
  const wrapped = function (...args) {
    return original.apply(this, args).map(change => {
      if (change.kind !== 'set' || change.path.length !== 1 || change.path[0] !== 'patch') return change;
      if (seen.has(this)) return { ...change, kind: 'append' };
      seen.add(this);
      return change;
    });
  };
  prototype.append = wrapped;
  return () => { if (prototype.append === wrapped) prototype.append = original; };
}

function snapshotDelivery({ ai, pi, support }) {
  const root = new support.Root(), work = [];
  const caller = id => {
    const tool = new pi.ToolExecutionComponent('edit', id, {}, {},
      { renderCall: () => new support.Text('NATIVE', 0, 0) }, root, '/project');
    root.addChild(tool);
    return tool;
  };
  const first = caller('first'), second = caller('second');
  const control = support.installTidyUi(root, () => support.cardInputTheme, { observeHashlineWork: event => work.push(event) });
  try {
    const A = new ai.StreamingJsonParser(), B = new ai.StreamingJsonParser();
    const sample = (tool, snapshot) => {
      tool.updateArgs(snapshot);
      const label = tool.render(140).map(support.plain).join('').trim();
      return { label, work: work.splice(0) };
    };
    A.append('{"patch":"[name\\u00');
    const old = A.snapshot();
    const firstSnapshot = sample(first, old);
    B.append('{"patch":"[other');
    const sibling = sample(second, B.snapshot());
    const unchanged = sample(first, old);
    A.append('23literal');
    A.append('\\u0023');
    A.append('1234]');
    const current = A.snapshot();
    const buffered = sample(first, current);
    const revisited = sample(first, old);
    const resumed = sample(first, current);
    A.append('","preview":false}');
    const extra = sample(first, A.snapshot());
    const edited = { patch: '[before' };
    sample(first, edited);
    edited.patch = '[after_'; // Equal length, no proof that this object still contains its previous value.
    const mutation = sample(first, edited);
    const editedParser = new ai.StreamingJsonParser();
    editedParser.append('{"patch":"[before');
    const stamped = editedParser.snapshot();
    sample(first, stamped);
    stamped.patch = '[after_';
    const stampedMutation = sample(first, stamped);
    const scale = (count, copy) => {
      const parser = new ai.StreamingJsonParser(); parser.append(initial);
      const live = caller(`scale-${count}-${copy}`);
      const deliver = () => { const snapshot = parser.snapshot(); return sample(live, copy ? { ...snapshot } : snapshot); };
      deliver();
      let parsed = 0, compared = 0, label;
      for (let i = 0; i < count; i++) {
        parser.append('abcdefghij');
        const current = deliver(); label = current.label;
        for (const entry of current.work) { parsed += entry.parsed; compared += entry.compared; }
      }
      return { parsed, compared, label };
    };
    return { initial: firstSnapshot, sibling, unchanged, buffered, revisited, resumed, extra, mutation, stampedMutation,
      fast: [scale(40, false), scale(80, false)], prefix: [scale(40, true), scale(80, true)] };
  } finally { control.restore(); }
}

export default async function (bindings) {
  bindings.pi.initTheme('dark', false);
  const report = {};
  try {
    const host = observeHost(bindings.ai);
    try {
      report.host = await exercise(bindings, { host });
      report.disconnected = await exercise(bindings, { host, copy: true });
    } finally { host.restore(); }
    report.normal = await exercise(bindings);
    report.copied = await exercise(bindings, { copy: true });
    report.header = await exercise(bindings, { header: true });
    report.headerCopy = await exercise(bindings, { header: true, copy: true });
    report.sibling = (await exercise(bindings, { sibling: true })).at(-1);
    const feed = (ai, visit) => bedrock(ai, visit, model, initial, replacement);
    const bedrockHost = observeHost(bindings.ai);
    try { report.bedrockHost = await exercise(bindings, { host: bedrockHost, feed }); }
    finally { bedrockHost.restore(); }
    report.bedrock = await exercise(bindings, { feed });
    report.bedrockCopy = await exercise(bindings, { feed, copy: true });
    if (bindings.ai.StreamingJsonParser) {
      const restore = loseReplacementSignal(bindings.ai.StreamingJsonParser.prototype);
      try { report.lostReset = await exercise(bindings); }
      finally { restore(); }
      report.delivery = snapshotDelivery(bindings);
    }
  } catch (error) {
    report.failure = String(error.stack ?? error).slice(0, 1500);
  }
  writeFileSync(process.env.HASHLINE_REPORT, JSON.stringify(report));
  process.exit(report.failure ? 1 : 0);
}
