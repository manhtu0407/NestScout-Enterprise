import { fireEvent, render, screen } from '@testing-library/react-native';

import { AutonomyPicker } from './autonomy-picker';

test('the trigger names the current mode and the menu offers both choices with the current one checked', async () => {
  const onChange = jest.fn();
  await render(<AutonomyPicker mode="client" value="ask" onChange={onChange}/>);
  expect(screen.getByLabelText('Chế độ Kael: Hỏi từng bước')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Chế độ Kael: Hỏi từng bước'));
  expect(screen.getByLabelText(/^Hỏi từng bước\./).props.accessibilityState).toMatchObject({ checked: true });
  expect(screen.getByLabelText(/^Tự động\./).props.accessibilityState).toMatchObject({ checked: false });
  await fireEvent.press(screen.getByLabelText(/^Tự động\./));
  expect(onChange).toHaveBeenCalledWith('auto');
  expect(screen.queryByLabelText('Chế độ Kael')).toBeNull();
});

test('choosing the current mode only closes the menu', async () => {
  const onChange = jest.fn();
  await render(<AutonomyPicker mode="client" value="auto" onChange={onChange}/>);
  await fireEvent.press(screen.getByLabelText('Chế độ Kael: Tự động'));
  await fireEvent.press(screen.getByLabelText(/^Tự động\./));
  expect(onChange).not.toHaveBeenCalled();
});

test('the worker menu describes automatic acceptance and a failed save is shown', async () => {
  await render(<AutonomyPicker mode="worker" value="ask" onChange={jest.fn()} failed/>);
  await fireEvent.press(screen.getByLabelText('Chế độ Kael: Hỏi từng bước'));
  expect(screen.getByText('Kael tự nhận việc phù hợp với hồ sơ của bạn và báo qua thông báo.')).toBeTruthy();
  expect(screen.getByText('Chưa lưu được lựa chọn. Bạn thử lại nhé.')).toBeTruthy();
});

test('a disabled picker does not open', async () => {
  await render(<AutonomyPicker mode="client" value="ask" onChange={jest.fn()} disabled/>);
  await fireEvent.press(screen.getByLabelText('Chế độ Kael: Hỏi từng bước'));
  expect(screen.queryByLabelText('Chế độ Kael')).toBeNull();
});
