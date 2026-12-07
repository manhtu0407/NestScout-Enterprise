import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { AutonomyPicker } from './autonomy-picker';

test('the chip names the current mode and a single tap switches to the other one without a menu, in both directions', async () => {
  const onChange = jest.fn();
  const view = await render(<AutonomyPicker value="ask" onChange={onChange}/>);
  const ask = screen.getByLabelText('Chế độ Kael: Ask, hỏi từng bước');
  expect(ask.props.accessibilityHint).toBe('Chạm để chuyển sang Auto');
  await fireEvent.press(ask);
  expect(onChange.mock.calls).toEqual([['auto']]);
  expect(screen.queryByLabelText('Chế độ Kael')).toBeNull();
  await act(async () => { view.rerender(<AutonomyPicker value="auto" onChange={onChange}/>); });
  const auto = screen.getByLabelText('Chế độ Kael: Auto, tự động');
  expect(auto.props.accessibilityHint).toBe('Chạm để chuyển sang Ask');
  await fireEvent.press(auto);
  expect(onChange.mock.calls).toEqual([['auto'], ['ask']]);
});

test('a disabled chip changes nothing', async () => {
  const onChange = jest.fn();
  await render(<AutonomyPicker value="ask" onChange={onChange} disabled/>);
  await fireEvent.press(screen.getByLabelText('Chế độ Kael: Ask, hỏi từng bước'));
  expect(onChange).not.toHaveBeenCalled();
});
