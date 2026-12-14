import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const src = path.resolve(__dirname, '..');
const hermesRuntime = { reactNative: '0.88.2', hermesCompiler: '260318099.0.5' };
const hermesIntlEvidence = {
  supported: ['DateTimeFormat', 'NumberFormat'],
  unsupported: ['RelativeTimeFormat'],
  unverified: ['Collator', 'PluralRules', 'Segmenter', 'DisplayNames', 'ListFormat', 'DurationFormat'],
} as const;
const hermesSupportedIntlMembers: ReadonlySet<string> = new Set(hermesIntlEvidence.supported);
const globalObjectNames: ReadonlySet<string> = new Set(['globalThis', 'global', 'self', 'window']);

type ObjectKind = 'intl' | 'global';

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(?:ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

function memberName(access: ts.PropertyAccessExpression | ts.ElementAccessExpression): string | undefined {
  if (ts.isPropertyAccessExpression(access)) return access.name.text;
  return ts.isStringLiteralLike(access.argumentExpression) ? access.argumentExpression.text : undefined;
}

type Wrapper = ts.ParenthesizedExpression | ts.AsExpression | ts.NonNullExpression | ts.SatisfiesExpression;

function isWrapper(node: ts.Node): node is Wrapper {
  return ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node);
}

function stripWrappers(node: ts.Expression): ts.Expression {
  let current = node;
  for (;;) {
    if (isWrapper(current)) current = current.expression;
    else if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.CommaToken) current = current.right;
    else return current;
  }
}

const dynamicEvaluationNames: ReadonlySet<string> = new Set(['eval', 'Function']);
const globalEnumerators: ReadonlySet<string> = new Set(['Object.values', 'Object.entries', 'Object.keys', 'Object.getOwnPropertyNames', 'Object.getOwnPropertyDescriptors', 'Object.assign', 'Reflect.ownKeys']);
const globalKeyedReaders: ReadonlySet<string> = new Set(['Reflect.get', 'Reflect.getOwnPropertyDescriptor', 'Reflect.has']);

function objectKind(node: ts.Node): ObjectKind | undefined {
  if (ts.isIdentifier(node)) {
    if (node.text === 'Intl') return 'intl';
    return globalObjectNames.has(node.text) ? 'global' : undefined;
  }
  if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))) {
    const base = stripWrappers(node.expression);
    const globalBase = ts.isIdentifier(base) && globalObjectNames.has(base.text);
    const thisBase = base.kind === ts.SyntaxKind.ThisKeyword;
    if ((globalBase || thisBase) && memberName(node) === 'Intl') return 'intl';
  }
  return undefined;
}

function calleeName(call: ts.CallExpression): string | undefined {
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
  while (current.parent && isWrapper(current.parent) && current.parent.expression === current) {
    current = current.parent;
  }
  return current;
}

function isTypeofOperand(access: ts.Node): boolean {
  const context = outermostWrapper(access).parent;
  return context !== undefined && ts.isTypeOfExpression(context);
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
  const scan = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) && node.text === 'Intl' && !ts.isImportDeclaration(node.parent)) {
      report(node, 'string key "Intl" can reach the Intl object dynamically');
    }
    if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
      const callee = stripWrappers(node.expression);
      if (ts.isIdentifier(callee) && dynamicEvaluationNames.has(callee.text)) {
        report(node, `${callee.text} evaluates strings that can reach Intl`);
      }
    }
    if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      const globalArgument = node.arguments.findIndex((argument) => {
        const unwrapped = stripWrappers(argument);
        return ts.isIdentifier(unwrapped) && globalObjectNames.has(unwrapped.text);
      });
      if (name && globalArgument >= 0 && globalEnumerators.has(name)) {
        report(node, `${name} enumerates a global object and may reach Intl`);
      }
      if (name && globalArgument >= 0 && globalKeyedReaders.has(name) && !(node.arguments[1] && ts.isStringLiteralLike(node.arguments[1]))) {
        report(node, `${name} reads a dynamic key from a global object`);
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
      } else if (parent && ts.isVariableDeclaration(parent) && parent.initializer === site) {
        report(node, 'global object aliased to a variable');
      }
    }
    ts.forEachChild(node, scan);
  };
  scan(file);
  return violations;
}

test('the Hermes Intl evidence is bound to the installed React Native and Hermes compiler versions', () => {
  const readVersion = (pkg: string) => JSON.parse(readFileSync(require.resolve(`${pkg}/package.json`), 'utf8')).version as string;
  expect(readVersion('react-native')).toBe(hermesRuntime.reactNative);
  expect(readVersion('hermes-compiler')).toBe(hermesRuntime.hermesCompiler);
});

test('the Hermes Intl evidence tiers are disjoint and every tier member is a real Intl constructor name', () => {
  const tiers = [...hermesIntlEvidence.supported, ...hermesIntlEvidence.unsupported, ...hermesIntlEvidence.unverified];
  expect(new Set(tiers).size).toBe(tiers.length);
  expect(hermesIntlEvidence.supported.every((name) => typeof Intl[name as keyof typeof Intl] === 'function')).toBe(true);
});

test('the Intl constructors used by mobile startup and formatting are Hermes-supported, and nothing else is reachable', () => {
  const offenders = sourceFiles(src).flatMap((file) => {
    const relative = path.relative(src, file).split(path.sep).join('/');
    return hermesIntlViolations(readFileSync(file, 'utf8'), file).map((violation) => `${relative}:${violation}`);
  });
  expect(offenders).toEqual([]);
});

describe('Hermes Intl gate', () => {
  test.each([
    "new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(1);",
    "const day = new Intl.DateTimeFormat('en-GB');",
    "const { NumberFormat, DateTimeFormat } = Intl; new NumberFormat('en'); new DateTimeFormat('en');",
    "let options: Intl.NumberFormatOptions = {};",
    "const named = globalThis.Intl.NumberFormat.name;",
    "const fallback = (globalThis as any).Intl?.DateTimeFormat;",
    "const ready = typeof window !== 'undefined' ? window.matchMedia?.('(min-width: 1px)') : undefined;",
    "const hasSpeech = Reflect.get(globalThis, 'speechSynthesis');",
    "const canRelative = typeof Intl.RelativeTimeFormat === 'function';",
  ])('accepts supported usage: %s', (source) => {
    expect(hermesIntlViolations(source)).toEqual([]);
  });

  test.each([
    ["new Intl.RelativeTimeFormat('en')", 'Build 17 crash: direct constructor'],
    ["const probe = Intl.RelativeTimeFormat; new probe('en');", 'constructor read into a variable'],
    ["const canRelative = typeof Intl.RelativeTimeFormat === 'function' ? new Intl.RelativeTimeFormat('en') : null;", 'feature probe that still constructs the unsupported member'],
    ["new Intl.Collator('en');", 'Collator has no runtime evidence in the repository'],
    ["const F = Intl?.RelativeTimeFormat; new F('en');", 'optional chaining and indirect constructor reference'],
    ["const { RelativeTimeFormat: R } = Intl; new R('en');", 'renamed destructuring'],
    ["const I = Intl; new I.PluralRules('en');", 'alias of the whole Intl object'],
    ["const name = 'Segmenter'; new Intl[name]('en');", 'computed property access with a variable key'],
    ["new Intl[`Relative${'TimeFormat'}`]('en');", 'computed property access with a template key'],
    ["new (globalThis.Intl as any).Segmenter('en');", 'cast and global-object path'],
    ["const I = globalThis.Intl; new I.RelativeTimeFormat('en');", 'global alias of Intl'],
    ["Reflect.get(Intl, 'DurationFormat');", 'Intl passed as a value'],
    ["const G = globalThis; new G.Intl.RelativeTimeFormat('en');", 'global alias reaching Intl'],
    ["const { Intl: I } = globalThis; new I.PluralRules('en');", 'destructured Intl from a global object'],
    ["Reflect.get(globalThis, 'Intl');", 'string key reaching Intl'],
    ["new Intl.DisplayNames('en', { type: 'region' });", 'DisplayNames constructor'],
    ["new ((0, globalThis).Intl.RelativeTimeFormat)('en');", 'comma expression hides the global root'],
    ["new this.Intl.RelativeTimeFormat('en');", 'this-rooted Intl access'],
    ["Reflect.get(globalThis, ['In', 'tl'].join('')).RelativeTimeFormat;", 'computed key on a global object'],
    ["Object.values(globalThis);", 'enumerating a global object'],
    ["new Function('return new Intl.RelativeTimeFormat(\"en\")')();", 'dynamic code evaluation'],
    ["eval('new Intl.RelativeTimeFormat(\"en\")');", 'eval string reaching Intl'],
  ])('rejects incompatible usage (%s): %s', (source) => {
    expect(hermesIntlViolations(source).length).toBeGreaterThan(0);
  });
});
