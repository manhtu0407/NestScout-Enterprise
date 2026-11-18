import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Text } from 'react-native';
import { useGlassAccessibility } from './glass-interaction';

afterEach(() => jest.restoreAllMocks());

function Probe() {
  const { reduceMotion, reduceTransparency } = useGlassAccessibility();
  return <Text testID="probe">{`${reduceMotion}:${reduceTransparency}`}</Text>;
}

function silenceEvents() {
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((() => ({ remove: jest.fn() })) as unknown as typeof AccessibilityInfo.addEventListener);
}

test('until the system setting is known motion is treated as reduced, then follows the real value', async () => {
  silenceEvents();
  let resolveQuery: (value: boolean) => void = () => undefined;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockReturnValue(new Promise<boolean>(resolve => { resolveQuery = resolve; }));
  jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(false);
  await render(<Probe/>);
  expect(screen.getByTestId('probe').props.children).toBe('true:false');
  await act(async () => { resolveQuery(false); });
  expect(screen.getByTestId('probe').props.children).toBe('false:false');
});

test('a failed system query keeps motion reduced instead of assuming it is allowed', async () => {
  silenceEvents();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockRejectedValue(new Error('unavailable'));
  jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(false);
  await render(<Probe/>);
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByTestId('probe').props.children).toBe('true:false');
});
