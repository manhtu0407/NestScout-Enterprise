import { useCallback, useState, type FormEvent } from 'react';

import { SelectMenu } from './ui/select-menu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AdminClient } from '@/lib/client';

import { LoadState, useRead } from './read-state';

type CollectionReview = {
  event: string; reference: string; expected: string; observed: string; reason: string; currency: string;
  final: boolean; received_at: string; action: 'retain' | 'settle' | null; note: string | null; reconciled_at: string | null;
};
const reason: Record<string, string> = {
  late: 'Nhận sau khi mã hết hạn', partial: 'Nhận thiếu tiền', mismatch: 'Thông tin giao dịch không khớp',
  uncertain: 'Bằng chứng chưa rõ', already_closed: 'Đơn đã quyết toán',
};
const currency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const dateTime = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });

export function FinanceCollectionReviews({ client, revision, reload, deny }: {
  client: AdminClient; revision: number; reload: () => void; deny: () => void;
}) {
  const loader = useCallback(async (signal: AbortSignal) => {
    const { data, error } = await client.rpc('admin_finance_collection_reviews').abortSignal(signal);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Invalid collection review list');
    return data as CollectionReview[];
  }, [client]);
  const load = useRead(String(revision), loader, deny);
  if (!load?.value) return <LoadState failed={load?.failed} retry={reload} />;
  if (load.value.length === 0) return null;
  return <section className="grid gap-3" aria-label="Đối soát ngoại lệ QR thử nghiệm">
    <h2 className="admin-section-title">Đối soát ngoại lệ QR thử nghiệm</h2>
    {load.value.map(row => <CollectionRow key={row.event} client={client} row={row} reload={reload} />)}
  </section>;
}

function CollectionRow({ client, row, reload }: { client: AdminClient; row: CollectionReview; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [choice, setChoice] = useState('');
  const maySettle = row.final && row.currency === 'VND' && row.expected === row.observed
    && (row.reason === 'late' || row.reason === 'uncertain');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (!row.action && choice !== 'retain' && !(choice === 'settle' && maySettle))) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setFailed(false);
    try {
      const { error } = await client.rpc('admin_finance_collection_review', {
        p_event: row.event, p_action: row.action ?? String(form.get('action') ?? ''),
        p_note: row.note ?? String(form.get('note') ?? ''), p_reconcile: row.action !== null,
      });
      if (error) throw error;
      reload();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <details className="rounded-xl border bg-card p-4">
    <summary className="cursor-pointer font-medium">{reason[row.reason] ?? 'Cần đối soát'} · {currency.format(BigInt(row.expected))}</summary>
    <div className="mt-2 grid gap-1 text-sm">
      <p>Đã ghi nhận {row.observed} {row.currency} · {dateTime.format(new Date(row.received_at))}</p>
      <p className="break-all">Mã giao dịch {row.reference}</p>
      <p className="break-all">Mã bằng chứng {row.event}</p>
      {row.action ? <p>{row.action === 'settle' ? 'Quyết toán theo bằng chứng' : 'Lưu để xử lý riêng'} · {row.note}</p> : null}
      {row.reconciled_at ? <p role="status">{row.action === 'settle' ? 'Đã quyết toán' : 'Đã đối soát và lưu bằng chứng'}</p> : null}
    </div>
    {!row.reconciled_at ? <form className="mt-2 grid max-w-md gap-2" onSubmit={submit}>
      {!row.action ? <>
        <label className="grid gap-1">Quyết định <SelectMenu label="Quyết định" name="action" required
          value={choice} onChange={setChoice} disabled={busy} placeholder="Chọn cách xử lý" options={[
            { value: 'retain', label: 'Lưu để xử lý riêng' },
            ...(maySettle ? [{ value: 'settle', label: 'Quyết toán theo bằng chứng' }] : []),
          ]} /></label>
        <label className="grid gap-1">Căn cứ đối soát <Input name="note" required minLength={4} maxLength={500} disabled={busy} /></label>
      </> : null}
      <Button type="submit" disabled={busy || (!row.action && !choice)}>{row.action ? 'Xác nhận đối soát độc lập' : 'Ghi quyết định'}</Button>
      {failed ? <p role="alert" className="text-destructive">Chưa cập nhật được. Kiểm tra quyền và bằng chứng trước khi thử lại.</p> : null}
    </form> : null}
  </details>;
}
