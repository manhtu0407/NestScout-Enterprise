import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { WorkflowError, consentResume, decideScope, decideSubmission, openAftercare, type CustomerJob, type JobPause, type Submission } from '@/features/shared';
import { deviceStorage } from '@/lib/device-storage';

import { CustomerJobActivity } from '@/features/shared';

jest.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000123' }));
jest.mock('@/lib/device-storage', () => ({ deviceStorage: {
  getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn(),
} }));
jest.mock('@/features/shared/customer-activity-repository', () => ({ consentResume: jest.fn(), decideScope: jest.fn(), decideSubmission: jest.fn(), openAftercare: jest.fn() }));

const submitted: CustomerJob = { id: 'job', request_id: 'request', stage: 'submitted', version: 2 };
const evidence: Submission = { id: 'submission', job_id: 'job', evidence: 'Fixed tap', decision: 'pending' };

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(deviceStorage.getItem).mockResolvedValue(null);
  jest.mocked(deviceStorage.setItem).mockResolvedValue();
  jest.mocked(deviceStorage.removeItem).mockResolvedValue();
});

test('Customer accepts the displayed submission and current job version', async () => {
  jest.mocked(decideSubmission).mockResolvedValue();
  await render(<CustomerJobActivity userId="customer-a" job={submitted} submissions={[evidence]} cases={[]} onRefresh={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Accept submitted work' }));
  await screen.findByText('Decision recorded. Check payment status separately.');
  expect(decideSubmission).toHaveBeenCalledWith('customer-a', 'submission', 2, 'accepted', null, expect.anything());
});

test('a dispute requires a reason and sends the current submission', async () => {
  jest.mocked(decideSubmission).mockResolvedValue();
  await render(<CustomerJobActivity userId="customer-a" job={submitted} submissions={[evidence]} cases={[]} onRefresh={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Open dispute' }));
  await screen.findByText('Explain the correction or dispute.');
  expect(decideSubmission).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Correction or support details'), 'Still leaking');
  await fireEvent.press(screen.getByRole('button', { name: 'Open dispute' }));
  await waitFor(() => expect(decideSubmission).toHaveBeenCalledWith('customer-a', 'submission', 2, 'disputed', 'Still leaking', expect.anything()));
});

test('uncertain aftercare retries the same operation key', async () => {
  jest.mocked(openAftercare).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce();
  await render(<CustomerJobActivity userId="customer-a" job={{ ...submitted, stage: 'completed' }} submissions={[]} cases={[]} onRefresh={() => undefined} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Open support case' })).toBeEnabled());
  await fireEvent.changeText(screen.getByLabelText('Correction or support details'), 'Follow-up');
  await fireEvent.press(screen.getByRole('button', { name: 'Open support case' }));
  await screen.findByText('The result was not confirmed. Refresh before trying again.');
  await fireEvent.press(screen.getByRole('button', { name: 'Retry support case' }));
  await screen.findByText('Support case opened. Warranty coverage has not been determined.');
  expect(openAftercare).toHaveBeenNthCalledWith(1, 'customer-a', 'job', '00000000-0000-4000-8000-000000000123', 'Follow-up', expect.anything());
  expect(openAftercare).toHaveBeenNthCalledWith(2, 'customer-a', 'job', '00000000-0000-4000-8000-000000000123', 'Follow-up', expect.anything());
});

test('Customer can review and reject a fixture scope, but cannot approve unverified pricing', async () => {
  jest.mocked(decideScope).mockResolvedValue();
  const change = { id: 'change', job_id: 'job', sequence: 3, old_scope: 'Old', old_amount_minor: 100,
    new_scope: 'New', new_amount_minor: 150, currency: 'VND' as const, rationale: 'Fixture', basis: 'local_fixture' as const, decision: 'pending' as const };
  const onRefresh = jest.fn();
  await render(<CustomerJobActivity userId="customer-a" job={{ ...submitted, stage: 'working', version: 7 }} submissions={[]} cases={[]} changes={[change]} onRefresh={onRefresh} />);
  expect(screen.getByText(/difference 50 VND/)).toBeTruthy();
  expect(screen.getByText(/No verified production pricing source is connected/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Approve scope' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Approve scope' }));
  expect(decideScope).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Reject scope' }));
  await waitFor(() => expect(decideScope).toHaveBeenCalledWith('customer-a', 'change', 7, 3, 'rejected', expect.anything()));
  expect(onRefresh).toHaveBeenCalled();
});

test('a proposal left pending by a safety pause can still be decided', async () => {
  jest.mocked(decideScope).mockResolvedValue();
  const change = { id: 'change', job_id: 'job', sequence: 1, old_scope: 'Old', old_amount_minor: 100,
    new_scope: 'New', new_amount_minor: 150, currency: 'VND' as const, rationale: 'Fixture', basis: 'local_fixture' as const, decision: 'pending' as const };
  await render(<CustomerJobActivity userId="customer-a" job={{ ...submitted, stage: 'paused', version: 8 }} submissions={[]} cases={[]} changes={[change]} onRefresh={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Reject scope' }));
  await waitFor(() => expect(decideScope).toHaveBeenCalledWith('customer-a', 'change', 8, 1, 'rejected', expect.anything()));
});

test('a verified scope approval sends the exact proposal sequence and current job version', async () => {
  jest.mocked(decideScope).mockResolvedValue();
  const change = { id: 'change', job_id: 'job', sequence: 3, old_scope: 'Old', old_amount_minor: 100,
    new_scope: 'New', new_amount_minor: 150, currency: 'VND' as const, rationale: 'Verified source', basis: 'production_catalog', productionPriceVerified: true, decision: 'pending' as const };
  await render(<CustomerJobActivity userId="customer-a" job={{ ...submitted, stage: 'working', version: 7 }} submissions={[]} cases={[]} changes={[change]} onRefresh={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Approve scope' }));
  await waitFor(() => expect(decideScope).toHaveBeenCalledWith('customer-a', 'change', 7, 3, 'approved', expect.anything()));
});

test('a stale decision is reported as changed rather than as an unknown result', async () => {
  jest.mocked(decideSubmission).mockRejectedValue(new WorkflowError('stale'));
  await render(<CustomerJobActivity userId="customer-a" job={submitted} submissions={[evidence]} cases={[]} onRefresh={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Accept submitted work' }));
  await screen.findByText(/changed after it was loaded/);
});

test('an unreadable support-case draft can be re-read without losing the saved retry key', async () => {
  const saved = JSON.stringify({ key: '00000000-0000-4000-8000-000000000456', reason: 'Follow-up' });
  jest.mocked(deviceStorage.getItem).mockRejectedValueOnce(new Error('locked')).mockResolvedValue(saved);
  await render(<CustomerJobActivity userId="customer-a" job={{ ...submitted, stage: 'completed' }} submissions={[]} cases={[]} onRefresh={() => undefined} />);
  await screen.findByText('Could not read the pending support case on this device.');
  expect(screen.getByRole('button', { name: 'Open support case' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: 'Retry reading saved draft' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Retry support case' })).toBeEnabled());
  expect(screen.getByLabelText('Correction or support details').props.value).toBe('Follow-up');
  expect(deviceStorage.removeItem).not.toHaveBeenCalled();
});

test('a corrupt support-case draft is removed only after an explicit discard', async () => {
  jest.mocked(deviceStorage.getItem).mockResolvedValue('{not json');
  await render(<CustomerJobActivity userId="customer-a" job={{ ...submitted, stage: 'completed' }} submissions={[]} cases={[]} onRefresh={() => undefined} />);
  await screen.findByText('Could not read the pending support case on this device.');
  expect(deviceStorage.removeItem).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Discard saved draft' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Open support case' })).toBeEnabled());
  expect(deviceStorage.removeItem).toHaveBeenCalledTimes(1);
});

test('a definitive refusal releases the support-case key and keeps the typed details', async () => {
  jest.mocked(openAftercare).mockRejectedValueOnce(new WorkflowError('rejected'));
  await render(<CustomerJobActivity userId="customer-a" job={{ ...submitted, stage: 'completed' }} submissions={[]} cases={[]} onRefresh={() => undefined} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Open support case' })).toBeEnabled());
  await fireEvent.changeText(screen.getByLabelText('Correction or support details'), 'Follow-up');
  await fireEvent.press(screen.getByRole('button', { name: 'Open support case' }));
  await screen.findByText(/no longer available/);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Open support case' })).toBeEnabled());
  expect(deviceStorage.removeItem).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Correction or support details').props.value).toBe('Follow-up');
});

test('an uncertain aftercare failure keeps the saved retry key', async () => {
  jest.mocked(openAftercare).mockRejectedValueOnce(new Error('offline'));
  await render(<CustomerJobActivity userId="customer-a" job={{ ...submitted, stage: 'completed' }} submissions={[]} cases={[]} onRefresh={() => undefined} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Open support case' })).toBeEnabled());
  await fireEvent.changeText(screen.getByLabelText('Correction or support details'), 'Follow-up');
  await fireEvent.press(screen.getByRole('button', { name: 'Open support case' }));
  await screen.findByText('The result was not confirmed. Refresh before trying again.');
  expect(deviceStorage.removeItem).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Retry support case' })).toBeTruthy();
});

test('re-reading an unreadable draft does not abort a decision that is in flight', async () => {
  let given: AbortSignal | undefined;
  let finish: () => void = () => undefined;
  jest.mocked(decideSubmission).mockImplementation((...args) => {
    given = args[5];
    return new Promise<void>((resolve) => { finish = resolve; });
  });
  jest.mocked(deviceStorage.getItem).mockRejectedValueOnce(new Error('locked')).mockResolvedValue(null);
  const onRefresh = jest.fn();
  await render(<CustomerJobActivity userId="customer-a" job={submitted} submissions={[evidence]} cases={[]} onRefresh={onRefresh} />);
  await screen.findByText('Could not read the pending support case on this device.');
  await fireEvent.press(screen.getByRole('button', { name: 'Accept submitted work' }));
  await waitFor(() => expect(decideSubmission).toHaveBeenCalledTimes(1));
  await fireEvent.press(screen.getByRole('button', { name: 'Retry reading saved draft' }));
  await waitFor(() => expect(deviceStorage.getItem).toHaveBeenCalledTimes(2));
  expect(given?.aborted).toBe(false);
  expect(screen.getByRole('button', { name: 'Accept submitted work' })).toBeDisabled();
  await act(async () => finish());
  await screen.findByText('Decision recorded. Check payment status separately.');
  expect(onRefresh).toHaveBeenCalledTimes(1);
});

const completed: CustomerJob = { ...submitted, stage: 'completed' };
const savedCase = JSON.stringify({ key: '00000000-0000-4000-8000-000000000456', reason: 'Follow-up on the first job' });
const switches = [
  ['job', 'customer-a', { ...completed, id: 'other-job' }],
  ['account', 'customer-b', completed],
] as const;

test.each(switches)('a draft read that settles after the %s changed is discarded', async (_label, userId, job) => {
  let settle: (raw: string | null) => void = () => undefined;
  jest.mocked(deviceStorage.getItem).mockImplementationOnce(() => new Promise<string | null>((resolve) => { settle = resolve; })).mockResolvedValue(null);
  const view = await render(<CustomerJobActivity userId="customer-a" job={completed} submissions={[]} cases={[]} onRefresh={() => undefined} />);
  await view.rerender(<CustomerJobActivity userId={userId} job={job} submissions={[]} cases={[]} onRefresh={() => undefined} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Open support case' })).toBeEnabled());
  await act(async () => settle(savedCase));
  expect(screen.getByRole('button', { name: 'Open support case' })).toBeEnabled();
  expect(screen.getByLabelText('Correction or support details').props.value).toBe('');
});

test.each(switches)('the draft of the previous %s does not carry over', async (_label, userId, job) => {
  jest.mocked(deviceStorage.getItem).mockImplementation(async (key: string) => (key === 'nestscout.aftercare.customer-a.job' ? savedCase : null));
  const view = await render(<CustomerJobActivity userId="customer-a" job={completed} submissions={[]} cases={[]} onRefresh={() => undefined} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Retry support case' })).toBeEnabled());
  expect(screen.getByLabelText('Correction or support details').props.value).toBe('Follow-up on the first job');
  await view.rerender(<CustomerJobActivity userId={userId} job={job} submissions={[]} cases={[]} onRefresh={() => undefined} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Open support case' })).toBeEnabled());
  expect(screen.getByLabelText('Correction or support details').props.value).toBe('');
});

const pausedJob: CustomerJob = { id: 'job', request_id: 'request', stage: 'paused', version: 6 };
const ordinary: JobPause = { job_id: 'job', category: 'ordinary_interruption', resume_requested: true, safety_cleared: false };

test('the Customer agrees to the displayed job version when the Worker asks to resume', async () => {
  jest.mocked(consentResume).mockResolvedValue();
  await render(<CustomerJobActivity userId="customer-a" job={pausedJob} submissions={[]} cases={[]} pause={ordinary} onRefresh={() => undefined} />);
  await screen.findByText(/The Worker asks to resume work\. Agreeing resumes this job on its current version and approved scope/);
  await fireEvent.press(screen.getByRole('button', { name: 'Agree to resume work' }));
  await screen.findByText('Resume agreed. Refreshing the current state.');
  expect(consentResume).toHaveBeenCalledWith('customer-a', pausedJob, expect.anything());
});

test('an ordinary pause without a Worker request offers no consent', async () => {
  await render(<CustomerJobActivity userId="customer-a" job={pausedJob} submissions={[]} cases={[]} pause={{ ...ordinary, resume_requested: false }} onRefresh={() => undefined} />);
  await screen.findByText('Work is paused for an ordinary interruption. The Worker has not asked to resume.');
  expect(screen.queryByRole('button', { name: 'Agree to resume work' })).toBeNull();
});

test('a safety stop offers no consent and says that support is needed', async () => {
  await render(<CustomerJobActivity userId="customer-a" job={pausedJob} submissions={[]} cases={[]} pause={{ ...ordinary, category: 'safety_concern', resume_requested: false }} onRefresh={() => undefined} />);
  await screen.findByText(/Work was stopped for a safety concern\. Only a support operator can clear this stop/);
  expect(screen.queryByRole('button', { name: 'Agree to resume work' })).toBeNull();
});

test('a cleared safety stop asks for consent only after the Worker requests to resume', async () => {
  jest.mocked(consentResume).mockResolvedValue();
  const cleared: JobPause = { ...ordinary, category: 'safety_concern', safety_cleared: true, resume_requested: false };
  await render(<CustomerJobActivity userId="customer-a" job={pausedJob} submissions={[]} cases={[]} pause={cleared} onRefresh={() => undefined} />);
  await screen.findByText(/Support cleared the safety stop\. Work resumes only if the Worker asks and you agree/);
  expect(screen.queryByRole('button', { name: 'Agree to resume work' })).toBeNull();
});

test('a cleared safety stop with a Worker request offers the Customer consent', async () => {
  jest.mocked(consentResume).mockResolvedValue();
  const requested: JobPause = { ...ordinary, category: 'safety_concern', safety_cleared: true, resume_requested: true };
  await render(<CustomerJobActivity userId="customer-a" job={pausedJob} submissions={[]} cases={[]} pause={requested} onRefresh={() => undefined} />);
  await screen.findByText(/after support cleared the safety stop/);
  await fireEvent.press(screen.getByRole('button', { name: 'Agree to resume work' }));
  await screen.findByText('Resume agreed. Refreshing the current state.');
  expect(consentResume).toHaveBeenCalledWith('customer-a', pausedJob, expect.anything());
});

test('a paused job whose pause cannot be identified offers no consent', async () => {
  await render(<CustomerJobActivity userId="customer-a" job={pausedJob} submissions={[]} cases={[]} onRefresh={() => undefined} />);
  await screen.findByText('The pause state of this job could not be verified. Refresh before acting.');
  expect(screen.queryByRole('button', { name: 'Agree to resume work' })).toBeNull();
});

test('a job that is not paused shows no pause text', async () => {
  await render(<CustomerJobActivity userId="customer-a" job={{ ...pausedJob, stage: 'working' }} submissions={[]} cases={[]} pause={ordinary} onRefresh={() => undefined} />);
  await screen.findByText(/Work stage: working/);
  expect(screen.queryByRole('button', { name: 'Agree to resume work' })).toBeNull();
  expect(screen.queryByText(/The Worker asks to resume work/)).toBeNull();
});

test.each([
  ['a stale version', new WorkflowError('stale'), /changed after it was loaded/],
  ['a revoked Worker', new WorkflowError('forbidden'), /not available for your account/],
  ['a state that moved on', new WorkflowError('rejected'), /no longer available/],
  ['a lost connection', new Error('offline'), /The result was not confirmed/],
])('consent refused for %s is explained without claiming the work resumed', async (_label, failure, text) => {
  jest.mocked(consentResume).mockRejectedValue(failure);
  await render(<CustomerJobActivity userId="customer-a" job={pausedJob} submissions={[]} cases={[]} pause={ordinary} onRefresh={() => undefined} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Agree to resume work' }));
  await screen.findByText(text);
  expect(screen.queryByText('Resume agreed. Refreshing the current state.')).toBeNull();
});

test('an open dispute waits for a support operator and applies no automatic outcome', async () => {
  await render(<CustomerJobActivity userId="customer-a" job={submitted} submissions={[{ ...evidence, decision: 'disputed' }]} cases={[{ id: 'case', job_id: 'job', kind: 'dispute', reason: 'Still leaking', status: 'open', outcome: null }]} onRefresh={() => undefined} />);
  await screen.findByText('This job is under dispute. A support operator reviews it; no refund, fee or price change applies until a resolution is recorded.');
  await screen.findByText('A support operator has not resolved this case yet.');
  expect(screen.queryByRole('button', { name: 'Accept submitted work' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Open dispute' })).toBeNull();
});

test.each([
  ['dispute', 'accepted', /recorded the work as complete\. A refund appears in your payment status only after the payment provider confirms it/],
  ['dispute', 'revision_requested', /asked the Worker to revise the work/],
  ['aftercare', 'resolved', /recorded the warranty request as handled\. A refund appears in your payment status only after the payment provider confirms it/],
  ['aftercare', 'declined', /did not accept the warranty request/],
] as const)('a resolved %s case reports the recorded %s outcome and no pending dispute', async (kind, outcome, text) => {
  await render(<CustomerJobActivity userId="customer-a" job={{ ...submitted, stage: 'completed' }} submissions={[]} cases={[{ id: 'case', job_id: 'job', kind, reason: 'Still leaking', status: 'resolved', outcome }]} onRefresh={() => undefined} />);
  await screen.findByText(text);
  expect(screen.queryByText(/A refund appears in your payment status/) !== null).toBe(outcome === 'accepted' || outcome === 'resolved');
  expect(screen.queryByText(/This job is under dispute/)).toBeNull();
  expect(screen.queryByText('A support operator has not resolved this case yet.')).toBeNull();
});

test('a no-answer report is shown as a manual recovery with no fee', async () => {
  const report = { id: 'report', job_id: 'job', kind: 'customer_absent' as const, details: 'Nobody answered', created_at: '2026-10-28T10:00:00Z', reported_from_version: 1 };
  await render(<CustomerJobActivity userId="customer-a" job={{ ...submitted, stage: 'arrived' }} submissions={[]} cases={[]} reports={[report]} onRefresh={() => undefined} />);
  await screen.findByText('A no-answer report was filed. No fee or cancellation was applied; work cannot start until a manual recovery process outside this app is available.');
});
