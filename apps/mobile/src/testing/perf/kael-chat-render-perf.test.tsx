import { act, render } from '@testing-library/react-native';
import { Profiler, useEffect, useState } from 'react';
import type { ProfilerOnRenderCallback } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KaelHomeScreen } from '@/features/horizon/kael-home-screen';
import { kaelIntroSession } from '@/features/horizon/kael-intro-session';
import type { KaelChatMessage } from '@/features/horizon/use-kael-conversation';
import { perfCounters, perfReportingEnabled, resetPerfCounters, writePerfResult } from './perf-report';

jest.mock('@/features/horizon/cited-reply', () => {
  const actual = jest.requireActual('@/features/horizon/cited-reply');
  const { perfCounters: counters } = jest.requireActual('./perf-report');
  return { ...actual, CitedReply: (props: unknown) => { counters.citedReply += 1; return actual.CitedReply(props); } };
});
jest.mock('@/features/horizon/chat-message', () => {
  const actual = jest.requireActual('@/features/horizon/chat-message');
  const { perfCounters: counters } = jest.requireActual('./perf-report');
  return { ...actual, ChatMessage: (props: unknown) => { counters.userMessage += 1; return actual.ChatMessage(props); } };
});
jest.mock('@/features/horizon/message-actions', () => {
  const actual = jest.requireActual('@/features/horizon/message-actions');
  const { perfCounters: counters } = jest.requireActual('./perf-report');
  return { ...actual, MessageActions: (props: unknown) => { counters.messageActions += 1; return actual.MessageActions(props); } };
});
jest.mock('@/features/horizon/chat-composer', () => {
  const actual = jest.requireActual('@/features/horizon/chat-composer');
  const { perfCounters: counters, profiled } = jest.requireActual('./perf-report');
  return { ...actual, ChatComposer: (props: unknown) => { counters.composer += 1; return profiled('composer', actual.ChatComposer, props); } };
});
jest.mock('@/features/horizon/kael-stage', () => {
  const actual = jest.requireActual('@/features/horizon/kael-stage');
  const { profiled } = jest.requireActual('./perf-report');
  return { ...actual, KaelStage: (props: unknown) => profiled('stage', actual.KaelStage, props) };
});
jest.mock('@/features/horizon/kael-nav', () => {
  const actual = jest.requireActual('@/features/horizon/kael-nav');
  const { profiled } = jest.requireActual('./perf-report');
  return { ...actual, KaelChatNav: (props: unknown) => profiled('nav', actual.KaelChatNav, props) };
});
jest.mock('@/features/horizon/kael-intro', () => {
  const actual = jest.requireActual('@/features/horizon/kael-intro');
  const { profiled } = jest.requireActual('./perf-report');
  return { ...actual, KaelIntro: (props: unknown) => profiled('intro', actual.KaelIntro, props) };
});

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } };

const answer = (index: number) => [
  `**Bước ${index}.** Kael đã kiểm tra yêu cầu sửa chữa của bạn và gợi ý các lựa chọn dưới đây.`,
  '',
  '- Thợ điện: có mặt trong *60 phút*, báo giá `350.000đ`',
  '- Thợ nước: có mặt trong 90 phút, báo giá 420.000đ',
  '- Thợ điều hòa: lịch trống sáng mai',
  '',
  'Xem thêm tại [hướng dẫn](https://nestscout.example/help). Bạn muốn Kael đặt lịch với thợ nào?',
].join('\n');

function history(pairs: number): KaelChatMessage[] {
  const messages: KaelChatMessage[] = [];
  for (let index = 0; index < pairs; index += 1) {
    messages.push({ id: `u${index}`, role: 'user', text: `Câu hỏi số ${index} về việc sửa chữa trong nhà`, sentAt: 1_700_000_000_000 + index });
    messages.push({ id: `a${index}`, role: 'assistant', text: answer(index), runId: `r${index}` });
  }
  return messages;
}

const noop = () => undefined;

type Control = { stream: (text: string) => void; type: (text: string) => void; settle: () => void };
let control: Control;
let renderCommits = 0;
let renderDuration = 0;

const onRender: ProfilerOnRenderCallback = (id, _phase, actual) => {
  perfCounters.byId[id] = (perfCounters.byId[id] ?? 0) + actual;
  if (id !== 'kael') return;
  renderCommits += 1;
  renderDuration += actual;
};

function Harness({ initial, busy }: { initial: KaelChatMessage[]; busy: boolean }) {
  const [messages, setMessages] = useState(initial);
  const [input, setInput] = useState('');
  const [running, setRunning] = useState(busy);
  useEffect(() => {
    control = {
      stream: text => setMessages(current => {
        const last = current.at(-1);
        if (last?.id === 'live') return [...current.slice(0, -1), { ...last, text: last.text + text }];
        return [...current, { id: 'live', role: 'assistant', text, runId: 'live', arrivedAt: Date.now() }];
      }),
      type: setInput,
      settle: () => setRunning(false),
    };
  }, []);
  return <Profiler id="kael" onRender={onRender}>
    <KaelHomeScreen input={input} onInput={setInput} onSubmit={noop} onMenu={noop} onNew={noop} messages={messages} busy={running} composerError={null} onClearComposerError={noop} conversationKey={0}/>
  </Profiler>;
}

async function mountHome(pairs: number, busy: boolean) {
  kaelIntroSession.reset();
  resetPerfCounters();
  renderCommits = 0;
  renderDuration = 0;
  const started = performance.now();
  const view = await render(<SafeAreaProvider initialMetrics={metrics}><Harness initial={history(pairs)} busy={busy}/></SafeAreaProvider>);
  const mountMs = performance.now() - started;
  const mountCounters = { ...perfCounters };
  resetPerfCounters();
  renderCommits = 0;
  renderDuration = 0;
  return { view, mountMs, mountCounters };
}

const deltas = Array.from({ length: 150 }, (_, index) => (index % 7 === 0 ? '\n- mục ' : ' từ') + index);
const deltaIntervalMs = 30;

jest.setTimeout(120_000);

describe('Kael chat render cost (synthetic data, jest environment, relative only)', () => {
  test.each([20, 100])('streaming 150 deltas after %i prior exchanges', async pairs => {
    if (!perfReportingEnabled) jest.useFakeTimers();
    try {
      const { view, mountMs, mountCounters } = await mountHome(pairs, true);
      try {
        let wallMs = 0;
        for (const delta of deltas) {
          const started = performance.now();
          await act(async () => { control.stream(delta); });
          if (perfReportingEnabled) {
            wallMs += performance.now() - started;
            await new Promise(resolve => setTimeout(resolve, deltaIntervalMs));
          } else {
            await act(async () => { await jest.advanceTimersByTimeAsync(deltaIntervalMs); });
          }
        }
        const counters = { ...perfCounters };
        if (perfReportingEnabled) {
          writePerfResult(`streaming-${pairs}-exchanges`, { priorMessages: pairs * 2, deltas: deltas.length, mountMs, mountCounters, wallMs, commits: renderCommits, profilerMs: renderDuration, counters });
        }
        expect(counters.userMessage).toBe(0);
        expect(counters.messageActions).toBeLessThanOrEqual(1);
        expect(counters.composer).toBe(0);
        expect(counters.citedReply).toBeGreaterThan(0);
        expect(counters.citedReply).toBeLessThanOrEqual(deltas.length + 1);
      } finally {
        await view.unmount();
      }
    } finally {
      if (!perfReportingEnabled) jest.useRealTimers();
    }
  });

  test.each([20, 100])('typing 120 characters after %i prior exchanges', async pairs => {
    const { view, mountMs, mountCounters } = await mountHome(pairs, false);
    let wallMs = 0;
    let typed = '';
    for (let index = 0; index < 120; index += 1) {
      typed += 'a';
      const next = typed;
      const started = performance.now();
      await act(async () => { control.type(next); });
      wallMs += performance.now() - started;
    }
    const counters = { ...perfCounters };
    writePerfResult(`typing-${pairs}-exchanges`, { priorMessages: pairs * 2, keystrokes: 120, mountMs, mountCounters, wallMs, commits: renderCommits, profilerMs: renderDuration, counters });
    await view.unmount();
    expect(counters.userMessage).toBe(0);
    expect(counters.citedReply).toBe(0);
    expect(counters.messageActions).toBe(0);
    expect(counters.composer).toBe(120);
  });
});
