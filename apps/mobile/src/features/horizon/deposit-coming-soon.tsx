import { QrFrame } from '@/features/shared';

import { payoutIconImages } from './sidebar-icon-assets';

export type DepositAudience = 'customer' | 'worker';

export const depositComingSoon: Readonly<Record<DepositAudience, { title: string; hint: string }>> = {
  customer: {
    title: 'Đặt cọc bằng mã QR',
    hint: 'Tính năng sắp ra mắt. Hiện chưa có mã QR để chuyển tiền cọc.',
  },
  worker: {
    title: 'Đặt cọc bằng mã QR',
    hint: 'Sắp ra mắt, khách chưa thể chuyển cọc.',
  },
};

export function DepositComingSoon({ audience }: { audience: DepositAudience }) {
  const copy = depositComingSoon[audience];
  return <QrFrame title={copy.title} hint={copy.hint} art={payoutIconImages.qr} />;
}
