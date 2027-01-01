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

type PreviewLanguage = Parameters<typeof relativeTimeLabel>[2];

function decode(value: string | null, owner: string, language: PreviewLanguage) {
  try {
    if (!value) return null;
    const snapshot = JSON.parse(value);
    const now = new Date();
    const age = now.getTime() - snapshot.saved;
    if (snapshot.owner !== owner || snapshot.target !== target || !(age >= 0 && age < lifetime) ||
      !Array.isArray(snapshot.rows) || snapshot.rows.length > 100 || !snapshot.rows.every(valid)) return null;
    const rows: ServiceRequest[] = snapshot.rows.map(({ id, title, service, created, stage, step, status, nextAction, closed, showCancel, unverifiedProposal }: Row) => {
      const sent = relativeTimeLabel(created, now, language);
      const meta = language === 'en' ? 'Sent ' + sent.toLocaleLowerCase('en') : 'Gửi ' + sent.toLocaleLowerCase('vi-VN');
      return { id, title, service, stage, step, status, nextAction, meta, createdLabel: sent, description: title,
        closed: closed === 'cancelled' ? closed : undefined, showCancel: showCancel === true, unverifiedProposal: unverifiedProposal === true };
    });
    return { rows, saved: Number(snapshot.saved) };
  } catch { return null; }
}

export async function readPreview(owner: string, language: PreviewLanguage): Promise<ServiceRequest[]> {
  try {
    const value = Platform.OS === 'web' ? window.sessionStorage.getItem(key) : await deviceStorage.getItem(key);
    return decode(value, owner, language)?.rows ?? [];
  } catch { return []; }
}

function openChannel(owner: string) {
  try {
    return new BroadcastChannel([key, target, owner].join(':'));
  } catch { return null; }
}

export function shareRequestPreview(owner: string) {
  const channel = openChannel(owner);
  if (!channel) return;
  channel.onmessage = ({ data }) => {
    if (data !== 'read') return;
    try {
      const value = window.sessionStorage.getItem(key);
      if (decode(value, owner, 'vi')) channel.postMessage(value);
    } catch { return; }
  };
  return () => channel.close();
}

export function subscribeRequestPreview(owner: string, language: PreviewLanguage, show: (rows: ServiceRequest[]) => void) {
  let latest = 0;
  const accept = (value: string | null) => {
    const preview = decode(value, owner, language);
    if (!preview || preview.saved <= latest) return;
    latest = preview.saved;
    show(preview.rows);
  };
  try { accept(window.sessionStorage.getItem(key)); } catch { return; }
  const channel = openChannel(owner);
  if (!channel) return;
  channel.onmessage = ({ data }) => {
    if (typeof data === 'string' && data !== 'read') accept(data);
  };
  channel.postMessage('read');
  return () => channel.close();
}

export function useRequestPreview(owner: string | null, language: PreviewLanguage) {
  const [preview, setPreview] = useState<{ owner: string; rows: ServiceRequest[] }>();
  useEffect(() => {
    if (!owner) return;
    let active = true;
    const show = (rows: ServiceRequest[]) => {
      if (active) setPreview({ owner, rows });
    };
    const close = Platform.OS === 'web' ? subscribeRequestPreview(owner, language, show) : undefined;
    if (Platform.OS !== 'web') void readPreview(owner, language).then(show);
    return () => { active = false; close?.(); };
  }, [owner, language]);
  return preview?.owner === owner ? preview.rows : [];
}
