import { readFileSync } from 'node:fs';
import path from 'node:path';
import { hostedTargets } from '../lib/environment-targets';

type BuildProfile = { distribution?: string; environment?: string; env?: Record<string, string> };
type EasConfig = { build: Record<string, BuildProfile> };

const easConfig = JSON.parse(readFileSync(path.resolve(__dirname, '../../eas.json'), 'utf8')) as EasConfig;
const nativeTargetUrlVariables: Readonly<Record<string, string>> = {
  testflight: 'EXPO_PUBLIC_TESTFLIGHT_SUPABASE_URL',
  'app-store': 'EXPO_PUBLIC_APP_STORE_SUPABASE_URL',
};

const nativeImpactPatterns: readonly RegExp[] = [
  /^package-lock\.json$/,
  /^apps\/mobile\/package\.json$/,
  /^apps\/mobile\/app\.json$/,
  /^apps\/mobile\/eas\.json$/,
  /^apps\/mobile\/(?:ios|android)\//,
  /^apps\/mobile\/src\/theme\/typeface(?:\.test)?\.tsx?$/,
  /^apps\/mobile\/src\/theme\/use-typeface\.ts$/,
  /^apps\/mobile\/src\/app\/_layout\.tsx$/,
  /^apps\/mobile\/src\/lib\/config\.ts$/,
  /^apps\/mobile\/src\/lib\/environment-targets\.ts$/,
  /^apps\/mobile\/assets\//,
];

export function nativeReleaseRequired(changedPaths: readonly string[]): boolean {
  return changedPaths.some((file) => {
    const normalized = file.split('\\').join('/');
    return nativeImpactPatterns.some((pattern) => pattern.test(normalized));
  });
}

const acceptanceTiers = [
  'engineering',
  'web-preview',
  'production-bundle',
  'simulator',
  'physical-device',
  'release-authorization',
] as const;
type AcceptanceTier = (typeof acceptanceTiers)[number];
type Evidence = { tier: AcceptanceTier; revision: string; passed: boolean };

export function releaseReady(evidence: readonly Evidence[], revision: string): boolean {
  const forRevision = evidence.filter((item) => item.revision === revision);
  return acceptanceTiers.every((tier) => {
    const records = forRevision.filter((item) => item.tier === tier);
    return records.length > 0 && records.every((item) => item.passed);
  });
}

describe('EAS hosted native profiles', () => {
  const hostedProfiles = Object.entries(easConfig.build).filter(([name]) => name in nativeTargetUrlVariables);

  test('every hosted native profile is a production store build that targets the approved origin', () => {
    expect(hostedProfiles.map(([name]) => name).sort()).toEqual(Object.keys(nativeTargetUrlVariables).sort());
    for (const [name, profile] of hostedProfiles) {
      expect(profile.distribution).toBe('store');
      expect(profile.environment).toBe('production');
      expect(profile.env?.EXPO_PUBLIC_NESTSCOUT_TARGET).toBe(name);
      const urlVariable = nativeTargetUrlVariables[name];
      const url = urlVariable ? profile.env?.[urlVariable] : undefined;
      expect(url && new URL(url).origin).toBe(hostedTargets.production.origin);
    }
  });

  test('no build profile commits a publishable key, secret or token; those stay in EAS secrets', () => {
    for (const [, profile] of Object.entries(easConfig.build)) {
      expect(Object.keys(profile.env ?? {}).filter((key) => /KEY|SECRET|TOKEN|PASSWORD|PRIVATE|CREDENTIAL/i.test(key))).toEqual([]);
    }
  });
});

describe('native release impact', () => {
  test.each([
    [['package-lock.json'], 'a root lockfile change can move a native dependency'],
    [['apps/mobile/package.json'], 'mobile manifest change'],
    [['apps/mobile/app.json'], 'Expo plugin configuration'],
    [['apps/mobile/src/theme/typeface.ts'], 'font registration'],
    [['apps/mobile/src/app/_layout.tsx'], 'startup gate'],
    [['apps/mobile/src/lib/config.ts'], 'runtime target selection'],
  ])('requires native evidence for %j (%s)', (changed) => {
    expect(nativeReleaseRequired(changed)).toBe(true);
  });

  test.each([
    [['services/kael-core/src/lib.rs'], 'backend-only change'],
    [['docs/mobile-application.md'], 'documentation-only change'],
    [['scripts/check-hygiene.mjs'], 'tooling-only change'],
    [['apps/mobile/src/features/horizon/content.ts'], 'feature copy without native configuration'],
  ])('does not require native evidence for %j (%s)', (changed) => {
    expect(nativeReleaseRequired(changed)).toBe(false);
  });

  test('a Windows-separated native path is recognised', () => {
    expect(nativeReleaseRequired(['apps\\mobile\\app.json'])).toBe(true);
  });

  test('a mixed change requires native evidence when any native path is included', () => {
    expect(nativeReleaseRequired(['docs/x.md', 'apps/mobile/app.json'])).toBe(true);
  });
});

describe('release readiness evidence', () => {
  const revision = 'abc123';
  const allEngineering: Evidence[] = [
    { tier: 'engineering', revision, passed: true },
    { tier: 'web-preview', revision, passed: true },
    { tier: 'production-bundle', revision, passed: true },
    { tier: 'simulator', revision, passed: true },
  ];

  test('green engineering, web, bundle and simulator evidence alone never establishes release readiness', () => {
    expect(releaseReady(allEngineering, revision)).toBe(false);
  });

  test('readiness requires physical-device and release authorization evidence for the same revision', () => {
    const complete: Evidence[] = [
      ...allEngineering,
      { tier: 'physical-device', revision, passed: true },
      { tier: 'release-authorization', revision, passed: true },
    ];
    expect(releaseReady(complete, revision)).toBe(true);
    expect(releaseReady(complete, 'other-revision')).toBe(false);
  });

  test('a failed record beside a passed record for the same tier blocks readiness', () => {
    const contradictory: Evidence[] = [
      ...allEngineering,
      { tier: 'physical-device', revision, passed: true },
      { tier: 'physical-device', revision, passed: false },
      { tier: 'release-authorization', revision, passed: true },
    ];
    expect(releaseReady(contradictory, revision)).toBe(false);
  });

  test('a failed or stale physical-device record cannot satisfy readiness', () => {
    const failed: Evidence[] = [
      ...allEngineering,
      { tier: 'physical-device', revision, passed: false },
      { tier: 'release-authorization', revision, passed: true },
    ];
    expect(releaseReady(failed, revision)).toBe(false);
  });
});
