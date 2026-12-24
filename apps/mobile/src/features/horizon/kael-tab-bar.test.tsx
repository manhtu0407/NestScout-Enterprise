import { Animated } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { horizonLayout } from '@/theme/layout';
import { KaelTabBar } from './kael-tab-bar';

jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn(() => Promise.resolve()) }));

const mockMotion = { reduceMotion: false };

jest.mock('@/features/shared/ui/glass-interaction', () => ({
  ...jest.requireActual('@/features/shared/ui/glass-interaction'),
  useGlassAccessibility: () => ({ reduceMotion: mockMotion.reduceMotion, reduceTransparency: false, increaseContrast: false }),
}));

const realNow = Date.now;
let clockOffset = 0;

beforeEach(() => {
  mockMotion.reduceMotion = false;
  clockOffset = 0;
  jest.spyOn(Date, 'now').mockImplementation(() => realNow() + clockOffset);
});

afterEach(() => {
  jest.restoreAllMocks();
});

function springSpy() {
  return jest.spyOn(Animated, 'spring').mockImplementation(() => ({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() }) as unknown as Animated.CompositeAnimation);
}

async function lastSpring(spy: jest.SpyInstance) {
  await waitFor(() => expect(spy).toHaveBeenCalled());
  const call = spy.mock.calls.at(-1) as unknown as [{ __getValue(): number }, { toValue: number }];
  return { from: call[0].__getValue(), to: call[1].toValue };
}

test('a press hands the pill to the destination bar, which starts where the previous bar left it', async () => {
  const spy = springSpy();
  const onCommunity = jest.fn();
  const { unmount } = await render(<KaelTabBar active="chat" onCommunity={onCommunity} onMe={jest.fn()}/>);
  await fireEvent.press(screen.getByLabelText('Cộng đồng'));
  expect(onCommunity).toHaveBeenCalledTimes(1);
  await unmount();
  spy.mockClear();
  await render(<KaelTabBar active="community" onChat={jest.fn()} onCommunity={jest.fn()} onMe={jest.fn()}/>);
  expect(await lastSpring(spy)).toEqual({ from: 0, to: 1 });
});

test('a bar mounted without a press starts on its own tab, so nothing glides', async () => {
  const spy = springSpy();
  await render(<KaelTabBar active="community" onChat={jest.fn()} onCommunity={jest.fn()} onMe={jest.fn()}/>);
  expect(await lastSpring(spy)).toEqual({ from: 1, to: 1 });
});

test('a handoff that is too old is ignored', async () => {
  const spy = springSpy();
  const { unmount } = await render(<KaelTabBar active="me" onCommunity={jest.fn()} onMe={jest.fn()}/>);
  await fireEvent.press(screen.getByLabelText('Cộng đồng'));
  await unmount();
  clockOffset += 5_000;
  spy.mockClear();
  await render(<KaelTabBar active="community" onChat={jest.fn()} onCommunity={jest.fn()} onMe={jest.fn()}/>);
  expect(await lastSpring(spy)).toEqual({ from: 1, to: 1 });
});

test('with Reduce Motion the pill jumps and no spring is started', async () => {
  mockMotion.reduceMotion = true;
  const spy = springSpy();
  const onCommunity = jest.fn();
  const { unmount } = await render(<KaelTabBar active="chat" onCommunity={onCommunity} onMe={jest.fn()}/>);
  await fireEvent.press(screen.getByLabelText('Cộng đồng'));
  await unmount();
  await render(<KaelTabBar active="community" onChat={jest.fn()} onCommunity={jest.fn()} onMe={jest.fn()}/>);
  expect(spy).not.toHaveBeenCalled();
});

const step = horizonLayout.kaelTabBar.itemWidth;
const slotOf = (label: string) => screen.getByLabelText(label).parent!;

function fingers() {
  let clock = 1_000;
  let started = 0;
  let last = 0;
  return (pageX: number, wait = 200) => {
    clock += wait;
    if (started === 0) started = clock;
    const touch = { identifier: 0, touchActive: true, startPageX: 100, startPageY: 0, startTimeStamp: started, currentPageX: pageX, currentPageY: 0, currentTimeStamp: clock, previousPageX: last, previousPageY: 0, previousTimeStamp: clock - wait };
    last = pageX;
    return { nativeEvent: { pageX, pageY: 0, touches: [touch] }, touchHistory: { indexOfSingleActiveTouch: 0, mostRecentTimeStamp: clock, numberActiveTouches: 1, touchBank: [touch] } };
  };
}

async function drag(label: string, distance: number) {
  const at = fingers();
  const slot = slotOf(label);
  const taken = slot.props.onStartShouldSetResponderCapture(at(100)) as boolean;
  if (!taken) return false;
  await act(async () => { slot.props.onResponderGrant(at(100)); });
  await act(async () => { slot.props.onResponderMove(at(100 + distance)); });
  await act(async () => { slot.props.onResponderMove(at(100 + distance)); });
  expect(slot.props.onResponderTerminationRequest(at(100 + distance))).toBe(false);
  await act(async () => { slot.props.onResponderRelease(at(100 + distance)); });
  return true;
}

test('the lens dragged onto another tab opens it, and the next bar picks the lens up where the finger left it', async () => {
  const spy = springSpy();
  const onMe = jest.fn();
  const { unmount } = await render(<KaelTabBar active="chat" onCommunity={jest.fn()} onMe={onMe}/>);
  expect(await drag('Trò chuyện', step * 1.7)).toBe(true);
  expect(onMe).toHaveBeenCalledTimes(1);
  expect(Haptics.selectionAsync).toHaveBeenCalled();
  await unmount();
  spy.mockClear();
  await render(<KaelTabBar active="me" onChat={jest.fn()} onCommunity={jest.fn()} onMe={jest.fn()}/>);
  const landing = await lastSpring(spy);
  expect(landing.from).toBeCloseTo(1.7);
  expect(landing.to).toBe(2);
});

test('a short drag or one past the end returns the lens and opens nothing', async () => {
  const spy = springSpy();
  const opened = jest.fn();
  await render(<KaelTabBar active="chat" onChat={opened} onCommunity={opened} onMe={opened}/>);
  await drag('Trò chuyện', step * 0.3);
  expect((await lastSpring(spy)).to).toBe(0);
  await drag('Trò chuyện', -step * 2);
  expect((await lastSpring(spy)).to).toBe(0);
  expect(opened).not.toHaveBeenCalled();
});

test('only the selected tab takes the finger, and with Reduce Motion no tab does', async () => {
  const bar = <KaelTabBar active="chat" onCommunity={jest.fn()} onMe={jest.fn()}/>;
  const view = await render(bar);
  expect(await drag('Cộng đồng', step)).toBe(false);
  await view.unmount();
  mockMotion.reduceMotion = true;
  await render(bar);
  expect(await drag('Trò chuyện', step)).toBe(false);
});
