import { fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import * as glassEffect from 'expo-glass-effect';
import { GlassTouch } from './glass-touch';

jest.mock('expo-glass-effect', () => ({
  GlassView: () => null,
  isLiquidGlassAvailable: jest.fn(() => false),
  isGlassEffectAPIAvailable: jest.fn(() => false),
}));

function renderTouch(onPress: () => void) {
  return render(<GlassTouch testID="glass-touch">{glow => <>{glow}<Pressable accessibilityRole="button" accessibilityLabel="Gửi" onPress={onPress}><Text>Gửi</Text></Pressable></>}</GlassTouch>);
}

test('touching the glass lights it without taking the press from a control inside', async () => {
  const onPress = jest.fn();
  await renderTouch(onPress);
  const surface = screen.getByTestId('glass-touch');
  expect(surface.props.onStartShouldSetResponder).toBeUndefined();
  await fireEvent(surface, 'touchStart', { nativeEvent: { pageX: 12, pageY: 12 } });
  await fireEvent(surface, 'touchMove', { nativeEvent: { pageX: 40, pageY: 12 } });
  await fireEvent(surface, 'touchEnd');
  expect(screen.getByTestId('glass-glow')).toBeTruthy();
  expect(onPress).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Gửi' }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('native Liquid Glass is left to answer touch on its own', async () => {
  jest.mocked(glassEffect.isLiquidGlassAvailable).mockReturnValue(true);
  jest.mocked(glassEffect.isGlassEffectAPIAvailable).mockReturnValue(true);
  await renderTouch(jest.fn());
  expect(screen.getByTestId('glass-touch').props.onTouchStart).toBeUndefined();
  expect(screen.queryByTestId('glass-glow')).toBeNull();
});
