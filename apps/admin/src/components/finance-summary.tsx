import { moneyShare } from '@/lib/chart-share';
import { SegmentedGauge } from './segmented-gauge';
import { ArrowUpRight, ChartNoAxesCombined, Wallet, ReceiptText } from '@/components/tallie/section-icons';
import { StatusTag } from './status-tag';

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

const reviewKind = { direct: 'Tiền mặt', enterprise_qr: 'Thanh toán QR', debt_repayment: 'Trả hoa hồng' } as const;
const reviewReason = {
  confirmation_mismatch: 'Hai bên xác nhận khác nhau', partial: 'Nhận thiếu tiền', mismatch: 'Thông tin giao dịch không khớp',
  uncertain: 'Chưa xác định được giao dịch', late: 'Giao dịch đến sau khi mã hết hạn', balance_changed: 'Số dư phải trả đã thay đổi',
} as const;

type Debtor = { worker: string; name: string | null; debt: string; due_on: string | null; over_limit: boolean };
type ReviewItem = { reference: string; kind: keyof typeof reviewKind; reason: keyof typeof reviewReason;
  expected: string; observed: string | null; reported_at: string };

export type FinanceSummaryData = Record<typeof metrics[number][0], string> & {
  payment_exceptions: number; sandbox: boolean; overdue_debt?: string; referred_orders?: number;
  review_items?: ReviewItem[]; debtors?: Debtor[];
  refunds_verified?: string; refunds_manual_review?: number;
};

const currency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const count = new Intl.NumberFormat('vi-VN');

type MoneyPair = { title: string; values: [[string, string], [string, string]] };

function MoneyDistribution({ title, values }: MoneyPair) {
  const amounts = [BigInt(values[0][1]), BigInt(values[1][1])] as const;
  const share = moneyShare(...amounts);
  return <section className="ns-chart ns-money-chart">
    <h3 className="admin-section-title">{title}</h3>
    <div className="ns-worker-summary">
      <SegmentedGauge share={share} caption={values[0][0]} />
      <dl>{values.map(([name, amount]) => <div key={name}>
        <dt>{name}</dt><dd>{currency.format(BigInt(amount))}</dd>
      </div>)}</dl>
    </div>
    <p className="ns-hint">{share !== undefined ? 'Tỷ trọng theo số tiền của hai nhóm' : amounts.every(n => n === BigInt(0)) ? 'Chưa phát sinh số tiền' : 'Không đủ điều kiện tính tỷ trọng'}</p>
  </section>;
}

export function PayoutCharts({ data }: { data: FinanceSummaryData }) {
  return <div className="ns-worker-overview ns-payout">
    <MoneyDistribution title="Tiến độ chi trả" values={[['Đã chi trả', data.payout_paid], ['Đang giữ để chi trả', data.payout_pending]]} />
    <section className="ns-chart ns-payable">
      <div className="ns-chart-head"><h3 className="admin-section-title">Số dư phải trả thợ</h3><Wallet size={22} aria-hidden /></div>
      <strong>{currency.format(BigInt(data.worker_payable))}</strong>
      <a href="#hoa-hong">Xem quyết toán và hoa hồng <ArrowUpRight size={18} aria-hidden /></a>
    </section>
  </div>;
}

export function FinanceSummary({ data }: { data: FinanceSummaryData }) {
  return <section aria-label={data.sandbox ? 'Sổ quyết toán thử nghiệm' : 'Sổ quyết toán NestScout'} className="ns-ledger grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
    <h2 className="ns-group"><ChartNoAxesCombined size={17} aria-hidden />Quyết toán và hoa hồng</h2>
    {metrics.slice(0, 4).map(([key, title]) => <div key={key} className="grid gap-3 rounded-xl border bg-card p-4">
      <h2 className="text-sm text-muted-foreground">{title}</h2>
      <p className="text-2xl font-semibold tabular-nums">{currency.format(BigInt(data[key]))}</p>
    </div>)}
    <div className="ns-worker-overview col-span-full">
      <MoneyDistribution title="Thu hoa hồng" values={[['Đã thu', data.commission_collected], ['Phải thu', data.commission_receivable]]} />
      <MoneyDistribution title="Cơ cấu chi phí" values={[['Ưu đãi', data.promotion_cost], ['Thưởng thợ', data.reward_cost]]} />
    </div>
    <h2 className="ns-group"><Wallet size={17} aria-hidden />Dòng tiền và chi phí</h2>
    <dl className="ns-money">{metrics.slice(4).filter(([key]) => key !== 'promotion_cost' && key !== 'reward_cost').map(([key, title]) => <div key={key}>
      <dt>{title}</dt><dd>{currency.format(BigInt(data[key]))}</dd>
    </div>)}</dl>
    <h2 className="ns-group"><ReceiptText size={17} aria-hidden />Theo dõi và đối soát</h2>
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
    {data.refunds_verified !== undefined && data.sandbox ? <div className="grid gap-3 rounded-xl border bg-card p-4">
      <h2 className="text-sm text-muted-foreground">Hoàn tiền thử nghiệm đã xác minh</h2>
      <p className="text-2xl font-semibold tabular-nums">{currency.format(BigInt(data.refunds_verified))}</p>
      <p className="text-sm text-muted-foreground">{count.format(data.refunds_manual_review ?? 0)} hồ sơ cần xem xét thủ công</p>
    </div> : null}
    {data.debtors?.length ? <section className="overflow-hidden rounded-xl border bg-card sm:col-span-2 xl:col-span-4">
      <header className="grid gap-1 px-4 py-3">
        <h2 className="text-sm font-semibold">Thợ nợ gần hoặc quá hạn mức</h2>
        <p className="text-sm text-muted-foreground">Chỉ cảnh báo. Thợ vẫn nhận việc bình thường.</p>
      </header>
      <ul className="divide-y border-t text-sm">
        {data.debtors.map(item => <li key={item.worker} className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="grid min-w-0 gap-0.5">
            <p className="truncate font-medium">{item.name ?? 'Thợ ' + item.worker.slice(0, 8)}</p>
            {item.due_on ? <p className="text-muted-foreground">Hạn gần nhất {item.due_on.split('-').reverse().join('/')}</p> : null}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {item.over_limit ? <StatusTag alert>Vượt hạn mức</StatusTag> : null}
            <span className="font-semibold tabular-nums">{currency.format(BigInt(item.debt))}</span>
          </div>
        </li>)}
      </ul>
    </section> : null}
    {data.review_items?.length ? <section className="grid gap-3 rounded-xl border bg-card p-4 sm:col-span-2 xl:col-span-4">
      <h2 className="text-sm font-semibold">Giao dịch cần đối soát</h2>
      <ul className="grid gap-3">
        {data.review_items.map(item => <li key={item.reference} className="grid gap-1 border-t pt-3 text-sm">
          <p className="font-medium">{reviewKind[item.kind]} · {reviewReason[item.reason] ?? 'Cần đối soát'}</p>
          <p>Dự kiến {currency.format(BigInt(item.expected))}{item.observed === null ? '' : ` · Ghi nhận ${currency.format(BigInt(item.observed))}`}</p>
          <p className="break-all text-muted-foreground">{item.reference}</p>
        </li>)}
      </ul>
    </section> : null}
  </section>;
}
