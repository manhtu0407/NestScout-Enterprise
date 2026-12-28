import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { defaultPreferences } from '@/lib/preferences';
import { PreferencesProvider } from '@/lib/preferences-provider';
import { ChatComposer } from './chat-composer';
import { SettingsScreen } from './settings-screen';

jest.mock('@/lib/native-driver', () => ({ nativeDriver: false }));

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };

test('web settings omit the device permission switch without hiding other preferences', async () => {
  const os = Platform.OS;
  try {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'web' });
    await renderSettings();
    expect(screen.queryByRole('switch', { name: 'Thông báo đẩy' })).toBeNull();
    expect(screen.getByRole('switch', { name: 'Báo giá mới' })).toBeTruthy();
  } finally {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: os });
  }
});

function renderSettings(onBack = jest.fn()) {
  return render(<SafeAreaProvider initialMetrics={metrics}><SettingsScreen onBack={onBack}/></SafeAreaProvider>);
}

function scrollMainTo(offset: number) {
  return fireEvent(screen.getByTestId('support-scroll'), 'scroll', { nativeEvent: { contentOffset: { x: 0, y: offset } } });
}

test('returning from a nested view restores the main list to where the reader left it', async () => {
  await renderSettings();
  expect(screen.getByTestId('support-scroll').props.contentOffset).toBeUndefined();
  await scrollMainTo(420);
  await fireEvent.press(screen.getByLabelText(/^Ngôn ngữ/));
  expect(screen.getByTestId('support-scroll').props.contentOffset).toBeUndefined();
  await fireEvent.press(screen.getByLabelText('Quay về'));
  expect(screen.getByTestId('support-scroll').props.contentOffset).toEqual({ x: 0, y: 420 });
});

test('a nested view always opens at its top and the back action leaves Settings only from the main list', async () => {
  const onBack = jest.fn();
  await renderSettings(onBack);
  await scrollMainTo(300);
  await fireEvent.press(screen.getByLabelText(/^Ngôn ngữ/));
  await fireEvent.press(screen.getByLabelText('Quay về'));
  expect(onBack).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText('Quay về'));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('changing the language updates Settings and the existing Kael composer', async () => {
  jest.useFakeTimers();
  let saved = defaultPreferences;
  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <PreferencesProvider store={{ load: async () => saved, save: async next => { saved = next; } }}>
        <SettingsScreen onBack={jest.fn()} />
        <ChatComposer value="" onChange={jest.fn()} onSubmit={jest.fn()} />
      </PreferencesProvider>
    </SafeAreaProvider>,
  );
  expect(screen.getByLabelText('Nhắn Kael')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(/^Ngôn ngữ/));
  await fireEvent.press(screen.getByRole('radio', { name: 'English' }));
  expect(screen.getByRole('radio', { name: 'English', checked: true })).toBeTruthy();
  expect(screen.getByLabelText('Message Kael')).toBeTruthy();
  expect(saved.language).toBe('en');
  await fireEvent.press(screen.getByRole('radio', { name: 'Tiếng Việt' }));
  expect(screen.getByRole('radio', { name: 'Tiếng Việt', checked: true })).toBeTruthy();
  expect(screen.getByLabelText('Nhắn Kael')).toBeTruthy();
  expect(saved.language).toBe('vi');
});

const displayFrame = 16;

async function openLanguageIn(language: 'vi' | 'en', reduceMotion = false) {
  jest.useFakeTimers();
  jest.spyOn(global, 'requestAnimationFrame').mockImplementation(callback => Number(setTimeout(() => callback(Date.now()), displayFrame)));
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduceMotion);
  const stored = { ...defaultPreferences, language };
  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <PreferencesProvider store={{ load: async () => stored, save: async () => undefined }}>
        <SettingsScreen onBack={jest.fn()} />
      </PreferencesProvider>
    </SafeAreaProvider>,
  );
  await pass(50);
  await fireEvent.press(screen.getByLabelText(language === 'vi' ? /^Ngôn ngữ/ : /^Language/));
}

const pass = (milliseconds: number) => act(async () => { await jest.advanceTimersByTimeAsync(milliseconds); });
const choose = (name: string) => fireEvent.press(screen.getByRole('radio', { name }));
const layerStyle = (id: string) => StyleSheet.flatten(screen.getByTestId(`language-scene-${id}`, { includeHiddenElements: true }).props.style);

test('choosing Vietnamese raises the Vietnam scene behind the list, and it leaves by itself', async () => {
  await openLanguageIn('en');
  expect(layerStyle('pavilion').opacity).toBe(0);
  await choose('Tiếng Việt');
  await pass(1600);
  expect(layerStyle('pavilion')).toMatchObject({ opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }, { rotate: '0deg' }] });
  expect(layerStyle('cyclo').opacity).toBe(1);
  expect(screen.getByTestId('language-scene-vi', { includeHiddenElements: true }).props.pointerEvents).toBe('none');
  await pass(1000);
  await pass(1000);
  expect(layerStyle('pavilion').opacity).toBe(0);
  expect(layerStyle('cyclo').opacity).toBe(0);
});

test('choosing English raises the New York scene, and it leaves by itself', async () => {
  await openLanguageIn('vi');
  await choose('English');
  await pass(1600);
  expect(layerStyle('statue')).toMatchObject({ opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }, { rotate: '0deg' }] });
  expect(layerStyle('taxi').opacity).toBe(1);
  expect(layerStyle('pavilion').opacity).toBe(0);
  await pass(1000);
  await pass(1000);
  expect(layerStyle('statue').opacity).toBe(0);
  expect(layerStyle('taxi').opacity).toBe(0);
});

test('each scene is painted down to the edge of the screen, under the home indicator', async () => {
  await openLanguageIn('en');
  expect(layerStyle('vi')).toMatchObject({ top: 0, bottom: -metrics.insets.bottom });
  expect(layerStyle('en')).toMatchObject({ top: 0, bottom: -metrics.insets.bottom });
});

test('changing back while a scene plays sends it away and the other scene still finishes', async () => {
  await openLanguageIn('en');
  await choose('Tiếng Việt');
  await pass(1200);
  expect(layerStyle('pavilion').opacity).toBe(1);
  await choose('English');
  expect(screen.getByRole('radio', { name: 'English', checked: true })).toBeTruthy();
  await pass(1200);
  expect(layerStyle('pavilion').opacity).toBe(0);
  expect(layerStyle('statue').opacity).toBe(1);
  await pass(1200);
  await pass(1000);
  expect(layerStyle('statue').opacity).toBe(0);
});

test('a scene interrupted while it rises sinks from where it is instead of rising first', async () => {
  await openLanguageIn('en');
  await choose('Tiếng Việt');
  await pass(130);
  const height = () => Number(layerStyle('pavilion').transform[1].translateY);
  const interruptedAt = height();
  expect(interruptedAt).toBeGreaterThan(0);
  await choose('English');
  for (let step = 0; step < 6; step += 1) {
    await pass(60);
    expect(height()).toBeGreaterThanOrEqual(interruptedAt - 1);
  }
});

test('pressing the current language plays no scene', async () => {
  await openLanguageIn('vi');
  await choose('Tiếng Việt');
  await pass(900);
  expect(layerStyle('pavilion').opacity).toBe(0);
  expect(layerStyle('statue').opacity).toBe(0);
});

test('Reduce Motion only fades the scene', async () => {
  await openLanguageIn('en', true);
  await choose('Tiếng Việt');
  await pass(120);
  expect(layerStyle('pavilion').opacity).toBeGreaterThan(0);
  expect(layerStyle('pavilion').transform).toBeUndefined();
  expect(layerStyle('cyclo').transform).toBeUndefined();
  await pass(1200);
  await pass(400);
  expect(layerStyle('pavilion').opacity).toBe(0);
});

test('the title stays one whole word from the first frame of the scene', async () => {
  await openLanguageIn('en');
  await choose('Tiếng Việt');
  expect(screen.getAllByText('Ngôn ngữ')).toHaveLength(1);
  expect(screen.queryByText('Language')).toBeNull();
  await pass(300);
  expect(screen.getAllByText('Ngôn ngữ')).toHaveLength(1);
});
