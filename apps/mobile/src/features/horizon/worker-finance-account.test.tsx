import { render, screen } from '@testing-library/react-native';

import { financeRpc } from '@/features/shared';

import { WorkerFinanceAccount } from './worker-finance-account';

jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), financeRpc: jest.fn() }));

const account = { balance: '-520000', available: '0', held: '0', reserved: '0', debt: '520000', debt_limit: '500000', debt_warning: true, debt_repayment_available: false,
  debt_obligations: [{ job: 'late', due_on: '2020-01-31', outstanding: '120000' }, { job: 'open', due_on: '2999-01-31', outstanding: '400000' }], entries: [] };
const serve = (value: object) => jest.mocked(financeRpc).mockImplementation(async (_user, name) => (name === 'finance_worker_account' ? value : null));

beforeEach(() => jest.clearAllMocks());

test('debt at the limit warns, marks overdue items and says work continues', async () => {
  serve(account);
  await render(<WorkerFinanceAccount userId="worker" />);
  expect(await screen.findByText(/Nợ hoa hồng đã tới mức 500\.000/)).toBeTruthy();
  expect(screen.getByText(/Bạn vẫn nhận việc bình thường/)).toBeTruthy();
  expect(screen.getByLabelText(/^Nợ hoa hồng 520\.000/)).toBeTruthy();
  expect(screen.getByText(/^Hạn mức 500\.000/)).toBeTruthy();
  expect(screen.getByText('Quá hạn từ 31/01/2020')).toBeTruthy();
  expect(screen.getByText('Hạn trả 31/01/2999')).toBeTruthy();
  expect(screen.getByText('Trả nợ cho NestScout qua QR')).toBeTruthy();
});

test('debt near the limit uses the softer warning, and an older policy keeps its own wording', async () => {
  serve({ ...account, balance: '-400000', debt: '400000', debt_repayment_available: true });
  const view = await render(<WorkerFinanceAccount userId="worker" />);
  expect(await screen.findByText(/Nợ hoa hồng sắp tới mức 500\.000/)).toBeTruthy();
  expect(screen.queryByText('Trả nợ cho NestScout qua QR')).toBeNull();
  await view.unmount();
  serve({ ...account, debt_limit: null });
  await render(<WorkerFinanceAccount userId="worker" />);
  expect(await screen.findByText('Hoa hồng đang gần hoặc đã chạm hạn mức')).toBeTruthy();
});

test('each ledger entry names its reason and shows a signed amount', async () => {
  const entry = { job: 'job-1', at: '2026-12-23T03:00:00Z', delta: '-90000', commission: '90000', promotion: '20000' };
  serve({ ...account, entries: [entry, { ...entry, job: 'job-2', kind: 'refund', delta: '15000', commission: '0', promotion: '0' }] });
  await render(<WorkerFinanceAccount userId="worker" />);
  expect(await screen.findByText(/^Hoa hồng 90\.000/)).toBeTruthy();
  expect(screen.getByText(/^-90\.000/)).toBeTruthy();
  expect(screen.getByText(/NestScout hỗ trợ 20\.000/)).toBeTruthy();
  expect(screen.getByText('Điều chỉnh hoàn tiền')).toBeTruthy();
  expect(screen.getByText(/^\+15\.000/)).toBeTruthy();
});
