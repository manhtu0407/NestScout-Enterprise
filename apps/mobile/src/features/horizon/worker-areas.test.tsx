import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { authenticatedRequest } from '@/lib/authenticated-rest';
import { readCurrentPosition } from '@/lib/current-position';

import { WorkerAreas } from './worker-areas';

jest.mock('@/lib/authenticated-rest', () => ({ authenticatedRequest: jest.fn() }));
jest.mock('@/lib/current-position', () => ({ ...jest.requireActual('@/lib/current-position'), readCurrentPosition: jest.fn() }));

const areas = [{ code: 'hcm-quan-1', label: 'Quận 1' }, { code: 'hcm-quan-7', label: 'Quận 7' }];
const respond = (status: number, body: unknown) => ({ ok: status === 200, status, json: async () => body } as Response);
const sent = (path: string) => jest.mocked(authenticatedRequest).mock.calls.filter(call => call[1] === path).map(call => JSON.parse(String(call[2]?.body)) as unknown);

function serve(overrides: Record<string, () => Response> = {}) {
  jest.mocked(authenticatedRequest).mockImplementation(async (_user, path) => {
    const answer = overrides[path];
    if (answer) return answer();
    if (path.startsWith('service_areas')) return respond(200, areas);
    if (path === 'rpc/my_work_areas') return respond(200, [{ area_codes: ['hcm-quan-1'], located_at: null }]);
    if (path === 'rpc/save_work_areas') return respond(200, ['hcm-quan-1', 'hcm-quan-7']);
    if (path === 'rpc/save_work_location') return respond(200, '2026-12-23T03:00:00Z');
    return respond(200, 1);
  });
}

beforeEach(() => jest.clearAllMocks());

test('a worker adds a district and must keep at least one', async () => {
  serve();
  await render(<WorkerAreas userId="worker" />);
  expect(await screen.findByText('Nơi nhận việc')).toBeTruthy();
  expect(screen.getByText('Chỉ nhận việc ở 1/2 quận, huyện.')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Chọn quận, huyện'));
  await fireEvent.press(screen.getByLabelText('Quận 1'));
  expect(screen.getByLabelText('Lưu quận, huyện nhận việc').props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.press(screen.getByLabelText('Quận 1'));
  await fireEvent.press(screen.getByLabelText('Quận 7'));
  await fireEvent.press(screen.getByLabelText('Lưu quận, huyện nhận việc'));
  await waitFor(() => expect(sent('rpc/save_work_areas')).toEqual([{ p_area_codes: ['hcm-quan-1', 'hcm-quan-7'] }]));
  await waitFor(() => expect(screen.getByLabelText('Lưu quận, huyện nhận việc').props.accessibilityState).toMatchObject({ busy: false, disabled: true }));
});

test('the starting point is saved only from a usable position and can be deleted', async () => {
  serve();
  jest.mocked(readCurrentPosition).mockResolvedValueOnce({ status: 'denied' }).mockResolvedValueOnce({ status: 'found', position: { latitude: 10.735, longitude: 106.72 } });
  await render(<WorkerAreas userId="worker" />);
  await fireEvent.press(await screen.findByLabelText('Dùng vị trí hiện tại'));
  expect(await screen.findByText(/Chưa được phép dùng vị trí/)).toBeTruthy();
  expect(sent('rpc/save_work_location')).toEqual([]);
  await fireEvent.press(screen.getByLabelText('Dùng vị trí hiện tại'));
  expect(await screen.findByText('Xóa vị trí đã lưu')).toBeTruthy();
  expect(sent('rpc/save_work_location')).toEqual([{ p_latitude: 10.735, p_longitude: 106.72 }]);
  await fireEvent.press(screen.getByText('Xóa vị trí đã lưu'));
  expect(await screen.findByLabelText('Dùng vị trí hiện tại')).toBeTruthy();
  expect(sent('rpc/forget_my_locations')).toHaveLength(1);
});

test('a backend without districts shows nothing and an unreadable answer offers a retry', async () => {
  serve({ 'rpc/my_work_areas': () => respond(404, {}) });
  const view = await render(<WorkerAreas userId="worker" />);
  await waitFor(() => expect(authenticatedRequest).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('Nơi nhận việc')).toBeNull();
  serve({ 'rpc/my_work_areas': () => respond(200, [{ area_codes: 'all', located_at: null }]) });
  await view.rerender(<WorkerAreas key="broken" userId="worker" />);
  expect(await screen.findByText('Chưa tải được khu vực')).toBeTruthy();
  serve();
  await fireEvent.press(screen.getByText('Chưa tải được khu vực'));
  expect(await screen.findByText('Chỉ nhận việc ở 1/2 quận, huyện.')).toBeTruthy();
});
