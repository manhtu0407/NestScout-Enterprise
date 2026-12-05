import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { defaultPreferences } from '@/lib/preferences';
import { PreferencesProvider } from '@/lib/preferences-provider';
import { ChatComposer } from './chat-composer';
import { SettingsScreen } from './settings-screen';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };

function renderSettings(onBack = jest.fn()) {
  return render(<SafeAreaProvider initialMetrics={metrics}><SettingsScreen onBack={onBack}/></SafeAreaProvider>);
}

function scrollMainTo(offset: number) {
  return fireEvent(screen.getByTestId('support-scroll'), 'scroll', { nativeEvent: { contentOffset: { x: 0, y: offset } } });
}

test('the header stays outside the scrolling content so it can never be scrolled under or covered', async () => {
  await renderSettings();
  const scroll = screen.getByTestId('support-scroll');
  expect(within(scroll).queryByLabelText('Quay về')).toBeNull();
  expect(screen.getByLabelText('Quay về')).toBeTruthy();
});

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

test('scrolling to the very top clears the remembered offset', async () => {
  await renderSettings();
  await scrollMainTo(500);
  await scrollMainTo(0);
  await act(async () => { fireEvent.press(screen.getByLabelText(/^Ngôn ngữ/)); });
  await act(async () => { fireEvent.press(screen.getByLabelText('Quay về')); });
  expect(screen.getByTestId('support-scroll').props.contentOffset).toBeUndefined();
});

test('changing the language updates Settings and the existing Kael composer', async () => {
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
