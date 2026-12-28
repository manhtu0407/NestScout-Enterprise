export type WaitingRequest = {
  request_id: string;
  service_id: string | null;
  area: string | null;
  description: string;
  photo_note: string | null;
  preferred_visit_at: string | null;
  created_at: string;
  photo_count: number;
  last_amount_minor: number | null;
  last_outcome: 'rejected' | 'expired' | null;
};
export type QuoteQueue = { total: number; items: WaitingRequest[] };
export type QuoteTerms = { amount: number; scope: string };

export const quoteHours = [24, 48, 72] as const;

const serviceLabels: Readonly<Record<string, string>> = {
  electric: 'Điện', water: 'Nước', aircon: 'Máy lạnh', 'house-cleaning': 'Vệ sinh nhà', sofa: 'Vệ sinh sofa',
  'minor-repair': 'Lắp đặt, sửa chữa nhỏ', paint: 'Sơn', other: 'Dịch vụ khác',
};

const isText = (value: unknown): value is string => typeof value === 'string';
const isOptional = (value: unknown, check: (item: unknown) => boolean) => value === null || check(value);

export function isQuoteQueue(value: unknown): value is QuoteQueue {
  if (typeof value !== 'object' || value === null) return false;
  const { total, items } = value as Record<string, unknown>;
  return Number.isSafeInteger(total) && Array.isArray(items) && items.every((item: unknown) => {
    if (typeof item !== 'object' || item === null) return false;
    const row = item as Record<string, unknown>;
    return isText(row.request_id) && isText(row.description) && isText(row.created_at) && Number.isSafeInteger(row.photo_count)
      && isOptional(row.service_id, isText) && isOptional(row.area, isText) && isOptional(row.photo_note, isText) && isOptional(row.preferred_visit_at, isText)
      && isOptional(row.last_amount_minor, Number.isSafeInteger) && isOptional(row.last_outcome, outcome => outcome === 'rejected' || outcome === 'expired');
  });
}

export function serviceName(id: string | null): string {
  return id === null ? 'Chưa chọn dịch vụ' : serviceLabels[id] ?? 'Dịch vụ chưa có nhãn';
}

export function readQuoteTerms(amount: string, scope: string): QuoteTerms | null {
  const digits = amount.replace(/[\s.,]/g, '');
  if (!/^\d{5,9}$/.test(digits)) return null;
  const value = Number(digits);
  const text = scope.trim();
  if (value < 10_000 || value > 100_000_000 || value % 1000 !== 0 || text.length < 10 || text.length > 1000) return null;
  return { amount: value, scope: text };
}
