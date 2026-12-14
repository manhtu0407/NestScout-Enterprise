import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const src = path.resolve(__dirname, '..');
const unsupportedByHermes = /Intl\s*(?:\.\s*|\[\s*['"])(?:DisplayNames|DurationFormat|ListFormat|Locale|PluralRules|RelativeTimeFormat|Segmenter)\b/;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(?:ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

test('no app source uses an Intl constructor that Hermes on iOS does not provide', () => {
  expect(unsupportedByHermes.test("new Intl.RelativeTimeFormat('en')")).toBe(true);
  expect(unsupportedByHermes.test("new Intl.DateTimeFormat('en-GB')")).toBe(false);
  const offenders = sourceFiles(src).filter((file) => unsupportedByHermes.test(readFileSync(file, 'utf8'))).map((file) => path.relative(src, file).split(path.sep).join('/'));
  expect(offenders).toEqual([]);
});
