export const onboardingOutcomes = ['completed', 'skipped'] as const;

export type OnboardingOutcome = (typeof onboardingOutcomes)[number];

export type OnboardingRole = 'client' | 'worker';

export type OnboardingMark = Readonly<{ outcome: OnboardingOutcome; at: string }>;

export type OnboardingEntry =
  | Readonly<{ state: 'done'; outcome: OnboardingOutcome; at: string }>
  | Readonly<{ state: 'existing' }>
  | Readonly<{ state: 'progress'; step: number }>;

export type GuideRef = Readonly<{
  role: OnboardingRole;
  id: string;
  version: number;
  gated: boolean;
}>;

export type OnboardingMarks = Readonly<{ legacy: OnboardingMark | null; guides: Readonly<Record<string, OnboardingMark>> }>;

export const metadataKey = 'onboarding';
export const recordVersion = 1;
export const guidesMetadataKey = 'onboarding_guides';
export const guidesRecordVersion = 2;
export const baselineId = 'baseline';

export function baselineKey(role: OnboardingRole): string {
  return guideKey({ role, id: baselineId, version: 1 });
}

export const guideCapacity = 64;

const guideKeyPattern = /^(client|worker)\.[a-z][a-z0-9-]{0,39}@[1-9][0-9]{0,3}$/;

export function guideKey(ref: Pick<GuideRef, 'role' | 'id' | 'version'>): string {
  return `${ref.role}.${ref.id}@${ref.version}`;
}

export function isGuideKey(value: string): boolean {
  return guideKeyPattern.test(value);
}

export function isOnboardingOutcome(value: unknown): value is OnboardingOutcome {
  return onboardingOutcomes.some(outcome => outcome === value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function parseGuideMark(value: unknown): OnboardingMark | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (!isOnboardingOutcome(record.outcome) || !isTimestamp(record.at)) return null;
  return { outcome: record.outcome, at: record.at };
}

export function parseMark(value: unknown): OnboardingMark | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.v !== recordVersion) return null;
  return parseGuideMark(record);
}

export function parseGuideMarks(value: unknown): Readonly<Record<string, OnboardingMark>> {
  if (typeof value !== 'object' || value === null) return {};
  const record = value as Record<string, unknown>;
  if (record.v !== guidesRecordVersion || typeof record.marks !== 'object' || record.marks === null) return {};
  const parsed: Record<string, OnboardingMark> = {};
  for (const [key, candidate] of Object.entries(record.marks as Record<string, unknown>)) {
    if (Object.keys(parsed).length >= guideCapacity) break;
    const mark = isGuideKey(key) ? parseGuideMark(candidate) : null;
    if (mark !== null) parsed[key] = mark;
  }
  return parsed;
}

function userMetadata(user: unknown): Record<string, unknown> | null {
  if (typeof user !== 'object' || user === null) return null;
  const metadata = (user as { user_metadata?: unknown }).user_metadata;
  return typeof metadata === 'object' && metadata !== null ? metadata as Record<string, unknown> : null;
}

export function marksFromUser(user: unknown): OnboardingMarks {
  const metadata = userMetadata(user);
  if (metadata === null) return { legacy: null, guides: {} };
  return { legacy: parseMark(metadata[metadataKey]), guides: parseGuideMarks(metadata[guidesMetadataKey]) };
}

export function metadataForGuides(guides: Readonly<Record<string, OnboardingMark>>): Record<string, unknown> {
  const marks: Record<string, { outcome: OnboardingOutcome; at: string }> = {};
  for (const [key, mark] of Object.entries(guides)) marks[key] = { outcome: mark.outcome, at: mark.at };
  return { [guidesMetadataKey]: { v: guidesRecordVersion, marks } };
}

export function parseEntry(value: unknown): OnboardingEntry | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.state === 'existing') return { state: 'existing' };
  if (record.state === 'progress') {
    return typeof record.step === 'number' && Number.isInteger(record.step) && record.step >= 0 ? { state: 'progress', step: record.step } : null;
  }
  if (record.state === 'done' && isOnboardingOutcome(record.outcome) && isTimestamp(record.at)) return { state: 'done', outcome: record.outcome, at: record.at };
  return null;
}
