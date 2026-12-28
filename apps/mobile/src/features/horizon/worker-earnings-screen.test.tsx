import { fireEvent, render, screen } from '@testing-library/react-native';
import { ScrollView } from 'react-native';

import type { WorkerSettlement } from '@/features/shared';

import { sampleEarningRecords, toEarningsView } from './worker-earnings';
import { WorkerEarningsScreen } from './worker-earnings-screen';

const now = new Date();
const sampleView = toEarningsView(sampleEarningRecords(now), now);
const emptyView = toEarningsView([], now);

const noPayout = jest.fn();

const settlementOf = (overrides: Partial<WorkerSettlement> = {}): WorkerSettlement => ({
  jobId: 'job-1', requestId: 'request-1', status: 'closed', agreedMinor: 900000, currency: 'VND', customerSettled: true, payoutEnabled: false,
  createdAt: '2026-11-10T08:00:00.000Z', closedAt: '2026-11-11T08:00:00.000Z', payout: null, ...overrides,
});

test('the overview lists accepted work of the month without presenting it as money received or showing settlements', async () => {
  await render(<WorkerEarningsScreen initialMode="overview" earnings={sampleView} payout={null} settlements={{ status: 'ready', items: [settlementOf()] }} performPayout={noPayout} onBack={jest.fn()} />);
  expect(screen.queryByText('Quyết toán đơn có đặt cọc')).toBeNull();
  expect(screen.getByText('Việc khách đã nghiệm thu trong tháng')).toBeTruthy();
  const entries = sampleView.entries.month;
  expect(entries.length).toBeGreaterThan(0);
  expect(screen.getAllByText(/xem trạng thái thanh toán trong quyết toán$/)).toHaveLength(entries.length);
  expect(screen.queryByText(/^\+/)).toBeNull();
  expect(screen.queryByText(/Số dư có thể rút/)).toBeNull();
});

test('the small figures stay short enough for a phone and are read out in full', async () => {
  const today = toEarningsView(sampleEarningRecords(now).slice(0, 1).map(row => ({ ...row, amount_minor: 1_234_567 })), now);
  await render(<WorkerEarningsScreen initialMode="overview" earnings={today} payout={null} performPayout={noPayout} onBack={jest.fn()} />);
  expect(screen.getByText('1,2tr')).toBeTruthy();
  expect(screen.getByLabelText(/^TB mỗi việc: 1\.234\.567/)).toBeTruthy();
  expect(screen.getByLabelText(/^Cao nhất: .+ · 1\.234\.567/)).toBeTruthy();
});

test('without accepted work the overview shows no entry list and no balance', async () => {
  await render(<WorkerEarningsScreen initialMode="overview" earnings={emptyView} payout={null} performPayout={noPayout} onBack={jest.fn()} />);
  expect(screen.queryByText('Việc khách đã nghiệm thu trong tháng')).toBeNull();
  expect(screen.queryByText(/xem trạng thái thanh toán trong quyết toán/)).toBeNull();
  expect(screen.queryByText(/Số dư có thể rút/)).toBeNull();
});

test('the payout view reports an unavailable balance and a disabled withdraw button', async () => {
  await render(<WorkerEarningsScreen initialMode="payout" earnings={sampleView} payout={null} performPayout={noPayout} onBack={jest.fn()} />);
  expect(screen.getByLabelText('Số dư có thể rút chưa có thông tin')).toBeTruthy();
  expect(screen.getByText('Xem quyết toán từng việc bên dưới.')).toBeTruthy();
  expect(screen.getByLabelText('Rút về ngân hàng, chưa mở').props.accessibilityState).toMatchObject({ disabled: true });
  expect(screen.queryByLabelText('Số tiền muốn rút, đồng')).toBeNull();
  expect(screen.getByText('Xem')).toBeTruthy();
  expect(screen.getByText('Chưa liên kết')).toBeTruthy();
  expect(noPayout).not.toHaveBeenCalled();
});

test('the payout view lists settlements and says that payouts are not open while the policy is off', async () => {
  await render(<WorkerEarningsScreen initialMode="payout" earnings={sampleView} payout={null} settlements={{ status: 'ready', items: [settlementOf()] }} performPayout={noPayout} onBack={jest.fn()} />);
  expect(screen.getByText('Quyết toán đơn có đặt cọc')).toBeTruthy();
  expect(screen.getByText('Khách đã thanh toán đủ. Chi trả cho thợ chưa được NestScout bật nên chưa có tiền chuyển.')).toBeTruthy();
  expect(screen.getByText('Chưa mở')).toBeTruthy();
  expect(screen.getByText('Chưa bật')).toBeTruthy();
  expect(screen.getByLabelText('Rút về ngân hàng, chưa mở').props.accessibilityState).toMatchObject({ disabled: true });
});

test('an unavailable receiving account does not hide settlement status or claim no account is linked', async () => {
  await render(<WorkerEarningsScreen initialMode="payout" earnings={sampleView} payout={null} payoutUnavailable settlements={{ status: 'ready', items: [settlementOf()] }} performPayout={noPayout} onBack={jest.fn()} />);
  expect(screen.getByText('Quyết toán đơn có đặt cọc')).toBeTruthy();
  expect(screen.getAllByText('Không tải được tài khoản nhận tiền').length).toBeGreaterThan(0);
  expect(screen.getByText('Chưa rõ')).toBeTruthy();
  expect(screen.queryByText('Chưa liên kết')).toBeNull();
});

test('an enabled policy is not presented as an approved payout or available balance', async () => {
  await render(<WorkerEarningsScreen initialMode="payout" earnings={sampleView} payout={null} settlements={{ status: 'ready', items: [settlementOf({ payoutEnabled: true })] }} performPayout={noPayout} onBack={jest.fn()} />);
  expect(screen.getByText('Đã bật')).toBeTruthy();
  expect(screen.getByLabelText('Số dư có thể rút chưa có thông tin')).toBeTruthy();
});

test.each([
  ['error', { status: 'error' as const }, 'Không tải được quyết toán'],
  ['empty', { status: 'ready' as const, items: [] }, 'Chưa có đơn đặt cọc đã quyết toán'],
])('the settlement section reports its %s state', async (_label, state, text) => {
  await render(<WorkerEarningsScreen initialMode="payout" earnings={sampleView} payout={null} settlements={state} performPayout={noPayout} onBack={jest.fn()} />);
  expect(screen.getByText(text)).toBeTruthy();
});

test('the withdrawal conditions open the section they describe and leave the approval step as plain information', async () => {
  const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: (options: object) => void }, 'scrollTo');
  await render(<WorkerEarningsScreen initialMode="payout" earnings={sampleView} payout={null} settlements={{ status: 'ready', items: [settlementOf()] }} performPayout={noPayout} onBack={jest.fn()} />);
  await fireEvent.press(screen.getByLabelText(/^Xác nhận thanh toán, /));
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText(/^Quy trình chi trả, /)).toBeNull();
});
