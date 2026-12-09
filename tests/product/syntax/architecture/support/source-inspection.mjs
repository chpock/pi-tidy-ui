import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const sourceRoot = resolve(projectRoot, 'src');
export const sourceExtensions = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const sourceTypes = [ts.ScriptKind.TS, ts.ScriptKind.TSX, ts.ScriptKind.TS, ts.ScriptKind.TS,
  ts.ScriptKind.JS, ts.ScriptKind.JSX, ts.ScriptKind.JS, ts.ScriptKind.JS];

export function projectPath(path) {
  return relative(projectRoot, path).split(sep).join('/');
}

export function productionFiles(directory = sourceRoot) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return productionFiles(path);
    return entry.isFile() ? [projectPath(path)] : [];
  }).sort();
}

export function parseSource(path, text) {
  if (text === undefined) {
    const absolute = resolve(projectRoot, path);
    assert.ok(existsSync(absolute), `required migrated source module is missing: ${path}`);
    text = readFileSync(absolute, 'utf8');
  }
  const extension = extname(path);
  const index = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'].indexOf(extension);
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, sourceTypes[index] ?? ts.ScriptKind.TS);
  assert.deepEqual(source.parseDiagnostics, [], `cannot parse ${path}`);
  return source;
}

function hasModifier(node, modifier) {
  return ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(item => item.kind === modifier) === true;
}

export function declarationExportNames(source) {
  const names = new Set();
  for (const statement of source.statements) {
    if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.add(declaration.name.text);
      }
    } else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)
      || ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)
      || ts.isEnumDeclaration(statement)) && statement.name) {
      names.add(statement.name.text);
    }
  }
  for (const statement of source.statements) {
    if (!ts.isExportDeclaration(statement) || !statement.exportClause || !ts.isNamedExports(statement.exportClause)) continue;
    for (const element of statement.exportClause.elements) names.add(element.name.text);
  }
  return names;
}

export function reexportedSourceNames(sourcePath, targetPath, source = parseSource(sourcePath)) {
  const names = new Set();
  const importedLocals = new Map();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)
      || !statement.moduleSpecifier.text.startsWith('.')
      || resolveRelativeImport(sourcePath, statement.moduleSpecifier.text) !== targetPath) continue;
    const clause = statement.importClause;
    if (!clause) continue;
    if (clause.name) importedLocals.set(clause.name.text, 'default');
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const element of clause.namedBindings.elements) {
        importedLocals.set(element.name.text, element.propertyName?.text ?? element.name.text);
      }
    } else if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
      importedLocals.set(clause.namedBindings.name.text, '*');
    }
  }
  for (const statement of source.statements) {
    if (!ts.isExportDeclaration(statement)) continue;
    if (statement.moduleSpecifier) {
      if (!ts.isStringLiteral(statement.moduleSpecifier) || !statement.moduleSpecifier.text.startsWith('.')
        || resolveRelativeImport(sourcePath, statement.moduleSpecifier.text) !== targetPath) continue;
      if (!statement.exportClause || ts.isNamespaceExport(statement.exportClause)) {
        names.add('*');
      } else if (ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) names.add(element.propertyName?.text ?? element.name.text);
      }
    } else if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements) {
        const imported = importedLocals.get(element.propertyName?.text ?? element.name.text);
        if (imported !== undefined) names.add(imported);
      }
    }
  }
  return names;
}

function namedBindingsKind(bindings) {
  if (!bindings || !ts.isNamedImports(bindings) && !ts.isNamedExports(bindings)) return { hasValue: Boolean(bindings), hasType: false };
  const elements = bindings.elements;
  return {
    hasValue: elements.length === 0 || elements.some(element => !element.isTypeOnly),
    hasType: elements.some(element => element.isTypeOnly),
  };
}

function bindingKind(clause, isTypeOnly = false) {
  if (isTypeOnly || clause?.isTypeOnly) return 'type-only';
  if (!clause) return 'value';
  const named = namedBindingsKind(clause.namedBindings);
  const hasValue = Boolean(clause.name) || named.hasValue;
  if (!hasValue) return 'type-only';
  return named.hasType ? 'mixed' : 'value';
}

function exportKind(declaration) {
  if (declaration.isTypeOnly) return 'type-only';
  const clause = declaration.exportClause;
  if (!clause || !ts.isNamedExports(clause)) return 'value';
  const named = namedBindingsKind(clause);
  if (!named.hasValue) return 'type-only';
  return named.hasType ? 'mixed' : 'value';
}

export function moduleReferences(source, { includeComputed = false } = {}) {
  const references = [];
  const add = (node, kind, syntax) => {
    if (ts.isStringLiteralLike(node)) references.push({ specifier: node.text, kind, syntax });
    else if (includeComputed) references.push({ specifier: `<computed ${syntax}>`, kind, syntax });
  };
  const visit = node => {
    if (ts.isImportDeclaration(node)) add(node.moduleSpecifier, bindingKind(node.importClause), 'import');
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier) add(node.moduleSpecifier, exportKind(node), 'export');
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) add(node.argument.literal, 'type-only', 'import-type');
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length > 0) {
      add(node.arguments[0], 'value', 'dynamic-import');
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)
      && node.expression.text === 'require' && node.arguments.length > 0) {
      add(node.arguments[0], 'value', 'require');
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node.moduleReference.expression, 'value', 'import-equals');
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return references;
}

function existingFile(path) {
  try { return statSync(path).isFile(); } catch { return false; }
}

function importCandidates(importer, specifier) {
  const base = resolve(dirname(resolve(projectRoot, importer)), specifier);
  const candidates = new Set();
  if (existingFile(base)) candidates.add(base);
  const extension = extname(specifier);
  const substitutions = {
    '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'],
  };
  if (extension) {
    if (!candidates.size) for (const replacement of substitutions[extension] ?? []) {
      const candidate = base.slice(0, -extension.length) + replacement;
      if (existingFile(candidate)) candidates.add(candidate);
    }
  } else {
    for (const candidateExtension of [...sourceExtensions, '.json']) {
      const candidate = base + candidateExtension;
      if (existingFile(candidate)) candidates.add(candidate);
      const indexCandidate = resolve(base, `index${candidateExtension}`);
      if (existingFile(indexCandidate)) candidates.add(indexCandidate);
    }
  }
  return [...candidates].sort();
}

export function resolveRelativeImport(importer, specifier) {
  const candidates = importCandidates(importer, specifier);
  assert.equal(candidates.length, 1,
    `${candidates.length ? 'ambiguous' : 'unresolved'} relative source import ${specifier} in ${importer}${candidates.length ? `: ${candidates.map(projectPath).join(', ')}` : ''}`);
  return projectPath(candidates[0]);
}

export function targetsRelativeModule(importer, node, target) {
  return Boolean(node) && ts.isStringLiteralLike(node) && node.text.startsWith('.')
    && resolveRelativeImport(importer, node.text) === target;
}

export function importTypeName(qualifier) {
  if (!qualifier) return undefined;
  if (ts.isIdentifier(qualifier)) return qualifier.text;
  return ts.isQualifiedName(qualifier) ? qualifier.right.text : undefined;
}

export function assertNamedCapabilityImports(path, source, dependencies, label) {
  const rule = specifier => dependencies.get(specifier.startsWith('.') ? resolveRelativeImport(path, specifier) : specifier);
  const allowed = (dependency, name, typeOnly) => (dependency?.[typeOnly ? 'types' : 'values'] ?? []).includes(name);
  for (const reference of moduleReferences(source)) {
    assert.ok(['import', 'import-type'].includes(reference.syntax) && rule(reference.specifier),
      `${label} imports ownership or broad module authority: ${path} -> ${reference.specifier} [${reference.syntax}]`);
  }
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const clause = statement.importClause, bindings = clause?.namedBindings;
    assert.ok(!clause?.name && bindings && ts.isNamedImports(bindings) && bindings.elements.length,
      `${label} requires explicit data or helper capabilities: ${path}`);
    for (const element of bindings.elements) assert.ok(allowed(rule(statement.moduleSpecifier.text),
      element.propertyName?.text ?? element.name.text, clause.isTypeOnly || element.isTypeOnly),
    `${label} imports an implementation capability: ${path} -> ${statement.moduleSpecifier.text}`);
  }
  const visit = node => {
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)) {
      assert.ok(!node.isTypeOf && allowed(rule(node.argument.literal.text), importTypeName(node.qualifier), true),
        `${label} imports an implementation capability: ${path} -> ${node.argument.literal.text}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}
