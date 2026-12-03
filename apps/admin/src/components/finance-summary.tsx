const metrics = [
  ['gmv', 'Giá trị đơn đã quyết toán'],
  ['commission_accrued', 'Hoa hồng phát sinh'],
  ['commission_collected', 'Hoa hồng đã thu'],
  ['commission_receivable', 'Hoa hồng phải thu'],
  ['worker_payable', 'Số dư phải trả thợ'],
  ['promotion_cost', 'Chi phí ưu đãi'],
  ['enterprise_receipts', 'Tiền vào tài khoản doanh nghiệp'],
  ['payout_pending', 'Đang giữ để chi trả'],
  ['payout_paid', 'Đã chi trả'],
  ['reward_cost', 'Chi phí thưởng thợ'],
] as const;

export type FinanceSummaryData = Record<typeof metrics[number][0], string> & {
  payment_exceptions: number; sandbox: boolean; overdue_debt?: string; referred_orders?: number;
};

const currency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const count = new Intl.NumberFormat('vi-VN');

export function FinanceSummary({ data }: { data: FinanceSummaryData }) {
  return <section aria-label={data.sandbox ? 'Sổ quyết toán thử nghiệm' : 'Sổ quyết toán NestScout'} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
    {metrics.map(([key, title]) => <div key={key} className="grid gap-3 rounded-xl border bg-card p-4">
      <h2 className="text-sm text-muted-foreground">{title}</h2>
      <p className="text-2xl font-semibold tabular-nums">{currency.format(BigInt(data[key]))}</p>
    </div>)}
    <div className="grid gap-3 rounded-xl border bg-card p-4">
      <h2 className="text-sm text-muted-foreground">Giao dịch cần xem xét</h2>
      <p className="text-2xl font-semibold tabular-nums">{count.format(data.payment_exceptions)}</p>
    </div>
    {data.overdue_debt !== undefined ? <div className="grid gap-3 rounded-xl border bg-card p-4">
      <h2 className="text-sm text-muted-foreground">Hoa hồng quá hạn</h2>
      <p className="text-2xl font-semibold tabular-nums">{currency.format(BigInt(data.overdue_debt))}</p>
    </div> : null}
    {data.referred_orders !== undefined ? <div className="grid gap-3 rounded-xl border bg-card p-4">
      <h2 className="text-sm text-muted-foreground">Đơn giới thiệu đã thanh toán</h2>
      <p className="text-2xl font-semibold tabular-nums">{count.format(data.referred_orders)}</p>
    </div> : null}
  </section>;
}
