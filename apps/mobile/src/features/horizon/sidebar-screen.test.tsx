import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { useState } from 'react';
import { Animated, PanResponder, StyleSheet } from 'react-native';

import { horizonLayout } from '@/theme/layout';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Sidebar } from './sidebar';
import type { DrawerDrag } from './sidebar-drag';
import type { RecentSession } from './recent-session';

jest.mock('@/lib/native-driver', () => ({ nativeDriver: false }));

const initialMetrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } };

type Harness = { visible?: boolean; onClose?: () => void; onNavigate?: (screen: string) => void; onSelectService?: (id: string) => void; onQuery?: (query: string) => void; mode?: 'client' | 'worker'; sessions?: readonly RecentSession[] };

function SearchableSidebar({ visible = true, onClose = jest.fn(), onNavigate = jest.fn(), onSelectService, onQuery = jest.fn(), mode = 'client', sessions = [] }: Harness) {
  const [query, setQuery] = useState('');
  return <Sidebar visible={visible} onClose={onClose} onNavigate={onNavigate} onSelectService={onSelectService} mode={mode} modePending={false} modeNotice={null} onModeSelect={jest.fn()} onModeCancel={jest.fn()} onDismissModeNotice={jest.fn()} recentSessions={sessions} sessionQuery={query} onSessionQuery={value => { onQuery(value); setQuery(value); }} onToggleArchivedView={jest.fn()}/>;
}

function renderSidebar(props: Harness = {}) {
  return render(<SafeAreaProvider initialMetrics={initialMetrics}><SearchableSidebar {...props}/></SafeAreaProvider>);
}

test('the close button in the top corner closes the menu, and the worker menu keeps it without conversation search', async () => {
  const onClose = jest.fn();
  const client = await renderSidebar({ onClose });
  const actions = screen.getByTestId('sidebar-actions');
  await act(async () => { fireEvent.press(within(actions).getByLabelText('Đóng menu')); });
  expect(onClose).toHaveBeenCalledTimes(1);
  await client.unmount();
  await renderSidebar({ mode: 'worker' });
  const worker = screen.getByTestId('sidebar-actions');
  expect(within(worker).getByLabelText('Đóng menu')).toBeTruthy();
  expect(within(worker).queryByLabelText('Tìm kiếm')).toBeNull();
});

test.each(['client', 'worker'] as const)('the %s menu keeps its search and close buttons above the floating wordmark header so they can be pressed', async mode => {
  await renderSidebar({ mode });
  const actionsLayer = StyleSheet.flatten(screen.getByTestId('sidebar-actions').props.style).zIndex ?? 0;
  const header = screen.getByTestId('nestscout-lockup').parent?.parent;
  const headerLayer = StyleSheet.flatten(header?.props.style).zIndex ?? 0;
  expect(actionsLayer).toBeGreaterThan(headerLayer);
});

test('search opens a field with cancel, lists conversations from the server answer, finds menu items without accents and opens the chosen service', async () => {
  const onSelectService = jest.fn();
  const sessions: RecentSession[] = [{ id: 's1', title: 'Sửa vòi nước', preview: 'Vòi bếp bị rỉ', timeLabel: 'Hôm nay', phase: null, pinned: false }];
  await renderSidebar({ onSelectService, sessions });
  await act(async () => { fireEvent.press(within(screen.getByTestId('sidebar-actions')).getByLabelText('Tìm kiếm')); });
  expect(screen.queryByTestId('sidebar-actions')).toBeNull();
  expect(screen.getByText('Cuộc trò chuyện')).toBeTruthy();
  expect(screen.getByLabelText(/^Sửa vòi nước/)).toBeTruthy();
  const field = screen.getByLabelText('Tìm cuộc trò chuyện và mục trong menu');
  await act(async () => { fireEvent.changeText(field, 've sinh'); });
  expect(screen.getByText('Trong menu')).toBeTruthy();
  expect(screen.getByLabelText('Vệ sinh nhà')).toBeTruthy();
  expect(screen.getByLabelText('Vệ sinh sofa')).toBeTruthy();
  expect(screen.getAllByText(/^(Trong menu|Cuộc trò chuyện)$/).map(item => item.props.children)).toEqual(['Trong menu', 'Cuộc trò chuyện']);
  expect(screen.queryByLabelText('Sửa điện')).toBeNull();
  await act(async () => { fireEvent.press(screen.getByLabelText('Vệ sinh sofa')); });
  expect(onSelectService).toHaveBeenCalledWith('sofa-cleaning');
});

test('cancelling search clears the query and brings the regular menu back', async () => {
  const onQuery = jest.fn();
  await renderSidebar({ onQuery });
  await act(async () => { fireEvent.press(screen.getByLabelText('Tìm kiếm')); });
  await act(async () => { fireEvent.changeText(screen.getByLabelText('Tìm cuộc trò chuyện và mục trong menu'), 'nuoc'); });
  await act(async () => { fireEvent.press(screen.getByLabelText('Hủy tìm kiếm')); });
  expect(onQuery).toHaveBeenLastCalledWith('');
  expect(screen.queryByTestId('sidebar-search')).toBeNull();
  expect(screen.getByText('Gần đây')).toBeTruthy();
  expect(screen.getByTestId('sidebar-actions')).toBeTruthy();
});

test('a conversation opened from search clears the query, so the menu reopens unfiltered', async () => {
  const onQuery = jest.fn();
  const view = await renderSidebar({ onQuery });
  await act(async () => { fireEvent.press(within(screen.getByTestId('sidebar-actions')).getByLabelText('Tìm kiếm')); });
  await act(async () => { fireEvent.changeText(screen.getByLabelText('Tìm cuộc trò chuyện và mục trong menu'), 'điện'); });
  onQuery.mockClear();
  await act(async () => { view.rerender(<SafeAreaProvider initialMetrics={initialMetrics}><SearchableSidebar visible={false} onQuery={onQuery}/></SafeAreaProvider>); });
  expect(onQuery).toHaveBeenCalledWith('');
});

test('pulling the menu down reloads conversations and settles again after the wordmark has written itself', async () => {
  jest.useFakeTimers();
  const onRefreshSessions = jest.fn();
  await render(<SafeAreaProvider initialMetrics={initialMetrics}><Sidebar visible onClose={jest.fn()} onNavigate={jest.fn()} mode="client" modePending={false} modeNotice={null} onModeSelect={jest.fn()} onModeCancel={jest.fn()} onDismissModeNotice={jest.fn()} onRefreshSessions={onRefreshSessions}/></SafeAreaProvider>);
  const control = () => screen.getByTestId('sidebar-scroll').props.refreshControl;
  expect(control().props.refreshing).toBe(false);
  await act(async () => { control().props.onRefresh(); });
  expect(onRefreshSessions).toHaveBeenCalledTimes(1);
  expect(control().props.refreshing).toBe(true);
  await act(async () => { jest.advanceTimersByTime(horizonLayout.lockup.refreshHold); });
  expect(control().props.refreshing).toBe(false);
  jest.useRealTimers();
});

const row = (id: string, title: string, pinned: boolean): RecentSession => ({ id, title, preview: 'Đã ghi nhận', timeLabel: 'Hôm nay', phase: null, pinned });
const mixed = [row('p1', 'Sửa vòi nước', true), row('p2', 'Vệ sinh sofa', true), row('r1', 'Lắp quạt trần', false)];

test('loading pinned and recent rows cannot move the last service shortcut below a conversation', async () => {
  const onSelectService = jest.fn();
  const view = await renderSidebar({ onSelectService });
  const rows = () => screen.getAllByText(/^(Dịch vụ khác|Đã ghim|Gần đây)$/).map(item => item.props.children);
  expect(rows()).toEqual(['Dịch vụ khác', 'Gần đây']);
  await view.rerender(<SafeAreaProvider initialMetrics={initialMetrics}><SearchableSidebar onSelectService={onSelectService} sessions={mixed}/></SafeAreaProvider>);
  expect(rows()).toEqual(['Dịch vụ khác', 'Đã ghim', 'Gần đây']);
  await fireEvent.press(screen.getByLabelText('Dịch vụ khác'));
  expect(onSelectService).toHaveBeenCalledWith('other');
});

test('every pinned conversation is visible above the recent list', async () => {
  await renderSidebar({ sessions: mixed });
  expect(screen.getByRole('header', { name: 'Đã ghim' })).toBeTruthy();
  const slot = screen.getByTestId('pinned-sessions');
  expect(within(slot).getByLabelText(/^Sửa vòi nước, /)).toBeTruthy();
  expect(within(slot).getByLabelText(/^Vệ sinh sofa, /)).toBeTruthy();
  expect(within(slot).queryByLabelText(/^Lắp quạt trần, /)).toBeNull();
  expect(screen.getByLabelText(/^Lắp quạt trần, /)).toBeTruthy();
  expect(screen.queryByText(/Chưa có cuộc trò chuyện nào/)).toBeNull();
});

test('the worker menu opens each pinned and recent conversation directly', async () => {
  const onOpenSession = jest.fn();
  await render(<SafeAreaProvider initialMetrics={initialMetrics}><Sidebar visible onClose={jest.fn()} onNavigate={jest.fn()} mode="worker" modePending={false} modeNotice={null} onModeSelect={jest.fn()} onModeCancel={jest.fn()} onDismissModeNotice={jest.fn()} recentSessions={mixed} onOpenSession={onOpenSession} onToggleArchivedView={jest.fn()}/></SafeAreaProvider>);
  expect(screen.getByText('Gần đây')).toBeTruthy();
  expect(screen.getByLabelText('Xem cuộc trò chuyện đã lưu trữ')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText(/^Vệ sinh sofa, /)); });
  await act(async () => { fireEvent.press(screen.getByLabelText(/^Lắp quạt trần, /)); });
  expect(onOpenSession.mock.calls).toEqual([['p2'], ['r1']]);
});

describe('the avatar quick panel', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });
  const avatarButton = () => screen.getByRole('button', { name: /^Tài khoản .*đang dùng/ });
  const settle = () => act(async () => { jest.advanceTimersByTime(2000); });
  const openPanel = async () => {
    await act(async () => { fireEvent.press(avatarButton()); });
    await settle();
  };

  test.each(['client', 'worker'] as const)('the %s menu avatar opens the panel, and the account is one more step from there', async mode => {
    await renderSidebar({ mode });
    await openPanel();
    expect(screen.getByLabelText('Bảng nhanh')).toBeTruthy();
    expect(screen.queryByLabelText('Đóng bảng tài khoản')).toBeNull();
    await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Tài khoản' })); });
    await settle();
    expect(screen.queryByLabelText('Bảng nhanh')).toBeNull();
    expect(screen.getByLabelText('Đóng bảng tài khoản')).toBeTruthy();
  });

  test('the back request closes the panel and leaves the menu open', async () => {
    const onClose = jest.fn();
    await renderSidebar({ onClose });
    await openPanel();
    await act(async () => { fireEvent(screen.getByLabelText('Bảng nhanh'), 'requestClose'); });
    await settle();
    expect(screen.queryByLabelText('Bảng nhanh')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  test('a menu that was closed with the panel open comes back without it', async () => {
    const view = await renderSidebar();
    await openPanel();
    await view.rerender(<SafeAreaProvider initialMetrics={initialMetrics}><SearchableSidebar visible={false}/></SafeAreaProvider>);
    await settle();
    await view.rerender(<SafeAreaProvider initialMetrics={initialMetrics}><SearchableSidebar/></SafeAreaProvider>);
    await settle();
    expect(screen.queryByLabelText('Bảng nhanh')).toBeNull();
  });
});

describe('a closed menu always gives the screen back', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  const menu = (visible: boolean, drag: DrawerDrag) => <SafeAreaProvider initialMetrics={initialMetrics}>
    <Sidebar visible={visible} drag={drag} onClose={jest.fn()} onNavigate={jest.fn()} mode="client" modePending={false} modeNotice={null} onModeSelect={jest.fn()} onModeCancel={jest.fn()} onDismissModeNotice={jest.fn()}/>
  </SafeAreaProvider>;
  const { panHandlers } = PanResponder.create({});
  const newDrag = (): DrawerDrag => ({ progress: new Animated.Value(1), state: { dragging: false }, edgeHandlers: panHandlers, closeHandlers: panHandlers });
  const wait = (time: number) => act(async () => { await jest.advanceTimersByTimeAsync(time); });
  const windows = () => screen.queryAllByTestId('sidebar-actions', { includeHiddenElements: true }).length;

  test('when it closes under a finger that is still dragging it', async () => {
    const drag = newDrag();
    const view = await render(menu(true, drag));
    await wait(1000);
    drag.state.dragging = true;
    await view.rerender(menu(false, drag));
    await wait(2000);
    expect(windows()).toBe(0);
  });

  test('when its closing movement is cut short', async () => {
    const drag = newDrag();
    const view = await render(menu(true, drag));
    await wait(1000);
    await view.rerender(menu(false, drag));
    await wait(50);
    await act(async () => { drag.progress.stopAnimation(); });
    await wait(2000);
    expect(windows()).toBe(0);
    await view.rerender(menu(true, drag));
    await wait(2000);
    expect(windows()).toBe(1);
  });
});
