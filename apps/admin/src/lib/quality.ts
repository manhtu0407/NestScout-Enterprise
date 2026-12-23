export type ConductDecision = 'voided' | 'kept';
export type ConductEvent = { event_id: string; kind: string; points: number; occurred_at: string; state: string };
export type QualityReview = {
  appeals: { event_id: string; worker_id: string; display_name: string | null; kind: string; points: number; occurred_at: string; note: string; appealed_at: string }[];
  workers: { worker_id: string; display_name: string | null; points: number; paused_until: string | null; review_required: boolean; events: ConductEvent[] }[];
  low_ratings: { worker_id: string; display_name: string | null; average: number; reviews: number }[];
  customers: { customer_id: string; display_name: string | null; late_cancels: number; no_shows: number }[];
  months: { month: string; worker_late_withdrawals: number; worker_no_shows: number; customer_late_cancels: number; customer_no_shows: number }[];
  unsettled: { job_id: string; reference: string | null; worker_id: string; display_name: string | null; completed_at: string; state: string; auto_accepted: boolean }[];
};

const rowShapes: Readonly<Record<keyof QualityReview, Readonly<Record<string, 'string' | 'number' | 'boolean' | 'object'>>>> = {
  appeals: { event_id: 'string', worker_id: 'string', kind: 'string', points: 'number', occurred_at: 'string', note: 'string', appealed_at: 'string' },
  workers: { worker_id: 'string', points: 'number', review_required: 'boolean', events: 'object' },
  low_ratings: { worker_id: 'string', average: 'number', reviews: 'number' },
  customers: { customer_id: 'string', late_cancels: 'number', no_shows: 'number' },
  months: { month: 'string', worker_late_withdrawals: 'number', worker_no_shows: 'number', customer_late_cancels: 'number', customer_no_shows: 'number' },
  unsettled: { job_id: 'string', worker_id: 'string', completed_at: 'string', state: 'string', auto_accepted: 'boolean' },
};

export function isQualityReview(value: unknown): value is QualityReview {
  if (typeof value !== 'object' || value === null) return false;
  const review = value as Record<string, unknown>;
  return Object.entries(rowShapes).every(([key, shape]) => {
    const rows = review[key];
    return Array.isArray(rows) && rows.every(row => typeof row === 'object' && row !== null
      && Object.entries(shape).every(([field, type]) => typeof (row as Record<string, unknown>)[field] === type && (row as Record<string, unknown>)[field] !== null));
  }) && (review.workers as QualityReview['workers']).every(worker => Array.isArray(worker.events));
}

export function canDecideConduct(event: Pick<ConductEvent, 'points' | 'state'>): readonly ConductDecision[] {
  if (event.points === 0) return [];
  return event.state === 'appealed' ? ['voided', 'kept'] : event.state === 'active' ? ['voided'] : [];
}
