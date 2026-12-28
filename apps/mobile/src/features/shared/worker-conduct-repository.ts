import { authenticatedRequest } from '@/lib/authenticated-rest';

import { callRpc } from './customer-data-repository';
import { wholeTitle } from './whole-title';
import { workflowErrorFrom } from './workflow-error';

const conductStates = ['active', 'appealed', 'voided', 'kept'] as const;
export type ConductState = (typeof conductStates)[number];
export type ConductEvent = { id: string; kind: string; points: number; occurredAt: string; state: ConductState; decisionNote: string | null; title: string };
export type WorkerConductRecord = { points: number; pausedUntil: string | null; events: ConductEvent[] };

export const conductAppealLimit = 1000;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isMoment = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isPoints = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

function toEvent(row: unknown): ConductEvent {
  if (!isRecord(row) || typeof row.id !== 'string' || typeof row.kind !== 'string' || !isPoints(row.points) || !isMoment(row.occurred_at)
    || !(conductStates as readonly unknown[]).includes(row.state) || (row.decision_note !== null && typeof row.decision_note !== 'string')
    || typeof row.title !== 'string') throw new Error('Invalid conduct response');
  return { id: row.id, kind: row.kind, points: row.points, occurredAt: row.occurred_at, state: row.state as ConductState, decisionNote: row.decision_note, title: wholeTitle(row.title) };
}

export async function readWorkerConduct(userId: string, signal: AbortSignal): Promise<WorkerConductRecord | null> {
  const response = await authenticatedRequest(userId, 'rpc/my_conduct', { method: 'POST', signal, body: '{}' });
  if (response.status === 404) return null;
  if (!response.ok) throw await workflowErrorFrom(response);
  const row: unknown = await response.json();
  if (!isRecord(row) || !isPoints(row.points) || (row.paused_until !== null && !isMoment(row.paused_until)) || !Array.isArray(row.events)) throw new Error('Invalid conduct response');
  return { points: row.points, pausedUntil: row.paused_until, events: row.events.map(toEvent) };
}

export async function appealConductEvent(userId: string, eventId: string, note: string, signal: AbortSignal): Promise<void> {
  const trimmed = note.trim();
  if (trimmed === '' || trimmed.length > conductAppealLimit) throw new Error('Invalid appeal');
  const result = await callRpc(userId, 'appeal_conduct_event', { p_event: eventId, p_note: trimmed }, signal);
  if (!(conductStates as readonly unknown[]).includes(result)) throw new Error('Invalid appeal response');
}
