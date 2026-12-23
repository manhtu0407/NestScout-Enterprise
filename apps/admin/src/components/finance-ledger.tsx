import { useCallback, useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AdminClient } from '@/lib/client';
import { confirmDebtCollection, findCashRefund, loadDebtCollections, postCashRefund, verifyAuthenticatorCode, type CashRefundOrder, type DebtCollection } from '@/lib/data';
import { formatDate } from '@/lib/labels';

import { LoadState, useRead } from './read-state';
import { StatusTag } from './status-tag';

const currency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const money = (value: string) => currency.format(BigInt(value));

export function FinanceLedger({ client, revision, reload, deny }: { client: AdminClient; revision: number; reload: () => void; deny: () => void }) {
  const loader = useCallback((signal: AbortSignal) => loadDebtCollections(client, signal), [client]);
  const load = useRead(String(revision), loader, deny);
  if (!load?.value) return <LoadState failed={load?.failed} retry={reload} />;
  if (load.value.access === 'unavailable') return null;
  if (load.value.access === 'restricted') return <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground" role="status">
    Ghi nhận tiền trả nợ và hoàn tiền mặt cần tài khoản vận hành đã bật ứng dụng xác thực.
  </p>;
  if (load.value.access === 'code_required') return <CodeCheck client={client} reload={reload} />;
  return <>
    {load.value.items.length ? <section className="overflow-hidden rounded-xl border bg-card" aria-label="Thợ báo trả hoa hồng">
      <header className="grid gap-1 px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">Thợ báo trả hoa hồng</h2>
          <StatusTag alert>{load.value.items.length}</StatusTag>
        </div>
        <p className="text-sm text-muted-foreground">Chỉ xác nhận khi sao kê có đúng số tiền và đúng nội dung chuyển khoản.</p>
      </header>
      <div className="divide-y border-t">{load.value.items.map(row => <CollectionRow key={row.reference} client={client} row={row} reload={reload} />)}</div>
    </section> : null}
    <CashRefund client={client} />
  </>;
}

function CodeCheck({ client, reload }: { client: AdminClient; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const code = String(new FormData(form).get('otp') ?? '');
    form.reset();
    setBusy(true);
    setFailed(false);
    const outcome = await verifyAuthenticatorCode(client, code).catch(() => 'rejected' as const);
    setBusy(false);
    if (outcome === 'verified') reload();
    else setFailed(true);
  }

  return <section className="grid gap-3 rounded-xl border bg-card p-4" aria-label="Mở công cụ ghi nhận tiền">
    <div className="grid gap-1">
      <h2 className="text-sm font-semibold">Ghi nhận tiền trả nợ và hoàn tiền mặt</h2>
      <p className="text-sm text-muted-foreground">Nhập mã xác thực để mở công cụ này.</p>
    </div>
    <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
      <label className="grid gap-1 text-xs text-muted-foreground">Mã trong ứng dụng xác thực
        <Input name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={busy} /></label>
      <Button type="submit" variant="outline" disabled={busy}>Xác minh</Button>
    </form>
    {failed ? <p role="alert" className="text-sm text-destructive">Không xác minh được mã. Đợi mã mới rồi thử lại.</p> : null}
  </section>;
}

function CollectionRow({ client, row, reload }: { client: AdminClient; row: DebtCollection; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setFailed(false);
    try {
      await confirmDebtCollection(client, row.reference, Number(form.get('amount')), String(form.get('bank') ?? '').trim());
      reload();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <details className="px-4 py-3 text-sm">
    <summary className="cursor-pointer"><span className="font-medium">{row.worker ?? 'Thợ chưa có tên'}</span> · <span className="font-semibold tabular-nums">{money(row.amount)}</span></summary>
    <p className="mt-2 text-muted-foreground">Nội dung <span className="font-medium text-foreground select-all">{row.memo}</span> · Mở mã lúc {formatDate(row.requested_at)}</p>
    <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={submit}>
      <label className="grid min-w-44 flex-1 gap-1 text-xs text-muted-foreground">Số tiền trên sao kê <Input name="amount" inputMode="numeric" pattern="[1-9][0-9]{0,12}" required disabled={busy} /></label>
      <label className="grid min-w-44 flex-1 gap-1 text-xs text-muted-foreground">Mã giao dịch ngân hàng <Input name="bank" required minLength={4} maxLength={100} disabled={busy} /></label>
      <Button type="submit" disabled={busy}>Xác nhận đã nhận tiền</Button>
      {failed ? <p role="alert" className="basis-full text-destructive">Chưa ghi nhận. Số tiền phải đúng bằng khoản thợ báo trả; tải lại để kiểm tra trước khi thử lại.</p> : null}
    </form>
  </details>;
}

function CashRefund({ client }: { client: AdminClient }) {
  const [order, setOrder] = useState<CashRefundOrder | null>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  async function run(work: () => Promise<void>, failure: string) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await work();
    } catch {
      setNotice(failure);
    } finally {
      setBusy(false);
    }
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reference = String(new FormData(event.currentTarget).get('reference') ?? '').trim();
    setOrder(undefined);
    void run(async () => setOrder(await findCashRefund(client, reference)), 'Không tìm được đơn. Hãy thử lại.');
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!order) return;
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const returned = await postCashRefund(client, order.job, String(form.get('amount')), String(form.get('labour')), String(form.get('note') ?? '').trim());
      setOrder(undefined);
      setNotice(`Đã ghi hoàn tiền. NestScout trả lại thợ ${money(returned)} hoa hồng. Bấm Tải lại để cập nhật số liệu phía trên.`);
    }, 'Chưa ghi được. Đơn có thể đã được hoàn, hoặc số tiền vượt mức cho phép.');
  }

  return <section className="grid gap-3 rounded-xl border bg-card p-4" aria-label="Ghi nhận hoàn tiền mặt">
    <div className="grid gap-1">
      <h2 className="text-sm font-semibold">Ghi nhận hoàn tiền mặt</h2>
      <p className="text-sm text-muted-foreground">Dùng khi thợ đã trả lại tiền mặt cho khách. Mỗi đơn chỉ ghi được một lần.</p>
    </div>
    <form className="flex flex-wrap items-end gap-2" onSubmit={search}>
      <label className="grid gap-1 text-xs text-muted-foreground">Mã đơn <Input name="reference" required maxLength={64} autoComplete="off" disabled={busy} /></label>
      <Button type="submit" variant="outline" disabled={busy}>Tìm đơn</Button>
    </form>
    {order === null ? <p role="status" className="text-sm">Không có đơn tiền mặt đã thanh toán nào khớp mã này.</p> : null}
    {order ? <form key={order.job} className="grid gap-3 border-t pt-3" onSubmit={submit}>
      <dl className="grid grid-cols-3 gap-3 text-sm">
        {([['Khách đã trả', order.payable], ['Tiền công chịu phí', order.labour], ['Hoa hồng', order.commission]] as const).map(([label, value]) => <div key={label} className="grid gap-0.5">
          <dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums">{money(value)}</dd>
        </div>)}
      </dl>
      <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
        <label className="grid gap-1">Số tiền đã hoàn cho khách <Input name="amount" type="number" min="1" max={order.payable} required disabled={busy} /></label>
        <label className="grid gap-1">Trong đó tiền công <Input name="labour" type="number" min="0" max={order.labour} required disabled={busy} /></label>
        <label className="grid gap-1 sm:col-span-2">Lý do <Input name="note" required minLength={4} maxLength={500} disabled={busy} /></label>
      </div>
      <p className="text-sm text-muted-foreground">NestScout trả lại hoa hồng cho thợ theo phần tiền công được hoàn.</p>
      <Button type="submit" className="justify-self-start" disabled={busy}>Ghi hoàn tiền</Button>
    </form> : null}
    {notice ? <p role="status" className="text-sm">{notice}</p> : null}
  </section>;
}
