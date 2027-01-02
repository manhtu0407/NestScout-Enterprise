import { useCallback, useState, type FormEvent } from 'react';

import { SelectMenu } from './ui/select-menu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AdminClient } from '@/lib/client';
import { ReadError } from '@/lib/data';
import { serviceName } from '@/lib/quotes';
import { formatDate } from '@/lib/labels';
import {
  decisionVersion, decisionsFor, isQualificationDetail, isQualificationPage, needsReason, qualificationStatuses,
  type QualificationDecision, type QualificationDetail, type QualificationPage, type QualificationRow, type QualificationStatus,
} from '@/lib/qualification';
import { QualityReview } from './quality-review';
import { LoadState, useRead } from './read-state';

const statusLabel: Record<QualificationStatus, string> = {
  pending_review: 'Chờ xét duyệt', approved: 'Đã duyệt', rejected: 'Đã từ chối', suspended: 'Đã tạm ngưng', incomplete: 'Chưa hoàn thiện',
};
const decisionLabel: Record<QualificationDecision, string> = {
  approve: 'Duyệt', reject: 'Từ chối', request_correction: 'Yêu cầu bổ sung', suspend: 'Tạm ngưng', reinstate: 'Khôi phục',
};
const historyLabel: Record<string, string> = {
  submitted: 'Đã gửi xét duyệt', approved: 'Đã duyệt', rejected: 'Đã từ chối', correction_requested: 'Yêu cầu bổ sung', suspended: 'Đã tạm ngưng', reinstated: 'Đã khôi phục',
  invalidated: 'Hồ sơ thay đổi, cần duyệt lại',
};

function denied(error: { code?: string } | null) {
  return error?.code === '42501';
}

export function WorkerQualifications({ client, worker, revision, reload, deny }: {
  client: AdminClient; worker: string | null; revision: number; reload: () => void; deny: () => void;
}) {
  return worker ? <QualificationDetailView client={client} worker={worker} revision={revision} reload={reload} deny={deny} />
    : <div className="ns-reviews grid gap-5">
      <QualificationList client={client} revision={revision} reload={reload} deny={deny} />
      <QualityReview client={client} revision={revision} reload={reload} deny={deny} />
    </div>;
}

function QualificationList({ client, revision, reload, deny }: { client: AdminClient; revision: number; reload: () => void; deny: () => void }) {
  const [status, setStatus] = useState<QualificationStatus>('pending_review');
  const loader = useCallback(async (signal: AbortSignal) => {
    const { data, error } = await client.rpc('admin_worker_qualifications', { p_status: status, p_offset: 0 }).abortSignal(signal);
    if (denied(error)) return null;
    if (error || !isQualificationPage(data)) throw new ReadError(false);
    return data;
  }, [client, status]);
  const load = useRead(`${status}/${revision}`, loader, deny);
  if (load && load.value === null) return <p className="rounded-xl border bg-card p-4" role="status">Tài khoản này chưa được cấp quyền duyệt hồ sơ thợ.</p>;
  return <section className="grid gap-3" aria-label="Hồ sơ thợ chờ duyệt">
    <div className="ns-list-head"><h2 className="admin-section-title">Hồ sơ đăng ký</h2>
    <label className="flex max-w-full items-center gap-2 text-sm">Trạng thái
      <SelectMenu label="Lọc trạng thái hồ sơ" value={status} onChange={value => setStatus(value as QualificationStatus)}
        options={qualificationStatuses.map(item => ({ value: item, label: statusLabel[item] }))} />
    </label></div>
    {!load?.value ? <LoadState failed={load?.failed} retry={reload} />
      : <QualificationPageList key={`${status}/${revision}`} client={client} first={load.value} status={status} deny={deny} />}
  </section>;
}

function QualificationPageList({ client, first, status, deny }: { client: AdminClient; first: QualificationPage; status: QualificationStatus; deny: () => void }) {
  const [rows, setRows] = useState<QualificationRow[]>(first.items);
  const [next, setNext] = useState<number | null>(first.next_offset);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function more() {
    if (next === null || busy) return;
    setBusy(true);
    setFailed(false);
    const { data, error } = await client.rpc('admin_worker_qualifications', { p_status: status, p_offset: next });
    setBusy(false);
    if (denied(error)) { deny(); return; }
    if (error || !isQualificationPage(data)) { setFailed(true); return; }
    setRows(current => [...current, ...data.items]);
    setNext(data.next_offset);
  }

  if (rows.length === 0) return <p className="rounded-xl border bg-card p-4" role="status">Không có hồ sơ ở trạng thái này.</p>;
  return <>
    <p className="text-sm text-muted-foreground" role="status">Hiển thị {rows.length} / {first.total} hồ sơ</p>
    {rows.map(row => <a key={row.worker_id} href={'#duyet-ho-so/' + row.worker_id} className="admin-feedback rounded-xl border bg-card p-4 hover:bg-muted">
      <span className="font-medium">{row.display_name ?? 'Chưa có tên'} · {row.trade ?? 'Chưa có nghề'}</span>
      <span className="block text-sm text-muted-foreground">{row.area ?? 'Chưa có khu vực'} · {statusLabel[row.status]} · Gửi {formatDate(row.submitted_at)}</span>
    </a>)}
    {failed ? <p role="alert" className="text-destructive">Chưa tải được trang tiếp theo.</p> : null}
    {next === null ? null : <Button variant="outline" disabled={busy} onClick={() => { void more(); }}>Tải thêm</Button>}
  </>;
}

function QualificationDetailView({ client, worker, revision, reload, deny }: { client: AdminClient; worker: string; revision: number; reload: () => void; deny: () => void }) {
  const loader = useCallback(async (signal: AbortSignal) => {
    const { data, error } = await client.rpc('admin_worker_qualification_detail', { p_worker: worker }).abortSignal(signal);
    if (denied(error)) return null;
    if (error || !isQualificationDetail(data)) throw new ReadError(false);
    return data;
  }, [client, worker]);
  const load = useRead(`${worker}/${revision}`, loader, deny);
  if (load && load.value === null) return <p className="rounded-xl border bg-card p-4" role="status">Tài khoản này chưa được cấp quyền duyệt hồ sơ thợ.</p>;
  if (!load?.value) return <LoadState failed={load?.failed} retry={reload} />;
  return <Review client={client} detail={load.value} reload={reload} />;
}

function Review({ client, detail, reload }: { client: AdminClient; detail: QualificationDetail; reload: () => void }) {
  const [choice, setChoice] = useState<QualificationDecision>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [link, setLink] = useState<string>();
  const decisions = decisionsFor(detail.status);
  const profile = detail.profile;

  async function open(path: string) {
    setFailure(undefined);
    const { data, error } = await client.storage.from('worker-documents').createSignedUrl(path, 60);
    if (error || !data) { setFailure('Không mở được tệp.'); return; }
    setLink(data.signedUrl);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!choice || busy) return;
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    setBusy(true);
    setFailure(undefined);
    try {
      const { error } = await client.rpc('admin_decide_worker_qualification', {
        p_worker: detail.worker_id, p_version: decisionVersion(detail), p_decision: choice, p_reason: reason,
      });
      if (error) throw error;
      setChoice(undefined);
      reload();
    } catch (caught) {
      setFailure((caught as { message?: string }).message === 'stale submission'
        ? 'Hồ sơ đã thay đổi sau khi gửi. Tải lại để xem phiên bản mới nhất.' : 'Chưa cập nhật được quyết định. Tải lại để kiểm tra trạng thái.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="ns-review-detail grid gap-4 rounded-xl border bg-card p-4 md:p-6">
    <a href="#duyet-ho-so" className="w-fit underline">Tất cả hồ sơ</a>
    <h2 className="admin-section-title">{profile?.display_name ?? 'Chưa có hồ sơ công khai'}</h2>
    <p role="status">{statusLabel[detail.status]} · Phiên bản {detail.profile_version}{detail.submitted_version === null ? '' : ` · Đã gửi phiên bản ${detail.submitted_version}`}</p>
    {detail.reason ? <p>Lý do gần nhất: {detail.reason}</p> : null}
    {profile ? <dl className="grid gap-2 break-words text-sm sm:grid-cols-2">
      <div><dt className="text-muted-foreground">Nghề</dt><dd>{profile.trade}</dd></div>
      <div><dt className="text-muted-foreground">Khu vực</dt><dd>{profile.area} · {profile.radius_km} km</dd></div>
      <div><dt className="text-muted-foreground">Kinh nghiệm</dt><dd>{profile.experience_years} năm</dd></div>
      <div><dt className="text-muted-foreground">Kỹ năng</dt><dd>{profile.skills.join(', ') || '—'}</dd></div>
      <div className="sm:col-span-2"><dt className="text-muted-foreground">Dịch vụ đăng ký</dt>
        <dd>{Array.isArray(profile.service_ids) && profile.service_ids.length ? profile.service_ids.map(serviceName).join(', ') : 'Chưa ghi nhận'}</dd>
      </div>
      <div className="sm:col-span-2"><dt className="text-muted-foreground">Giới thiệu</dt><dd>{profile.about || '—'}</dd></div>
    </dl> : null}
    <section aria-label="Tệp đã tải lên" className="grid gap-2">
      <h3 className="font-medium">Giấy tờ và chứng chỉ</h3>
      {detail.documents.length === 0 ? <p className="text-sm text-muted-foreground">Chưa có tệp.</p> : detail.documents.map(item => <div key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
        <span>{item.title} · {item.kind} · {item.status}</span>
        <Button variant="outline" onClick={() => { void open(item.path); }}>Xem tệp</Button>
      </div>)}
      {detail.certificates.map(item => <p key={item.id} className="text-sm">{item.title} · {item.status}</p>)}
      {link ? <a href={link} target="_blank" rel="noopener noreferrer" className="w-fit underline">Mở tệp (hết hạn sau 60 giây)</a> : null}
    </section>
    {decisions.length ? <div className="flex flex-wrap gap-2">
      {decisions.map(item => <Button key={item} disabled={busy} variant={choice === item ? 'default' : 'outline'} aria-pressed={choice === item}
        onClick={() => { setChoice(item); setFailure(undefined); }}>{decisionLabel[item]}</Button>)}
    </div> : null}
    {choice ? <details key={choice} className="ns-disclosure" open>
      <summary aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); }}>{decisionLabel[choice]}</summary>
      <form key={choice} onSubmit={submit} className="grid max-w-md gap-2">
        <label className="grid gap-1">Lý do {needsReason(choice) ? '' : '(không bắt buộc)'}
          <Input name="reason" required={needsReason(choice)} maxLength={500} disabled={busy} /></label>
        <Button type="submit" disabled={busy}>Xác nhận: {decisionLabel[choice]}</Button>
      </form>
    </details> : null}
    {failure ? <p role="alert" className="text-destructive">{failure}</p> : null}
    <section aria-label="Lịch sử quyết định" className="grid gap-1">
      <h3 className="font-medium">Lịch sử</h3>
      {detail.history.length === 0 ? <p className="text-sm text-muted-foreground">Chưa có quyết định.</p>
        : <ul className="grid gap-1 text-sm text-muted-foreground">{detail.history.map((item, index) => <li key={index}>
          {formatDate(item.created_at)} · {historyLabel[item.decision] ?? item.decision} · phiên bản {item.profile_version}{item.reason ? ` · ${item.reason}` : ''}
        </li>)}</ul>}
    </section>
  </div>;
}
