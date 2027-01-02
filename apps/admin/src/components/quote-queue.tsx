import { useCallback, useRef, useState, type FormEvent } from 'react';

import { SelectMenu } from './ui/select-menu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AdminClient } from '@/lib/client';
import { ReadError } from '@/lib/data';
import { formatDate, numberFormat } from '@/lib/labels';
import { isQuoteQueue, quoteHours, readQuoteTerms, serviceName, type QuoteQueue as Queue, type WaitingRequest } from '@/lib/quotes';
import { LoadState, useRead } from './read-state';
import { StatusTag } from './status-tag';

const money = (amount: number) => numberFormat.format(amount) + ' đ';

function QuoteForm({ client, request, reload }: { client: AdminClient; request: string; reload: () => void }) {
  const [amount, setAmount] = useState('');
  const [scope, setScope] = useState('');
  const [hours, setHours] = useState<number>(quoteHours[1]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const attempt = useRef<{ content: string; key: string } | null>(null);
  const terms = readQuoteTerms(amount, scope);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!terms || busy) return;
    const content = JSON.stringify([terms, hours]);
    if (attempt.current?.content !== content) attempt.current = { content, key: crypto.randomUUID() };
    setBusy(true);
    setFailed(false);
    try {
      const { error } = await client.rpc('admin_issue_quote', {
        p_request: request, p_key: attempt.current.key, p_amount_minor: terms.amount, p_scope: terms.scope, p_valid_hours: hours,
      });
      if (error) throw error;
      reload();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <details className="ns-disclosure" open>
    <summary aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); }}>Nhập báo giá</summary>
    <form onSubmit={submit} className="grid max-w-2xl gap-3">
      <label className="grid gap-1 text-xs text-muted-foreground">Phạm vi khách sẽ đọc
        <textarea name="scope" required minLength={10} maxLength={1000} rows={2} value={scope} disabled={busy} onChange={event => setScope(event.target.value)}
          placeholder="Ví dụ: Vệ sinh 1 máy giặt cửa trên, chỉ gồm tiền công, chưa gồm vật tư."
          className="w-full rounded-md border bg-card px-3 py-2 text-base text-foreground focus-visible:border-ring focus-visible:outline-none md:text-sm" /></label>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs text-muted-foreground">Số tiền (đồng)
          <Input name="amount" required inputMode="numeric" autoComplete="off" maxLength={14} value={amount} disabled={busy} onChange={event => setAmount(event.target.value)} /></label>
        <label className="grid gap-1 text-xs text-muted-foreground">Hiệu lực
          <SelectMenu label="Hiệu lực" name="hours" value={String(hours)} disabled={busy} onChange={value => setHours(Number(value))}
            options={quoteHours.map(item => ({ value: String(item), label: item + ' giờ' }))} /></label>
        <Button type="submit" disabled={busy || !terms}>{terms ? 'Gửi báo giá ' + money(terms.amount) : 'Gửi báo giá'}</Button>
      </div>
      <p className="text-xs text-muted-foreground">Số tiền tròn nghìn, từ 10.000 đ đến 100.000.000 đ. Gửi rồi thì không sửa được.</p>
      {failed ? <p role="alert" className="text-sm text-destructive">Chưa xác nhận được báo giá. Tải lại để xem yêu cầu này còn chờ giá không rồi hãy gửi lại.</p> : null}
    </form>
  </details>;
}

function Waiting({ client, item, reload }: { client: AdminClient; item: WaitingRequest; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const facts = [serviceName(item.service_id), item.area, 'Gửi ' + formatDate(item.created_at),
    item.preferred_visit_at ? 'Hẹn ' + formatDate(item.preferred_visit_at) : null, item.photo_count ? numberFormat.format(item.photo_count) + ' ảnh' : null].filter(Boolean);
  return <li className="grid gap-3 px-4 py-3">
    <div className="flex items-start justify-between gap-3">
      <div className="grid min-w-0 gap-1">
        <p className="font-medium break-words whitespace-pre-line">{item.description}</p>
        <p className="text-muted-foreground">{facts.join(' · ')}</p>
        {item.photo_note ? <p className="text-muted-foreground break-words">Ghi chú ảnh: {item.photo_note}</p> : null}
        <a className="w-fit underline underline-offset-4" href={'#quy-trinh/' + item.request_id}>Xem tiến trình</a>
      </div>
      {item.last_outcome && item.last_amount_minor !== null
        ? <StatusTag alert={item.last_outcome === 'rejected'}>{item.last_outcome === 'rejected' ? 'Khách từ chối ' : 'Hết hạn '}{money(item.last_amount_minor)}</StatusTag> : null}
    </div>
    {open ? <QuoteForm client={client} request={item.request_id} reload={reload} />
      : <Button className="w-fit" size="sm" variant="outline" onClick={() => setOpen(true)}>Nhập báo giá</Button>}
  </li>;
}

export function QuoteQueue({ client, revision, reload, deny }: { client: AdminClient; revision: number; reload: () => void; deny: () => void }) {
  const loader = useCallback(async (signal: AbortSignal): Promise<Queue | null> => {
    const { data, error } = await client.rpc('admin_quote_queue').abortSignal(signal);
    if (error?.code === '42501' || error?.code === 'PGRST202') return null;
    if (error || !isQuoteQueue(data)) throw new ReadError(false);
    return data;
  }, [client]);
  const load = useRead(`quotes/${revision}`, loader, deny);
  if (load && load.value === null) return null;
  const queue = load?.value;
  return <section className="grid gap-3" aria-labelledby="quote-queue">
    <h2 id="quote-queue" className="admin-section-title">Chờ báo giá</h2>
    {!queue ? <LoadState failed={load?.failed} retry={reload} /> : <div className="overflow-hidden rounded-xl border bg-card">
      <header className="flex items-start justify-between gap-3 px-4 py-3">
        <p className="text-sm text-muted-foreground">{queue.total > 0
          ? 'Việc Kael chưa báo giá được. Khách chấp nhận giá trước, sau đó NestScout mới tìm thợ. Việc có dấu hiệu nguy hiểm thì báo giá lượt đến kiểm tra.'
          : 'Không có yêu cầu nào đang chờ giá.'}</p>
        <StatusTag alert={queue.total > 0}>{numberFormat.format(queue.total)}</StatusTag>
      </header>
      {queue.items.length ? <ul className="divide-y border-t text-sm">{queue.items.map(item => <Waiting key={item.request_id} client={client} item={item} reload={reload} />)}</ul> : null}
      {queue.total > queue.items.length ? <p className="border-t px-4 py-3 text-sm text-muted-foreground">Đang hiện {numberFormat.format(queue.items.length)} yêu cầu chờ lâu nhất.</p> : null}
    </div>}
  </section>;
}
