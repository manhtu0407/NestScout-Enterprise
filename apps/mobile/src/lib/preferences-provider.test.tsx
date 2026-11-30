import { act, render } from '@testing-library/react-native';
import { Appearance } from 'react-native';

import { defaultPreferences, parseLaunchAppearance, parsePreferences, type Preferences, type PreferencesStore } from './preferences';
import { PreferencesProvider, usePreferences } from './preferences-provider';

function memoryStore(initial: Preferences | null): PreferencesStore & { saved: Preferences[] } {
  const saved: Preferences[] = [];
  return {
    saved,
    load: async () => initial ?? defaultPreferences,
    save: async preferences => { saved.push(preferences); },
  };
}

async function mount(store: PreferencesStore) {
  const seen: { current: ReturnType<typeof usePreferences> | null } = { current: null };
  function Probe() {
    seen.current = usePreferences();
    return null;
  }
  await render(<PreferencesProvider store={store}><Probe /></PreferencesProvider>);
  return seen;
}

test('the app starts in the original light appearance until the person chooses dark', () => {
  expect(defaultPreferences.appearance).toBe('light');
  expect(parsePreferences(null).appearance).toBe('light');
  expect(parsePreferences('{"language":"en"}').appearance).toBe('light');
  expect(parseLaunchAppearance(null)).toBe('light');
  expect(parseLaunchAppearance('dark')).toBe('dark');
});

test('choosing light, dark or system drives the native appearance override in both directions', async () => {
  const setColorScheme = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined);
  const store = memoryStore(null);
  const seen = await mount(store);
  await act(async () => {});
  expect(seen.current?.resolvedAppearance).toBe('light');
  expect(setColorScheme).toHaveBeenLastCalledWith('light');

  await act(async () => { seen.current?.update({ appearance: 'dark' }); });
  expect(seen.current?.resolvedAppearance).toBe('dark');
  expect(setColorScheme).toHaveBeenLastCalledWith('dark');

  await act(async () => { seen.current?.update({ appearance: 'light' }); });
  expect(seen.current?.resolvedAppearance).toBe('light');
  expect(setColorScheme).toHaveBeenLastCalledWith('light');

  await act(async () => { seen.current?.update({ appearance: 'system' }); });
  expect(setColorScheme).toHaveBeenLastCalledWith('unspecified');
  expect(store.saved.map(item => item.appearance)).toEqual(['dark', 'light', 'system']);
  setColorScheme.mockRestore();
});

test('a stored dark choice is restored on launch', async () => {
  const setColorScheme = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined);
  const seen = await mount(memoryStore({ ...defaultPreferences, appearance: 'dark' }));
  await act(async () => {});
  expect(seen.current?.resolvedAppearance).toBe('dark');
  expect(setColorScheme).toHaveBeenLastCalledWith('dark');
  setColorScheme.mockRestore();
});
