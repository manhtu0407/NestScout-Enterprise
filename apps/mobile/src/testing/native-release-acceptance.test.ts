import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { checkBuildEnvironment, checkCommittedProfile, checkReleaseEvidence, committedEnvErrors, nativeReleaseRequired, releaseReady, storeProfileErrors, type EasProfile, type Evidence } from '../release/native-release-policy.ts';

const appRoot = path.resolve(__dirname, '../..');
const easConfig = JSON.parse(readFileSync(path.join(appRoot, 'eas.json'), 'utf8')) as { build: Record<string, EasProfile> };
const revision = 'abc123';
const fixtureKey = ['sb', 'publishable', 'fixture', '0001'].join('_');
const productionUrl = 'https://axpdymbusiwxfzurfclg.supabase.co';

function runPreflight(args: string[], env: Record<string, string>) {
  const inherited = { PATH: process.env.PATH, Path: process.env.Path, SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT };
  const base = {} as NodeJS.ProcessEnv;
  for (const [name, value] of Object.entries(inherited)) {
    if (value !== undefined) base[name] = value;
  }
  return spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'src/release/native-preflight.ts', ...args], { cwd: appRoot, env: { ...base, ...env }, encoding: 'utf8' });
}

function testflightEnv(extra: Record<string, string> = {}): Record<string, string> {
  return {
    EAS_BUILD_PROFILE: 'testflight',
    EXPO_PUBLIC_NESTSCOUT_TARGET: 'testflight',
    EXPO_PUBLIC_TESTFLIGHT_SUPABASE_URL: productionUrl,
    EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY: fixtureKey,
    ...extra,
  };
}

function appStoreEnv(evidence: Evidence[] | undefined, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {
    EAS_BUILD_PROFILE: 'app-store',
    EAS_BUILD_GIT_COMMIT_HASH: revision,
    EXPO_PUBLIC_NESTSCOUT_TARGET: 'app-store',
    EXPO_PUBLIC_APP_STORE_SUPABASE_URL: productionUrl,
    EXPO_PUBLIC_APP_STORE_SUPABASE_PUBLISHABLE_KEY: fixtureKey,
    ...extra,
  };
  if (evidence) env.NESTSCOUT_RELEASE_EVIDENCE = JSON.stringify(evidence);
  return env;
}

const completeEvidence: Evidence[] = [
  'engineering', 'web-preview', 'production-bundle', 'simulator', 'physical-device', 'release-authorization',
].map((tier) => ({ tier, revision, passed: true })) as Evidence[];

describe('native release impact classification', () => {
  test.each([
    [['package-lock.json'], 'root lockfile'],
    [['apps/mobile/package.json'], 'mobile manifest'],
    [['apps/mobile/app.json'], 'Expo plugin configuration'],
    [['apps/mobile/src/theme/typeface.ts'], 'font registration'],
    [['apps/mobile/src/app/_layout.tsx'], 'startup gate'],
    [['apps/mobile/src/lib/config.ts'], 'runtime target selection'],
    [['apps/mobile/src/lib/environment-targets.ts'], 'production origin baked into native builds'],
    [['apps/mobile/src/features/horizon/request-views.ts'], 'Build 17 startup module with module-scope Intl'],
    [['apps/mobile/src/features/horizon/content.ts'], 'startup formatting module'],
    [['apps/mobile/src/release/native-preflight.ts'], 'the release gate itself'],
    [['apps\\mobile\\app.json'], 'Windows-separated path'],
  ])('requires native evidence for %j (%s)', (changed) => {
    expect(nativeReleaseRequired(changed)).toBe(true);
  });

  test.each([
    [['services/kael-core/src/lib.rs'], 'backend-only change'],
    [['docs/mobile-application.md'], 'documentation-only change'],
    [['scripts/check-hygiene.mjs'], 'tooling-only change'],
    [['apps/mobile/src/features/horizon/other.ts'], 'feature code without startup or native configuration'],
  ])('does not require native evidence for %j (%s)', (changed) => {
    expect(nativeReleaseRequired(changed)).toBe(false);
  });

  test('a mixed change requires native evidence when any native path is included', () => {
    expect(nativeReleaseRequired(['docs/x.md', 'apps/mobile/app.json'])).toBe(true);
  });
});

describe('release readiness', () => {
  test('complete evidence for every tier passes for the revision', () => {
    expect(releaseReady(completeEvidence, revision)).toBe(true);
  });

  test('green engineering, web, bundle and simulator evidence alone blocks readiness', () => {
    expect(releaseReady(completeEvidence.slice(0, 4), revision)).toBe(false);
  });

  test('a failed record beside a passed record for the same tier blocks readiness', () => {
    expect(releaseReady([...completeEvidence, { tier: 'physical-device', revision, passed: false }], revision)).toBe(false);
  });

  test('evidence for another revision does not satisfy readiness', () => {
    expect(releaseReady(completeEvidence, 'other-revision')).toBe(false);
  });

  test('a failed or stale physical-device record cannot satisfy readiness', () => {
    const failed = completeEvidence.map((item) => (item.tier === 'physical-device' ? { ...item, passed: false } : item));
    expect(releaseReady(failed, revision)).toBe(false);
  });
});

describe('committed and build-time configuration', () => {
  test('committed hosted profiles satisfy the policy', () => {
    expect(checkCommittedProfile('testflight', easConfig.build.testflight)).toEqual([]);
    expect(checkCommittedProfile('app-store', easConfig.build['app-store'])).toEqual([]);
  });

  test('a missing publishable key is reported by variable name only', () => {
    const errors = checkBuildEnvironment('testflight', testflightEnv({ EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY: '' }));
    expect(errors).toEqual(['EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY is required; set it as an EAS secret']);
  });

  test('a secret key is refused without echoing its value', () => {
    const errors = checkBuildEnvironment('app-store', appStoreEnv(undefined, { EXPO_PUBLIC_APP_STORE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_leaky' }));
    expect(errors).toEqual(['EXPO_PUBLIC_APP_STORE_SUPABASE_PUBLISHABLE_KEY must not be a secret key']);
    expect(JSON.stringify(errors)).not.toContain('leaky');
  });

  test('a non-production origin is refused', () => {
    const errors = checkBuildEnvironment('testflight', testflightEnv({ EXPO_PUBLIC_TESTFLIGHT_SUPABASE_URL: 'https://example.supabase.co' }));
    expect(errors).toEqual(['EXPO_PUBLIC_TESTFLIGHT_SUPABASE_URL must be the approved production origin']);
  });

  test('a committed credential is refused', () => {
    const errors = checkCommittedProfile('testflight', { ...easConfig.build.testflight, env: { ...easConfig.build.testflight?.env, EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY: fixtureKey } });
    expect(errors.some((error) => error.includes('must not be committed'))).toBe(true);
  });

  test('a string passed flag is malformed evidence and never counts as a pass', () => {
    const stringFlags = completeEvidence.map((item) => ({ ...item, passed: 'false' })) as unknown as Evidence[];
    const errors = checkReleaseEvidence('app-store', stringFlags, revision);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((error) => error.includes('boolean passed'))).toBe(true);
  });

  test('a store distribution profile outside the hosted names is refused by the gate', () => {
    expect(storeProfileErrors({ production: { distribution: 'store' }, testflight: { distribution: 'store' } })).toEqual([
      'production: a store distribution profile must be one of testflight, app-store to pass the native release gate',
    ]);
    expect(storeProfileErrors({ preview: { distribution: 'internal' } })).toEqual([]);
  });

  test('a profile without a distribution field is treated as a store profile', () => {
    expect(storeProfileErrors({ production: { environment: 'production' } })).toHaveLength(1);
  });

  test('evidence and credential keys are refused in committed config for every profile', () => {
    expect(committedEnvErrors('preview', { distribution: 'internal', env: { SOME_SECRET_TOKEN: 'x' } })).toHaveLength(1);
    expect(committedEnvErrors('app-store', { distribution: 'store', env: { NESTSCOUT_RELEASE_EVIDENCE: '[]' } })).toHaveLength(1);
  });

  test('a publishable key with trailing whitespace is refused', () => {
    const errors = checkBuildEnvironment('testflight', {
      EXPO_PUBLIC_NESTSCOUT_TARGET: 'testflight',
      EXPO_PUBLIC_TESTFLIGHT_SUPABASE_URL: productionUrl,
      EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY: `${fixtureKey}\n`,
    });
    expect(errors.some((error) => error.includes('must be a publishable key'))).toBe(true);
  });

  test('an origin that carries credentials or a path is refused', () => {
    const profile: EasProfile = {
      distribution: 'store',
      environment: 'production',
      env: { EXPO_PUBLIC_NESTSCOUT_TARGET: 'testflight', EXPO_PUBLIC_TESTFLIGHT_SUPABASE_URL: 'https://user:pw@axpdymbusiwxfzurfclg.supabase.co' },
    };
    expect(checkCommittedProfile('testflight', profile).some((error) => error.includes('approved production origin'))).toBe(true);
  });

  test('app-store evidence must be present and bound to the build revision', () => {
    expect(checkReleaseEvidence('app-store', undefined, revision)).toEqual(['app-store: release evidence is required; set NESTSCOUT_RELEASE_EVIDENCE']);
    expect(checkReleaseEvidence('app-store', completeEvidence, undefined)).toEqual(['app-store: the build revision is required to bind release evidence']);
    expect(checkReleaseEvidence('testflight', undefined, revision)).toEqual([]);
  });
});

describe('the pre-build gate blocks invalid builds at the EAS boundary', () => {
  test('a TestFlight build without its publishable secret is blocked', () => {
    const result = runPreflight(['--mode', 'pre-build'], testflightEnv({ EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY: '' }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY is required');
    expect(result.stdout + result.stderr).not.toContain(fixtureKey);
  });

  test('an authorized TestFlight candidate with its configuration builds without release evidence', () => {
    const result = runPreflight(['--mode', 'pre-build'], testflightEnv());
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('PASS: testflight');
  });

  test('an App Store build without evidence is blocked', () => {
    const result = runPreflight(['--mode', 'pre-build'], appStoreEnv(undefined));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('NESTSCOUT_RELEASE_EVIDENCE');
  });

  test('an App Store build with evidence missing physical-device acceptance is blocked', () => {
    const evidence = completeEvidence.filter((item) => item.tier !== 'physical-device');
    const result = runPreflight(['--mode', 'pre-build'], appStoreEnv(evidence));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('tier physical-device');
  });

  test('an App Store build whose evidence is for another revision is blocked', () => {
    const evidence = completeEvidence.map((item) => ({ ...item, revision: 'old-revision' }));
    const result = runPreflight(['--mode', 'pre-build'], appStoreEnv(evidence));
    expect(result.status).toBe(1);
  });

  test('an App Store build with string passed flags is blocked even though every tier is named', () => {
    const stringFlags = completeEvidence.map((item) => ({ ...item, passed: 'true' }));
    const result = runPreflight(['--mode', 'pre-build'], appStoreEnv(stringFlags as unknown as Evidence[]));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('boolean passed');
  });

  test('a complete App Store evidence set bound to the build revision builds', () => {
    const result = runPreflight(['--mode', 'pre-build'], appStoreEnv(completeEvidence));
    expect(result.status).toBe(0);
  });

  test('non-hosted profiles are not subject to the native release gate', () => {
    const result = runPreflight(['--mode', 'pre-build'], { EAS_BUILD_PROFILE: 'preview' });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('not a hosted native release profile');
  });

  test('an unknown mode fails closed with exit code 2', () => {
    expect(runPreflight(['--mode', 'bogus'], {}).status).toBe(2);
  });
});

describe('the static gate covers committed profiles, the Intl gate and the Hermes runtime', () => {
  test('the repository state passes the static gate', () => {
    const result = runPreflight(['--mode', 'static'], {});
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  }, 120000);
});
