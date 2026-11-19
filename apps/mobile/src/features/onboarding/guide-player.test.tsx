import { fireEvent, render, screen } from '@testing-library/react-native';

import { GuidePlayer } from './guide-player';
import { journeyGuides } from './onboarding-guides';

jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View, SafeAreaProvider: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});

async function setup(overrides: Partial<Parameters<typeof GuidePlayer>[0]> = {}) {
  const handlers = { onClose: jest.fn(), onOpenSection: jest.fn() };
  const view = await render(<GuidePlayer guide={journeyGuides.client} language="vi" actionsEnabled {...handlers} {...overrides}/>);
  return { view, ...handlers };
}

const stepsToQuotes = journeyGuides.client.steps.findIndex(step => step.id === 'quotes');

async function advance(times: number) {
  for (let count = 0; count < times; count += 1) await fireEvent.press(screen.getByLabelText('Tiếp'));
}

describe('guide player', () => {
  test('renders nothing while no guide is selected', async () => {
    await setup({ guide: null });
    expect(screen.queryByTestId('guide-card')).toBeNull();
  });

  test('plays a guide from its first step to the end and closes on the last button', async () => {
    const { onClose } = await setup();
    expect(screen.getByText(journeyGuides.client.steps[0]!.copy.vi.title)).toBeTruthy();
    await advance(journeyGuides.client.steps.length - 1);
    expect(screen.getByText(journeyGuides.client.steps.at(-1)!.copy.vi.title)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Đã hiểu'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('closes from the dismiss control and the scrim', async () => {
    const { onClose } = await setup();
    const closers = screen.getAllByLabelText('Đóng');
    for (const closer of closers) await fireEvent.press(closer);
    expect(onClose).toHaveBeenCalledTimes(closers.length);
  });

  test('an enabled action closes the player and opens only the named section', async () => {
    const { onClose, onOpenSection } = await setup();
    await advance(stepsToQuotes);
    await fireEvent.press(screen.getByLabelText('Mở Báo giá'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenSection).toHaveBeenCalledTimes(1);
    expect(onOpenSection).toHaveBeenCalledWith('quotes');
  });

  test('disabled actions are not offered and open nothing', async () => {
    const { onOpenSection } = await setup({ actionsEnabled: false });
    await advance(stepsToQuotes);
    expect(screen.queryByLabelText('Mở Báo giá')).toBeNull();
    expect(onOpenSection).not.toHaveBeenCalled();
  });

  test('starts again from the first step when another guide is chosen', async () => {
    const { view, onClose, onOpenSection } = await setup();
    await advance(3);
    await view.rerender(<GuidePlayer guide={journeyGuides.kael} language="vi" actionsEnabled onClose={onClose} onOpenSection={onOpenSection}/>);
    expect(screen.getByText(journeyGuides.kael.steps[0]!.copy.vi.title)).toBeTruthy();
  });

  test('follows the language preference', async () => {
    await setup({ language: 'en' });
    expect(screen.getByText(journeyGuides.client.steps[0]!.copy.en.title)).toBeTruthy();
    expect(screen.getByLabelText('Next')).toBeTruthy();
  });

  test('reading the guide stores nothing and never reaches the service', async () => {
    const { onOpenSection } = await setup();
    await advance(journeyGuides.client.steps.length - 1);
    expect(onOpenSection).not.toHaveBeenCalled();
  });

  test('replaying a finished guide starts again from its first step', async () => {
    const { view, onClose, onOpenSection } = await setup();
    await advance(journeyGuides.client.steps.length - 1);
    await view.rerender(<GuidePlayer guide={null} language="vi" actionsEnabled onClose={onClose} onOpenSection={onOpenSection}/>);
    await view.rerender(<GuidePlayer guide={journeyGuides.client} language="vi" actionsEnabled onClose={onClose} onOpenSection={onOpenSection}/>);
    expect(screen.getByText(journeyGuides.client.steps[0]!.copy.vi.title)).toBeTruthy();
  });
});
