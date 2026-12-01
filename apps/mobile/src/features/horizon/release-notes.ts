import { useCallback, useEffect, useState } from 'react';

import { deviceStorage } from '@/lib/device-storage';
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

export const seenReleaseKey = 'nestscout.release.seen';

type ReleaseStore = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };

function releaseFor(version: string, releases: readonly Release[] = releaseHistory): Release | null {
  return releases.find(release => release.version === version) ?? null;
}

export function releaseToAnnounce(seen: string | null, version: string, releases: readonly Release[] = releaseHistory): Release | null {
  if (seen === null || seen === version) return null;
  const release = releaseFor(version, releases);
  return release !== null && release.notes.length > 0 ? release : null;
}

export function useWhatsNew(version: string, store: ReleaseStore = deviceStorage) {
  const [release, setRelease] = useState<Release | null>(null);
  useEffect(() => {
    let active = true;
    if (version === '') return () => { active = false; };
    void store.getItem(seenReleaseKey).then(seen => {
      if (!active) return;
      const announced = releaseToAnnounce(seen, version);
      if (announced !== null) setRelease(announced);
      else if (seen !== version) void store.setItem(seenReleaseKey, version);
    }, () => { if (active) setRelease(null); });
    return () => { active = false; };
  }, [store, version]);
  const dismiss = useCallback(() => {
    setRelease(null);
    void store.setItem(seenReleaseKey, version);
  }, [store, version]);
  return { release, dismiss };
}
