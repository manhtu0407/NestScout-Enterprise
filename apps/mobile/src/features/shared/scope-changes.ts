import { authenticatedRequest } from '@/lib/authenticated-rest';

import { hasVerifiedProductionPricing, isItemizedBasis } from './fixture-basis';

export type ScopeMaterial = {
  position: number;
  name: string;
  quantity: number;
  unit_price_minor: number;
  amount_minor: number;
  receipt_path: string | null;
};

export type ScopeChange = {
  id: string;
  job_id: string;
  sequence: number;
  old_scope: string;
  old_amount_minor: number;
  new_scope: string;
  new_amount_minor: number;
  currency: 'VND';
  rationale: string;
  basis: string;
  productionPriceVerified?: boolean;
  decision: 'pending' | 'approved' | 'rejected';
  labour_minor?: number | null;
  materials?: ScopeMaterial[];
};

export const materialReceiptThreshold = 200_000;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMaterial(value: unknown): value is ScopeMaterial {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return Number.isSafeInteger(row.position) && typeof row.name === 'string' && Number.isSafeInteger(row.quantity)
    && Number.isSafeInteger(row.unit_price_minor) && Number.isSafeInteger(row.amount_minor)
    && (row.receipt_path === null || typeof row.receipt_path === 'string');
}

function hasValidTerms(row: Record<string, unknown>): boolean {
  if (row.materials !== undefined && !(Array.isArray(row.materials) && row.materials.every(isMaterial))) return false;
  if (!isItemizedBasis(row.basis)) return true;
  if (!Array.isArray(row.materials) || !Number.isSafeInteger(row.labour_minor)) return false;
  return (row.materials as ScopeMaterial[]).reduce((sum, item) => sum + item.amount_minor, Number(row.labour_minor)) === row.new_amount_minor;
}

export function canApproveScope(change: ScopeChange): boolean {
  return isItemizedBasis(change.basis) || hasVerifiedProductionPricing(change.basis, change.productionPriceVerified);
}

export async function readScopeChanges(userId: string, jobIds: string[], signal: AbortSignal): Promise<ScopeChange[]> {
  if (!jobIds.length) return [];
  if (!jobIds.every(id => uuid.test(id))) throw new Error('Invalid job identifier');
  const fields = 'id,job_id,sequence,old_scope,old_amount_minor,new_scope,new_amount_minor,currency,rationale,basis,decision';
  const itemized = ',labour_minor,materials:service_scope_materials(position,name,quantity,unit_price_minor,amount_minor,receipt_path)';
  const read = (columns: string) => authenticatedRequest(userId, `service_scope_changes?select=${columns}&job_id=in.(${jobIds.join(',')})`, { signal });
  let response = await read(fields + itemized);
  if (response.status === 400) response = await read(fields);
  if (!response.ok) throw new Error('Scope changes unavailable');
  const result: unknown = await response.json();
  if (!Array.isArray(result) || !result.every((value: unknown) => {
    if (typeof value !== 'object' || value === null) return false;
    const row = value as Record<string, unknown>;
    return typeof row.id === 'string' && typeof row.job_id === 'string' && jobIds.includes(row.job_id)
      && Number.isSafeInteger(row.sequence) && typeof row.old_scope === 'string' && typeof row.new_scope === 'string'
      && Number.isSafeInteger(row.old_amount_minor) && Number.isSafeInteger(row.new_amount_minor)
      && row.currency === 'VND' && typeof row.rationale === 'string' && typeof row.basis === 'string' && row.basis.length > 0
      && ['pending', 'approved', 'rejected'].includes(String(row.decision)) && hasValidTerms(row);
  })) throw new Error('Invalid scope changes');
  return result.map(value => {
    const change = value as ScopeChange;
    return { ...change, productionPriceVerified: false,
      ...(change.materials ? { materials: [...change.materials].sort((left, right) => left.position - right.position) } : {}) };
  });
}
