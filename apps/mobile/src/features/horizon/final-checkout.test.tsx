import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { authenticatedFunctionRequest } from '@/lib/authenticated-rest';
import { financeRpc } from '@/features/shared';

import { FinalCheckout } from './final-checkout';

jest.mock('@/lib/authenticated-rest', () => ({ ...jest.requireActual('@/lib/authenticated-rest'), authenticatedFunctionRequest: jest.fn() }));
jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), financeRpc: jest.fn() }));

const order = { state: 'settled', reference: 'order-1', order_reference: 'NS-7K4M-9Q2D-3C5F', method: 'direct', gross: '1000000', payable: '940000', discount: '60000', worker_earnings: null,
  confirmed: true, sandbox: false, promotion_bps: 1000 };
const receipt = { labour: '600000', materials: '400000', reduction: null, commission: null, commission_base: null,
  lines: [{ name: 'Vòi inox', quantity: 2, unit_price: '200000', amount: '400000', evidenced: true }] };

beforeEach(() => jest.clearAllMocks());

test('a settled order shows the customer a receipt without the worker commission', async () => {
  jest.mocked(financeRpc).mockResolvedValue({ ...order, receipt });
  await render(<FinalCheckout userId="customer" jobId="job" audience="customer" />);
  expect(await screen.findByText('Phiếu thanh toán')).toBeTruthy();
  expect(screen.getByLabelText(/^Tiền công 600\.000/)).toBeTruthy();
  expect(screen.getByLabelText(/^Vòi inox · 2 × 200\.000.*Có ảnh hóa đơn 400\.000/)).toBeTruthy();
  expect(screen.getByText(/không phải hóa đơn thuế/)).toBeTruthy();
  expect(screen.getByText('Mã đơn NS-7K4M-9Q2D-3C5F')).toBeTruthy();
  expect(screen.queryByText(/order-1/)).toBeNull();
  expect(screen.queryByText(/Hoa hồng/)).toBeNull();
});

test('the worker receipt states the commission and what it was charged on, with a real refund', async () => {
  jest.mocked(financeRpc).mockResolvedValue({ ...order, worker_earnings: '910000', refund: { state: 'posted', amount: '100000' },
    receipt: { ...receipt, commission: '90000', commission_base: '600000' } });
  await render(<FinalCheckout userId="worker" jobId="job" audience="worker" />);
  expect(await screen.findByLabelText(/^Hoa hồng NestScout · Tính trên 600\.000.* 90\.000/)).toBeTruthy();
  expect(screen.getByLabelText(/^Đã ghi nhận hoàn tiền 100\.000/)).toBeTruthy();
  expect(screen.queryByText(/thử nghiệm/)).toBeNull();
});

test('a labour reduction is explained once and never listed as a second deduction', async () => {
  jest.mocked(financeRpc).mockResolvedValue({ ...order, gross: '900000', discount: '0', payable: '900000', receipt: { ...receipt, labour: '500000', reduction: '100000' } });
  await render(<FinalCheckout userId="customer" jobId="job" audience="customer" />);
  expect(await screen.findByLabelText(/^Tiền công · Đã giảm 100\.000 ₫ sau khi xử lý khiếu nại 500\.000/)).toBeTruthy();
  expect(screen.getByLabelText(/^Giá đã thỏa thuận 900\.000/)).toBeTruthy();
  expect(screen.queryByText(/^−/)).toBeNull();
});

test('a worker sees who still has to confirm, and the job learns that the checkout is open', async () => {
  const onOpened = jest.fn();
  jest.mocked(financeRpc).mockResolvedValue({ ...order, state: 'awaiting_payment', discount: '0', payable: '1000000', worker_earnings: '910000', receipt });
  await render(<FinalCheckout userId="worker" jobId="job" audience="worker" onOpened={onOpened} />);
  expect(await screen.findByText('Bạn đã xác nhận. Đang chờ khách xác nhận.')).toBeTruthy();
  expect(screen.queryByText('Xác nhận đã nhận tiền')).toBeNull();
  expect(onOpened).toHaveBeenCalledWith(true);
});

test('a finished order with an open support case tells the customer why paying is on hold', async () => {
  jest.mocked(financeRpc).mockResolvedValue({ state: 'unavailable' });
  const view = await render(<FinalCheckout userId="customer" jobId="job" audience="customer" caseOpen />);
  expect(await screen.findByText('Tạm dừng thanh toán cho đến khi nhân viên xử lý xong hồ sơ hỗ trợ. Bạn chưa cần trả tiền lúc này.')).toBeTruthy();
  expect(screen.queryByText('Chọn thanh toán tiền mặt')).toBeNull();
  await view.rerender(<FinalCheckout userId="customer" jobId="job" audience="customer" />);
  expect(screen.queryByText('Thanh toán')).toBeNull();
});

const preview = (discount: string, payable: string, promotion_bps: number) => ({
  ok: true, json: async () => ({ state: 'preview', gross: '1000000', discount, payable, promotion_bps }),
}) as Response;

test('a slow checkout stays visible without allowing payment until the amount is verified', async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(financeRpc).mockImplementationOnce(() => new Promise(() => undefined));
    await render(<FinalCheckout userId="customer" jobId="job" audience="customer" />);
    expect(screen.getByText('Đang tải thông tin thanh toán…')).toBeTruthy();
    expect(screen.queryByText('Chọn thanh toán tiền mặt')).toBeNull();
    expect(screen.queryByLabelText('Tải lại thanh toán')).toBeNull();
    await act(async () => { jest.advanceTimersByTime(25_000); });
    expect(screen.getByLabelText('Tải lại thanh toán')).toBeTruthy();
    expect(screen.queryByText('Chọn cách trả tiền cho thợ.')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

test('a 503 during preview rechecks the order and stops if it was settled elsewhere', async () => {
  jest.mocked(financeRpc).mockResolvedValueOnce({ state: 'ready', gross: '1000000', revision: 3, labour: '600000', materials: '400000' })
    .mockResolvedValueOnce({ ...order, receipt });
  const edge = jest.mocked(authenticatedFunctionRequest);
  edge.mockResolvedValueOnce({ ok: false, status: 503 } as Response);
  await render(<FinalCheckout userId="customer" jobId="job" audience="customer" />);
  expect(await screen.findByText('Phiếu thanh toán')).toBeTruthy();
  expect(edge.mock.calls.map(call => call[2])).toEqual([{ job_id: 'job', action: 'preview' }]);
  expect(screen.queryByText('Chọn thanh toán tiền mặt')).toBeNull();
});

test('a second preview failure requires an explicit reload and never initiates a transaction', async () => {
  jest.mocked(financeRpc).mockResolvedValue({ state: 'ready', gross: '1000000', revision: 3, labour: '600000', materials: '400000' });
  const edge = jest.mocked(authenticatedFunctionRequest);
  const unavailable = { ok: false, status: 503 } as Response;
  edge.mockResolvedValueOnce(unavailable).mockResolvedValueOnce(unavailable).mockResolvedValueOnce(preview('0', '1000000', 0));
  await render(<FinalCheckout userId="customer" jobId="job" audience="customer" />);
  expect(await screen.findByText('Chưa tải được thanh toán. Vui lòng thử lại.')).toBeTruthy();
  expect(screen.queryByText('Chọn cách trả tiền cho thợ.')).toBeNull();
  expect(edge).toHaveBeenCalledTimes(2);
  await fireEvent.press(screen.getByLabelText('Tải lại thanh toán'));
  expect(await screen.findByText('Chọn thanh toán tiền mặt')).toBeTruthy();
  expect(edge.mock.calls.map(call => call[2])).toEqual(Array(3).fill({ job_id: 'job', action: 'preview' }));
});

test('the first-job saving is shown before choosing cash and a changed total requires a reload', async () => {
  jest.mocked(financeRpc).mockResolvedValue({ state: 'ready', gross: '1000000', revision: 3, labour: '600000', materials: '400000' });
  const edge = jest.mocked(authenticatedFunctionRequest);
  edge.mockResolvedValueOnce(preview('89940', '910060', 1499));
  await render(<FinalCheckout userId="customer" jobId="job" audience="customer" />);
  expect(await screen.findByLabelText(/^Số tiền cần trả 910\.060/)).toBeTruthy();
  expect(screen.getByLabelText(/^Ưu đãi NestScout 14,99% −89\.940/)).toBeTruthy();
  expect(edge.mock.calls.map(call => call[2])).toEqual([{ job_id: 'job', action: 'preview' }]);
  edge.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ code: 'checkout_changed' }) } as Response);
  await fireEvent.press(screen.getByText('Chọn thanh toán tiền mặt'));
  expect(edge.mock.calls[1]?.[2]).toEqual({ job_id: 'job', method: 'direct', expected_payable: '910060' });
  expect(await screen.findByText(/Hãy tải lại để kiểm tra/)).toBeTruthy();
  expect(screen.queryByText('Chọn thanh toán tiền mặt')).toBeNull();
});

test('the customer sees labour and materials before choosing how to pay', async () => {
  jest.mocked(authenticatedFunctionRequest).mockResolvedValueOnce(preview('0', '1000000', 0));
  jest.mocked(financeRpc).mockResolvedValue({ state: 'ready', gross: '1000000', synthetic_qr: false, revision: 3, labour: '600000', materials: '400000' });
  await render(<FinalCheckout userId="customer" jobId="job" audience="customer" />);
  expect(await screen.findByLabelText(/^Tiền công 600\.000/)).toBeTruthy();
  expect(screen.getByLabelText(/^Vật tư 400\.000/)).toBeTruthy();
  expect(screen.queryByText(/QR thử nghiệm/)).toBeNull();
});

test('a receipt with an unreadable amount is not shown as a payment', async () => {
  jest.mocked(financeRpc).mockResolvedValue({ ...order, receipt: { ...receipt, labour: '-1' } });
  await render(<FinalCheckout userId="customer" jobId="job" audience="customer" />);
  expect(await screen.findByText('Chưa tải được thanh toán. Vui lòng thử lại.')).toBeTruthy();
  expect(screen.queryByText('Phiếu thanh toán')).toBeNull();
});

test('a worker can record cash only on an automatically accepted order', async () => {
  const ready = { state: 'ready', gross: '1000000', synthetic_qr: false, revision: 3, labour: '600000', materials: '400000' };
  jest.mocked(financeRpc).mockResolvedValue({ ...ready, auto_accepted: false });
  const view = await render(<FinalCheckout userId="worker" jobId="job" audience="worker" />);
  await screen.findByLabelText('Tải lại thanh toán');
  expect(screen.queryByText('Ghi nhận khách trả tiền mặt')).toBeNull();
  jest.mocked(financeRpc).mockResolvedValue({ ...ready, auto_accepted: true });
  await view.rerender(<FinalCheckout userId="worker" jobId="job-2" audience="worker" />);
  expect(await screen.findByText('Ghi nhận khách trả tiền mặt')).toBeTruthy();
  expect(screen.getByText(/Khách không phản hồi trong 48 giờ/)).toBeTruthy();
  expect(screen.getByLabelText(/^Số tiền cần nhận 1\.000\.000/)).toBeTruthy();
  expect(screen.queryByText('Chọn thanh toán tiền mặt')).toBeNull();
  jest.mocked(financeRpc).mockResolvedValue({ ...order, state: 'awaiting_payment', confirmed: false, auto_accepted: true, receipt });
  await view.rerender(<FinalCheckout userId="worker" jobId="job-3" audience="worker" />);
  expect(await screen.findByText('Chờ bạn xác nhận đã nhận tiền')).toBeTruthy();
});
