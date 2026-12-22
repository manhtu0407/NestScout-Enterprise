import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KaelHomeScreen } from './kael-home-screen';
import { kaelIntroSession } from './kael-intro-session';
import { kaelReplySession } from './kael-reply-pace';
import type { KaelChatMessage } from './use-kael-conversation';
import type { KaelQuestion } from '@/features/shared';

const initialMetrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } };

type Handlers = { onRate: jest.Mock; onRegenerate: jest.Mock; onAnswer: jest.Mock };

const handlers = (): Handlers => ({ onRate: jest.fn().mockResolvedValue(true), onRegenerate: jest.fn(), onAnswer: jest.fn() });

const conversation = (prefix: string): KaelChatMessage[] => [
  { id: `${prefix}-u1`, role: 'user', text: `Câu hỏi ${prefix}`, sentAt: 1 },
  { id: `${prefix}-a1`, role: 'assistant', text: `Trả lời ${prefix}`, runId: `${prefix}-run` },
];

const screenFor = (messages: KaelChatMessage[], callbacks: Handlers, options: { busy?: boolean; conversationKey?: number; question?: KaelQuestion | null } = {}) => <SafeAreaProvider initialMetrics={initialMetrics}>
  <KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={messages} busy={options.busy ?? false} composerError={null} onClearComposerError={jest.fn()} conversationKey={options.conversationKey ?? 0} question={options.question ?? null} {...callbacks}/>
</SafeAreaProvider>;

beforeEach(() => { kaelIntroSession.reset(); kaelIntroSession.markPlayed(); kaelReplySession.reset(); });

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('after the parent passes new callbacks, a press reaches the newest ones and never the replaced ones', async () => {
  const first = handlers();
  const view = await render(screenFor(conversation('x'), first));
  const second = handlers();
  await view.rerender(screenFor(conversation('x'), second));
  await fireEvent.press(screen.getByLabelText('Tạo lại câu trả lời'));
  await fireEvent.press(screen.getByLabelText('Câu trả lời tốt'));
  expect(first.onRegenerate).not.toHaveBeenCalled();
  expect(first.onRate).not.toHaveBeenCalled();
  expect(second.onRegenerate).toHaveBeenCalledTimes(1);
  expect(second.onRegenerate.mock.calls[0]?.[0]).toMatchObject({ id: 'x-a1' });
  expect(second.onRate).toHaveBeenCalledWith(expect.objectContaining({ id: 'x-a1' }), 'up', null);
});

test('after switching to another conversation a press carries the new conversation message and the new callbacks', async () => {
  const before = handlers();
  const view = await render(screenFor(conversation('old'), before, { conversationKey: 0 }));
  const after = handlers();
  await view.rerender(screenFor(conversation('new'), after, { conversationKey: 1 }));
  await fireEvent.press(screen.getByLabelText('Tạo lại câu trả lời'));
  await fireEvent.press(screen.getByLabelText('Câu trả lời chưa tốt'));
  expect(before.onRegenerate).not.toHaveBeenCalled();
  expect(before.onRate).not.toHaveBeenCalled();
  expect(after.onRegenerate).toHaveBeenCalledTimes(1);
  expect(after.onRegenerate.mock.calls[0]?.[0]).toMatchObject({ id: 'new-a1', text: 'Trả lời new' });
  expect(screen.queryByText('Trả lời old')).toBeNull();
});

test('regenerate is offered only on the last reply and disappears while a reply is running', async () => {
  const callbacks = handlers();
  const messages: KaelChatMessage[] = [...conversation('p'), { id: 'p-u2', role: 'user', text: 'Hỏi tiếp', sentAt: 2 }, { id: 'p-a2', role: 'assistant', text: 'Đáp tiếp', runId: 'p-run2' }];
  const view = await render(screenFor(messages, callbacks));
  expect(screen.getAllByLabelText('Tạo lại câu trả lời')).toHaveLength(1);
  await view.rerender(screenFor(messages, callbacks, { busy: true }));
  expect(screen.queryByLabelText('Tạo lại câu trả lời')).toBeNull();
  await view.rerender(screenFor(messages, callbacks, { busy: false }));
  await fireEvent.press(screen.getByLabelText('Tạo lại câu trả lời'));
  expect(callbacks.onRegenerate).toHaveBeenCalledTimes(1);
  expect(callbacks.onRegenerate.mock.calls[0]?.[0]).toMatchObject({ id: 'p-a2' });
});

test('only the newest reply carries the small Kael, while earlier replies keep their actions', async () => {
  const earlier: KaelChatMessage[] = [...conversation('m'), { id: 'm-u2', role: 'user', text: 'Hỏi tiếp', sentAt: 2 }, { id: 'm-a2', role: 'assistant', text: 'Đang dở', runId: 'm-run2', incomplete: true }];
  await render(screenFor([...earlier, { id: 'm-u3', role: 'user', text: 'Hỏi nữa', sentAt: 3 }, { id: 'm-a3', role: 'assistant', text: 'Đáp cuối', runId: 'm-run3' }], handlers()));
  expect(shownFaces()).toEqual(['kael-face-smile']);
  expect(screen.getAllByLabelText('Sao chép')).toHaveLength(2);
});

test('a callback that is removed while a row stays mounted removes the control instead of calling the old callback', async () => {
  const callbacks = handlers();
  const view = await render(screenFor(conversation('q'), callbacks));
  expect(screen.getByLabelText('Câu trả lời tốt')).toBeTruthy();
  await view.rerender(screenFor(conversation('q'), { onRate: undefined, onRegenerate: undefined, onAnswer: undefined } as unknown as Handlers));
  expect(screen.queryByLabelText('Câu trả lời tốt')).toBeNull();
  expect(screen.queryByLabelText('Tạo lại câu trả lời')).toBeNull();
  expect(callbacks.onRate).not.toHaveBeenCalled();
});

test('presses on either side of a callback replacement each reach the callback that was current at that moment', async () => {
  const first = handlers();
  const view = await render(screenFor(conversation('r'), first));
  await fireEvent.press(screen.getByLabelText('Câu trả lời tốt'));
  const second = handlers();
  await view.rerender(screenFor(conversation('r'), second));
  await fireEvent.press(screen.getByLabelText('Câu trả lời chưa tốt'));
  expect(first.onRate).toHaveBeenCalledTimes(1);
  expect(first.onRate).toHaveBeenCalledWith(expect.objectContaining({ id: 'r-a1' }), 'up', null);
  expect(second.onRate).toHaveBeenCalledTimes(1);
  expect(second.onRate.mock.calls[0]?.[1]).toBe('down');
});

const now = 1_800_000_000_000;
const actionLabels = ['Sao chép', 'Tạo lại câu trả lời', 'Câu trả lời tốt', 'Câu trả lời chưa tốt', 'Đọc to', 'Chọn đoạn để hỏi tiếp'];
const longReply = 'Bạn khóa van nước **dưới bồn** trước nhé. Sau đó lau khô chỗ rỉ rồi chụp ảnh gửi mình.';

const live = (text = longReply, change: Partial<KaelChatMessage> = {}): KaelChatMessage[] => [
  { id: 'live-u', role: 'user', text: 'Ống nước bị rỉ', sentAt: now },
  { id: 'live-a', role: 'assistant', text, runId: 'live-run', arrivedAt: now, ...change },
];

function startClock() {
  jest.useFakeTimers({ now });
  const speech = { speak: jest.fn(), cancel: jest.fn() };
  Object.assign(globalThis, { speechSynthesis: speech, SpeechSynthesisUtterance: function Utterance() { return {}; } });
}

const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const waitingText = () => screen.queryAllByText(/\S/).filter(node => StyleSheet.flatten(node.props.style)?.color === 'transparent');

function expectRevealing() {
  expect(screen.getByTestId('kael-face-think', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByLabelText('Sao chép')).toBeNull();
}

const shownFaces = () => screen.queryAllByTestId(/^kael-face-/, { includeHiddenElements: true }).map(face => String(face.props.testID));

function expectSettled(faces = ['kael-face-smile']) {
  expect(shownFaces()).toEqual(faces);
  expect(waitingText()).toHaveLength(0);
}

test('a new reply keeps every word while it is revealed, then shows all connected actions in order beside the small Kael', async () => {
  startClock();
  const question = { id: 'q1', prompt: 'Bạn cần thợ khi nào?', options: ['Sáng mai'], date: false };
  await render(screenFor(live(), handlers(), { question }));
  await pass(2000);
  expectRevealing();
  expect(screen.queryByText('Bạn cần thợ khi nào?')).toBeNull();
  expect(waitingText().length).toBeGreaterThan(0);
  expect(within(screen.getByTestId('kael-reply-text')).getByText(longReply.replaceAll('**', ''))).toBeTruthy();
  await pass(8000);
  expectSettled();
  expect(screen.getByText('Bạn cần thợ khi nào?')).toBeTruthy();
  const shown = screen.getAllByRole('button').map(button => String(button.props.accessibilityLabel)).filter(label => actionLabels.includes(label));
  expect(shown).toEqual(actionLabels.filter(label => label !== 'Đọc to' || shown.includes(label)));
  expect(shown.length).toBeGreaterThanOrEqual(5);
});

test('a touch on the reply shows it in full and it does not replay after the screen is opened again', async () => {
  startClock();
  const view = await render(screenFor(live(), handlers()));
  await pass(1500);
  expectRevealing();
  await fireEvent(screen.getByTestId('kael-reply-text'), 'responderRelease');
  expectSettled();
  await view.unmount();
  await render(screenFor(live(), handlers()));
  expectSettled();
});

test.each([
  ['a newer message is sent', [...live(), { id: 'next-u', role: 'user' as const, text: 'Còn gì nữa không?', sentAt: now + 1500 }], []],
  ['the reply is cut short', live(longReply, { incomplete: true }), ['kael-face-sad']],
  ['the final text differs from what was streamed', live('Mình đổi lại câu trả lời này.'), ['kael-face-smile']],
])('the whole reply appears at once when %s', async (_reason, next, faces) => {
  startClock();
  const view = await render(screenFor(live(), handlers()));
  await pass(1500);
  expectRevealing();
  await view.rerender(screenFor(next, handlers()));
  expectSettled(faces);
});

test('time spent in the background counts, so a returning reader sees the finished reply', async () => {
  startClock();
  await render(screenFor(live(), handlers()));
  await pass(1400);
  expectRevealing();
  jest.setSystemTime(now + 60_000);
  await pass(500);
  expectSettled();
});

test('Reduce Motion shows a new reply at once', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  await render(screenFor(live('Chào bạn.', { arrivedAt: Date.now() }), handlers()));
  await act(async () => { await Promise.resolve(); });
  expectSettled();
});

test('the fixed electrical safety reply matches the server text and never waits', async () => {
  const contract = readFileSync(path.resolve(__dirname, '../../../../../services/kael-core/durable/src/domain_contract.rs'), 'utf8');
  const reply = /pub const OUTLET_HAZARD_REPLY: &str = "([^"]+)";/.exec(contract)?.[1];
  expect(reply).toBeDefined();
  startClock();
  await render(screenFor(live(reply), handlers()));
  expectSettled(['kael-face-alert']);
  expect(screen.getByRole('header', { name: 'Hãy tránh xa ổ cắm và cảnh báo người xung quanh.' })).toBeTruthy();
  expect(screen.getByLabelText('Sao chép')).toBeTruthy();
});

test('an unfinished last reply can be retried, but a decision is never sent again', async () => {
  const callbacks = handlers();
  const cut = live('Mình đang kiểm tra', { incomplete: true });
  const view = await render(screenFor(cut, callbacks));
  await fireEvent.press(screen.getByRole('button', { name: 'Thử lại' }));
  expect(callbacks.onRegenerate).toHaveBeenCalledTimes(1);
  await view.rerender(screenFor([{ ...cut[0]!, text: 'Xác nhận: Gửi yêu cầu' }, cut[1]!], callbacks));
  expect(screen.queryByRole('button', { name: 'Thử lại' })).toBeNull();
});
