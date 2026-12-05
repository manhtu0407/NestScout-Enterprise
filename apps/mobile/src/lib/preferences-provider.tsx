import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Appearance, Platform, useColorScheme } from 'react-native';

import { deviceStorage } from './device-storage';
import { createPreferencesStore, defaultPreferences, parseLaunchAppearance, webLaunchAppearanceKey, type Appearance as AppearanceChoice, type Preferences, type PreferencesStore, type ResolvedAppearance } from './preferences';

type PreferencesContextValue = Preferences & { resolvedAppearance: ResolvedAppearance; update: (patch: Partial<Preferences>) => void };

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

const defaultStore = createPreferencesStore(deviceStorage);

function applyNativeAppearance(choice: AppearanceChoice) {
  if (Platform.OS === 'web' || typeof Appearance.setColorScheme !== 'function') return;
  Appearance.setColorScheme(choice === 'system' ? 'unspecified' : choice);
}

function reconcileWebAppearance(resolved: ResolvedAppearance, saved: Promise<void>) {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  const launched = parseLaunchAppearance(window.localStorage.getItem(webLaunchAppearanceKey));
  window.localStorage.setItem(webLaunchAppearanceKey, resolved);
  if (launched !== resolved) void saved.finally(() => window.location.reload());
}

applyNativeAppearance(defaultPreferences.appearance);

type ProviderProps = { store?: PreferencesStore; children: ReactNode };

export function PreferencesProvider({ store = defaultStore, children }: ProviderProps) {
  const [preferences, setPreferences] = useState<Preferences>(defaultPreferences);
  const [settled, setSettled] = useState(false);
  const touched = useRef(false);
  const latest = useRef(defaultPreferences);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const system = useColorScheme();

  useEffect(() => {
    let active = true;
    store.load().then(loaded => {
      if (!active) return;
      if (!touched.current) {
        latest.current = loaded;
        setPreferences(loaded);
      }
      setSettled(true);
    });
    return () => { active = false; };
  }, [store]);

  useEffect(() => {
    applyNativeAppearance(preferences.appearance);
  }, [preferences.appearance]);

  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.documentElement.lang = preferences.language;
    }
  }, [preferences.language]);

  const update = useCallback((patch: Partial<Preferences>) => {
    touched.current = true;
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setPreferences(next);
    setSettled(true);
    saving.current = store.save(next).catch(() => undefined);
  }, [store]);

  const resolvedAppearance: ResolvedAppearance = preferences.appearance === 'system' ? (system === 'dark' ? 'dark' : 'light') : preferences.appearance;

  useEffect(() => {
    if (settled) reconcileWebAppearance(resolvedAppearance, saving.current);
  }, [resolvedAppearance, settled]);

  const value = useMemo<PreferencesContextValue>(() => ({ ...preferences, resolvedAppearance, update }), [preferences, resolvedAppearance, update]);

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

const fallback: PreferencesContextValue = { ...defaultPreferences, resolvedAppearance: 'light', update: () => undefined };

export function usePreferences(): PreferencesContextValue {
  return useContext(PreferencesContext) ?? fallback;
}

const vietnameseCopy = (vi: string, _en: string) => vi;
const englishCopy = (_vi: string, en: string) => en;

export function useLocalizedCopy() {
  return usePreferences().language === 'en' ? englishCopy : vietnameseCopy;
}
