import { hostedTargets } from '../lib/environment-targets.ts';

export const acceptanceTiers = ['engineering', 'web-preview', 'production-bundle', 'simulator', 'physical-device', 'release-authorization'] as const;
export type AcceptanceTier = (typeof acceptanceTiers)[number];
export type Evidence = { tier: AcceptanceTier; revision: string; passed: boolean };

export const hostedNativeProfiles = ['testflight', 'app-store'] as const;
export type HostedNativeProfile = (typeof hostedNativeProfiles)[number];

export const hostedProfileVariables: Readonly<Record<HostedNativeProfile, { url: string; key: string }>> = {
  testflight: { url: 'EXPO_PUBLIC_TESTFLIGHT_SUPABASE_URL', key: 'EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY' },
  'app-store': { url: 'EXPO_PUBLIC_APP_STORE_SUPABASE_URL', key: 'EXPO_PUBLIC_APP_STORE_SUPABASE_PUBLISHABLE_KEY' },
};

export const requiredTiersByProfile: Readonly<Record<HostedNativeProfile, readonly AcceptanceTier[]>> = {
  testflight: [],
  'app-store': acceptanceTiers,
};

export const startupCriticalModules: readonly string[] = [
  'apps/mobile/src/features/horizon/request-views.ts',
  'apps/mobile/src/features/horizon/content.ts',
];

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
  /^apps\/mobile\/src\/release\//,
  /^apps\/mobile\/assets\//,
];

export function normalizeRepositoryPath(file: string): string {
  return file.split('\\').join('/');
}

export function nativeReleaseRequired(changedPaths: readonly string[]): boolean {
  return changedPaths.map(normalizeRepositoryPath).some((file) => startupCriticalModules.includes(file) || nativeImpactPatterns.some((pattern) => pattern.test(file)));
}

export function isHostedNativeProfile(name: string): name is HostedNativeProfile {
  return (hostedNativeProfiles as readonly string[]).includes(name);
}

export function storeProfileErrors(build: Readonly<Record<string, EasProfile>>): string[] {
  return Object.entries(build)
    .filter(([name, profile]) => (profile.distribution ?? 'store') === 'store' && !isHostedNativeProfile(name))
    .map(([name]) => `${name}: a store distribution profile must be one of ${hostedNativeProfiles.join(', ')} to pass the native release gate`);
}

export function evidenceShapeErrors(value: unknown): string[] {
  if (!Array.isArray(value)) return ['release evidence must be a JSON array'];
  const errors: string[] = [];
  value.forEach((item: unknown, index) => {
    const record = item as Partial<Record<keyof Evidence, unknown>> | null;
    if (typeof record !== 'object' || record === null) errors.push(`evidence entry ${index} is not an object`);
    else if (!(acceptanceTiers as readonly unknown[]).includes(record.tier)) errors.push(`evidence entry ${index} has an unknown tier`);
    else if (typeof record.revision !== 'string' || record.revision.length === 0) errors.push(`evidence entry ${index} needs a revision`);
    else if (typeof record.passed !== 'boolean') errors.push(`evidence entry ${index} needs a boolean passed`);
  });
  return errors;
}

export function missingEvidenceTiers(evidence: readonly Evidence[], revision: string, tiers: readonly AcceptanceTier[]): AcceptanceTier[] {
  const forRevision = evidence.filter((item) => item.revision === revision);
  return tiers.filter((tier) => {
    const records = forRevision.filter((item) => item.tier === tier);
    return !(records.length > 0 && records.every((item) => item.passed === true));
  });
}

export function releaseReady(evidence: readonly Evidence[], revision: string): boolean {
  return missingEvidenceTiers(evidence, revision, acceptanceTiers).length === 0;
}

export const releaseEvidenceVariable = 'NESTSCOUT_RELEASE_EVIDENCE';
const credentialName = /KEY|SECRET|TOKEN|PASSWORD|PRIVATE|CREDENTIAL/i;
const publishableKey = /^sb_publishable_[A-Za-z0-9_-]+$/;

export type EasProfile = { distribution?: string; environment?: string; env?: Record<string, string> };

export function checkCommittedProfile(name: HostedNativeProfile, profile: EasProfile | undefined): string[] {
  if (!profile) return [`${name}: profile is missing from eas.json`];
  const errors: string[] = [];
  if (profile.distribution !== 'store') errors.push(`${name}: distribution must be store`);
  if (profile.environment !== 'production') errors.push(`${name}: environment must be production`);
  if (profile.env?.EXPO_PUBLIC_NESTSCOUT_TARGET !== name) errors.push(`${name}: EXPO_PUBLIC_NESTSCOUT_TARGET must be ${name}`);
  const urlVariable = hostedProfileVariables[name].url;
  const origin = originOf(profile.env?.[urlVariable]);
  if (origin !== hostedTargets.production.origin) errors.push(`${name}: ${urlVariable} must be the approved production origin`);
  errors.push(...committedEnvErrors(name, profile));
  return errors;
}

export function committedEnvErrors(label: string, profile: EasProfile): string[] {
  return Object.keys(profile.env ?? {}).flatMap((key) => {
    if (key === releaseEvidenceVariable) return [`${label}: ${key} must not be committed; it is supplied by the release process, never by eas.json`];
    if (credentialName.test(key)) return [`${label}: ${key} must not be committed; keep credentials in EAS secrets`];
    return [];
  });
}

export function checkBuildEnvironment(name: HostedNativeProfile, env: Readonly<Record<string, string | undefined>>): string[] {
  const errors: string[] = [];
  if (env.EXPO_PUBLIC_NESTSCOUT_TARGET !== name) errors.push(`EXPO_PUBLIC_NESTSCOUT_TARGET must be ${name} for this build`);
  const { url, key } = hostedProfileVariables[name];
  if (originOf(env[url]) !== hostedTargets.production.origin) errors.push(`${url} must be the approved production origin`);
  const value = env[key];
  if (!value) errors.push(`${key} is required; set it as an EAS secret`);
  else if (value.startsWith('sb_secret_')) errors.push(`${key} must not be a secret key`);
  else if (!publishableKey.test(value)) errors.push(`${key} must be a publishable key`);
  return errors;
}

export function checkReleaseEvidence(name: HostedNativeProfile, evidence: readonly Evidence[] | undefined, revision: string | undefined): string[] {
  const tiers = requiredTiersByProfile[name];
  if (tiers.length === 0) return [];
  if (!revision) return [`${name}: the build revision is required to bind release evidence`];
  if (!evidence) return [`${name}: release evidence is required; set NESTSCOUT_RELEASE_EVIDENCE`];
  const shape = evidenceShapeErrors(evidence);
  if (shape.length > 0) return shape.map((error) => `${name}: ${error}`);
  const missing = missingEvidenceTiers(evidence, revision, tiers);
  return missing.map((tier) => `${name}: release evidence for tier ${tier} at ${revision} is missing or not passed`);
}

function originOf(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.username !== '' || url.password !== '' || (url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '') return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}
