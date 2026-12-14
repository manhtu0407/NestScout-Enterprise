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
    ["const window = globalThis; new window.Intl.RelativeTimeFormat('en');", 'declaring window does not hide an alias of the global object'],
    ["const holder = { g: globalThis }; new holder.g.Intl.RelativeTimeFormat('en');", 'global object stored in an object literal'],
    ["const pick = (g: any) => new g.Intl.RelativeTimeFormat('en'); pick(globalThis);", 'global object passed to a call'],
    ["(() => {}).constructor('return new Intl.RelativeTimeFormat(\"en\")')();", 'constructor property call reaching Function'],
  ])('rejects incompatible usage (%s): %s', (source) => {
    expect(hermesIntlViolations(source).length).toBeGreaterThan(0);
  });
});
