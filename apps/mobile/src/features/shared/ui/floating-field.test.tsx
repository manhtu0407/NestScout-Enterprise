import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { FloatingField } from './floating-field';

test('the field is named by its label and shows the example only once it is active', async () => {
  await render(<FloatingField label="Email" value="" placeholder="ban@vidu.vn" onChangeText={() => undefined} />);
  const input = screen.getByLabelText('Email');
  expect(input.props.placeholder).toBeUndefined();
  await fireEvent(input, 'focus');
  expect(screen.getByLabelText('Email').props.placeholder).toBe('ban@vidu.vn');
  await fireEvent(input, 'blur');
  expect(screen.getByLabelText('Email').props.placeholder).toBeUndefined();
});

test('focus and blur still reach the caller and typing is passed through', async () => {
  const onFocus = jest.fn();
  const onBlur = jest.fn();
  const onChangeText = jest.fn();
  await render(<FloatingField label="Họ và tên" value="Minh" onFocus={onFocus} onBlur={onBlur} onChangeText={onChangeText} />);
  const input = screen.getByLabelText('Họ và tên');
  await fireEvent(input, 'focus');
  await fireEvent.changeText(input, 'Minh Anh');
  await fireEvent(input, 'blur');
  expect(onFocus).toHaveBeenCalledTimes(1);
  expect(onBlur).toHaveBeenCalledTimes(1);
  expect(onChangeText).toHaveBeenCalledWith('Minh Anh');
});

test('an error replaces the hint and is announced with the field', async () => {
  const view = await render(<FloatingField label="Mật khẩu" value="" hint="Ít nhất 8 ký tự" onChangeText={() => undefined} />);
  expect(screen.getByText('Ít nhất 8 ký tự')).toBeTruthy();
  await view.rerender(<FloatingField label="Mật khẩu" value="" hint="Ít nhất 8 ký tự" error="Mật khẩu quá ngắn" onChangeText={() => undefined} />);
  expect(screen.queryByText('Ít nhất 8 ký tự')).toBeNull();
  expect(screen.getByText('Mật khẩu quá ngắn')).toBeTruthy();
  expect(screen.getByLabelText('Mật khẩu').props.accessibilityHint).toBe('Mật khẩu quá ngắn');
});

test('leading and trailing content sit inside the field', async () => {
  await render(<FloatingField label="Số điện thoại" value="" leading={<Text>+84</Text>} trailing={<Text>Hiện</Text>} onChangeText={() => undefined} />);
  expect(screen.getByText('+84')).toBeTruthy();
  expect(screen.getByText('Hiện')).toBeTruthy();
});
