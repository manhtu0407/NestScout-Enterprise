import { useCallback, useState, type FormEvent, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AdminClient } from '@/lib/client';
import { ReadError } from '@/lib/data';
import { formatDate, numberFormat } from '@/lib/labels';
import { canDecideConduct, isQualityReview, type ConductDecision, type QualityReview as Review } from '@/lib/quality';
import { LoadState, useRead } from './read-state';

const kindLabel: Record<string, string> = { late_withdrawal: 'Rút việc sát giờ', no_show: 'Không tới nơi hẹn', late_cancel: 'Hủy sát giờ' };
const stateLabel: Record<string, string> = { active: 'Đang tính điểm', appealed: 'Đang khiếu nại', voided: 'Đã xóa điểm', kept: 'Giữ nguyên điểm' };
const decisionLabel: Record<ConductDecision, string> = { voided: 'Xóa điểm', kept: 'Giữ nguyên' };
const paymentLabel: Record<string, string> = { not_opened: 'Chưa mở thanh toán', awaiting_payment: 'Chờ xác nhận tiền', review: 'Cần đối soát' };

const nameOf = (name: string | null, id: string) => name ?? 'Tài khoản ' + id.slice(0, 8);

function Panel({ title, note, empty, children }: { title: string; note?: string; empty: boolean; children: ReactNode }) {
  return <section className="grid gap-3 rounded-xl border bg-card p-4">
    <h3 className="text-sm font-semibold">{title}</h3>
    {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
    {empty ? <p className="text-sm text-muted-foreground">Không có mục nào.</p> : <ul className="grid gap-3 text-sm">{children}</ul>}
  </section>;
}

function DecisionForm({ client, event, decisions, reload }: { client: AdminClient; event: string; decisions: readonly ConductDecision[]; reload: () => void }) {
  const [choice, setChoice] = useState<ConductDecision>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (!choice || busy) return;
    const note = String(new FormData(form.currentTarget).get('note') ?? '').trim();
    if (!note) return;
    setBusy(true);
    setFailed(false);
    try {
      const { error } = await client.rpc('admin_decide_conduct_event', { p_event: event, p_decision: choice, p_note: note });
      if (error) throw error;
      reload();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <div className="grid gap-2">
    <div className="flex flex-wrap gap-2">
      {decisions.map(item => <Button key={item} variant={choice === item ? 'default' : 'outline'} aria-pressed={choice === item} disabled={busy}
        onClick={() => { setChoice(item); setFailed(false); }}>{decisionLabel[item]}</Button>)}
    </div>
    {choice ? <form onSubmit={submit} className="grid max-w-md gap-2">
      <label className="grid gap-1">Lý do gửi cho thợ<Input name="note" required maxLength={500} disabled={busy} /></label>
      <Button type="submit" disabled={busy}>Xác nhận: {decisionLabel[choice]}</Button>
    </form> : null}
    {failed ? <p role="alert" className="text-destructive">Chưa ghi nhận được quyết định. Tải lại để kiểm tra trạng thái.</p> : null}
  </div>;
}

export function QualityReview({ client, revision, reload, deny }: { client: AdminClient; revision: number; reload: () => void; deny: () => void }) {
  const loader = useCallback(async (signal: AbortSignal): Promise<Review | null> => {
    const { data, error } = await client.rpc('admin_quality_review').abortSignal(signal);
    if (error?.code === '42501' || error?.code === 'PGRST202') return null;
    if (error || !isQualityReview(data)) throw new ReadError(false);
    return data;
  }, [client]);
  const load = useRead(`quality/${revision}`, loader, deny);
  if (load && load.value === null) return null;
  const review = load?.value;
  return <section className="grid gap-3" aria-labelledby="quality">
    <h2 id="quality" className="admin-section-title">Chất lượng dịch vụ</h2>
    {!review ? <LoadState failed={load?.failed} retry={reload} /> : <>
      <Panel title="Khiếu nại điểm vi phạm" empty={review.appeals.length === 0}>
        {review.appeals.map(item => <li key={item.event_id} className="grid gap-2 border-t pt-3">
          <p className="font-medium">{nameOf(item.display_name, item.worker_id)} · {kindLabel[item.kind] ?? item.kind} · {item.points} điểm</p>
          <p className="break-words">{item.note}</p>
          <p className="text-muted-foreground">Xảy ra {formatDate(item.occurred_at)} · Khiếu nại {formatDate(item.appealed_at)}</p>
          <DecisionForm client={client} event={item.event_id} decisions={['voided', 'kept']} reload={reload} />
        </li>)}
      </Panel>
      <Panel title="Thợ có điểm trong 30 ngày" note="Từ 3 điểm, hệ thống tạm dừng nhận việc mới 7 ngày. Từ 5 điểm, hãy xem hồ sơ và quyết định có tạm ngưng hay không." empty={review.workers.length === 0}>
        {review.workers.map(item => <li key={item.worker_id} className="grid gap-2 border-t pt-3">
          <p className="font-medium"><a className="underline" href={'#duyet-ho-so/' + item.worker_id}>{nameOf(item.display_name, item.worker_id)}</a> · {item.points} điểm
            {item.review_required ? ' · Cần xem xét' : ''}{item.paused_until ? ` · Tạm dừng đến ${formatDate(item.paused_until)}` : ''}</p>
          {item.events.map(event => <div key={event.event_id} className="grid gap-1 text-muted-foreground">
            <p>{formatDate(event.occurred_at)} · {kindLabel[event.kind] ?? event.kind} · {event.points} điểm · {stateLabel[event.state] ?? event.state}</p>
            {event.state === 'active' && canDecideConduct(event).length ? <DecisionForm client={client} event={event.event_id} decisions={canDecideConduct(event)} reload={reload} /> : null}
          </div>)}
        </li>)}
      </Panel>
      <Panel title="Thợ dưới 3,5 sao" note="Chỉ tính thợ có từ 10 đánh giá. Hệ thống không tự khóa." empty={review.low_ratings.length === 0}>
        {review.low_ratings.map(item => <li key={item.worker_id} className="flex flex-wrap justify-between gap-2 border-t pt-3">
          <a className="font-medium underline" href={'#duyet-ho-so/' + item.worker_id}>{nameOf(item.display_name, item.worker_id)}</a>
          <span className="tabular-nums">{numberFormat.format(item.average)} sao · {numberFormat.format(item.reviews)} đánh giá</span>
        </li>)}
      </Panel>
      <Panel title="Khách hủy sát giờ hoặc vắng mặt trong 30 ngày" note="Chỉ để theo dõi. Hiện chưa thu phí hay đặt cọc." empty={review.customers.length === 0}>
        {review.customers.map(item => <li key={item.customer_id} className="flex flex-wrap justify-between gap-2 border-t pt-3">
          <span className="font-medium">{nameOf(item.display_name, item.customer_id)}</span>
          <span className="tabular-nums">{item.late_cancels} lần hủy sát giờ · {item.no_shows} lần vắng mặt</span>
        </li>)}
      </Panel>
      <Panel title="Đơn đã xong quá 3 ngày chưa chốt tiền" empty={review.unsettled.length === 0}>
        {review.unsettled.map(item => <li key={item.job_id} className="flex flex-wrap justify-between gap-2 border-t pt-3">
          <span className="font-medium">{item.reference ?? item.job_id.slice(0, 8)} · {nameOf(item.display_name, item.worker_id)}</span>
          <span>{paymentLabel[item.state] ?? item.state}{item.auto_accepted ? ' · Tự động nghiệm thu' : ''} · Xong {formatDate(item.completed_at)}</span>
        </li>)}
      </Panel>
      <Panel title="Hủy và vắng mặt theo tháng" empty={review.months.length === 0}>
        {review.months.map(item => <li key={item.month} className="flex flex-wrap justify-between gap-2 border-t pt-3">
          <span className="font-medium">Tháng {item.month.split('-').reverse().join('/')}</span>
          <span className="tabular-nums">Thợ: {item.worker_late_withdrawals} rút sát giờ, {item.worker_no_shows} không tới · Khách: {item.customer_late_cancels} hủy sát giờ, {item.customer_no_shows} vắng mặt</span>
        </li>)}
      </Panel>
    </>}
  </section>;
}
