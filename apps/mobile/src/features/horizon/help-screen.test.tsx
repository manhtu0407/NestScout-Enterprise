import { fireEvent, render, screen } from '@testing-library/react-native';

import { journeyGuides } from '@/features/onboarding';

import { HelpScreen } from './help-screen';

jest.mock('expo-crypto', () => ({ randomUUID: () => 'feedback-key' }));

const guideSection = 'Hướng dẫn chi tiết';

jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View, SafeAreaProvider: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});

test('offers the welcome tour replay and the detailed guides only when wired, side by side, and reports the replay press', async () => {
  const onReplayTour = jest.fn();
  const view = await render(<HelpScreen onBack={jest.fn()}/>);
  expect(screen.queryByText('Làm quen')).toBeNull();
  expect(screen.queryByText('Xem lại hướng dẫn làm quen')).toBeNull();
  expect(screen.queryByText(guideSection)).toBeNull();
  expect(screen.queryByText(journeyGuides.client.title.vi)).toBeNull();
  await view.rerender(<HelpScreen onBack={jest.fn()} onReplayTour={onReplayTour} guides={{ role: 'client', workerAccess: false, onOpenSection: jest.fn() }}/>);
  expect(screen.getByText('Làm quen')).toBeTruthy();
  expect(screen.getByText(guideSection)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Xem lại hướng dẫn làm quen, Giới thiệu NestScout và Kael'));
  expect(onReplayTour).toHaveBeenCalledTimes(1);
});

async function advance(times: number) {
  for (let count = 0; count < times; count += 1) await fireEvent.press(screen.getByLabelText('Tiếp'));
}

test('the feedback card opens a small composer that sends the message to support under a fixed subject', async () => {
  const onSubmitSupport = jest.fn().mockResolvedValue(undefined);
  await render(<HelpScreen onBack={jest.fn()} onSubmitSupport={onSubmitSupport}/>);
  expect(screen.queryByLabelText('Nội dung phản hồi')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Gửi phản hồi, Góp ý cho NestScout'));
  expect(screen.getByLabelText('Gửi phản hồi').props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.changeText(screen.getByLabelText('Nội dung phản hồi'), '  Thêm nút lưu ảnh  ');
  await fireEvent.press(screen.getByLabelText('Gửi phản hồi'));
  expect(onSubmitSupport).toHaveBeenCalledWith('feedback-key', 'Phản hồi từ ứng dụng', 'Thêm nút lưu ảnh');
});

test('the feedback card cannot open a composer without a support channel, and the old support form is gone', async () => {
  await render(<HelpScreen onBack={jest.fn()}/>);
  await fireEvent.press(screen.getByLabelText('Gửi phản hồi, Góp ý cho NestScout'));
  expect(screen.queryByLabelText('Nội dung phản hồi')).toBeNull();
  expect(screen.queryByLabelText('Chủ đề hỗ trợ')).toBeNull();
  expect(screen.queryByText('Gửi yêu cầu hỗ trợ')).toBeNull();
});

describe('detailed guides', () => {
  test('list the customer, service pro and Kael guides, tell an account without service pro access that the guide needs it, yet still let it read the guide', async () => {
    await render(<HelpScreen onBack={jest.fn()} guides={{ role: 'client', workerAccess: false, onOpenSection: jest.fn() }}/>);
    expect(screen.getByText(journeyGuides.client.title.vi)).toBeTruthy();
    expect(screen.getByText(journeyGuides.worker.title.vi)).toBeTruthy();
    expect(screen.getByText(journeyGuides.kael.title.vi)).toBeTruthy();
    expect(screen.getByText(`${journeyGuides.worker.summary.vi} · Cần quyền Thợ để dùng`)).toBeTruthy();
    expect(screen.getByText(journeyGuides.client.summary.vi)).toBeTruthy();
    await fireEvent.press(screen.getByText(journeyGuides.worker.title.vi));
    expect(screen.getByText(journeyGuides.worker.steps[0]!.copy.vi.title)).toBeTruthy();
  });

  test('play the chosen guide and close without opening anything', async () => {
    const onOpenSection = jest.fn();
    await render(<HelpScreen onBack={jest.fn()} guides={{ role: 'client', workerAccess: true, onOpenSection }}/>);
    await fireEvent.press(screen.getByText(journeyGuides.client.title.vi));
    expect(screen.getByText(journeyGuides.client.steps[0]!.copy.vi.title)).toBeTruthy();
    await advance(journeyGuides.client.steps.length - 1);
    await fireEvent.press(screen.getByLabelText('Đã hiểu'));
    expect(screen.queryByTestId('guide-card')).toBeNull();
    expect(onOpenSection).not.toHaveBeenCalled();
  });

  test('let a customer jump from their own guide to the matching screen', async () => {
    const onOpenSection = jest.fn();
    await render(<HelpScreen onBack={jest.fn()} guides={{ role: 'client', workerAccess: false, onOpenSection }}/>);
    await fireEvent.press(screen.getByText(journeyGuides.client.title.vi));
    await advance(journeyGuides.client.steps.findIndex(step => step.id === 'quotes'));
    await fireEvent.press(screen.getByLabelText('Mở Báo giá'));
    expect(onOpenSection).toHaveBeenCalledWith('quotes');
    expect(screen.queryByTestId('guide-card')).toBeNull();
  });

  test('read the other role guide without links into screens of the other role', async () => {
    const onOpenSection = jest.fn();
    await render(<HelpScreen onBack={jest.fn()} guides={{ role: 'client', workerAccess: true, onOpenSection }}/>);
    await fireEvent.press(screen.getByText(journeyGuides.worker.title.vi));
    await advance(journeyGuides.worker.steps.findIndex(step => step.id === 'profile'));
    expect(screen.queryByLabelText('Mở Hồ sơ')).toBeNull();
    expect(onOpenSection).not.toHaveBeenCalled();
  });

  test('a service pro in the service pro role can jump from the service pro guide', async () => {
    const onOpenSection = jest.fn();
    await render(<HelpScreen onBack={jest.fn()} guides={{ role: 'worker', workerAccess: true, onOpenSection }}/>);
    await fireEvent.press(screen.getByText(journeyGuides.worker.title.vi));
    await advance(journeyGuides.worker.steps.findIndex(step => step.id === 'profile'));
    await fireEvent.press(screen.getByLabelText('Mở Hồ sơ'));
    expect(onOpenSection).toHaveBeenCalledWith('worker-profile');
  });

  test('the Kael guide keeps its links in either role', async () => {
    const onOpenSection = jest.fn();
    await render(<HelpScreen onBack={jest.fn()} guides={{ role: 'worker', workerAccess: true, onOpenSection }}/>);
    await fireEvent.press(screen.getByText(journeyGuides.kael.title.vi));
    await advance(journeyGuides.kael.steps.findIndex(step => step.id === 'consent'));
    await fireEvent.press(screen.getByLabelText('Mở Cài đặt'));
    expect(onOpenSection).toHaveBeenCalledWith('settings');
  });
});
