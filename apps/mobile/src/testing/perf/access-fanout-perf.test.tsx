import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Profiler } from 'react';
import { AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AccessProvider, useAccess } from '@/features/access';
import { createFakeAccessServices } from '@/features/access/testing/fake-access-services';
import { HorizonEntry } from '@/features/horizon/horizon-entry';
import { loadKaelConversation, streamKaelTurn } from '@/features/shared';
import { writePerfResult } from './perf-report';

jest.mock('@/lib/supabase-client', () => ({ getSupabaseClient: () => ({ auth: {} }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }), useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]) }));
jest.mock('@/features/horizon/use-ai-consent', () => ({ useAiConsent: () => ({ status: 'ready', granted: true, set: jest.fn(), markRequired: jest.fn() }) }));
jest.mock('@/features/horizon/use-customer-data', () => ({
  useCustomerData: () => ({
    data: { requests: [], quotes: [], pinnedIds: new Set(), notifications: [], profile: null, avatar: null, activity: { jobs: [], submissions: [], cases: [], changes: [], reports: [], pauses: [] } },
    status: 'ready', loaded: true, refresh: jest.fn(), togglePin: jest.fn(),
  }),
}));
jest.mock('@/features/horizon/use-worker-data', () => ({
  useWorkerData: () => ({
    data: { snapshot: { offers: [], jobs: [], changes: [], reports: [], corrections: [], pauses: [] }, cards: [], profile: null, earnings: [], notifications: [] },
    status: 'idle', loaded: false, refresh: jest.fn(), performProfile: jest.fn(),
  }),
}));
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), streamKaelTurn: jest.fn(), loadKaelConversation: jest.fn() }));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('@/theme/layout', () => {
  const actual = jest.requireActual<typeof import('@/theme/layout')>('@/theme/layout');
  return { ...actual, horizonLayout: { ...actual.horizonLayout, chatComposer: { ...actual.horizonLayout.chatComposer, draftSyncDelay: 3_600_000 } } };
});

jest.setTimeout(120_000);

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

let otherRenders = 0;
const countOther = () => { otherRenders += 1; };

function OtherConsumer() {
  return <Profiler id="other" onRender={countOther}><Listener/></Profiler>;
}

function Listener() {
  const access = useAccess();
  return <>{access.phase === 'client' ? null : null}</>;
}

function Gate() {
  const access = useAccess();
  return access.phase === 'client' ? <HorizonEntry/> : null;
}

test('typing 120 characters re-renders no other access consumer until the draft is flushed, then exactly once', async () => {
  let appStateChange: (state: string) => void = () => undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, handler: (state: string) => void) => {
    appStateChange = handler;
    return { remove: jest.fn() };
  }) as never);
  jest.mocked(loadKaelConversation).mockResolvedValue({ conversationId: null, busy: false, messages: [], tasks: [], approvals: [] });
  jest.mocked(streamKaelTurn).mockResolvedValue({ kind: 'cancelled' });
  const fake = createFakeAccessServices({ session: { userId: 'user-a' } });
  await render(<SafeAreaProvider initialMetrics={metrics}><AccessProvider services={fake.services}><OtherConsumer/><Gate/></AccessProvider></SafeAreaProvider>);
  const input = await waitFor(() => screen.getByPlaceholderText('Bạn cần hỗ trợ việc gì?'), { timeout: 20_000 });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
  otherRenders = 0;
  let typed = '';
  let wallMs = 0;
  for (let index = 0; index < 120; index += 1) {
    typed += 'a';
    const started = performance.now();
    await fireEvent.changeText(input, typed);
    wallMs += performance.now() - started;
  }
  const typingRenders = otherRenders;
  await act(async () => appStateChange('background'));
  writePerfResult('access-fanout-typing', { keystrokes: 120, otherConsumerRenders: typingRenders, flushRenders: otherRenders - typingRenders, wallMs });
  expect(typingRenders).toBe(0);
  expect(otherRenders - typingRenders).toBe(1);
});
