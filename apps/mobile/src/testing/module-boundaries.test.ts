import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const src = path.resolve(__dirname, '..');
const features = ['access', 'client', 'worker', 'shared', 'horizon'] as const;
type Feature = (typeof features)[number];

const allowed: Record<Feature, Feature[]> = {
  access: ['shared'],
  client: ['access', 'shared'],
  worker: ['access', 'shared'],
  shared: [],
  horizon: ['access', 'shared'],
};

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(?:ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

function imports(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)].map((match) => match[1] ?? '');
}

function owner(file: string): Feature | 'app' | 'other' {
  const relative = path.relative(src, file).split(path.sep);
  if (relative[0] === 'app') return 'app';
  if (relative[0] === 'features' && features.includes(relative[1] as Feature)) return relative[1] as Feature;
  return 'other';
}

function targetFeature(file: string, specifier: string): { feature: Feature; deep: boolean } | null {
  const resolved = specifier.startsWith('@/') ? path.join(src, specifier.slice(2)) : specifier.startsWith('.') ? path.resolve(path.dirname(file), specifier) : null;
  if (!resolved) return null;
  const relative = path.relative(src, resolved).split(path.sep);
  if (relative[0] !== 'features' || !features.includes(relative[1] as Feature)) return null;
  return { feature: relative[1] as Feature, deep: relative.length > 2 };
}

describe('module ownership', () => {
  const files = sourceFiles(src);

  test('features depend only on permitted features, never on each other cyclically', () => {
    const violations: string[] = [];
    for (const file of files) {
      const from = owner(file);
      if (from === 'app' || from === 'other') continue;
      for (const specifier of imports(file)) {
        const target = targetFeature(file, specifier);
        if (target && target.feature !== from && !allowed[from].includes(target.feature)) {
          violations.push(`${path.relative(src, file)} imports ${target.feature}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test('other features and routes import a feature only through its public index', () => {
    const violations: string[] = [];
    for (const file of files) {
      const from = owner(file);
      for (const specifier of imports(file)) {
        const target = targetFeature(file, specifier);
        if (target && target.feature !== from && target.deep) violations.push(`${path.relative(src, file)} -> ${specifier}`);
      }
    }
    expect(violations).toEqual([]);
  });

  test('route files stay thin: a default export of one feature component', () => {
    const routes = files.filter((file) => owner(file) === 'app' && !file.endsWith('_layout.tsx'));
    expect(routes.length).toBeGreaterThan(0);
    for (const file of routes) {
      const text = readFileSync(file, 'utf8');
      expect(text.split('\n').length).toBeLessThanOrEqual(6);
      expect(text).toMatch(/export default \w+;/);
      expect(text).not.toMatch(/supabase|useState|useEffect/);
    }
  });

  test('only the shared Supabase module and access composition touch the Supabase client', () => {
    const touching = files
      .filter((file) => imports(file).some((specifier) => specifier.startsWith('@supabase/')))
      .map((file) => path.relative(src, file).split(path.sep).join('/'))
      .sort();
    expect(touching).toEqual([
      'features/access/auth/auth-errors.ts',
      'features/access/auth/social-sign-in.ts',
      'features/access/auth/supabase-auth-gateway.ts',
      'features/access/capability/capability-repository.ts',
      'lib/supabase-client.ts',
    ]);
  });

  const releaseTooling = (file: string) => path.relative(src, file).split(path.sep).join('/').startsWith('release/');
  const releaseImport = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"`][^'"`\n]*(?:^|[/\\])release(?:[/\\]|['"`])/;

  test('release tooling is not imported by any app module', () => {
    const importers = files
      .filter((file) => !releaseTooling(file))
      .filter((file) => releaseImport.test(readFileSync(file, 'utf8')));
    expect(importers).toEqual([]);
  });

  test('the release import pattern catches every import form that reaches release tooling', () => {
    for (const source of ["from '../release/x'", "import('./release')", "require(\"../../release/y\")", "import '../release'", 'import(`../release/z`)', "require('..\\\\release\\\\w')"]) {
      expect(releaseImport.test(source)).toBe(true);
    }
    for (const source of ["from './releasenotes'", "import('./pre-release/x')", "const release = 'release/'"]) {
      expect(releaseImport.test(source)).toBe(false);
    }
  });

  test('the bundle contains no privileged key names', () => {
    const bundled = files.filter((file) => !releaseTooling(file));
    const offenders = bundled.filter((file) => /service_role|SERVICE_ROLE|sb_secret_/.test(readFileSync(file, 'utf8')));
    expect(offenders.map((file) => path.relative(src, file).split(path.sep).join('/'))).toEqual(['lib/config.ts']);
  });

  test('animation calls take the platform-aware driver instead of a literal or unguarded value', () => {
    const guarded = /\buseNativeDriver\s*:\s*(?:false|nativeDriver|native && nativeDriver)\s*(?:[,}]|$)/;
    const offenders = files.filter((file) => readFileSync(file, 'utf8').split('\n').some((line) => /\buseNativeDriver\b/.test(line) && !guarded.test(line)));
    expect(offenders.map((file) => path.relative(src, file).split(path.sep).join('/'))).toEqual([]);
  });
});
