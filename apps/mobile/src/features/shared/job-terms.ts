import { authenticatedRequest } from '@/lib/authenticated-rest';

import { workflowErrorFrom } from './workflow-error';

export type JobTerms = { review_due_at: string | null; auto_accepted: boolean; revision_used: boolean; warranty_until: string | null };

const isMoment = (value: unknown): value is string | null => value === null || (typeof value === 'string' && !Number.isNaN(Date.parse(value)));

export async function readJobTerms(userId: string, jobIds: readonly string[], signal: AbortSignal): Promise<Map<string, JobTerms>> {
  const response = await authenticatedRequest(userId, 'rpc/service_job_terms', { method: 'POST', signal, body: JSON.stringify({ p_jobs: jobIds }) });
  if (response.status === 404) return new Map();
  if (!response.ok) throw await workflowErrorFrom(response);
  const result: unknown = await response.json();
  if (!Array.isArray(result)) throw new Error('Invalid job terms');
  return new Map(result.map((value: unknown) => {
    const row = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
    if (typeof row.job_id !== 'string' || !jobIds.includes(row.job_id) || !isMoment(row.review_due_at) || !isMoment(row.warranty_until)
      || typeof row.auto_accepted !== 'boolean' || typeof row.revision_used !== 'boolean') throw new Error('Invalid job terms');
    return [row.job_id, { review_due_at: row.review_due_at, auto_accepted: row.auto_accepted, revision_used: row.revision_used, warranty_until: row.warranty_until }] as const;
  }));
}
