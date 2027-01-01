import type { CustomerActivity, CustomerJob, CustomerNotification, DispatchSummary, SavedWorkerRecord, ServiceQuote, ServiceRequest } from '@/features/shared';

import { countActionableQuotes, countUnreadNotifications, deriveRequestProgress, relativeTimeLabel, requestServiceCategory, requestTitle, toNotificationItems, toQuoteItems, toRequestViews, toSavedWorkers } from './request-views';

const now = new Date('2026-11-02T10:00:00.000Z');
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
const hoursAhead = (hours: number) => new Date(now.getTime() + hours * 3_600_000).toISOString();

const request: ServiceRequest = { id: 'r1', description: 'Sửa vòi nước bồn rửa\nVòi bị rò rỉ ở chân', location: '', created_at: hoursAgo(3) };

function quote(overrides: Partial<ServiceQuote> = {}): ServiceQuote {
  return { id: 'q1', request_id: 'r1', version: 1, scope: 'Thay vòi', amount_minor: 450000, currency: 'VND', expires_at: hoursAhead(5), basis: 'local_fixture', accepted_at: null, rejected_at: null, ...overrides };
}

function job(stage: string): CustomerJob {
  return { id: 'j1', request_id: 'r1', stage, version: 2 };
}

const emptyActivity: CustomerActivity = { jobs: [], submissions: [], cases: [], changes: [], reports: [], pauses: [] };

test('relative labels move from minutes to dates', () => {
  expect(relativeTimeLabel(hoursAgo(0), now)).toBe('Vừa xong');
  expect(relativeTimeLabel(new Date(now.getTime() - 5 * 60_000).toISOString(), now)).toBe('5 phút trước');
  expect(relativeTimeLabel(hoursAgo(3), now)).toBe('3 giờ trước');
  expect(relativeTimeLabel(hoursAgo(30), now)).toBe('Hôm qua');
  expect(relativeTimeLabel(hoursAgo(24 * 4), now)).toBe('4 ngày trước');
  expect(relativeTimeLabel(hoursAgo(24 * 20), now)).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  expect(relativeTimeLabel('not a date', now)).toBe('');
});

test('English relative labels keep their wording without Intl.RelativeTimeFormat, which Hermes lacks', () => {
  const reference = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const original = Intl.RelativeTimeFormat;
  Reflect.deleteProperty(Intl, 'RelativeTimeFormat');
  try {
    jest.isolateModules(() => {
      const views = jest.requireActual<typeof import('./request-views')>('./request-views');
      const label = (minutes: number) => views.relativeTimeLabel(new Date(now.getTime() - minutes * 60_000).toISOString(), now, 'en');
      expect(label(0)).toBe('Just now');
      expect(label(1)).toBe(reference.format(-1, 'minute'));
      expect(label(5)).toBe(reference.format(-5, 'minute'));
      expect(label(60)).toBe(reference.format(-1, 'hour'));
      expect(label(180)).toBe(reference.format(-3, 'hour'));
      expect(label(24 * 60)).toBe(reference.format(-1, 'day'));
      expect(label(4 * 24 * 60)).toBe(reference.format(-4, 'day'));
    });
  } finally {
    Object.defineProperty(Intl, 'RelativeTimeFormat', { configurable: true, writable: true, value: original });
  }
});

test('title is the first non-empty line and is truncated', () => {
  expect(requestTitle('\n  Sửa vòi nước  \nchi tiết')).toBe('Sửa vòi nước');
  const long = requestTitle('a'.repeat(80));
  expect(long.endsWith('…')).toBe(true);
  expect(long.length).toBeLessThanOrEqual(48);
  expect(requestTitle('Vệ sinh 2 máy lạnh Daikin 1 ngựa treo tường (máy phòng khách)')).toBe('Vệ sinh 2 máy lạnh Daikin 1 ngựa treo tường…');
  expect(requestTitle('Vệ sinh 1 máy lạnh treo tường 1.5 HP, gồm cả dàn lạnh')).toBe('Vệ sinh 1 máy lạnh treo tường 1.5 HP, gồm cả…');
  expect(requestTitle('Tổng vệ sinh căn hộ đang ở, diện tích sàn 65m². Khách muốn làm chiều')).toBe('Tổng vệ sinh căn hộ đang ở, diện tích sàn 65m²…');
});

test('a request without quotes waits for a quote', () => {
  expect(deriveRequestProgress([], undefined, now)).toMatchObject({ step: 0, stage: 'waiting', quoteCount: 0, status: 'Đang chờ báo giá', nextAction: expect.stringContaining('nhờ Kael đề xuất giá') });
});

test('a Kael price waits for the Customer as soon as it is issued and stays locked only without consent', () => {
  const proposal = quote({ basis: 'kael_evidence' });
  const views = toRequestViews({ requests: [request], quotes: [proposal], activity: emptyActivity }, now);
  expect(views[0]).toMatchObject({ id: request.id, step: 0, quoteCount: 1, unverifiedProposal: true, status: 'Đề xuất giá đang tạm khoá', nextAction: expect.stringContaining('Chia sẻ dữ liệu với Kael') });
  const issued = { ...proposal, productionPriceVerified: true };
  expect(deriveRequestProgress([issued], undefined, now)).toMatchObject({ step: 1, quoteCount: 1, status: 'Có báo giá mới', nextAction: expect.stringContaining('Bạn chấp nhận giá rồi hệ thống mới tìm thợ') });
});

test('a lapsed or refused staff price goes back to staff, not to Kael', () => {
  const staff = quote({ basis: 'staff_quote', productionPriceVerified: true });
  expect(deriveRequestProgress([staff], undefined, now)).toMatchObject({ step: 1, quoteCount: 1, status: 'Có báo giá mới' });
  expect(deriveRequestProgress([{ ...staff, rejected_at: hoursAgo(1) }], undefined, now).nextAction).toMatch(/^Yêu cầu đã chuyển lại cho nhân viên NestScout/);
  expect(deriveRequestProgress([{ ...staff, expires_at: hoursAgo(1) }], undefined, now).nextAction).toMatch(/^Yêu cầu đã chuyển lại cho nhân viên NestScout/);
});

test('an open quote needs the customer and counts once', () => {
  expect(deriveRequestProgress([quote()], undefined, now)).toMatchObject({ step: 1, stage: 'waiting', quoteCount: 1, status: 'Có báo giá mới' });
});

test('only the latest quote version decides the state', () => {
  const older = quote({ id: 'q1', version: 1, rejected_at: hoursAgo(2) });
  const newer = quote({ id: 'q2', version: 2 });
  expect(deriveRequestProgress([older, newer], undefined, now).quoteCount).toBe(1);
  expect(deriveRequestProgress([quote({ version: 1 }), quote({ id: 'q2', version: 2, rejected_at: hoursAgo(1) })], undefined, now).status).toBe('Bạn đã từ chối báo giá');
});

test('an expired latest quote is not actionable', () => {
  expect(deriveRequestProgress([quote({ expires_at: hoursAgo(1) })], undefined, now)).toMatchObject({ quoteCount: 0, status: 'Báo giá đã hết hạn', nextAction: expect.stringContaining('nhờ Kael báo giá lại') });
});

test('an accepted quote without a job or dispatch summary is matching a worker with no dispatch actions', () => {
  const progress = deriveRequestProgress([quote({ accepted_at: hoursAgo(1) })], undefined, now);
  expect(progress).toMatchObject({ step: 3, stage: 'waiting', status: 'Đang ghép thợ' });
  expect(progress.dispatch).toBeUndefined();
});

test('job stages map to active, review and done', () => {
  expect(deriveRequestProgress([quote({ accepted_at: hoursAgo(2) })], job('working'), now)).toMatchObject({ step: 4, stage: 'active', status: 'Đang thực hiện' });
  expect(deriveRequestProgress([], job('paused'), now)).toMatchObject({ step: 4, stage: 'active' });
  expect(deriveRequestProgress([], job('submitted'), now)).toMatchObject({ step: 5, stage: 'active', status: 'Chờ bạn nghiệm thu' });
  expect(deriveRequestProgress([], job('completed'), now)).toMatchObject({ step: 6, stage: 'done' });
});

test('a customer request shows the service of the work it asks for, air-conditioner cleaning before house cleaning', () => {
  expect(requestServiceCategory('Vệ sinh máy lạnh treo tường 1.5 HP')).toBe('aircon');
  expect(requestServiceCategory('Vệ sinh nhà cuối tuần')).toBe('house-cleaning');
  expect(requestServiceCategory('Cần tư vấn chung')).toBe('other');
});

test('request views carry derived progress and omit unavailable fields', () => {
  const views = toRequestViews({ requests: [{ ...request, order_reference: 'NS-7K4M-9Q2D-3C5F' }], quotes: [quote()], activity: emptyActivity }, now);
  expect(views).toHaveLength(1);
  expect(views[0]).toMatchObject({ id: 'r1', orderReference: 'NS-7K4M-9Q2D-3C5F', title: 'Sửa vòi nước bồn rửa', service: 'plumbing', status: 'Có báo giá mới', quoteCount: 1, step: 1, createdLabel: '3 giờ trước', meta: 'Gửi 3 giờ trước' });
  expect(views[0]?.location).toBeUndefined();
  expect(views[0]?.photoCount).toBeUndefined();
  expect(views[0]?.worker).toBeUndefined();
});

test('request views carry known photos, the stored location and the worker of the job', () => {
  const source = { uri: 'https://x/a.jpg', headers: { Authorization: 'Bearer t' } };
  const [counted] = toRequestViews({ requests: [request], quotes: [], activity: emptyActivity, photos: new Map([['r1', [source, source, source]]]) }, now);
  expect(counted?.photoCount).toBe(3);
  expect(counted?.photos).toEqual([source, source, source]);
  const [other] = toRequestViews({ requests: [{ ...request, description: 'Dọn sân thượng', service_id: 'other' }], quotes: [], activity: emptyActivity }, now);
  expect(other?.nextAction).toMatch(/Nhân viên NestScout.*đồng ý giá.*tìm thợ.*thợ xác nhận/);
  expect(other?.nextAction).not.toContain('nhờ Kael');
  const [filed] = toRequestViews({ requests: [{ ...request, description: 'Treo tivi, có ổ điện sẵn', service_id: 'minor-repair', photo_note: 'Tường gạch.' }], quotes: [], activity: emptyActivity }, now);
  expect(filed).toMatchObject({ service: 'minor-repair', photoNote: 'Tường gạch.' });
  const [none] = toRequestViews({ requests: [request], quotes: [], activity: emptyActivity, photos: new Map() }, now);
  expect(none?.photoCount).toBe(0);
  expect(none?.photos).toEqual([]);
  const located: ServiceRequest = { ...request, location: '12 Nguyễn Huệ, Quận 1' };
  const workers = [
    { job_id: 'j1', request_id: 'r1', profile_id: 'p1', display_name: 'Thợ Minh', saved: true, review_rating: 4, listed: true },
    { job_id: 'j9', request_id: 'other', profile_id: 'p9', display_name: 'Thợ khác', saved: false, review_rating: null, listed: true },
  ];
  const [view] = toRequestViews({ requests: [located], quotes: [], activity: emptyActivity, workers }, now);
  expect(view?.location).toBe('12 Nguyễn Huệ, Quận 1');
  expect(view?.worker).toEqual({ jobId: 'j1', profileId: 'p1', name: 'Thợ Minh', saved: true, rating: 4, listed: true });
});

test('quote items expose status, expiry and superseded versions and drop quotes for unknown requests', () => {
  const accepted = quote({ id: 'qa', version: 1, accepted_at: hoursAgo(1) });
  const superseded = quote({ id: 'qs', version: 1 });
  const latest = quote({ id: 'ql', version: 2 });
  const items = toQuoteItems([request], [superseded, latest], now);
  expect(items.find(item => item.id === 'qs')).toMatchObject({ expiresLabel: 'Đã được thay bằng phiên bản 2', status: 'pending', expired: false });
  expect(items.find(item => item.id === 'ql')?.expiresLabel).toMatch(/^Hiệu lực đến /);
  expect(toQuoteItems([request], [accepted], now)[0]).toMatchObject({ status: 'accepted', expiresLabel: 'Đã chấp nhận', basis: 'local_fixture', amountMinor: 450000 });
  expect(toQuoteItems([request], [quote({ rejected_at: hoursAgo(1) })], now)[0]).toMatchObject({ status: 'rejected', expiresLabel: 'Đã từ chối' });
  expect(toQuoteItems([request], [quote({ expires_at: hoursAgo(1) })], now)[0]).toMatchObject({ expired: true, expiresLabel: 'Đã hết hạn' });
  expect(toQuoteItems([request], [quote({ request_id: 'other' })], now)).toEqual([]);
});

test('the quote answered last is listed first', () => {
  const quotes = [quote({ id: 'old', accepted_at: hoursAgo(9) }), quote({ id: 'refused', rejected_at: hoursAgo(5) }), quote({ id: 'fresh', accepted_at: hoursAgo(1) })];
  expect(toQuoteItems([request], quotes, now).map(item => item.id)).toEqual(['fresh', 'refused', 'old']);
});

test('actionable quote count uses the latest version per known request', () => {
  const second: ServiceRequest = { id: 'r2', description: 'Lắp đèn', location: '', created_at: hoursAgo(2) };
  const quotes = [
    quote({ id: 'a1', version: 1 }),
    quote({ id: 'a2', version: 2, rejected_at: hoursAgo(1) }),
    quote({ id: 'b1', request_id: 'r2' }),
    quote({ id: 'c1', request_id: 'unknown' }),
  ];
  expect(countActionableQuotes([request, second], quotes, now)).toBe(1);
});

function notification(overrides: Partial<CustomerNotification> = {}): CustomerNotification {
  return { id: 'n1', kind: 'quote_received', request_id: 'r1', title: 'Báo giá mới', body: 'Nội dung', created_at: hoursAgo(1), read_at: null, ...overrides };
}

test('notification items carry the request, unread state and icon', () => {
  const items = toNotificationItems([notification(), notification({ id: 'n2', kind: 'job_completed', read_at: hoursAgo(0), created_at: hoursAgo(40) }), notification({ id: 'n3', kind: 'signature_requested' })], now);
  expect(items[0]).toMatchObject({ id: 'n1', icon: 'receipt', kind: 'quote_received', unread: true, requestId: 'r1', time: '1 giờ trước', today: true });
  expect(items[1]).toMatchObject({ id: 'n2', icon: 'check', kind: 'job_completed', unread: false, today: false, time: 'Hôm qua' });
  expect(items[2]).toMatchObject({ icon: 'compose', requestId: 'r1', kind: 'signature_requested' });
});

test('unread notifications are counted', () => {
  expect(countUnreadNotifications([notification(), notification({ id: 'n2', read_at: hoursAgo(0) }), notification({ id: 'n3' })])).toBe(2);
});

function savedRecord(overrides: Partial<SavedWorkerRecord> = {}): SavedWorkerRecord {
  return {
    profile_id: 'p1', display_name: 'Thợ Minh', trade: 'Thợ nước', area: 'Quận 7', experience_years: 8, skills: ['Sửa vòi'], service_areas: ['Quận 7'],
    saved_at: hoursAgo(30), review_count: 2, rating_average: 4.5, completed_jobs: 3,
    strengths: [{ label: 'Đúng giờ', count: 2 }],
    reviews: [{ id: 'v1', author: 'Chị A.', service: 'Sửa vòi', text: 'Tốt', created_at: hoursAgo(50) }], basis: 'local_fixture', ...overrides,
  };
}

test('saved workers use the opaque profile id and relative labels', () => {
  const [worker] = toSavedWorkers([savedRecord()], now);
  expect(worker).toMatchObject({ id: 'p1', name: 'Thợ Minh', savedLabel: 'Đã lưu hôm qua', experienceYears: 8, reviewCount: 2, ratingAverage: 4.5, completedJobs: 3 });
  expect(worker?.reviews).toEqual([{ id: 'v1', author: 'Chị A.', time: '2 ngày trước', service: 'Sửa vòi', text: 'Tốt' }]);
});

function summary(overrides: Partial<DispatchSummary> = {}): DispatchSummary {
  return { requestId: 'r1', state: 'no_match', openInvites: 0, earliestExpiry: null, rounds: 1, canRetry: true, canCancel: true, canReclassify: false, canReassign: false, reassignAt: null, jobStage: null, canEscalate: false, escalateAt: null, escalatedAt: null, escalationStatus: null, escalationResolution: null, nextRetryAt: null, retriesLeft: 2, lastOutcome: null, ...overrides };
}

const acceptedQuote = quote({ accepted_at: hoursAgo(1) });

test('an accepted request with live offers says how many workers were invited and until when', () => {
  const searching = summary({ state: 'searching', openInvites: 2, earliestExpiry: hoursAhead(1), canRetry: false });
  const progress = deriveRequestProgress([acceptedQuote], undefined, now, searching);
  expect(progress).toMatchObject({ step: 3, stage: 'waiting', status: 'Đã mời 2 thợ', dispatch: { canRetry: false, canCancel: true } });
  expect(progress.nextAction).toMatch(/^Chờ thợ nhận việc\. Lời mời hết hạn lúc \d{2}:\d{2}\.$/);
  expect(deriveRequestProgress([acceptedQuote], undefined, now, summary({ state: 'searching', openInvites: 1 })).nextAction).toBe('Chờ thợ nhận việc.');
});

test('no matching worker is reported as such with the actions that are open', () => {
  const retryable = deriveRequestProgress([acceptedQuote], undefined, now, summary());
  expect(retryable).toMatchObject({ step: 3, stage: 'waiting', status: 'Chưa có thợ phù hợp', dispatch: { canRetry: true, canCancel: true } });
  expect(retryable.nextAction).toContain('Bạn có thể mời thợ lại hoặc hủy yêu cầu.');
  const cooling = deriveRequestProgress([acceptedQuote], undefined, now, summary({ canRetry: false }));
  expect(cooling.nextAction).toContain('sau ít phút');
});

test('every offer ending without a worker is reported as exhausted', () => {
  expect(deriveRequestProgress([acceptedQuote], undefined, now, summary({ state: 'exhausted', rounds: 3 }))).toMatchObject({ status: 'Chưa có thợ nhận việc', dispatch: { canRetry: true, canCancel: true } });
});

test('lapsed offers awaiting the sweep read as an update in progress', () => {
  const progress = deriveRequestProgress([acceptedQuote], undefined, now, summary({ state: 'recovering', openInvites: 1, canRetry: false }));
  expect(progress).toMatchObject({ status: 'Đang cập nhật lời mời', dispatch: { canRetry: false, canCancel: true } });
});

test('a request without a service category asks for one and offers reclassification', () => {
  const progress = deriveRequestProgress([acceptedQuote], undefined, now, summary({ state: 'needs_service', canRetry: false, canReclassify: true }));
  expect(progress).toMatchObject({ status: 'Cần chọn loại dịch vụ', dispatch: { canReclassify: true } });
});

test('an exhausted retry budget and a cooldown are explained instead of hidden', () => {
  const spent = deriveRequestProgress([acceptedQuote], undefined, now, summary({ canRetry: false, retriesLeft: 0 }));
  expect(spent.nextAction).toContain('Đã hết lượt mời lại.');
  const waiting = deriveRequestProgress([acceptedQuote], undefined, now, summary({ canRetry: false, nextRetryAt: hoursAhead(1) }));
  expect(waiting.nextAction).toMatch(/Bạn có thể mời thợ lại sau \d{2}:\d{2} hoặc hủy yêu cầu\./);
});

test('an accepted request that was never dispatched can only be cancelled', () => {
  const progress = deriveRequestProgress([acceptedQuote], undefined, now, summary({ state: 'not_dispatched', rounds: 0, canRetry: false }));
  expect(progress).toMatchObject({ status: 'Chưa chuyển cho thợ', dispatch: { canRetry: false, canCancel: true } });
});

test('an assigned job wins over any dispatch summary', () => {
  const progress = deriveRequestProgress([acceptedQuote], job('assigned'), now, summary({ state: 'assigned', canCancel: false, canRetry: false }));
  expect(progress).toMatchObject({ step: 4, stage: 'active', status: 'Đã có thợ nhận việc' });
  expect(progress.dispatch).toBeUndefined();
});

test('an assigned job offers a handover only once the dispatch summary allows it', () => {
  const ready = deriveRequestProgress([acceptedQuote], job('assigned'), now, summary({ state: 'assigned', canCancel: false, canRetry: false, canReassign: true, reassignAt: '2026-11-12T10:00:00.000Z' }));
  expect(ready.dispatch).toEqual({ canRetry: false, canCancel: false, canReassign: true, reassignAt: '2026-11-12T10:00:00.000Z', canEscalate: false, escalateAt: null, escalatedAt: null, escalationStatus: null, escalationResolution: null });
  const waiting = deriveRequestProgress([acceptedQuote], job('assigned'), now, summary({ state: 'assigned', canCancel: false, canRetry: false, reassignAt: '2026-11-12T10:00:00.000Z' }));
  expect(waiting.dispatch).toMatchObject({ canReassign: false, reassignAt: '2026-11-12T10:00:00.000Z' });
  const working = deriveRequestProgress([acceptedQuote], job('working'), now, summary({ state: 'assigned', canCancel: false, canRetry: false }));
  expect(working.dispatch).toBeUndefined();
  const cancellable = deriveRequestProgress([acceptedQuote], job('assigned'), now, summary({ state: 'assigned', canCancel: true, canRetry: false }));
  expect(cancellable.dispatch).toMatchObject({ canCancel: true, assigned: true });
});

test('a worker on site is never offered a handover and gets the escalation path instead', () => {
  const open = deriveRequestProgress([acceptedQuote], job('arrived'), now, summary({ state: 'assigned', canCancel: false, canRetry: false, jobStage: 'arrived', canEscalate: true, escalateAt: '2026-11-12T10:00:00.000Z' }));
  expect(open.dispatch).toMatchObject({ canReassign: false, canEscalate: true, escalateAt: '2026-11-12T10:00:00.000Z', escalatedAt: null });
  const raised = deriveRequestProgress([acceptedQuote], job('arrived'), now, summary({ state: 'assigned', canCancel: false, canRetry: false, jobStage: 'arrived', escalatedAt: '2026-11-12T11:00:00.000Z' }));
  expect(raised.dispatch).toMatchObject({ canReassign: false, canEscalate: false, escalatedAt: '2026-11-12T11:00:00.000Z' });
});

test('a request that is still awaiting its quote keeps its quote copy and can be cancelled', () => {
  const progress = deriveRequestProgress([quote()], undefined, now, summary({ state: 'awaiting_acceptance', rounds: 0, canRetry: false }));
  expect(progress).toMatchObject({ status: 'Có báo giá mới', quoteCount: 1, dispatch: { canRetry: false, canCancel: true } });
});

test('request views carry the closed state and the open actions from the summary', () => {
  const cancelled = toRequestViews({ requests: [request], quotes: [acceptedQuote], activity: emptyActivity, dispatch: new Map([['r1', summary({ state: 'cancelled', canRetry: false, canCancel: false })]]) }, now);
  expect(cancelled[0]).toMatchObject({ closed: 'cancelled', stage: 'done', step: 0, status: 'Đã hủy yêu cầu' });
  expect(cancelled[0]?.dispatch).toBeUndefined();
  const open = toRequestViews({ requests: [request], quotes: [acceptedQuote], activity: emptyActivity, dispatch: new Map([['r1', summary()]]) }, now);
  expect(open[0]).toMatchObject({ status: 'Chưa có thợ phù hợp', dispatch: { canRetry: true, canCancel: true } });
  expect(open[0]?.closed).toBeUndefined();
});

test('the operator notice opens the incident queue and customer resolution notices open the request', () => {
  const base = { request_id: 'r1', title: 't', body: 'b', created_at: '2026-11-02T09:00:00Z', read_at: null };
  const items = toNotificationItems([{ ...base, id: 'a', kind: 'escalation_received' }, { ...base, id: 'b', kind: 'escalation_resolved' }], now);
  expect(items[0]).toMatchObject({ target: 'operator-escalations', requestId: 'r1', icon: 'help' });
  expect(items[1]).toMatchObject({ requestId: 'r1', icon: 'check' });
  expect(items[1]?.target).toBeUndefined();
});

test('Customer sees the held Worker before payment, without falsely showing an assigned job', () => {
  const hold = { id: 'hold-1', request_id: 'r1', quote_id: 'q1', quote_version: 1, worker_id: 'worker-1',
    scope: 'Thay vòi', amount_minor: 450000, currency: 'VND' as const, expires_at: hoursAhead(1) };
  const [view] = toRequestViews({ requests: [request], quotes: [quote({ accepted_at: hoursAgo(1) })], activity: emptyActivity, holds: [hold] }, now);
  expect(view).toMatchObject({ stage: 'waiting', status: 'Thợ đã đồng ý giữ lịch', step: 3 });
  expect(view?.nextAction).toContain('Đơn chưa xác nhận');
  expect(view?.nextAction).not.toContain('Đã thanh toán');
  expect(view?.bookingHold).toEqual({ expiresAt: hoursAhead(1), agreedAmountMinor: 450000, currency: 'VND' });
});

test('a paused job asks the customer only once the worker wants to go on, and keeps that work had started', () => {
  const card = { job_id: 'j1', request_id: 'r1', profile_id: 'p1', display_name: 'Thợ Minh', saved: false, review_rating: null, listed: true };
  const view = (patch: object) => toRequestViews({ requests: [request], quotes: [], workers: [card], activity: { ...emptyActivity, jobs: [job('paused')],
    pauses: [{ job_id: 'j1', category: 'ordinary_interruption' as const, resume_requested: false, safety_cleared: false, ...patch }] } }, now)[0];
  expect(view({})).toMatchObject({ status: 'Công việc đang tạm dừng' });
  expect(view({})?.awaitingResume).toBeUndefined();
  expect(view({})?.worker?.started).toBeUndefined();
  expect(view({ resume_requested: true, started: true })).toMatchObject({ status: 'Thợ xin làm tiếp', awaitingResume: true, worker: { started: true } });
});

test('an itemized price waiting for the customer replaces the job status until it is decided', () => {
  const change = { id: 'c1', job_id: 'j1', sequence: 1, old_scope: 'Sửa vòi', old_amount_minor: 600000, new_scope: 'Thay vòi', new_amount_minor: 1000000, currency: 'VND' as const,
    rationale: 'Vòi hỏng', basis: 'worker_itemized' as const, decision: 'pending' as const, labour_minor: 600000, materials: [] };
  const view = (patch: object, stage = 'arrived') => toRequestViews({ requests: [request], quotes: [], activity: { ...emptyActivity, jobs: [job(stage)], changes: [{ ...change, ...patch }] } }, now)[0];
  expect(view({})).toMatchObject({ status: 'Thợ gửi báo giá mới', awaitingScope: true });
  expect(view({ decision: 'approved' })).toMatchObject({ status: 'Thợ đã đến nơi' });
  expect(view({ basis: 'kael_evidence' })).toMatchObject({ status: 'Thợ đã đến nơi' });
  expect(view({}, 'submitted')).toMatchObject({ status: 'Chờ bạn nghiệm thu' });
});
