import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Text } from 'react-native';
import { PressScale } from './glass-controls';
import { useGlassAccessibility } from './glass-interaction';

afterEach(() => jest.restoreAllMocks());

function Probe({ id }: { id: number }) {
  const { reduceMotion, reduceTransparency } = useGlassAccessibility();
  return <Text testID={`probe-${id}`}>{`${reduceMotion}:${reduceTransparency}`}</Text>;
}

function captureEvents() {
  const handlers = new Map<string, (value: boolean) => void>();
  const add = jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((event: string, handler: (value: boolean) => void) => {
    handlers.set(event, handler);
    return { remove: jest.fn() };
  }) as unknown as typeof AccessibilityInfo.addEventListener);
  return { add, emit: (event: string, value: boolean) => handlers.get(event)?.(value) };
}

test('forty controls share one pair of system accessibility subscriptions and queries', async () => {
  const events = captureEvents();
  const motion = jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  const transparency = jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(false);
  await render(<>{Array.from({ length: 40 }, (_, index) => <PressScale key={index} accessibilityRole="button" accessibilityLabel={`row ${index}`} onPress={() => undefined}><Text>row</Text></PressScale>)}</>);
  expect(events.add).toHaveBeenCalledTimes(2);
  expect(motion).toHaveBeenCalledTimes(1);
  expect(transparency).toHaveBeenCalledTimes(1);
});

test('every subscriber sees a system change at once', async () => {
  const events = captureEvents();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(false);
  await render(<><Probe id={1}/><Probe id={2}/></>);
  await act(async () => { events.emit('reduceTransparencyChanged', true); });
  expect(screen.getByTestId('probe-1').props.children).toBe('false:true');
  expect(screen.getByTestId('probe-2').props.children).toBe('false:true');
  await act(async () => { events.emit('reduceMotionChanged', true); });
  expect(screen.getByTestId('probe-2').props.children).toBe('true:true');
});

test('a control mounted later starts from the known value instead of flashing the default', async () => {
  const events = captureEvents();
  events.add.mockClear();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(true);
  await render(<Probe id={1}/>);
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByTestId('probe-1').props.children).toBe('false:true');
  await render(<Probe id={2}/>);
  expect(screen.getByTestId('probe-2').props.children).toBe('false:true');
  expect(events.add).toHaveBeenCalledTimes(2);
});

test('an event that lands before the first query resolves is not overwritten by it', async () => {
  const events = captureEvents();
  let resolveQuery: (value: boolean) => void = () => undefined;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockReturnValue(new Promise<boolean>(resolve => { resolveQuery = resolve; }));
  jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(false);
  await render(<Probe id={1}/>);
  await act(async () => { events.emit('reduceMotionChanged', true); });
  await act(async () => { resolveQuery(false); });
  expect(screen.getByTestId('probe-1').props.children).toBe('true:false');
});

test('subscriptions are released when the last control unmounts', async () => {
  const remove = jest.fn();
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockReturnValue({ remove } as unknown as ReturnType<typeof AccessibilityInfo.addEventListener>);
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(false);
  const view = await render(<><Probe id={1}/><Probe id={2}/></>);
  await view.unmount();
  expect(remove).toHaveBeenCalledTimes(2);
});

test('a control mounted after every control unmounted still starts from the last known value', async () => {
  captureEvents();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(true);
  const first = await render(<Probe id={1}/>);
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByTestId('probe-1').props.children).toBe('true:true');
  await first.unmount();
  await render(<Probe id={2}/>);
  expect(screen.getByTestId('probe-2').props.children).toBe('true:true');
});
