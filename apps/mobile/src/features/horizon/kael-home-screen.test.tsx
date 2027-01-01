import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Keyboard, Platform, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KaelHomeScreen } from './kael-home-screen';
import { kaelIntroSession } from './kael-intro-session';
import { progressForRequest } from './kael-progress';
import * as kaelKit from './kael-3d-kit';
import * as kaelStage from './kael-stage';
import type { PhotoBox } from './photo-request-card';
import { horizonLayout } from '@/theme/layout';

const mockLibrary = jest.fn();
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: (...args: unknown[]) => mockLibrary(...args) }));

beforeEach(() => kaelIntroSession.reset());
afterEach(() => jest.restoreAllMocks());

const initialMetrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } };

async function enterAfterIntro() {
  await act(async () => { jest.advanceTimersByTime(2000); });
}

function renderHome(onNew = jest.fn(), composerError: string | null = null) {
  return render(<SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={onNew} messages={[]} composerError={composerError} onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>);
}

test('options button opens the conversation menu', async () => {
  jest.useFakeTimers();
  await renderHome();
  await enterAfterIntro();
  jest.useRealTimers();
  await fireEvent.press(screen.getByLabelText('Tùy chọn cuộc trò chuyện'));
  expect(screen.getByLabelText('Menu cuộc trò chuyện')).toBeTruthy();
  expect(screen.getByLabelText('Trò chuyện mới')).toBeTruthy();
  expect(screen.queryByLabelText('Xóa')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Tùy chọn cuộc trò chuyện'));
  expect(screen.queryByLabelText('Menu cuộc trò chuyện')).toBeNull();
});

test('the tab bar under the composer marks Chat as selected and routes Community and Me', async () => {
  jest.useFakeTimers();
  const onCommunity = jest.fn();
  const onMe = jest.fn();
  await render(<SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[]} composerError={null} onClearComposerError={jest.fn()} conversationKey={0} onCommunity={onCommunity} onMe={onMe}/></SafeAreaProvider>);
  await enterAfterIntro();
  jest.useRealTimers();
  expect(screen.getByLabelText('Trò chuyện').props.accessibilityState).toEqual({ selected: true });
  expect(screen.getByLabelText('Cộng đồng').props.accessibilityState).toEqual({ selected: false });
  await fireEvent.press(screen.getByLabelText('Cộng đồng'));
  await fireEvent.press(screen.getByLabelText('Cá nhân'));
  expect(onCommunity).toHaveBeenCalledTimes(1);
  expect(onMe).toHaveBeenCalledTimes(1);
});

test('the tab bar selection follows the active tab', async () => {
  jest.useFakeTimers();
  await render(<SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[]} composerError={null} onClearComposerError={jest.fn()} conversationKey={0} onCommunity={jest.fn()} onMe={jest.fn()} navTab="community"/></SafeAreaProvider>);
  await enterAfterIntro();
  jest.useRealTimers();
  expect(screen.getByLabelText('Cộng đồng').props.accessibilityState).toEqual({ selected: true });
  expect(screen.getByLabelText('Trò chuyện').props.accessibilityState).toEqual({ selected: false });
});

test('the tab bar leaves the screen while the keyboard is open', async () => {
  jest.useFakeTimers();
  captureKeyboard();
  await render(<SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[]} composerError={null} onClearComposerError={jest.fn()} conversationKey={0} onCommunity={jest.fn()} onMe={jest.fn()}/></SafeAreaProvider>);
  await enterAfterIntro();
  jest.useRealTimers();
  expect(screen.getByTestId('kael-tab-bar')).toBeTruthy();
  await act(async () => { keyboardEvent('keyboardWillShow'); });
  expect(screen.queryByTestId('kael-tab-bar')).toBeNull();
  await act(async () => { keyboardEvent('keyboardWillHide'); });
  expect(screen.getByTestId('kael-tab-bar')).toBeTruthy();
});

test('a Kael connection diagnosis is visible and announced by the composer', async () => {
  await renderHome(jest.fn(), 'Phiên Supabase Auth không hợp lệ. Vui lòng đăng nhập lại.');
  expect(screen.getByText('Phiên Supabase Auth không hợp lệ. Vui lòng đăng nhập lại.').props.accessibilityLiveRegion).toBe('polite');
});

function seatedBottomFor(footerHeight: number) {
  return footerHeight - horizonLayout.kaelCompanion.companionSeatOverlap;
}

test('the seated mascot is anchored to the footer, so a stale screen height after the keyboard closes cannot strand it over the text', async () => {
  await renderChat(history);
  await measureLayout(470, 130);
  const docked = StyleSheet.flatten(layoutOf('kael-companion').props.style);
  expect(docked.top).toBeUndefined();
  expect(docked.left).toBe(horizonLayout.kaelCompanion.companionLeft);
  expect(docked.transformOrigin).toBe('left bottom');
  expect(docked.bottom).toBeCloseTo(seatedBottomFor(130));
  await fireEvent(layoutOf('kael-home-layout'), 'layout', { nativeEvent: { layout: { height: 810 } } });
  expect(StyleSheet.flatten(layoutOf('kael-companion').props.style).bottom).toBeCloseTo(seatedBottomFor(130));
  await fireEvent(layoutOf('kael-footer-layout'), 'layout', { nativeEvent: { layout: { height: 190, y: 620 } } });
  expect(StyleSheet.flatten(layoutOf('kael-companion').props.style).bottom).toBeCloseTo(seatedBottomFor(190));
});

test('a Kael question appears after the last reply and its answer is sent back', async () => {
  const onAnswer = jest.fn();
  const question = { id: '77777777-7777-4777-8777-777777777777', prompt: 'Thợ nên đến khi nào?', options: ['Sáng mai', 'Chiều mai'], date: false };
  await render(<SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[{ id: 'a1', role: 'assistant', text: 'Bạn chọn giúp Kael nhé.', runId: 'r1' }]} question={question} onAnswer={onAnswer} composerError={null} onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>);
  expect(screen.getByText('Thợ nên đến khi nào?')).toBeTruthy();
  expect(screen.queryByText('Sắp ra mắt')).toBeNull();
  await fireEvent.press(screen.getByText('Chiều mai'));
  await fireEvent.press(screen.getByText('Trả lời'));
  expect(onAnswer).toHaveBeenCalledWith('Chiều mai');
});

test('skipping a Kael question tells Kael instead of leaving it unanswered', async () => {
  const onAnswer = jest.fn();
  const question = { id: '77777777-7777-4777-8777-777777777777', prompt: 'Vòi đang rỉ ở đâu?', options: ['Chân vòi'], date: false };
  await render(<SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[{ id: 'a1', role: 'assistant', text: 'Mình cần thêm một chi tiết.', runId: 'r1' }]} question={question} onAnswer={onAnswer} composerError={null} onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>);
  await fireEvent.press(screen.getByText('Bỏ qua'));
  expect(onAnswer).toHaveBeenCalledWith('Bỏ qua câu này.');
});

describe('the photo request box', () => {
  const request = { id: '77777777-7777-4777-8777-777777777777', taskId: 't1', prompt: 'Cho mình xem chỗ rỉ nhé', hint: 'Một ảnh toàn cảnh, một ảnh cận cảnh', max: 3 };
  const pick = (...names: string[]) => mockLibrary.mockResolvedValueOnce({ canceled: false, assets: names.map(name => ({ uri: `file:///${name}.jpg`, mimeType: 'image/jpeg', type: 'image' })) });
  const show = async (photoBox: Omit<PhotoBox, 'request'>, busy = false) => render(<SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[{ id: 'a1', role: 'assistant', text: 'Mình cần xem hiện trường.', runId: 'r1' }]} busy={busy} photoBox={{ request, ...photoBox }} composerError={null} onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>);

  test('uploads the chosen photos in order, then answers with all of them', async () => {
    const onUpload = jest.fn(async (image: { uri: string }) => `id-${image.uri}`);
    const onAnswer = jest.fn(async () => true);
    await show({ onUpload, onAnswer });
    expect(screen.getByText(request.prompt)).toBeTruthy();
    expect(screen.getByText('Kael phân tích ảnh. Thợ được mời xem được ảnh này.')).toBeTruthy();
    expect(screen.getByText('Gửi ảnh')).toBeDisabled();
    pick('one', 'two', 'three', 'four');
    await fireEvent.press(screen.getByText('Thư viện'));
    expect(mockLibrary).toHaveBeenLastCalledWith(expect.objectContaining({ selectionLimit: 3 }));
    expect(screen.queryByText('Thư viện')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Xóa ảnh 2'));
    await fireEvent.press(screen.getByText('Gửi ảnh'));
    expect(onAnswer).toHaveBeenCalledWith([{ mediaId: 'id-file:///one.jpg', uri: 'file:///one.jpg' }, { mediaId: 'id-file:///three.jpg', uri: 'file:///three.jpg' }]);
  });

  test('a photo that fails to upload says so and only that one is sent again', async () => {
    const onUpload = jest.fn(async (image: { uri: string }) => `id-${image.uri}`);
    const onAnswer = jest.fn(async () => true);
    await show({ onUpload, onAnswer });
    pick('one', 'two');
    await fireEvent.press(screen.getByText('Thư viện'));
    onUpload.mockResolvedValueOnce('id-one').mockRejectedValueOnce(new Error('offline'));
    await fireEvent.press(screen.getByText('Gửi ảnh'));
    expect(onAnswer).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Ảnh 1, đã tải lên')).toBeTruthy();
    expect(screen.getByLabelText('Ảnh 2, chưa tải được')).toBeTruthy();
    await fireEvent.press(screen.getByText('Gửi lại'));
    expect(onUpload.mock.calls.map(([image]) => image.uri)).toEqual(['file:///one.jpg', 'file:///two.jpg', 'file:///two.jpg']);
    expect(onAnswer).toHaveBeenCalledWith([{ mediaId: 'id-one', uri: 'file:///one.jpg' }, { mediaId: 'id-file:///two.jpg', uri: 'file:///two.jpg' }]);
  });

  test('a refused turn uploads every photo again because the server used the first copies', async () => {
    const onUpload = jest.fn(async () => 'id');
    const onAnswer = jest.fn(async () => false);
    await show({ onUpload, onAnswer });
    pick('one');
    await fireEvent.press(screen.getByText('Thư viện'));
    await fireEvent.press(screen.getByText('Gửi ảnh'));
    await fireEvent.press(screen.getByText('Gửi ảnh'));
    expect(onUpload).toHaveBeenCalledTimes(2);
    expect(onAnswer).toHaveBeenCalledTimes(2);
  });

  test('can be skipped, and waits while Kael is still replying', async () => {
    const onAnswer = jest.fn(async () => true);
    const view = await show({ onUpload: jest.fn(), onAnswer }, true);
    await fireEvent.press(screen.getByText('Bỏ qua'));
    expect(onAnswer).not.toHaveBeenCalled();
    await view.unmount();
    await show({ onUpload: jest.fn(), onAnswer });
    await fireEvent.press(screen.getByText('Bỏ qua'));
    expect(onAnswer).toHaveBeenCalledWith(null);
  });
});

test('an open request draft shows what is missing, fills the message box, and only asks for confirmation when complete', async () => {
  const onInput = jest.fn();
  const onAnswer = jest.fn();
  const draft = { id: 't1', title: 'Sửa vòi nước', kind: 'service_request', status: 'waiting_for_input' as const, version: 1, summary: 'Bản nháp còn thiếu: location' };
  const home = (task: typeof draft | (Omit<typeof draft, 'status'> & { status: 'running' })) => <SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="Gửi sớm nhé" onInput={onInput} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[{ id: 'a1', role: 'assistant', text: 'Mình đã ghi bản nháp.', sentAt: Date.now() - 86400000 * 1 }]} tasks={[task]} onAnswer={onAnswer} composerError={null} onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>;
  const view = await render(home(draft));
  expect(screen.getByText('Hôm qua')).toBeTruthy();
  expect(screen.getByText('Còn thiếu 1 mục')).toBeTruthy();
  expect(screen.getAllByText('Sửa vòi nước')).toHaveLength(1);
  expect(screen.queryByText('Tới bước xác nhận')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Bổ sung Địa điểm'));
  expect(onInput).toHaveBeenCalledWith('Gửi sớm nhé\nĐịa điểm: ');
  await view.rerender(home({ ...draft, status: 'running', summary: 'Bản nháp đã đủ thông tin, chưa gửi' }));
  expect(screen.getByText('Đủ thông tin, chưa gửi')).toBeTruthy();
  await fireEvent.press(screen.getByText('Tới bước xác nhận'));
  expect(onAnswer).toHaveBeenCalledWith('Đủ thông tin rồi, mở bước xác nhận gửi giúp tôi.');
});

test('the progress item appears only once the screen is given a progress and opens the real request steps', async () => {
  jest.useFakeTimers();
  const bare = await renderHome();
  await enterAfterIntro();
  await fireEvent.press(screen.getByLabelText('Tùy chọn cuộc trò chuyện'));
  expect(screen.queryByLabelText('Tiến độ')).toBeNull();
  await bare.unmount();
  const progress = progressForRequest({ title: 'Sửa vòi nước', status: 'Có báo giá mới', step: 1 });
  await render(<SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen requestProgress={progress} input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[]} composerError={null} onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>);
  await enterAfterIntro();
  jest.useRealTimers();
  await fireEvent.press(screen.getByLabelText('Tùy chọn cuộc trò chuyện'));
  await fireEvent.press(screen.getByLabelText('Tiến độ'));
  expect(await screen.findByText('Sửa vòi nước · Có báo giá mới')).toBeTruthy();
});

test('the options menu and the progress sheet dim the whole screen, the status bar included', async () => {
  jest.useFakeTimers();
  const statusBar = { ...initialMetrics, insets: { ...initialMetrics.insets, top: 59 } };
  const progress = progressForRequest({ title: 'Sửa vòi nước', status: 'Có báo giá mới', step: 1 });
  const onOptionsOpen = jest.fn();
  await render(<SafeAreaProvider initialMetrics={statusBar}><KaelHomeScreen onOptionsOpen={onOptionsOpen} requestProgress={progress} input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[]} composerError={null} onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>);
  await enterAfterIntro();
  jest.useRealTimers();
  const clipped = within(layoutOf('kael-home-layout'));
  await fireEvent.press(screen.getByLabelText('Tùy chọn cuộc trò chuyện'));
  expect(StyleSheet.flatten(layoutOf('conversation-menu-scrim').props.style)).toMatchObject({ top: -59, bottom: 0 });
  expect(clipped.queryByTestId('conversation-menu-scrim')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Tiến độ'));
  expect(StyleSheet.flatten((await screen.findByTestId('kael-progress-scrim', { includeHiddenElements: true })).props.style)).toMatchObject({ top: -59, bottom: 0 });
  expect(clipped.queryByTestId('kael-progress-scrim', { includeHiddenElements: true })).toBeNull();
  expect(onOptionsOpen).toHaveBeenLastCalledWith(true);
});

test('sharing an empty conversation says there is nothing to share', async () => {
  jest.useFakeTimers();
  await renderHome();
  await enterAfterIntro();
  jest.useRealTimers();
  await fireEvent.press(screen.getByLabelText('Tùy chọn cuộc trò chuyện'));
  await fireEvent.press(screen.getByLabelText('Chia sẻ'));
  expect(await screen.findByText('Chưa có gì để chia sẻ.')).toBeTruthy();
});

function layoutOf(id: string) {
  return screen.getByTestId(id);
}

async function measureLayout(rootHeight: number, footerHeight: number) {
  await fireEvent(layoutOf('kael-home-layout'), 'layout', { nativeEvent: { layout: { height: rootHeight } } });
  await fireEvent(layoutOf('kael-footer-layout'), 'layout', { nativeEvent: { layout: { height: footerHeight, y: rootHeight - footerHeight } } });
}

function renderChat(messages: { id: string; role: 'user' | 'assistant'; text: string }[]) {
  return render(<SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={messages} composerError={null} onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>);
}

const history = [
  { id: 'u1', role: 'user' as const, text: 'Vòi nước nhà tôi bị rỉ' },
  { id: 'a1', role: 'assistant' as const, text: 'Mình đã ghi nhận **vòi nước rỉ**.' },
];

function contentPaddingBottom(): number {
  const content = StyleSheet.flatten(screen.getByTestId('kael-conversation').props.contentContainerStyle);
  return Number(content.paddingBottom);
}

test('the conversation scrolls behind the composer and rests above the seated mascot', async () => {
  const stage = jest.spyOn(kaelStage, 'KaelStage');
  await renderChat(history);
  await measureLayout(800, 130);
  const metrics = horizonLayout.kaelCompanion;
  const mascotTop = 130 + metrics.companionSeatOverlap - metrics.companionWidth * metrics.plushAspectRatio;
  const layer = StyleSheet.flatten(layoutOf('kael-conversation-layer').props.style);
  expect(layer.bottom).toBe(0);
  expect(contentPaddingBottom()).toBeGreaterThanOrEqual(130 + (130 - mascotTop) - 1);
  expect(contentPaddingBottom()).toBeGreaterThanOrEqual(130 + metrics.historyDockGap + horizonLayout.glass.controlSize);
  const fade = StyleSheet.flatten(layoutOf('kael-edge-bottom').props.style);
  expect(fade.height).toBe(130 + metrics.edgeFade.bottom);
  expect(stage.mock.lastCall?.[0].hidden).toBe(false);
});

test('a keyboard that leaves too little reading room hides the mascot and question history instead of covering text', async () => {
  const stage = jest.spyOn(kaelStage, 'KaelStage');
  await renderChat(history);
  await measureLayout(330, 130);
  expect(stage.mock.lastCall?.[0].hidden).toBe(true);
  expect(screen.queryByTestId('kael-history-dock')).toBeNull();
  expect(contentPaddingBottom()).toBe(horizonLayout.kaelHomeScreen.chatContentPaddingBottom + 130);
  await measureLayout(800, 130);
  expect(stage.mock.lastCall?.[0].hidden).toBe(false);
  expect(within(layoutOf('kael-history-dock')).getByLabelText('Lịch sử câu hỏi')).toBeTruthy();
});

test('a notice during a conversation leaves room for the seated mascot and the question history button', async () => {
  await render(<SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={history} composerError="Kết nối bị gián đoạn" onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>);
  await measureLayout(800, 130);
  expect(layoutOf('kael-history-dock')).toBeTruthy();
  const slots: { left: number; right: number }[] = [];
  for (let node = screen.getByText('Kết nối bị gián đoạn').parent; node; node = node.parent) {
    const style = StyleSheet.flatten(node.props.style);
    if (style?.position === 'absolute' && typeof style.right === 'number') slots.push({ left: Number(style.left), right: style.right });
  }
  const { companionLeft, companionWidth, composerSideInset } = horizonLayout.kaelCompanion;
  expect(slots[0]?.right).toBeGreaterThanOrEqual(horizonLayout.glass.controlSize);
  expect(slots[0]?.left).toBeGreaterThanOrEqual(companionLeft + companionWidth - composerSideInset);
});

function scrollTo(offset: number, content: number, viewport: number) {
  return fireEvent(screen.getByTestId('kael-conversation'), 'scroll', { nativeEvent: { contentOffset: { x: 0, y: offset }, contentSize: { width: 390, height: content }, layoutMeasurement: { width: 390, height: viewport } } });
}

function flushFrame() {
  return act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
}

function resizeNow(viewport: number) {
  return fireEvent(screen.getByTestId('kael-conversation'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: viewport } } });
}

function growNow(content: number) {
  return fireEvent(screen.getByTestId('kael-conversation'), 'contentSizeChange', 390, content);
}

async function resize(viewport: number) {
  await resizeNow(viewport);
  await flushFrame();
}

async function grow(content: number) {
  await growNow(content);
  await flushFrame();
}

async function openAtBottom() {
  const scrollToEnd = jest.spyOn(ScrollView.prototype, 'scrollToEnd');
  await renderChat(history);
  await measureLayout(800, 130);
  await grow(2000);
  await resize(600);
  await scrollTo(1400, 2000, 600);
  scrollToEnd.mockClear();
  return scrollToEnd;
}

test('a reader at the end stays at the end when the keyboard shrinks the viewport, without animation', async () => {
  const scrollToEnd = await openAtBottom();
  await resize(300);
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
  expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
});

test('someone reading older messages is never pulled down by the keyboard, the composer or streaming', async () => {
  const scrollToEnd = await openAtBottom();
  await scrollTo(300, 2000, 600);
  await resize(300);
  await resize(600);
  await grow(2400);
  await measureLayout(800, 190);
  expect(scrollToEnd).not.toHaveBeenCalled();
});

const keyboardListeners = new Map<string, (() => void)[]>();

function captureKeyboard() {
  keyboardListeners.clear();
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, listener: () => void) => {
    keyboardListeners.set(event, [...(keyboardListeners.get(event) ?? []), listener]);
    return { remove: () => keyboardListeners.set(event, (keyboardListeners.get(event) ?? []).filter(item => item !== listener)) };
  }) as unknown as typeof Keyboard.addListener);
}

function keyboardEvent(event: string) {
  (keyboardListeners.get(event) ?? []).forEach(listener => listener());
}

test('streamed growth at the end scrolls without animation so commands never overlap', async () => {
  const scrollToEnd = await openAtBottom();
  await grow(2060);
  await grow(2120);
  expect(scrollToEnd.mock.calls.every(call => (call[0] as { animated: boolean }).animated === false)).toBe(true);
  expect(scrollToEnd).toHaveBeenCalledTimes(2);
});

test('a follower is pinned at most once per frame while the keyboard moves and settles without a jump', async () => {
  captureKeyboard();
  const scrollToEnd = await openAtBottom();
  await act(async () => { keyboardEvent('keyboardWillShow'); });
  await act(async () => { for (const height of [520, 400, 300]) fireEvent(screen.getByTestId('kael-conversation'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } }); });
  await flushFrame();
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
  expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
  await act(async () => { keyboardEvent('keyboardDidShow'); });
  await flushFrame();
  expect(scrollToEnd.mock.calls.every(call => (call[0] as { animated: boolean }).animated === false)).toBe(true);
  expect(scrollToEnd.mock.calls.length).toBeLessThanOrEqual(2);
});

test('a burst of streamed chunks inside one frame becomes a single scroll command', async () => {
  const scrollToEnd = await openAtBottom();
  await act(async () => { for (let step = 1; step <= 10; step++) fireEvent(screen.getByTestId('kael-conversation'), 'contentSizeChange', 390, 2000 + step * 20); });
  await flushFrame();
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
  expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
});

test('touching the list cancels a scroll that was queued for the next frame', async () => {
  const scrollToEnd = await openAtBottom();
  await act(async () => {
    fireEvent(screen.getByTestId('kael-conversation'), 'contentSizeChange', 390, 2100);
    fireEvent(screen.getByTestId('kael-conversation'), 'scrollBeginDrag');
  });
  await flushFrame();
  expect(scrollToEnd).not.toHaveBeenCalled();
});

test('a keyboard transition whose end event never arrives is settled by the watchdog', async () => {
  captureKeyboard();
  const scrollToEnd = await openAtBottom();
  await act(async () => { keyboardEvent('keyboardWillShow'); });
  await resize(300);
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, horizonLayout.kaelCompanion.keyboardSettleTimeout + 100)); });
  await flushFrame();
  expect(scrollToEnd).toHaveBeenCalledTimes(2);
});

test('a frame change of the keyboard is treated as a transition and settles on its end event', async () => {
  captureKeyboard();
  const scrollToEnd = await openAtBottom();
  await scrollTo(300, 2000, 600);
  await fireEvent(screen.getByTestId('kael-conversation'), 'scrollBeginDrag');
  await act(async () => { keyboardEvent('keyboardWillChangeFrame'); });
  await resize(500);
  await act(async () => { keyboardEvent('keyboardDidChangeFrame'); });
  await flushFrame();
  expect(scrollToEnd).not.toHaveBeenCalled();
});

test('streaming that starts right after a send waits for the animated scroll instead of cutting it short', async () => {
  const scrollToEnd = jest.spyOn(ScrollView.prototype, 'scrollToEnd');
  const screenFor = (messages: { id: string; role: 'user' | 'assistant'; text: string }[]) => <SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={messages} composerError={null} onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>;
  const view = await render(screenFor([]));
  await measureLayout(800, 130);
  await grow(2000);
  await resize(600);
  await scrollTo(1400, 2000, 600);
  await view.rerender(screenFor([{ id: 'u1', role: 'user', text: 'xin chào' }]));
  scrollToEnd.mockClear();
  await grow(2100);
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
  expect(scrollToEnd).toHaveBeenLastCalledWith({ animated: true });
  await grow(2160);
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, horizonLayout.kaelCompanion.sendScrollHold + 50)); });
  await flushFrame();
  expect(scrollToEnd).toHaveBeenCalledTimes(2);
  expect(scrollToEnd).toHaveBeenLastCalledWith({ animated: false });
});

test('switching session scrolls the next one to the end even at exactly the same height, and again once a different height is measured', async () => {
  const scrollToEnd = jest.spyOn(ScrollView.prototype, 'scrollToEnd');
  const screenFor = (key: number) => <SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={history} composerError={null} onClearComposerError={jest.fn()} conversationKey={key}/></SafeAreaProvider>;
  const view = await render(screenFor(0));
  await measureLayout(800, 130);
  await grow(2000);
  await resize(600);
  await scrollTo(300, 2000, 600);
  await fireEvent(screen.getByTestId('kael-conversation'), 'scrollBeginDrag');
  scrollToEnd.mockClear();
  await view.rerender(screenFor(1));
  await flushFrame();
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
  expect(scrollToEnd).toHaveBeenLastCalledWith({ animated: false });
  await grow(900);
  expect(scrollToEnd).toHaveBeenCalledTimes(2);
  expect(scrollToEnd).toHaveBeenLastCalledWith({ animated: false });
});

test('on a phone with a home indicator the tab bar sits just above it and the keyboard restores the footer inset', async () => {
  captureKeyboard();
  const homeIndicator = { ...initialMetrics, insets: { ...initialMetrics.insets, bottom: 34 } };
  await render(<SafeAreaProvider initialMetrics={homeIndicator}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={history} composerError={null} onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>);
  const footer = () => StyleSheet.flatten(layoutOf('kael-footer-layout').props.style);
  const tabBarInset = horizonLayout.kaelTabBar.gapBottom + horizonLayout.kaelTabBar.padding;
  expect(footer().paddingBottom).toBe(34 - tabBarInset);
  await act(async () => { keyboardEvent(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'); });
  expect(footer().paddingBottom).toBe(horizonLayout.kaelCompanion.footerBottomInset);
  await act(async () => { keyboardEvent(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'); });
  expect(footer().paddingBottom).toBe(34 - tabBarInset);
});

const pendingApproval = { id: 'a1', task_id: 't1', tool: 'service_request_submit', summary: 'Gửi yêu cầu', details: {}, fingerprint: 'a'.repeat(64), kind: 'confirm' as const, expires_at: null };

test('the next-message hint fills the message box only while nothing is waiting', async () => {
  const homeWith = (state: object) => <SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[]} conversationKey={0} composerError={null} onClearComposerError={jest.fn()} suggestion="Tìm thợ sửa giúp tôi" {...state}/></SafeAreaProvider>;
  const prompt = () => screen.getByTestId('composer-placeholder', { includeHiddenElements: true }).props.children;
  const view = await render(homeWith({}));
  expect(prompt()).toBe('Tìm thợ sửa giúp tôi');
  await view.rerender(homeWith({ busy: true }));
  expect(prompt()).toBe('Bạn cần hỗ trợ việc gì?');
  await view.rerender(homeWith({ question: { id: 'q1', prompt: 'Khi nào?', options: ['Hôm nay'], date: false } }));
  expect(prompt()).toBe('Bạn cần hỗ trợ việc gì?');
  await view.rerender(homeWith({ approvals: [pendingApproval] }));
  expect(prompt()).toBe('Bạn cần hỗ trợ việc gì?');
  await view.rerender(homeWith({ approvals: [{ ...pendingApproval, kind: 'reconcile' as const }] }));
  expect(prompt()).toBe('Bạn cần hỗ trợ việc gì?');
});

test('a failed reply explains itself once in the conversation and its button recovers the turn', async () => {
  const onRecover = jest.fn();
  const homeWith = (busy: boolean) => <SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[{ id: 'u1', role: 'user', text: 'Vòi bị rỉ' }, { id: 'a1', role: 'assistant', text: 'Vòi rỉ ở', incomplete: true }]} composerError={null} onClearComposerError={jest.fn()} conversationKey={0} busy={busy} failure={{ message: 'Câu trả lời chưa đầy đủ.', recovery: 'retry' }} onRecover={onRecover}/></SafeAreaProvider>;
  const view = await render(homeWith(false));
  expect(within(screen.getByTestId('kael-conversation')).getByText('Câu trả lời chưa đầy đủ.')).toBeTruthy();
  expect(screen.queryByText('Phản hồi chưa hoàn tất')).toBeNull();
  await fireEvent.press(screen.getByText('Thử lại'));
  expect(onRecover).toHaveBeenCalledTimes(1);
  await view.rerender(homeWith(true));
  expect(screen.queryByTestId('kael-failure-note')).toBeNull();
});

test('the opening waits for the account before it moves on, and a tap moves on at once', async () => {
  jest.useFakeTimers();
  const home = (settling: boolean) => <SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen settling={settling} input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[]} composerError={null} onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>;
  const inChat = () => screen.queryByLabelText('Tùy chọn cuộc trò chuyện') !== null;
  const view = await render(home(true));
  await measureLayout(470, 130);
  await act(async () => { jest.advanceTimersByTime(8000); });
  expect(inChat()).toBe(false);
  await view.rerender(home(false));
  await act(async () => { jest.advanceTimersByTime(0); });
  expect(inChat()).toBe(true);
  await view.unmount();
  kaelIntroSession.reset();
  await render(home(false));
  await measureLayout(470, 130);
  expect(inChat()).toBe(false);
  await fireEvent.press(screen.getByLabelText('Vào trò chuyện với Kael'));
  expect(inChat()).toBe(true);
  jest.useRealTimers();
});

test('a slow 3D Kael gives the flat picture its full greeting before the opening moves on', async () => {
  jest.useFakeTimers();
  jest.spyOn(kaelKit, 'canShowKael3d').mockReturnValue(true);
  jest.spyOn(kaelKit, 'loadKaelKit').mockReturnValue(new Promise(() => undefined));
  const inChat = () => screen.queryByLabelText('Tùy chọn cuộc trò chuyện') !== null;
  const wait = (milliseconds: number) => act(async () => { jest.advanceTimersByTime(milliseconds); });
  await renderHome();
  await measureLayout(470, 130);
  await wait(horizonLayout.kaelIntro.pictureAfter);
  expect(inChat()).toBe(false);
  await wait(horizonLayout.kaelCompanion.introAutoEnterDelay - 100);
  expect(inChat()).toBe(false);
  await wait(200);
  expect(inChat()).toBe(true);
  jest.useRealTimers();
});
