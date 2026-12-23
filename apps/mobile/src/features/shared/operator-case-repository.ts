import { callRpc } from './customer-data-repository';
import { jobStages, type JobStage } from './dispatch-repository';

export type ServiceCaseKind = 'dispute' | 'aftercare';
export type CaseResolutionOutcome = 'accepted' | 'revision_requested' | 'resolved' | 'declined';

export type OperatorServiceCase = {
  caseId: string;
  jobId: string;
  kind: ServiceCaseKind;
  reason: string;
  jobStage: JobStage;
  openedAt: string;
  escalatedAt: string | null;
  claimedByMe: boolean;
  claimedByOther: boolean;
  claimExpiresAt: string | null;
};

export type CaseAuditEntry = {
  event: 'opened' | 'claimed' | 'released' | 'escalated' | 'resolved' | 'refund_requested' | 'adjustment_recorded';
  actorId: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
};

export const caseOutcomesByKind: Record<ServiceCaseKind, readonly CaseResolutionOutcome[]> = {
  dispute: ['accepted', 'revision_requested'],
  aftercare: ['resolved', 'declined'],
};

export const caseNoteLimit = 2000;
export const escalationNoteLimit = 500;

const kinds: readonly unknown[] = ['dispute', 'aftercare'];
const auditEvents: readonly unknown[] = ['opened', 'claimed', 'released', 'escalated', 'resolved', 'refund_requested', 'adjustment_recorded'];
const caseRowLimit = 200;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isInstant = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isMinor = (value: number) => Number.isSafeInteger(value) && value >= 0;

function toCase(row: unknown): OperatorServiceCase {
  if (!isRecord(row)) throw new Error('Invalid case response');
  const escalated = row.escalated_at ?? null;
  const expires = row.claim_expires_at ?? null;
  if (typeof row.case_id !== 'string' || typeof row.job_id !== 'string' || !kinds.includes(row.kind) || typeof row.reason !== 'string'
    || !(jobStages as readonly unknown[]).includes(row.job_stage) || !isInstant(row.opened_at) || (escalated !== null && !isInstant(escalated))
    || typeof row.claimed_by_me !== 'boolean' || typeof row.claimed_by_other !== 'boolean' || (row.claimed_by_me && row.claimed_by_other)
    || (expires !== null && !isInstant(expires)) || ((row.claimed_by_me || row.claimed_by_other) !== (expires !== null))) {
    throw new Error('Invalid case response');
  }
  return {
    caseId: row.case_id, jobId: row.job_id, kind: row.kind as ServiceCaseKind, reason: row.reason, jobStage: row.job_stage as JobStage,
    openedAt: row.opened_at, escalatedAt: escalated, claimedByMe: row.claimed_by_me, claimedByOther: row.claimed_by_other, claimExpiresAt: expires,
  };
}

function toAudit(row: unknown): CaseAuditEntry {
  if (!isRecord(row) || !auditEvents.includes(row.event) || !isInstant(row.created_at)
    || (row.actor_id !== null && typeof row.actor_id !== 'string') || !isRecord(row.detail ?? {})) {
    throw new Error('Invalid audit response');
  }
  return { event: row.event as CaseAuditEntry['event'], actorId: row.actor_id as string | null, detail: (row.detail ?? {}) as Record<string, unknown>, createdAt: row.created_at };
}

export async function readOperatorServiceCases(userId: string, signal: AbortSignal): Promise<OperatorServiceCase[]> {
  const result = await callRpc(userId, 'operator_open_service_cases', {}, signal);
  if (!Array.isArray(result) || result.length > caseRowLimit) throw new Error('Invalid case response');
  return result.map(toCase);
}

export async function readOperatorCaseAudit(userId: string, caseId: string, signal: AbortSignal): Promise<CaseAuditEntry[]> {
  const result = await callRpc(userId, 'operator_case_audit', { p_case_id: caseId }, signal);
  if (!Array.isArray(result)) throw new Error('Invalid audit response');
  return result.map(toAudit);
}

export async function claimOperatorServiceCase(userId: string, caseId: string, key: string, signal: AbortSignal): Promise<void> {
  const result = await callRpc(userId, 'operator_claim_service_case', { p_case_id: caseId, p_key: key }, signal);
  if (!isRecord(result) || result.case_id !== caseId || !isInstant(result.claimed_until)) throw new Error('Invalid claim response');
}

export async function releaseOperatorServiceCase(userId: string, caseId: string, signal: AbortSignal): Promise<void> {
  const result = await callRpc(userId, 'operator_release_service_case', { p_case_id: caseId }, signal);
  if (typeof result !== 'boolean') throw new Error('Invalid release response');
}

export async function escalateOperatorServiceCase(userId: string, caseId: string, note: string, key: string, signal: AbortSignal): Promise<void> {
  const trimmed = note.trim();
  if (trimmed === '' || trimmed.length > escalationNoteLimit) throw new Error('Invalid escalation note');
  const result = await callRpc(userId, 'operator_escalate_service_case', { p_case_id: caseId, p_note: trimmed, p_key: key }, signal);
  if (!isRecord(result) || result.case_id !== caseId || result.escalated !== true) throw new Error('Invalid escalation response');
}

export type CaseResolutionInput = { outcome: CaseResolutionOutcome; note: string; refundMinor: number; adjustmentMinor: number; workerFault?: boolean };

export async function resolveOperatorServiceCase(userId: string, caseId: string, input: CaseResolutionInput, key: string, signal: AbortSignal): Promise<void> {
  const note = input.note.trim();
  if (note === '' || note.length > caseNoteLimit || !isMinor(input.refundMinor) || !isMinor(input.adjustmentMinor)) throw new Error('Invalid resolution');
  const body = { p_case_id: caseId, p_outcome: input.outcome, p_note: note, p_key: key, p_refund_minor: input.refundMinor, p_adjustment_minor: input.adjustmentMinor,
    ...(input.workerFault ? { p_worker_fault: true } : {}) };
  const result = await callRpc(userId, 'operator_resolve_service_case', body, signal);
  if (!isRecord(result) || result.case_id !== caseId || result.outcome !== input.outcome) throw new Error('Invalid resolution response');
}
