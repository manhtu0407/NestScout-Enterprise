import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronsRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import type { AdminClient } from '@/lib/client';
import { ReadError } from '@/lib/data';
import { numberFormat } from '@/lib/labels';
import { actionLabels, type OperatorAction, type Queue, type QueueItem } from '@/lib/operator-queues';
import { draftError, noteRule, OperationError, operatorContext, submitOperation, unknownMessage, type Draft } from '@/lib/operator-actions';
import { LoadState, useRead } from './read-state';

type Props = {
  item: QueueItem;
  source: Queue;
  client: AdminClient;
  deny: () => void;
  finish: (message: string) => void;
};

const guidance: Partial<Record<OperatorAction, string>> = {
  claim: 'Bạn sẽ giữ hồ sơ trong thời gian máy chủ quy định. Mọi bước xử lý đều được ghi lại.',
  release: 'Hồ sơ sẽ trở lại hàng đợi để người khác nhận xử lý.',
  escalate: 'Sau khi chuyển cấp, chỉ điều phối viên cấp cao mới có thể xử lý hồ sơ này.',
  accepted: 'Mức giảm giá phải nằm trong hạn mức và nhỏ hơn giá đã thỏa thuận.',
  resolved: 'Khoản hoàn tiền cần có nguồn thu đã xác minh và nằm trong hạn mức của bạn.',
  revision_requested: 'Công việc sẽ được trả về cho thợ chỉnh sửa.',
  replace_worker: 'Hệ thống sẽ kết thúc phân công hiện tại và tìm thợ khác. Có thể chưa có thợ thay thế.',
  dismiss: 'Sự cố sẽ được đóng mà không thay đổi thợ.',
  takeover: 'Bạn sẽ tiếp quản sự cố đã quá hạn xem xét.',
  request_payout: 'Hệ thống tính phí khi tạo yêu cầu. Một điều phối viên khác cần duyệt khoản chi.',
  approve_payout: 'Kiểm tra tiền thực chi và phí. Nhà cung cấp sẽ xác nhận kết quả chuyển tiền sau khi duyệt.',
  approve_refund: 'Người yêu cầu không được tự duyệt. Khoản hoàn chỉ hoàn tất khi nhà cung cấp xác nhận.',
};

export function OperatorActions(props: Props) {
  const { item } = props;
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [visit, setVisit] = useState(0);
  const single = item.actions.length === 1 ? item.actions[0] : undefined;
  if (process.env.NEXT_PUBLIC_ADMIN_TARGET !== 'canary') return null;
  return <div className="mb-4 grid justify-items-start gap-2">
    {item.notice && <p className="ns-hint">{item.notice}</p>}
    {item.actions.length > 0 && <Sheet open={open} onOpenChange={next => {
      if (busy) return;
      if (next) setVisit(n => n + 1);
      setOpen(next);
    }}>
      <SheetTrigger asChild>
        <Button type="button">{single ? actionLabels[single] : item.request ? 'Xử lý sự cố' : 'Xử lý hồ sơ'}<ArrowRight size={16} aria-hidden /></Button>
      </SheetTrigger>
      <SheetContent showCloseButton={!busy} className="w-full gap-0 sm:max-w-lg">
        <SheetHeader className="border-b px-6 py-5 pr-16">
          <SheetTitle>{single ? actionLabels[single] : item.request ? 'Xử lý sự cố' : 'Xử lý hồ sơ'}</SheetTitle>
          <SheetDescription>Canary · {item.title} · {item.date}</SheetDescription>
        </SheetHeader>
        <ActionForm key={visit} {...props} busy={busy} setBusy={setBusy} />
      </SheetContent>
    </Sheet>}
  </div>;
}

function ActionForm({ client, source, item, deny, finish, busy, setBusy }: Props & {
  busy: boolean; setBusy: (busy: boolean) => void;
}) {
  const [retry, setRetry] = useState(0);
  const loader = useCallback((signal: AbortSignal) => operatorContext(client, source, item.id, signal), [client, source, item.id]);
  const context = useRead(item.id + '/' + retry, loader, deny);
  const [action, select] = useState<OperatorAction | undefined>(item.actions.length === 1 ? item.actions[0] : undefined);
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState('');
  const [workerFault, setFault] = useState(false);
  const [review, setReview] = useState<{ draft: Draft; key: string }>();
  const [failure, setFailure] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const rule = action && noteRule(action);
  const draft = action && { action, note, amount, workerFault };
  const problem = draft && draftError(item, draft);
  const moneyLabel = action === 'accepted' ? 'Giảm giá' : action === 'resolved' ? 'Hoàn tiền' : null;

  async function submit() {
    if (pending.current || busy || !review || !context?.value || failure) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    const timer = setTimeout(() => controller.abort('timeout'), 20000);
    try {
      const message = await submitOperation(client, { item, source, actor: context.value.actor, ...review }, controller.signal);
      if (!controller.signal.aborted) finish(message);
    } catch (error) {
      if (controller.signal.aborted && controller.signal.reason !== 'timeout') return;
      if (error instanceof ReadError && error.denied) deny();
      else setFailure(error instanceof OperationError ? error.message : unknownMessage);
    } finally {
      clearTimeout(timer);
      pending.current = null;
      setBusy(false);
    }
  }

  if (!context?.value) return <LoadState failed={context?.failed} retry={() => setRetry(n => n + 1)} />;
  return <div className="ns-detail-body ns-operation">
    <section>
      {context.value.description && <p className="mb-3 whitespace-pre-line text-sm wrap-anywhere">{context.value.description}</p>}
      <dl className="ns-fields rounded-xl border bg-card">
        <div><dt>Mã hồ sơ</dt><dd>{item.id}</dd></div>
        <div><dt>{action === 'approve_payout' ? 'Thực chi' : item.amount !== undefined ? 'Số tiền' : 'Trạng thái'}</dt><dd>{item.status}</dd></div>
        {Object.entries(item.fields).map(([title, value]) => <div key={title}><dt>{title}</dt><dd>{value}</dd></div>)}
      </dl>
    </section>
    {!review && item.actions.length > 1 && <fieldset className="grid gap-2">
      <legend className="mb-2 font-medium">Chọn hướng xử lý</legend>
      {item.actions.map(option => <label className="ns-choice" key={option}>
        <input type="radio" name="decision" checked={option === action} onChange={() => {
          select(option); setNote(''); setAmount(''); setFault(false);
        }} />
        {actionLabels[option]}
      </label>)}
    </fieldset>}
    {action && guidance[action] && <p className="ns-hint">{guidance[action]}</p>}
    {!review && draft && <>
      {rule && <label className="grid gap-2">{rule.label}{rule.required ? ' (bắt buộc)' : ' (không bắt buộc)'}
        <textarea rows={3} className="resize-y rounded-xl border bg-card p-3" value={note} maxLength={rule.limit}
          required={rule.required} onChange={event => setNote(event.target.value)} />
        <span className="text-right text-xs text-muted-foreground">{note.length}/{rule.limit}</span>
      </label>}
      {moneyLabel && <label className="grid gap-2">{moneyLabel} (₫, không bắt buộc)
        <Input inputMode="numeric" autoComplete="off" placeholder="0" value={amount} onChange={event => setAmount(event.target.value)} />
        {amount.trim() && !problem && <span className="ns-hint">{numberFormat.format(Number(amount))} ₫</span>}
      </label>}
      {action === 'resolved' && <label className="ns-choice">
        <input type="checkbox" checked={workerFault} onChange={event => setFault(event.target.checked)} />
        <span>Đã xác minh lỗi tay nghề của thợ<small className="mt-1 block text-muted-foreground">Khách được bảo hành miễn phí. Thợ phải quay lại sửa và đơn này không tính vào mốc thưởng tháng.</small></span>
      </label>}
      {problem && (note || amount) && <p role="alert" className="text-destructive">{problem}</p>}
      <Button type="button" disabled={Boolean(problem)} onClick={() => setReview({ draft, key: crypto.randomUUID() })}>
        Xem lại trước khi xác nhận <ArrowRight size={16} aria-hidden />
      </Button>
    </>}
    {review && <div role="group" aria-label="Xác nhận xử lý" className="admin-presence grid gap-3">
      <dl className="ns-fields rounded-xl border bg-card">
        <div><dt>Thao tác</dt><dd>{actionLabels[review.draft.action]}</dd></div>
        {note.trim() && <div><dt>{rule?.label ?? 'Ghi chú'}</dt><dd className="whitespace-pre-wrap">{note.trim()}</dd></div>}
        {moneyLabel && <div><dt>{moneyLabel}</dt><dd>{numberFormat.format(Number(amount))} ₫</dd></div>}
        {workerFault && <div><dt>Lỗi tay nghề</dt><dd>Yêu cầu thợ quay lại sửa miễn phí cho khách và loại đơn khỏi mốc thưởng tháng.</dd></div>}
      </dl>
      {failure ? <>
        <p role="alert" className="text-destructive">{failure}</p>
        <Button variant="outline" onClick={() => finish('')}>Tải lại danh sách</Button>
      </> : busy ? <p role="status" className="text-center text-muted-foreground">Đang xác nhận với máy chủ…</p> : <>
        <SlideConfirm onConfirm={submit} />
        <Button type="button" variant="outline" onClick={() => setReview(undefined)}>Quay lại</Button>
      </>}
    </div>}
  </div>;
}

function SlideConfirm({ onConfirm }: { onConfirm: () => void }) {
  const drag = useRef<{ id: number; start: number; width: number } | null>(null);
  const [x, move] = useState(0);
  return <div className="ns-confirm">
    <span aria-hidden="true">Trượt để xác nhận</span>
    <button type="button" aria-label="Xác nhận thao tác đã xem lại" style={{ transform: 'translateX(' + x + 'px)' }}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        const thumb = event.currentTarget;
        const width = (thumb.parentElement?.clientWidth ?? 0) - thumb.offsetWidth - 8;
        if (width < 24) return;
        thumb.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, start: event.clientX, width };
      }}
      onPointerMove={event => {
        const active = drag.current;
        if (active?.id === event.pointerId) move(Math.min(active.width, Math.max(0, event.clientX - active.start)));
      }}
      onLostPointerCapture={() => { drag.current = null; move(0); }}
      onPointerUp={event => {
        const active = drag.current;
        if (active?.id !== event.pointerId) return;
        drag.current = null;
        move(0);
        if (event.clientX - active.start >= active.width * 0.9) onConfirm();
      }}
      onClick={event => { if (event.detail === 0) onConfirm(); }}>
      {x ? <Check size={19} aria-hidden /> : <ChevronsRight size={19} aria-hidden />}
    </button>
  </div>;
}
