import { QrFrame } from '@/features/shared';

export type DepositAudience = 'customer' | 'worker';

export const depositComingSoon: Readonly<Record<DepositAudience, { title: string; hint: string }>> = {
  customer: {
    title: 'Đặt cọc bằng mã QR',
    hint: 'Tính năng này sắp ra mắt. Hiện chưa hỗ trợ đặt cọc bằng mã QR, nên không có mã nào để chuyển tiền.',
  },
  worker: {
    title: 'Đặt cọc bằng mã QR',
    hint: 'Tính năng này sắp ra mắt. Hiện chưa hỗ trợ đặt cọc bằng mã QR.',
  },
};

export function DepositComingSoon({ audience }: { audience: DepositAudience }) {
  const copy = depositComingSoon[audience];
  return <QrFrame title={copy.title} hint={copy.hint} />;
}
