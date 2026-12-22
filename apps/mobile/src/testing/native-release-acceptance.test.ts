import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

const handledPreflightExits = [0, 1, 2];
const diagnosticLimit = 4000;
const secretNamePattern = /KEY|SECRET|TOKEN|PASSWORD|PUBLISHABLE/i;

type ChildRun = {
  status: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  secrets: string[];
  reportDirectory: string | null;
  reportFiles: string[];
};

function secretValues(env: Record<string, string>): string[] {
  return Object.entries(env).filter(([name]) => secretNamePattern.test(name)).map(([, value]) => value);
}

function isUnexpectedTermination(status: number | null, signal: NodeJS.Signals | null): boolean {
  return signal !== null || status === null || !handledPreflightExits.includes(status);
}

function redactDiagnostics(text: string, secrets: string[]): string {
  const withoutSecrets = secrets.filter(secret => secret.length >= 8).reduce((output, secret) => output.split(secret).join('[REDACTED]'), text);
  return withoutSecrets
    .replace(/sb_(?:publishable|secret)_[A-Za-z0-9_-]+/g, '[REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/:\/\/[^\s/:@]+:[^\s/@]+@/g, '://[REDACTED]@')
    .replace(/\b([A-Za-z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD)[A-Za-z0-9_]*=)\S+/gi, '$1[REDACTED]')
    .replace(/([A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/))[^\\/\r\n]+/gi, '$1[USER]')
    .replace(/(\/(?:home|Users)\/)[^/\r\n]+/g, '$1[USER]');
}

function boundedDiagnostic(text: string): string {
  if (text.length <= diagnosticLimit) return text;
  return `[${text.length - diagnosticLimit} characters omitted]\n${text.slice(-diagnosticLimit)}`;
}

function unexpectedTerminationMessage(run: ChildRun, expected: number): string {
  const status = run.status === null ? 'none' : `${run.status} (0x${(run.status >>> 0).toString(16).toUpperCase().padStart(8, '0')})`;
  return [
    `the native preflight child ended unexpectedly, not with the handled exit ${expected}: exit status ${status}, signal ${run.signal ?? 'none'}`,
    `diagnostic report location: ${run.reportDirectory === null ? 'none was written' : redactDiagnostics(run.reportDirectory, run.secrets)}`,
    `diagnostic report files: ${run.reportFiles.length > 0 ? run.reportFiles.join(', ') : 'none'}`,
    `stdout (redacted, bounded):\n${boundedDiagnostic(redactDiagnostics(run.stdout, run.secrets))}`,
    `stderr (redacted, bounded):\n${boundedDiagnostic(redactDiagnostics(run.stderr, run.secrets))}`,
  ].join('\n');
}

function expectExit(run: ChildRun, expected: number): void {
  if (isUnexpectedTermination(run.status, run.signal)) throw new Error(unexpectedTerminationMessage(run, expected));
  expect(run.status).toBe(expected);
}

function spawnDiagnosedNode(nodeArgs: string[], env: Record<string, string>, cwd: string): ChildRun {
  const reportDirectory = mkdtempSync(path.join(tmpdir(), 'nestscout-native-diagnostics-'));
  const secrets = secretValues(env);
  const result = spawnSync(process.execPath, ['--report-on-fatalerror', '--report-exclude-env', `--report-directory=${reportDirectory}`, ...nodeArgs], { cwd, env: preflightEnvironment(env), encoding: 'utf8' });
  const reportFiles = readdirSync(reportDirectory);
  const kept = isUnexpectedTermination(result.status, result.signal) && reportFiles.length > 0;
  if (kept) {
    for (const file of reportFiles) {
      const target = path.join(reportDirectory, file);
      writeFileSync(target, redactDiagnostics(readFileSync(target, 'utf8'), secrets));
    }
  } else rmSync(reportDirectory, { recursive: true, force: true });
  return {
    status: result.status,
    signal: result.signal,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${result.error ? String(result.error) : ''}`,
    secrets,
    reportDirectory: kept ? reportDirectory : null,
    reportFiles: kept ? reportFiles : [],
  };
}

function runPreflight(args: string[], env: Record<string, string>, cwd: string = appRoot): ChildRun {
  return spawnDiagnosedNode(['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'src/release/native-preflight.ts', ...args], env, cwd);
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
    expectExit(result, 1);
    expect(result.stderr).toContain('EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY is required');
    expect(result.stdout + result.stderr).not.toContain(fixtureKey);
  });

  test('an authorized TestFlight candidate builds without release evidence', () => {
    const result = runPreflight(['--mode', 'pre-build'], testflightEnv());
    expectExit(result, 0);
    expect(result.stdout).toContain('PASS: testflight');
  });

  test('an App Store build with valid configuration builds before the binary exists to be accepted', () => {
    const result = runPreflight(['--mode', 'pre-build'], appStoreEnv());
    expectExit(result, 0);
    expect(result.stdout).toContain('PASS: app-store');
  });

  test('acceptance supplied through the build environment is refused', () => {
    const result = runPreflight(['--mode', 'pre-build'], appStoreEnv({ NESTSCOUT_RELEASE_EVIDENCE: '[]' }));
    expectExit(result, 1);
    expect(result.stderr).toContain('is not read at build time');
  });

  test('a profile missing from eas.json cannot be classified and is refused', () => {
    const result = runPreflight(['--mode', 'pre-build'], { EAS_BUILD_PROFILE: 'preview' });
    expectExit(result, 1);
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
      const result = runPreflight(['--mode', 'pre-build'], testflightEnv(), root);
      expect(result.stderr).toBe('');
      expectExit(result, 0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60000);

  test('an unknown mode fails closed with exit code 2', () => {
    expectExit(runPreflight(['--mode', 'bogus'], {}), 2);
  });
});

describe('the release mode binds acceptance to the clean checkout and the artifact file', () => {
  const scratch = mkdtempSync(path.join(tmpdir(), 'nestscout-release-'));

  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  test('release evidence is required as a file, never from the environment', () => {
    const result = runPreflight(['--mode', 'release', '--profile', 'app-store', '--artifact', path.join(appRoot, 'package.json')], {});
    expectExit(result, 1);
    expect(result.stderr).toContain('--evidence <file> is required');
  });

  test('the artifact file is required', () => {
    const result = runPreflight(['--mode', 'release', '--profile', 'app-store', '--evidence', path.join(scratch, 'none.json')], {});
    expectExit(result, 1);
    expect(result.stderr).toContain('--artifact <file> is required');
  });

  test('an unknown release profile is refused', () => {
    const result = runPreflight(['--mode', 'release', '--profile', 'preview', '--evidence', 'x', '--artifact', 'y'], {});
    expectExit(result, 1);
    expect(result.stderr).toContain('--profile must be one of');
  });

  test('evidence that does not bind to the checkout is refused', () => {
    const evidencePath = path.join(scratch, 'evidence.json');
    writeFileSync(evidencePath, JSON.stringify([physicalRecord({ revision: '0'.repeat(40) }), authorizationRecord({ revision: '0'.repeat(40) })]));
    const result = runPreflight(['--mode', 'release', '--profile', 'app-store', '--evidence', evidencePath, '--artifact', path.join(appRoot, 'package.json')], {});
    expectExit(result, 1);
    expect(result.stderr).toContain('FAIL:');
    expect(result.stdout).not.toContain('PASS:');
  });

  test('malformed evidence JSON is refused without echoing its content', () => {
    const evidencePath = path.join(scratch, 'broken.json');
    writeFileSync(evidencePath, '{"secret": ');
    const result = runPreflight(['--mode', 'release', '--profile', 'app-store', '--evidence', evidencePath, '--artifact', path.join(appRoot, 'package.json')], {});
    expectExit(result, 1);
    expect(result.stderr).toContain('not valid JSON');
    expect(result.stderr).not.toContain('secret');
  });

  test('an unknown mode fails closed with exit code 2', () => {
    expectExit(runPreflight(['--mode', 'bogus'], {}), 2);
  });
});

describe('the static gate covers committed profiles, the Intl gate and the Hermes runtime', () => {
  test('the repository state passes the static gate', () => {
    const result = runPreflight(['--mode', 'static'], {});
    expect(result.stderr).toBe('');
    expectExit(result, 0);
  }, 120000);
});

describe('the preflight child keeps its diagnostics apart and separates handled exits from native termination', () => {
  const repositoryRoot = path.resolve(appRoot, '..', '..');
  const reportFlag = '--report-directory=';

  function failureOf(action: () => void): string {
    try {
      action();
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    return '';
  }

  function childRun(overrides: Partial<ChildRun> = {}): ChildRun {
    return { status: 1, signal: null, stdout: '', stderr: '', secrets: [], reportDirectory: null, reportFiles: [], ...overrides };
  }

  test('stdout and stderr are captured apart, the child receives only the diagnostic flags beyond its own arguments and environment, and a handled run leaves no directory', () => {
    const script = "console.log(JSON.stringify({ execArgv: process.execArgv, env: Object.keys(process.env) })); console.error('diagnostic-probe');";
    const env = { NESTSCOUT_DIAGNOSTIC_PROBE: 'probe-value' };
    const run = spawnDiagnosedNode(['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '-e', script], env, appRoot);
    expectExit(run, 0);
    const child = JSON.parse(run.stdout) as { execArgv: string[]; env: string[] };
    expect(run.stderr).toBe('diagnostic-probe\n');
    expect(child.execArgv).toContain('--report-on-fatalerror');
    expect(child.execArgv.filter(argument => !argument.startsWith('--report-')).sort()).toEqual(['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '-e', script].sort());
    const reportArgument = child.execArgv.find(argument => argument.startsWith(reportFlag));
    if (reportArgument === undefined) throw new Error('the diagnostic report directory flag is missing');
    const directory = reportArgument.slice(reportFlag.length);
    expect(path.isAbsolute(directory)).toBe(true);
    expect(path.relative(repositoryRoot, directory).split(path.sep)[0]).toBe('..');
    expect(existsSync(directory)).toBe(false);
    const bare = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '-e', script], { env: preflightEnvironment(env), encoding: 'utf8' });
    const bareChild = JSON.parse(bare.stdout) as { env: string[] };
    expect([...child.env].sort()).toEqual([...bareChild.env].sort());
    expect(child.env.map(name => name.toUpperCase())).toContain('NESTSCOUT_DIAGNOSTIC_PROBE');
    expect(run.reportDirectory).toBeNull();
  });

  test('the real preflight child keeps its handled failure on stderr and leaves no diagnostic directory', () => {
    const run = runPreflight(['--mode', 'pre-build'], testflightEnv({ EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY: '' }));
    expectExit(run, 1);
    expect(run.stderr).toContain('EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY is required');
    expect(run.stdout).not.toContain('FAIL:');
    expect(run.reportDirectory).toBeNull();
  });

  test('a handled exit with the expected code passes, and a different handled code is a plain mismatch rather than a native termination', () => {
    const handled = childRun({ status: 1 });
    expect(() => expectExit(handled, 1)).not.toThrow();
    const mismatch = failureOf(() => expectExit(handled, 0));
    expect(mismatch).toMatch(/Received: 1/);
    expect(mismatch).not.toMatch(/ended unexpectedly/);
  });

  test('a Windows crash status is never a handled exit, and its failure carries the report location and bounded, redacted diagnostics', () => {
    const fixtureKey = ['sb', 'publishable', 'fixture', '0001'].join('_');
    const run = childRun({
      status: 3221226505,
      stdout: `${'o'.repeat(6000)}${fixtureKey}`,
      stderr: `runtime fault at ${fixtureKey}\nC:\\Users\\Alice Example\\nestscout\\app`,
      secrets: [fixtureKey],
      reportDirectory: 'C:\\diagnostics\\nestscout-native-diagnostics-probe',
      reportFiles: ['report.20261221.json'],
    });
    const message = failureOf(() => expectExit(run, 1));
    expect(message).toMatch(/ended unexpectedly/);
    expect(message).toContain('3221226505 (0xC0000409)');
    expect(message).toContain('C:\\diagnostics\\nestscout-native-diagnostics-probe');
    expect(message).toContain('report.20261221.json');
    expect(message).toContain('characters omitted');
    expect(message).toContain('C:\\Users\\[USER]\\nestscout\\app');
    expect(message).not.toContain(fixtureKey);
    expect(message).not.toContain('Alice Example');
    expect(message).not.toContain('o'.repeat(5000));
  });

  test('a report location under a user profile is redacted in the failure message, so no user name reaches the output', () => {
    const windows = childRun({ status: 3, reportDirectory: 'C:\\Users\\Alice Example\\AppData\\Local\\Temp\\nestscout-native-diagnostics-probe', reportFiles: ['report.json'] });
    const windowsMessage = failureOf(() => expectExit(windows, 1));
    expect(windowsMessage).toContain('C:\\Users\\[USER]\\AppData\\Local\\Temp\\nestscout-native-diagnostics-probe');
    expect(windowsMessage).not.toContain('Alice Example');
    const posix = childRun({ status: 3, reportDirectory: '/home/alice/tmp/nestscout-native-diagnostics-probe', reportFiles: ['report.json'] });
    const posixMessage = failureOf(() => expectExit(posix, 1));
    expect(posixMessage).toContain('/home/[USER]/tmp/nestscout-native-diagnostics-probe');
    expect(posixMessage).not.toContain('/home/alice');
    const escaped = childRun({ status: 3, stderr: JSON.stringify({ cwd: 'C:\\Users\\Alice Example\\app' }), reportDirectory: 'D:\\Users\\Alice Example\\AppData', reportFiles: ['report.json'] });
    const escapedMessage = failureOf(() => expectExit(escaped, 1));
    expect(escapedMessage).toContain('D:\\Users\\[USER]\\AppData');
    expect(escapedMessage).toContain('C:\\\\Users\\\\[USER]\\\\app');
    expect(escapedMessage).not.toContain('Alice Example');
  });

  test('a Node report kept for an unexpected exit holds no environment values', () => {
    const value = 'nestscout-report-env-probe-0001';
    const run = spawnDiagnosedNode(['-e', 'process.report.writeReport(); process.exit(3);'], { NESTSCOUT_REPORT_ENV_PROBE: value }, appRoot);
    const directory = run.reportDirectory ?? '';
    try {
      expect(run.status).toBe(3);
      expect(run.reportFiles.length).toBeGreaterThan(0);
      for (const file of run.reportFiles) expect(readFileSync(path.join(directory, file), 'utf8')).not.toContain(value);
    } finally {
      if (run.reportDirectory !== null) rmSync(run.reportDirectory, { recursive: true, force: true });
    }
  });

  test('a signal termination is unexpected even when no exit status is reported', () => {
    const run = childRun({ status: null, signal: 'SIGABRT' });
    expect(failureOf(() => expectExit(run, 1))).toMatch(/ended unexpectedly[\s\S]*signal SIGABRT/);
  });

  test('a real child that is terminated unexpectedly is refused, and its written report stays outside the repository until the test removes its own probe', () => {
    const crash = process.platform === 'win32'
      ? { status: 3221226505, signal: null, end: 'process.exit(3221226505);' }
      : { status: null, signal: 'SIGTERM', end: "process.kill(process.pid, 'SIGTERM');" };
    const probe = `const fs = require('node:fs'); const path = require('node:path'); const flag = process.execArgv.find(argument => argument.startsWith('--report-directory=')); fs.writeFileSync(path.join(flag.slice('--report-directory='.length), 'probe-report.json'), JSON.stringify({ cwd: 'C:\\\\Users\\\\Alice Example\\\\app' })); console.error('fault-probe'); ${crash.end}`;
    const run = spawnDiagnosedNode(['-e', probe], {}, appRoot);
    try {
      expect(run.status).toBe(crash.status);
      expect(run.signal).toBe(crash.signal);
      expect(run.reportFiles).toEqual(['probe-report.json']);
      const directory = run.reportDirectory ?? '';
      expect(directory).not.toBe('');
      expect(path.relative(repositoryRoot, directory).split(path.sep)[0]).toBe('..');
      expect(existsSync(path.join(directory, 'probe-report.json'))).toBe(true);
      const retained = readFileSync(path.join(directory, 'probe-report.json'), 'utf8');
      expect(retained).not.toContain('Alice Example');
      expect(retained).toContain('[USER]');
      const message = failureOf(() => expectExit(run, 1));
      expect(message).toContain(path.basename(directory));
      expect(message).toContain('probe-report.json');
      expect(message).toContain('fault-probe');
    } finally {
      if (run.reportDirectory !== null) rmSync(run.reportDirectory, { recursive: true, force: true });
    }
  });

  test('an unexpected exit that writes no report removes its empty diagnostic directory', () => {
    const run = spawnDiagnosedNode(['-e', "console.log(process.execArgv.find(argument => argument.startsWith('--report-directory=')).slice('--report-directory='.length)); process.exit(3);"], {}, appRoot);
    expect(run.status).toBe(3);
    expect(run.reportDirectory).toBeNull();
    expect(run.reportFiles).toEqual([]);
    expect(existsSync(run.stdout.trim())).toBe(false);
    expect(failureOf(() => expectExit(run, 1))).toMatch(/none was written/);
  });
});
