import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { hermesRuntime } from './native-release-policy.ts';

export { hermesRuntime };

export const hermesIntlEvidence = {
  supported: ['DateTimeFormat', 'NumberFormat'],
  unsupported: ['RelativeTimeFormat'],
  unverified: ['Collator', 'PluralRules', 'Segmenter', 'DisplayNames', 'ListFormat', 'DurationFormat'],
} as const;

const supportedMembers: ReadonlySet<string> = new Set(hermesIntlEvidence.supported);
const globalRoots: ReadonlySet<string> = new Set(['globalThis', 'global', 'self', 'window']);
const evaluationNames: ReadonlySet<string> = new Set(['eval', 'Function']);
const reachingNames: ReadonlySet<string> = new Set(['Intl', 'eval', 'Function', 'constructor']);
const keyedReaders: ReadonlySet<string> = new Set(['Reflect.get', 'Reflect.has', 'Reflect.getOwnPropertyDescriptor']);
const permittedOperators: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.InKeyword,
]);
const gateSourcePath = path.join('release', 'hermes-intl-gate.ts');

type Wrapper = ts.ParenthesizedExpression | ts.AsExpression | ts.NonNullExpression | ts.SatisfiesExpression | ts.TypeAssertion;

function scriptKindOf(fileName: string): ts.ScriptKind {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (lower.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(lower)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function isAssignmentTarget(node: ts.Node): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.left === node) return true;
  return (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) && parent.initializer === node;
}

export function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(?:[cm]?[jt]sx?|cts|mts)$/i.test(name) && !/\.test\.(?:[cm]?[jt]sx?|cts|mts)$/i.test(name) ? [full] : [];
  });
}

export function productionSourceFiles(sourceRoot: string): string[] {
  const gateFile = path.resolve(sourceRoot, gateSourcePath);
  return sourceFiles(sourceRoot).filter((file) => path.resolve(file) !== gateFile);
}

function memberName(access: ts.PropertyAccessExpression | ts.ElementAccessExpression): string | undefined {
  if (ts.isPropertyAccessExpression(access)) return access.name.text;
  return ts.isStringLiteralLike(access.argumentExpression) ? access.argumentExpression.text : undefined;
}

function isWrapper(node: ts.Node): node is Wrapper {
  return ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node);
}

function outermostWrapper(node: ts.Node): ts.Node {
  let current = node;
  for (;;) {
    const parent = current.parent;
    if (parent && isWrapper(parent) && parent.expression === current) current = parent;
    else if (parent && ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.CommaToken && parent.right === current) current = parent;
    else return current;
  }
}

function calleeText(call: ts.CallExpression | ts.NewExpression): string | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) return `${callee.expression.text}.${callee.name.text}`;
  return undefined;
}

function isNameSite(node: ts.Node): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return true;
  if (ts.isQualifiedName(parent)) return true;
  if (ts.isJsxAttribute(parent) && parent.name === node) return true;
  if ((ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertySignature(parent)
    || ts.isMethodDeclaration(parent) || ts.isMethodSignature(parent) || ts.isEnumMember(parent)
    || ts.isGetAccessorDeclaration(parent) || ts.isSetAccessorDeclaration(parent)) && parent.name === node) return true;
  if ((ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent))
    && (parent.name === node || (ts.isBindingElement(parent) && parent.propertyName === node))) return true;
  return false;
}

function inTypePosition(node: ts.Node): boolean {
  return ts.findAncestor(node, ts.isTypeNode) !== undefined;
}

function isTypeofOperand(access: ts.Node): boolean {
  const context = outermostWrapper(access).parent;
  return context !== undefined && ts.isTypeOfExpression(context);
}

function declaresName(scope: ts.Node, name: string): boolean {
  if (ts.isFunctionLike(scope) && scope.parameters.some((parameter) => ts.isIdentifier(parameter.name) && parameter.name.text === name)) return true;
  const statements: readonly ts.Statement[] = ts.isBlock(scope) || ts.isSourceFile(scope) || ts.isModuleBlock(scope) ? scope.statements : [];
  return statements.some((statement) => (ts.isVariableStatement(statement)
    && statement.declarationList.declarations.some((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === name))
    || ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === name)
    || (ts.isImportDeclaration(statement) && statement.importClause?.name?.text === name));
}

function isShadowed(identifier: ts.Identifier): boolean {
  for (let scope: ts.Node | undefined = identifier.parent; scope !== undefined; scope = scope.parent) {
    if (declaresName(scope, identifier.text)) return true;
  }
  return false;
}

export function hermesIntlViolations(source: string, fileName = 'snippet.ts'): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, scriptKindOf(fileName));
  const violations: string[] = [];
  const report = (node: ts.Node, message: string) => {
    violations.push(`${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}: ${message}`);
  };

  const checkBindingPattern = (pattern: ts.ObjectBindingPattern) => {
    for (const element of pattern.elements) {
      if (element.dotDotDotToken) {
        report(element, 'rest destructuring copies every Intl member');
        continue;
      }
      const key = element.propertyName ?? element.name;
      if (ts.isComputedPropertyName(key)) {
        report(element, 'computed destructuring of Intl');
        continue;
      }
      if (!ts.isIdentifier(key) && !ts.isStringLiteral(key) && !ts.isNumericLiteral(key)) continue;
      if (!supportedMembers.has(key.text)) report(element, `destructures Intl.${key.text}, which is not in the Hermes-supported set`);
    }
  };

  const checkIntlValue = (expression: ts.Node): void => {
    const site = outermostWrapper(expression);
    const parent = site.parent;
    if (parent && (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === site) {
      const name = memberName(parent);
      if (name === undefined) report(parent, 'dynamic Intl member access');
      else if (!supportedMembers.has(name) && !isTypeofOperand(parent)) report(parent, `Intl.${name} is not in the Hermes-supported set`);
      return;
    }
    if (parent && ts.isVariableDeclaration(parent) && parent.initializer === site && ts.isObjectBindingPattern(parent.name)) {
      checkBindingPattern(parent.name);
      return;
    }
    if (parent && ts.isTypeOfExpression(parent)) return;
    report(site, 'the Intl object is used as a value');
  };

  const checkGlobalValue = (expression: ts.Node): void => {
    const site = outermostWrapper(expression);
    const parent = site.parent;
    if (!parent) return;
    if (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) {
      if (parent.expression !== site) {
        report(site, 'a global object is used as a property key');
        return;
      }
      const name = memberName(parent);
      if (name === undefined) report(parent, 'dynamic access on a global object');
      else if (name === 'Intl') checkIntlValue(parent);
      else if (globalRoots.has(name)) checkGlobalValue(parent);
      else if (reachingNames.has(name)) report(parent, `${name} read from a global object can reach Intl or dynamic evaluation`);
      return;
    }
    if (ts.isTypeOfExpression(parent)) return;
    if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
      const name = calleeText(parent);
      const key = parent.arguments?.[1];
      const literalKeyRead = ts.isCallExpression(parent) && name !== undefined && keyedReaders.has(name)
        && parent.arguments?.[0] === site && key !== undefined && ts.isStringLiteralLike(key) && !reachingNames.has(key.text);
      if (!literalKeyRead) report(site, `a global object is passed to ${name ?? 'a call'}`);
      return;
    }
    if (ts.isBinaryExpression(parent) && permittedOperators.has(parent.operatorToken.kind)) return;
    if (ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken) return;
    if (ts.isConditionalExpression(parent) && parent.condition === site) return;
    report(site, 'a global object is used as a value');
  };

  const checkShadowedRootIntl = (identifier: ts.Identifier): void => {
    const parent = identifier.parent;
    if (parent && (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === identifier && memberName(parent) === 'Intl') checkIntlValue(parent);
  };

  const scan = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) && !ts.isImportDeclaration(node.parent) && reachingNames.has(node.text)) {
      report(node, `string key "${node.text}" can reach Intl or dynamic evaluation`);
    }
    if (ts.isObjectLiteralExpression(node) && isAssignmentTarget(node)) {
      for (const property of node.properties) {
        if (ts.isSpreadAssignment(property)) continue;
        const key = property.name;
        const keyText = ts.isIdentifier(key) || ts.isStringLiteral(key) ? key.text : undefined;
        if (keyText !== undefined && reachingNames.has(keyText)) report(property, `assigns through ${keyText}, which can reach Intl or dynamic evaluation`);
      }
    }
    if (ts.isObjectBindingPattern(node)) {
      for (const element of node.elements) {
        const key = element.propertyName ?? element.name;
        const keyText = ts.isIdentifier(key) || ts.isStringLiteral(key) ? key.text : undefined;
        if (keyText !== undefined && reachingNames.has(keyText)) report(element, `destructures ${keyText}, which can reach Intl or dynamic evaluation`);
      }
    }
    if (ts.isIdentifier(node) && !isNameSite(node) && !inTypePosition(node)) {
      if (globalRoots.has(node.text)) {
        if (isShadowed(node)) checkShadowedRootIntl(node);
        else checkGlobalValue(node);
      } else if (node.text === 'Intl' && !isShadowed(node)) checkIntlValue(node);
      else if (evaluationNames.has(node.text) && !isShadowed(node)) report(node, `${node.text} can evaluate strings that reach Intl`);
    }
    if (node.kind === ts.SyntaxKind.ThisKeyword && ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node && node.parent.name.text === 'Intl') {
      checkIntlValue(node.parent);
    }
    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && memberName(node) === 'constructor') {
      report(node, 'a constructor property can reach the Function constructor');
    }
    ts.forEachChild(node, scan);
  };
  scan(file);
  return violations;
}
