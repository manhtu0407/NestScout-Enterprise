import { releaseHistoryData } from './release-history';

export type ReleaseNote = { kind: 'feature' | 'fix'; text: string };
export type Release = { version: string; date: string; notes: readonly ReleaseNote[] };

export function parseReleaseHistory(value: unknown): Release[] {
  const releases = (value as { releases?: unknown } | null)?.releases;
  if (!Array.isArray(releases)) return [];
  return releases.flatMap((entry: unknown) => {
    const row = entry as { version?: unknown; date?: unknown; notes?: unknown } | null;
    if (typeof row?.version !== 'string' || typeof row.date !== 'string' || !Array.isArray(row.notes)) return [];
    const notes = row.notes.flatMap((item: unknown): ReleaseNote[] => {
      const note = item as { kind?: unknown; text?: unknown } | null;
      return (note?.kind === 'feature' || note?.kind === 'fix') && typeof note.text === 'string' && note.text !== '' ? [{ kind: note.kind, text: note.text }] : [];
    });
    return [{ version: row.version, date: row.date, notes }];
  });
}

export const releaseHistory: readonly Release[] = parseReleaseHistory(releaseHistoryData);
