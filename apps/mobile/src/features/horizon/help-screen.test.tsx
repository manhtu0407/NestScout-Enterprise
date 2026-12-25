import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';

import { HelpScreen, type HelpGuides } from './help-screen';

jest.mock('expo-crypto', () => ({ randomUUID: () => 'feedback-key' }));

const emailCard = 'Gửi email, nestscoutservices@gmail.com';

jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual('react-native');
  return { SafeAreaView: View, SafeAreaProvider: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});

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

test('a guest can write feedback too: it is put into an email to support, never called sent, and the old support form is gone', async () => {
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await render(<HelpScreen onBack={jest.fn()}/>);
  await fireEvent.press(screen.getByLabelText('Gửi phản hồi, Góp ý cho NestScout'));
  await fireEvent.changeText(screen.getByLabelText('Nội dung phản hồi'), ' Thêm nút & ảnh ');
  expect(screen.getByText('Gửi qua email')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Gửi phản hồi'));
  expect(Linking.openURL).toHaveBeenCalledWith(`mailto:nestscoutservices@gmail.com?subject=${encodeURIComponent('Phản hồi từ ứng dụng')}&body=${encodeURIComponent('Thêm nút & ảnh')}`);
  expect(screen.queryByText('Đã gửi phản hồi. Cảm ơn bạn!')).toBeNull();
  expect(screen.getByLabelText('Nội dung phản hồi').props.value).toBe(' Thêm nút & ảnh ');
  expect(screen.queryByLabelText('Chủ đề hỗ trợ')).toBeNull();
  expect(screen.queryByText('Gửi yêu cầu hỗ trợ')).toBeNull();
});

test('the email card is as ready to press as the others, even for a guest, and opens a message to support', async () => {
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await render(<HelpScreen onBack={jest.fn()} onAskKael={jest.fn()}/>);
  const [kael, feedback, email] = ['Hỏi Kael, Trò chuyện', 'Gửi phản hồi, Góp ý cho NestScout', emailCard].map(label => screen.getByLabelText(label));
  expect(email).toBeEnabled();
  expect(screen.getByText('nestscout\u200bservices\u200b@gmail.com')).toBeTruthy();
  expect([kael, feedback].map(card => card?.props.style)).toEqual([email?.props.style, email?.props.style]);
  await fireEvent.press(email!);
  expect(Linking.openURL).toHaveBeenCalledWith('mailto:nestscoutservices@gmail.com');
});

test('a phone without a mail app is given the address to write to', async () => {
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no mail app'));
  await render(<HelpScreen onBack={jest.fn()}/>);
  await fireEvent.press(screen.getByLabelText(emailCard));
  expect(await screen.findByText('Chưa mở được ứng dụng email. Bạn gửi tới nestscoutservices@gmail.com nhé.')).toBeTruthy();
});

test('the Kael card passes the question on', async () => {
  const onAskKael = jest.fn();
  await render(<HelpScreen onBack={jest.fn()} onAskKael={onAskKael}/>);
  await fireEvent.press(screen.getByLabelText('Hỏi Kael, Trò chuyện'));
  expect(onAskKael).toHaveBeenCalledTimes(1);
});

describe('how to use NestScout', () => {
  const show = (guides: Partial<HelpGuides>) => render(<HelpScreen onBack={jest.fn()} guides={{ role: 'client', switching: false, onStart: jest.fn(), ...guides }}/>);

  test('is left out when no path can be walked', async () => {
    await render(<HelpScreen onBack={jest.fn()}/>);
    expect(screen.queryByText('Hướng dẫn sử dụng')).toBeNull();
    expect(screen.queryByText('Hướng dẫn cho Khách hàng')).toBeNull();
  });

  test('names the stages of the own path and of Kael, and says the other role is switched to first', async () => {
    const onStart = jest.fn();
    await show({ onStart });
    await fireEvent.press(screen.getByLabelText('Hướng dẫn cho Khách hàng, Kể việc, bật Kael, theo dõi'));
    await fireEvent.press(screen.getByLabelText('Hướng dẫn dùng Kael, Trò chuyện, cách làm, cho phép'));
    await fireEvent.press(screen.getByLabelText('Hướng dẫn cho Thợ, Đổi sang vai trò Thợ rồi đi thử'));
    expect(onStart.mock.calls).toEqual([['client'], ['kael'], ['worker']]);
  });

  test('a service pro sees the customer path as the one to switch for', async () => {
    await show({ role: 'worker' });
    expect(screen.getByLabelText('Hướng dẫn cho Thợ, Hồ sơ, nhận việc, thu nhập')).toBeTruthy();
    expect(screen.getByLabelText('Hướng dẫn cho Khách hàng, Đổi sang vai trò Khách hàng rồi đi thử')).toBeTruthy();
  });

  test('a guest is offered the guest path alone', async () => {
    const onStart = jest.fn();
    await show({ role: 'guest', onStart });
    expect(screen.queryByText('Hướng dẫn dùng Kael')).toBeNull();
    expect(screen.queryByText('Hướng dẫn cho Thợ')).toBeNull();
    await fireEvent.press(screen.getByText('Hướng dẫn cho Khách'));
    expect(onStart).toHaveBeenCalledWith('guest');
  });

  test('nothing more can be started while the role is being switched', async () => {
    const onStart = jest.fn();
    await show({ switching: true, onStart });
    await fireEvent.press(screen.getByText('Đang đổi vai trò…'));
    await fireEvent.press(screen.getByText('Hướng dẫn cho Khách hàng'));
    expect(onStart).not.toHaveBeenCalled();
  });
});
