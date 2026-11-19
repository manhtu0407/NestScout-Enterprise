import { act, renderHook } from '@testing-library/react-native';

import type { GuideRef } from './onboarding-record';
import type { OnboardingDecision, OnboardingService } from './onboarding-service';
import { useOnboarding } from './use-onboarding';

const clientWelcome: GuideRef = { role: 'client', id: 'welcome', version: 1, gated: true };
const workerWelcome: GuideRef = { role: 'worker', id: 'welcome', version: 1, gated: true };
const clientWelcomeV2: GuideRef = { ...clientWelcome, version: 2 };

function fakeService(decide: (userId: string, guide: GuideRef) => Promise<OnboardingDecision> = async () => ({ show: true, step: 0 })) {
  return {
    evaluate: jest.fn((userId: string, guide: GuideRef) => decide(userId, guide)),
    progress: jest.fn(async () => undefined),
    conclude: jest.fn(async () => undefined),
  } satisfies OnboardingService;
}

async function flush() {
  await act(async () => { await Promise.resolve(); });
}

describe('useOnboarding', () => {
  test('is off without an account and never asks the service', async () => {
    const service = fakeService();
    const { result } = await renderHook(() => useOnboarding(null, clientWelcome, service));
    await flush();
    expect(result.current.status).toBe('off');
    expect(service.evaluate).not.toHaveBeenCalled();
  });

  test('is off without a guide and never asks the service', async () => {
    const service = fakeService();
    const { result } = await renderHook(() => useOnboarding('user-a', null, service));
    await flush();
    expect(result.current.status).toBe('off');
    expect(service.evaluate).not.toHaveBeenCalled();
  });

  test('checks first, then becomes eligible at the step the service names', async () => {
    let release: (decision: OnboardingDecision) => void = () => undefined;
    const service = fakeService(() => new Promise<OnboardingDecision>(resolve => { release = resolve; }));
    const { result } = await renderHook(() => useOnboarding('user-a', clientWelcome, service));
    expect(result.current.status).toBe('checking');
    await act(async () => { release({ show: true, step: 2 }); });
    expect(result.current).toMatchObject({ status: 'eligible', step: 2, replay: false });
    expect(service.evaluate).toHaveBeenCalledWith('user-a', clientWelcome, expect.any(AbortSignal));
  });

  test('turns off when the service says the account must not see the guide', async () => {
    const { result } = await renderHook(() => useOnboarding('user-a', clientWelcome, fakeService(async () => ({ show: false }))));
    await flush();
    expect(result.current.status).toBe('off');
  });

  test('turns off when the check fails', async () => {
    const { result } = await renderHook(() => useOnboarding('user-a', clientWelcome, fakeService(async () => { throw new Error('offline'); })));
    await flush();
    expect(result.current.status).toBe('off');
  });

  test('a failed check hides the guide for now but is asked again on the next mount', async () => {
    const decisions: Array<() => Promise<OnboardingDecision>> = [async () => { throw new Error('offline'); }, async () => ({ show: true, step: 0 })];
    const service = fakeService(() => decisions.shift()!());
    const first = await renderHook(() => useOnboarding('user-a', workerWelcome, service));
    await flush();
    expect(first.result.current.status).toBe('off');
    await first.unmount();
    const second = await renderHook(() => useOnboarding('user-a', workerWelcome, service));
    await flush();
    expect(second.result.current.status).toBe('eligible');
    expect(service.evaluate).toHaveBeenCalledTimes(2);
  });

  test('begin, go and conclude walk the guide and record each stage against that guide', async () => {
    const service = fakeService();
    const { result } = await renderHook(() => useOnboarding('user-a', workerWelcome, service));
    await flush();
    await act(async () => { result.current.begin(); });
    expect(result.current.status).toBe('running');
    await act(async () => { result.current.go(2); });
    expect(result.current.step).toBe(2);
    expect(service.progress).toHaveBeenCalledWith('user-a', workerWelcome, 2);
    await act(async () => { result.current.conclude('skipped'); });
    expect(result.current.status).toBe('off');
    expect(service.conclude).toHaveBeenCalledWith('user-a', workerWelcome, 'skipped');
  });

  test('a failing write does not break the guide or surface an error', async () => {
    const service = fakeService();
    service.progress.mockRejectedValue(new Error('disk full'));
    service.conclude.mockRejectedValue(new Error('disk full'));
    const { result } = await renderHook(() => useOnboarding('user-a', clientWelcome, service));
    await flush();
    await act(async () => { result.current.begin(); });
    await act(async () => { result.current.go(1); });
    await act(async () => { result.current.conclude('completed'); });
    expect(result.current.status).toBe('off');
  });

  test('begin only works once the account is eligible', async () => {
    const { result } = await renderHook(() => useOnboarding('user-a', clientWelcome, fakeService(async () => ({ show: false }))));
    await flush();
    await act(async () => { result.current.begin(); });
    expect(result.current.status).toBe('off');
  });

  test('a replay starts from the first step and records nothing', async () => {
    const service = fakeService(async () => ({ show: false }));
    const { result } = await renderHook(() => useOnboarding('user-a', clientWelcome, service));
    await flush();
    await act(async () => { result.current.requestReplay(); });
    expect(result.current).toMatchObject({ status: 'eligible', step: 0, replay: true });
    await act(async () => { result.current.begin(); });
    await act(async () => { result.current.go(3); });
    await act(async () => { result.current.conclude('completed'); });
    expect(result.current.status).toBe('off');
    expect(service.progress).not.toHaveBeenCalled();
    expect(service.conclude).not.toHaveBeenCalled();
  });

  test('a replay is ignored without an account or a guide', async () => {
    const withoutAccount = await renderHook(() => useOnboarding(null, clientWelcome, fakeService()));
    await act(async () => { withoutAccount.result.current.requestReplay(); });
    expect(withoutAccount.result.current.status).toBe('off');
    const withoutGuide = await renderHook(() => useOnboarding('user-a', null, fakeService()));
    await act(async () => { withoutGuide.result.current.requestReplay(); });
    expect(withoutGuide.result.current.status).toBe('off');
  });

  test('a replay cannot interrupt a guide already running', async () => {
    const { result } = await renderHook(() => useOnboarding('user-a', clientWelcome, fakeService()));
    await flush();
    await act(async () => { result.current.begin(); });
    await act(async () => { result.current.requestReplay(); });
    expect(result.current).toMatchObject({ status: 'running', replay: false });
  });

  test('switching accounts starts a fresh check and ignores the earlier account answer', async () => {
    let releaseA: (decision: OnboardingDecision) => void = () => undefined;
    const service = fakeService(userId => userId === 'user-a' ? new Promise<OnboardingDecision>(resolve => { releaseA = resolve; }) : Promise.resolve({ show: false }));
    const { result, rerender } = await renderHook((props: { userId: string | null }) => useOnboarding(props.userId, clientWelcome, service), { initialProps: { userId: 'user-a' as string | null } });
    expect(result.current.status).toBe('checking');
    await rerender({ userId: 'user-b' });
    await flush();
    expect(result.current.status).toBe('off');
    await act(async () => { releaseA({ show: true, step: 1 }); });
    expect(result.current.status).toBe('off');
    expect(service.evaluate).toHaveBeenCalledTimes(2);
  });

  test('switching role restarts the check for the other role guide', async () => {
    const service = fakeService(async (_userId, guide) => guide.role === 'worker' ? { show: true, step: 1 } : { show: false });
    const { result, rerender } = await renderHook((props: { guide: GuideRef }) => useOnboarding('user-a', props.guide, service), { initialProps: { guide: clientWelcome } });
    await flush();
    expect(result.current.status).toBe('off');
    await rerender({ guide: workerWelcome });
    await flush();
    expect(result.current).toMatchObject({ status: 'eligible', step: 1 });
    expect(service.evaluate).toHaveBeenNthCalledWith(2, 'user-a', workerWelcome, expect.any(AbortSignal));
  });

  test('a running guide does not carry over to the other role', async () => {
    const { result, rerender } = await renderHook((props: { guide: GuideRef }) => useOnboarding('user-a', props.guide, fakeService()), { initialProps: { guide: clientWelcome } });
    await flush();
    await act(async () => { result.current.begin(); });
    expect(result.current.status).toBe('running');
    await rerender({ guide: workerWelcome });
    expect(result.current).toMatchObject({ status: 'eligible', step: 0, replay: false });
  });

  test('a new tour version is checked again', async () => {
    const service = fakeService(async (_userId, guide) => guide.version === 1 ? { show: false } : { show: true, step: 0 });
    const { result, rerender } = await renderHook((props: { guide: GuideRef }) => useOnboarding('user-a', props.guide, service), { initialProps: { guide: clientWelcome } });
    await flush();
    expect(result.current.status).toBe('off');
    await rerender({ guide: clientWelcomeV2 });
    await flush();
    expect(result.current.status).toBe('eligible');
  });

  test('an answer for the earlier role is ignored once the role has changed', async () => {
    let releaseClient: (decision: OnboardingDecision) => void = () => undefined;
    const service = fakeService((_userId, guide) => guide.role === 'client' ? new Promise<OnboardingDecision>(resolve => { releaseClient = resolve; }) : Promise.resolve({ show: false }));
    const { result, rerender } = await renderHook((props: { guide: GuideRef }) => useOnboarding('user-a', props.guide, service), { initialProps: { guide: clientWelcome } });
    await rerender({ guide: workerWelcome });
    await flush();
    await act(async () => { releaseClient({ show: true, step: 2 }); });
    expect(result.current.status).toBe('off');
  });

  test('signing out ends the guide', async () => {
    const { result, rerender } = await renderHook((props: { userId: string | null }) => useOnboarding(props.userId, clientWelcome, fakeService()), { initialProps: { userId: 'user-a' as string | null } });
    await flush();
    await act(async () => { result.current.begin(); });
    await rerender({ userId: null });
    expect(result.current.status).toBe('off');
  });
});
