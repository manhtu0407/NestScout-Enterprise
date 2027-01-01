import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { deviceStorage } from '@/lib/device-storage';

import { relativeTimeLabel, requestServiceCategory, requestTitle } from './request-views';
import type { ServiceRequest } from './requests-screen';
import { categoryOfService, serviceCategoryFor } from './service-catalog';
import type { CustomerData } from './use-customer-data';

const key = 'nestscout.requests.v1';
const target = process.env.EXPO_PUBLIC_NESTSCOUT_TARGET ?? 'local';
const lifetime = 15 * 60_000;
export type RequestSummary = Pick<ServiceRequest, 'stage' | 'step' | 'status' | 'nextAction' | 'closed' | 'unverifiedProposal'> & { showCancel: boolean };

type Row = RequestSummary & Pick<ServiceRequest, 'id' | 'title' | 'service'> & { created: string };

function valid(row: Row) {
  return typeof row.id === 'string' && typeof row.title === 'string' && typeof row.created === 'string' &&
    Number.isFinite(Date.parse(row.created)) && typeof row.service === 'string' && Boolean(serviceCategoryFor(row.service)) &&
    ['waiting', 'active', 'done'].includes(row.stage) && Number.isInteger(row.step) && row.step >= 0 && row.step <= 6 &&
    typeof row.status === 'string' && typeof row.nextAction === 'string';
}

export async function clearPreview() {
  try {
    if (Platform.OS === 'web') window.sessionStorage.removeItem(key);
    else await deviceStorage.removeItem(key);
  } catch { return; }
}

export async function savePreview(owner: string, requests: CustomerData['requests'], summaries: ReadonlyMap<string, RequestSummary>) {
  try {
    if (!requests.length || requests.length > 100) return clearPreview();
    const rows = requests.map(request => ({
      ...summaries.get(request.id), id: request.id, title: requestTitle(request.description),
      service: categoryOfService(request.service_id) ?? requestServiceCategory(request.description), created: request.created_at,
    }));
    const value = JSON.stringify({ owner, target, saved: Date.now(), rows });
    if (Platform.OS === 'web') window.sessionStorage.setItem(key, value);
    else await deviceStorage.setItem(key, value);
  } catch { await clearPreview(); }
}

export async function readPreview(owner: string, language: Parameters<typeof relativeTimeLabel>[2]): Promise<ServiceRequest[]> {
  try {
    const value = Platform.OS === 'web' ? window.sessionStorage.getItem(key) : await deviceStorage.getItem(key);
    if (!value) return [];
    const snapshot = JSON.parse(value);
    const now = new Date();
    const age = now.getTime() - snapshot.saved;
    if (snapshot.owner !== owner || snapshot.target !== target || !(age >= 0 && age < lifetime) ||
      !Array.isArray(snapshot.rows) || snapshot.rows.length > 100 || !snapshot.rows.every(valid)) return [];
    return snapshot.rows.map(({ id, title, service, created, stage, step, status, nextAction, closed, showCancel, unverifiedProposal }: Row) => {
      const sent = relativeTimeLabel(created, now, language);
      const meta = language === 'en' ? 'Sent ' + sent.toLocaleLowerCase('en') : 'Gửi ' + sent.toLocaleLowerCase('vi-VN');
      return { id, title, service, stage, step, status, nextAction, meta, createdLabel: sent, description: title,
        closed: closed === 'cancelled' ? closed : undefined, showCancel: showCancel === true, unverifiedProposal: unverifiedProposal === true };
    });
  } catch { return []; }
}

export function useRequestPreview(owner: string | null, language: Parameters<typeof relativeTimeLabel>[2]) {
  const [preview, setPreview] = useState<{ owner: string; rows: ServiceRequest[] }>();
  useEffect(() => {
    if (!owner) return;
    let active = true;
    void readPreview(owner, language).then(rows => {
      if (active) setPreview({ owner, rows });
    });
    return () => { active = false; };
  }, [owner, language]);
  return preview?.owner === owner ? preview.rows : [];
}
