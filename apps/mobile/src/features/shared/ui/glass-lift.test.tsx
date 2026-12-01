import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import * as glassEffect from 'expo-glass-effect';
import { horizonLayout } from '@/theme/layout';
import { GlassCapsuleButton, GlassIconButton } from './glass-controls';
import { glassLiftScale, glassPull } from './glass-interaction';

jest.mock('expo-glass-effect', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    GlassView: (props: Record<string, unknown>) => <View {...props} testID="native-glass"/>,
    isLiquidGlassAvailable: jest.fn(() => false),
    isGlassEffectAPIAvailable: jest.fn(() => false),
  };
});

const { lift } = horizonLayout.glass;
const circle = { width: 44, height: 44 };

test('small glass grows up to the cap and wide glass grows by a fixed number of points', () => {
  expect(glassLiftScale(circle)).toBe(lift.maxScale);
  expect(glassLiftScale({ width: 200, height: 44 })).toBeCloseTo(1 + lift.grow / 200);
  expect(glassLiftScale({ width: 0, height: 0 })).toBe(1);
});

test('a held drag pulls the glass toward the finger and never past the limit', () => {
  const near = glassPull(20, 0, circle);
  const far = glassPull(4000, 0, circle);
  expect(near.x).toBeGreaterThan(0);
  expect(far.x).toBeGreaterThan(near.x);
  expect(far.x).toBeLessThanOrEqual(lift.pull);
  expect(far.stretchX).toBeGreaterThan(1);
  expect(far.stretchY).toBeCloseTo(1 / far.stretchX);
  expect(glassPull(0, -30, circle).y).toBeLessThan(0);
});

test('no drag and an unmeasured control leave the glass at rest', () => {
  const rest = { x: 0, y: 0, stretchX: 1, stretchY: 1 };
  expect(glassPull(0, 0, circle)).toEqual(rest);
  expect(glassPull(20, 20, { width: 0, height: 0 })).toEqual(rest);
});

test('fallback glass lights under the finger and still presses once', async () => {
  const onPress = jest.fn();
  await render(<GlassIconButton label="Mở menu" onPress={onPress}><Text>icon</Text></GlassIconButton>);
  const button = screen.getByRole('button', { name: 'Mở menu' });
  expect(screen.getByTestId('glass-glow')).toBeTruthy();
  await fireEvent(button, 'pressIn', { nativeEvent: { pageX: 10, pageY: 10 } });
  await fireEvent(button, 'pressMove', { nativeEvent: { pageX: 60, pageY: 10 } });
  await fireEvent(button, 'pressOut');
  expect(onPress).not.toHaveBeenCalled();
  await fireEvent.press(button);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('native Liquid Glass keeps the system response without a drawn glow', async () => {
  jest.mocked(glassEffect.isLiquidGlassAvailable).mockReturnValue(true);
  jest.mocked(glassEffect.isGlassEffectAPIAvailable).mockReturnValue(true);
  await render(<GlassCapsuleButton label="Gói" radius={22} onPress={jest.fn()}><Text>Gói</Text></GlassCapsuleButton>);
  expect(screen.getByTestId('native-glass')).toBeTruthy();
  expect(screen.queryByTestId('glass-glow')).toBeNull();
});
