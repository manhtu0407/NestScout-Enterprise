import { fireEvent, render, screen } from '@testing-library/react-native';

import { PinnedShuffle } from './pinned-shuffle';
import type { RecentSession } from './recent-session';

const pinned = (id: string, title: string): RecentSession => ({ id, title, preview: `Tin cuối của ${title}`, timeLabel: 'Hôm qua', phase: null, pinned: true });
const three = [pinned('a', 'Sửa vòi nước'), pinned('b', 'Vệ sinh sofa'), pinned('c', 'Lắp quạt trần')];

const shown = () => screen.queryAllByLabelText(/, Tin cuối của /).map(node => String(node.props.accessibilityLabel).split(',')[0]);

test('one pinned conversation is shown at a time and the button turns through all of them', async () => {
  await render(<PinnedShuffle sessions={three} menuOpenId={null} onOpen={jest.fn()} onMore={jest.fn()}/>);
  expect(shown()).toEqual(['Sửa vòi nước']);
  await fireEvent.press(screen.getByLabelText('Xem mục ghim tiếp theo, đang xem 1 trên 3'));
  expect(shown()).toEqual(['Vệ sinh sofa']);
  await fireEvent.press(screen.getByLabelText('Xem mục ghim tiếp theo, đang xem 2 trên 3'));
  expect(shown()).toEqual(['Lắp quạt trần']);
  await fireEvent.press(screen.getByLabelText('Xem mục ghim tiếp theo, đang xem 3 trên 3'));
  expect(shown()).toEqual(['Sửa vòi nước']);
});

test('a single pinned conversation has nothing to turn to', async () => {
  await render(<PinnedShuffle sessions={three.slice(0, 1)} menuOpenId={null} onOpen={jest.fn()} onMore={jest.fn()}/>);
  expect(shown()).toEqual(['Sửa vòi nước']);
  expect(screen.queryByLabelText(/^Xem mục ghim tiếp theo/)).toBeNull();
});

test('opening and the options button act on the conversation currently shown', async () => {
  const onOpen = jest.fn();
  const onMore = jest.fn();
  await render(<PinnedShuffle sessions={three} menuOpenId={null} onOpen={onOpen} onMore={onMore}/>);
  await fireEvent.press(screen.getByLabelText('Xem mục ghim tiếp theo, đang xem 1 trên 3'));
  await fireEvent.press(screen.getByLabelText(/^Vệ sinh sofa, /));
  await fireEvent.press(screen.getByLabelText('Tùy chọn khác cho Vệ sinh sofa'));
  await fireEvent(screen.getByLabelText(/^Vệ sinh sofa, /), 'longPress');
  expect(onOpen.mock.calls).toEqual([['b']]);
  expect(onMore.mock.calls.map(call => call[0])).toEqual(['b', 'b']);
});

test('the open conversation is shown first when it is pinned, until the user turns the list', async () => {
  const view = await render(<PinnedShuffle sessions={three} activeId="c" menuOpenId={null} onOpen={jest.fn()} onMore={jest.fn()}/>);
  expect(shown()).toEqual(['Lắp quạt trần']);
  expect(screen.getByLabelText(/^Lắp quạt trần, /).props.accessibilityState).toMatchObject({ selected: true });
  await fireEvent.press(screen.getByLabelText('Xem mục ghim tiếp theo, đang xem 3 trên 3'));
  await view.rerender(<PinnedShuffle sessions={three} activeId="c" menuOpenId={null} onOpen={jest.fn()} onMore={jest.fn()}/>);
  expect(shown()).toEqual(['Sửa vòi nước']);
});

test('unpinning the shown conversation falls back to one that is still pinned', async () => {
  const view = await render(<PinnedShuffle sessions={three} menuOpenId={null} onOpen={jest.fn()} onMore={jest.fn()}/>);
  await fireEvent.press(screen.getByLabelText('Xem mục ghim tiếp theo, đang xem 1 trên 3'));
  await view.rerender(<PinnedShuffle sessions={[three[0]!, three[2]!]} menuOpenId={null} onOpen={jest.fn()} onMore={jest.fn()}/>);
  expect(shown()).toEqual(['Sửa vòi nước']);
  expect(screen.getByLabelText('Xem mục ghim tiếp theo, đang xem 1 trên 2')).toBeTruthy();
});
