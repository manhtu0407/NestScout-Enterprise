import type { Database } from '../../../../supabase/database.types';
import type { AdminClient } from './client';
import { pageSize } from './labels';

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
  constructor(readonly denied: boolean) {
    super(denied ? 'Không còn quyền truy cập.' : 'Không tải được dữ liệu. Hãy thử lại.');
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

export function loadJourneys(client: AdminClient, status: string, requestId: string | null, page: number, signal: AbortSignal, dates: DateRange) {
  return read<JourneyRow[]>(client.rpc('admin_journeys', {
    p_status: status, p_offset: page * pageSize, ...(requestId ? { p_request: requestId } : {}),
    ...(dates.from ? { p_from: dates.from } : {}), ...(dates.to ? { p_to: dates.to } : {}),
  }).abortSignal(signal), true);
}

export function loadTimeline(client: AdminClient, requestId: string, page: number, signal: AbortSignal) {
  return read<EventRow[]>(client.rpc('admin_journey_events', {
    p_request: requestId, p_offset: page * pageSize,
  }).abortSignal(signal), true);
}
