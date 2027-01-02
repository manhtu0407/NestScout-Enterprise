import { QualityChart } from './activity-charts';
import { useCallback, useState, type FormEvent, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AdminClient } from '@/lib/client';
import { ReadError } from '@/lib/data';
import { formatDate, numberFormat } from '@/lib/labels';
import { canDecideConduct, isQualityReview, type ConductDecision, type QualityReview as Review } from '@/lib/quality';
import { LoadState, useRead } from './read-state';
import { StatusTag } from './status-tag';

const kindLabel: Record<string, string> = { late_withdrawal: 'Rút việc sát giờ', no_show: 'Không tới nơi hẹn', late_cancel: 'Hủy sát giờ' };
const stateLabel: Record<string, string> = { active: 'Đang tính điểm', appealed: 'Đang khiếu nại', voided: 'Đã xóa điểm', kept: 'Giữ nguyên điểm' };
const decisionLabel: Record<ConductDecision, string> = { voided: 'Xóa điểm', kept: 'Giữ nguyên' };
const paymentLabel: Record<string, string> = { not_opened: 'Chưa mở thanh toán', awaiting_payment: 'Chờ xác nhận tiền', review: 'Cần đối soát' };

const nameOf = (name: string | null, id: string) => name ?? 'Tài khoản ' + id.slice(0, 8);

function Panel({ title, note, count, urgent = false, children }: { title: string; note?: string; count: number; urgent?: boolean; children: ReactNode }) {
  return <section className="overflow-hidden rounded-xl border bg-card">
    <header className="grid gap-1 px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        <StatusTag alert={urgent && count > 0}>{numberFormat.format(count)}</StatusTag>
      </div>
      {note && count > 0 ? <p className="text-sm text-muted-foreground">{note}</p> : null}
    </header>
    {count > 0 ? <ul className="divide-y border-t text-sm">{children}</ul> : null}
  </section>;
}

function Row({ title, tag, detail }: { title: ReactNode; tag: ReactNode; detail?: string }) {
  return <li className="flex items-center justify-between gap-3 px-4 py-3">
    <div className="grid min-w-0 gap-0.5">
      <div className="truncate font-medium">{title}</div>
      {detail ? <p className="text-muted-foreground">{detail}</p> : null}
    </div>
    {tag}
  </li>;
}

function WorkerLink({ id, name }: { id: string; name: string | null }) {
  return <a className="underline-offset-4 hover:underline" href={'#duyet-ho-so/' + id}>{nameOf(name, id)}</a>;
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
      {decisions.map(item => <Button key={item} size="sm" variant={choice === item ? 'default' : 'outline'} aria-pressed={choice === item} disabled={busy}
        onClick={() => { setChoice(item); setFailed(false); }}>{decisionLabel[item]}</Button>)}
    </div>
    {choice ? <details key={choice} className="ns-disclosure" open>
      <summary aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); }}>{decisionLabel[choice]}</summary>
      <form onSubmit={submit} className="flex max-w-xl flex-wrap items-end gap-2">
        <label className="grid min-w-56 flex-1 gap-1 text-xs text-muted-foreground">Lý do gửi cho thợ<Input name="note" required maxLength={500} disabled={busy} /></label>
        <Button type="submit" disabled={busy}>Xác nhận: {decisionLabel[choice]}</Button>
      </form>
    </details> : null}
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
      <QualityChart review={review} />
      <Panel urgent title="Khiếu nại điểm vi phạm" count={review.appeals.length}>
        {review.appeals.map(item => <li key={item.event_id} className="grid gap-3 px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <div className="grid min-w-0 gap-0.5">
              <p className="truncate font-medium"><WorkerLink id={item.worker_id} name={item.display_name} /></p>
              <p className="text-muted-foreground">{kindLabel[item.kind] ?? item.kind} · Xảy ra {formatDate(item.occurred_at)} · Khiếu nại {formatDate(item.appealed_at)}</p>
            </div>
            <StatusTag>{item.points} điểm</StatusTag>
          </div>
          <blockquote className="rounded-md bg-muted px-3 py-2 break-words">{item.note}</blockquote>
          <DecisionForm client={client} event={item.event_id} decisions={['voided', 'kept']} reload={reload} />
        </li>)}
      </Panel>
      <Panel urgent title="Thợ có điểm trong 30 ngày" note="Từ 3 điểm, hệ thống tạm dừng nhận việc mới 7 ngày. Từ 5 điểm, hãy xem hồ sơ và quyết định có tạm ngưng hay không." count={review.workers.length}>
        {review.workers.map(item => <li key={item.worker_id} className="grid gap-3 px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <div className="grid min-w-0 gap-0.5">
              <p className="truncate font-medium"><WorkerLink id={item.worker_id} name={item.display_name} /></p>
              {item.paused_until ? <p className="text-muted-foreground">Tạm dừng nhận việc đến {formatDate(item.paused_until)}</p> : null}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              {item.review_required ? <StatusTag alert>Cần xem xét</StatusTag> : null}
              <StatusTag alert={item.points >= 3}>{item.points} điểm</StatusTag>
            </div>
          </div>
          <ul className="grid gap-3 border-l pl-3">
            {item.events.map(event => <li key={event.event_id} className="grid gap-2">
              <p className="text-muted-foreground"><span className="text-foreground">{kindLabel[event.kind] ?? event.kind}</span> · {event.points} điểm · {formatDate(event.occurred_at)} · {stateLabel[event.state] ?? event.state}</p>
              {event.state === 'active' && canDecideConduct(event).length ? <DecisionForm client={client} event={event.event_id} decisions={canDecideConduct(event)} reload={reload} /> : null}
            </li>)}
          </ul>
        </li>)}
      </Panel>
      <div className="grid items-start gap-3 lg:grid-cols-2">
        <Panel title="Thợ dưới 3,5 sao" note="Chỉ tính thợ có từ 10 đánh giá. Hệ thống không tự khóa." count={review.low_ratings.length}>
          {review.low_ratings.map(item => <Row key={item.worker_id} title={<WorkerLink id={item.worker_id} name={item.display_name} />}
            detail={`${numberFormat.format(item.reviews)} đánh giá`} tag={<StatusTag alert>{numberFormat.format(item.average)} sao</StatusTag>} />)}
        </Panel>
        <Panel title="Đơn xong quá 3 ngày chưa chốt tiền" count={review.unsettled.length}>
          {review.unsettled.map(item => <Row key={item.job_id} title={`${item.reference ?? 'Chưa có mã đơn'} · ${nameOf(item.display_name, item.worker_id)}`}
            detail={`Xong ${formatDate(item.completed_at)}${item.auto_accepted ? ' · Tự động nghiệm thu' : ''}`} tag={<StatusTag alert={item.state === 'review'}>{paymentLabel[item.state] ?? item.state}</StatusTag>} />)}
        </Panel>
        <div className="col-span-full"><Panel title="Khách hủy sát giờ hoặc vắng mặt" note="Trong 30 ngày. Chỉ để theo dõi, chưa thu phí hay đặt cọc." count={review.customers.length}>
          {review.customers.map(item => <Row key={item.customer_id} title={nameOf(item.display_name, item.customer_id)}
            tag={<StatusTag>{item.late_cancels} hủy · {item.no_shows} vắng</StatusTag>} />)}
        </Panel></div>
        {review.months.length ? <section className="col-span-full min-w-0 overflow-hidden rounded-xl border bg-card">
          <h3 className="px-4 py-3 text-sm font-semibold">Hủy và vắng mặt theo tháng</h3>
          <div className="overflow-x-auto border-t">
            <table className="ns-months w-full text-sm tabular-nums">
              <thead className="text-xs text-muted-foreground">
                <tr><th scope="col" className="px-4 py-2 text-left font-medium">Tháng</th>
                  {['Thợ rút sát giờ', 'Thợ không tới', 'Khách hủy sát giờ', 'Khách vắng mặt'].map(label => <th key={label} scope="col" className="px-4 py-2 text-right font-medium">{label}</th>)}</tr>
              </thead>
              <tbody className="divide-y border-t">
                {review.months.map(item => <tr key={item.month}>
                  <th scope="row" className="px-4 py-2 text-left font-medium">{item.month.split('-').reverse().join('/')}</th>
                  {[item.worker_late_withdrawals, item.worker_no_shows, item.customer_late_cancels, item.customer_no_shows].map((value, index) => <td key={index} className="px-4 py-2 text-right">{value}</td>)}
                </tr>)}
              </tbody>
            </table>
          </div>
        </section> : null}
      </div>
    </>}
  </section>;
}
