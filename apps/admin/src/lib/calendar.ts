export const dayMs = 86400000;

export function vietnamToday(time = Date.now()) {
  return new Date(time + 7 * 3600000).toISOString().slice(0, 10);
}

export function calendarDate(input: string) {
  const text = input.trim();
  if (text === '') return '';
  const parts = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text) ?? /^(\d\d)(\d\d)(\d{4})$/.exec(text);
  const iso = parts ? parts[3] + '-' + parts[2]!.padStart(2, '0') + '-' + parts[1]!.padStart(2, '0') : text;
  if (!/^[2-9]\d{3}-\d\d-\d\d$/.test(iso)) return null;
  const instant = Date.parse(iso);
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === iso ? iso : null;
}

export function displayDay(iso: string) {
  return iso.split('-').reverse().join('/');
}

export function shiftMonth(iso: string, delta: number) {
  const date = new Date(iso);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + delta);
  if (date.getUTCFullYear() < 2000 || date.getUTCFullYear() > 9999) return iso;
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(last, day));
  return date.toISOString().slice(0, 10);
}

export function monthDays(iso: string) {
  const first = new Date(iso.slice(0, 7) + '-01');
  const offset = (first.getUTCDay() + 6) % 7;
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return Array.from({ length: 42 }, (_, i) => i < offset || i >= offset + last ? null :
    iso.slice(0, 8) + String(i - offset + 1).padStart(2, '0'));
}
