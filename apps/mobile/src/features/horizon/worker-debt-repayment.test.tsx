import { fireEvent, render, screen } from '@testing-library/react-native';

import { authenticatedFunctionRequest } from '@/lib/authenticated-rest';

import { transferPayload } from './transfer-payload';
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
  await fireEvent.press(screen.getByRole('button', { name: 'Mở mã QR trả hoa hồng' }));
  expect(await screen.findByLabelText('Mã QR thử nghiệm')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Xác nhận trả hoa hồng thử nghiệm' }));
  expect(await screen.findByText('Đã đối soát khoản trả hoa hồng thử nghiệm')).toBeTruthy();
  expect(screen.queryByLabelText('Mã QR thử nghiệm')).toBeNull();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenLastCalledWith('worker', 'finance', { action: 'simulate_debt_repayment', reference: intent.reference },
    expect.any(AbortSignal), expect.any(Function));
});

test('a real repayment shows the business account and never offers to confirm the payment itself', async () => {
  const transfer = { bank_bin: '970436', bank_name: 'Vietcombank', account_number: '0123456789', account_holder: 'NESTSCOUT', memo: 'NS0123456789ABCDEF0123' };
  request.mockResolvedValueOnce({ ok: true, json: async () => ({ ...intent, state: 'awaiting_payment', transfer }) } as Response);
  const refresh = jest.fn();
  await render(<WorkerDebtRepayment userId="worker" available onChange={refresh} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Mở mã QR trả hoa hồng' }));
  expect(await screen.findByLabelText('Mã QR trả hoa hồng cho NestScout')).toBeTruthy();
  expect(screen.getByText('Vietcombank · 0123456789 · NESTSCOUT')).toBeTruthy();
  expect(screen.getByText('Nội dung chuyển khoản: NS0123456789ABCDEF0123')).toBeTruthy();
  expect(screen.queryByText(/thử nghiệm/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Tải lại số nợ' }));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledTimes(1);
  expect(transferPayload({ ...transfer, bank_bin: '000000', account_number: '000011110000' }, '300000'))
    .toBe('00020101021238560010A0000007270126000600000001120000111100000208QRIBFTTA530370454063000005802VN62260822NS0123456789ABCDEF012363047423');
});

test('an unresolved intent suppresses another payment attempt', async () => {
  request.mockResolvedValueOnce({ ok: true, json: async () => ({ ...intent, state: 'review' }) } as Response);
  const refresh = jest.fn();
  await render(<WorkerDebtRepayment userId="worker" available onChange={refresh} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Mở mã QR trả hoa hồng' }));
  expect(await screen.findByText('Khoản trả hoa hồng thử nghiệm đang được xem xét')).toBeTruthy();
  expect(screen.queryByLabelText('Mã QR thử nghiệm')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(refresh).not.toHaveBeenCalled();
});
