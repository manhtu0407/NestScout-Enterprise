import { authenticatedRequest } from '@/lib/authenticated-rest';
import { consentResume, readCustomerActivity } from './customer-activity-repository';
import { readJobReports } from './job-reports';
import { readScopeChanges } from './scope-changes';
import { WorkflowError } from './workflow-error';

jest.mock('@/lib/authenticated-rest', () => ({ authenticatedRequest: jest.fn() }));
jest.mock('./job-reports', () => ({ readJobReports: jest.fn() }));
jest.mock('./scope-changes', () => ({ readScopeChanges: jest.fn() }));

const requestId = '10000000-0000-4000-8000-000000000001';
const jobId = '50000000-0000-4000-8000-000000000001';

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(readJobReports).mockResolvedValue([]);
  jest.mocked(readScopeChanges).mockResolvedValue([]);
});

test('a job changing while its related projections load is not published as one snapshot', async () => {
  let reads = 0;
  jest.mocked(authenticatedRequest).mockImplementation(async (_user, path) => {
    const data = path.startsWith('service_jobs?')
      ? [{ id: jobId, request_id: requestId, stage: 'working', version: ++reads }]
      : [];
    return { ok: true, json: async () => data } as Response;
  });
  await expect(readCustomerActivity('customer-a', [requestId], new AbortController().signal))
    .rejects.toThrow('Activity changed during refresh');
});

test('matching job versions permit the persisted order reference and scoped projections to be returned', async () => {
  const job = { id: jobId, request_id: requestId, stage: 'working', version: 2, order_reference: 'NS-7K4M-9Q2D-3C5F' };
  jest.mocked(authenticatedRequest).mockImplementation(async (_user, path) => {
    const data = path.startsWith('service_jobs?')
      ? [job]
      : [];
    return { ok: true, json: async () => data } as Response;
  });
  const result = await readCustomerActivity('customer-a', [requestId], new AbortController().signal);
  expect(result.jobs).toEqual([job]);
});

const pausedJob = { id: jobId, request_id: requestId, stage: 'paused', version: 5 };
const pauseRow = (overrides: Record<string, unknown> = {}) => ({
  job_id: jobId, category: 'ordinary_interruption', prior_stage: 'working', paused_from_version: 4, resume_requested: false, safety_cleared: false, created_at: '2026-10-28T10:00:00Z', ...overrides,
});

const activityWith = (jobs: unknown[], pauses: unknown, pauseStatus = 200) => jest.mocked(authenticatedRequest).mockImplementation(async (_user, path) => {
  if (path === 'rpc/customer_pauses') return { ok: pauseStatus === 200, status: pauseStatus, json: async () => pauses } as Response;
  return { ok: true, json: async () => path.startsWith('service_jobs?') ? jobs : [] } as Response;
});

const caseId = '60000000-0000-4000-8000-000000000001';
const caseStatusRow = (overrides: Record<string, unknown> = {}) => ({ case_id: caseId, job_id: jobId, request_id: requestId, kind: 'dispute', status: 'open', outcome: null, reason: 'Still leaking', opened_at: '2026-11-01T08:00:00Z', resolved_at: null, ...overrides });
const withCases = (statuses: unknown) => jest.mocked(authenticatedRequest).mockImplementation(async (_user, path) => {
  if (path === 'rpc/my_service_cases') return { ok: true, status: 200, json: async () => statuses } as Response;
  if (path === 'rpc/customer_pauses') return { ok: true, status: 200, json: async () => [] } as Response;
  if (path.startsWith('service_cases?')) return { ok: true, json: async () => [{ id: caseId, job_id: jobId, kind: 'dispute', reason: 'Still leaking' }] } as Response;
  return { ok: true, json: async () => path.startsWith('service_jobs?') ? [{ id: jobId, request_id: requestId, stage: 'submitted', version: 3 }] : [] } as Response;
});

test('the outcome of a support case is merged from the case status function', async () => {
  withCases([caseStatusRow({ status: 'resolved', outcome: 'accepted', resolved_at: '2026-11-02T08:00:00Z' })]);
  const result = await readCustomerActivity('customer-a', [requestId], new AbortController().signal);
  expect(result.cases).toEqual([{ id: caseId, job_id: jobId, kind: 'dispute', reason: 'Still leaking', status: 'resolved', outcome: 'accepted' }]);
});

test('an open support case reports no outcome', async () => {
  withCases([caseStatusRow()]);
  const result = await readCustomerActivity('customer-a', [requestId], new AbortController().signal);
  expect(result.cases).toEqual([{ id: caseId, job_id: jobId, kind: 'dispute', reason: 'Still leaking', status: 'open', outcome: null }]);
});

test('a case that the status function does not list keeps no status instead of inventing one', async () => {
  withCases([]);
  const result = await readCustomerActivity('customer-a', [requestId], new AbortController().signal);
  expect(result.cases).toEqual([{ id: caseId, job_id: jobId, kind: 'dispute', reason: 'Still leaking' }]);
});

test.each([
  ['an open case that claims an outcome', caseStatusRow({ outcome: 'accepted' })],
  ['a resolved case without an outcome', caseStatusRow({ status: 'resolved' })],
  ['an unknown outcome', caseStatusRow({ status: 'resolved', outcome: 'refunded' })],
  ['an unknown status', caseStatusRow({ status: 'closed' })],
  ['a row that is not an object', 'row'],
])('%s is rejected as an invalid case list', async (_label, bad) => {
  withCases([bad]);
  await expect(readCustomerActivity('customer-a', [requestId], new AbortController().signal)).rejects.toThrow('Invalid cases');
});

test('a failing case status function fails the whole activity read', async () => {
  jest.mocked(authenticatedRequest).mockImplementation(async (_user, path) => {
    if (path === 'rpc/my_service_cases') return { ok: false, status: 500, json: async () => ({}), clone: () => ({ json: async () => ({}) }) } as unknown as Response;
    if (path === 'rpc/customer_pauses') return { ok: true, status: 200, json: async () => [] } as Response;
    return { ok: true, json: async () => path.startsWith('service_jobs?') ? [{ id: jobId, request_id: requestId, stage: 'submitted', version: 3 }] : [] } as Response;
  });
  await expect(readCustomerActivity('customer-a', [requestId], new AbortController().signal)).rejects.toBeDefined();
});

test('open pauses are read for the paused jobs of the Customer', async () => {
  activityWith([pausedJob], [pauseRow({ resume_requested: true })]);
  const result = await readCustomerActivity('customer-a', [requestId], new AbortController().signal);
  expect(result.pauses).toEqual([{ job_id: jobId, category: 'ordinary_interruption', resume_requested: true, safety_cleared: false, started: true }]);
  const call = jest.mocked(authenticatedRequest).mock.calls.find(([, path]) => path === 'rpc/customer_pauses');
  expect(call?.[2]?.method).toBe('POST');
});

test('a cleared safety stop is read with its clearance and resume request', async () => {
  activityWith([pausedJob], [pauseRow({ category: 'safety_concern', prior_stage: 'arrived', safety_cleared: true, resume_requested: true })]);
  const result = await readCustomerActivity('customer-a', [requestId], new AbortController().signal);
  expect(result.pauses).toEqual([{ job_id: jobId, category: 'safety_concern', resume_requested: true, safety_cleared: true }]);
});

test('no pause request is made when the Customer has no job', async () => {
  activityWith([], []);
  const result = await readCustomerActivity('customer-a', [requestId], new AbortController().signal);
  expect(result.pauses).toEqual([]);
  expect(jest.mocked(authenticatedRequest).mock.calls.some(([, path]) => path === 'rpc/customer_pauses')).toBe(false);
});

test.each([
  ['a row that is not an object', 'row'],
  ['an unknown category', pauseRow({ category: 'holiday' })],
  ['a request flag that is not a boolean', pauseRow({ resume_requested: 1 })],
  ['a safety stop that claims a resume request before it was cleared', pauseRow({ category: 'safety_concern', resume_requested: true })],
  ['an ordinary pause that claims a safety clearance', pauseRow({ safety_cleared: true })],
  ['a clearance flag that is not a boolean', pauseRow({ safety_cleared: 'yes' })],
  ['a missing clearance flag', pauseRow({ safety_cleared: undefined })],
  ['an unknown prior stage', pauseRow({ prior_stage: 'submitted' })],
  ['a job that is not in the activity', pauseRow({ job_id: '50000000-0000-4000-8000-0000000000ff' })],
])('%s is rejected as invalid', async (_label, bad) => {
  activityWith([pausedJob], [bad]);
  await expect(readCustomerActivity('customer-a', [requestId], new AbortController().signal)).rejects.toThrow('Invalid pauses');
});

test('a pause for a job that is not paused is rejected', async () => {
  activityWith([{ ...pausedJob, stage: 'working' }], [pauseRow()]);
  await expect(readCustomerActivity('customer-a', [requestId], new AbortController().signal)).rejects.toThrow('Invalid pauses');
});

test('a paused job without a pause row and duplicate rows are rejected', async () => {
  activityWith([pausedJob], []);
  await expect(readCustomerActivity('customer-a', [requestId], new AbortController().signal)).rejects.toThrow('Invalid pauses');
  activityWith([pausedJob], [pauseRow(), pauseRow()]);
  await expect(readCustomerActivity('customer-a', [requestId], new AbortController().signal)).rejects.toThrow('Invalid pauses');
});

test('a body that is not a list, a full page and a refused read are reported', async () => {
  activityWith([pausedJob], { not: 'a list' });
  await expect(readCustomerActivity('customer-a', [requestId], new AbortController().signal)).rejects.toThrow('Invalid pauses');
  activityWith([pausedJob], Array.from({ length: 1000 }, () => pauseRow()));
  await expect(readCustomerActivity('customer-a', [requestId], new AbortController().signal)).rejects.toThrow('Result may be truncated');
  activityWith([pausedJob], { code: '42501' }, 403);
  await expect(readCustomerActivity('customer-a', [requestId], new AbortController().signal)).rejects.toBeInstanceOf(WorkflowError);
});

test('consent sends the exact job and version and expects the next version', async () => {
  jest.mocked(authenticatedRequest).mockResolvedValue({ ok: true, json: async () => 6 } as Response);
  await consentResume('customer-a', pausedJob, new AbortController().signal);
  const [, path, init] = jest.mocked(authenticatedRequest).mock.calls[0] ?? [];
  expect(path).toBe('rpc/consent_service_resume');
  expect(JSON.parse(String(init?.body))).toEqual({ p_job_id: jobId, p_version: 5 });
  jest.mocked(authenticatedRequest).mockResolvedValue({ ok: true, json: async () => 9 } as Response);
  await expect(consentResume('customer-a', pausedJob, new AbortController().signal)).rejects.toThrow('Invalid result');
});

test('refused consent keeps its classification', async () => {
  jest.mocked(authenticatedRequest).mockResolvedValue({ ok: false, status: 400, json: async () => ({ code: '40001', message: 'stale job' }) } as Response);
  await expect(consentResume('customer-a', pausedJob, new AbortController().signal)).rejects.toMatchObject({ failure: 'stale' });
});

const termsRow = (overrides: Record<string, unknown> = {}) => ({ job_id: jobId, review_due_at: '2026-12-25T07:30:00Z', auto_accepted: false, revision_used: true, warranty_until: null, ...overrides });
const withTerms = (status: number, terms: unknown) => jest.mocked(authenticatedRequest).mockImplementation(async (_user, path) => {
  if (path === 'rpc/service_job_terms') return { ok: status === 200, status, json: async () => terms } as Response;
  return { ok: true, status: 200, json: async () => path.startsWith('service_jobs?') ? [{ id: jobId, request_id: requestId, stage: 'submitted', version: 3 }] : [] } as Response;
});

test('the acceptance deadline and used rework are attached to the job, and a backend without them still loads', async () => {
  withTerms(200, [termsRow()]);
  const known = await readCustomerActivity('customer-a', [requestId], new AbortController().signal);
  expect(known.jobs[0]?.terms).toEqual({ review_due_at: '2026-12-25T07:30:00Z', auto_accepted: false, revision_used: true, warranty_until: null });
  withTerms(404, {});
  const older = await readCustomerActivity('customer-a', [requestId], new AbortController().signal);
  expect(older.jobs[0]).not.toHaveProperty('terms');
});

test.each([
  ['terms of a job outside the activity', termsRow({ job_id: '50000000-0000-4000-8000-0000000000ff' })],
  ['a deadline that is not a time', termsRow({ review_due_at: 'soon' })],
  ['a rework flag that is not a boolean', termsRow({ revision_used: 1 })],
])('%s are rejected', async (_label, bad) => {
  withTerms(200, [bad]);
  await expect(readCustomerActivity('customer-a', [requestId], new AbortController().signal)).rejects.toThrow('Invalid job terms');
});
