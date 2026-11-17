import { workflowErrorFrom } from './workflow-error';
import { authenticatedRequest } from '@/lib/authenticated-rest';

export type BookingPhase =
  | 'awaiting_deposit_terms' | 'awaiting_consent' | 'awaiting_payment' | 'payment_unconfirmed' | 'confirming'
  | 'confirmed' | 'hold_expired' | 'hold_released' | 'unwound';

export type CustomerBookingStatus = {
  request_id: string;
  hold_id: string;
  hold_state: string;
  quote_version: number;
  amount_minor: number;
  currency: 'VND';
  hold_expires_at: string;
  intent_id: string | null;
  intent_status: string | null;
  deposit_minor: number | null;
  consented_at: string | null;
  collected_minor: number;
  refund_requested_minor: number;
  refund_succeeded_minor: number;
  phase: BookingPhase;
  payment_failure_count: number;
  last_payment_failure_at: string | null;
};

export type CustomerSettlementStatus = {
  job_id: string;
  request_id: string;
  status: 'awaiting_balance' | 'balance_failed' | 'closed';
  agreed_minor: number;
  deposit_credit_minor: number;
  balance_due_minor: number;
  balance_collected_minor: number;
  currency: 'VND';
  refund_requested_minor: number;
  refund_succeeded_minor: number;
  payable: false;
};

export type DepositTerms = {
  id: string;
  status: string;
  amount_minor: number;
  currency: 'VND';
  expires_at: string;
  payable: false;
  consented: boolean;
  refund_terms_version: string | null;
  refund_terms: string | null;
  terms_hash: string;
};

const phases: readonly string[] = [
  'awaiting_deposit_terms', 'awaiting_consent', 'awaiting_payment', 'payment_unconfirmed', 'confirming',
  'confirmed', 'hold_expired', 'hold_released', 'unwound',
];
const settlementStatuses: readonly string[] = ['awaiting_balance', 'balance_failed', 'closed'];

const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null);
const money = (value: unknown): boolean => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const instant = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));

function validBooking(value: unknown): value is CustomerBookingStatus {
  const item = record(value);
  return item !== null && text(item.request_id) && text(item.hold_id) && text(item.hold_state) && Number.isSafeInteger(item.quote_version)
    && money(item.amount_minor) && item.currency === 'VND' && instant(item.hold_expires_at)
    && (item.intent_id === null || text(item.intent_id)) && (item.intent_status === null || text(item.intent_status))
    && (item.deposit_minor === null || money(item.deposit_minor)) && (item.consented_at === null || instant(item.consented_at))
    && money(item.collected_minor) && money(item.refund_requested_minor) && money(item.refund_succeeded_minor)
    && typeof item.phase === 'string' && phases.includes(item.phase)
    && Number.isSafeInteger(item.payment_failure_count) && (item.payment_failure_count as number) >= 0
    && (item.last_payment_failure_at === null || instant(item.last_payment_failure_at));
}

function validSettlement(value: unknown): value is CustomerSettlementStatus {
  const item = record(value);
  return item !== null && text(item.job_id) && text(item.request_id) && typeof item.status === 'string' && settlementStatuses.includes(item.status)
    && money(item.agreed_minor) && money(item.deposit_credit_minor) && money(item.balance_due_minor) && money(item.balance_collected_minor)
    && item.currency === 'VND' && money(item.refund_requested_minor) && money(item.refund_succeeded_minor) && item.payable === false;
}

function validTerms(value: unknown): value is DepositTerms {
  const item = record(value);
  return item !== null && text(item.id) && text(item.status) && money(item.amount_minor) && item.currency === 'VND' && instant(item.expires_at)
    && item.payable === false && typeof item.consented === 'boolean'
    && (item.refund_terms_version === null || typeof item.refund_terms_version === 'string')
    && (item.refund_terms === null || typeof item.refund_terms === 'string')
    && typeof item.terms_hash === 'string' && /^[0-9a-f]{64}$/.test(item.terms_hash);
}

async function readList<T>(userId: string, path: string, signal: AbortSignal, valid: (value: unknown) => value is T, label: string): Promise<T[]> {
  const response = await authenticatedRequest(userId, path, { method: 'POST', body: '{}', signal });
  if (!response.ok) throw await workflowErrorFrom(response);
  const result: unknown = await response.json();
  if (!Array.isArray(result) || result.length >= 1000 || !result.every(valid)) throw new Error(`Invalid ${label} response`);
  return result;
}

export const readCustomerBookingStatus = (userId: string, signal: AbortSignal): Promise<CustomerBookingStatus[]> =>
  readList(userId, 'rpc/customer_booking_status', signal, validBooking, 'booking status');

export const readCustomerSettlementStatus = (userId: string, signal: AbortSignal): Promise<CustomerSettlementStatus[]> =>
  readList(userId, 'rpc/customer_settlement_status', signal, validSettlement, 'settlement status');

async function callDeposit(userId: string, path: string, body: Record<string, unknown>, signal: AbortSignal): Promise<DepositTerms> {
  const response = await authenticatedRequest(userId, path, { method: 'POST', body: JSON.stringify(body), signal });
  if (!response.ok) throw await workflowErrorFrom(response);
  const result: unknown = await response.json();
  if (!validTerms(result)) throw new Error('Invalid deposit response');
  return result;
}

export async function prepareServiceDeposit(userId: string, holdId: string, signal: AbortSignal): Promise<string> {
  const response = await authenticatedRequest(userId, 'rpc/prepare_service_deposit', { method: 'POST', body: JSON.stringify({ p_hold_id: holdId }), signal });
  if (!response.ok) throw await workflowErrorFrom(response);
  const result = record(await response.json());
  if (result === null || !text(result.id) || result.payable !== false) throw new Error('Invalid deposit response');
  return result.id;
}

export const readDepositTerms = (userId: string, intentId: string, signal: AbortSignal): Promise<DepositTerms> =>
  callDeposit(userId, 'rpc/service_deposit_terms', { p_intent_id: intentId }, signal);

export const consentToServiceDeposit = (userId: string, intentId: string, termsHash: string, key: string, signal: AbortSignal): Promise<DepositTerms> =>
  callDeposit(userId, 'rpc/consent_to_service_deposit', { p_intent_id: intentId, p_terms_hash: termsHash, p_key: key }, signal);
