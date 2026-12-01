import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { useState } from 'react';
import { Dimensions, StyleSheet } from 'react-native';

import { horizonLayout } from '@/theme/layout';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Sidebar } from './sidebar';
import type { RecentSession } from './recent-session';

const initialMetrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } };

type Harness = { visible?: boolean; onClose?: () => void; onNavigate?: (screen: string) => void; onSelectService?: (id: string) => void; onQuery?: (query: string) => void; mode?: 'client' | 'worker'; sessions?: readonly RecentSession[] };

function SearchableSidebar({ visible = true, onClose = jest.fn(), onNavigate = jest.fn(), onSelectService, onQuery = jest.fn(), mode = 'client', sessions = [] }: Harness) {
  const [query, setQuery] = useState('');
  return <Sidebar visible={visible} onClose={onClose} onNavigate={onNavigate} onSelectService={onSelectService} mode={mode} modePending={false} modeNotice={null} onModeSelect={jest.fn()} onModeCancel={jest.fn()} onDismissModeNotice={jest.fn()} recentSessions={sessions} sessionQuery={query} onSessionQuery={value => { onQuery(value); setQuery(value); }} onToggleArchivedView={jest.fn()}/>;
}

function renderSidebar(props: Harness = {}) {
  return render(<SafeAreaProvider initialMetrics={initialMetrics}><SearchableSidebar {...props}/></SafeAreaProvider>);
}

test('the menu takes the whole screen, with no dimmed strip of the chat left beside it', async () => {
  await renderSidebar();
  const drawer = screen.getByTestId('sidebar-actions').parent;
  expect(StyleSheet.flatten(drawer?.props.style).width).toBe(Dimensions.get('window').width);
});

test('the close button in the top corner closes the menu', async () => {
  const onClose = jest.fn();
  await renderSidebar({ onClose });
  const actions = screen.getByTestId('sidebar-actions');
  await act(async () => { fireEvent.press(within(actions).getByLabelText('Đóng menu')); });
  expect(onClose).toHaveBeenCalledTimes(1);
});

test.each(['client', 'worker'] as const)('the %s menu keeps its search and close buttons above the floating wordmark header so they can be pressed', async mode => {
  await renderSidebar({ mode });
  const actionsLayer = StyleSheet.flatten(screen.getByTestId('sidebar-actions').props.style).zIndex ?? 0;
  const header = screen.getByTestId('nestscout-lockup').parent?.parent;
  const headerLayer = StyleSheet.flatten(header?.props.style).zIndex ?? 0;
  expect(actionsLayer).toBeGreaterThan(headerLayer);
});

test('search opens a field with cancel, finds menu items without accents and opens the chosen service', async () => {
  const onSelectService = jest.fn();
  await renderSidebar({ onSelectService });
  await act(async () => { fireEvent.press(within(screen.getByTestId('sidebar-actions')).getByLabelText('Tìm kiếm')); });
  expect(screen.queryByTestId('sidebar-actions')).toBeNull();
  const field = screen.getByLabelText('Tìm cuộc trò chuyện và mục trong menu');
  await act(async () => { fireEvent.changeText(field, 've sinh'); });
  expect(screen.getByText('Trong menu')).toBeTruthy();
  expect(screen.getByLabelText('Vệ sinh nhà')).toBeTruthy();
  expect(screen.getByLabelText('Vệ sinh sofa')).toBeTruthy();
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

test('search lists matching conversations from the server answer', async () => {
  const sessions: RecentSession[] = [{ id: 's1', title: 'Sửa vòi nước', preview: 'Vòi bếp bị rỉ', timeLabel: 'Hôm nay', phase: null, pinned: false }];
  await renderSidebar({ sessions });
  await act(async () => { fireEvent.press(screen.getByLabelText('Tìm kiếm')); });
  expect(screen.getByText('Cuộc trò chuyện')).toBeTruthy();
  expect(screen.getByLabelText(/^Sửa vòi nước/)).toBeTruthy();
});

test('the worker menu keeps the close button but has no conversation search', async () => {
  await renderSidebar({ mode: 'worker' });
  const actions = screen.getByTestId('sidebar-actions');
  expect(within(actions).getByLabelText('Đóng menu')).toBeTruthy();
  expect(within(actions).queryByLabelText('Tìm kiếm')).toBeNull();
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

test('pinned conversations share one slot at the top of the recent list instead of a group of their own', async () => {
  await renderSidebar({ sessions: mixed });
  expect(screen.queryByText('Đã ghim')).toBeNull();
  const slot = screen.getByTestId('pinned-shuffle');
  expect(within(slot).getByLabelText(/^Sửa vòi nước, /)).toBeTruthy();
  expect(screen.queryByLabelText(/^Vệ sinh sofa, /)).toBeNull();
  expect(screen.getByLabelText(/^Lắp quạt trần, /)).toBeTruthy();
  expect(screen.queryByText(/Chưa có cuộc trò chuyện nào/)).toBeNull();
});

test('the worker menu lists recent conversations with the same pinned slot and archive switch', async () => {
  const onOpenSession = jest.fn();
  await render(<SafeAreaProvider initialMetrics={initialMetrics}><Sidebar visible onClose={jest.fn()} onNavigate={jest.fn()} mode="worker" modePending={false} modeNotice={null} onModeSelect={jest.fn()} onModeCancel={jest.fn()} onDismissModeNotice={jest.fn()} recentSessions={mixed} onOpenSession={onOpenSession} onToggleArchivedView={jest.fn()}/></SafeAreaProvider>);
  expect(screen.getByText('Gần đây')).toBeTruthy();
  expect(screen.getByLabelText('Xem cuộc trò chuyện đã lưu trữ')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('Xem mục ghim tiếp theo, đang xem 1 trên 2')); });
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
