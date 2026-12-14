import { readFileSync } from 'node:fs';
import path from 'node:path';
import { hermesIntlEvidence, hermesIntlViolations, hermesRuntime, productionSourceFiles } from '../release/hermes-intl-gate.ts';

const src = path.resolve(__dirname, '..');

test('the Hermes Intl evidence is bound to the installed React Native and Hermes compiler versions', () => {
  const readVersion = (pkg: string) => JSON.parse(readFileSync(require.resolve(`${pkg}/package.json`), 'utf8')).version as string;
  expect(readVersion('react-native')).toBe(hermesRuntime.reactNative);
  expect(readVersion('hermes-compiler')).toBe(hermesRuntime.hermesCompiler);
});

test('the Hermes Intl evidence tiers are disjoint and the supported members exist in this runtime', () => {
  const tiers = [...hermesIntlEvidence.supported, ...hermesIntlEvidence.unsupported, ...hermesIntlEvidence.unverified];
  expect(new Set(tiers).size).toBe(tiers.length);
  expect(hermesIntlEvidence.supported.every((name) => typeof Intl[name as keyof typeof Intl] === 'function')).toBe(true);
});

test('production code reaches only Hermes-supported Intl members through the checked access paths', () => {
  const offenders = productionSourceFiles(src).flatMap((file) => {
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
    "export function measure(window: { width: number }) { return readWidth(window); } function readWidth(size: { width: number }) { return size.width; }",
    "export function layout(window: { innerWidth: number }) { return window.innerWidth; }",
    "const hasSpeech = 'speechSynthesis' in globalThis; const hasStorage = typeof globalThis.localStorage !== 'undefined';",
    "const formatter = new Intl.NumberFormat('vi-VN'); const { DateTimeFormat } = Intl; const day = new DateTimeFormat('vi-VN');",
  ])('accepts supported usage: %s', (source) => {
    expect(hermesIntlViolations(source)).toEqual([]);
  });

  test.each([
    ["new Intl.RelativeTimeFormat('en')", 'Build 17 crash: direct constructor'],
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
    ["const probe = Intl.RelativeTimeFormat; new probe('en');", 'constructor read into a variable'],
    ["const canRelative = typeof Intl.RelativeTimeFormat === 'function' ? new Intl.RelativeTimeFormat('en') : null;", 'feature probe that still constructs the unsupported member'],
    ["new Intl.Collator('en');", 'Collator has no runtime evidence in the repository'],
    ["new ((0, globalThis).Intl.RelativeTimeFormat)('en');", 'comma expression hides the global root'],
    ["new this.Intl.RelativeTimeFormat('en');", 'this-rooted Intl access'],
    ["Reflect.get(globalThis, ['In', 'tl'].join('')).RelativeTimeFormat;", 'computed key on a global object'],
    ["Object.values(globalThis);", 'enumerating a global object'],
    ["new Function('return new Intl.RelativeTimeFormat(\"en\")')();", 'dynamic code evaluation'],
    ["eval('new Intl.RelativeTimeFormat(\"en\")');", 'eval string reaching Intl'],
    ["const x = [globalThis][0].Intl.RelativeTimeFormat;", 'global object stored in an array literal'],
    ["const x = (<any>globalThis).Intl.RelativeTimeFormat;", 'angle-bracket assertion does not hide the global object'],
    ["const window = globalThis; new window.Intl.RelativeTimeFormat('en');", 'declaring window does not hide an alias of the global object'],
    ["const holder = { g: globalThis }; new holder.g.Intl.RelativeTimeFormat('en');", 'global object stored in an object literal'],
    ["const pick = (g: any) => new g.Intl.RelativeTimeFormat('en'); pick(globalThis);", 'global object passed to a call'],
    ["(() => {}).constructor('return new Intl.RelativeTimeFormat(\"en\")')();", 'constructor property call reaching Function'],
    ["export function f(window: any) { return new window.Intl.RelativeTimeFormat('en'); }", 'a parameter named window does not hide a global Intl access'],
    ["export function f(self: any) { return new self.Intl.RelativeTimeFormat('en'); }", 'a parameter named self does not hide a global Intl access'],
    ["const x = globalThis.window.Intl.RelativeTimeFormat;", 'global chain through window reaches Intl'],
    ["const x = window.globalThis.Intl.RelativeTimeFormat;", 'global chain through globalThis reaches Intl'],
    ["const key = ['I', 'ntl'].join(''); const x = (0, globalThis)[key];", 'comma-wrapped global with a dynamic key'],
    ["let I: any; ({ Intl: I } = globalThis); new I.RelativeTimeFormat('en');", 'global object assigned to a destructuring target'],
    ["const o: any = {}; o.x = globalThis; new o.x.Intl.RelativeTimeFormat('en');", 'global object assigned to a property'],
    ["export const getGlobal = () => globalThis; new (getGlobal() as any).Intl.RelativeTimeFormat('en');", 'global object returned from a function'],
    ["globalThis.eval(\"new Intl.RelativeTimeFormat('en')\");", 'eval read from a global object'],
    ["const F = globalThis.Function; F('return Intl')();", 'Function read from a global object'],
    ["(() => 0)['constructor']('return Intl')();", 'string-keyed constructor call reaching Function'],
    ["const f = (value: unknown) => value; f(globalThis.window);", 'global chain passed to a call'],
    ["const g = Math.random() > 0.5 ? globalThis : undefined; new (g as any).Intl.RelativeTimeFormat('en');", 'conditional expression yields the global object'],
    ["const g = globalThis || {}; new (g as any).Intl.RelativeTimeFormat('en');", 'logical expression yields the global object'],
    ["const { window: w } = globalThis; new (w as any).Intl.RelativeTimeFormat('en');", 'destructuring a global object'],
    ["const I = Intl; new I.RelativeTimeFormat('en');", 'indirect alias of Intl'],
    ["const E = eval; E(\"new Intl.RelativeTimeFormat('en')\");", 'indirect alias of eval'],
    ["const F = Function; new F('return Intl')();", 'indirect alias of Function'],
    ["const hasKey = Object.keys(globalThis);", 'global object enumerated by a call'],
    ["const { constructor: F } = () => 0; new F('return 1');", 'destructured constructor reaches the Function constructor'],
    ["const F = Reflect.get(() => 0, 'constructor'); F('return 1');", 'literal constructor key read through Reflect'],
    ["const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(() => 0), 'constructor');", 'literal constructor key read through a descriptor'],
    ["let F; ({ constructor: F } = () => 0); F('return 1')();", 'assignment destructuring of constructor'],
    ["let F; for ({ constructor: F } of [() => 0]) {} F('return 1')();", 'for-of destructuring of constructor'],
    ["let I; ({ Intl: I } = globalThis);", 'assignment destructuring of Intl from a global object'],
  ])('rejects incompatible usage (%s): %s', (source) => {
    expect(hermesIntlViolations(source).length).toBeGreaterThan(0);
  });
});
