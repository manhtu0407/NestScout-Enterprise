import type { AdminClient } from './client';
import { loadJourneys, ReadError } from './data.ts';
import { pageSize } from './labels.ts';

const day = 86_400_000;
const vietnamDay = (time: number) => Math.floor((time + 7 * 3_600_000) / day);

export const chartLimit = 20 * pageSize;

export async function loadDailyRequests(client: AdminClient, signal: AbortSignal, now = Date.now()) {
  const end = vietnamDay(now);
  const iso = (key: number) => new Date(key * day).toISOString().slice(0, 10);
  const range = { from: iso(end - 31), to: iso(end) };
  const dates: string[] = [];
  let expected: string | undefined;
  for (let page = 0; dates.length < chartLimit; page++) {
    const rows = await loadJourneys(client, 'all', null, page, signal, range, '');
    if (!rows || (expected && rows[0]?.id !== expected)) throw new ReadError(false);
    dates.push(...rows.slice(0, pageSize).map(row => row.created_at));
    const extra = rows[pageSize];
    if (!extra) break;
    expected = extra.id;
    if (dates.length === chartLimit) dates.push(extra.created_at);
  }
  return dailyRequests(dates, now, 30, chartLimit);
}

export function dailyRequests(dates: string[], now: number, days: number, limit = pageSize) {
  const end = vietnamDay(now);
  const counts = new Map<number, number>();
  for (const date of dates.slice(0, limit)) {
    const key = vietnamDay(Date.parse(date));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const extra = dates[limit];
  const cutoff = extra ? vietnamDay(Date.parse(extra)) : -Infinity;
  return Array.from({ length: days }, (_, index) => {
    const key = end - days + 1 + index;
    const iso = new Date(key * day).toISOString();
    const count = key > cutoff ? counts.get(key) ?? 0 : null;
    const average = key - 2 > cutoff
      ? ((count ?? 0) + (counts.get(key - 1) ?? 0) + (counts.get(key - 2) ?? 0)) / 3
      : null;
    return { date: iso.slice(8, 10) + '/' + iso.slice(5, 7), count, average };
  });
}

export function dayCenter(index: number, length: number) {
  return (index + 0.5) * 100 / length;
}

export function trendPath(values: (number | null)[]) {
  const third = 100 / (3 * values.length);
  const slopes = values.map((value, i) => {
    const left = values[i - 1];
    const right = values[i + 1];
    if (value == null) return 0;
    if (left == null) return right == null ? 0 : right - value;
    if (right == null) return value - left;
    const a = value - left;
    const b = right - value;
    return a * b > 0 ? 2 * a * b / (a + b) : 0;
  });
  const commands: string[] = [];
  values.forEach((value, i) => {
    if (value == null) return;
    const x = dayCenter(i, values.length);
    const previous = values[i - 1];
    if (previous == null) {
      commands.push('M' + x + ',' + value);
      return;
    }
    const start = previous + (slopes[i - 1] ?? 0) / 3;
    const end = value - (slopes[i] ?? 0) / 3;
    commands.push('C' + (x - 2 * third) + ',' + start + ' ' + (x - third) + ',' + end + ' ' + x + ',' + value);
  });
  return commands.join(' ');
}
