import '../../../fixtures/test-guard.mjs';
import assert from 'node:assert/strict';
import { dirname, extname, resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { syntaxApplicationModules, preferenceApplicationModules, menuDataModules, menuActionModules,
  diagnosticSessionModules, presentationBindingModules, currentnessModules } from './support/application-inventory.mjs';
import { assertNamedCapabilityImports, declarationExportNames, moduleReferences, parseSource, productionFiles,
  projectPath, projectRoot, reexportedSourceNames, resolveRelativeImport, sourceExtensions } from './support/source-inspection.mjs';

const entryPath = 'src/index.ts';

function assertSyntaxChoiceImports(path, source) {
  const supported = new Set(['src/diagnostics/diagnostics.ts', 'src/host/notifications.ts', ...syntaxApplicationModules]);
  const domains = ['src/appearance/', 'src/occipital/', 'src/highlighting/', 'src/resources/', 'src/themes/'];
  const paletteInputs = new Set(['src/syntax/pi-input.ts', 'src/syntax/pi-input-owner.ts']);
  for (const reference of moduleReferences(source)) {
    const target = reference.specifier.startsWith('.') ? resolveRelativeImport(path, reference.specifier) : reference.specifier;
    const allowed = supported.has(target) || paletteInputs.has(target) || domains.some(domain => target.startsWith(domain))
      || target === '@earendil-works/pi-coding-agent' || target === '@earendil-works/pi-tui';
    assert.ok(allowed, `syntax application dependency exceeds choice/provider capabilities: ${path} -> ${reference.specifier}`);
  }
}

function assertPreferenceImports(path, source) {
  const supported = new Set(['src/application/settings.ts', 'src/diagnostics/diagnostics.ts', 'src/appearance/theme-preference.ts', 'src/application/syntax-menu.ts']);
  for (const reference of moduleReferences(source)) {
    const target = reference.specifier.startsWith('.') ? resolveRelativeImport(path, reference.specifier) : reference.specifier;
    assert.ok(supported.has(target), `preference policy imports an implementation owner instead of decisions: ${path} -> ${reference.specifier}`);
  }
}

const menuDataDependencies = new Map([
  ['src/application/menu-contract.ts', new Map([
    ['src/appearance/theme-preference.ts', { types: ['ThemePreference', 'ThemeVariant'] }],
    ['src/application/settings.ts', { types: ['Switches'] }],
    ['src/application/syntax-menu.ts', { types: ['SyntaxMenuOutcome', 'SyntaxMenuSnapshot'] }],
    ['src/diagnostics/runtime-health.ts', { types: ['RuntimeHealthSnapshot'] }],
    ['src/diagnostics/session-logging.ts', { types: ['SessionLogging'] }],
    ['src/presentation/cache/render-cache.ts', { types: ['LayoutMemory'] }],
    ['src/presentation/cache/cache-owner.ts', { types: ['PresentationCacheStats'] }],
  ])],
  ['src/application/cache-menu.ts', new Map([
    ['src/presentation/cache/render-cache.ts', { types: ['LayoutKind'] }],
    ['src/application/menu-contract.ts', { types: ['CacheMenuPage', 'CacheMenuSnapshot', 'TidyMenuPage'] }],
  ])],
  ['src/application/menu-model.ts', new Map([
    ['src/application/menu-contract.ts', { types: ['TidyMenuAction', 'TidyMenuSnapshot', 'TidyMenuPage', 'TidyMenuRow', 'TidyMenuIntent', 'TidyMenuCommandIntent'] }],
    ['src/appearance/theme-preference.ts', { types: ['ThemePreference', 'ThemeVariant'] }],
    ['src/diagnostics/debug-log.ts', { values: ['readableDiagnosticText'] }],
    ['src/rendering/text/display-path.ts', { values: ['displayPath'] }],
    ['src/themes/catalogue.ts', { values: ['THEME_FAMILIES', 'themeFamilyEntry', 'themeFamilyHasSelectableLight'] }],
    ['src/themes/selection.ts', { values: ['resolveTheme'] }],
    ['src/occipital/wire/semantic-protocol.ts', { values: ['SEMANTIC_PROTOCOL_VERSION'] }],
  ])],
]);

const menuActionDependencies = new Map([
  ['src/application/menu-contract.ts', { types: ['CacheMenuSnapshot', 'TidyMenuAction', 'TidyMenuOwner'] }],
  ['src/application/preferences.ts', { types: ['ApplicationPreferences', 'PreferenceScope', 'SwitchApplication'] }],
  ['src/application/syntax-menu.ts', { types: ['SyntaxMenuOutcome'], values: ['RETIRED_SETTINGS_ACTION'] }],
  ['src/appearance/theme-preference.ts', { types: ['ThemePreference'] }],
  ['src/diagnostics/diagnostics.ts', { types: ['DiagnosticSink'], values: ['diagnose'] }],
]);

function assertMenuDataImports(path, source) {
  assertNamedCapabilityImports(path, source, menuDataDependencies.get(path), 'menu data');
}
function assertMenuActionImports(path, source) {
  assertNamedCapabilityImports(path, source, menuActionDependencies, 'menu action policy');
}

const diagnosticSessionDependencies = new Map([
  ['@earendil-works/pi-coding-agent', { types: ['ExtensionContext'], values: ['VERSION'] }],
  ['node:module', { values: ['createRequire'] }],
  ['src/diagnostics/diagnostics.ts', { types: ['DiagnosticSink'] }],
  ['src/diagnostics/debug-log.ts', { types: ['JournalOptions'] }],
  ['src/host/notifications.ts', { values: ['notify'] }],
  ['src/diagnostics/runtime-health.ts', { values: ['RuntimeHealth'] }],
  ['src/diagnostics/session-logging.ts', { values: ['SessionLogging'] }],
]);
function assertDiagnosticSessionImports(path, source) {
  assertNamedCapabilityImports(path, source, diagnosticSessionDependencies, 'session diagnostic binding');
}
const presentationBindingDependencies = new Map([
  ['src/application/footer-session.ts', new Map([
    ['@earendil-works/pi-coding-agent', { types: ['ExtensionContext'] }],
    ['src/diagnostics/diagnostics.ts', { values: ['diagnose'], types: ['DiagnosticSink'] }],
    ['src/host/widgets/footer.ts', { values: ['FOOTER_FIELDS', 'FooterView', 'footerFirstMessage', 'footerUsage'], types: ['FooterData'] }],
    ['src/host/pi/native-bindings.ts', { types: ['NativeFooterSlot'] }],
  ])],
  ['src/application/terminal-color-session.ts', new Map([
    ['@earendil-works/pi-coding-agent', { types: ['ExtensionContext'] }],
    ['src/diagnostics/diagnostics.ts', { values: ['diagnose'], types: ['DiagnosticSink'] }],
    ['src/host/notifications.ts', { values: ['notify'] }],
    ['src/host/terminal/terminal-colors.ts', { values: ['TerminalColors', 'processTerminalDefaults'], types: ['DefaultColors', 'ColorTheme'] }],
    ['src/host/terminal/terminal-lifecycle.ts', { values: ['bindTerminalLifecycle'], types: ['TerminalLifecycle'] }],
    ['src/host/pi/native-bindings.ts', { values: ['terminalAppearanceTracking'] }],
  ])],
]);
function assertPresentationBindingImports(path, source) {
  assertNamedCapabilityImports(path, source, presentationBindingDependencies.get(path), 'application presentation binding');
}
function assertEntryPresentationBindingOwnership(path, source) {
  const resolveTarget = specifier => {
    const explicit = projectPath(resolve(dirname(resolve(projectRoot, path)), specifier));
    const planned = [explicit, `${explicit}.ts`, explicit.replace(/\.js$/u, '.ts')].find(target => presentationBindingModules.includes(target));
    return planned ?? (explicit.endsWith('.ts') ? explicit : resolveRelativeImport(path, specifier));
  };
  const implementations = new Set(['src/host/widgets/footer.ts', 'src/host/terminal/terminal-colors.ts', 'src/host/terminal/terminal-lifecycle.ts']);
  for (const reference of moduleReferences(source)) {
    if (!reference.specifier.startsWith('.')) continue;
    const target = resolveTarget(reference.specifier);
    if (reference.kind !== 'type-only' && implementations.has(target))
      throw new Error(`entry owns footer or terminal-color binding implementation: ${target} [${reference.syntax}]`);
    if (presentationBindingModules.includes(target) && reference.syntax !== 'import')
      throw new Error(`entry forwards or broadly loads application presentation binding: ${target}`);
  }
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) continue;
    const specifier = statement.moduleSpecifier.text;
    if (!specifier.startsWith('.')) continue;
    const target = resolveTarget(specifier);
    if (!presentationBindingModules.includes(target)) continue;
    const expected = target.endsWith('/footer-session.ts') ? 'FooterSession' : 'TerminalColorSession';
    const clause = statement.importClause, bindings = clause?.namedBindings;
    assert.ok(clause && !clause.name && bindings && ts.isNamedImports(bindings) && bindings.elements.length > 0
      && bindings.elements.every(element => (element.propertyName?.text ?? element.name.text) === expected),
    `entry imports observation or broad application binding authority: ${target}`);
  }
  if (declarationExportNames(source).has('terminalColorDiagnostics'))
    throw new Error('entry forwards application presentation binding: terminalColorDiagnostics');
}
const currentnessDependencies = new Map([['src/application/preferences.ts', { types: ['PreferenceScope'] }]]);
function assertCurrentnessImports(path, source) {
  assertNamedCapabilityImports(path, source, currentnessDependencies, 'application currentness scope');
}
function defaultEntryCallable(source) {
  const declaration = source.statements.find(node => ts.isFunctionDeclaration(node) && node.body
    && node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword));
  if (declaration) return declaration;
  const assignment = source.statements.find(node => ts.isExportAssignment(node) && !node.isExportEquals);
  const localDefault = source.statements
    .filter(node => ts.isExportDeclaration(node) && !node.moduleSpecifier && !node.isTypeOnly)
    .flatMap(node => node.exportClause && ts.isNamedExports(node.exportClause) ? [...node.exportClause.elements] : [])
    .find(node => node.name.text === 'default' && !node.isTypeOnly);
  let expression = assignment?.expression ?? localDefault?.propertyName ?? localDefault?.name;
  const visited = new Set();
  while (expression) {
    if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isTypeAssertionExpression(expression)
      || ts.isSatisfiesExpression(expression) || ts.isNonNullExpression(expression)) { expression = expression.expression; continue; }
    if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) return expression;
    if (!ts.isIdentifier(expression) || visited.has(expression.text)) return undefined;
    const name = expression.text; visited.add(name);
    const local = source.statements.find(node => ts.isFunctionDeclaration(node) && node.body && node.name?.text === name);
    if (local) return local;
    expression = source.statements.filter(ts.isVariableStatement).flatMap(node => [...node.declarationList.declarations])
      .find(node => ts.isIdentifier(node.name) && node.name.text === name)?.initializer;
  }
}
function assertEntryCurrentnessOwnership(path, source) {
  for (const reference of moduleReferences(source)) {
    if (!reference.specifier.startsWith('.')) continue;
    const explicit = projectPath(resolve(dirname(resolve(projectRoot, path)), reference.specifier));
    const target = [explicit, `${explicit}.ts`, explicit.replace(/\.js$/u, '.ts')].find(value => currentnessModules.includes(value));
    if (target && reference.syntax !== 'import') throw new Error('entry forwards or broadly loads application currentness scope');
  }
  const visit = node => {
    if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && node.text === 'AbortController')
      throw new Error('entry owns an application abort controller');
    ts.forEachChild(node, visit);
  };
  visit(source);
  const factory = defaultEntryCallable(source);
  for (const statement of factory?.body?.statements ?? []) {
    if (!ts.isVariableStatement(statement) || statement.declarationList.flags & ts.NodeFlags.Const) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (declaration.initializer && ts.isNumericLiteral(declaration.initializer))
        throw new Error('entry owns a mutable application numeric generation slot');
    }
  }
}
function assertEntryDiagnosticOwnership(path, source) {
  const implementations = new Set(['src/diagnostics/runtime-health.ts', 'src/diagnostics/session-logging.ts']);
  for (const reference of moduleReferences(source)) {
    if (!reference.specifier.startsWith('.')) continue;
    const target = reference.specifier.endsWith('.ts')
      ? projectPath(resolve(dirname(resolve(projectRoot, path)), reference.specifier))
      : resolveRelativeImport(path, reference.specifier);
    if (reference.kind !== 'type-only' && implementations.has(target))
      throw new Error(`entry owns session diagnostic implementation: ${target} [${reference.syntax}]`);
    if (diagnosticSessionModules.includes(target) && reference.syntax.startsWith('export'))
      throw new Error(`entry forwards session diagnostic observation: ${target} [${reference.syntax}]`);
  }
  if (declarationExportNames(source).has('debugLoggingDiagnostics'))
    throw new Error('entry forwards session diagnostic observation: debugLoggingDiagnostics');
}

test('syntax composition consumes choices and provider facts without settings publication dependencies', () => {
  const violations = [];
  for (const path of syntaxApplicationModules) {
    try { assertSyntaxChoiceImports(path, parseSource(path)); }
    catch (error) { violations.push(`${path}: ${error.message}`); }
  }
  assert.deepEqual(violations, []);
});

test('syntax choice boundary permits domain inputs and rejects persistence and application ownership routes', () => {
  const path = 'src/application/syntax-runtime.ts';
  for (const specifier of ['../appearance/theme-preference.ts', '../diagnostics/diagnostics.ts', './syntax-client.ts',
    '../highlighting/source-ports.ts', '../occipital/provider.ts', '../syntax/pi-input-owner.ts']) {
    assert.doesNotThrow(() => assertSyntaxChoiceImports(path,
      parseSource(path, `import { type Model, implementation as alias } from '${specifier}';`)));
  }
  for (const specifier of ['./settings.ts', './preferences.ts', '../index.ts', '../menu/tidy-menu.ts', 'node:fs', 'fs/promises',
    '@earendil-works/pi-coding-agent/dist/bundle/cli.js']) {
    const forbidden = [
      `import { implementation as alias } from '${specifier}';`,
      `import { type Model, implementation } from '${specifier}';`,
      `import type { Model } from '${specifier}';`,
      `import * as implementation from '${specifier}';`,
      `import '${specifier}';`,
      `export { implementation } from '${specifier}';`,
      `export type { Model } from '${specifier}';`,
      `export * from '${specifier}';`,
      `type Model = import('${specifier}').Model;`,
      `const implementation = import('${specifier}');`,
      `const implementation = require('${specifier}');`,
      `import implementation = require('${specifier}');`,
    ];
    for (const text of forbidden) {
      assert.throws(() => assertSyntaxChoiceImports(path, parseSource(path, text)), /exceeds choice\/provider capabilities/);
    }
  }
});


test('preference authority imports data and persistence without native or application implementation back-links', () => {
  const violations = [];
  for (const path of preferenceApplicationModules) {
    try { assertPreferenceImports(path, parseSource(path)); }
    catch (error) { violations.push(`${path}: ${error.message}`); }
  }
  assert.deepEqual(violations, []);
});

test('preference import policy accepts its actual data ports and rejects every native implementation route', () => {
  const path = 'src/application/preferences.ts';
  for (const specifier of ['./settings.ts', '../diagnostics/diagnostics.ts', '../appearance/theme-preference.ts', './syntax-menu.ts'])
    assert.doesNotThrow(() => assertPreferenceImports(path, parseSource(path, `import { type Model, implementation as alias } from '${specifier}';`)));
  for (const specifier of ['./syntax-client.ts', './syntax-runtime.ts', '../highlighting/source-execution.ts',
    '../occipital/provider.ts', '../index.ts', '../host/pi/native-session.ts', '../menu/tidy-menu.ts', 'node:fs', '@earendil-works/pi-coding-agent']) {
    for (const text of [
      `import { implementation as alias } from '${specifier}';`,
      `import { type Model, implementation } from '${specifier}';`,
      `import type { Model } from '${specifier}';`,
      `import * as implementation from '${specifier}';`,
      `import '${specifier}';`,
      `export { implementation } from '${specifier}';`,
      `export type { Model } from '${specifier}';`,
      `export * from '${specifier}';`,
      `type Model = import('${specifier}').Model;`,
      `const implementation = import('${specifier}');`,
      `const implementation = require('${specifier}');`,
      `import implementation = require('${specifier}');`,
    ]) assert.throws(() => assertPreferenceImports(path, parseSource(path, text)), /preference policy imports an implementation owner/);
  }
});


test('fixed menu contracts have one application data owner without overlay forwarding', () => {
  const overlayPath = 'src/menu/tidy-menu.ts', contractPath = 'src/application/menu-contract.ts';
  const names = ['TidyMenuAction', 'TidyMenuSnapshot', 'CacheMenuSnapshot', 'TidyMenuOwner'];
  const overlay = parseSource(overlayPath);
  for (const name of names) assert.equal(declarationExportNames(overlay).has(name), false,
    `overlay implementation must not own the shared ${name} contract`);
  const contract = parseSource(contractPath);
  for (const name of names) assert.ok(declarationExportNames(contract).has(name), `missing canonical ${name}`);
  assert.equal(reexportedSourceNames(overlayPath, contractPath, overlay).size, 0,
    'overlay implementation must not forward the moved menu contracts');
  for (const path of productionFiles().filter(path => sourceExtensions.has(extname(path)) && path !== contractPath)) {
    const declarations = declarationExportNames(parseSource(path));
    for (const name of names) assert.equal(declarations.has(name), false, `${path} duplicates the shared ${name} contract`);
  }
});

test('fixed menu models depend only on canonical data and named pure display helpers', () => {
  for (const path of menuDataModules) assertMenuDataImports(path, parseSource(path));
});

test('menu data boundary accepts narrow data and helpers without granting their implementation owners', () => {
  const contract = 'src/application/menu-contract.ts', model = 'src/application/menu-model.ts', cache = 'src/application/cache-menu.ts';
  for (const text of [
    "import type { ThemePreference as Choice } from '../appearance/theme-preference.ts';",
    "import type { Switches } from './settings.ts';",
    "type Snapshot = import('./syntax-menu.ts').SyntaxMenuSnapshot;",
    "import type { LayoutMemory } from '../presentation/cache/render-cache.ts';",
    "import type { PresentationCacheStats } from '../presentation/cache/cache-owner.ts';"
  ]) assert.doesNotThrow(() => assertMenuDataImports(contract, parseSource(contract, text)), text);
  for (const text of [
    "import { readableDiagnosticText as safe } from '../diagnostics/debug-log.ts';",
    "import { THEME_FAMILIES, themeFamilyEntry as family, themeFamilyHasSelectableLight } from '../themes/catalogue.ts';",
  ]) assert.doesNotThrow(() => assertMenuDataImports(model, parseSource(model, text)), text);
  assert.doesNotThrow(() => assertMenuDataImports(cache, parseSource(cache,
    "import type { CacheMenuSnapshot } from './menu-contract.ts';")));
  for (const path of [contract, model, cache]) {
    for (const specifier of ['../menu/tidy-menu.ts', '../index.ts', './preferences.ts', './syntax-runtime.ts',
      '../host/pi/native-bindings.ts', '../highlighting/source-execution.ts', '@earendil-works/pi-tui']) {
      for (const text of [
        `import { implementation as alias } from '${specifier}';`,
        `import type { Shape } from '${specifier}';`,
        `import { type Shape, implementation } from '${specifier}';`,
        `export type { Shape } from '${specifier}';`,
        `type Shape = import('${specifier}').Shape;`,
        `const implementation = import('${specifier}');`,
        `const implementation = require('${specifier}');`,
        `import implementation = require('${specifier}');`,
      ]) assert.throws(() => assertMenuDataImports(path, parseSource(path, text)), /menu data imports/);
    }
  }
  for (const [path, text] of [
    [contract, "import { ExtensionSettings } from './settings.ts';"],
    [contract, "import type { ExtensionSettings } from './settings.ts';"],
    [contract, "import { PresentationCacheOwner } from '../presentation/cache/cache-owner.ts';"],
    [cache, "import { RenderCache } from '../presentation/cache/render-cache.ts';"],
    [cache, "import type { PresentationCacheOwner } from '../presentation/cache/cache-owner.ts';"],
    [model, "import { readableDiagnosticText, TextJournal } from '../diagnostics/debug-log.ts';"],
    [model, "import * as journal from '../diagnostics/debug-log.ts';"],
    [model, "type Logger = typeof import('../diagnostics/debug-log.ts').TextJournal;"],
  ]) assert.throws(() => assertMenuDataImports(path, parseSource(path, text)), /menu data (imports|requires)/);
});


test('menu action policy depends on scoped application capabilities rather than concrete runtime owners', () => {
  for (const path of menuActionModules) assertMenuActionImports(path, parseSource(path));
});

test('menu action dependency boundary accepts named policy data but rejects service and UI authority', () => {
  const path = menuActionModules[0];
  for (const text of [
    "import type { CacheMenuSnapshot, TidyMenuAction as Action, TidyMenuOwner } from './menu-contract.ts';",
    "import type { ApplicationPreferences, PreferenceScope, SwitchApplication } from './preferences.ts';",
    "import { RETIRED_SETTINGS_ACTION as closed, type SyntaxMenuOutcome } from './syntax-menu.ts';",
    "import { diagnose as record, type DiagnosticSink as Sink } from '../diagnostics/diagnostics.ts';",
    "import type { ThemePreference } from '../appearance/theme-preference.ts';",
    "type Scope = import('./preferences.ts').PreferenceScope;",
  ]) assertMenuActionImports(path, parseSource(path, text));
  for (const text of [
    "import { ApplicationPreferences } from './preferences.ts';",
    "import type { PreferenceStore } from './preferences.ts';",
    "import { diagnose, reportRuntime } from '../diagnostics/diagnostics.ts';",
    "import * as diagnostics from '../diagnostics/diagnostics.ts';",
    "import type * as preferences from './preferences.ts';",
    "import preferences from './preferences.ts';",
    "import './syntax-menu.ts';",
    "export { RETIRED_SETTINGS_ACTION } from './syntax-menu.ts';",
    "export type { PreferenceScope } from './preferences.ts';",
    "const preferences = await import('./preferences.ts');",
    "const preferences = require('./preferences.ts');",
    "import preferences = require('./preferences.ts');",
    "type Preferences = typeof import('./preferences.ts').ApplicationPreferences;",
    "type Logger = import('../diagnostics/session-logging.ts').SessionLogging;",
    "import { SessionLogging as Writer } from '../diagnostics/session-logging.ts';",
    "import type { SessionLogging } from '../diagnostics/session-logging.ts';",
    "import { SyntaxRuntime } from './syntax-runtime.ts';",
    "import { ExtensionSettings } from './settings.ts';",
    "import type { SourceExecution } from '../highlighting/source-execution.ts';",
    "import type { PresentationCacheOwner } from '../presentation/cache/cache-owner.ts';",
    "import { RenderCache } from '../presentation/cache/render-cache.ts';",
    "import { OccipitalProvider } from '../occipital/provider.ts';",
    "import { NativeSession } from '../host/pi/native-session.ts';",
    "import { TidyMenu } from '../menu/tidy-menu.ts';",
    "import { menuSnapshot } from './menu-model.ts';",
    "import type { ExtensionContext } from '@earendil-works/pi-coding-agent';",
    "import type { Container } from '@earendil-works/pi-tui';",
    "import { installTidyUi } from '../index.ts';",
  ]) assert.throws(() => assertMenuActionImports(path, parseSource(path, text)), /menu action policy (imports|requires)/);
});


test('session diagnostic binding owns only health and journal observation dependencies', () => {
  for (const path of diagnosticSessionModules) assertDiagnosticSessionImports(path, parseSource(path));
});

test('entry assembles diagnostic binding without owning health, journals or debug forwarding', () => {
  assertEntryDiagnosticOwnership(entryPath, parseSource(entryPath));
});

test('diagnostic binding import boundary permits explicit observers but rejects operational ownership', () => {
  const path = diagnosticSessionModules[0];
  for (const text of [
    "import { VERSION, type ExtensionContext } from '@earendil-works/pi-coding-agent';",
    "import { createRequire } from 'node:module';",
    "import { SessionLogging as Journal } from '../diagnostics/session-logging.ts';",
    "import { RuntimeHealth } from '../diagnostics/runtime-health.ts';",
    "import type { DiagnosticSink as Sink } from '../diagnostics/diagnostics.ts';",
    "type Context = import('@earendil-works/pi-coding-agent').ExtensionContext;",
    "import type { JournalOptions } from '../diagnostics/debug-log.ts';",
    "import { notify } from '../host/notifications.ts';",
  ]) assertDiagnosticSessionImports(path, parseSource(path, text));
  for (const text of [
    "import { diagnose } from '../diagnostics/diagnostics.ts';",
    "import * as health from '../diagnostics/runtime-health.ts';",
    "import { RuntimeHealth as Health, type RuntimeIssue } from '../diagnostics/runtime-health.ts';",
    "type Health = typeof import('../diagnostics/runtime-health.ts').RuntimeHealth;",
    "import { TextJournal } from '../diagnostics/debug-log.ts';",
    "import '../diagnostics/session-logging.ts';",
    "export { SessionLogging } from '../diagnostics/session-logging.ts';",
    "const health = import('../diagnostics/runtime-health.ts');",
    "const health = require('../diagnostics/runtime-health.ts');",
    "import health = require('../diagnostics/runtime-health.ts');",
    "import { SyntaxRuntime } from './syntax-runtime.ts';",
    "import { ApplicationPreferences } from './preferences.ts';",
    "import { ExtensionSettings } from './settings.ts';",
    "import type { TidyMenuOwner } from './menu-contract.ts';",
    "import type { SourceExecution } from '../highlighting/source-execution.ts';",
    "import type { TidyUiController } from '../index.ts';",
    "import { NativeSession } from '../host/pi/native-session.ts';",
    "import type { FooterView } from '../host/widgets/footer.ts';",
    "import { TerminalColors } from '../host/terminal/terminal-colors.ts';",
    "import type { Container } from '@earendil-works/pi-tui';",
    "import { ToolExecutionComponent } from '@earendil-works/pi-coding-agent';",
    "import * as fs from 'node:fs/promises';",
  ]) assert.throws(() => assertDiagnosticSessionImports(path, parseSource(path, text)), /session diagnostic binding (imports|requires)/);
});

test('entry diagnostic ownership boundary accepts composition and rejects implementation loads and forwarders', () => {
  for (const text of [
    "import { SessionDiagnostics as Observations } from './application/diagnostic-session.ts';",
    "import type { RuntimeHealth } from './diagnostics/runtime-health.ts';",
    "import type { SessionLogging } from './diagnostics/session-logging.ts';",
  ]) assertEntryDiagnosticOwnership(entryPath, parseSource(entryPath, text));
  for (const text of [
    "import { RuntimeHealth as Health } from './diagnostics/runtime-health.ts';",
    "import { RuntimeHealth } from './diagnostics/runtime-health.js';",
    "const journal = require('./diagnostics/session-logging');",
    "import * as logging from './diagnostics/session-logging.ts';",
    "import { type RuntimeIssue, RuntimeHealth } from './diagnostics/runtime-health.ts';",
    "export { SessionLogging } from './diagnostics/session-logging.ts';",
    "const logging = import('./diagnostics/session-logging.ts');",
    "const logging = require('./diagnostics/session-logging.ts');",
    "import logging = require('./diagnostics/session-logging.ts');",
    "export { debugLoggingDiagnostics as status } from './application/diagnostic-session.ts';",
    "export { debugLoggingDiagnostics } from './application/../application/diagnostic-session.ts';",
    "export type { SessionDiagnostics } from './application/diagnostic-session.ts';",
    "export function debugLoggingDiagnostics() {}",
  ]) assert.throws(() => assertEntryDiagnosticOwnership(entryPath, parseSource(entryPath, text)), /entry (owns|forwards) session diagnostic/);
});


test('application footer and terminal bindings import only their named observation and lifecycle capabilities', () => {
  for (const path of presentationBindingModules) assertPresentationBindingImports(path, parseSource(path));
});

test('entry delegates footer and terminal lifetimes without implementing or forwarding their observations', () => {
  assertEntryPresentationBindingOwnership(entryPath, parseSource(entryPath));
});

test('presentation binding capability controls reject owner bags and retain exact native fact exceptions', () => {
  for (const [path, dependencies] of presentationBindingDependencies) {
    for (const [target, bindings] of dependencies) {
      const specifier = target.startsWith('src/') ? `../${target.slice(4)}` : target;
      for (const name of bindings.values ?? []) assert.doesNotThrow(() => assertPresentationBindingImports(path,
        parseSource(path, `import { ${name} as allowed } from '${specifier}';`)));
      for (const name of bindings.types ?? []) assert.doesNotThrow(() => assertPresentationBindingImports(path,
        parseSource(path, `import type { ${name} as Allowed } from '${specifier}';`)));
    }
    for (const specifier of ['./preferences.ts', './syntax-runtime.ts', '../index.ts', '../highlighting/source-execution.ts',
      './settings.ts', '../presentation/cache/render-cache.ts', '../menu/tidy-menu.ts', './menu-contract.ts', '../host/pi/native-session.ts']) {
      for (const snippet of [`import { Owner as alias } from '${specifier}';`, `import type { Owner } from '${specifier}';`,
        `import { type Model, Owner } from '${specifier}';`, `export * from '${specifier}';`,
        `const owner = import('${specifier}');`, `const owner = require('${specifier}');`,
        `type Owner = import('${specifier}').Owner;`]) {
        assert.throws(() => assertPresentationBindingImports(path, parseSource(path, snippet)), /application presentation binding/);
      }
    }
    assert.throws(() => assertPresentationBindingImports(path,
      parseSource(path, "import { observeFooterSlot } from '../host/pi/native-bindings.ts';")), /application presentation binding/);
  }
  assert.throws(() => assertPresentationBindingImports(presentationBindingModules[0],
    parseSource(presentationBindingModules[0], "import { terminalAppearanceTracking } from '../host/pi/native-bindings.ts';")), /application presentation binding/);
});

test('entry binding controls cover alternate paths, mixed imports and renamed debug forwarding', () => {
  assert.doesNotThrow(() => assertEntryPresentationBindingOwnership(entryPath,
    parseSource(entryPath, "import type { DefaultColors } from './host/terminal/terminal-colors.ts';")));
  for (const suffix of ['.ts', '.js', '']) {
    for (const [name, file] of [['FooterSession', 'footer-session'], ['TerminalColorSession', 'terminal-color-session']]) {
      const specifier = `./application/../application/${file}${suffix}`;
      assert.doesNotThrow(() => assertEntryPresentationBindingOwnership(entryPath,
        parseSource(entryPath, `import { ${name} as Binding } from '${specifier}';`)));
      for (const snippet of [`import { terminalColorDiagnostics as renamed } from '${specifier}'; export { renamed as probe };`,
        `import { ${name}, terminalColorDiagnostics } from '${specifier}';`, `import * as Binding from '${specifier}';`,
        `export { ${name} } from '${specifier}';`, `const Binding = require('${specifier}');`,
        `const Binding = import('${specifier}');`]) {
        assert.throws(() => assertEntryPresentationBindingOwnership(entryPath, parseSource(entryPath, snippet)), /entry/);
      }
    }
  }
  for (const specifier of ['./host/widgets/footer.ts', './host/terminal/terminal-colors.ts', './host/terminal/terminal-lifecycle.ts']) {
    for (const snippet of [`import { Implementation as alias } from '${specifier}';`,
      `import { type Model, Implementation } from '${specifier}';`, `export * from '${specifier}';`,
      `const implementation = require('${specifier}');`, `const implementation = import('${specifier}');`]) {
      assert.throws(() => assertEntryPresentationBindingOwnership(entryPath, parseSource(entryPath, snippet)), /entry owns/);
    }
  }
  assert.throws(() => assertEntryPresentationBindingOwnership(entryPath,
    parseSource(entryPath, 'export function terminalColorDiagnostics() {}')), /entry forwards/);
});


test('application currentness scope consumes only the existing preference-scope type', () => {
  for (const path of currentnessModules) assertCurrentnessImports(path, parseSource(path));
});

test('entry borrows currentness without another abort owner or factory-level numeric generation', () => {
  assertEntryCurrentnessOwnership(entryPath, parseSource(entryPath));
});

test('currentness boundary controls reject service and abort authorities without banning immutable captured tokens', () => {
  const path = currentnessModules[0];
  assert.doesNotThrow(() => assertCurrentnessImports(path, parseSource(path, "import type { PreferenceScope as Scope } from './preferences.ts';")));
  for (const snippet of ["import { ApplicationPreferences } from './preferences.ts';", "import * as Preferences from './preferences.ts';",
    "import { type PreferenceScope, ApplicationPreferences } from './preferences.ts';", "import { notify } from '../host/notifications.ts';",
    "import type { ExtensionContext } from '@earendil-works/pi-coding-agent';", "import type { NativeSession } from '../host/pi/native-session.ts';",
    "import { RuntimeHealth } from '../diagnostics/runtime-health.ts';", "import type { SourceExecution } from '../highlighting/source-execution.ts';",
    "export * from './preferences.ts';", "const preferences = require('./preferences.ts');", "const preferences = import('./preferences.ts');",
    "type Owner = import('./preferences.ts').ApplicationPreferences;"]) {
    assert.throws(() => assertCurrentnessImports(path, parseSource(path, snippet)), /application currentness scope/);
  }
  assert.doesNotThrow(() => assertEntryCurrentnessOwnership(entryPath, parseSource(entryPath,
    'export default function tidyUi() { const captured = 0; let label = ""; return captured; }')));
  assert.doesNotThrow(() => assertEntryCurrentnessOwnership(entryPath, parseSource(entryPath,
    'export function installTidyUi() { let instrumentation = 0; }')));
  for (const snippet of ['export default function tidyUi() { let generation = 0; }',
    'const Controller = AbortController;', 'const Controller = globalThis["AbortController"];']) {
    assert.throws(() => assertEntryCurrentnessOwnership(entryPath, parseSource(entryPath, snippet)), /entry owns/);
  }
  for (const suffix of ['.ts', '.js', '']) {
    const specifier = `./application/../application/scope${suffix}`;
    assert.doesNotThrow(() => assertEntryCurrentnessOwnership(entryPath,
      parseSource(entryPath, `import { ApplicationScope as Scope } from '${specifier}';`)));
    for (const snippet of [`export * from '${specifier}';`, `export { ApplicationScope as Scope } from '${specifier}';`,
      `const Scope = require('${specifier}');`, `const Scope = import('${specifier}');`]) {
      assert.throws(() => assertEntryCurrentnessOwnership(entryPath, parseSource(entryPath, snippet)), /entry forwards/);
    }
  }
});

for (const [form, snippet] of [
  ['renamed declaration', 'export default function entry() { let generation = 0; }'],
  ['anonymous declaration', 'export default function () { let generation = 0; }'],
  ['arrow expression', 'export default () => { let generation = 0; };'],
  ['referenced callable', 'const entry = () => { let generation = 0; }; export default entry;'],
  ['local function export list', 'function tidyUi() { let generation = 0; } export { tidyUi as default };'],
  ['local arrow export list', 'const entry = () => { let generation = 0; }; export { entry as default };'],
  ['string-named export list', "const entry = () => { let generation = 0; }; export { entry as 'default' };"],
  ['parenthesized assertion', 'export default ((() => { let generation = 0; }) as (() => void));'],
  ['type assertion', 'export default <(() => void)>(() => { let generation = 0; });'],
  ['satisfies expression', 'export default (() => { let generation = 0; }) satisfies (() => void);'],
  ['nonnull expression', 'export default (() => { let generation = 0; })!;'],
  ['local alias chain', 'const core = () => { let generation = 0; }; const entry = core; export default entry;'],
  ['local function expression', 'const entry = function () { let generation = 0; }; export default entry;'],
]) {
  test(`entry currentness rejects a second generation in the ${form} default export`, () => {
    assert.throws(() => assertEntryCurrentnessOwnership(entryPath, parseSource(entryPath, snippet)),
      /entry owns a mutable application numeric generation slot/);
  });
}

test('entry currentness does not confuse an unrelated named helper with the actual default entry', () => {
  assert.doesNotThrow(() => assertEntryCurrentnessOwnership(entryPath, parseSource(entryPath,
    'function tidyUi() { let instrumentation = 0; } export default function entry() { const captured = 0; return captured; }')));
});


test('entry currentness resolves a local default export list without taking ownership of an unrelated helper', () => {
  assert.doesNotThrow(() => assertEntryCurrentnessOwnership(entryPath, parseSource(entryPath,
    'function tidyUi() { let instrumentation = 0; } const entry = () => { const captured = 0; return captured; }; export { entry as default };')));
});
