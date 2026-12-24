import { act, renderHook, waitFor } from '@testing-library/react-native';

import * as shared from '@/features/shared';

import { forgetWorkerData, useWorkerData } from './use-worker-data';

jest.mock('@/features/shared', () => ({
  ...jest.requireActual('@/features/shared'),
  readWorkerSnapshot: jest.fn(),
  readWorkerJobCards: jest.fn(),
  readWorkerProfile: jest.fn(),
  readWorkerQualification: jest.fn(),
  submitWorkerQualification: jest.fn(),
  readWorkerEarnings: jest.fn(),
  readWorkerPayout: jest.fn(),
  saveWorkerPayout: jest.fn(),
  removeWorkerPayout: jest.fn(),
  readNotifications: jest.fn(),
  markNotificationsRead: jest.fn(),
  saveWorkerProfile: jest.fn(),
  saveWorkerCoverage: jest.fn(),
  setWorkerAccepting: jest.fn(),
  addWorkerCertificate: jest.fn(),
  removeWorkerCertificate: jest.fn(),
  acceptOffer: jest.fn(),
  declineOffer: jest.fn(),
  advanceJob: jest.fn(),
  pauseJob: jest.fn(),
  requestResume: jest.fn(),
  submitWork: jest.fn(),
  proposeItemizedScope: jest.fn(),
  uploadMaterialReceipt: jest.fn(),
  reportJob: jest.fn(),
  releaseJob: jest.fn(),
  releaseOfferHold: jest.fn(),
}));

const offer = { invitation_id: 'invite-1', quote_id: 'quote-1', quote_version: 3, scope: 'Sửa vòi', amount_minor: 1, currency: 'VND' as const, expires_at: '2099-11-03T00:00:00Z', basis: 'local_fixture' };
const job = (stage: shared.Job['stage']): shared.Job => ({ job_id: 'job-1', stage, version: 5, scope: 'Việc', amount_minor: 1, currency: 'VND' });

function snapshot(stage: shared.Job['stage'] = 'working') {
  return { offers: [offer], jobs: [job(stage)], changes: [], reports: [], corrections: [], pauses: [] };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(finish => { resolve = finish; });
  return { promise, resolve };
}

function mockSources(stage: shared.Job['stage'] = 'working', earnings: shared.WorkerEarningRecord[] = []) {
  jest.mocked(shared.readWorkerSnapshot).mockResolvedValue(snapshot(stage));
  jest.mocked(shared.readWorkerJobCards).mockResolvedValue([]);
  jest.mocked(shared.readWorkerProfile).mockResolvedValue(null);
  jest.mocked(shared.readWorkerQualification).mockResolvedValue(null as unknown as shared.WorkerQualificationRecord);
  jest.mocked(shared.readWorkerEarnings).mockResolvedValue(earnings);
  jest.mocked(shared.readWorkerPayout).mockResolvedValue(null);
  jest.mocked(shared.readNotifications).mockResolvedValue([]);
}

async function mount(stage: shared.Job['stage'] = 'working', userId: string | null = 'worker-1', earnings: shared.WorkerEarningRecord[] = []) {
  mockSources(stage, earnings);
  const view = await renderHook(() => useWorkerData(userId));
  if (userId !== null) await waitFor(() => expect(view.result.current.loaded).toBe(true));
  return view;
}

function workerProfile(displayName: string): shared.WorkerProfileRecord {
  return { profile_id: 'profile-1', display_name: displayName, trade: 'Điện', area: 'Quận 1', experience_years: 3, skills: [], about: '', radius_km: 5, accepting_jobs: true, service_ids: [], listed: true, certificates: [], review_count: 0, rating_average: 0, completed_jobs: 0, strengths: [], reviews: [], documents: [], missing_items: [] };
}

beforeEach(() => {
  jest.clearAllMocks();
  forgetWorkerData();
});

test('a reopened view shows the last notifications and profile at once, keeps job and earnings state unverified, and never crosses accounts', async () => {
  mockSources('working', [{ id: 'earning-1' }] as never);
  jest.mocked(shared.readWorkerProfile).mockResolvedValue(workerProfile('Tu'));
  jest.mocked(shared.readNotifications).mockResolvedValue([{ id: 'n1', read_at: null }] as never);
  const first = await renderHook(() => useWorkerData('worker-1'));
  await waitFor(() => expect(first.result.current.data.pending).toEqual([]));
  await first.unmount();
  for (const read of [shared.readWorkerSnapshot, shared.readWorkerJobCards, shared.readWorkerProfile, shared.readWorkerEarnings, shared.readNotifications]) (read as jest.Mock).mockImplementation(() => new Promise(() => undefined));
  const again = await renderHook(() => useWorkerData('worker-1'));
  expect(again.result.current.data.profile?.display_name).toBe('Tu');
  expect(again.result.current.data.notifications).toHaveLength(1);
  expect(again.result.current.data.notificationsLoaded).toBe(true);
  expect(again.result.current.data.earnings).toEqual([]);
  expect(again.result.current.data.snapshot.jobs).toEqual([]);
  expect(again.result.current.data.pending).toEqual(expect.arrayContaining(['snapshot', 'earnings']));
  const other = await renderHook(() => useWorkerData('worker-2'));
  expect(other.result.current.data.profile).toBeNull();
  expect(other.result.current.data.notifications).toEqual([]);
  expect(other.result.current.data.notificationsLoaded).toBe(false);
});

test('without a signed-in worker nothing is loaded', async () => {
  const view = await mount('working', null);
  expect(view.result.current.status).toBe('idle');
  expect(shared.readWorkerSnapshot).not.toHaveBeenCalled();
  await expect(view.result.current.perform('job-1', { type: 'resume' })).rejects.toMatchObject({ failure: 'forbidden' });
});

test('a worker profile saved in one view refreshes another view of the same worker', async () => {
  const sidebar = await mount();
  const section = await renderHook(() => useWorkerData('worker-1'));
  await waitFor(() => expect(section.result.current.loaded).toBe(true));
  expect(sidebar.result.current.data.profile).toBeNull();
  jest.mocked(shared.readWorkerProfile).mockResolvedValue(workerProfile('Tu mới'));
  await act(async () => {
    await section.result.current.performProfile({ type: 'save', draft: { name: 'Tu mới', trade: 'Điện', area: 'Quận 1', experienceYears: 3, about: '', skills: [] } });
  });
  await waitFor(() => expect(sidebar.result.current.data.profile?.display_name).toBe('Tu mới'));
  expect(shared.saveWorkerProfile).toHaveBeenCalledWith('worker-1', expect.objectContaining({ display_name: 'Tu mới' }), expect.any(AbortSignal));
});

test('an unavailable jobs snapshot does not hide independent worker data and refresh recovers it', async () => {
  jest.mocked(shared.readWorkerSnapshot).mockRejectedValueOnce(new Error('offline'));
  jest.mocked(shared.readWorkerJobCards).mockResolvedValue([]);
  jest.mocked(shared.readWorkerProfile).mockResolvedValue(null);
  jest.mocked(shared.readWorkerEarnings).mockResolvedValue([]);
  jest.mocked(shared.readWorkerPayout).mockResolvedValue(null);
  jest.mocked(shared.readNotifications).mockResolvedValue([]);
  const view = await renderHook(() => useWorkerData('worker-1'));
  await waitFor(() => expect(view.result.current.loaded).toBe(true));
  expect(view.result.current.data.unavailable).toContain('snapshot');
  expect(view.result.current.data.unavailable).not.toContain('earnings');
  jest.mocked(shared.readWorkerSnapshot).mockResolvedValue(snapshot());
  await act(async () => view.result.current.refresh());
  await waitFor(() => expect(view.result.current.data.unavailable).not.toContain('snapshot'));
});

test('unavailable earnings and payout account do not hide worker jobs or mark them empty', async () => {
  jest.mocked(shared.readWorkerSnapshot).mockResolvedValue(snapshot());
  jest.mocked(shared.readWorkerJobCards).mockResolvedValue([]);
  jest.mocked(shared.readWorkerProfile).mockResolvedValue(null);
  jest.mocked(shared.readWorkerEarnings).mockRejectedValue(new Error('offline'));
  jest.mocked(shared.readWorkerPayout).mockRejectedValue(new Error('unavailable'));
  jest.mocked(shared.readNotifications).mockResolvedValue([]);
  const view = await renderHook(() => useWorkerData('worker-1'));
  await waitFor(() => expect(view.result.current.status).toBe('ready'));
  expect(view.result.current.data.unavailable).toContain('earnings');
  expect(view.result.current.data.payoutUnavailable).toBe(true);
  expect(view.result.current.data.payoutDenied).toBe(false);
  jest.mocked(shared.readWorkerPayout).mockRejectedValue(new shared.WorkflowError('forbidden'));
  await act(async () => view.result.current.refresh());
  await waitFor(() => expect(view.result.current.data.payoutDenied).toBe(true));
  expect(view.result.current.data.snapshot.jobs).toHaveLength(1);
});

const payoutRecord: shared.WorkerPayoutRecord = { bank_code: 'TCB', bank_name: 'Techcombank', account_number: '190344556677', account_holder: 'NGUYEN VAN A', qr_path: 'worker-1/qr.png', status: 'pending', updated_at: '2026-12-22T00:00:00Z' };
const payoutSave = { type: 'save' as const, existingQrPath: null, draft: { input: { bank_code: 'TCB', bank_name: 'Techcombank', account_number: '190344556677', account_holder: 'NGUYEN VAN A' }, qr: null } };

test('a failed payout save keeps the loaded account state and a successful one shows the stored account without reloading jobs', async () => {
  const view = await mount();
  await waitFor(() => expect(view.result.current.data.payoutLoaded).toBe(true));
  jest.mocked(shared.saveWorkerPayout).mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await expect(view.result.current.performPayout(payoutSave)).rejects.toThrow('offline'); });
  expect(view.result.current.data.pending).not.toContain('payout');
  jest.mocked(shared.saveWorkerPayout).mockResolvedValueOnce(undefined);
  jest.mocked(shared.readWorkerPayout).mockResolvedValue(payoutRecord);
  await act(async () => { await view.result.current.performPayout(payoutSave); });
  expect(view.result.current.data.payout).toEqual(payoutRecord);
  expect(shared.readWorkerSnapshot).toHaveBeenCalledTimes(1);
  jest.mocked(shared.readWorkerPayout).mockRejectedValue(new Error('offline'));
  await act(async () => { await view.result.current.performPayout(payoutSave); });
  await waitFor(() => expect(view.result.current.data.payoutUnavailable).toBe(true));
  expect(view.result.current.data.payoutLoaded).toBe(false);
});

test('a payout command that fails after the server applied it shows the stored state and still reports the failure', async () => {
  const view = await mount();
  jest.mocked(shared.readWorkerPayout).mockResolvedValue(payoutRecord);
  await act(async () => view.result.current.refresh());
  await waitFor(() => expect(view.result.current.data.payout).toEqual(payoutRecord));
  jest.mocked(shared.removeWorkerPayout).mockRejectedValue(new Error('Could not remove the stored QR'));
  jest.mocked(shared.readWorkerPayout).mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await expect(view.result.current.performPayout({ type: 'remove' })).rejects.toThrow('Could not remove the stored QR'); });
  expect(view.result.current.data).toMatchObject({ payout: payoutRecord, payoutLoaded: true });
  jest.mocked(shared.readWorkerPayout).mockResolvedValue(null);
  await act(async () => { await expect(view.result.current.performPayout({ type: 'remove' })).rejects.toThrow('Could not remove the stored QR'); });
  expect(view.result.current.data).toMatchObject({ payout: null, payoutLoaded: true });
});

test('a stalled profile does not delay jobs and remains explicitly pending', async () => {
  jest.mocked(shared.readWorkerSnapshot).mockResolvedValue(snapshot());
  jest.mocked(shared.readWorkerJobCards).mockResolvedValue([]);
  jest.mocked(shared.readWorkerProfile).mockImplementation(() => new Promise(() => undefined));
  jest.mocked(shared.readWorkerEarnings).mockResolvedValue([]);
  jest.mocked(shared.readWorkerPayout).mockResolvedValue(null);
  jest.mocked(shared.readNotifications).mockResolvedValue([]);
  const view = await renderHook(() => useWorkerData('worker-1'));
  await waitFor(() => expect(view.result.current.data.snapshot.jobs).toHaveLength(1));
  expect(view.result.current.data.pending).toContain('profile');
  expect(view.result.current.data.pending).not.toContain('snapshot');
  expect(view.result.current.data.unavailable).not.toContain('profile');
  await view.unmount();
});

test('a late response from a previous worker cannot replace the current worker data', async () => {
  let finish: (value: ReturnType<typeof snapshot>) => void = () => undefined;
  const lateCards = deferred<shared.WorkerJobCard[]>();
  jest.mocked(shared.readWorkerSnapshot).mockImplementation(user => user === 'worker-1' ? new Promise(resolve => { finish = resolve; }) : Promise.resolve({ ...snapshot(), jobs: [] }));
  jest.mocked(shared.readWorkerJobCards).mockImplementation(user => user === 'worker-1' ? lateCards.promise : Promise.resolve([]));
  jest.mocked(shared.readWorkerProfile).mockResolvedValue(null);
  jest.mocked(shared.readWorkerEarnings).mockResolvedValue([]);
  jest.mocked(shared.readWorkerPayout).mockResolvedValue(null);
  jest.mocked(shared.readNotifications).mockResolvedValue([]);
  let activeUser = 'worker-1';
  const view = await renderHook(() => useWorkerData(activeUser));
  activeUser = 'worker-2';
  await view.rerender(undefined);
  await waitFor(() => expect(view.result.current.data.pending).not.toContain('snapshot'));
  await act(async () => {
    finish(snapshot());
    lateCards.resolve([{ kind: 'job', ref_id: 'old', title: 'Previous account', description: '', location: '', photo_count: 0, customer_label: '', updated_at: null }]);
  });
  expect(view.result.current.data.snapshot.jobs).toEqual([]);
  expect(view.result.current.data.cards).toEqual([]);
  expect(jest.mocked(shared.readWorkerJobCards).mock.calls[0]?.[1].aborted).toBe(true);
});

test('a verified snapshot with stalled cards is available for reading but cannot authorize a command', async () => {
  mockSources('assigned');
  const cards = deferred<shared.WorkerJobCard[]>();
  jest.mocked(shared.readWorkerJobCards).mockReturnValueOnce(cards.promise);
  const view = await renderHook(() => useWorkerData('worker-1'));
  expect(view.result.current.data.snapshot.jobs).toEqual([job('assigned')]);
  expect(view.result.current.data.pending).toContain('cards');
  await expect(view.result.current.perform('job-1', { type: 'advance' })).rejects.toMatchObject({ failure: 'unavailable' });
  expect(shared.advanceJob).not.toHaveBeenCalled();
  await act(async () => { cards.resolve([]); });
  await act(async () => { await view.result.current.perform('job-1', { type: 'advance' }); });
  expect(shared.advanceJob).toHaveBeenCalledWith('worker-1', job('assigned'), 'en_route', expect.any(AbortSignal));
});

test('a stale snapshot is identified and can be recovered without pairing data across refreshes', async () => {
  mockSources();
  jest.mocked(shared.readWorkerSnapshot).mockRejectedValueOnce(new shared.WorkerSnapshotChangedError());
  const view = await renderHook(() => useWorkerData('worker-1'));
  expect(view.result.current.data.snapshotChanged).toBe(true);
  expect(view.result.current.data.unavailable).toContain('snapshot');
  await act(async () => view.result.current.refresh());
  expect(view.result.current.data.snapshotChanged).toBeUndefined();
  expect(view.result.current.data.snapshot.jobs).toEqual([job('working')]);
});

test('an authorization failure suppresses the other activity source even if it arrives later', async () => {
  mockSources('assigned');
  const cards = deferred<shared.WorkerJobCard[]>();
  jest.mocked(shared.readWorkerSnapshot).mockRejectedValueOnce(new shared.WorkflowError('forbidden'));
  jest.mocked(shared.readWorkerJobCards).mockReturnValueOnce(cards.promise);
  const view = await renderHook(() => useWorkerData('worker-1'));
  await act(async () => {
    cards.resolve([{ kind: 'job', ref_id: 'job-1', title: 'Do not show', description: '', location: '', photo_count: 0, customer_label: '', updated_at: null }]);
  });
  expect(view.result.current.data.unavailable).toEqual(expect.arrayContaining(['snapshot', 'cards']));
  expect(view.result.current.data.cards).toEqual([]);
  await expect(view.result.current.perform('job-1', { type: 'advance' })).rejects.toMatchObject({ failure: 'unavailable' });
  expect(shared.advanceJob).not.toHaveBeenCalled();
});

test('a refresh burst starts one generation and a superseded response cannot replace a newer job version', async () => {
  const view = await mount('assigned');
  const previousPerform = view.result.current.perform;
  const superseded = deferred<ReturnType<typeof snapshot>>();
  jest.mocked(shared.readWorkerSnapshot).mockReturnValueOnce(superseded.promise);
  await act(async () => {
    view.result.current.refresh();
    view.result.current.refresh();
    view.result.current.refresh();
  });
  expect(shared.readWorkerSnapshot).toHaveBeenCalledTimes(2);
  expect(shared.readWorkerJobCards).toHaveBeenCalledTimes(2);
  await expect(previousPerform('job-1', { type: 'advance' })).rejects.toMatchObject({ failure: 'unavailable' });
  jest.mocked(shared.readWorkerSnapshot).mockResolvedValueOnce({ ...snapshot('arrived'), jobs: [{ ...job('arrived'), version: 8 }] });
  await act(async () => view.result.current.refresh());
  expect(jest.mocked(shared.readWorkerSnapshot).mock.calls[1]?.[1].aborted).toBe(true);
  await act(async () => { superseded.resolve(snapshot('assigned')); });
  expect(view.result.current.data.snapshot.jobs[0]?.version).toBe(8);
  await expect(previousPerform('job-1', { type: 'advance' })).rejects.toMatchObject({ failure: 'unavailable' });
  expect(shared.advanceJob).not.toHaveBeenCalled();
});

test('a duplicate command cannot start while the verified action is pending', async () => {
  const view = await mount('assigned');
  const deferredAction = deferred<void>();
  jest.mocked(shared.advanceJob).mockReturnValueOnce(deferredAction.promise);
  await act(async () => {
    const first = view.result.current.perform('job-1', { type: 'advance' });
    await expect(view.result.current.perform('job-1', { type: 'advance' })).rejects.toMatchObject({ failure: 'rejected' });
    expect(shared.advanceJob).toHaveBeenCalledTimes(1);
    deferredAction.resolve();
    await expect(first).resolves.toContain('Đã cập nhật');
  });
  expect(shared.readWorkerSnapshot).toHaveBeenCalledTimes(2);
});

test('unmount aborts the read and a command and ignores a late write acknowledgement', async () => {
  const view = await mount('assigned');
  const deferredAction = deferred<void>();
  jest.mocked(shared.advanceJob).mockReturnValueOnce(deferredAction.promise);
  const result = view.result.current.perform('job-1', { type: 'advance' }).catch((error: unknown) => error);
  await view.unmount();
  expect(jest.mocked(shared.readWorkerSnapshot).mock.calls[0]?.[1].aborted).toBe(true);
  expect(jest.mocked(shared.advanceJob).mock.calls[0]?.[3].aborted).toBe(true);
  deferredAction.resolve();
  await expect(result).resolves.toMatchObject({ failure: 'unknown' });
  expect(shared.readWorkerSnapshot).toHaveBeenCalledTimes(1);
});

test.each(['accept', 'decline', 'releaseHold'] as const)('an invitation expiring before %s is never sent', async type => {
  jest.useFakeTimers();
  try {
    mockSources();
    const expires = Date.now() + 1000;
    const expired = { ...offer, expires_at: new Date(expires).toISOString() };
    jest.mocked(shared.readWorkerSnapshot).mockResolvedValue({ ...snapshot(), offers: [expired] });
    const view = await renderHook(() => useWorkerData('worker-1'));
    expect(view.result.current.data.snapshot.offers).toEqual([expired]);
    jest.setSystemTime(expires);
    await act(async () => {
      await expect(view.result.current.perform('invite-1', { type })).rejects.toMatchObject({ failure: 'expired' });
    });
    expect(shared.acceptOffer).not.toHaveBeenCalled();
    expect(shared.declineOffer).not.toHaveBeenCalled();
    expect(shared.releaseOfferHold).not.toHaveBeenCalled();
    await view.unmount();
  } finally {
    jest.useRealTimers();
  }
});

test('accepting passes the invitation terms the worker saw and reloads', async () => {
  jest.mocked(shared.acceptOffer).mockResolvedValue('job');
  const view = await mount();
  const message = await act(async () => view.result.current.perform('invite-1', { type: 'accept' }));
  expect(message).toBe('Đã nhận việc. Xem trong mục Đã nhận.');
  expect(shared.acceptOffer).toHaveBeenCalledWith('worker-1', offer, expect.any(AbortSignal));
  await waitFor(() => expect(shared.readWorkerSnapshot).toHaveBeenCalledTimes(2));
});

test('declining names the invitation and an unknown invitation is unavailable', async () => {
  jest.mocked(shared.declineOffer).mockResolvedValue();
  const view = await mount();
  await act(async () => view.result.current.perform('invite-1', { type: 'decline' }));
  expect(shared.declineOffer).toHaveBeenCalledWith('worker-1', offer, expect.any(AbortSignal));
  await act(async () => {
    await expect(view.result.current.perform('missing', { type: 'accept' })).rejects.toMatchObject({ failure: 'unavailable' });
  });
});

test.each([
  ['assigned', 'en_route'],
  ['en_route', 'arrived'],
  ['arrived', 'working'],
] as const)('advancing a %s job asks for %s', async (stage, next) => {
  jest.mocked(shared.advanceJob).mockResolvedValue();
  const view = await mount(stage);
  await act(async () => view.result.current.perform('job-1', { type: 'advance' }));
  expect(shared.advanceJob).toHaveBeenCalledWith('worker-1', job(stage), next, expect.any(AbortSignal));
});

test('a job that cannot advance is rejected without calling the server', async () => {
  const view = await mount('working');
  await act(async () => {
    await expect(view.result.current.perform('job-1', { type: 'advance' })).rejects.toMatchObject({ failure: 'rejected' });
  });
  expect(shared.advanceJob).not.toHaveBeenCalled();
});

test('pausing resuming submitting proposing and reporting use the version the worker saw', async () => {
  const view = await mount('working');
  await act(async () => view.result.current.perform('job-1', { type: 'pause', category: 'ordinary_interruption' }));
  expect(shared.pauseJob).toHaveBeenCalledWith('worker-1', job('working'), 'ordinary_interruption', expect.any(AbortSignal));
  await act(async () => view.result.current.perform('job-1', { type: 'resume' }));
  expect(shared.requestResume).toHaveBeenCalledWith('worker-1', job('working'), expect.any(AbortSignal));
  await act(async () => view.result.current.perform('job-1', { type: 'submit', evidence: 'Xong', key: 'k1' }));
  expect(shared.submitWork).toHaveBeenCalledWith('worker-1', 'job-1', 5, 'k1', 'Xong', expect.any(AbortSignal));
  await act(async () => view.result.current.perform('job-1', { type: 'propose', scope: 'S', labour: 9, materials: [], rationale: 'R', key: 'k2' }));
  expect(shared.proposeItemizedScope).toHaveBeenCalledWith('worker-1', 'job-1', 5, 'k2', { scope: 'S', labour: 9, materials: [], rationale: 'R' }, expect.any(AbortSignal));
  const file = { uri: 'file://bill.jpg', mimeType: 'image/jpeg' };
  await act(async () => view.result.current.perform('job-1', { type: 'receipt', changeId: 'change-1', positions: [1, 2], file }));
  expect(shared.uploadMaterialReceipt).toHaveBeenCalledWith('worker-1', 'change-1', [1, 2], file, expect.any(AbortSignal));
  await act(async () => view.result.current.perform('job-1', { type: 'report', kind: 'delay', details: 'Kẹt xe', key: 'k3' }));
  expect(shared.reportJob).toHaveBeenCalledWith('worker-1', 'job-1', 5, 'k3', 'delay', 'Kẹt xe', expect.any(AbortSignal));
});

test('a refused command still reloads so the screen shows the current state', async () => {
  jest.mocked(shared.submitWork).mockRejectedValue(new shared.WorkflowError('stale'));
  const view = await mount('working');
  await act(async () => {
    await expect(view.result.current.perform('job-1', { type: 'submit', evidence: 'Xong', key: 'k1' })).rejects.toMatchObject({ failure: 'stale' });
  });
  await waitFor(() => expect(shared.readWorkerSnapshot).toHaveBeenCalledTimes(2));
});

test('profile commands call the matching repository function and reload', async () => {
  jest.mocked(shared.saveWorkerProfile).mockResolvedValue('p1');
  jest.mocked(shared.saveWorkerCoverage).mockResolvedValue();
  jest.mocked(shared.setWorkerAccepting).mockResolvedValue();
  jest.mocked(shared.addWorkerCertificate).mockResolvedValue('c1');
  jest.mocked(shared.removeWorkerCertificate).mockResolvedValue();
  jest.mocked(shared.submitWorkerQualification).mockResolvedValue({} as shared.WorkerQualificationRecord);
  const view = await mount();
  const draft = { name: 'Minh Anh', trade: 'Thợ điện', area: 'Quận 7', experienceYears: 6, about: 'Giới thiệu', skills: ['Thay vòi'] };
  expect(await act(async () => view.result.current.performProfile({ type: 'save', draft }))).toBe('Đã lưu hồ sơ nghề.');
  expect(shared.saveWorkerProfile).toHaveBeenCalledWith('worker-1', { display_name: 'Minh Anh', trade: 'Thợ điện', area: 'Quận 7', experience_years: 6, about: 'Giới thiệu', skills: ['Thay vòi'] }, expect.any(AbortSignal));
  await act(async () => view.result.current.performProfile({ type: 'coverage', radiusKm: 10, serviceIds: ['water'] }));
  expect(shared.saveWorkerCoverage).toHaveBeenCalledWith('worker-1', 10, ['water'], expect.any(AbortSignal));
  expect(await act(async () => view.result.current.performProfile({ type: 'accepting', accepting: false }))).toBe('Đã tắt nhận việc.');
  expect(shared.setWorkerAccepting).toHaveBeenCalledWith('worker-1', false, expect.any(AbortSignal));
  await act(async () => view.result.current.performProfile({ type: 'addCertificate', title: 'An toàn điện' }));
  expect(shared.addWorkerCertificate).toHaveBeenCalledWith('worker-1', 'An toàn điện', expect.any(AbortSignal));
  await act(async () => view.result.current.performProfile({ type: 'removeCertificate', id: 'c1' }));
  expect(shared.removeWorkerCertificate).toHaveBeenCalledWith('worker-1', 'c1', expect.any(AbortSignal));
  expect(await act(async () => view.result.current.performProfile({ type: 'submitQualification' }))).toBe('Đã gửi hồ sơ xét duyệt.');
  expect(shared.submitWorkerQualification).toHaveBeenCalledWith('worker-1', expect.any(AbortSignal));
  await waitFor(() => expect(shared.readWorkerProfile).toHaveBeenCalledTimes(7));
});

test('a refused profile command still reloads and without a worker nothing is sent', async () => {
  jest.mocked(shared.saveWorkerCoverage).mockRejectedValue(new shared.WorkflowError('invalid'));
  const view = await mount();
  await act(async () => {
    await expect(view.result.current.performProfile({ type: 'coverage', radiusKm: 5, serviceIds: [] })).rejects.toMatchObject({ failure: 'invalid' });
  });
  await waitFor(() => expect(shared.readWorkerProfile).toHaveBeenCalledTimes(2));
  const idle = await mount('working', null);
  await expect(idle.result.current.performProfile({ type: 'accepting', accepting: true })).rejects.toMatchObject({ failure: 'forbidden' });
});

test('earnings and the profile are loaded with the jobs for the signed-in worker', async () => {
  const row = { job_id: 'j1', title: 'Sửa vòi', amount_minor: 450000, currency: 'VND', accepted_at: '2026-11-03T01:00:00Z', completed_on: '2026-11-03' };
  const view = await mount('working', 'worker-1', [row]);
  expect(view.result.current.data.earnings).toEqual([row]);
  expect(shared.readWorkerEarnings).toHaveBeenCalledWith('worker-1', expect.any(AbortSignal));
  expect(view.result.current.data.profile).toBeNull();
  expect(shared.readWorkerProfile).toHaveBeenCalledWith('worker-1', expect.any(AbortSignal));
});

test('worker notifications load for the worker audience and reading one is optimistic', async () => {
  const notice = { id: 'n1', kind: 'job_offered' as const, request_id: 'r1', title: 'Có việc mới', body: 'b', created_at: '2026-11-03T01:00:00Z', read_at: null };
  const view = await mount();
  jest.mocked(shared.readNotifications).mockResolvedValue([notice]);
  jest.mocked(shared.markNotificationsRead).mockResolvedValue(undefined);
  await act(async () => view.result.current.refresh());
  await waitFor(() => expect(view.result.current.data.notifications).toHaveLength(1));
  expect(shared.readNotifications).toHaveBeenCalledWith('worker-1', expect.any(AbortSignal), 'worker');
  await act(async () => view.result.current.markRead(['n1']));
  expect(view.result.current.data.notifications[0]?.read_at).not.toBeNull();
  expect(shared.markNotificationsRead).toHaveBeenCalledWith('worker-1', ['n1'], expect.any(AbortSignal));
});

test('a refused read marker reloads and reports the failure, and nothing is sent without a worker', async () => {
  jest.mocked(shared.markNotificationsRead).mockRejectedValue(new Error('offline'));
  const view = await mount();
  await act(async () => {
    await expect(view.result.current.markRead(['n1'])).rejects.toThrow('offline');
  });
  const idle = await mount('working', null);
  await expect(idle.result.current.markRead(['n1'])).rejects.toMatchObject({ failure: 'forbidden' });
});

test('releasing a job sends the version the worker saw and confirms to the worker', async () => {
  const view = await mount('assigned');
  let message: string | void = undefined;
  await act(async () => { message = await view.result.current.perform('job-1', { type: 'release', reason: 'unavailable', key: 'k4' }); });
  expect(shared.releaseJob).toHaveBeenCalledWith('worker-1', job('assigned'), 'unavailable', 'k4', expect.any(AbortSignal));
  expect(message).toMatch(/Đã rút khỏi việc này/);
});

test('a reload keeps showing the last profile while it is pending, but never another worker\'s', async () => {
  const saved = { profile_id: 'p1', accepting_jobs: true } as unknown as NonNullable<Awaited<ReturnType<typeof shared.readWorkerProfile>>>;
  mockSources();
  jest.mocked(shared.readWorkerProfile).mockResolvedValue(saved);
  let userId = 'worker-1';
  const view = await renderHook(() => useWorkerData(userId));
  await waitFor(() => expect(view.result.current.data.profile).toBe(saved));
  const stalled = deferred<typeof saved>();
  jest.mocked(shared.readWorkerProfile).mockReturnValueOnce(stalled.promise);
  await act(async () => view.result.current.refresh());
  expect(view.result.current.data.pending).toContain('profile');
  expect(view.result.current.data.profile).toBe(saved);
  userId = 'worker-2';
  jest.mocked(shared.readWorkerProfile).mockReturnValueOnce(deferred<typeof saved>().promise);
  await view.rerender({});
  expect(view.result.current.data.profile).toBeNull();
});
