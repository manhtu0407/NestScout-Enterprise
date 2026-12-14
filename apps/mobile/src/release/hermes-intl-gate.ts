import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export const hermesRuntime = { reactNative: '0.88.2', hermesCompiler: '260318099.0.5' } as const;

export const hermesIntlEvidence = {
  supported: ['DateTimeFormat', 'NumberFormat'],
  unsupported: ['RelativeTimeFormat'],
  unverified: ['Collator', 'PluralRules', 'Segmenter', 'DisplayNames', 'ListFormat', 'DurationFormat'],
} as const;

const hermesSupportedIntlMembers: ReadonlySet<string> = new Set(hermesIntlEvidence.supported);
const globalObjectNames: ReadonlySet<string> = new Set(['globalThis', 'global', 'self', 'window']);
const dynamicEvaluationNames: ReadonlySet<string> = new Set(['eval', 'Function']);
const globalKeyedReaders: ReadonlySet<string> = new Set(['Reflect.get', 'Reflect.getOwnPropertyDescriptor', 'Reflect.has']);
const gateSourcePath = path.join('release', 'hermes-intl-gate.ts');

type ObjectKind = 'intl' | 'global';
type Wrapper = ts.ParenthesizedExpression | ts.AsExpression | ts.NonNullExpression | ts.SatisfiesExpression | ts.TypeAssertion;

export function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(?:ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

export function productionSourceFiles(sourceRoot: string): string[] {
  return sourceFiles(sourceRoot).filter((file) => !file.endsWith(gateSourcePath));
}

function memberName(access: ts.PropertyAccessExpression | ts.ElementAccessExpression): string | undefined {
  if (ts.isPropertyAccessExpression(access)) return access.name.text;
  return ts.isStringLiteralLike(access.argumentExpression) ? access.argumentExpression.text : undefined;
}

function isWrapper(node: ts.Node): node is Wrapper {
  return ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node);
}

function stripWrappers(node: ts.Expression): ts.Expression {
  let current = node;
  for (;;) {
    if (isWrapper(current)) current = current.expression;
    else if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.CommaToken) current = current.right;
    else return current;
  }
}

function reachesGlobal(expression: ts.Expression): boolean {
  let current = stripWrappers(expression);
  for (;;) {
    if (ts.isIdentifier(current)) return globalObjectNames.has(current.text);
    if (!ts.isPropertyAccessExpression(current) && !ts.isElementAccessExpression(current)) return false;
    const name = memberName(current);
    if (name !== undefined && globalObjectNames.has(name)) return true;
    current = stripWrappers(current.expression);
  }
}

function objectKind(node: ts.Node): ObjectKind | undefined {
  if (ts.isIdentifier(node)) {
    if (node.text === 'Intl') return 'intl';
    return globalObjectNames.has(node.text) ? 'global' : undefined;
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const base = stripWrappers(node.expression);
    const name = memberName(node);
    const globalBase = reachesGlobal(base);
    if (name === 'Intl' && (globalBase || base.kind === ts.SyntaxKind.ThisKeyword)) return 'intl';
    if (name !== undefined && globalObjectNames.has(name) && globalBase) return 'global';
  }
  return undefined;
}

function calleeText(call: ts.CallExpression | ts.NewExpression): string | undefined {
  const callee = stripWrappers(call.expression);
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) return `${callee.expression.text}.${callee.name.text}`;
  return undefined;
}

function isNameSite(node: ts.Node): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return true;
  if (ts.isQualifiedName(parent)) return true;
  if ((ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertySignature(parent)
    || ts.isMethodDeclaration(parent) || ts.isMethodSignature(parent) || ts.isEnumMember(parent)
    || ts.isGetAccessorDeclaration(parent) || ts.isSetAccessorDeclaration(parent)) && parent.name === node) return true;
  if ((ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent))
    && (parent.name === node || (ts.isBindingElement(parent) && parent.propertyName === node))) return true;
  return false;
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
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const violations: string[] = [];
  const report = (node: ts.Node, message: string) => {
    violations.push(`${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}: ${message}`);
  };
  const checkBindingPattern = (pattern: ts.ObjectBindingPattern, kind: ObjectKind) => {
    for (const element of pattern.elements) {
      if (element.dotDotDotToken) {
        report(element, kind === 'intl' ? 'rest destructuring copies every Intl member' : 'rest destructuring of a global object may copy Intl');
        continue;
      }
      const key = element.propertyName ?? element.name;
      if (ts.isComputedPropertyName(key)) {
        report(element, 'computed destructuring of Intl');
        continue;
      }
      if (!ts.isIdentifier(key) && !ts.isStringLiteral(key) && !ts.isNumericLiteral(key)) continue;
      if (kind === 'intl' && !hermesSupportedIntlMembers.has(key.text)) report(element, `destructures Intl.${key.text}, which is not in the Hermes-supported set`);
      if (kind === 'global' && key.text === 'Intl') report(element, 'destructures Intl from a global object');
    }
  };
  const reportGlobalEscape = (node: ts.Node, site: ts.Node, parent: ts.Node | undefined) => {
    if (parent && (ts.isCallExpression(parent) || ts.isNewExpression(parent)) && (parent.arguments ?? []).some((argument) => argument === site)) {
      const name = calleeText(parent);
      const keyArgument = parent.arguments?.[1];
      const literalKeyRead = name !== undefined && globalKeyedReaders.has(name) && parent.arguments?.[0] === site
        && keyArgument !== undefined && ts.isStringLiteralLike(keyArgument);
      const shadowed = ts.isIdentifier(site) && isShadowed(site);
      if (!literalKeyRead && !shadowed) report(node, `a global object is passed to ${name ?? 'a call'}, which can reach Intl`);
    } else if (parent && ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.right === site) {
      report(node, 'a global object is assigned, which can reach Intl');
    } else if (parent && (ts.isReturnStatement(parent) || (ts.isArrowFunction(parent) && parent.body === site))) {
      report(node, 'a global object is returned, which can reach Intl');
    } else if (parent && ts.isVariableDeclaration(parent) && parent.initializer === site) {
      report(node, 'global object aliased to a variable');
    } else if (parent && (ts.isArrayLiteralExpression(parent) || ts.isSpreadElement(parent) || (ts.isPropertyAssignment(parent) && parent.initializer === site))) {
      report(node, 'global object stored in a container');
    }
  };
  const scan = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) && node.text === 'Intl' && !ts.isImportDeclaration(node.parent)) {
      report(node, 'string key "Intl" can reach the Intl object dynamically');
    }
    if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
      const callee = stripWrappers(node.expression);
      if (ts.isIdentifier(callee) && dynamicEvaluationNames.has(callee.text)) {
        report(node, `${callee.text} evaluates strings that can reach Intl`);
      }
      const calledMember = ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee) ? memberName(callee) : undefined;
      if (calledMember === 'constructor') report(node, 'a constructor property call can reach the Function constructor');
    }
    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && !isNameSite(node)) {
      const member = memberName(node);
      if (member !== undefined && dynamicEvaluationNames.has(member) && reachesGlobal(node.expression)) {
        report(node, `${member} is read from a global object and can evaluate strings that reach Intl`);
      }
    }
    const kind = objectKind(node);
    if (kind && !isNameSite(node)) {
      const site = outermostWrapper(node);
      const parent = site.parent;
      if (parent && (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === site) {
        const name = memberName(parent);
        if (name === undefined) report(parent, kind === 'intl' ? 'dynamic Intl member access' : 'dynamic access on a global object that may reach Intl');
        else if (kind === 'intl' && !hermesSupportedIntlMembers.has(name) && !isTypeofOperand(parent)) report(parent, `Intl.${name} is not in the Hermes-supported set`);
      } else if (parent && ts.isVariableDeclaration(parent) && parent.initializer === site && ts.isObjectBindingPattern(parent.name)) {
        checkBindingPattern(parent.name, kind);
      } else if (kind === 'intl') {
        report(node, 'Intl object used as a value');
      } else {
        reportGlobalEscape(node, site, parent);
      }
    }
    ts.forEachChild(node, scan);
  };
  scan(file);
  return violations;
}
