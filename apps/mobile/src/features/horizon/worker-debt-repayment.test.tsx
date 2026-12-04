import { fireEvent, render, screen } from '@testing-library/react-native';

import { authenticatedFunctionRequest } from '@/lib/authenticated-rest';

import { WorkerDebtRepayment } from './worker-debt-repayment';

jest.mock('@/lib/authenticated-rest', () => ({ authenticatedFunctionRequest: jest.fn() }));

const request = jest.mocked(authenticatedFunctionRequest);
const intent = { reference: '00000000-0000-4000-8000-000000000001', amount: '60000' };

beforeEach(() => jest.clearAllMocks());

test('the verified repayment refreshes the account and removes the QR', async () => {
  request.mockResolvedValueOnce({ ok: true, json: async () => ({ ...intent, state: 'awaiting_payment' }) } as Response);
  request.mockResolvedValueOnce({ ok: true, json: async () => ({ ...intent, state: 'settled' }) } as Response);
  const refresh = jest.fn();
  await render(<WorkerDebtRepayment userId="worker" available onChange={refresh} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Mở mã QR trả hoa hồng thử nghiệm' }));
  expect(await screen.findByLabelText('Mã QR thử nghiệm')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Xác nhận trả hoa hồng thử nghiệm' }));
  expect(await screen.findByText('Đã đối soát khoản trả hoa hồng thử nghiệm')).toBeTruthy();
  expect(screen.queryByLabelText('Mã QR thử nghiệm')).toBeNull();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenLastCalledWith('worker', 'finance', { action: 'simulate_debt_repayment', reference: intent.reference },
    expect.any(AbortSignal), expect.any(Function));
});

test('an unresolved intent suppresses another payment attempt', async () => {
  request.mockResolvedValueOnce({ ok: true, json: async () => ({ ...intent, state: 'review' }) } as Response);
  const refresh = jest.fn();
  await render(<WorkerDebtRepayment userId="worker" available onChange={refresh} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Mở mã QR trả hoa hồng thử nghiệm' }));
  expect(await screen.findByText('Khoản trả hoa hồng thử nghiệm đang được xem xét')).toBeTruthy();
  expect(screen.queryByLabelText('Mã QR thử nghiệm')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(refresh).not.toHaveBeenCalled();
});
