import { fireEvent, render, screen } from '@testing-library/react-native';

import { GuideCard } from './guide-card';
import { journeyGuides, defaultCapabilities, type GuideDefinition } from './onboarding-guides';

type Overrides = Partial<Parameters<typeof GuideCard>[0]>;

async function setup(overrides: Overrides = {}) {
  const handlers = { onIndex: jest.fn(), onAction: jest.fn(), onFinish: jest.fn(), onDismiss: jest.fn() };
  const guide: GuideDefinition = overrides.guide ?? journeyGuides.client;
  const view = await render(<GuideCard guide={guide} language="vi" index={0} closeLabel="later" modal={false} actionsEnabled capabilities={defaultCapabilities} {...handlers} {...overrides}/>);
  return { view, ...handlers };
}

const indexOf = (id: string, guide: GuideDefinition = journeyGuides.client) => guide.steps.findIndex(step => step.id === id);

describe('guide card', () => {
  test('shows the current step in the chosen language', async () => {
    await setup({ language: 'en' });
    expect(screen.getByText(journeyGuides.client.steps[0]!.copy.en.title)).toBeTruthy();
    expect(screen.getByLabelText('Next')).toBeTruthy();
    expect(screen.getByLabelText('Later')).toBeTruthy();
  });

  test('moves forward and back through the steps', async () => {
    const { onIndex } = await setup({ index: 2 });
    await fireEvent.press(screen.getByLabelText('Tiếp'));
    expect(onIndex).toHaveBeenLastCalledWith(3);
    await fireEvent.press(screen.getByLabelText('Quay lại'));
    expect(onIndex).toHaveBeenLastCalledWith(1);
  });

  test('the first step has no back button and the last step finishes instead of advancing', async () => {
    const first = await setup({ index: 0 });
    expect(screen.queryByLabelText('Quay lại')).toBeNull();
    await first.view.unmount();
    const last = journeyGuides.client.steps.length - 1;
    const { onFinish, onIndex } = await setup({ index: last });
    await fireEvent.press(screen.getByLabelText('Đã hiểu'));
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onIndex).not.toHaveBeenCalled();
  });

  test('clamps an out-of-range index to a real step', async () => {
    await setup({ index: 99, language: 'en' });
    const lastStep = journeyGuides.client.steps.at(-1)!;
    expect(screen.getByText(lastStep.copy.en.title)).toBeTruthy();
    await setup({ index: -4, language: 'en' });
    expect(screen.getAllByText(journeyGuides.client.steps[0]!.copy.en.title).length).toBeGreaterThan(0);
  });

  test('the dismiss control reports a dismissal and uses the requested label', async () => {
    const { onDismiss, view } = await setup({ closeLabel: 'later' });
    await fireEvent.press(screen.getByLabelText('Để sau'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    await view.unmount();
    const closed = await setup({ closeLabel: 'close' });
    await fireEvent.press(screen.getByLabelText('Đóng'));
    expect(closed.onDismiss).toHaveBeenCalledTimes(1);
  });

  test('a step with an action offers it and reports its kind when enabled', async () => {
    const { onAction } = await setup({ index: indexOf('quotes') });
    await fireEvent.press(screen.getByLabelText('Mở Báo giá'));
    expect(onAction).toHaveBeenCalledWith('openQuotes');
  });

  test('hides the action when actions are disabled and still lets the user read on', async () => {
    const { onAction, onIndex } = await setup({ index: indexOf('quotes'), actionsEnabled: false });
    expect(screen.queryByLabelText('Mở Báo giá')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Tiếp'));
    expect(onIndex).toHaveBeenCalledWith(indexOf('quotes') + 1);
    expect(onAction).not.toHaveBeenCalled();
  });

  test('marks an upcoming step with a badge and not an active one', async () => {
    const upcoming = await setup({ index: indexOf('deposit') });
    expect(screen.getByText('Sắp có')).toBeTruthy();
    await upcoming.view.unmount();
    await setup({ index: indexOf('track') });
    expect(screen.queryByText('Sắp có')).toBeNull();
  });

  test('shows the available wording and drops the badge once the capability is switched on', async () => {
    const deposit = journeyGuides.client.steps.find(step => step.id === 'deposit')!;
    await setup({ index: indexOf('deposit'), capabilities: { ...defaultCapabilities, deposit: true } });
    expect(screen.queryByText('Sắp có')).toBeNull();
    expect(screen.getByText(deposit.readyCopy!.vi.body)).toBeTruthy();
    expect(screen.queryByText(deposit.copy.vi.body)).toBeNull();
  });

  test('keeps the upcoming wording while the capability is off', async () => {
    const deposit = journeyGuides.client.steps.find(step => step.id === 'deposit')!;
    await setup({ index: indexOf('deposit') });
    expect(screen.getByText('Sắp có')).toBeTruthy();
    expect(screen.getByText(deposit.copy.vi.body)).toBeTruthy();
  });

  test('an unconfirmed capability is neither badged as upcoming nor described as ready', async () => {
    const guide = journeyGuides.worker;
    const payout = guide.steps.find(step => step.id === 'payout')!;
    await setup({ guide, index: indexOf('payout', guide), capabilities: defaultCapabilities });
    expect(screen.queryByText('Sắp có')).toBeNull();
    expect(screen.getByText(payout.copy.vi.body)).toBeTruthy();
    expect(screen.queryByText(payout.readyCopy!.vi.body)).toBeNull();
  });

  test('a payout judged unavailable for the account is badged upcoming', async () => {
    const guide = journeyGuides.worker;
    await setup({ guide, index: indexOf('payout', guide), capabilities: { ...defaultCapabilities, payout: false } });
    expect(screen.getByText('Sắp có')).toBeTruthy();
  });

  test('renders a note when the step has one', async () => {
    const step = journeyGuides.client.steps.find(item => item.copy.vi.note !== undefined)!;
    await setup({ index: journeyGuides.client.steps.indexOf(step) });
    expect(screen.getByText(step.copy.vi.note!)).toBeTruthy();
  });

  test('is announced as a dialog only when modal', async () => {
    const inline = await setup({ modal: false });
    expect(screen.getByTestId('guide-card').props.accessibilityViewIsModal).toBeUndefined();
    await inline.view.unmount();
    await setup({ modal: true });
    expect(screen.getByTestId('guide-card').props.accessibilityViewIsModal).toBe(true);
    expect(screen.getByTestId('guide-card').props.accessibilityLabel).toContain(journeyGuides.client.title.vi);
  });

  test('renders nothing for a guide without steps', async () => {
    await setup({ guide: { ...journeyGuides.client, steps: [] } });
    expect(screen.queryByTestId('guide-card')).toBeNull();
  });
});
