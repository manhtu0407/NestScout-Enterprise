import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { JobChangePanel } from './job-change-panel';
import type { JobChange } from '@/features/shared';
import type { JobChangesApi } from './job-change-panel';

const api: JobChangesApi = {
  read: async () => [{ id: 'change-1', jobId: 'job-1', requestedBy: 'worker-1', kind: 'reschedule', status: 'pending', proposedFor: '2026-10-02T02:00:00Z', reason: null, createdAt: '2026-10-01T02:00:00Z' }],
  request: async () => 'change-2',
  decide: async () => undefined,
};

test('the answer to a proposed change keeps room around its label when the buttons share a row', async () => {
  await render(<JobChangePanel jobId="job-1" userId="customer-1" counterpart="worker" api={api} />);
  const accept = await screen.findByRole('button', { name: 'Đồng ý đề nghị' });
  expect(StyleSheet.flatten(accept.props.style).paddingHorizontal).toBeGreaterThan(0);
});

const proposal: JobChange = { id: 'change-1', jobId: 'job-1', requestedBy: 'worker-1', kind: 'reschedule', status: 'pending', proposedFor: new Date(2026, 11, 23, 13, 9).toISOString(), reason: 'Kẹt ca trước', createdAt: '2026-12-22T02:00:00Z' };
const reading = (change: JobChange): JobChangesApi => ({ ...api, read: async () => [change], decide: jest.fn().mockResolvedValue(undefined) });

test('a proposal from the other side names who asks, the new time and what agreeing does not do', async () => {
  const source = reading(proposal);
  await render(<JobChangePanel jobId="job-1" userId="customer-1" counterpart="worker" api={source} />);
  expect(await screen.findByText('Thợ muốn đổi lịch')).toBeTruthy();
  expect(screen.getByText('13:09 · Thứ Tư, 23/12/2026')).toBeTruthy();
  expect(screen.getByText('Đồng ý chỉ ghi nhận thỏa thuận. Lịch chưa tự đổi.')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Từ chối đề nghị'));
  await waitFor(() => expect(source.decide).toHaveBeenCalledWith('change-1', 'declined'));
});

test.each<[string, string, JobChange]>([
  ['the requester can only withdraw', 'Bạn đã đề nghị đổi lịch', { ...proposal, requestedBy: 'me' }],
  ['a declined own proposal names the other side', 'Khách đã từ chối đổi lịch', { ...proposal, requestedBy: 'me', status: 'declined' }],
  ['a withdrawn cancellation names the other side', 'Khách đã rút đề nghị hủy việc', { ...proposal, kind: 'cancel', proposedFor: null, status: 'withdrawn' }],
])('%s', async (_name, title, change) => {
  await render(<JobChangePanel jobId="job-1" userId="me" counterpart="customer" api={reading(change)} />);
  expect(await screen.findByText(title)).toBeTruthy();
  expect(screen.queryByLabelText('Đồng ý đề nghị')).toBeNull();
  expect(screen.queryAllByLabelText('Rút lại đề nghị')).toHaveLength(change.status === 'pending' ? 1 : 0);
  expect(screen.queryAllByLabelText('Đề nghị đổi lịch')).toHaveLength(change.status === 'pending' ? 0 : 1);
});

test('a failed load offers only a retry until the current proposal is known', async () => {
  const read = jest.fn<Promise<JobChange[]>, [string]>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue([proposal]);
  await render(<JobChangePanel jobId="job-1" userId="customer-1" counterpart="worker" api={{ ...api, read }} />);
  expect(await screen.findByText('Chưa tải được đề nghị. Thử lại nhé.')).toBeTruthy();
  expect(screen.queryByLabelText('Đề nghị hủy việc')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Tải lại đề nghị'));
  expect(await screen.findByText('Thợ muốn đổi lịch')).toBeTruthy();
  expect(screen.queryByText('Chưa tải được đề nghị. Thử lại nhé.')).toBeNull();
});
