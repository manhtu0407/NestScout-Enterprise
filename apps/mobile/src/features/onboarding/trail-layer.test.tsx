import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler, StyleSheet, Text, View } from 'react-native';

import { useOnboardingTarget, useOnboardingTargets, type TargetRect } from './onboarding-targets';
import { TrailSurface } from './trail-layer';
import { TrailProvider, useTrailExample, useTrailSettled } from './trail-provider';
import { trails, type TrailFacts, type TrailPlace, type TrailRole, type TrailTargetId } from './trail-stops';

const mockGlass = { reduceMotion: false };
const mockPreferences = { language: 'vi', reduceMotion: false };
const service = { evaluate: jest.fn(), progress: jest.fn(), conclude: jest.fn() };

jest.mock('react-native-safe-area-context', () => ({ ...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), useGlassAccessibility: () => mockGlass }));
jest.mock('@/lib/preferences-provider', () => ({ ...jest.requireActual('@/lib/preferences-provider'), usePreferences: () => mockPreferences }));

type Spot = TrailTargetId | 'kael-seat';

const phone = { width: 390, height: 844 };
const places: Partial<Record<Spot, TargetRect>> = {
  composer: { x: 20, y: 640, width: 350, height: 110 },
  menu: { x: 16, y: 60, width: 48, height: 48 },
  'tab-me': { x: 250, y: 780, width: 60, height: 44 },
};
const scrolled = jest.fn();
let rects = places;

function Control({ id }: { id: Spot }) {
  return <View {...useOnboardingTarget(id)} testID={`spot-${id}`}/>;
}

function Scroller() {
  const attach = useOnboardingTargets()?.attachScroller;
  if (attach !== undefined) attach(scrolled);
  return null;
}

function Example() {
  return <Text testID="example">{useTrailExample() ?? ''}</Text>;
}

function Settled({ done }: { done: boolean }) {
  useTrailSettled('ai-sharing', done);
  return null;
}

type Props = { role?: TrailRole; place?: TrailPlace; facts?: TrailFacts; controls?: readonly Spot[]; on?: boolean };

const noFacts: TrailFacts = { consentNeeded: false, profileMissing: false };

function App({ role = 'client', place = 'home', facts = noFacts, controls = ['composer', 'menu'], on = false }: Props) {
  return <TrailProvider role={role} userId="user-a" place={place} facts={facts} onTravel={jest.fn()} onSwitch={jest.fn()} service={service}>
    <TrailSurface place={place}>
      <Scroller/><Settled done={on}/><Example/>
      {controls.map(id => <Control key={id} id={id}/>)}
    </TrailSurface>
  </TrailProvider>;
}

async function elapse(milliseconds: number) {
  for (let left = milliseconds; left >= 0; left -= 60) await act(async () => { await jest.advanceTimersByTimeAsync(Math.min(left, 60)); });
}

async function lay() {
  const layer = screen.queryByTestId('trail-layer');
  if (layer !== null) await fireEvent(layer, 'layout', { nativeEvent: { layout: { x: 0, y: 0, ...phone } } });
  await elapse(1500);
}

async function open(props: Props = {}) {
  const view = await render(<App {...props}/>);
  await elapse(0);
  await lay();
  return view;
}

async function press(label: string) {
  await fireEvent.press(screen.getByLabelText(label));
  await elapse(1500);
}

const stepOf = (role: TrailRole, id: string) => trails[role].stops.findIndex(stop => stop.id === id);
const boxOf = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style);

beforeAll(() => {
  Object.assign(View.prototype, {
    measureInWindow(this: { props: { testID?: string } }, report: (x: number, y: number, width: number, height: number) => void) {
      const { x, y, width, height } = rects[(this.props.testID ?? '').replace('spot-', '') as Spot] ?? { x: 0, y: 0, ...phone };
      report(x, y, width, height);
    },
  });
});

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  rects = places;
  mockGlass.reduceMotion = false;
  mockPreferences.language = 'vi';
  mockPreferences.reduceMotion = false;
  service.evaluate.mockResolvedValue({ show: true, step: 0 });
  service.progress.mockResolvedValue(undefined);
  service.conclude.mockResolvedValue(undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('the first card', () => {
  test('waits until the box and the menu button are both on screen', async () => {
    const view = await open({ controls: ['composer'] });
    expect(screen.queryByText('Để Kael dẫn bạn đi nhé!')).toBeNull();
    await view.rerender(<App/>);
    await elapse(1500);
    expect(screen.getByText('Để Kael dẫn bạn đi nhé!')).toBeTruthy();
    expect(screen.getByText('Kể việc')).toBeTruthy();
    expect(screen.getByText('Theo dõi')).toBeTruthy();
  });

  test('"Để sau" closes it once however fast it is pressed', async () => {
    await open();
    const later = screen.getByLabelText('Để sau');
    await fireEvent.press(later);
    await fireEvent.press(later);
    await elapse(1500);
    expect(service.conclude).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('trail-tip')).toBeNull();
  });

  test('uses the whole screen when it is taller than the room above Kael, so its buttons stay in reach', async () => {
    rects = { ...places, 'kael-seat': { x: 20, y: 500, width: 110, height: 90 } };
    await open({ controls: ['composer', 'menu', 'kael-seat'] });
    expect(boxOf('trail-tip')).toMatchObject({ bottom: 350, maxHeight: 478 });
    await fireEvent(screen.getByTestId('trail-scroll'), 'contentSizeChange', 346, 520);
    expect(boxOf('trail-tip')).toMatchObject({ bottom: 16, maxHeight: 828 });
  });

  test('speaks English when the person does', async () => {
    mockPreferences.language = 'en';
    await open();
    expect(screen.getByText('Let Kael show you around')).toBeTruthy();
    expect(screen.getByLabelText('Later')).toBeTruthy();
  });
});

describe('pointing at a real control', () => {
  test('the ring sits around the control and only the screen around it is blocked', async () => {
    await open();
    await press('Đi thôi');
    expect(screen.getByText('Kể việc ở đây')).toBeTruthy();
    expect(screen.getByLabelText('Chặng 1/3: Kể việc')).toBeTruthy();
    expect(boxOf('trail-ring')).toMatchObject({ left: 14, top: 634, width: 362, height: 122 });
    const shields = screen.getAllByTestId('trail-shield').map(shield => StyleSheet.flatten(shield.props.style));
    expect(shields).toEqual([
      expect.objectContaining({ top: 0, height: 634 }),
      expect.objectContaining({ top: 756, bottom: 0 }),
      expect.objectContaining({ left: 0, width: 14, top: 634, height: 122 }),
      expect.objectContaining({ left: 376, right: 0, top: 634, height: 122 }),
    ]);
  });

  test('it follows the control when the screen moves', async () => {
    await open();
    await press('Đi thôi');
    rects = { ...places, composer: { x: 20, y: 300, width: 350, height: 110 } };
    await elapse(2000);
    expect(boxOf('trail-ring')).toMatchObject({ top: 294 });
  });

  test('the dotted road runs only from Kael, never across a page Kael is not on', async () => {
    service.evaluate.mockResolvedValue({ show: true, step: stepOf('client', 'open-menu') });
    rects = { ...places, 'kael-seat': { x: 26, y: 520, width: 90, height: 100 } };
    const view = await open({ controls: ['composer', 'menu', 'kael-seat'] });
    await press('Đi tiếp');
    expect(screen.getByText('Mở menu')).toBeTruthy();
    expect(screen.getByTestId('trail-dots')).toBeTruthy();
    await view.unmount();
    await open();
    await press('Đi tiếp');
    expect(screen.getByText('Mở menu')).toBeTruthy();
    expect(screen.queryByTestId('trail-dots')).toBeNull();
  });

  test('a control that is not there leaves the screen free and returns when it does', async () => {
    const view = await open();
    await press('Đi thôi');
    await press('Tiếp');
    expect(screen.queryByTestId('trail-tip')).toBeNull();
    expect(screen.queryAllByTestId('trail-shield')).toHaveLength(0);
    rects = { ...places, attach: { x: 30, y: 700, width: 40, height: 40 } };
    await view.rerender(<App controls={['composer', 'menu', 'attach']}/>);
    await elapse(1500);
    expect(screen.getByText('Gửi kèm một tấm ảnh')).toBeTruthy();
  });

  test('a control below the fold is brought into view first', async () => {
    service.evaluate.mockResolvedValue({ show: true, step: stepOf('worker', 'open-earnings') });
    const view = await open({ role: 'worker' });
    await press('Đi tiếp');
    rects = { 'nav-earnings': { x: 20, y: 1200, width: 300, height: 50 } };
    await view.rerender(<App role="worker" place="menu" controls={['nav-earnings']}/>);
    await elapse(0);
    await lay();
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled.mock.calls[0][0]).toBeGreaterThan(500);
  });

  test('"Bỏ qua" ends it from any stop', async () => {
    await open();
    await press('Đi thôi');
    await press('Bỏ qua');
    expect(service.conclude).toHaveBeenCalledTimes(1);
    expect(service.conclude).toHaveBeenCalledWith('user-a', expect.anything(), 'skipped');
    expect(screen.queryByTestId('trail-tip')).toBeNull();
  });

  test('turning Kael on changes the card to a thank-you', async () => {
    service.evaluate.mockResolvedValue({ show: true, step: stepOf('client', 'share') });
    const needed: TrailFacts = { consentNeeded: true, profileMissing: false };
    rects = { ...places, 'ai-sharing': { x: 20, y: 300, width: 350, height: 80 } };
    const view = await open({ facts: needed });
    await press('Đi tiếp');
    await view.rerender(<App facts={needed} place="security" controls={['ai-sharing']}/>);
    await elapse(0);
    await lay();
    expect(screen.getByText('Bạn bật, Kael mới trả lời')).toBeTruthy();
    await view.rerender(<App facts={needed} place="security" controls={['ai-sharing']} on/>);
    await elapse(1500);
    expect(screen.getByText('Kael nghe bạn rồi!')).toBeTruthy();
    expect(screen.queryByText('Bạn bật, Kael mới trả lời')).toBeNull();
  });
});

describe('the last card', () => {
  async function finish(facts: TrailFacts) {
    service.evaluate.mockResolvedValue({ show: true, step: stepOf('worker', 'earnings') });
    rects = { ...places, 'earnings-summary': { x: 20, y: 100, width: 350, height: 300 } };
    const view = await open({ role: 'worker', facts });
    await press('Đi tiếp');
    await view.rerender(<App role="worker" facts={facts} place="worker-earnings" controls={['earnings-summary']}/>);
    await elapse(0);
    await lay();
    await press('Tiếp');
    await view.rerender(<App role="worker" facts={facts}/>);
    await elapse(0);
    await lay();
  }

  test('leaves the profile unticked for a worker who has not made one', async () => {
    await finish({ consentNeeded: false, profileMissing: true });
    expect(screen.getByText('Còn một bước nữa thôi!')).toBeTruthy();
    expect(screen.queryByTestId('station-done-profile')).toBeNull();
    expect(screen.getByTestId('station-done-offers')).toBeTruthy();
  });

  test('ticks the profile of a worker who has one', async () => {
    await finish(noFacts);
    expect(screen.getByText('Bạn thuộc đường rồi!')).toBeTruthy();
    expect(screen.getByTestId('station-done-profile')).toBeTruthy();
  });
});

describe('Android back', () => {
  const listen = () => {
    const handlers: Parameters<typeof BackHandler.addEventListener>[1][] = [];
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_type, handler) => {
      handlers.push(handler);
      return { remove: () => { handlers.splice(handlers.indexOf(handler), 1); } };
    });
    return handlers;
  };

  test('puts the first card away, and works as usual while a control is pointed at', async () => {
    const handlers = listen();
    await open();
    expect(handlers).toHaveLength(1);
    await press('Đi thôi');
    expect(handlers).toHaveLength(0);
  });

  test('closes the guide instead of the App', async () => {
    const handlers = listen();
    await open();
    await act(async () => { expect(handlers[0]?.({} as Parameters<(typeof handlers)[0]>[0])).toBe(true); });
    expect(service.conclude).toHaveBeenCalledWith('user-a', expect.anything(), 'skipped');
  });
});

describe('the example in the box', () => {
  test('is typed letter by letter while the box is pointed at, then goes away', async () => {
    await open();
    expect(screen.getByTestId('example')).toHaveTextContent('');
    await fireEvent.press(screen.getByLabelText('Đi thôi'));
    await elapse(900);
    const early = String(screen.getByTestId('example').props.children);
    expect('Máy lạnh không mát|'.startsWith(early.replace('|', ''))).toBe(true);
    expect(early.length).toBeGreaterThan(1);
    await elapse(2100);
    expect(screen.getByTestId('example')).toHaveTextContent('Máy lạnh không mát');
    await press('Tiếp');
    expect(screen.getByTestId('example')).toHaveTextContent('');
  });

  test('stands still for a person who asked for less motion', async () => {
    mockPreferences.reduceMotion = true;
    mockGlass.reduceMotion = true;
    await open();
    await fireEvent.press(screen.getByLabelText('Đi thôi'));
    await elapse(0);
    expect(screen.getByTestId('example')).toHaveTextContent('Máy lạnh không mát');
  });
});
