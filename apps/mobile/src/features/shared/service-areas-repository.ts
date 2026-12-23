import { authenticatedRequest } from '@/lib/authenticated-rest';
import { roundPosition, type Position } from '@/lib/current-position';

import { callRpc } from './customer-data-repository';
import { workflowErrorFrom } from './workflow-error';

export type ServiceArea = { code: string; label: string };
export type WorkAreas = { areaCodes: string[]; locatedAt: string | null };
export type RequestPlace = { areaCode: string; position?: Position };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isMoment = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isCodeList = (value: unknown): value is string[] => Array.isArray(value) && value.every(code => typeof code === 'string');

export async function readServiceAreas(userId: string, signal: AbortSignal): Promise<ServiceArea[]> {
  const response = await authenticatedRequest(userId, 'service_areas?select=code,label&order=position', { signal });
  if (response.status === 404) return [];
  if (!response.ok) throw await workflowErrorFrom(response);
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) throw new Error('Invalid area response');
  return rows.map((row: unknown) => {
    if (!isRecord(row) || typeof row.code !== 'string' || typeof row.label !== 'string' || row.label === '') throw new Error('Invalid area response');
    return { code: row.code, label: row.label };
  });
}

export async function prepareRequestPlace(userId: string, submissionKey: string, { areaCode, position }: RequestPlace, signal: AbortSignal): Promise<void> {
  const rounded = position === undefined ? undefined : roundPosition(position);
  await callRpc(userId, 'prepare_request_place', {
    p_submission_key: submissionKey, p_area_code: areaCode, ...(rounded === undefined ? {} : { p_latitude: rounded.latitude, p_longitude: rounded.longitude }),
  }, signal);
}

export async function readWorkAreas(userId: string, signal: AbortSignal): Promise<WorkAreas | null> {
  const response = await authenticatedRequest(userId, 'rpc/my_work_areas', { method: 'POST', signal, body: '{}' });
  if (response.status === 404) return null;
  if (!response.ok) throw await workflowErrorFrom(response);
  const rows: unknown = await response.json();
  if (!Array.isArray(rows) || rows.length > 1) throw new Error('Invalid work area response');
  if (rows.length === 0) return null;
  const row: unknown = rows[0];
  if (!isRecord(row) || !isCodeList(row.area_codes) || (row.located_at !== null && !isMoment(row.located_at))) throw new Error('Invalid work area response');
  return { areaCodes: row.area_codes, locatedAt: row.located_at };
}

export async function saveWorkAreas(userId: string, areaCodes: readonly string[], signal: AbortSignal): Promise<string[]> {
  const result = await callRpc(userId, 'save_work_areas', { p_area_codes: areaCodes }, signal);
  if (!isCodeList(result)) throw new Error('Invalid work area response');
  return result;
}

export async function saveWorkLocation(userId: string, position: Position, signal: AbortSignal): Promise<string> {
  const { latitude, longitude } = roundPosition(position);
  const result = await callRpc(userId, 'save_work_location', { p_latitude: latitude, p_longitude: longitude }, signal);
  if (!isMoment(result)) throw new Error('Invalid work location response');
  return result;
}

export async function forgetMyLocations(userId: string, signal: AbortSignal): Promise<number> {
  const result = await callRpc(userId, 'forget_my_locations', {}, signal);
  if (!Number.isSafeInteger(result)) throw new Error('Invalid location response');
  return result as number;
}
