export type WorkflowFailure = 'forbidden' | 'phone_required' | 'stale' | 'expired' | 'unavailable' | 'capacity' | 'early' | 'invalid' | 'revision_used' | 'warranty_expired' | 'worker_paused' | 'open_limit' | 'daily_limit' | 'rejected' | 'unknown';

export class WorkflowError extends Error {
  readonly failure: WorkflowFailure;

  constructor(failure: WorkflowFailure) {
    super(`Workflow operation ${failure}`);
    this.failure = failure;
  }
}

const byDomainMessage: Record<string, WorkflowFailure> = {
  'quote expired': 'expired',
  'signature expired': 'expired',
  'invitation unavailable': 'unavailable',
  'invitation expired': 'expired',
  'request cancelled': 'unavailable',
  'service already set': 'unavailable',
  'invalid service': 'invalid',
  'agreement unavailable': 'unavailable',
  'already assigned': 'unavailable',
  'worker at capacity': 'capacity',
  'schedule conflict': 'capacity',
  'worker still has time': 'early',
  'run active': 'unavailable',
  'invalid request': 'invalid',
  'invalid evidence': 'invalid',
  'invalid proposal': 'invalid',
  'invalid report': 'invalid',
  'invalid reason': 'invalid',
  'invalid decision': 'invalid',
  'invalid pause': 'invalid',
  'certificate limit': 'invalid',
  'profile required': 'invalid',
  'booking V3 unavailable': 'unavailable',
  'deposit provider not configured': 'unavailable',
  'hold unavailable': 'unavailable',
  'deposit intent unavailable': 'unavailable',
  'request unavailable': 'unavailable',
  'verified phone required': 'phone_required',
  'free revision used': 'revision_used',
  'warranty expired': 'warranty_expired',
  'worker paused': 'worker_paused',
  'open request limit': 'open_limit',
  'daily request limit': 'daily_limit',
};

const refusals: ReadonlySet<WorkflowFailure> = new Set<WorkflowFailure>(['expired', 'unavailable', 'invalid', 'early', 'revision_used', 'warranty_expired', 'worker_paused', 'open_limit', 'daily_limit']);

function classify(code: unknown, message: unknown): WorkflowFailure {
  const domain = typeof message === 'string' && Object.hasOwn(byDomainMessage, message) ? byDomainMessage[message] : undefined;
  if (code === '42501') return domain === 'phone_required' ? 'phone_required' : 'forbidden';
  if (code === '40001') return domain === 'unavailable' || domain === 'capacity' ? domain : 'stale';
  if (code === '22023') return domain !== undefined && refusals.has(domain) ? domain : 'rejected';
  return 'unknown';
}

const versionConflicts: readonly string[] = ['already assigned', 'stale job', 'stale proposal', 'stale quote', 'stale terms', 'worker at capacity', 'schedule conflict', 'job changed'];

export async function workflowErrorFrom(response: Response): Promise<WorkflowError> {
  if (response.status > 500) return new WorkflowError('unknown');
  try {
    const body: unknown = await response.json();
    const fields = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
    if (response.status === 500 && !(fields.code === '40001' && typeof fields.message === 'string' && versionConflicts.includes(fields.message))) {
      return new WorkflowError('unknown');
    }
    return new WorkflowError(classify(fields.code, fields.message));
  } catch {
    return new WorkflowError('unknown');
  }
}

const definitive: Record<Exclude<WorkflowFailure, 'unknown'>, string> = {
  forbidden: 'This action is not available for your account or this item.',
  phone_required: 'Verify your phone number before doing this.',
  stale: 'This item changed after it was loaded. Refresh and review it before trying again.',
  expired: 'This agreement has expired. Refresh to see whether a new one is available.',
  unavailable: 'This offer is no longer available. Refresh to see the current offers.',
  capacity: 'You already have the maximum number of active jobs, or this visit overlaps another job. Finish or release a job first.',
  early: 'It is too early for this action. Please wait until the worker has had time to arrive or start the job.',
  invalid: 'Some of the details were not accepted. Check them and try again.',
  revision_used: 'The free rework has been used. Accept the work or open a dispute so support can review it.',
  warranty_expired: 'The warranty period for this job has ended.',
  worker_paused: 'New jobs are paused for your account because of conduct points.',
  open_limit: 'You already have 5 open requests. Finish or cancel one first.',
  daily_limit: 'You have reached the limit of 10 requests in a day. Try again later.',
  rejected: 'This step is no longer available. Refresh to see the current state.',
};

export function isDefinitiveFailure(error: unknown): boolean {
  return error instanceof WorkflowError && error.failure !== 'unknown';
}

export function failureMessage(error: unknown, uncertain: string): string {
  return error instanceof WorkflowError && error.failure !== 'unknown' ? definitive[error.failure] : uncertain;
}
