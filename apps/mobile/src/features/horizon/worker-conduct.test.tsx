import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { authenticatedRequest } from '@/lib/authenticated-rest';

import { WorkerConduct } from './worker-conduct';

jest.mock('@/lib/authenticated-rest', () => ({ authenticatedRequest: jest.fn() }));

const event = { id: 'event-1', kind: 'late_withdrawal', points: 1, occurred_at: '2026-12-20T03:00:00Z', state: 'active', decision_note: null, title: 'Sửa vòi nước' };
const respond = (status: number, body: unknown) => ({ ok: status === 200, status, json: async () => body } as Response);

beforeEach(() => jest.clearAllMocks());

test('a paused worker sees until when, appeals one event and sees it waiting', async () => {
  let state = 'active';
  jest.mocked(authenticatedRequest).mockImplementation(async (_user, path) => {
    if (path === 'rpc/appeal_conduct_event') { state = 'appealed'; return respond(200, state); }
    return respond(200, { points: 3, paused_until: '2026-12-27T03:00:00Z', events: [{ ...event, state }] });
  });
  await render(<WorkerConduct userId="worker" />);
  expect(await screen.findByText('3 điểm trong 30 ngày')).toBeTruthy();
  expect(screen.getByText(/Tạm dừng nhận việc mới đến 10:00.*27\/12/)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Khiếu nại điểm rút việc sát giờ của Sửa vòi nước'));
  expect(screen.getByLabelText('Gửi khiếu nại điểm').props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.changeText(screen.getByLabelText('Lý do khiếu nại điểm'), '  Khách đổi giờ  ');
  await fireEvent.press(screen.getByLabelText('Gửi khiếu nại điểm'));
  expect(await screen.findByText(/Đang chờ NestScout xem khiếu nại/)).toBeTruthy();
  const sent = jest.mocked(authenticatedRequest).mock.calls.find(([, path]) => path === 'rpc/appeal_conduct_event');
  expect(JSON.parse(String(sent?.[2]?.body))).toEqual({ p_event: 'event-1', p_note: 'Khách đổi giờ' });
  expect(screen.queryByLabelText('Khiếu nại điểm rút việc sát giờ của Sửa vòi nước')).toBeNull();
});

test('a decided event cannot be appealed again and a backend without points shows nothing', async () => {
  jest.mocked(authenticatedRequest).mockResolvedValue(respond(200, { points: 0, paused_until: null, events: [{ ...event, state: 'voided', decision_note: 'Có bằng chứng' }] }));
  const view = await render(<WorkerConduct userId="worker" />);
  expect(await screen.findByText(/Đã xóa điểm Có bằng chứng/)).toBeTruthy();
  expect(screen.queryByLabelText('Khiếu nại điểm rút việc sát giờ của Sửa vòi nước')).toBeNull();
  jest.mocked(authenticatedRequest).mockResolvedValue(respond(404, {}));
  await view.rerender(<WorkerConduct key="older" userId="worker" />);
  await waitFor(() => expect(authenticatedRequest).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('Điểm vi phạm')).toBeNull();
});

test('an unreadable answer offers a retry instead of claiming zero points', async () => {
  jest.mocked(authenticatedRequest).mockResolvedValueOnce(respond(200, { points: -1, paused_until: null, events: [] }));
  await render(<WorkerConduct userId="worker" />);
  expect(await screen.findByText('Chưa tải được điểm vi phạm')).toBeTruthy();
  jest.mocked(authenticatedRequest).mockResolvedValueOnce(respond(200, { points: 0, paused_until: null, events: [] }));
  await fireEvent.press(screen.getByText('Chưa tải được điểm vi phạm'));
  expect(await screen.findByText('0 điểm trong 30 ngày')).toBeTruthy();
});
