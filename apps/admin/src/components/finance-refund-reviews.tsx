import { useCallback, useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AdminClient } from '@/lib/client';

import { LoadState, useRead } from './read-state';

type RefundState = 'awaiting_evidence' | 'manual_review' | 'awaiting_allocation_reconciliation' | 'posted';
type Allocation = {
  reference: string; rationale: string; commission: string; promotion: string; worker: string;
  proposed_at: string; reconciled_at: string | null; can_withdraw?: boolean;
};
type RefundReview = {
  reference: string; reason: string; expected: string; state: RefundState; decision: string | null;
  evidence?: { reference: string; amount: string; verified_at: string } | null;
  allocation?: Allocation | null;
  withdrawals?: { reference: string; reason: string; withdrawn_at: string }[];
};
type RefundOrder = {
  job: string; order_reference: string; expected: string; method?: 'direct' | 'enterprise_qr'; review: RefundReview | null;
  quote?: string; quote_version?: number; gross?: string; commission?: string; promotion?: string;
  worker?: string; settled_at?: string;
};

const status: Record<RefundState, string> = {
  awaiting_evidence: 'Chờ người thứ hai đối soát', manual_review: 'Cần xem xét thủ công',
  awaiting_allocation_reconciliation: 'Chờ đối soát phân bổ độc lập', posted: 'Đã ghi bút toán điều chỉnh',
};
const decision: Record<string, string> = {
  worker_funds_used: 'Số dư đã sử dụng, đang giữ hoặc đã rút', benefit_used: 'Ưu đãi hoặc thưởng đã phát sinh',
  debt_recovered: 'Khoản thu đã được dùng để trả hoa hồng',
  direct_cash_review: 'Cần đối soát khoản tiền khách đã trả trực tiếp cho thợ',
  partial_allocation_review: 'Cần duyệt cách phân bổ khoản hoàn một phần',
};
const currency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const dateTime = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });

export function FinanceRefundReviews({ client, revision, reload, deny }: {
  client: AdminClient; revision: number; reload: () => void; deny: () => void;
}) {
  const loader = useCallback(async (signal: AbortSignal) => {
    const { data, error } = await client.rpc('admin_finance_refund_reviews').abortSignal(signal);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Invalid refund review list');
    return data as RefundOrder[];
  }, [client]);
  const load = useRead(String(revision), loader, deny);
  if (!load?.value) return <LoadState failed={load?.failed} retry={reload} />;
  return <section className="grid gap-3" aria-label="Đối soát hoàn tiền thử nghiệm">
    <h2 className="admin-section-title">Đối soát hoàn tiền thử nghiệm</h2>
    {load.value.length === 0 ? <p className="rounded-xl border bg-card p-4">Chưa có khoản thanh toán đủ điều kiện.</p>
      : load.value.map(order => <RefundRow key={order.job} client={client} order={order} reload={reload} />)}
  </section>;
}

function RefundRow({ client, order, reload }: { client: AdminClient; order: RefundOrder; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const review = order.review;
  const evidence = review?.state === 'awaiting_evidence' ? 'SYNTHETIC-REFUND-' + review.reference.toUpperCase() : null;
  const allocation = review?.allocation;
  const propose = review?.state === 'manual_review';
  const reconcile = review?.state === 'awaiting_allocation_reconciliation' && !!allocation;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setFailed(false);
    try {
      const { error } = propose || reconcile
        ? await client.rpc('admin_finance_refund_allocate', {
          p_job: order.job, p_reconcile: reconcile,
          p_approval: allocation?.reference ?? String(form.get('approval') ?? ''),
          p_rationale: allocation?.rationale ?? String(form.get('rationale') ?? ''),
          p_commission: Number(allocation?.commission ?? form.get('commission')),
          p_promotion: Number(allocation?.promotion ?? form.get('promotion')),
          p_worker: Number(allocation?.worker ?? form.get('worker')),
        })
        : await client.rpc('admin_finance_refund_review', evidence
          ? { p_job: order.job, p_evidence: evidence, p_amount: Number(review?.expected) }
          : { p_job: order.job, p_note: String(form.get('reason') ?? ''), p_amount: Number(form.get('amount')) });
      if (error) throw error;
      reload();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function withdraw(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !allocation) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setFailed(false);
    try {
      const { error } = await client.rpc('admin_finance_refund_cancel_allocation', {
        p_job: order.job, p_approval: allocation.reference, p_note: String(form.get('reason') ?? ''),
      });
      if (error) throw error;
      reload();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <details className="grid gap-2 rounded-xl border bg-card p-4">
    <summary className="cursor-pointer break-words font-medium">{currency.format(BigInt(order.expected))} · {order.method === 'direct' ? 'Trực tiếp' : 'QR'} · {order.order_reference}</summary>
    {order.quote && order.gross && order.commission && order.promotion && order.worker && order.settled_at
      ? <div className="mt-2 grid gap-1 text-sm">
        <p className="break-all">Báo giá đã duyệt {order.quote} · phiên bản {order.quote_version}</p>
        <p>Quyết toán {dateTime.format(new Date(order.settled_at))} · Giá gốc {currency.format(BigInt(order.gross))}</p>
        <p>Hoa hồng {currency.format(BigInt(order.commission))} · Ưu đãi {currency.format(BigInt(order.promotion))} · Số dư thợ {currency.format(BigInt(order.worker))}</p>
      </div> : null}
    {review ? <div className="mt-2 grid gap-1 text-sm">
      <p role="status">{status[review.state]}</p>
      <p>Số tiền hoàn {currency.format(BigInt(review.expected))}</p>
      <p>{review.reason}</p>
      {review.decision && decision[review.decision] ? <p>{decision[review.decision]}</p> : null}
      {review.evidence ? <p className="break-all">Bằng chứng {review.evidence.reference} · {dateTime.format(new Date(review.evidence.verified_at))}</p> : null}
      {allocation ? <>
        <p className="break-all">Phê duyệt {allocation.reference} · {allocation.rationale}</p>
        <p>Hoàn hoa hồng {currency.format(BigInt(allocation.commission))} · Hoàn ưu đãi {currency.format(BigInt(allocation.promotion))} · Đảo số dư thợ {currency.format(BigInt(allocation.worker))}</p>
        <p>Ghi nhận {dateTime.format(new Date(allocation.proposed_at))}{allocation.reconciled_at ? ` · Đối soát ${dateTime.format(new Date(allocation.reconciled_at))}` : ''}</p>
      </> : null}
      {review.withdrawals?.map(item => <p key={item.reference} className="break-all">
        Đã rút phân bổ {item.reference} · {item.reason} · {dateTime.format(new Date(item.withdrawn_at))}
      </p>)}
    </div> : null}
    {!review || evidence || propose || reconcile ? <form className="mt-2 grid max-w-md gap-2" onSubmit={submit}>
      {!review ? <>
        <label className="grid gap-1">Số tiền hoàn <Input name="amount" type="number" min="1" max={order.expected} defaultValue={order.expected} required disabled={busy} /></label>
        <label className="grid gap-1">Lý do hoàn tiền <Input name="reason" required minLength={4} maxLength={500} disabled={busy} /></label>
      </> : null}
      {evidence ? <p className="break-all text-sm">Mã bằng chứng thử nghiệm {evidence}</p> : null}
      {propose ? <>
        <label className="grid gap-1">Mã phê duyệt <Input name="approval" required minLength={4} maxLength={120} disabled={busy} /></label>
        <label className="grid gap-1">Căn cứ phân bổ <Input name="rationale" required minLength={4} maxLength={500} disabled={busy} /></label>
        <label className="grid gap-1">Hoàn hoa hồng <Input name="commission" type="number" min="0" max={order.commission} required disabled={busy} /></label>
        <label className="grid gap-1">Hoàn ưu đãi <Input name="promotion" type="number" min="0" max={order.promotion} required disabled={busy} /></label>
        <label className="grid gap-1">Số dư thợ cần đảo <Input name="worker" type="number" required disabled={busy} /></label>
      </> : null}
      <Button type="submit" disabled={busy}>{reconcile ? 'Đối soát và ghi bút toán' : propose ? 'Ghi phân bổ đã phê duyệt'
        : evidence ? 'Ghi nhận bằng chứng thử nghiệm' : 'Mở hồ sơ hoàn tiền thử nghiệm'}</Button>
      {failed ? <p role="alert" className="text-destructive">Chưa cập nhật được hồ sơ. Kiểm tra quyền và trạng thái trước khi thử lại.</p> : null}
    </form> : null}
    {reconcile && allocation?.can_withdraw ? <form className="mt-3 grid max-w-md gap-2" onSubmit={withdraw}>
      <label className="grid gap-1">Lý do rút phân bổ <Input name="reason" required minLength={4} maxLength={500} disabled={busy} /></label>
      <Button type="submit" variant="outline" disabled={busy}>Rút phân bổ đang chờ</Button>
    </form> : null}
  </details>;
}
