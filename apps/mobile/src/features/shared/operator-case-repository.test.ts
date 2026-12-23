import {
  caseOutcomesByKind, claimOperatorServiceCase, escalateOperatorServiceCase, readOperatorCaseAudit, readOperatorServiceCases,
  releaseOperatorServiceCase, resolveOperatorServiceCase,
} from './operator-case-repository';
import { WorkflowError } from './workflow-error';

const mockGetSession = jest.fn();
jest.mock('@/lib/supabase-client', () => ({ getSupabaseClient: () => ({ auth: { getSession: mockGetSession } }) }));
jest.mock('@/lib/config', () => ({
  loadConfig: () => ({ supabaseUrl: 'http://127.0.0.1:54321', supabasePublishableKey: 'public-key' }),
}));

const caseId = '11111111-1111-4111-8111-111111111111';
const jobId = '44444444-4444-4444-8444-444444444444';
const key = '33333333-3333-4333-8333-333333333333';
const signal = new AbortController().signal;

function row(overrides: Record<string, unknown> = {}) {
  return {
    case_id: caseId, job_id: jobId, kind: 'dispute', reason: 'Vẫn còn rò nước', job_stage: 'submitted', opened_at: '2026-11-13T09:00:00.000Z',
    escalated_at: null, claimed_by_me: false, claimed_by_other: false, claim_expires_at: null, ...overrides,
  };
}

function respond(body: unknown, ok = true, status = 200) {
  jest.mocked(global.fetch).mockResolvedValueOnce({ ok, status, json: async () => body } as Response);
}

function sentBody(index = 0): Record<string, unknown> {
  const call = jest.mocked(global.fetch).mock.calls[index];
  return JSON.parse(String(call?.[1]?.body));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'operator-a' }, access_token: 'token-a' } }, error: null });
  global.fetch = jest.fn();
});

test('open cases are read through the operator function and mapped', async () => {
  respond([row(), row({ kind: 'aftercare', job_stage: 'completed', escalated_at: '2026-11-13T09:30:00.000Z', claimed_by_me: true, claim_expires_at: '2026-11-13T10:00:00.000Z' })]);
  await expect(readOperatorServiceCases('operator-a', signal)).resolves.toEqual([
    { caseId, jobId, kind: 'dispute', reason: 'Vẫn còn rò nước', jobStage: 'submitted', openedAt: '2026-11-13T09:00:00.000Z', escalatedAt: null, claimedByMe: false, claimedByOther: false, claimExpiresAt: null },
    { caseId, jobId, kind: 'aftercare', reason: 'Vẫn còn rò nước', jobStage: 'completed', openedAt: '2026-11-13T09:00:00.000Z', escalatedAt: '2026-11-13T09:30:00.000Z', claimedByMe: true, claimedByOther: false, claimExpiresAt: '2026-11-13T10:00:00.000Z' },
  ]);
  expect(global.fetch).toHaveBeenCalledWith('http://127.0.0.1:54321/rest/v1/rpc/operator_open_service_cases', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer token-a' }) }));
});

test.each([
  ['a row that is not an object', 'row'],
  ['an unknown kind', row({ kind: 'complaint' })],
  ['an unknown job stage', row({ job_stage: 'archived' })],
  ['an invalid opening time', row({ opened_at: 'soon' })],
  ['a case held by both me and another operator', row({ claimed_by_me: true, claimed_by_other: true, claim_expires_at: '2026-11-13T10:00:00.000Z' })],
  ['a claim without a lease end', row({ claimed_by_other: true })],
  ['a lease end without a claim', row({ claim_expires_at: '2026-11-13T10:00:00.000Z' })],
  ['a missing claim flag', row({ claimed_by_me: undefined })],
])('%s is rejected as invalid', async (_label, bad) => {
  respond([bad]);
  await expect(readOperatorServiceCases('operator-a', signal)).rejects.toThrow('Invalid case response');
});

test('a response above the row limit is rejected instead of truncated silently', async () => {
  respond(Array.from({ length: 201 }, () => row()));
  await expect(readOperatorServiceCases('operator-a', signal)).rejects.toThrow('Invalid case response');
});

test('an account that is not an operator is refused rather than shown an empty queue', async () => {
  respond({ code: '42501', message: 'operator required' }, false, 403);
  await expect(readOperatorServiceCases('operator-a', signal)).rejects.toBeInstanceOf(WorkflowError);
});

test('the audit trail is read for the case and mapped', async () => {
  respond([
    { event: 'opened', actor_id: 'customer-1', detail: { kind: 'dispute' }, created_at: '2026-11-13T09:00:00.000Z' },
    { event: 'resolved', actor_id: null, detail: null, created_at: '2026-11-13T11:00:00.000Z' },
  ]);
  await expect(readOperatorCaseAudit('operator-a', caseId, signal)).resolves.toEqual([
    { event: 'opened', actorId: 'customer-1', detail: { kind: 'dispute' }, createdAt: '2026-11-13T09:00:00.000Z' },
    { event: 'resolved', actorId: null, detail: {}, createdAt: '2026-11-13T11:00:00.000Z' },
  ]);
  expect(sentBody()).toEqual({ p_case_id: caseId });
});

test.each([
  ['an unknown event', { event: 'deleted', actor_id: null, detail: {}, created_at: '2026-11-13T09:00:00.000Z' }],
  ['an invalid time', { event: 'opened', actor_id: null, detail: {}, created_at: 'x' }],
  ['a numeric actor', { event: 'opened', actor_id: 7, detail: {}, created_at: '2026-11-13T09:00:00.000Z' }],
])('%s in the audit trail is rejected', async (_label, bad) => {
  respond([bad]);
  await expect(readOperatorCaseAudit('operator-a', caseId, signal)).rejects.toThrow('Invalid audit response');
});

test('a claim sends the keyed case and requires the confirmed lease', async () => {
  respond({ case_id: caseId, claimed_until: '2026-11-13T10:00:00.000Z', duplicate: false });
  await expect(claimOperatorServiceCase('operator-a', caseId, key, signal)).resolves.toBeUndefined();
  expect(sentBody()).toEqual({ p_case_id: caseId, p_key: key });
  respond({ case_id: key, claimed_until: '2026-11-13T10:00:00.000Z' });
  await expect(claimOperatorServiceCase('operator-a', caseId, key, signal)).rejects.toThrow('Invalid claim response');
  respond({ case_id: caseId, claimed_until: 'never' });
  await expect(claimOperatorServiceCase('operator-a', caseId, key, signal)).rejects.toThrow('Invalid claim response');
});

test('a case claimed by someone else is a definitive refusal', async () => {
  respond({ code: '40001', message: 'case claimed' }, false, 409);
  await expect(claimOperatorServiceCase('operator-a', caseId, key, signal)).rejects.toBeInstanceOf(WorkflowError);
});

test('a release needs a boolean answer', async () => {
  respond(true);
  await expect(releaseOperatorServiceCase('operator-a', caseId, signal)).resolves.toBeUndefined();
  respond({ released: true });
  await expect(releaseOperatorServiceCase('operator-a', caseId, signal)).rejects.toThrow('Invalid release response');
});

test('an escalation needs a note and a confirmed escalation', async () => {
  respond({ case_id: caseId, escalated: true, duplicate: false });
  await expect(escalateOperatorServiceCase('operator-a', caseId, '  Cần quản lý quyết định  ', key, signal)).resolves.toBeUndefined();
  expect(sentBody()).toEqual({ p_case_id: caseId, p_note: 'Cần quản lý quyết định', p_key: key });
  await expect(escalateOperatorServiceCase('operator-a', caseId, '   ', key, signal)).rejects.toThrow('Invalid escalation note');
  await expect(escalateOperatorServiceCase('operator-a', caseId, 'x'.repeat(501), key, signal)).rejects.toThrow('Invalid escalation note');
  respond({ case_id: caseId, escalated: false });
  await expect(escalateOperatorServiceCase('operator-a', caseId, 'note', key, signal)).rejects.toThrow('Invalid escalation response');
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

test('a resolution sends the outcome, the trimmed note and both money amounts', async () => {
  respond({ case_id: caseId, outcome: 'resolved', job_stage: 'completed', duplicate: false, refund_id: key, adjustment_minor: 0 });
  await expect(resolveOperatorServiceCase('operator-a', caseId, { outcome: 'resolved', note: ' Hoàn một phần ', refundMinor: 100000, adjustmentMinor: 0 }, key, signal)).resolves.toBeUndefined();
  expect(sentBody()).toEqual({ p_case_id: caseId, p_outcome: 'resolved', p_note: 'Hoàn một phần', p_key: key, p_refund_minor: 100000, p_adjustment_minor: 0 });
  respond({ case_id: caseId, outcome: 'resolved', job_stage: 'completed', duplicate: false, refund_id: null, adjustment_minor: 0 });
  await resolveOperatorServiceCase('operator-a', caseId, { outcome: 'resolved', note: 'Lỗi thợ', refundMinor: 0, adjustmentMinor: 0, workerFault: true }, key, signal);
  expect(sentBody(1)).toMatchObject({ p_worker_fault: true });
});

test.each([
  ['an empty note', { outcome: 'resolved' as const, note: ' ', refundMinor: 0, adjustmentMinor: 0 }],
  ['an overlong note', { outcome: 'resolved' as const, note: 'x'.repeat(2001), refundMinor: 0, adjustmentMinor: 0 }],
  ['a negative refund', { outcome: 'resolved' as const, note: 'ok', refundMinor: -1, adjustmentMinor: 0 }],
  ['a fractional refund', { outcome: 'resolved' as const, note: 'ok', refundMinor: 1.5, adjustmentMinor: 0 }],
  ['a negative adjustment', { outcome: 'accepted' as const, note: 'ok', refundMinor: 0, adjustmentMinor: -5 }],
])('%s is refused before any request is sent', async (_label, input) => {
  await expect(resolveOperatorServiceCase('operator-a', caseId, input, key, signal)).rejects.toThrow('Invalid resolution');
  expect(global.fetch).not.toHaveBeenCalled();
});

test('a resolution answer for another outcome is rejected', async () => {
  respond({ case_id: caseId, outcome: 'declined' });
  await expect(resolveOperatorServiceCase('operator-a', caseId, { outcome: 'resolved', note: 'ok', refundMinor: 0, adjustmentMinor: 0 }, key, signal)).rejects.toThrow('Invalid resolution response');
});

test('an already resolved case is a definitive refusal', async () => {
  respond({ code: '40001', message: 'case already resolved' }, false, 409);
  await expect(resolveOperatorServiceCase('operator-a', caseId, { outcome: 'resolved', note: 'ok', refundMinor: 0, adjustmentMinor: 0 }, key, signal)).rejects.toBeInstanceOf(WorkflowError);
});

test('each case kind offers only the outcomes the backend accepts', () => {
  expect(caseOutcomesByKind).toEqual({ dispute: ['accepted', 'revision_requested'], aftercare: ['resolved', 'declined'] });
});
