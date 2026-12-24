import '../../../fixtures/test-guard.mjs';
import { PI_RULE_BINDINGS } from '../../../../src/syntax/pi-adapter.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SourceExecution } from '../../../../src/highlighting/source-execution.ts';
import { ProviderBroker } from '../../../../src/occipital/provider.ts';
import { StdioTransport } from '../../../../src/occipital/stdio.ts';
import { CARD_ROLES, type CardRole } from '../../../../src/appearance/card-roles.ts';
import { createSemanticRuleDefinition } from '../../../../src/syntax/semantic-rules.ts';
import { fingerprintRules } from '../../../../src/occipital/wire/style-rules.ts';
import type { ConcreteStyle } from '../../../../src/appearance/style-materialization.ts';
import { readInputs, validateNative } from '../../../../scripts/test/context.mjs';
import { awaitFixture } from '../../../fixtures/contracts/await-fixture.ts';

type Check = { text: string; occurrence?: number; binding: string | null; attributes?: number; clear?: number };
type Case = { id: string; language?: string; path?: string; source: string; checks: Check[] };
const inputs = readInputs(), binary = validateNative(inputs);
const corpus: Case[] = JSON.parse(await readFile(new URL('../../../../crates/occipital/tests/fixtures/follow_pi_corpus.json', import.meta.url), 'utf8'));
const baseBindings: readonly string[] = PI_RULE_BINDINGS;
const semanticCases: Case[] = [
  {
    id: 'semantic-javascript', path: 'semantic-diff.js', source: [
      'class Box {',
      '  #items = [];',
      '  label = "items";',
      '  upper() { return this.label.toUpperCase(); }',
      '  add(obj, ...values) {',
      '    this.#items.push(...values);',
      '    this.#items.push(obj.values);',
      '  }',
      '}',
      'class Child extends Box {',
      '  upper() { return super.upper(); }',
      '}',
    ].join('\n'), checks: [
      { text: 'this', binding: 'syntax-receiver' }, { text: 'this', occurrence: 2, binding: 'syntax-receiver' },
      { text: 'this', occurrence: 3, binding: 'syntax-receiver' }, { text: 'super', binding: 'syntax-receiver' },
      { text: 'label', occurrence: 2, binding: 'syntax-variable' }, { text: 'toUpperCase', binding: 'syntax-call' },
      { text: 'upper', binding: 'syntax-primitive' }, { text: 'upper', occurrence: 2, binding: 'syntax-primitive' },
      { text: 'upper', occurrence: 3, binding: 'syntax-call' }, { text: 'add', binding: 'syntax-primitive' },
      { text: 'push', binding: 'syntax-call' }, { text: 'push', occurrence: 2, binding: 'syntax-call' },
      { text: 'values', occurrence: 2, binding: 'syntax-variable' }, { text: 'values', occurrence: 3, binding: 'syntax-variable' },
    ],
  },
  {
    id: 'semantic-typescript', path: 'semantic-diff.ts', source: [
      'class Box {',
      '  label: string = "";',
      '  size() { return this.label.trim(); }',
      '}',
      'class Child extends Box {',
      '  again() { return super.size(); }',
      '}',
      'function read(box: Box) { return box.label; }',
      'const buffer = new Uint8Array(0);',
      'const bytes = buffer.byteLength;',
      'const field = document.createElement("input");',
      'const content = field.value;',
      'const made = new Box();',
    ].join('\n'), checks: [
      { text: 'this', binding: 'syntax-receiver' }, { text: 'super', binding: 'syntax-receiver' },
      { text: 'label', binding: 'syntax-member' }, { text: 'label', occurrence: 2, binding: 'syntax-member' },
      { text: 'label', occurrence: 3, binding: 'syntax-member' }, { text: 'byteLength', binding: 'syntax-member' },
      { text: 'value', binding: 'syntax-member' }, { text: 'trim', binding: 'syntax-call' },
      { text: 'size', binding: 'syntax-primitive' }, { text: 'size', occurrence: 2, binding: 'syntax-call' },
      { text: 'again', binding: 'syntax-primitive' }, { text: 'read', binding: 'syntax-primitive' },
      { text: 'box', binding: 'syntax-parameter' }, { text: 'box', occurrence: 2, binding: 'syntax-variable' },
      { text: 'Box', occurrence: 4, binding: 'syntax-call' },
    ],
  },

  {
    id: 'semantic-nested-computed', path: 'semantic-nested-computed.ts', source: [
      'function nested(groups: { label: string }[][], box: { label: string }, key: string, size: number) {',
      '  const values = groups.map((group) => group.map((item) => item[key] + item.label));',
      '  const indexed = { [box.label]: size };',
      '  const selected = indexed[key];',
      '  return [values, selected];',
      '}',
    ].join('\n'), checks: [
      { text: 'key', binding: 'syntax-parameter' }, { text: 'key', occurrence: 2, binding: 'syntax-variable' },
      { text: 'key', occurrence: 3, binding: 'syntax-variable' }, { text: 'label', occurrence: 3, binding: 'syntax-member' },
      { text: 'label', occurrence: 4, binding: 'syntax-member' }, { text: 'box', occurrence: 2, binding: 'syntax-variable' },
      { text: 'map', binding: 'syntax-call' }, { text: 'map', occurrence: 2, binding: 'syntax-call' },
    ],
  },
  {
    id: 'semantic-named-callback-computed', path: 'semantic-named-callback-computed.ts', source: [
      'function nested(box: any, size: number) {',
      '  run(function other() {});',
      '  const obj = { label2: size, [box.label]: size };',
      '  return obj;',
      '}',
    ].join('\n'), checks: [
      { text: 'run', binding: 'syntax-call' }, { text: 'other', binding: 'syntax-primitive' },
      { text: 'label2', binding: 'syntax-property' }, { text: 'label', occurrence: 2, binding: 'syntax-member' },
    ],
  },

  {
    id: 'semantic-tsx', path: 'semantic-diff.tsx', source: [
      'class Parent {',
      '  label: string = "";',
      '  render(field: HTMLInputElement, buffer: Uint8Array) { return <span title={field.value}>{this.label.trim()}{buffer.byteLength}</span>; }',
      '}',
      'class Child extends Parent {',
      '  render(field: HTMLInputElement, buffer: Uint8Array) { return super.render(field, buffer); }',
      '}',
    ].join('\n'), checks: [
      { text: 'this', binding: 'syntax-receiver' }, { text: 'super', binding: 'syntax-receiver' },
      { text: 'label', binding: 'syntax-member' }, { text: 'label', occurrence: 2, binding: 'syntax-member' },
      { text: 'byteLength', binding: 'syntax-member' }, { text: 'value', binding: 'syntax-member' },
      { text: 'trim', binding: 'syntax-call' }, { text: 'render', binding: 'syntax-primitive' },
      { text: 'render', occurrence: 2, binding: 'syntax-primitive' }, { text: 'render', occurrence: 3, binding: 'syntax-call' },
      { text: 'title', binding: 'syntax-attribute' },
    ],
  },

  {
    id: 'semantic-embedded-html', path: 'semantic-embedded.html', source: [
      '<!doctype html>',
      '<html><body><script>',
      'class Base { propEmbedded = 1; }',
      'class Embedded extends Base {',
      '  read(input) { return super.propEmbedded + input.toUpperCase().length; }',
      '}',
      'const EMBEDDED_LOCAL = new Embedded().propEmbedded;',
      '</script></body></html>',
    ].join('\n'), checks: [
      { text: 'super', binding: 'syntax-receiver' },
      { text: 'propEmbedded', binding: 'syntax-variable' }, { text: 'propEmbedded', occurrence: 2, binding: 'syntax-variable' },
      { text: 'propEmbedded', occurrence: 3, binding: 'syntax-variable' },
      { text: 'toUpperCase', binding: 'syntax-call' }, { text: 'EMBEDDED_LOCAL', binding: 'syntax-variable' },
    ],
  },
  {
    id: 'semantic-go', path: 'semantic-diff.go', source: 'package box\ntype Box struct { Label string }\nfunc (b Box) Size(x int) int { return len(b.Label) + x }\nfunc f(b Box) int { return b.Size(2) }\nfunc method(b Box) func(int) int { return b.Size }\n', checks: [
      { text: 'Label', binding: 'syntax-member' }, { text: 'Label', occurrence: 2, binding: 'syntax-member' },
      { text: 'Size', binding: 'syntax-primitive' }, { text: 'Size', occurrence: 2, binding: 'syntax-variable' },
      { text: 'Size', occurrence: 3, binding: 'syntax-member' },
    ],
  },
  {
    id: 'semantic-java', path: 'literal.java', source: 'class Box { void f() { Object a = this; Object b = Box.class; accept(this); accept(Box.class); } }\n', checks: [
      { text: 'this', binding: 'syntax-variable' }, { text: 'this', occurrence: 2, binding: 'syntax-variable' },
      { text: 'class', occurrence: 2, binding: 'syntax-variable' }, { text: 'class', occurrence: 3, binding: 'syntax-variable' },
      { text: 'accept', binding: 'syntax-call' }, { text: 'accept', occurrence: 2, binding: 'syntax-call' },
    ],
  },
  {
    id: 'semantic-python-control', path: 'semantic-control.py', source: 'class Box:\n    def size(self, n: int) -> int:\n        return len(self.label.strip()) + n\n', checks: [
      { text: 'self', occurrence: 2, binding: 'syntax-variable' }, { text: 'label', binding: null },
    ],
  },
  {
    id: 'semantic-rust-control', path: 'semantic-control.rs', source: 'struct Boxed { label: String }\nimpl Boxed { fn size(&self, n: usize) -> usize { self.label.len() + n } }\n', checks: [
      { text: 'self', occurrence: 2, binding: 'syntax-variable' }, { text: 'label', binding: 'syntax-variable' },
      { text: 'label', occurrence: 2, binding: null }, { text: 'size', binding: 'syntax-primitive' },
    ],
  },
  {
    id: 'semantic-cpp-control', path: 'semantic-control.cpp', source: 'struct Box { int length; int size(int x) const { return this->length + x; } };\nint f(Box b) { return b.size(2); }\n', checks: [
      { text: 'this', binding: 'syntax-variable' }, { text: 'length', binding: null },
      { text: 'length', occurrence: 2, binding: 'syntax-variable' }, { text: 'size', binding: 'syntax-variable' },
      { text: 'size', occurrence: 2, binding: 'syntax-variable' },
    ],
  },
];
function contextAt(source: { contexts: number[][]; runs: number[] } | undefined, text: string, offset: number) {
  if (!source) return { id: -1, scopes: [] };
  const byte = Buffer.byteLength(text.slice(0, offset), 'utf8');
  let end = 0;
  for (let i = 0; i < source.runs.length; i += 2) {
    end += source.runs[i]!;
    if (byte < end) {
      const id = source.runs[i + 1]!;
      if (id === 0) return { id, scopes: [] };
      let scopes: number[] = [];
      for (let row = 0; row < id; row++) {
        const packed = source.contexts[row]!;
        scopes = [...scopes.slice(0, packed[0]!), ...packed.slice(1)];
      }
      return { id, scopes };
    }
  }
  return { id: -2, scopes: [] };
}

test('Follow Pi actual pinned grammar: focused bindings, nested fonts and nonvacuous negative control', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pi-scope-regression-'));
  const pipe = new StdioTransport({ command: binary.path, args: ['--stdio'], cwd: root,
    env: { ...process.env, HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, XDG_CACHE_HOME: root, XDG_RUNTIME_DIR: root }, requestDeadlineMs: 5000, terminateGraceMs: 100 });
  const broker = new ProviderBroker({ async tryShared() { return undefined; }, async acquireOwned() { return pipe; } });
  const errors: string[] = [], wireErrors: string[] = [];
  const sourceByCase = new Map<string, { contexts: number[][]; runs: number[] }>();
  let latestSource: { contexts: number[][]; runs: number[] } | undefined;
  const request = pipe.request.bind(pipe);
  pipe.request = (frame, options) => request(frame, options).then(reply => {
    if (frame.op === 'styles.resolve' && reply && typeof reply === 'object' && 'status' in reply && reply.status === 'error'
      && 'error' in reply && reply.error && typeof reply.error === 'object' && 'code' in reply.error)
      wireErrors.push(String(reply.error.code));
    const envelope = reply as { body?: { sources?: { key: string; contexts: number[][]; runs: number[] }[] } } | undefined;
    for (const source of envelope?.body?.sources ?? []) latestSource = { contexts: source.contexts, runs: source.runs };
    return reply;
  });
  const owner = new SourceExecution(broker, { deadlineMs: 5000, diagnostic(level, _area, _message, fields) {
    if (level === 'ERROR') errors.push(String(fields?.code));
  } });
  const definition = createSemanticRuleDefinition();
  const caller: ConcreteStyle = { foreground: { kind: 'rgb', r: 250, g: 0, b: 0 }, background: { kind: 'rgb', r: 1, g: 1, b: 1 }, attributes: 0 };
  const selection = { definition, bindingRevision: 1, palette: 'pi:1',
    bindings: PI_RULE_BINDINGS.map((_, slot) => ({ ink: { kind: 'rgb' as const, r: slot + 1, g: 0, b: 0 }, attributes: 0, attribute_mask: 31 })),
    roles: Object.fromEntries(CARD_ROLES.map(role => [role, caller])) as Record<CardRole, ConcreteStyle> };
  const flushAndSettle = async () => {
    owner.flush();
    assert.equal(await awaitFixture(owner.whenSettled()), true, 'source producer settled without cancellation');
  };
  const mismatches: { case: string; text: string; occurrence: number; expected: string | null; actual: string | number; fonts: number; context?: { id: number; scopes: number[] } }[] = [];
  let checked = 0, sourceDispatches = 0, styleDispatches = 0;
  const read = (key: string) => {
    const values: { red: number; attributes: number }[] = [];
    const basis = owner.displayBasis(key); assert.ok(basis, `ready ${key}: ${JSON.stringify({ work: owner.workStatus(key), controller: owner.stats(), broker: broker.stats(), errors, wireErrors })}`);
    basis.visit((_source, ranges) => ranges((from, to, style) => {
      assert.equal(style.foreground.kind, 'rgb');
      for (let i = from; i < to; i++) values[i] = { red: style.foreground.kind === 'rgb' ? style.foreground.r : -1, attributes: style.attributes };
    }));
    return values;
  };
  try {
    await awaitFixture(broker.start()); assert.equal(owner.setStyleSelection(selection), true);
    await flushAndSettle();
    for (const item of [...corpus, ...semanticCases]) {
      latestSource = undefined;
      assert.equal(owner.observe({ key: item.id, version: 1, text: item.source, complete: true,
        ...(item.language ? { language: item.language } : {}), ...(item.path ? { path: item.path } : {}) }), true, `accepted ${item.id}`);
      await flushAndSettle();
      assert.ok(latestSource, `captured SOURCE contexts for ${item.id}`);
      sourceByCase.set(item.id, latestSource);
      const values = read(item.id);
      assert.equal(values.length, item.source.length, item.id);
      for (const check of item.checks) {
        let at = -1;
        for (let occurrence = 0; occurrence < (check.occurrence ?? 1); occurrence++) {
          at = item.source.indexOf(check.text, at < 0 ? 0 : at + check.text.length);
          assert.ok(at >= 0, `fixture checkpoint exists: ${item.id} ${check.text} #${occurrence + 1}`);
        }
        const expected = check.binding === null ? 250 : baseBindings.indexOf(check.binding) + 1;
        assert.ok(expected > 0, `declared expected binding ${check.binding}`);
        for (let i = at; i < at + check.text.length; i++) {
          const value = values[i]!;
          if (value.red !== expected || check.attributes !== undefined && (value.attributes & check.attributes) !== check.attributes
            || check.clear !== undefined && (value.attributes & check.clear) !== 0) {
            mismatches.push({ case: item.id, text: check.text, occurrence: check.occurrence ?? 1, expected: check.binding,
              actual: PI_RULE_BINDINGS[value.red - 1] ?? value.red, fonts: value.attributes,
              context: contextAt(sourceByCase.get(item.id), item.source, at) });
            break;
          }
        }
        checked++;
      }
    }
    const java = semanticCases.find(item => item.id === 'semantic-java')!;
    const javaSource = sourceByCase.get(java.id); assert.ok(javaSource, 'Java SOURCE contexts were captured for the Java source key');
    const assignmentThis = contextAt(javaSource, java.source, java.source.indexOf('this'));
    const assignmentClass = contextAt(javaSource, java.source, java.source.indexOf('.class') + 1);
    const argumentStart = java.source.indexOf('accept(');
    const argumentThis = contextAt(javaSource, java.source, java.source.indexOf('this', argumentStart));
    const argumentClass = contextAt(javaSource, java.source, java.source.indexOf('.class', java.source.indexOf('accept(Box.class)')) + 1);
    assert.ok(assignmentThis.scopes.length > 0 && assignmentClass.scopes.length > 0, 'assignment receiver and class literal have native scopes');
    assert.ok(argumentThis.scopes.length > 0 && argumentClass.scopes.length > 0, 'nested receiver and class literal have native scopes');
    assert.deepEqual(assignmentThis.scopes, assignmentClass.scopes, 'Java assignment receiver and class literal retain the same native stack');
    assert.deepEqual(argumentThis.scopes, argumentClass.scopes, 'nested Java receiver and class literal retain the same native stack');
    const before = broker.stats();
    sourceDispatches = before.sourceDispatches;
    styleDispatches = before.styleDispatches;
    const bad = structuredClone(definition);
    bad.rules = bad.rules.filter(rule => !rule.path.includes('variable.function.shell'));
    const badFingerprint = fingerprintRules(bad);
    assert.equal(owner.setStyleSelection({ ...selection, definition: bad }), true);
    await flushAndSettle();
    assert.equal(owner.displayBasis('bash')?.rules, badFingerprint, 'replacement rules reached the current display');
    const bash = corpus.find(item => item.id === 'bash')!, at = bash.source.indexOf('my_command');
    assert.notEqual(read('bash')[at]!.red, PI_RULE_BINDINGS.indexOf('syntax-command') + 1, 'negative broad-variable mapping must fail command identity');
    assert.equal(broker.stats().sourceDispatches, before.sourceDispatches, 'bad rules never replay source');
    assert.deepEqual(errors, []);
  } finally { owner.dispose(); await awaitFixture(broker.dispose()); await rm(root, { recursive: true, force: true }); }
  assert.equal(owner.stats().retention.retainedBytes, 0); assert.equal(owner.stats().globalTransientBytes, 0);
  assert.equal(pipe.stats().childState, 'exited'); assert.equal(pipe.stats().ownedListeners, 0);
  console.log(JSON.stringify({ followPiRegressions: { cases: corpus.length + semanticCases.length, focusedCases: semanticCases.length,
    checked, mismatches: mismatches.length, negativeControl: true,
    sourceDispatches, styleDispatches, wireErrors, nativeSha256: binary.sha256 } }));
  console.log(JSON.stringify({ semanticDifferentiationMismatches: mismatches }));
  assert.equal(mismatches.length, 0, JSON.stringify(mismatches));
});
