import type { AsyncStringStorage } from '@/lib/chunked-storage';

import { guideCapacity, isGuideKey, parseEntry, type OnboardingEntry } from './onboarding-record';

export const onboardingStorageKey = 'nestscout.onboarding';
export const onboardingAccountCapacity = 16;

export type OnboardingLocalStore = {
  read(userId: string, key: string): Promise<OnboardingEntry | null>;
  readLegacy(userId: string): Promise<OnboardingEntry | null>;
  write(userId: string, key: string, entry: OnboardingEntry): Promise<void>;
};

type AccountRecord = { legacy: OnboardingEntry | null; guides: Record<string, OnboardingEntry> };
type Accounts = Record<string, AccountRecord>;

function parseGuides(value: unknown): Record<string, OnboardingEntry> {
  if (typeof value !== 'object' || value === null) return {};
  const guides: Record<string, OnboardingEntry> = {};
  for (const [key, candidate] of Object.entries(value)) {
    if (Object.keys(guides).length >= guideCapacity) break;
    const entry = isGuideKey(key) ? parseEntry(candidate) : null;
    if (entry !== null) guides[key] = entry;
  }
  return guides;
}

function parseAccount(candidate: unknown): AccountRecord | null {
  const legacy = parseEntry(candidate);
  if (legacy !== null) return { legacy, guides: {} };
  if (typeof candidate !== 'object' || candidate === null) return null;
  const record = candidate as { legacy?: unknown; guides?: unknown };
  return { legacy: parseEntry(record.legacy), guides: parseGuides(record.guides) };
}

function parseAccounts(raw: string | null): Accounts {
  if (raw === null) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return {};
    const accounts = (value as { accounts?: unknown }).accounts;
    if (typeof accounts !== 'object' || accounts === null) return {};
    const parsed: Accounts = {};
    for (const [userId, candidate] of Object.entries(accounts)) {
      const account = parseAccount(candidate);
      if (account !== null) parsed[userId] = account;
    }
    return parsed;
  } catch {
    return {};
  }
}

export function createOnboardingLocalStore(storage: AsyncStringStorage, key = onboardingStorageKey): OnboardingLocalStore {
  async function load(): Promise<Accounts> {
    return parseAccounts(await storage.getItem(key));
  }

  let tail: Promise<unknown> = Promise.resolve();

  async function account(userId: string): Promise<AccountRecord | null> {
    await tail;
    try {
      return (await load())[userId] ?? null;
    } catch {
      return null;
    }
  }

  return {
    async read(userId, guide) {
      return (await account(userId))?.guides[guide] ?? null;
    },

    async readLegacy(userId) {
      return (await account(userId))?.legacy ?? null;
    },

    write(userId, guide, entry) {
      const run = async () => {
        const accounts = await load();
        const current = accounts[userId] ?? { legacy: null, guides: {} };
        delete accounts[userId];
        accounts[userId] = { legacy: current.legacy, guides: { ...current.guides, [guide]: entry } };
        const ids = Object.keys(accounts);
        for (const evicted of ids.slice(0, Math.max(0, ids.length - onboardingAccountCapacity))) delete accounts[evicted];
        await storage.setItem(key, JSON.stringify({ v: 2, accounts }));
      };
      const result = tail.then(run, run);
      tail = result.catch(() => undefined);
      return result;
    },
  };
}
