const pad = (value: number) => String(value).padStart(2, '0');

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function formatSentAt(sentAt: number, now: number = Date.now()): string {
  const sent = new Date(sentAt);
  const clock = `${pad(sent.getHours())}:${pad(sent.getMinutes())}`;
  if (sameDay(sent, new Date(now))) return clock;
  const date = `${pad(sent.getDate())}/${pad(sent.getMonth() + 1)}`;
  return sent.getFullYear() === new Date(now).getFullYear() ? `${clock}, ${date}` : `${clock}, ${date}/${sent.getFullYear()}`;
}

export type ChatDay = Readonly<{ kind: 'today' | 'yesterday' }> | Readonly<{ kind: 'date'; text: string }>;

export function chatDayBetween(previous: number | null, sentAt: number, now: number = Date.now()): ChatDay | null {
  const sent = new Date(sentAt);
  const today = new Date(now);
  if (previous === null ? sameDay(sent, today) : sameDay(sent, new Date(previous))) return null;
  if (sameDay(sent, today)) return { kind: 'today' };
  if (sameDay(sent, new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1))) return { kind: 'yesterday' };
  const date = `${pad(sent.getDate())}/${pad(sent.getMonth() + 1)}`;
  return { kind: 'date', text: sent.getFullYear() === today.getFullYear() ? date : `${date}/${sent.getFullYear()}` };
}
