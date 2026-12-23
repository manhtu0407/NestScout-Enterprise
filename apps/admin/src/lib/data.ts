import type { Database } from '../../../../supabase/database.types';
import type { AdminClient } from './client';
import { pageSize } from './labels.ts';
import type { FinanceSummaryData } from '@/components/finance-summary';

type Tables = Database['public']['Tables'];
type Worker = Tables['worker_public_profiles']['Row'];
type Request = Tables['service_requests']['Row'];

export type Overview = { workers: number; support: number; journeys: number };
export type DateRange = { from: string; to: string };
export type WorkerRow = {
  id: string;
  status: string;
  granted_at: string;
  revoked_at: string | null;
  display_name: Worker['display_name'] | null;
  trade: Worker['trade'] | null;
  area: Worker['area'] | null;
  listed: Worker['listed'] | null;
  accepting_jobs: Worker['accepting_jobs'] | null;
};
export type SupportRow = {
  id: string;
  source: string;
  customer_id: string;
  customer_name: string | null;
  reporter_id: string;
  reporter_kind: string;
  request_id: string | null;
  job_id: string | null;
  subject: string | null;
  status: string | null;
  created_at: string;
};
export type JourneyRow = Pick<Request, 'id' | 'service_id' | 'created_at' | 'cancelled_at'> & {
  customer_id: string;
  quote_version: number | null;
  quote_id: string | null;
  job_id: string | null;
  order_reference?: string | null;
  job_version: number | null;
  worker_id: string | null;
  job_stage: string | null;
  hold_state: string | null;
  dispatch_outcome: string | null;
  status: string;
};
export type EventRow = {
  id: string;
  source: string;
  state: string;
  at: string;
  version: number | null;
  job_id: string | null;
};

export class ReadError extends Error {
  readonly denied: boolean;

  constructor(denied: boolean) {
    super(denied ? 'Không còn quyền truy cập.' : 'Không tải được dữ liệu. Hãy thử lại.');
    this.denied = denied;
  }
}

async function read<T>(query: PromiseLike<{ data: unknown; error: { code?: string } | null; status?: number }>, array: boolean) {
  const { data, error, status } = await query;
  if (error) {
    throw new ReadError(error.code === '42501' || status === 401 || status === 403);
  }
  if (array ? !Array.isArray(data) : !data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ReadError(false);
  }
  return data as T;
}

export function loadOverview(client: AdminClient, signal: AbortSignal) {
  return read<Overview>(client.rpc('admin_overview').abortSignal(signal), false);
}

export function loadWorkers(client: AdminClient, status: string, search: string, page: number, signal: AbortSignal) {
  return read<WorkerRow[]>(client.rpc('admin_workers', {
    p_status: status, p_search: search.trim(), p_offset: page * pageSize,
  }).abortSignal(signal), true);
}

export function loadSupport(client: AdminClient, source: string, page: number, signal: AbortSignal, dates?: DateRange) {
  return read<SupportRow[]>(client.rpc('admin_support', {
    p_source: source, p_offset: page * pageSize,
    ...(dates?.from ? { p_from: dates.from } : {}), ...(dates?.to ? { p_to: dates.to } : {}),
  }).abortSignal(signal), true);
}

export async function loadJourneys(client: AdminClient, status: string, requestId: string | null, page: number, signal: AbortSignal, dates: DateRange, reference: string) {
  const filters = {
    p_status: status, p_offset: page * pageSize, ...(requestId ? { p_request: requestId } : {}),
    ...(dates.from ? { p_from: dates.from } : {}), ...(dates.to ? { p_to: dates.to } : {}),
  };
  const current = await client.rpc('admin_journeys_with_references', {
    ...filters, ...(reference ? { p_reference: reference } : {}),
  }).abortSignal(signal);
  if (current.error?.code !== 'PGRST202') return read<JourneyRow[]>(Promise.resolve(current), true);
  if (reference) return null;
  return read<JourneyRow[]>(client.rpc('admin_journeys', filters).abortSignal(signal), true);
}

export function loadTimeline(client: AdminClient, requestId: string, page: number, signal: AbortSignal) {
  return read<EventRow[]>(client.rpc('admin_journey_events', {
    p_request: requestId, p_offset: page * pageSize,
  }).abortSignal(signal), true);
}


export async function loadFinanceSummary(client: AdminClient, sandbox: boolean, signal: AbortSignal) {
  if (sandbox) return read<FinanceSummaryData>(client.rpc('admin_finance_sandbox_summary').abortSignal(signal), false);
  const current = await client.rpc('admin_finance_summary', { p_sandbox: false }).abortSignal(signal);
  return current.error?.code === 'PGRST202' ? null : read<FinanceSummaryData>(Promise.resolve(current), false);
}

export type DebtCollection = { reference: string; worker: string | null; amount: string; memo: string; requested_at: string };

export async function loadDebtCollections(client: AdminClient, signal: AbortSignal) {
  const current = await client.rpc('admin_finance_debt_collections').abortSignal(signal);
  if (current.error?.code === 'PGRST202') return { access: 'unavailable' as const, items: [] };
  if (current.error?.code === '42501') {
    const { data } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
    return { access: data?.currentLevel === 'aal1' && data.nextLevel === 'aal2' ? 'code_required' as const : 'restricted' as const, items: [] };
  }
  return { access: 'allowed' as const, items: await read<DebtCollection[]>(Promise.resolve(current), true) };
}

export async function verifyAuthenticatorCode(client: AdminClient, code: string): Promise<'verified' | 'no_factor' | 'rejected'> {
  const factors = await client.auth.mfa.listFactors();
  const factor = factors.data?.totp.find(item => item.status === 'verified');
  if (!factor) return 'no_factor';
  const result = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  return result.error ? 'rejected' : 'verified';
}

export function confirmDebtCollection(client: AdminClient, reference: string, amount: number, bank: string) {
  return read<object>(client.rpc('admin_finance_confirm_debt_collection', { p_reference: reference, p_amount: amount, p_bank_reference: bank }), false);
}

export type CashRefundOrder = { job: string; commission: string; discount: string; labour: string; payable: string };

export async function findCashRefund(client: AdminClient, reference: string): Promise<CashRefundOrder | null> {
  const signal = AbortSignal.timeout(15_000);
  const rows = await loadJourneys(client, 'all', null, 0, signal, { from: '', to: '' }, reference);
  const job = rows?.find(row => row.order_reference?.toUpperCase() === reference.toUpperCase())?.job_id;
  if (!job) return null;
  const basis = await client.rpc('admin_finance_cash_refund_basis', { p_job: job }).abortSignal(signal);
  if (!basis.error && basis.data === null) return null;
  return { job, ...await read<Omit<CashRefundOrder, 'job'>>(Promise.resolve(basis), false) };
}

export async function postCashRefund(client: AdminClient, job: string, amount: string, labour: string, note: string) {
  const { data, error } = await client.functions.invoke<{ returned?: unknown }>('finance', { body: { action: 'cash_refund', job_id: job, amount, labour, note } });
  if (error || typeof data?.returned !== 'string' || !/^\d{1,16}$/u.test(data.returned)) throw new ReadError(false);
  return data.returned;
}


export type WithdrawalState = 'requested' | 'processing' | 'uncertain' | 'paid' | 'rejected' | 'failed';

export type WithdrawalItem = {
  id: string;
  state: WithdrawalState;
  amount: string;
  sandbox: boolean;
  synthetic_reconciliation?: boolean;
  worker_id: string;
  worker_name: string;
  bank_name: string;
  bin: string;
  account: string;
  holder: string;
  memo: string;
  requested_at: string;
  events: { state: WithdrawalState; at: string; actor: string; reason: string }[];
};

export function loadFinanceWithdrawals(client: AdminClient, request: string | null, signal: AbortSignal) {
  return read<{ items: WithdrawalItem[] | null; pending_count: number }>(
    client.rpc('admin_finance_sandbox_withdrawals', request ? { p_request: request } : {}).abortSignal(signal), false,
  );
}

export function updateFinanceWithdrawal(client: AdminClient, item: WithdrawalItem, state: WithdrawalState, form: FormData) {
  const value = (name: string) => String(form.get(name) ?? '').trim();
  const fixtureId = item.id.toUpperCase();
  const evidence = state === 'paid' && item.synthetic_reconciliation ? {
    p_transaction: 'SYNTHETIC-' + fixtureId, p_statement: 'SYNTHETIC-STATEMENT-' + fixtureId,
    p_bank_time: item.events.find(event => event.state === 'processing')?.at,
    p_account: item.account, p_memo: item.memo, p_amount: Number(item.amount),
  } : state === 'paid' ? {
    p_transaction: value('transaction'), p_statement: value('statement'),
    p_bank_time: new Date(value('bank_time') + '+07:00').toISOString(),
    p_account: value('account'), p_memo: value('memo'), p_amount: Number(value('amount')),
  } : state === 'failed' ? {
    p_statement: item.synthetic_reconciliation ? 'SYNTHETIC-NO-TRANSFER-' + fixtureId : value('statement'),
  } : {};
  return read<{ state: WithdrawalState }>(client.rpc('admin_finance_sandbox_withdrawal_update', {
    p_request: item.id, p_state: state, p_reason: value('reason'), ...evidence,
  }), false);
}
