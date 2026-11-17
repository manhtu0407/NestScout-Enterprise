import { QrFrame } from '@/features/shared';

export type DepositAudience = 'customer' | 'worker';

export const depositComingSoon: Readonly<Record<DepositAudience, { title: string; hint: string }>> = {
  customer: {
    title: 'Đặt cọc bằng mã QR',
    hint: 'Tính năng này sắp ra mắt. Hiện chưa có khoản cọc nào được yêu cầu và không có mã QR để chuyển tiền; thợ đã nhận việc không phụ thuộc vào khoản cọc.',
  },
  worker: {
    title: 'Đặt cọc bằng mã QR',
    hint: 'Tính năng này sắp ra mắt. Hiện khách chưa phải đặt cọc, nên không có khoản cọc nào để chờ xác minh.',
  },
};

export function DepositComingSoon({ audience }: { audience: DepositAudience }) {
  const copy = depositComingSoon[audience];
  return <QrFrame title={copy.title} hint={copy.hint} />;
}
