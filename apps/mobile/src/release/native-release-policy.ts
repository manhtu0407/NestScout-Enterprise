import { hostedTargets } from '../lib/environment-targets.ts';

export const hermesRuntime = { reactNative: '0.88.2', hermesCompiler: '260318099.0.5' } as const;

export const acceptanceTiers = ['physical-device', 'release-authorization'] as const;
export type AcceptanceTier = (typeof acceptanceTiers)[number];

export const hostedNativeProfiles = ['testflight', 'app-store'] as const;
export type HostedNativeProfile = (typeof hostedNativeProfiles)[number];

export const hostedProfileVariables: Readonly<Record<HostedNativeProfile, { url: string; key: string }>> = {
  testflight: { url: 'EXPO_PUBLIC_TESTFLIGHT_SUPABASE_URL', key: 'EXPO_PUBLIC_TESTFLIGHT_SUPABASE_PUBLISHABLE_KEY' },
  'app-store': { url: 'EXPO_PUBLIC_APP_STORE_SUPABASE_URL', key: 'EXPO_PUBLIC_APP_STORE_SUPABASE_PUBLISHABLE_KEY' },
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

export const releaseEvidenceVariable = 'NESTSCOUT_RELEASE_EVIDENCE';
const credentialName = /KEY|SECRET|TOKEN|PASSWORD|PRIVATE|CREDENTIAL/i;
const publishableKey = /^sb_publishable_[A-Za-z0-9_-]+$/;
const revisionPattern = /^[a-f0-9]{40}$/;
const sha256Pattern = /^[a-f0-9]{64}$/;
const isoTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

function acceptanceTimeIsValid(value: string): boolean {
  if (!isoTimePattern.test(value)) return false;
  const time = Date.parse(value);
  if (Number.isNaN(time) || time > Date.now()) return false;
  return new Date(time).toISOString().slice(0, 10) === value.slice(0, 10);
}

export type EasProfile = { distribution?: string; environment?: string; env?: Record<string, string> };
export type EasSubmitProfile = { ios?: { groups?: unknown } };

export type EvidenceRecord = {
  tier: AcceptanceTier;
  revision: string;
  build: { profile: string; id: string; artifactSha256: string };
  runtime: { reactNative: string; hermesCompiler: string };
  verification?: { method: string; result: string; reportSha256: string };
  acceptance?: { by: string; at: string; reference: string };
};

export type ReleaseContext = {
  profile: HostedNativeProfile;
  revision: string | undefined;
  artifactSha256: string | undefined;
  carriedRevision?: string;
};

export function testflightGroupErrors(profile: EasSubmitProfile | undefined): string[] {
  const groups = profile?.ios?.groups;
  if (!Array.isArray(groups) || groups.length === 0 || groups.some((group: unknown) => typeof group !== 'string' || group.trim().length === 0)) {
    return ['testflight: candidate submission requires at least one configured internal TestFlight group'];
  }
  return [];
}

export function normalizeRepositoryPath(file: string): string {
  return file.split('\\').join('/');
}

export function nativeReleaseRequired(changedPaths: readonly string[]): boolean {
  return changedPaths.map(normalizeRepositoryPath).some((file) => startupCriticalModules.includes(file) || nativeImpactPatterns.some((pattern) => pattern.test(file)));
}

export function isHostedNativeProfile(name: string): name is HostedNativeProfile {
  return (hostedNativeProfiles as readonly string[]).includes(name);
}

export function distributionOf(profile: EasProfile): 'store' | 'internal' | undefined {
  if (profile.distribution === undefined || profile.distribution === 'store') return 'store';
  if (profile.distribution === 'internal') return 'internal';
  return undefined;
}

export function storeProfileErrors(build: Readonly<Record<string, EasProfile>>): string[] {
  return Object.entries(build).flatMap(([name, profile]) => {
    if (isHostedNativeProfile(name)) return [];
    const distribution = distributionOf(profile);
    if (distribution === 'internal') return [];
    if (distribution === undefined) return [`${name}: the distribution value is not recognised; only store or internal is classified`];
    return [`${name}: a store distribution profile must be one of ${hostedNativeProfiles.join(', ')} to pass the native release gate`];
  });
}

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
    if (key === releaseEvidenceVariable) return [`${label}: ${key} must not be committed; acceptance is supplied to native:preflight --mode release, never by eas.json`];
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

export function buildTimeEvidenceErrors(env: Readonly<Record<string, string | undefined>>): string[] {
  if (env[releaseEvidenceVariable] === undefined) return [];
  return [`${releaseEvidenceVariable} is not read at build time; native acceptance is checked by native:preflight --mode release before submission`];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRevision(value: unknown): value is string {
  return typeof value === 'string' && revisionPattern.test(value);
}

function isSha256(value: unknown): value is string {
  return typeof value === 'string' && sha256Pattern.test(value);
}

function recordShapeErrors(item: unknown, index: number): string[] {
  const label = `evidence entry ${index}`;
  if (!isObject(item)) return [`${label} is not an object`];
  const errors: string[] = [];
  if (!(acceptanceTiers as readonly unknown[]).includes(item.tier)) errors.push(`${label} has an unknown tier`);
  if (!isRevision(item.revision)) errors.push(`${label} needs a full 40-character commit revision`);
  const build = isObject(item.build) ? item.build : undefined;
  if (!build || typeof build.profile !== 'string' || typeof build.id !== 'string' || build.id.length === 0 || !isSha256(build.artifactSha256)) {
    errors.push(`${label} needs build profile, id and a sha256 artifactSha256`);
  }
  const runtime = isObject(item.runtime) ? item.runtime : undefined;
  if (!runtime || typeof runtime.reactNative !== 'string' || typeof runtime.hermesCompiler !== 'string') errors.push(`${label} needs runtime reactNative and hermesCompiler`);
  if (item.tier === 'physical-device') {
    const verification = isObject(item.verification) ? item.verification : undefined;
    if (!verification || typeof verification.method !== 'string' || typeof verification.result !== 'string' || !isSha256(verification.reportSha256)) {
      errors.push(`${label} needs verification method, result and a sha256 reportSha256`);
    } else if (!['pass', 'fail'].includes(verification.result)) errors.push(`${label} verification result must be pass or fail`);
  }
  if (item.tier === 'release-authorization') {
    const acceptance = isObject(item.acceptance) ? item.acceptance : undefined;
    if (!acceptance || typeof acceptance.by !== 'string' || typeof acceptance.at !== 'string' || typeof acceptance.reference !== 'string' || acceptance.reference.length === 0) {
      errors.push(`${label} needs acceptance by, at and reference`);
    }
  }
  return errors;
}

export function evidenceShapeErrors(value: unknown): string[] {
  if (!Array.isArray(value)) return ['release evidence must be a JSON array'];
  return value.flatMap((item: unknown, index) => recordShapeErrors(item, index));
}

function recordErrors(record: EvidenceRecord, tier: AcceptanceTier, context: ReleaseContext, revision: string, artifactSha256: string): string[] {
  const label = `${context.profile}: ${tier} evidence at ${record.revision}`;
  const acceptedRevisions = tier === 'physical-device' && context.carriedRevision !== undefined ? [revision, context.carriedRevision] : [revision];
  const errors: string[] = [];
  if (!acceptedRevisions.includes(record.revision)) errors.push(`${label} is stale: it does not bind to the release revision`);
  if (record.build.profile !== context.profile) errors.push(`${label} was built for another profile`);
  if (record.build.artifactSha256 !== artifactSha256) errors.push(`${label} does not match the release artifact`);
  if (record.runtime.reactNative !== hermesRuntime.reactNative || record.runtime.hermesCompiler !== hermesRuntime.hermesCompiler) {
    errors.push(`${label} was verified on an unexpected runtime`);
  }
  if (tier === 'physical-device') {
    if (record.verification?.method !== 'physical-device') errors.push(`${label} is simulated and cannot satisfy physical-device acceptance`);
    else if (record.verification.result !== 'pass') errors.push(`${label} did not pass`);
  } else if (record.acceptance?.by !== 'founder') {
    errors.push(`${label} lacks Founder acceptance`);
  } else if (!acceptanceTimeIsValid(record.acceptance.at)) {
    errors.push(`${label} needs a valid acceptance time`);
  }
  return errors;
}

export function releaseEvidenceErrors(records: readonly EvidenceRecord[], context: ReleaseContext): string[] {
  const { profile, revision, artifactSha256 } = context;
  if (!isRevision(revision)) return [`${profile}: the checkout revision must be a full commit hash`];
  if (!isSha256(artifactSha256)) return [`${profile}: an artifact file is required to bind release evidence`];
  if (new Set(records.map((record) => record.build.id)).size > 1) {
    return [`${profile}: release evidence names more than one build id; every record must come from the same build`];
  }
  const requiredTiers: readonly AcceptanceTier[] = profile === 'testflight' ? ['release-authorization'] : acceptanceTiers;
  return acceptanceTiers.flatMap((tier) => {
    const matching = records.filter((record) => record.tier === tier);
    if (matching.length === 0) return requiredTiers.includes(tier) ? [`${profile}: release evidence for tier ${tier} is missing`] : [];
    return matching.flatMap((record) => recordErrors(record, tier, context, revision, artifactSha256));
  });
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
