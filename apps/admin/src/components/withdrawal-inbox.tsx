import { SegmentedGauge } from './segmented-gauge';
import { useCallback, useState, type FormEvent } from 'react';
import { toQR } from 'toqr';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AdminClient } from '@/lib/client';
import { loadFinanceWithdrawals, updateFinanceWithdrawal, type WithdrawalItem, type WithdrawalState } from '@/lib/data';
import { formatDate } from '@/lib/labels';
import { transferPayload } from '@/lib/transfer-qr';
import { LoadState, useRead } from './read-state';

const formatAmount = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const stateLabel: Record<WithdrawalState, string> = {
  requested: 'Chờ xử lý',
  processing: 'Đang chuyển thủ công',
  uncertain: 'Chưa rõ kết quả',
  paid: 'Đã đối soát',
  rejected: 'Đã từ chối',
  failed: 'Không phát sinh chuyển tiền',
};

function TransferCode({ payload, sandbox }: { payload: string; sandbox: boolean }) {
  const cells = toQR(payload);
  const width = Math.sqrt(cells.length);
  const ink = Array.from(cells, (set, index) => set ? 'M' + (index % width) + ' ' + Math.floor(index / width) + 'h1v1h-1z' : '').join('');
  return <svg role="img" aria-label={sandbox ? 'Mã QR rút tiền thử nghiệm' : 'Mã VietQR chuyển tiền'} className="size-44" viewBox={`-4 -4 ${width + 8} ${width + 8}`} shapeRendering="crispEdges">
    <rect x="-4" y="-4" width={width + 8} height={width + 8} fill="#fff" /><path d={ink} fill="#000" />
  </svg>;
}

export function WithdrawalInbox({ client, request, revision, reload, deny }: {
  client: AdminClient; request: string | null; revision: number; reload: () => void; deny: () => void;
}) {
  const loader = useCallback((signal: AbortSignal) => loadFinanceWithdrawals(client, request, signal), [client, request]);
  const load = useRead(`${request ?? ''}/${revision}`, loader, deny);
  if (!load?.value) return <LoadState failed={load?.failed} retry={reload} />;
  const items = load.value.items?.filter(item => item.sandbox && item.synthetic_reconciliation) ?? [];

  const paid = items.filter(item => item.state === 'paid').length;
  return <section className="grid gap-4" aria-label="Hộp thư yêu cầu rút tiền">
    {!request && items.length > 0 && <section className="ns-chart">
      <h2 className="admin-section-title">Đối soát thử nghiệm</h2>
      <div className="ns-worker-summary">
        <SegmentedGauge share={paid / items.length} caption="Đã đối soát" />
        <dl>{Object.entries(stateLabel).map(([state, title]) => <div key={state}>
          <dt>{title}</dt><dd>{items.filter(item => item.state === state).length}</dd>
        </div>)}</dl>
      </div>
    </section>}
    {request ? <a href="#rut-tien" className="w-fit underline">Tất cả yêu cầu rút tiền</a> : null}
    {items.length === 0 ? <p className="rounded-xl border bg-card p-4" role="status">Không có yêu cầu rút tiền thử nghiệm trong danh sách này.</p>
      : items.map(item => request ? <WithdrawalDetails key={item.id} client={client} item={item} reload={reload} />
        : <a key={item.id} href={'#rut-tien/' + item.id} className="admin-feedback rounded-xl border bg-card p-4 hover:bg-muted">
          <span className="font-medium">{item.worker_name} · {formatAmount.format(BigInt(item.amount))}</span>
          <span className="block text-sm text-muted-foreground">{item.sandbox ? 'Thử nghiệm · ' : ''}{stateLabel[item.state]}</span>
        </a>)}
  </section>;
}

function WithdrawalDetails({ client, item, reload }: { client: AdminClient; item: WithdrawalItem; reload: () => void }) {
  const [change, setChange] = useState<WithdrawalState>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(false);
  const payload = item.state === 'processing' ? item.synthetic_reconciliation
    ? 'NS-SYNTHETIC-WITHDRAWAL:' + item.memo + ':VND:' + item.amount
    : item.sandbox ? null : transferPayload(item) : null;
  const choices: WithdrawalState[] = item.state === 'requested' ? ['processing', 'rejected']
    : item.state === 'processing' ? ['uncertain', 'failed'] : item.state === 'uncertain' ? ['failed'] : [];
  if ((!item.sandbox || item.synthetic_reconciliation) && (item.state === 'processing' || item.state === 'uncertain')) choices.push('paid');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!change || busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setFailure(false);
    try {
      await updateFinanceWithdrawal(client, item, change, form);
      reload();
    } catch {
      setFailure(true);
    } finally {
      setBusy(false);
    }
  }

  return <div className="ns-review-detail grid gap-4 rounded-xl border bg-card p-4 md:p-6">
    <h2 className="admin-section-title">{item.worker_name}</h2>
    <p>{stateLabel[item.state]} · {formatAmount.format(BigInt(item.amount))}{item.sandbox ? ' · Thử nghiệm' : ''}</p>
    <dl className="grid gap-2 break-words text-sm sm:grid-cols-2">
      <div><dt className="text-muted-foreground">Mã thợ</dt><dd>{item.worker_id}</dd></div>
      <div><dt className="text-muted-foreground">Ngân hàng</dt><dd>{item.bank_name}</dd></div>
      <div><dt className="text-muted-foreground">Người thụ hưởng</dt><dd>{item.holder}</dd></div>
      <div><dt className="text-muted-foreground">Số tài khoản</dt><dd>{item.account}</dd></div>
      <div><dt className="text-muted-foreground">Nội dung chuyển khoản</dt><dd>{item.memo}</dd></div>
      <div><dt className="text-muted-foreground">Ngày yêu cầu</dt><dd>{formatDate(item.requested_at)}</dd></div>
    </dl>
    {payload ? <TransferCode payload={payload} sandbox={item.sandbox} /> : null}
    {item.state === 'uncertain' ? <p role="status">Kiểm tra sao kê trước khi cập nhật. Không thực hiện chuyển tiền lần nữa.</p> : null}
    {item.events.length ? <ul className="grid gap-1 text-sm text-muted-foreground">
      {item.events.map(event => <li key={event.state}>{formatDate(event.at)} · {stateLabel[event.state]} · {event.reason} · {event.actor}</li>)}
    </ul> : null}
    {choices.length ? <div className="flex flex-wrap gap-2">
      {choices.map(choice => <Button key={choice} disabled={busy} variant={change === choice ? 'default' : 'outline'}
        aria-pressed={change === choice} onClick={() => { setChange(choice); setFailure(false); }}>{stateLabel[choice]}</Button>)}
    </div> : null}
    {change ? <details key={change} className="ns-disclosure" open>
      <summary aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); }}>{stateLabel[change]}</summary>
      <form key={change} onSubmit={submit} className="grid max-w-md gap-2">
        <label className="grid gap-1">Lý do hoặc nội dung đối soát <Input name="reason" required maxLength={240} disabled={busy} /></label>
        {item.synthetic_reconciliation && (change === 'paid' || change === 'failed')
          ? <p role="status">Đối soát dữ liệu thử nghiệm · {item.memo} · {formatAmount.format(BigInt(item.amount))}</p> : null}
        {change === 'failed' && !item.synthetic_reconciliation ? <label className="grid gap-1">Mã tham chiếu sao kê đã kiểm tra <Input name="statement" required maxLength={100} disabled={busy} /></label> : null}
        {change === 'paid' && !item.synthetic_reconciliation ? <>
          <label className="grid gap-1">Mã giao dịch ngân hàng <Input name="transaction" required maxLength={100} disabled={busy} /></label>
          <label className="grid gap-1">Mã tham chiếu sao kê đã kiểm tra <Input name="statement" required maxLength={100} disabled={busy} /></label>
          <label className="grid gap-1">Thời gian trên sao kê (giờ Việt Nam) <Input name="bank_time" type="datetime-local" required disabled={busy} /></label>
          <label className="grid gap-1">Số tiền trên sao kê <Input name="amount" inputMode="numeric" pattern="[1-9][0-9]{0,12}" required disabled={busy} /></label>
          <label className="grid gap-1">Tài khoản nhận trên sao kê <Input name="account" inputMode="numeric" pattern="[0-9]{6,19}" required disabled={busy} /></label>
          <label className="grid gap-1">Nội dung trên sao kê <Input name="memo" required maxLength={22} disabled={busy} /></label>
        </> : null}
        {failure ? <p role="alert" className="text-destructive">Chưa cập nhật được yêu cầu. Tải lại để kiểm tra trạng thái trước khi thử lại.</p> : null}
        <Button type="submit" disabled={busy}>Lưu kết quả</Button>
      </form>
    </details> : null}
  </div>;
}
