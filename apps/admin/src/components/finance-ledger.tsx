import { useCallback, useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AdminClient } from '@/lib/client';
import { confirmDebtCollection, findCashRefund, loadDebtCollections, postCashRefund, verifyAuthenticatorCode, type CashRefundOrder, type DebtCollection } from '@/lib/data';
import { formatDate } from '@/lib/labels';

import { LoadState, useRead } from './read-state';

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
    {load.value.items.length ? <section className="grid gap-3" aria-label="Thợ báo trả hoa hồng">
      <h2 className="admin-section-title">Thợ báo trả hoa hồng</h2>
      <p className="text-sm text-muted-foreground">Chỉ xác nhận khi sao kê có đúng số tiền và đúng nội dung chuyển khoản.</p>
      {load.value.items.map(row => <CollectionRow key={row.reference} client={client} row={row} reload={reload} />)}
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
    <h2 className="admin-section-title">Ghi nhận tiền trả nợ và hoàn tiền mặt</h2>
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

  return <details className="rounded-xl border bg-card p-4">
    <summary className="cursor-pointer font-medium">{row.worker ?? 'Thợ chưa có tên'} · {money(row.amount)}</summary>
    <p className="mt-2 text-sm">Nội dung chuyển khoản {row.memo} · Mở mã lúc {formatDate(row.requested_at)}</p>
    <form className="mt-2 grid max-w-md gap-2" onSubmit={submit}>
      <label className="grid gap-1">Số tiền trên sao kê <Input name="amount" inputMode="numeric" pattern="[1-9][0-9]{0,12}" required disabled={busy} /></label>
      <label className="grid gap-1">Mã giao dịch ngân hàng <Input name="bank" required minLength={4} maxLength={100} disabled={busy} /></label>
      <Button type="submit" disabled={busy}>Xác nhận đã nhận tiền</Button>
      {failed ? <p role="alert" className="text-destructive">Chưa ghi nhận. Số tiền phải đúng bằng khoản thợ báo trả; tải lại để kiểm tra trước khi thử lại.</p> : null}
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
    <h2 className="admin-section-title">Ghi nhận hoàn tiền mặt</h2>
    <p className="text-sm text-muted-foreground">Dùng khi thợ đã trả lại tiền mặt cho khách. NestScout trả lại hoa hồng theo phần tiền công được hoàn. Mỗi đơn chỉ ghi được một lần.</p>
    <form className="flex flex-wrap items-end gap-2" onSubmit={search}>
      <label className="grid gap-1 text-xs text-muted-foreground">Mã đơn <Input name="reference" required maxLength={64} autoComplete="off" disabled={busy} /></label>
      <Button type="submit" variant="outline" disabled={busy}>Tìm đơn</Button>
    </form>
    {order === null ? <p role="status">Không có đơn tiền mặt đã thanh toán nào khớp mã này.</p> : null}
    {order ? <form key={order.job} className="grid max-w-md gap-2" onSubmit={submit}>
      <p className="text-sm">Khách đã trả {money(order.payable)} · Tiền công chịu phí {money(order.labour)} · Hoa hồng {money(order.commission)}</p>
      <label className="grid gap-1">Số tiền đã hoàn cho khách <Input name="amount" type="number" min="1" max={order.payable} required disabled={busy} /></label>
      <label className="grid gap-1">Trong đó tiền công <Input name="labour" type="number" min="0" max={order.labour} required disabled={busy} /></label>
      <label className="grid gap-1">Lý do <Input name="note" required minLength={4} maxLength={500} disabled={busy} /></label>
      <Button type="submit" disabled={busy}>Ghi hoàn tiền</Button>
    </form> : null}
    {notice ? <p role="status">{notice}</p> : null}
  </section>;
}
