import { workflowErrorFrom } from './workflow-error';
import { authenticatedRequest } from '@/lib/authenticated-rest';
import type { DispatchServiceId } from './dispatch-service-id';
import { isOpenPriceBasis } from './fixture-basis';

export type ServiceRequest = { id: string; description: string; location: string; created_at: string; order_reference?: string; preferred_visit_at?: string | null; service_id?: string | null; photo_note?: string | null };
export type ServiceQuote = {
  id: string;
  request_id: string;
  version: number;
  scope: string;
  amount_minor: number;
  currency: 'VND';
  expires_at: string;
  basis: string;
  productionPriceVerified?: boolean;
  accepted_at: string | null;
  rejected_at: string | null;
};

export type CustomerBookingHold = {
  id: string;
  request_id: string;
  quote_id: string;
  quote_version: number;
  worker_id: string;
  scope: string;
  amount_minor: number;
  currency: 'VND';
  expires_at: string;
};

export async function readCustomerBookingHolds(userId: string, signal: AbortSignal): Promise<CustomerBookingHold[]> {
  const response = await authenticatedRequest(userId, 'rpc/customer_booking_holds', {
    method: 'POST', body: '{}', signal,
  });
  if (!response.ok) throw await workflowErrorFrom(response);
  const result: unknown = await response.json();
  if (!Array.isArray(result) || result.length >= 1000 || !result.every((value: unknown) => {
    if (typeof value !== 'object' || value === null) return false;
    const item = value as Record<string, unknown>;
    return typeof item.id === 'string' && typeof item.request_id === 'string' && typeof item.quote_id === 'string'
      && typeof item.worker_id === 'string' && Number.isSafeInteger(item.quote_version)
      && typeof item.scope === 'string' && Number.isSafeInteger(item.amount_minor)
      && item.currency === 'VND' && typeof item.expires_at === 'string' && !Number.isNaN(Date.parse(item.expires_at));
  })) throw new Error('Invalid booking hold response');
  return result as CustomerBookingHold[];
}

export async function readRequests(userId: string, signal: AbortSignal): Promise<ServiceRequest[]> {
  const response = await authenticatedRequest(userId, 'service_requests?select=*&order=created_at.desc', { signal });
  if (!response.ok) throw new Error('Could not read requests');
  const result: unknown = await response.json();
  if (!Array.isArray(result) || !result.every((row: unknown) => {
    if (typeof row !== 'object' || row === null) return false;
    const item = row as Record<string, unknown>;
    return typeof item.id === 'string' && typeof item.description === 'string' && typeof item.location === 'string' && typeof item.created_at === 'string'
      && (item.order_reference === undefined || typeof item.order_reference === 'string')
      && [item.service_id, item.photo_note].every(value => value === undefined || value === null || typeof value === 'string')
      && (item.preferred_visit_at === undefined || item.preferred_visit_at === null || (typeof item.preferred_visit_at === 'string' && !Number.isNaN(Date.parse(item.preferred_visit_at))));
  })) throw new Error('Invalid request response');
  return result as ServiceRequest[];
}

export async function submitRequest(userId: string, key: string, description: string, signal: AbortSignal, location = '', serviceId?: DispatchServiceId): Promise<string> {
  const response = await authenticatedRequest(userId, 'rpc/submit_service_request', {
    method: 'POST',
    signal,
    body: JSON.stringify(serviceId === undefined ? { p_submission_key: key, p_description: description, p_location: location } : { p_submission_key: key, p_description: description, p_location: location, p_service_id: serviceId }),
  });
  if (!response.ok) throw await workflowErrorFrom(response);
  const result: unknown = await response.json();
  if (typeof result !== 'string') throw new Error('Invalid submission response');
  return result;
}

export async function readOrderReference(userId: string, requestId: string, signal: AbortSignal): Promise<string> {
  const response = await authenticatedRequest(userId, `service_requests?select=order_reference&id=eq.${requestId}`, { signal });
  if (!response.ok) throw await workflowErrorFrom(response);
  const reference = (await response.json() as { order_reference?: unknown }[])[0]?.order_reference;
  if (typeof reference !== 'string') throw new Error('Invalid order reference response');
  return reference;
}

export async function readQuotes(userId: string, signal: AbortSignal): Promise<ServiceQuote[]> {
  const response = await authenticatedRequest(userId, 'service_quotes?select=id,request_id,version,scope,amount_minor,currency,expires_at,basis,accepted_at,rejected_at', { signal });
  if (!response.ok) throw new Error('Could not read quotes');
  const result: unknown = await response.json();
  if (!Array.isArray(result) || !result.every((row: unknown) => {
    if (typeof row !== 'object' || row === null) return false;
    const item = row as Record<string, unknown>;
    return typeof item.id === 'string' && typeof item.request_id === 'string' && Number.isSafeInteger(item.version)
      && typeof item.scope === 'string' && Number.isSafeInteger(item.amount_minor) && item.currency === 'VND'
      && typeof item.expires_at === 'string' && typeof item.basis === 'string' && (item.accepted_at === null || typeof item.accepted_at === 'string')
      && (item.rejected_at === null || typeof item.rejected_at === 'string');
  })) throw new Error('Invalid quote response');
  return Promise.all((result as ServiceQuote[]).map(async quote => {
    if (!isOpenPriceBasis(quote.basis)) return quote;
    const proof = await authenticatedRequest(userId, 'rpc/kael_evidence_quote_ready', {
      method: 'POST', signal, body: JSON.stringify({ p_quote_id: quote.id, p_version: quote.version }),
    });
    if (!proof.ok) throw await workflowErrorFrom(proof);
    return { ...quote, productionPriceVerified: (await proof.json()) === true };
  }));
}

export async function acceptQuote(userId: string, quoteId: string, version: number, signal: AbortSignal): Promise<string> {
  const response = await authenticatedRequest(userId, 'rpc/accept_service_quote', {
    method: 'POST',
    signal,
    body: JSON.stringify({ p_quote_id: quoteId, p_version: version }),
  });
  if (!response.ok) throw await workflowErrorFrom(response);
  const result: unknown = await response.json();
  if (result !== quoteId) throw new Error('Invalid acceptance response');
  return result;
}

export async function rejectQuote(userId: string, quoteId: string, version: number, signal: AbortSignal): Promise<string> {
  const response = await authenticatedRequest(userId, 'rpc/reject_service_quote', {
    method: 'POST', signal, body: JSON.stringify({ p_quote_id: quoteId, p_version: version }),
  });
  if (!response.ok) throw await workflowErrorFrom(response);
  const result: unknown = await response.json();
  if (result !== quoteId) throw new Error('Invalid rejection response');
  return result;
}

export async function setPreferredVisit(userId: string, requestId: string, at: Date | null, signal: AbortSignal): Promise<string | null> {
  const response = await authenticatedRequest(userId, 'rpc/set_request_preferred_visit', {
    method: 'POST',
    signal,
    body: JSON.stringify({ p_request_id: requestId, p_at: at === null ? null : at.toISOString() }),
  });
  if (!response.ok) throw await workflowErrorFrom(response);
  const result: unknown = await response.json();
  if (result !== null && (typeof result !== 'string' || Number.isNaN(Date.parse(result)))) throw new Error('Invalid preferred visit response');
  return result;
}
