import { authenticatedRequest } from '@/lib/authenticated-rest';

import { workflowErrorFrom } from './workflow-error';

export type JobSignoffState = 'awaiting' | 'signed' | 'expired';

export type CustomerJobSignoff = {
  job_id: string;
  request_id: string;
  request_summary: string;
  state: JobSignoffState;
  opened_at: string;
  expires_at: string;
  signed_at: string | null;
  server_now: string;
};

export type SignatureStrokes = readonly (readonly (readonly [number, number])[])[];

const states: readonly string[] = ['awaiting', 'signed', 'expired'];

const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null);
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const instant = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));

function validSignoff(value: unknown): value is CustomerJobSignoff {
  const item = record(value);
  return item !== null && text(item.job_id) && text(item.request_id) && typeof item.request_summary === 'string'
    && typeof item.state === 'string' && states.includes(item.state) && instant(item.opened_at) && instant(item.expires_at)
    && (item.signed_at === null || instant(item.signed_at)) && instant(item.server_now);
}

export async function readCustomerJobSignoffs(userId: string, signal: AbortSignal): Promise<CustomerJobSignoff[] | null> {
  const response = await authenticatedRequest(userId, 'rpc/customer_job_signoffs', { method: 'POST', body: '{}', signal });
  if (response.status === 404) return null;
  if (!response.ok) throw await workflowErrorFrom(response);
  const result: unknown = await response.json();
  if (!Array.isArray(result) || !result.every(validSignoff)) throw new Error('Invalid signature window response');
  return result;
}

export async function signJobCompletion(userId: string, jobId: string, strokes: SignatureStrokes, signal: AbortSignal): Promise<void> {
  const response = await authenticatedRequest(userId, 'rpc/sign_job_completion', { method: 'POST', body: JSON.stringify({ p_job_id: jobId, p_strokes: strokes }), signal });
  if (!response.ok) throw await workflowErrorFrom(response);
  const result = record(await response.json());
  if (result === null || result.job_id !== jobId || result.state !== 'signed') throw new Error('Invalid signature response');
}
