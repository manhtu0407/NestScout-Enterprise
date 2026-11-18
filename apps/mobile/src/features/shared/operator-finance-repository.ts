import { callRpc } from './customer-data-repository';

export type FinanceExceptionKind =
  | 'unmatched_payment' | 'deposit_payment_failed' | 'paid_unconfirmed' | 'balance_failed'
  | 'refund_requested' | 'refund_approved' | 'refund_processing' | 'refund_unknown' | 'refund_failed' | 'worker_clawback_required';

export type FinanceException = {
  kind: FinanceExceptionKind;
  subjectId: string;
  intentId: string | null;
  amountMinor: number;
  status: string;
  createdAt: string;
};

export type PendingWorkerPayout = {
  payoutId: string;
  settlementId: string;
  jobId: string;
  status: 'requested' | 'approved' | 'processing' | 'unknown';
  grossMinor: number;
  feeMinor: number;
  amountMinor: number;
  requestedByMe: boolean;
  createdAt: string;
};

export type PayableSettlement = {
  settlementId: string;
  jobId: string;
  agreedMinor: number;
  clawbackMinor: number;
  closedAt: string;
  eligibleAt: string | null;
  holdElapsed: boolean;
  openCase: boolean;
  payoutEnabled: boolean;
};

export const payoutNoteLimit = 500;

const exceptionKinds: readonly unknown[] = ['unmatched_payment', 'deposit_payment_failed', 'paid_unconfirmed', 'balance_failed', 'refund_requested', 'refund_approved', 'refund_processing', 'refund_unknown', 'refund_failed', 'worker_clawback_required'];
const payoutStatuses: readonly unknown[] = ['requested', 'approved', 'processing', 'unknown'];
const rowLimit = 500;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isInstant = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isMinor = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function toException(row: unknown): FinanceException {
  if (!isRecord(row)) throw new Error('Invalid finance response');
  const intent = row.intent_id ?? null;
  if (!exceptionKinds.includes(row.kind) || !isId(row.subject_id) || (intent !== null && !isId(intent)) || !isMinor(row.amount_minor)
    || typeof row.status !== 'string' || !isInstant(row.created_at)) {
    throw new Error('Invalid finance response');
  }
  return { kind: row.kind as FinanceExceptionKind, subjectId: row.subject_id, intentId: intent, amountMinor: row.amount_minor, status: row.status, createdAt: row.created_at };
}

function toPayout(row: unknown): PendingWorkerPayout {
  if (!isRecord(row) || !isId(row.payout_id) || !isId(row.settlement_id) || !isId(row.job_id) || !payoutStatuses.includes(row.status)
    || !isMinor(row.gross_minor) || !isMinor(row.fee_minor) || !isMinor(row.amount_minor) || row.gross_minor !== row.fee_minor + row.amount_minor
    || typeof row.requested_by_me !== 'boolean' || !isInstant(row.created_at)) {
    throw new Error('Invalid payout response');
  }
  return {
    payoutId: row.payout_id, settlementId: row.settlement_id, jobId: row.job_id, status: row.status as PendingWorkerPayout['status'],
    grossMinor: row.gross_minor, feeMinor: row.fee_minor, amountMinor: row.amount_minor, requestedByMe: row.requested_by_me, createdAt: row.created_at,
  };
}

function toPayable(row: unknown): PayableSettlement {
  if (!isRecord(row) || !isId(row.settlement_id) || !isId(row.job_id) || !isMinor(row.agreed_minor) || !isMinor(row.clawback_minor)
    || !isInstant(row.closed_at) || (row.eligible_at !== null && !isInstant(row.eligible_at)) || (row.hold_elapsed !== null && typeof row.hold_elapsed !== 'boolean') || typeof row.open_case !== 'boolean'
    || typeof row.payout_enabled !== 'boolean') {
    throw new Error('Invalid settlement response');
  }
  return {
    settlementId: row.settlement_id, jobId: row.job_id, agreedMinor: row.agreed_minor, clawbackMinor: row.clawback_minor,
    closedAt: row.closed_at, eligibleAt: row.eligible_at, holdElapsed: row.hold_elapsed === true, openCase: row.open_case, payoutEnabled: row.payout_enabled,
  };
}

async function readRows(userId: string, name: string, signal: AbortSignal, limit: number, label: string): Promise<unknown[]> {
  const result = await callRpc(userId, name, {}, signal);
  if (!Array.isArray(result) || result.length > limit) throw new Error(`Invalid ${label} response`);
  return result;
}

export async function readFinanceExceptions(userId: string, signal: AbortSignal): Promise<FinanceException[]> {
  return (await readRows(userId, 'operator_finance_exceptions', signal, rowLimit, 'finance')).map(toException);
}

export async function readPendingWorkerPayouts(userId: string, signal: AbortSignal): Promise<PendingWorkerPayout[]> {
  return (await readRows(userId, 'operator_pending_worker_payouts', signal, 200, 'payout')).map(toPayout);
}

export async function readPayableSettlements(userId: string, signal: AbortSignal): Promise<PayableSettlement[]> {
  return (await readRows(userId, 'operator_payable_settlements', signal, 200, 'settlement')).map(toPayable);
}

export async function approveServiceRefund(userId: string, refundId: string, signal: AbortSignal): Promise<void> {
  const result = await callRpc(userId, 'approve_service_refund', { p_refund_id: refundId }, signal);
  if (!isRecord(result) || result.id !== refundId || typeof result.status !== 'string') throw new Error('Invalid refund response');
}

export async function approveWorkerPayout(userId: string, payoutId: string, signal: AbortSignal): Promise<void> {
  const result = await callRpc(userId, 'approve_worker_payout', { p_payout_id: payoutId }, signal);
  if (!isRecord(result) || result.id !== payoutId || typeof result.status !== 'string') throw new Error('Invalid payout response');
}

export async function requestWorkerPayout(userId: string, settlementId: string, note: string, key: string, signal: AbortSignal): Promise<void> {
  const trimmed = note.trim();
  if (trimmed === '' || trimmed.length > payoutNoteLimit) throw new Error('Invalid payout request');
  const result = await callRpc(userId, 'operator_request_worker_payout', { p_settlement_id: settlementId, p_key: key, p_note: trimmed }, signal);
  if (!isRecord(result) || !isId(result.id) || (result.status !== 'requested' && result.duplicate !== true)) throw new Error('Invalid payout response');
}
