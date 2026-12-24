import { randomUUID } from 'expo-crypto';
import { authenticatedRequest, authenticatedStorageRequest, storageSource, type StorageSource } from '@/lib/authenticated-rest';
import type { MediaFile } from './customer-media-repository';
import { readJobReports, type JobReport } from './job-reports';
import { readScopeChanges, type ScopeChange } from './scope-changes';
import { WorkflowError, workflowErrorFrom } from './workflow-error';

export type Offer = {
  invitation_id: string;
  quote_id: string;
  quote_version: number;
  scope: string;
  amount_minor: number;
  currency: 'VND';
  expires_at: string;
  basis: string;
};

export type QuoteScopeProposal = {
  basis?: string;
  quote_id: string;
  version: number;
  scope: string;
  amount_minor: number;
  currency: 'VND';
  expires_at: string;
  units: number;
  exclusions: string;
};

export type Job = {
  job_id: string;
  order_reference?: string | null;
  stage: 'assigned' | 'en_route' | 'arrived' | 'working' | 'paused' | 'submitted' | 'completed';
  version: number;
  scope: string;
  amount_minor: number;
  currency: 'VND';
};

export type Correction = { job_id: string; note: string };

export class WorkerSnapshotChangedError extends Error {
  constructor() {
    super('Worker activity changed during refresh');
    this.name = 'WorkerSnapshotChangedError';
  }
}

export type WorkerJobCard = {
  kind: 'offer' | 'job';
  ref_id: string;
  title: string;
  description: string;
  photo_count: number;
  location: string;
  customer_label: string;
  updated_at: string | null;
  preferred_visit_at?: string | null;
  service_id?: string | null;
  photo_note?: string | null;
  photos?: readonly StorageSource[];
};

export type Pause = {
  job_id: string;
  category: 'ordinary_interruption' | 'safety_concern';
  prior_stage: 'assigned' | 'en_route' | 'arrived' | 'working';
  paused_from_version: number;
  resume_requested: boolean;
  safety_cleared: boolean;
};

const pauseCategories = ['ordinary_interruption', 'safety_concern'];
const priorStages = ['assigned', 'en_route', 'arrived', 'working'];

const scenePhotoPath = /^scene\/[0-9a-f-]{36}\.png$/;
const apiRowLimit = 1000;

function complete<T>(rows: T[]): T[] {
  if (rows.length >= apiRowLimit) throw new Error('Result may be truncated');
  return rows;
}

async function rpc(userId: string, name: string, body: object, signal: AbortSignal): Promise<unknown> {
  const response = await authenticatedRequest(userId, `rpc/${name}`, { method: 'POST', signal, body: JSON.stringify(body) });
  if (response.status === 401 || response.status === 403) throw new WorkflowError('forbidden');
  if (!response.ok) throw await workflowErrorFrom(response);
  return response.json();
}

function terms(value: Record<string, unknown>): boolean {
  return typeof value.scope === 'string' && Number.isSafeInteger(value.amount_minor) && value.currency === 'VND';
}

export async function readQuoteScopeProposals(userId: string, signal: AbortSignal): Promise<QuoteScopeProposal[]> {
  const result = await rpc(userId, 'worker_scope_proposals', {}, signal);
  if (!Array.isArray(result) || !result.every((value: unknown) => {
    if (typeof value !== 'object' || value === null) return false;
    const row = value as Record<string, unknown>;
    return typeof row.quote_id === 'string' && Number.isSafeInteger(row.version)
      && Number.isSafeInteger(row.units) && typeof row.exclusions === 'string'
      && typeof row.expires_at === 'string' && terms(row);
  })) throw new Error('Invalid quote scope proposals');
  return complete(result as QuoteScopeProposal[]);
}

export async function decideQuoteScope(userId: string, proposal: QuoteScopeProposal, agreed: boolean, signal: AbortSignal): Promise<void> {
  const result = await rpc(userId, 'worker_decide_quote_scope', {
    p_quote_id: proposal.quote_id, p_version: proposal.version, p_agreed: agreed,
  }, signal);
  const status = (result as { status?: unknown } | null)?.status;
  if (status === (agreed ? 'agreed' : 'declined')) return;
  throw new WorkflowError(status === 'stale' || status === 'unavailable' ? status : 'unknown');
}

export async function counterQuoteScope(userId: string, proposal: QuoteScopeProposal, amount: number, reason: string, signal: AbortSignal): Promise<void> {
  const result = await rpc(userId, 'worker_counter_quote_scope', {
    p_quote_id: proposal.quote_id, p_version: proposal.version, p_amount_minor: amount, p_reason: reason,
  }, signal);
  const status = (result as { status?: unknown } | null)?.status;
  if (status !== 'countered') throw new WorkflowError(status === 'stale' || status === 'unavailable' ? status : 'unknown');
}

export async function readOffers(userId: string, signal: AbortSignal): Promise<Offer[]> {
  const result = await rpc(userId, 'worker_offers', {}, signal);
  if (!Array.isArray(result) || !result.every((value: unknown) => {
    if (typeof value !== 'object' || value === null) return false;
    const row = value as Record<string, unknown>;
    return typeof row.invitation_id === 'string' && typeof row.quote_id === 'string'
      && Number.isSafeInteger(row.quote_version) && typeof row.expires_at === 'string' && typeof row.basis === 'string' && terms(row);
  })) throw new Error('Invalid offers');
  return complete(result as Offer[]);
}

export async function readWorkerJobCards(userId: string, signal: AbortSignal): Promise<WorkerJobCard[]> {
  const result = await rpc(userId, 'worker_job_cards', {}, signal);
  if (!Array.isArray(result) || !result.every((value: unknown) => {
    if (typeof value !== 'object' || value === null) return false;
    const row = value as Record<string, unknown>;
    return (row.kind === 'offer' || row.kind === 'job') && typeof row.ref_id === 'string' && typeof row.title === 'string'
      && typeof row.description === 'string' && Number.isSafeInteger(row.photo_count) && typeof row.location === 'string'
      && typeof row.customer_label === 'string' && (row.updated_at === null || typeof row.updated_at === 'string')
      && [row.service_id, row.photo_note].every(item => item === undefined || item === null || typeof item === 'string')
      && (row.photos === undefined || (Array.isArray(row.photos) && row.photos.length <= 3 && row.photos.every(path => typeof path === 'string' && scenePhotoPath.test(path))));
  })) throw new Error('Invalid job cards');
  return Promise.all(complete(result as (Omit<WorkerJobCard, 'photos'> & { photos?: readonly string[] })[]).map(async ({ photos = [], ...card }) => ({
    ...card, photos: await Promise.all(photos.map(path => storageSource(userId, 'kael-media', path, path, signal))),
  })));
}

export async function readJobs(userId: string, signal: AbortSignal): Promise<Job[]> {
  const result = await rpc(userId, 'worker_jobs_with_references', {}, signal);
  if (!Array.isArray(result) || !result.every((value: unknown) => {
    if (typeof value !== 'object' || value === null) return false;
    const row = value as Record<string, unknown>;
    return typeof row.job_id === 'string' && ['assigned', 'en_route', 'arrived', 'working', 'paused', 'submitted', 'completed'].includes(String(row.stage))
      && Number.isSafeInteger(row.version) && terms(row);
  })) throw new Error('Invalid jobs');
  return complete(result as Job[]);
}

export async function readWorkerChanges(userId: string, jobs: Job[], signal: AbortSignal): Promise<ScopeChange[]> {
  return complete(await readScopeChanges(userId, jobs.map(job => job.job_id), signal));
}

export async function readWorkerReports(userId: string, jobs: Job[], signal: AbortSignal): Promise<JobReport[]> {
  return complete(await readJobReports(userId, jobs.map(job => job.job_id), signal));
}

export async function readWorkerCorrections(userId: string, jobs: Job[], signal: AbortSignal): Promise<Correction[]> {
  if (!jobs.length) return [];
  const result = await rpc(userId, 'worker_corrections', {}, signal);
  if (!Array.isArray(result)) throw new Error('Invalid corrections');
  complete(result);
  const versions = new Map(jobs.map(job => [job.job_id, job.version]));
  const seen = new Set<string>();
  return result.map((value: unknown) => {
    if (typeof value !== 'object' || value === null) throw new Error('Invalid corrections');
    const row = value as Record<string, unknown>;
    const jobVersion = typeof row.job_id === 'string' ? versions.get(row.job_id) : undefined;
    if (typeof row.job_id !== 'string' || jobVersion === undefined || seen.has(row.job_id)
      || typeof row.submitted_from_version !== 'number' || !Number.isSafeInteger(row.submitted_from_version)
      || row.submitted_from_version < 1 || row.submitted_from_version >= jobVersion
      || typeof row.note !== 'string' || !row.note.trim()) throw new Error('Invalid corrections');
    seen.add(row.job_id);
    return { job_id: row.job_id, note: row.note };
  });
}

export async function readWorkerPauses(userId: string, jobs: Job[], signal: AbortSignal): Promise<Pause[]> {
  if (!jobs.length) return [];
  const result = await rpc(userId, 'worker_pauses', {}, signal);
  if (!Array.isArray(result)) throw new Error('Invalid pauses');
  complete(result);
  const listed = new Map(jobs.map(job => [job.job_id, job]));
  const seen = new Set<string>();
  const pauses = result.map((value: unknown) => {
    if (typeof value !== 'object' || value === null) throw new Error('Invalid pauses');
    const row = value as Record<string, unknown>;
    const job = typeof row.job_id === 'string' ? listed.get(row.job_id) : undefined;
    if (!job || job.stage !== 'paused' || seen.has(job.job_id)
      || !pauseCategories.includes(String(row.category)) || !priorStages.includes(String(row.prior_stage))
      || typeof row.paused_from_version !== 'number' || !Number.isSafeInteger(row.paused_from_version)
      || row.paused_from_version < 1 || row.paused_from_version >= job.version
      || typeof row.resume_requested !== 'boolean' || typeof row.safety_cleared !== 'boolean'
      || (row.category === 'ordinary_interruption' && row.safety_cleared)
      || (row.category === 'safety_concern' && row.resume_requested && !row.safety_cleared)) throw new Error('Invalid pauses');
    seen.add(job.job_id);
    return {
      job_id: job.job_id, category: row.category as Pause['category'], prior_stage: row.prior_stage as Pause['prior_stage'],
      paused_from_version: row.paused_from_version, resume_requested: row.resume_requested, safety_cleared: row.safety_cleared,
    };
  });
  if (jobs.some(job => job.stage === 'paused' && !seen.has(job.job_id))) throw new Error('Invalid pauses');
  return pauses;
}

export async function readWorkerSnapshot(userId: string, signal: AbortSignal): Promise<{
  offers: Offer[]; jobs: Job[]; changes: ScopeChange[]; reports: JobReport[]; corrections: Correction[]; pauses: Pause[];
}> {
  const [offers, jobs] = await Promise.all([readOffers(userId, signal), readJobs(userId, signal)]);
  if (signal.aborted) throw new Error('Worker refresh cancelled');
  const [changes, reports, corrections, pauses] = await Promise.all([
    readWorkerChanges(userId, jobs, signal), readWorkerReports(userId, jobs, signal),
    readWorkerCorrections(userId, jobs, signal), readWorkerPauses(userId, jobs, signal),
  ]);
  if (signal.aborted) throw new Error('Worker refresh cancelled');
  const [currentOffers, currentJobs] = await Promise.all([readOffers(userId, signal), readJobs(userId, signal)]);
  if (signal.aborted) throw new Error('Worker refresh cancelled');
  const offerKeys = (items: Offer[]) => items.map(item => JSON.stringify([
    item.invitation_id, item.quote_id, item.quote_version, item.scope, item.amount_minor, item.currency, item.expires_at, item.basis,
  ])).sort();
  const jobKeys = (items: Job[]) => items.map(item => JSON.stringify([
    item.job_id, item.version, item.stage, item.scope, item.amount_minor, item.currency,
  ])).sort();
  if (JSON.stringify(offerKeys(offers)) !== JSON.stringify(offerKeys(currentOffers))
    || JSON.stringify(jobKeys(jobs)) !== JSON.stringify(jobKeys(currentJobs))) throw new WorkerSnapshotChangedError();
  return { offers, jobs, changes, reports, corrections, pauses };
}

export async function acceptOffer(userId: string, offer: Offer, signal: AbortSignal): Promise<'job' | 'hold'> {
  const result = await rpc(userId, 'accept_or_hold_service_invitation', {
    p_invitation_id: offer.invitation_id, p_quote_id: offer.quote_id, p_quote_version: offer.quote_version, p_key: randomUUID(),
  }, signal);
  if (typeof result !== 'object' || result === null) throw new Error('Invalid assignment');
  const row = result as Record<string, unknown>;
  if ((row.kind !== 'job' && row.kind !== 'hold') || typeof row.id !== 'string'
    || (row.kind === 'hold' && (typeof row.expires_at !== 'string' || Number.isNaN(Date.parse(row.expires_at))))) {
    throw new Error('Invalid assignment');
  }
  return row.kind;
}

export async function releaseOfferHold(userId: string, invitationId: string, signal: AbortSignal): Promise<void> {
  const result = await rpc(userId, 'release_booking_invitation_hold', { p_invitation_id: invitationId }, signal);
  if (result !== true) throw new Error('Hold could not be released');
}

export async function declineOffer(userId: string, offer: Offer, signal: AbortSignal): Promise<void> {
  const result = await rpc(userId, 'decline_service_invitation', {
    p_invitation_id: offer.invitation_id, p_quote_id: offer.quote_id, p_quote_version: offer.quote_version,
  }, signal);
  if (result !== offer.invitation_id) throw new Error('Invalid decline result');
}

export async function advanceJob(userId: string, job: Job, next: 'en_route' | 'arrived' | 'working', signal: AbortSignal): Promise<void> {
  const result = await rpc(userId, 'advance_service_job', {
    p_job_id: job.job_id, p_version: job.version, p_next: next,
  }, signal);
  if (result !== job.version + 1) throw new Error('Invalid job result');
}

export async function pauseJob(userId: string, job: Job, category: Pause['category'], signal: AbortSignal): Promise<void> {
  const result = await rpc(userId, 'pause_service_job', {
    p_job_id: job.job_id, p_version: job.version, p_category: category,
  }, signal);
  if (result !== job.version + 1) throw new Error('Invalid pause result');
}

export async function requestResume(userId: string, job: Job, signal: AbortSignal): Promise<void> {
  const result = await rpc(userId, 'request_service_resume', { p_job_id: job.job_id, p_version: job.version }, signal);
  if (result !== job.version + 1) throw new Error('Invalid resume result');
}

export async function submitWork(userId: string, jobId: string, version: number, key: string, evidence: string, signal: AbortSignal): Promise<void> {
  const result = await rpc(userId, 'submit_service_work', {
    p_job_id: jobId, p_version: version, p_key: key, p_evidence: evidence,
  }, signal);
  if (typeof result !== 'string') throw new Error('Invalid submission result');
}

export type MaterialDraft = { name: string; quantity: number; unit_price: number };

export async function proposeItemizedScope(
  userId: string, jobId: string, version: number, key: string, terms: { scope: string; labour: number; materials: readonly MaterialDraft[]; rationale: string }, signal: AbortSignal,
): Promise<void> {
  const result = await rpc(userId, 'propose_itemized_scope', {
    p_job_id: jobId, p_version: version, p_key: key, p_scope: terms.scope, p_labour: terms.labour, p_materials: terms.materials, p_rationale: terms.rationale,
  }, signal);
  if (typeof result !== 'string') throw new Error('Invalid proposal result');
}

const receiptExtensions: Readonly<Record<string, string>> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export async function uploadMaterialReceipt(userId: string, changeId: string, positions: readonly number[], file: MediaFile, signal: AbortSignal): Promise<void> {
  const extension = receiptExtensions[file.mimeType];
  if (extension === undefined) throw new WorkflowError('invalid');
  const source = await fetch(file.uri, { signal });
  if (!source.ok) throw new Error('Could not read the selected image');
  const path = `${userId}/${changeId}/${randomUUID()}.${extension}`;
  const stored = await authenticatedStorageRequest(userId, `material-receipts/${path}`, { method: 'POST', signal, body: await source.blob(), contentType: file.mimeType });
  if (!stored.ok) throw new Error('Could not upload the receipt');
  const attached = await rpc(userId, 'attach_material_receipt', { p_scope_change: changeId, p_positions: positions, p_path: path }, signal);
  if (attached !== positions.length) throw new Error('Invalid receipt result');
}

export const releaseReasons = ['unavailable', 'schedule_conflict', 'cannot_reach', 'other'] as const;
export type ReleaseReason = (typeof releaseReasons)[number];

export async function releaseJob(userId: string, job: Job, reason: ReleaseReason, key: string, signal: AbortSignal): Promise<void> {
  if (!releaseReasons.includes(reason)) throw new Error('Invalid release reason');
  const result = await rpc(userId, 'release_service_job', { p_job_id: job.job_id, p_version: job.version, p_key: key, p_reason: reason }, signal);
  const outcome = typeof result === 'object' && result !== null ? (result as Record<string, unknown>).outcome : undefined;
  if (outcome !== 'released' && outcome !== 'already_released') throw new Error('Invalid release result');
}

export async function reportJob(userId: string, jobId: string, version: number, key: string, kind: JobReport['kind'], details: string, signal: AbortSignal): Promise<void> {
  const result = await rpc(userId, 'report_service_job', {
    p_job_id: jobId, p_version: version, p_key: key, p_kind: kind, p_details: details,
  }, signal);
  if (typeof result !== 'string') throw new Error('Invalid report result');
}
