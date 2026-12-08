export type QualificationStatus = 'incomplete' | 'pending_review' | 'approved' | 'rejected' | 'suspended';
export type QualificationDecision = 'approve' | 'reject' | 'request_correction' | 'suspend' | 'reinstate';

export type QualificationRow = {
  worker_id: string; display_name: string | null; trade: string | null; area: string | null; status: QualificationStatus;
  profile_version: number; submitted_version: number | null; submitted_at: string | null; reason: string | null;
};

export type QualificationPage = { total: number; next_offset: number | null; items: QualificationRow[] };

export type QualificationDetail = {
  worker_id: string; status: QualificationStatus; profile_version: number; submitted_version: number | null; submitted_at: string | null; reason: string | null;
  profile: { display_name: string; trade: string; area: string; experience_years: number; about: string; skills: string[]; service_ids: string[]; radius_km: number } | null;
  documents: { id: string; kind: string; title: string; status: string; path: string }[];
  certificates: { id: string; title: string; status: string }[];
  history: { decision: string; profile_version: number; reason: string | null; actor_id: string; created_at: string }[];
};

export const qualificationStatuses: readonly QualificationStatus[] = ['pending_review', 'approved', 'rejected', 'suspended', 'incomplete'];

export function decisionsFor(status: QualificationStatus): readonly QualificationDecision[] {
  if (status === 'pending_review') return ['approve', 'reject', 'request_correction'];
  if (status === 'suspended') return ['reinstate', 'request_correction'];
  return status === 'approved' ? ['suspend'] : [];
}

export function decisionVersion(detail: Pick<QualificationDetail, 'status' | 'profile_version' | 'submitted_version'>): number {
  return detail.status === 'pending_review' ? detail.submitted_version ?? detail.profile_version : detail.profile_version;
}

export function needsReason(decision: QualificationDecision): boolean {
  return decision !== 'approve';
}

export function isQualificationRows(value: unknown): value is QualificationRow[] {
  return Array.isArray(value) && value.every(item => typeof item === 'object' && item !== null
    && typeof (item as QualificationRow).worker_id === 'string' && qualificationStatuses.includes((item as QualificationRow).status));
}

export function isQualificationPage(value: unknown): value is QualificationPage {
  const page = value as QualificationPage | null;
  return typeof page === 'object' && page !== null && Number.isSafeInteger(page.total) && isQualificationRows(page.items)
    && (page.next_offset === null || Number.isSafeInteger(page.next_offset));
}

export function isQualificationDetail(value: unknown): value is QualificationDetail {
  const item = value as QualificationDetail | null;
  return typeof item === 'object' && item !== null && typeof item.worker_id === 'string' && qualificationStatuses.includes(item.status)
    && Number.isSafeInteger(item.profile_version) && Array.isArray(item.documents) && Array.isArray(item.certificates) && Array.isArray(item.history);
}
