import { fireEvent, render, screen } from '@testing-library/react-native';

import { RecentSessionRow, type RecentSession } from './recent-session';

const session: RecentSession = { id: 's1', title: 'Hi', preview: 'Xin chào', timeLabel: '1 phút', phase: null, pinned: false };
const options = () => screen.getByTestId('session-options', { includeHiddenElements: true });
const main = () => screen.getByLabelText(/^Hi, /);

test('a pinned or active row keeps options hidden until hover and hides them when the pointer leaves', async () => {
  await render(<RecentSessionRow session={{ ...session, pinned: true }} active onPress={jest.fn()} onMore={jest.fn()}/>);
  const row = screen.getByTestId('session-row');
  expect(options().props.pointerEvents).toBe('none');
  await fireEvent(row, 'hoverIn');
  expect(options().props.pointerEvents).toBe('auto');
  await fireEvent(row, 'hoverOut');
  expect(options().props.pointerEvents).toBe('none');
  expect(screen.queryByText('Xin chào')).toBeNull();
});

test('keyboard focus and an open menu keep the options available', async () => {
  const props = { session, onPress: jest.fn(), onMore: jest.fn() };
  const view = await render(<RecentSessionRow {...props}/>);
  await fireEvent(main(), 'focus');
  expect(options().props.pointerEvents).toBe('auto');
  await fireEvent(main(), 'blur');
  expect(options().props.pointerEvents).toBe('none');
  await view.rerender(<RecentSessionRow {...props} menuOpen/>);
  expect(options().props.pointerEvents).toBe('auto');
});

test('touch and accessibility actions open options without opening the conversation', async () => {
  const onPress = jest.fn();
  const onMore = jest.fn();
  await render(<RecentSessionRow session={session} onPress={onPress} onMore={onMore}/>);
  await fireEvent(main(), 'longPress');
  await fireEvent(main(), 'accessibilityAction', { nativeEvent: { actionName: 'showMenu' } });
  expect(onMore).toHaveBeenCalledTimes(2);
  expect(onPress).not.toHaveBeenCalled();
});
