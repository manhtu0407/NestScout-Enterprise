import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { horizonColors } from '@/theme/palette';

import { AutonomyPicker } from './autonomy-picker';

test('the chip names the current mode and a single tap switches to the other one without a menu', async () => {
  const onChange = jest.fn();
  await render(<AutonomyPicker value="ask" onChange={onChange}/>);
  const chip = screen.getByLabelText('Chế độ Kael: Ask, hỏi từng bước');
  expect(chip.props.accessibilityHint).toBe('Chạm để chuyển sang Auto');
  await fireEvent.press(chip);
  expect(onChange.mock.calls).toEqual([['auto']]);
  expect(screen.queryByLabelText('Chế độ Kael')).toBeNull();
});

test('a tap in automatic mode goes back to asking at each step', async () => {
  const onChange = jest.fn();
  await render(<AutonomyPicker value="auto" onChange={onChange}/>);
  const chip = screen.getByLabelText('Chế độ Kael: Auto, tự động');
  expect(chip.props.accessibilityHint).toBe('Chạm để chuyển sang Ask');
  await fireEvent.press(chip);
  expect(onChange.mock.calls).toEqual([['ask']]);
});

test('a disabled chip changes nothing', async () => {
  const onChange = jest.fn();
  await render(<AutonomyPicker value="ask" onChange={onChange} disabled/>);
  await fireEvent.press(screen.getByLabelText('Chế độ Kael: Ask, hỏi từng bước'));
  expect(onChange).not.toHaveBeenCalled();
});

test.each([['ask', 'Ask', horizonColors.autonomyPicker.triggerText], ['auto', 'Auto', horizonColors.autonomyPicker.accentText]] as const)('the %s chip is just the word %s in its own color, with no icon', async (value, word, color) => {
  await render(<AutonomyPicker value={value} onChange={jest.fn()}/>);
  expect(StyleSheet.flatten(screen.getByText(word).props.style).color).toBe(color);
  expect(JSON.stringify(screen.toJSON())).not.toContain('RNSVG');
});
