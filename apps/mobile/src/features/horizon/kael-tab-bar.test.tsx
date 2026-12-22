import { Animated } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { KaelTabBar } from './kael-tab-bar';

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
