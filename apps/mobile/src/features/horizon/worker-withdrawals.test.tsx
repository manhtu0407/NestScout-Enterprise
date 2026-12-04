import { fireEvent, render, screen } from '@testing-library/react-native';

import { financeRpc } from '@/features/shared';
import { authenticatedFunctionRequest } from '@/lib/authenticated-rest';

import { WorkerWithdrawals } from './worker-withdrawals';

jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), financeRpc: jest.fn() }));
jest.mock('@/lib/authenticated-rest', () => ({ authenticatedFunctionRequest: jest.fn() }));
jest.mock('@/lib/device-storage', () => ({
  deviceStorage: { getItem: jest.fn().mockResolvedValue(null), setItem: jest.fn().mockResolvedValue(undefined),
    removeItem: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));

const rpc = jest.mocked(financeRpc);
const request = jest.mocked(authenticatedFunctionRequest);

beforeEach(() => jest.clearAllMocks());

test('a zero withdrawal balance renders an empty state for a verified account', async () => {
  rpc.mockResolvedValueOnce({ minimum: '1', maximum: '0', items: [] });
  await render(<WorkerWithdrawals userId="worker" onChange={jest.fn()} />);
  expect(await screen.findByText('Chưa có số dư khả dụng để rút.')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByLabelText('Số tiền muốn rút')).toBeNull();
});

test('a confirmed one-VND hold refreshes the available withdrawal range', async () => {
  const item = { id: 'synthetic-withdrawal', amount: '1', state: 'requested' };
  rpc.mockResolvedValueOnce({ minimum: '1', maximum: '10', items: [] });
  rpc.mockResolvedValueOnce({ minimum: '1', maximum: '9', items: [item] });
  request.mockResolvedValueOnce({ ok: true, status: 200, json: async () => item } as Response);
  const updateAccount = jest.fn();
  await render(<WorkerWithdrawals userId="worker" onChange={updateAccount} />);
  await screen.findByText(/Từ 1.*đến 10/);
  await fireEvent.changeText(screen.getByLabelText('Số tiền muốn rút'), '1');
  await fireEvent.press(screen.getByRole('button', { name: 'Gửi yêu cầu' }));
  expect(await screen.findByText(/Từ 1.*đến 9/)).toBeTruthy();
  expect(screen.getByText('Chờ xử lý')).toBeTruthy();
  expect(updateAccount).toHaveBeenCalledTimes(1);
});
