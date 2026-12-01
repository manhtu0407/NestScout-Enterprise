import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Keyboard, Platform, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KaelHomeScreen } from './kael-home-screen';
import { kaelIntroSession } from './kael-intro-session';
import { progressForRequest } from './kael-progress';
import * as kaelStage from './kael-stage';
import * as conversationMenu from './conversation-menu';
import { horizonLayout } from '@/theme/layout';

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
});

test('the introduction moves into the conversation layout after its delay', async () => {
  jest.useFakeTimers();
  await renderHome();
  expect(screen.queryByLabelText('Mở menu')).toBeNull();
  await enterAfterIntro();
  jest.useRealTimers();
  expect(screen.getByLabelText('Mở menu')).toBeTruthy();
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

test('the mascot receives the measured footer and screen heights', async () => {
  const stage = jest.spyOn(kaelStage, 'KaelStage');
  await renderHome();
  await measureLayout(613, 78);
  expect(stage.mock.lastCall?.[0].seatHeight).toBe(78);
  expect(stage.mock.lastCall?.[0].stageHeight).toBe(613);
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

test('the progress item appears once the screen is given a progress and opens the real request steps', async () => {
  jest.useFakeTimers();
  const progress = progressForRequest({ title: 'Sửa vòi nước', status: 'Có báo giá mới', step: 1 });
  await render(<SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen requestProgress={progress} input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[]} composerError={null} onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>);
  await enterAfterIntro();
  jest.useRealTimers();
  await fireEvent.press(screen.getByLabelText('Tùy chọn cuộc trò chuyện'));
  await fireEvent.press(screen.getByLabelText('Tiến độ'));
  expect(await screen.findByText('Sửa vòi nước · Có báo giá mới')).toBeTruthy();
});

test('every item in the conversation menu has its own icon, so Kael memory no longer looks like progress', async () => {
  jest.useFakeTimers();
  const menu = jest.spyOn(conversationMenu, 'ConversationMenu');
  const progress = progressForRequest({ title: 'Sửa vòi nước', status: 'Có báo giá mới', step: 1 });
  await render(<SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen requestProgress={progress} onMemory={jest.fn()} input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[]} composerError={null} onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>);
  await enterAfterIntro();
  jest.useRealTimers();
  await fireEvent.press(screen.getByLabelText('Tùy chọn cuộc trò chuyện'));
  const items = menu.mock.lastCall?.[0].items ?? [];
  expect(items.map(item => item.id)).toEqual(expect.arrayContaining(['timeline', 'memory']));
  const icons = items.map(item => item.icon);
  expect(new Set(icons).size).toBe(icons.length);
  expect(items.find(item => item.id === 'memory')?.icon).toBe('memory');
});

test('without a progress source the menu has no progress item', async () => {
  jest.useFakeTimers();
  await renderHome();
  await enterAfterIntro();
  jest.useRealTimers();
  await fireEvent.press(screen.getByLabelText('Tùy chọn cuộc trò chuyện'));
  expect(screen.queryByLabelText('Tiến độ')).toBeNull();
});

test('sharing an empty conversation says there is nothing to share', async () => {
  jest.useFakeTimers();
  await renderHome();
  await enterAfterIntro();
  jest.useRealTimers();
  await fireEvent.press(screen.getByLabelText('Tùy chọn cuộc trò chuyện'));
  await fireEvent.press(screen.getByLabelText('Chia sẻ'));
  expect(await screen.findByText('Chưa có nội dung để chia sẻ.')).toBeTruthy();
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

test('the conversation scrolls behind the floating header and starts clear of it', async () => {
  await renderChat(history);
  await measureLayout(800, 130);
  const viewport = StyleSheet.flatten(layoutOf('kael-conversation-viewport').props.style);
  expect(viewport.top).toBe(0);
  const header = StyleSheet.flatten(layoutOf('kael-conversation-header-space').props.style);
  expect(JSON.stringify(header.height)).toContain(String(horizonLayout.kaelCompanion.navHeight - horizonLayout.kaelCompanion.chatGap));
  expect(screen.getByTestId('kael-edge-top')).toBeTruthy();
});

test('the conversation scrolls behind the mascot and composer, resting above the seated mascot', async () => {
  const stage = jest.spyOn(kaelStage, 'KaelStage');
  await renderChat(history);
  await measureLayout(800, 130);
  const metrics = horizonLayout.kaelCompanion;
  const mascotTop = 130 + metrics.companionSeatOverlap - metrics.companionWidth * metrics.plushAspectRatio;
  const layer = StyleSheet.flatten(layoutOf('kael-conversation-layer').props.style);
  expect(layer.bottom).toBe(0);
  expect(contentPaddingBottom()).toBeGreaterThanOrEqual(130 + (130 - mascotTop) - 1);
  const fade = StyleSheet.flatten(layoutOf('kael-edge-bottom').props.style);
  expect(fade.height).toBe(130 + metrics.edgeFade.bottom);
  expect(stage.mock.lastCall?.[0].hidden).toBe(false);
});

test('question history floats just above the composer on the right, opposite the mascot', async () => {
  await renderChat(history);
  await measureLayout(800, 130);
  const dock = StyleSheet.flatten(layoutOf('kael-history-dock').props.style);
  expect(dock.bottom).toBe(130 + horizonLayout.kaelCompanion.historyDockGap);
  expect(dock.right).toBeGreaterThan(0);
  expect(within(layoutOf('kael-history-dock')).getByLabelText('Lịch sử câu hỏi')).toBeTruthy();
  expect(within(layoutOf('kael-footer-layout')).queryByLabelText('Lịch sử câu hỏi')).toBeNull();
});

test('question history is not shown when there is nothing to recall', async () => {
  await renderChat([]);
  await measureLayout(800, 130);
  expect(screen.queryByTestId('kael-history-dock')).toBeNull();
});

test('question history steps aside with the mascot when the keyboard leaves too little room', async () => {
  await renderChat(history);
  await measureLayout(330, 130);
  expect(screen.queryByTestId('kael-history-dock')).toBeNull();
});

test('a keyboard that leaves too little reading room hides the mascot instead of covering text', async () => {
  const stage = jest.spyOn(kaelStage, 'KaelStage');
  await renderChat(history);
  await measureLayout(330, 130);
  expect(stage.mock.lastCall?.[0].hidden).toBe(true);
  expect(contentPaddingBottom()).toBe(horizonLayout.kaelHomeScreen.chatContentPaddingBottom + 130);
  await measureLayout(800, 130);
  expect(stage.mock.lastCall?.[0].hidden).toBe(false);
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

test('a reader at the end follows a growing streamed reply', async () => {
  const scrollToEnd = await openAtBottom();
  await grow(2060);
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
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

test('after scrolling away and back to the end the conversation follows again', async () => {
  const scrollToEnd = await openAtBottom();
  await scrollTo(300, 2000, 600);
  await resize(300);
  expect(scrollToEnd).not.toHaveBeenCalled();
  await scrollTo(1700, 2000, 300);
  await grow(2050);
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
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

test('a reader is left in place when the keyboard opens and closes', async () => {
  captureKeyboard();
  const scrollToEnd = await openAtBottom();
  await scrollTo(300, 2000, 600);
  await fireEvent(screen.getByTestId('kael-conversation'), 'scrollBeginDrag');
  await act(async () => { keyboardEvent('keyboardWillShow'); });
  await resize(300);
  await act(async () => { keyboardEvent('keyboardDidShow'); });
  await act(async () => { keyboardEvent('keyboardWillHide'); });
  await resize(600);
  await act(async () => { keyboardEvent('keyboardDidHide'); });
  expect(scrollToEnd).not.toHaveBeenCalled();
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

test('switching to a session of exactly the same height still scrolls it to the end', async () => {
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
});

test('switching to a session of a different height scrolls again once it is measured', async () => {
  const scrollToEnd = jest.spyOn(ScrollView.prototype, 'scrollToEnd');
  const screenFor = (key: number) => <SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={history} composerError={null} onClearComposerError={jest.fn()} conversationKey={key}/></SafeAreaProvider>;
  const view = await render(screenFor(0));
  await measureLayout(800, 130);
  await grow(2000);
  await resize(600);
  await scrollTo(300, 2000, 600);
  await fireEvent(screen.getByTestId('kael-conversation'), 'scrollBeginDrag');
  await view.rerender(screenFor(1));
  await flushFrame();
  scrollToEnd.mockClear();
  await grow(900);
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
  expect(scrollToEnd).toHaveBeenLastCalledWith({ animated: false });
});

test('on a phone with a home indicator the composer sits just above it and only the read-only notice shares that strip', async () => {
  captureKeyboard();
  const homeIndicator = { ...initialMetrics, insets: { ...initialMetrics.insets, bottom: 34 } };
  await render(<SafeAreaProvider initialMetrics={homeIndicator}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={history} composerError={null} onClearComposerError={jest.fn()} conversationKey={0}/></SafeAreaProvider>);
  const footer = () => StyleSheet.flatten(layoutOf('kael-footer-layout').props.style);
  const notice = horizonLayout.kaelCompanion.disclaimerTop + horizonLayout.kaelHomeScreen.disclaimerLineHeight;
  expect(footer().paddingBottom).toBe(34 - notice);
  await act(async () => { keyboardEvent(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'); });
  expect(footer().paddingBottom).toBe(horizonLayout.kaelCompanion.footerBottomInset);
  await act(async () => { keyboardEvent(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'); });
  expect(footer().paddingBottom).toBe(34 - notice);
});

test('without a home indicator the composer keeps its small bottom margin', async () => {
  await renderChat(history);
  expect(StyleSheet.flatten(layoutOf('kael-footer-layout').props.style).paddingBottom).toBe(horizonLayout.kaelCompanion.footerBottomInset);
});

const pendingApproval = { id: 'a1', task_id: 't1', tool: 'service_request_submit', summary: 'Gửi yêu cầu', details: {}, fingerprint: 'a'.repeat(64), kind: 'confirm' as const, expires_at: null };

test.each([
  ['nothing is waiting', {}, 'Tìm thợ sửa giúp tôi'],
  ['Kael is replying', { busy: true }, 'Bạn cần hỗ trợ việc gì?'],
  ['a question is waiting', { question: { id: 'q1', prompt: 'Khi nào?', options: ['Hôm nay'], date: false } }, 'Bạn cần hỗ trợ việc gì?'],
  ['a confirmation is waiting', { approvals: [pendingApproval] }, 'Bạn cần hỗ trợ việc gì?'],
  ['an account check is waiting', { approvals: [{ ...pendingApproval, kind: 'reconcile' as const }] }, 'Bạn cần hỗ trợ việc gì?'],
])('the message box prompt while %s', async (_label, state, prompt) => {
  await render(<SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={[]} conversationKey={0} composerError={null} onClearComposerError={jest.fn()} suggestion="Tìm thợ sửa giúp tôi" {...state}/></SafeAreaProvider>);
  expect(screen.getByTestId('composer-placeholder', { includeHiddenElements: true }).props.children).toBe(prompt);
});
