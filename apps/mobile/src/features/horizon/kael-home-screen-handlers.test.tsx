import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KaelHomeScreen } from './kael-home-screen';
import { kaelIntroSession } from './kael-intro-session';
import type { KaelChatMessage } from './use-kael-conversation';

const initialMetrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } };

type Handlers = { onRate: jest.Mock; onRegenerate: jest.Mock; onAnswer: jest.Mock };

const handlers = (): Handlers => ({ onRate: jest.fn().mockResolvedValue(true), onRegenerate: jest.fn(), onAnswer: jest.fn() });

const conversation = (prefix: string): KaelChatMessage[] => [
  { id: `${prefix}-u1`, role: 'user', text: `Câu hỏi ${prefix}`, sentAt: 1 },
  { id: `${prefix}-a1`, role: 'assistant', text: `Trả lời ${prefix}`, runId: `${prefix}-run` },
];

const screenFor = (messages: KaelChatMessage[], callbacks: Handlers, options: { busy?: boolean; conversationKey?: number } = {}) => <SafeAreaProvider initialMetrics={initialMetrics}>
  <KaelHomeScreen input="" onInput={jest.fn()} onSubmit={jest.fn()} onMenu={jest.fn()} onNew={jest.fn()} messages={messages} busy={options.busy ?? false} composerError={null} onClearComposerError={jest.fn()} conversationKey={options.conversationKey ?? 0} {...callbacks}/>
</SafeAreaProvider>;

beforeEach(() => { kaelIntroSession.reset(); kaelIntroSession.markPlayed(); });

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
