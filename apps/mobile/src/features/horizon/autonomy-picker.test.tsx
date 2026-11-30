import { fireEvent, render, screen } from '@testing-library/react-native';

import { AutonomyPicker } from './autonomy-picker';

test('the chip names the current mode and a single tap switches to the other one without a menu', async () => {
  const onChange = jest.fn();
  await render(<AutonomyPicker value="ask" onChange={onChange}/>);
  const chip = screen.getByLabelText('Chế độ Kael: Hỏi từng bước');
  expect(chip.props.accessibilityHint).toBe('Chạm để chuyển sang Tự động');
  await fireEvent.press(chip);
  expect(onChange.mock.calls).toEqual([['auto']]);
  expect(screen.queryByLabelText('Chế độ Kael')).toBeNull();
});

test('a tap in automatic mode goes back to asking at each step', async () => {
  const onChange = jest.fn();
  await render(<AutonomyPicker value="auto" onChange={onChange}/>);
  const chip = screen.getByLabelText('Chế độ Kael: Tự động');
  expect(chip.props.accessibilityHint).toBe('Chạm để chuyển sang Hỏi từng bước');
  await fireEvent.press(chip);
  expect(onChange.mock.calls).toEqual([['ask']]);
});

test('a disabled chip changes nothing', async () => {
  const onChange = jest.fn();
  await render(<AutonomyPicker value="ask" onChange={onChange} disabled/>);
  await fireEvent.press(screen.getByLabelText('Chế độ Kael: Hỏi từng bước'));
  expect(onChange).not.toHaveBeenCalled();
});
