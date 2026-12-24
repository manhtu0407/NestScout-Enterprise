import { act, renderHook } from '@testing-library/react-native';

import type { KaelApproval, KaelTask } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';

import { kaelActs } from './kael-3d-acts';
import type { KaelStateName } from './kael-3d-acts';
import { kaelHazardReplies } from './kael-hazard-reply';
import { expressionForKael, kaelCondition, kaelMomentBetween, useKaelLiveState } from './kael-live-state';
import type { KaelSituation } from './kael-live-state';
import type { KaelProgress } from './kael-progress';
import { workflowSteps } from './requests-screen';
import type { KaelChatMessage } from './use-kael-conversation';

const quiet: KaelSituation = {
  conversationKey: 0, messages: [], busy: false, steps: [], tasks: [], approvals: [], question: null, photosRequested: false, failure: null, composerError: null, processingTaskId: null,
  phase: null, phaseIssue: null, progress: null, receipt: null, imageCount: 0, opening: false, listening: false, revealing: false,
};
const asked: KaelChatMessage = { id: 'u1', role: 'user', text: 'Máy lạnh chảy nước', sentAt: 1 };
const photo: KaelChatMessage = { ...asked, id: 'u2', localImageUri: 'file:///leak.jpg' };
const replied: KaelChatMessage = { id: 'a1', role: 'assistant', text: 'Tớ xem ngay nhé.', arrivedAt: 2 };
const task = (status: KaelTask['status'], id = 't1'): KaelTask => ({ id, title: 'Sửa máy lạnh', kind: 'service', status, version: 1, summary: '' });
const approval = (kind: KaelApproval['kind']): KaelApproval => ({ id: 'p1', task_id: 't1', tool: 'service_request_submit', summary: '', details: {}, fingerprint: 'f', kind, expires_at: null });
const running = (tool: string) => [{ id: 's0', tool: 'web_search', label: '', outcome: 'succeeded' as const }, { id: 's1', tool, label: '', outcome: null }];
const progress = (current: number, finished = false, title = 'Sửa máy lạnh'): KaelProgress => ({ hint: `${title} · Đang chờ`, steps: workflowSteps, current, finished, spinnerLabel: '' });
const situation = (change: Partial<KaelSituation>): KaelSituation => ({ ...quiet, ...change });

const conditions: readonly [string, KaelStateName, Partial<KaelSituation>][] = [
  ['nothing is happening', 'idle', {}],
  ['a finished conversation rests', 'idle', { messages: [asked, replied] }],
  ['the customer types or speaks', 'listening', { listening: true, messages: [asked, replied] }],
  ['a stored conversation opens', 'connecting', { opening: true }],
  ['Kael received a question', 'thinking', { busy: true, messages: [asked] }],
  ['a photo is being sent', 'uploading', { busy: true, messages: [{ ...photo, imageDelivery: 'uploading' }] }],
  ['Kael looks at a photo', 'viewing', { busy: true, messages: [photo] }],
  ['Kael searches the web', 'searching', { busy: true, messages: [photo], steps: running('web_search') }],
  ['Kael writes down the request', 'listing', { busy: true, messages: [asked], steps: running('service_request_draft') }],
  ['Kael prepares a choice', 'asking', { busy: true, messages: [asked], steps: running('ask_user_choice') }],
  ['Kael runs any other tool', 'working', { busy: true, messages: [asked], steps: running('customer_requests') }],
  ['Kael carries out an approved task', 'working', { busy: true, messages: [asked, replied, asked], processingTaskId: 't1' }],
  ['the reply streams in', 'answering', { busy: true, messages: [asked, replied], steps: [] }],
  ['the reply is still being typed out', 'answering', { revealing: true, messages: [asked, replied], question: { id: 'q', prompt: '', options: [], date: false } }],
  ['Kael waits for an answer', 'asking', { messages: [asked, replied], question: { id: 'q', prompt: '', options: [], date: false } }],
  ['Kael waits for scene photos', 'asking', { messages: [asked, replied], photosRequested: true }],
  ['a task needs details', 'asking', { messages: [asked, replied], tasks: [task('waiting_for_input')] }],
  ['an approval waits', 'waiting', { messages: [asked, replied], tasks: [task('waiting_for_approval')], approvals: [approval('confirm')] }],
  ['an approval lapsed', 'warning', { messages: [asked, replied], tasks: [task('waiting_for_approval')] }],
  ['a sent request is unconfirmed', 'warning', { messages: [asked, replied], approvals: [approval('reconcile')] }],
  ...kaelHazardReplies.map(({ warning, actions, afterwards }): [string, KaelStateName, Partial<KaelSituation>] => [`Kael warned: ${warning}`, 'warning', { messages: [asked, { ...replied, text: [warning, ...actions, ...afterwards].join(' ') }] }]),
  ['the turn failed', 'failed', { messages: [asked], failure: { message: '', recovery: 'retry' } }],
  ['the turn failed for good', 'failed', { messages: [asked], failure: { message: '', recovery: null } }],
  ['the turn was cut short', 'paused', { messages: [asked], failure: { message: '', recovery: 'continue' } }],
  ['the connection dropped', 'connecting', { messages: [asked], failure: { message: '', recovery: 'reload' } }],
  ['a setting blocks Kael', 'warning', { messages: [asked], failure: { message: '', recovery: 'settings' } }],
  ['the photo delivery is unclear', 'connecting', { messages: [{ ...photo, imageDelivery: 'unconfirmed' }] }],
  ['the message cannot be sent', 'confused', { composerError: 'Chưa gửi được.' }],
  ['the reply is incomplete', 'confused', { messages: [asked, { ...replied, incomplete: true }] }],
  ['the task is paused', 'paused', { messages: [asked, replied], tasks: [task('paused')] }],
  ['the worker is on the way', 'calm', { phase: 'enroute' }],
  ['no worker matched', 'confused', { phase: 'matching', phaseIssue: 'unmatched' }],
];

const moments: readonly [string, KaelStateName | null, Partial<KaelSituation>, Partial<KaelSituation>][] = [
  ['a new conversation starts', 'hello', { messages: [asked, replied] }, { conversationKey: 1 }],
  ['a photo is attached', 'surprised', {}, { imageCount: 1 }],
  ['a photo is removed', null, { imageCount: 1 }, {}],
  ['the customer says thanks', 'shy', { messages: [asked, replied] }, { busy: true, messages: [asked, replied, { ...asked, id: 'u3', text: 'Cảm ơn Kael nhé!' }] }],
  ['another word contains thanks', null, { messages: [asked, replied] }, { busy: true, messages: [asked, replied, { ...asked, id: 'u3', text: 'Thanksgiving có thợ không' }] }],
  ['the reply finished', 'happy', { busy: true, messages: [asked, replied] }, { messages: [asked, replied] }],
  ['the reply finished with a question', null, { busy: true, messages: [asked, replied] }, { messages: [asked, replied], question: { id: 'q', prompt: '', options: [], date: false } }],
  ['an old conversation loads', null, {}, { messages: [{ ...asked, sentAt: undefined }, { ...replied, arrivedAt: undefined }] }],
  ['a request was sent', 'done', { busy: true }, { receipt: 'r1' }],
  ['the task completes', 'done', { tasks: [task('running')] }, { tasks: [task('completed')] }],
  ['another finished task shows up', null, { tasks: [task('running')] }, { tasks: [task('completed', 't2')] }],
  ['a paused task runs again', 'resuming', { tasks: [task('paused')] }, { tasks: [task('running')] }],
  ['quotes arrive', 'excited', { progress: progress(0) }, { progress: progress(1) }],
  ['a worker is booked', 'celebrate', { progress: progress(3) }, { progress: progress(4) }],
  ['the job is finished', 'done', { progress: progress(5) }, { progress: progress(5, true) }],
  ['another request takes the panel', null, { progress: progress(0) }, { progress: progress(4, false, 'Sơn nhà') }],
  ['the phase reaches booked', 'celebrate', { phase: 'approval' }, { phase: 'booked' }],
];

test.each(conditions)('when %s, Kael shows %s', (_, state, change) => {
  expect(kaelCondition(situation(change))).toBe(state);
});

test.each(moments)('when %s, Kael plays %s', (_, state, before, after) => {
  expect(kaelMomentBetween(situation(before), situation(after))).toBe(state);
});

test('every Kael state is reachable from something that happens in the app', () => {
  const reached = new Set<KaelStateName | null>([...conditions, ...moments].map(([, state]) => state));
  const fromTime: KaelStateName[] = ['sleepy'];
  const fromRating: KaelStateName[] = ['love'];
  expect(Object.keys(kaelActs).filter(state => !reached.has(state as KaelStateName)).sort()).toEqual([...fromRating, ...fromTime].sort());
});

test('the flat picture follows the phase first and the live state otherwise', () => {
  expect(expressionForKael(null, 'searching')).toBe('focus');
  expect(expressionForKael(null, 'idle')).toBeNull();
  expect(expressionForKael('booked', 'thinking')).toBe('happy');
});

describe('over time', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const wait = (time: number) => act(async () => { jest.advanceTimersByTime(time); });

  test('Kael listens while the customer types and rests again after a pause', async () => {
    const { result } = await renderHook(() => useKaelLiveState(quiet));
    await act(async () => { result.current.noteTyping(); });
    expect(result.current.state).toBe('listening');
    await wait(horizonLayout.kaelCompanion.typingPause - 1);
    await act(async () => { result.current.noteTyping(); });
    await wait(horizonLayout.kaelCompanion.typingPause - 1);
    expect(result.current.state).toBe('listening');
    await wait(1);
    expect(result.current.state).toBe('idle');
  });

  test('a long quiet spell makes Kael calm, then sleepy, and any news wakes it up', async () => {
    const { result, rerender } = await renderHook((change: Partial<KaelSituation>) => useKaelLiveState(situation(change)), { initialProps: {} });
    await wait(horizonLayout.kaelCompanion.calmAfter);
    expect(result.current.state).toBe('calm');
    await wait(horizonLayout.kaelCompanion.sleepyAfter - horizonLayout.kaelCompanion.calmAfter);
    expect(result.current.state).toBe('sleepy');
    await rerender({ imageCount: 1 });
    expect(result.current.state).toBe('idle');
    expect(result.current.moment?.state).toBe('surprised');
  });

  test('the reply counts as spoken only while its own text is still appearing', async () => {
    const { result, rerender } = await renderHook((change: Partial<KaelSituation>) => useKaelLiveState(situation(change)), { initialProps: { busy: true, messages: [asked, replied] } });
    await act(async () => { result.current.noteReveal('a1', true); });
    await rerender({ busy: false, messages: [asked, replied] });
    expect(result.current.state).toBe('answering');
    expect(result.current.moment).toBeNull();
    await act(async () => { result.current.noteReveal('a0', false); });
    expect(result.current.state).toBe('answering');
    await act(async () => { result.current.noteReveal('a1', false); });
    expect(result.current.state).toBe('idle');
    expect(result.current.moment?.state).toBe('happy');
  });

  test('the same reaction can play twice in a row', async () => {
    const { result } = await renderHook(() => useKaelLiveState(quiet));
    await act(async () => { result.current.cue('love'); });
    const first = result.current.moment;
    await act(async () => { result.current.cue('love'); });
    expect(result.current.moment).toEqual({ state: 'love', id: first!.id + 1 });
  });
});
