import { authenticatedRequest } from '@/lib/authenticated-rest';

import { workflowErrorFrom } from './workflow-error';

export type WorkerPayoutTransferStatus = 'requested' | 'approved' | 'processing' | 'unknown' | 'succeeded';
export type WorkerSettlementStatus = 'awaiting_balance' | 'balance_failed' | 'closed';

export type WorkerSettlement = {
  jobId: string;
  requestId: string;
  status: WorkerSettlementStatus;
  agreedMinor: number;
  currency: 'VND';
  customerSettled: boolean;
  payoutEnabled: boolean;
  createdAt: string;
  closedAt: string | null;
  payout: { status: WorkerPayoutTransferStatus; amountMinor: number | null; feeMinor: number | null } | null;
};

const settlementStatuses: readonly unknown[] = ['awaiting_balance', 'balance_failed', 'closed'];
const payoutStatuses: readonly unknown[] = ['requested', 'approved', 'processing', 'unknown', 'succeeded'];
const rowLimit = 100;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isMoney = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isInstant = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isIdentifier = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function toSettlement(value: unknown): WorkerSettlement {
  if (!isRecord(value)) throw new Error('Invalid settlement response');
  const payoutStatus = value.payout_status ?? null;
  const amount = value.payout_amount_minor ?? null;
  const fee = value.payout_fee_minor ?? null;
  const closedAt = value.closed_at ?? null;
  const consistent = payoutStatus === null ? amount === null && fee === null : isMoney(amount) && isMoney(fee);
  if (!isIdentifier(value.job_id) || !isIdentifier(value.request_id) || !settlementStatuses.includes(value.status) || !isMoney(value.agreed_minor)
    || value.currency !== 'VND' || typeof value.customer_settled !== 'boolean' || typeof value.payout_enabled !== 'boolean'
    || !isInstant(value.created_at) || (closedAt !== null && !isInstant(closedAt))
    || (payoutStatus !== null && !payoutStatuses.includes(payoutStatus)) || !consistent
    || value.customer_settled !== (value.status === 'closed')) {
    throw new Error('Invalid settlement response');
  }
  return {
    jobId: value.job_id, requestId: value.request_id, status: value.status as WorkerSettlementStatus, agreedMinor: value.agreed_minor,
    currency: 'VND', customerSettled: value.customer_settled, payoutEnabled: value.payout_enabled, createdAt: value.created_at, closedAt,
    payout: payoutStatus === null ? null : { status: payoutStatus as WorkerPayoutTransferStatus, amountMinor: amount as number, feeMinor: fee as number },
  };
}

export async function readWorkerSettlements(userId: string, signal: AbortSignal): Promise<WorkerSettlement[]> {
  const response = await authenticatedRequest(userId, 'rpc/worker_settlement_status', { method: 'POST', body: '{}', signal });
  if (!response.ok) throw await workflowErrorFrom(response);
  const result: unknown = await response.json();
  if (!Array.isArray(result) || result.length > rowLimit) throw new Error('Invalid settlement response');
  return result.map(toSettlement);
}
