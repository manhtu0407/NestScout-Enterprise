import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Share } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { financeRpc } from '@/features/shared';

import { Sidebar } from './sidebar';
import { useFinanceCapability } from './use-finance-capability';
import { WorkerSidebarBody } from './worker-sidebar-body';

jest.mock('@/features/shared', () => ({ ...jest.requireActual('@/features/shared'), financeRpc: jest.fn() }));
jest.mock('./use-finance-capability', () => ({ useFinanceCapability: jest.fn() }));

const rpc = jest.mocked(financeRpc);
const capability = jest.mocked(useFinanceCapability);
const code = '0123456789abcdef01';
const initialMetrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } };

beforeEach(() => {
  jest.clearAllMocks();
  capability.mockReturnValue('disabled');
});

async function renderCustomerSidebar() {
  await render(<SafeAreaProvider initialMetrics={initialMetrics}>
    <Sidebar visible onClose={jest.fn()} onNavigate={jest.fn()} mode="client" modePending={false} modeNotice={null} onModeSelect={jest.fn()} onModeCancel={jest.fn()} onDismissModeNotice={jest.fn()} inviteUserId="customer-1"/>
  </SafeAreaProvider>);
}

async function renderWorkerBody() {
  await render(<SafeAreaProvider initialMetrics={initialMetrics}>
    <WorkerSidebarBody onNavigate={jest.fn()} onOpenAccount={jest.fn()} onChooseMode={jest.fn()} accountLabel="Tài khoản" inviteUserId="worker-1"/>
  </SafeAreaProvider>);
}

function labelsOfButtons(): (string | undefined)[] {
  return screen.getAllByRole('button').map(button => button.props.accessibilityLabel);
}

test('the customer invite row sits directly under Báo giá and shows coming soon while the finance switch is off', async () => {
  await renderCustomerSidebar();
  const labels = labelsOfButtons();
  const quotes = labels.indexOf('Báo giá');
  expect(quotes).toBeGreaterThan(-1);
  expect(labels[quotes + 1]).toBe('Nhập mã mời');
  expect(labels[quotes + 2]).toBe('Thợ đã lưu');
  expect(screen.getByText('Sắp có')).toBeTruthy();
  expect(screen.getByLabelText('Nhập mã mời').props.accessibilityState.disabled).toBe(true);
  expect(rpc).not.toHaveBeenCalled();
});

test('a customer who can still claim a code enters it in the row, and the saved code replaces the field', async () => {
  capability.mockReturnValue('enabled');
  rpc.mockResolvedValueOnce({ state: 'ready', code, claimed: false, can_claim: true });
  await renderCustomerSidebar();
  await waitFor(() => expect(screen.getByLabelText('Nhập mã mời').props.accessibilityState.disabled).toBe(false));
  expect(screen.queryByLabelText('Mã mời từ thợ')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Nhập mã mời'));
  await fireEvent.changeText(screen.getByLabelText('Mã mời từ thợ'), code.toUpperCase());
  rpc.mockResolvedValueOnce({ state: 'ready', code, claimed: true, can_claim: false });
  await fireEvent.press(screen.getByText('Xác nhận mã mời'));
  await waitFor(() => expect(rpc).toHaveBeenLastCalledWith('customer-1', 'finance_referral', { p_code: code }, expect.any(AbortSignal)));
  expect(await screen.findByText('Đã ghi nhận mã mời')).toBeTruthy();
  expect(screen.queryByLabelText('Mã mời từ thợ')).toBeNull();
  expect(screen.getByLabelText('Nhập mã mời').props.accessibilityState.disabled).toBe(true);
});

test('a code the professional does not allow keeps the field open and says why', async () => {
  capability.mockReturnValue('enabled');
  rpc.mockResolvedValueOnce({ state: 'ready', code, claimed: false, can_claim: true });
  await renderCustomerSidebar();
  await waitFor(() => expect(screen.getByLabelText('Nhập mã mời').props.accessibilityState.disabled).toBe(false));
  await fireEvent.press(screen.getByLabelText('Nhập mã mời'));
  await fireEvent.changeText(screen.getByLabelText('Mã mời từ thợ'), code);
  rpc.mockResolvedValueOnce({ state: 'invalid' });
  await fireEvent.press(screen.getByText('Xác nhận mã mời'));
  expect(await screen.findByText('Mã này không dùng được. Kiểm tra lại mã của thợ.')).toBeTruthy();
  expect(screen.getByLabelText('Mã mời từ thợ').props.value).toBe(code);
});

test('a customer whose code cannot be loaded sees a retry message and no phone prompt', async () => {
  capability.mockReturnValue('enabled');
  rpc.mockRejectedValueOnce(new Error('network'));
  await renderCustomerSidebar();
  expect(await screen.findByText('Chưa tải được. Thử lại sau.')).toBeTruthy();
  expect(screen.getByLabelText('Nhập mã mời').props.accessibilityState.disabled).toBe(true);
  expect(screen.queryByText('Xác minh số điện thoại để dùng')).toBeNull();
});

test('the worker invite row sits directly under Việc mới, keeps the code out of the row and shares it from the panel', async () => {
  capability.mockReturnValue('enabled');
  rpc.mockResolvedValueOnce({ state: 'ready', code, claimed: false, can_claim: false });
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  await renderWorkerBody();
  await waitFor(() => expect(screen.getByLabelText('Mã mời của bạn').props.accessibilityState.disabled).toBe(false));
  expect(screen.queryByText(code)).toBeNull();
  const labels = labelsOfButtons();
  const offers = labels.indexOf('Việc mới');
  expect(labels[offers + 1]).toBe('Mã mời của bạn');
  await fireEvent.press(screen.getByLabelText('Mã mời của bạn'));
  expect(screen.getByText(code)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Chia sẻ mã'));
  expect(share).toHaveBeenCalledWith({ message: `Mã mời NestScout của tôi: ${code}` });
  expect(rpc).toHaveBeenCalledWith('worker-1', 'finance_referral', {}, expect.any(AbortSignal));
  share.mockRestore();
});

test('when sharing is refused the worker is told to copy the code from the panel', async () => {
  capability.mockReturnValue('enabled');
  rpc.mockResolvedValueOnce({ state: 'ready', code, claimed: false, can_claim: false });
  const share = jest.spyOn(Share, 'share').mockRejectedValue(new Error('Share is not supported in this browser'));
  await renderWorkerBody();
  await waitFor(() => expect(screen.getByLabelText('Mã mời của bạn').props.accessibilityState.disabled).toBe(false));
  await fireEvent.press(screen.getByLabelText('Mã mời của bạn'));
  await fireEvent.press(screen.getByLabelText('Chia sẻ mã'));
  expect(await screen.findByText('Chưa chia sẻ được. Bạn có thể chọn mã để sao chép.')).toBeTruthy();
  expect(screen.getByText(code)).toBeTruthy();
  share.mockRestore();
});

test('when native sharing is unavailable on web the code is copied and the panel says so', async () => {
  capability.mockReturnValue('enabled');
  rpc.mockResolvedValueOnce({ state: 'ready', code, claimed: false, can_claim: false });
  const share = jest.spyOn(Share, 'share').mockRejectedValue(new Error('Share is not supported in this browser'));
  const writeText = jest.fn().mockResolvedValue(undefined);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true });
  try {
    await renderWorkerBody();
    await waitFor(() => expect(screen.getByLabelText('Mã mời của bạn').props.accessibilityState.disabled).toBe(false));
    await fireEvent.press(screen.getByLabelText('Mã mời của bạn'));
    await fireEvent.press(screen.getByLabelText('Chia sẻ mã'));
    expect(await screen.findByText('Đã sao chép mã.')).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(code);
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else Reflect.deleteProperty(globalThis, 'navigator');
    share.mockRestore();
  }
});

test('collapsing the worker row clears a sharing notice so it never shows on the closed row', async () => {
  capability.mockReturnValue('enabled');
  rpc.mockResolvedValueOnce({ state: 'ready', code, claimed: false, can_claim: false });
  const share = jest.spyOn(Share, 'share').mockRejectedValue(new Error('Share is not supported in this browser'));
  await renderWorkerBody();
  await waitFor(() => expect(screen.getByLabelText('Mã mời của bạn').props.accessibilityState.disabled).toBe(false));
  await fireEvent.press(screen.getByLabelText('Mã mời của bạn'));
  await fireEvent.press(screen.getByLabelText('Chia sẻ mã'));
  expect(await screen.findByText('Chưa chia sẻ được. Bạn có thể chọn mã để sao chép.')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Mã mời của bạn'));
  expect(screen.queryByText('Chưa chia sẻ được. Bạn có thể chọn mã để sao chép.')).toBeNull();
  expect(screen.queryByText(code)).toBeNull();
  share.mockRestore();
});

test('while the finance check is still in flight the worker row says loading, not coming soon', async () => {
  capability.mockReturnValue('loading');
  await renderWorkerBody();
  expect(screen.getByText('Đang tải…')).toBeTruthy();
  expect(screen.queryByText('Sắp có')).toBeNull();
  expect(screen.getByLabelText('Mã mời của bạn').props.accessibilityState.disabled).toBe(true);
  expect(rpc).not.toHaveBeenCalled();
});

test('the worker invite row stays disabled and shows coming soon while the finance switch is off', async () => {
  await renderWorkerBody();
  expect(screen.getByText('Sắp có')).toBeTruthy();
  expect(screen.getByLabelText('Mã mời của bạn').props.accessibilityState.disabled).toBe(true);
  expect(rpc).not.toHaveBeenCalled();
});
