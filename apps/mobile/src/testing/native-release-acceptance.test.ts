import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkBuildEnvironment, checkCommittedProfile, committedEnvErrors, evidenceShapeErrors, hermesRuntime, nativeReleaseRequired, releaseEvidenceErrors, storeProfileErrors, testflightGroupErrors, type EasProfile, type EasSubmitProfile, type EvidenceRecord } from '../release/native-release-policy.ts';

const appRoot = path.resolve(__dirname, '../..');
const easConfig = JSON.parse(readFileSync(path.join(appRoot, 'eas.json'), 'utf8')) as { build: Record<string, EasProfile>; submit?: Record<string, EasSubmitProfile> };
const revision = 'a'.repeat(40);
const baseline = 'b'.repeat(40);
const artifactSha256 = 'c'.repeat(64);
const reportSha256 = 'd'.repeat(64);
const runtime = { reactNative: hermesRuntime.reactNative, hermesCompiler: hermesRuntime.hermesCompiler };
const fixtureKey = ['sb', 'publishable', 'fixture', '0001'].join('_');
const productionUrl = 'https://axpdymbusiwxfzurfclg.supabase.co';

function preflightEnvironment(env: Record<string, string>): NodeJS.ProcessEnv {
  const inherited = { PATH: process.env.PATH, Path: process.env.Path, SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT };
  const base = {} as NodeJS.ProcessEnv;
  for (const [name, value] of Object.entries(inherited)) {
    if (value !== undefined) base[name] = value;
  }
  return { ...base, ...env };
}

function runPreflight(args: string[], env: Record<string, string>) {
  return spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'src/release/native-preflight.ts', ...args], { cwd: appRoot, env: preflightEnvironment(env), encoding: 'utf8' });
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

function appStoreEnv(extra: Record<string, string> = {}): Record<string, string> {
  return {
    EAS_BUILD_PROFILE: 'app-store',
    EXPO_PUBLIC_NESTSCOUT_TARGET: 'app-store',
    EXPO_PUBLIC_APP_STORE_SUPABASE_URL: productionUrl,
    EXPO_PUBLIC_APP_STORE_SUPABASE_PUBLISHABLE_KEY: fixtureKey,
    ...extra,
  };
}

const build = { profile: 'app-store', id: 'build-1', artifactSha256 };
const testflightBuild = { ...build, profile: 'testflight' };

function physicalRecord(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return { tier: 'physical-device', revision, build, runtime, verification: { method: 'physical-device', result: 'pass', reportSha256 }, ...overrides };
}

function authorizationRecord(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return { tier: 'release-authorization', revision, build, runtime, acceptance: { by: 'founder', at: '2026-12-01T10:00:00Z', reference: 'owner-approval-1' }, ...overrides };
}

function testflightAuthorizationRecord(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return authorizationRecord({ build: testflightBuild, ...overrides });
}

const context = { profile: 'app-store' as const, revision, artifactSha256 };
const testflightContext = { profile: 'testflight' as const, revision, artifactSha256 };
const completeRecords = (): EvidenceRecord[] => [physicalRecord(), authorizationRecord()];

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
  ])('requires native acceptance for %j (%s)', (changed) => {
    expect(nativeReleaseRequired(changed)).toBe(true);
  });

  test.each([
    [['services/kael-core/src/lib.rs'], 'backend-only change'],
    [['docs/mobile-application.md'], 'documentation-only change'],
    [['scripts/check-hygiene.mjs'], 'tooling-only change'],
    [['apps/mobile/src/features/horizon/other.ts'], 'feature code without startup or native configuration'],
  ])('does not require native acceptance for %j (%s)', (changed) => {
    expect(nativeReleaseRequired(changed)).toBe(false);
  });

  test('a mixed change requires native acceptance when any native path is included', () => {
    expect(nativeReleaseRequired(['docs/x.md', 'apps/mobile/app.json'])).toBe(true);
  });
});

describe('release evidence binds acceptance to the revision, the artifact and the runtime', () => {
  test('complete records bound to the revision and artifact pass', () => {
    expect(releaseEvidenceErrors(completeRecords(), context)).toEqual([]);
  });

  test('a missing physical-device record blocks release', () => {
    expect(releaseEvidenceErrors([authorizationRecord()], context)).toEqual(['app-store: release evidence for tier physical-device is missing']);
  });

  test('a missing release authorization blocks release', () => {
    expect(releaseEvidenceErrors([physicalRecord()], context)).toEqual(['app-store: release evidence for tier release-authorization is missing']);
  });

  test('records naming different build ids cannot be combined into one release', () => {
    const records = [physicalRecord(), authorizationRecord({ build: { ...build, id: 'build-other' } })];
    expect(releaseEvidenceErrors(records, context)).toEqual(['app-store: release evidence names more than one build id; every record must come from the same build']);
  });

  test('simulated verification cannot satisfy physical-device acceptance', () => {
    const records = [physicalRecord({ verification: { method: 'simulator', result: 'pass', reportSha256 } }), authorizationRecord()];
    expect(releaseEvidenceErrors(records, context).some((error) => error.includes('simulated'))).toBe(true);
  });

  test('a failed physical-device record blocks release even beside a passed one', () => {
    const records = [...completeRecords(), physicalRecord({ verification: { method: 'physical-device', result: 'fail', reportSha256 } })];
    expect(releaseEvidenceErrors(records, context).some((error) => error.includes('did not pass'))).toBe(true);
  });

  test('evidence for another revision is stale', () => {
    const records = completeRecords().map((record) => ({ ...record, revision: 'e'.repeat(40) }));
    expect(releaseEvidenceErrors(records, context).every((error) => error.includes('stale'))).toBe(true);
  });

  test('evidence for a different artifact does not match the release artifact', () => {
    const records = completeRecords().map((record) => ({ ...record, build: { ...record.build, artifactSha256: 'f'.repeat(64) } }));
    expect(releaseEvidenceErrors(records, context).some((error) => error.includes('does not match the release artifact'))).toBe(true);
  });

  test('evidence built for another profile is refused', () => {
    const records = completeRecords().map((record) => ({ ...record, build: { ...record.build, profile: 'testflight' } }));
    expect(releaseEvidenceErrors(records, context).some((error) => error.includes('another profile'))).toBe(true);
  });

  test('evidence verified on another React Native or Hermes runtime is refused', () => {
    const records = completeRecords().map((record) => ({ ...record, runtime: { ...record.runtime, hermesCompiler: '1.0.0' } }));
    expect(releaseEvidenceErrors(records, context).some((error) => error.includes('unexpected runtime'))).toBe(true);
  });

  test.each(['1', '2026-02-30T00:00:00Z', '2999-01-01T00:00:00Z', '2026-06-01T10:00:00+07:00'])('acceptance time %s is refused', (at) => {
    const records = [physicalRecord(), authorizationRecord({ acceptance: { by: 'founder', at, reference: 'owner-approval-1' } })];
    expect(releaseEvidenceErrors(records, context).some((error) => error.includes('valid acceptance time'))).toBe(true);
  });

  test('release authorization without Founder acceptance is refused', () => {
    const records = [physicalRecord(), authorizationRecord({ acceptance: { by: 'agent', at: '2026-12-01T10:00:00Z', reference: 'x' } })];
    expect(releaseEvidenceErrors(records, context).some((error) => error.includes('lacks Founder acceptance'))).toBe(true);
  });

  test('a carried physical-device record from the baseline applies only when native impact is absent', () => {
    const carried = [physicalRecord({ revision: baseline }), authorizationRecord()];
    expect(releaseEvidenceErrors(carried, { ...context, carriedRevision: baseline })).toEqual([]);
    expect(releaseEvidenceErrors(carried, context).some((error) => error.includes('stale'))).toBe(true);
  });

  test('release authorization is never carried from the baseline', () => {
    const records = [physicalRecord({ revision: baseline }), authorizationRecord({ revision: baseline })];
    expect(releaseEvidenceErrors(records, { ...context, carriedRevision: baseline }).some((error) => error.includes('stale'))).toBe(true);
  });

  test('a release without a checkout revision or an artifact is refused', () => {
    expect(releaseEvidenceErrors(completeRecords(), { ...context, revision: 'short' })).toEqual(['app-store: the checkout revision must be a full commit hash']);
    expect(releaseEvidenceErrors(completeRecords(), { ...context, artifactSha256: undefined })).toEqual(['app-store: an artifact file is required to bind release evidence']);
  });
});

describe('TestFlight internal submission keeps Founder approval and artifact binding', () => {
  test('a Founder approval for the exact TestFlight artifact permits internal submission without prior device evidence', () => {
    expect(releaseEvidenceErrors([testflightAuthorizationRecord()], testflightContext)).toEqual([]);
  });

  test('TestFlight submission still requires Founder authorization', () => {
    expect(releaseEvidenceErrors([], testflightContext)).toEqual(['testflight: release evidence for tier release-authorization is missing']);
  });

  test('TestFlight approval for another profile or artifact is refused', () => {
    const wrongProfile = testflightAuthorizationRecord({ build });
    const wrongArtifact = testflightAuthorizationRecord({ build: { ...testflightBuild, artifactSha256: 'f'.repeat(64) } });
    expect(releaseEvidenceErrors([wrongProfile], testflightContext).some((error) => error.includes('another profile'))).toBe(true);
    expect(releaseEvidenceErrors([wrongArtifact], testflightContext).some((error) => error.includes('does not match the release artifact'))).toBe(true);
  });

  test('optional physical-device evidence is still validated when supplied', () => {
    const staleDeviceRecord = { ...physicalRecord({ build: testflightBuild }), revision: baseline };
    expect(releaseEvidenceErrors([staleDeviceRecord, testflightAuthorizationRecord()], testflightContext).some((error) => error.includes('stale'))).toBe(true);
  });
});

describe('evidence shape rejects malformed and legacy records', () => {
  test('legacy self-declared records are malformed', () => {
    const legacy = [{ tier: 'physical-device', revision, passed: true }];
    expect(evidenceShapeErrors(legacy).length).toBeGreaterThan(0);
  });

  test('a string verification result never counts as a pass', () => {
    const errors = evidenceShapeErrors([{ ...physicalRecord(), verification: { method: 'physical-device', result: true, reportSha256 } }]);
    expect(errors).toEqual(['evidence entry 0 needs verification method, result and a sha256 reportSha256']);
  });

  test('a release authorization without acceptance details is malformed', () => {
    expect(evidenceShapeErrors([{ ...authorizationRecord(), acceptance: undefined }])).toEqual(['evidence entry 0 needs acceptance by, at and reference']);
  });

  test('evidence must be an array', () => {
    expect(evidenceShapeErrors({})).toEqual(['release evidence must be a JSON array']);
  });
});

describe('committed and build-time configuration', () => {
  test('committed hosted profiles satisfy the policy', () => {
    expect(checkCommittedProfile('testflight', easConfig.build.testflight)).toEqual([]);
    expect(checkCommittedProfile('app-store', easConfig.build['app-store'])).toEqual([]);
  });

  test('the TestFlight submit profile names an internal testing group', () => {
    expect(testflightGroupErrors(easConfig.submit?.testflight)).toEqual([]);
  });

  test.each([undefined, {}, { ios: { groups: [] } }, { ios: { groups: ['  '] } }, { ios: { groups: ['Team (Expo)', 7] } }])('a missing or invalid internal TestFlight group is refused: %j', (profile) => {
    expect(testflightGroupErrors(profile)).toEqual(['testflight: candidate submission requires at least one configured internal TestFlight group']);
  });

  test('a missing publishable key is reported by variable name only', () => {
    const errors = checkBuildEnvironment('testflight', testflightEnv({ EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY: '' }));
    expect(errors).toEqual(['EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY is required; set it as an EAS secret']);
  });

  test('a secret key is refused without echoing its value', () => {
    const errors = checkBuildEnvironment('app-store', appStoreEnv({ EXPO_PUBLIC_APP_STORE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_leaky' }));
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

  test('a store distribution profile outside the hosted names is refused by the gate', () => {
    expect(storeProfileErrors({ production: { distribution: 'store' }, testflight: { distribution: 'store' } })).toEqual([
      'production: a store distribution profile must be one of testflight, app-store to pass the native release gate',
    ]);
    expect(storeProfileErrors({ preview: { distribution: 'internal' } })).toEqual([]);
  });

  test('an unrecognised distribution value is refused rather than treated as non-store', () => {
    expect(storeProfileErrors({ beta: { distribution: 'Store' } })).toHaveLength(1);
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
});

describe('the pre-build gate checks build readiness only and never requires acceptance of a binary that does not exist yet', () => {
  test('a TestFlight build without its publishable secret is blocked', () => {
    const result = runPreflight(['--mode', 'pre-build'], testflightEnv({ EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY: '' }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY is required');
    expect(result.stdout + result.stderr).not.toContain(fixtureKey);
  });

  test('an authorized TestFlight candidate builds without release evidence', () => {
    const result = runPreflight(['--mode', 'pre-build'], testflightEnv());
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('PASS: testflight');
  });

  test('an App Store build with valid configuration builds before the binary exists to be accepted', () => {
    const result = runPreflight(['--mode', 'pre-build'], appStoreEnv());
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('PASS: app-store');
  });

  test('acceptance supplied through the build environment is refused', () => {
    const result = runPreflight(['--mode', 'pre-build'], appStoreEnv({ NESTSCOUT_RELEASE_EVIDENCE: '[]' }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('is not read at build time');
  });

  test('a profile missing from eas.json cannot be classified and is refused', () => {
    const result = runPreflight(['--mode', 'pre-build'], { EAS_BUILD_PROFILE: 'preview' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('not defined in eas.json');
  });

  test('pre-build runs without any installed dependencies, as the EAS pre-install hook does', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'nestscout-preflight-'));
    try {
      mkdirSync(path.join(root, 'src', 'release'), { recursive: true });
      mkdirSync(path.join(root, 'src', 'lib'), { recursive: true });
      copyFileSync(path.join(appRoot, 'src/release/native-preflight.ts'), path.join(root, 'src/release/native-preflight.ts'));
      copyFileSync(path.join(appRoot, 'src/release/native-release-policy.ts'), path.join(root, 'src/release/native-release-policy.ts'));
      copyFileSync(path.join(appRoot, 'src/lib/environment-targets.ts'), path.join(root, 'src/lib/environment-targets.ts'));
      copyFileSync(path.join(appRoot, 'eas.json'), path.join(root, 'eas.json'));
      const result = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'src/release/native-preflight.ts', '--mode', 'pre-build'], { cwd: root, env: preflightEnvironment(testflightEnv()), encoding: 'utf8' });
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);

  test('an unknown mode fails closed with exit code 2', () => {
    expect(runPreflight(['--mode', 'bogus'], {}).status).toBe(2);
  });
});

describe('the release mode binds acceptance to the clean checkout and the artifact file', () => {
  const scratch = mkdtempSync(path.join(tmpdir(), 'nestscout-release-'));

  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  test('release evidence is required as a file, never from the environment', () => {
    const result = runPreflight(['--mode', 'release', '--profile', 'app-store', '--artifact', path.join(appRoot, 'package.json')], {});
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--evidence <file> is required');
  });

  test('the artifact file is required', () => {
    const result = runPreflight(['--mode', 'release', '--profile', 'app-store', '--evidence', path.join(scratch, 'none.json')], {});
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--artifact <file> is required');
  });

  test('an unknown release profile is refused', () => {
    const result = runPreflight(['--mode', 'release', '--profile', 'preview', '--evidence', 'x', '--artifact', 'y'], {});
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--profile must be one of');
  });

  test('evidence that does not bind to the checkout is refused', () => {
    const evidencePath = path.join(scratch, 'evidence.json');
    writeFileSync(evidencePath, JSON.stringify([physicalRecord({ revision: '0'.repeat(40) }), authorizationRecord({ revision: '0'.repeat(40) })]));
    const result = runPreflight(['--mode', 'release', '--profile', 'app-store', '--evidence', evidencePath, '--artifact', path.join(appRoot, 'package.json')], {});
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('FAIL:');
    expect(result.stdout).not.toContain('PASS:');
  });

  test('malformed evidence JSON is refused without echoing its content', () => {
    const evidencePath = path.join(scratch, 'broken.json');
    writeFileSync(evidencePath, '{"secret": ');
    const result = runPreflight(['--mode', 'release', '--profile', 'app-store', '--evidence', evidencePath, '--artifact', path.join(appRoot, 'package.json')], {});
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('not valid JSON');
    expect(result.stderr).not.toContain('secret');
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
