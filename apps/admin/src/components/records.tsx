import { serviceName } from '@/lib/quotes';
import { ClipboardList, Headphones, UserRound, ChevronRight, Eye, EyeOff } from '@/components/tallie/section-icons';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { AdminClient } from '@/lib/client';
import { loadTimeline, type EventRow, type JourneyRow, type SupportRow, type WorkerRow } from '@/lib/data';
import { formatDate, label, pageSize } from '@/lib/labels';
import { LoadState, useRead } from './read-state';

type Column<T> = { name: string; render: (row: T) => ReactNode };

export type RecordRow = WorkerRow | SupportRow | JourneyRow;

const idCell = (value: string) => <span title={value} className="ns-code">{value.slice(0, 8)}</span>;
const yesNo = (value: boolean | null, yes: string, no: string) => value === null ? 'Chưa có hồ sơ' : value ? yes : no;

function WorkerIdentity({ worker }: { worker: WorkerRow }) {
  const name = worker.display_name?.trim();
  const words = name?.split(/\s+/u) ?? [];
  const initials = (words.length > 1 ? [words[0], words.at(-1)] : words).map(word => Array.from(word ?? '')[0]).join('').toUpperCase();
  return <span className="ns-person">
    <i aria-hidden>{initials || '–'}</i>
    <span>{name || 'Chưa có hồ sơ'}<small>Mã thợ {idCell(worker.id)}</small></span>
  </span>;
}

function StatePill({ value }: { value: string | null }) {
  const tone = ['active', 'completed', 'resolved', 'accepted'].includes(value ?? '') ? 'positive'
    : ['revoked', 'cancelled', 'declined', 'quote_rejected'].includes(value ?? '') ? 'negative'
    : ['open', 'requested', 'reviewing', 'escalated', 'paused'].includes(value ?? '') ? 'waiting' : 'neutral';
  return <span className="ns-state" data-tone={tone}>{value ? label(value) : 'Chưa có trạng thái'}</span>;
}

export const workerColumns: Column<WorkerRow>[] = [
  { name: 'Thợ', render: row => <WorkerIdentity worker={row} /> },
  { name: 'Nghề', render: row => <span className="ns-trade">{row.trade ?? '—'}<small>{row.area || 'Chưa có khu vực'}</small></span> },
  { name: 'Quyền', render: row => <StatePill value={row.status} /> },
  { name: 'Hiển thị hồ sơ', render: row => <span className="ns-visibility">{row.listed === null ? null : row.listed ? <Eye size={18} aria-hidden /> : <EyeOff size={18} aria-hidden />}{yesNo(row.listed, 'Đang hiển thị', 'Đang ẩn')}</span> },
  { name: 'Nhận việc', render: row => <span className="ns-availability" data-enabled={row.accepting_jobs}>{yesNo(row.accepting_jobs, 'Có thể nhận', 'Đã tắt')}</span> },
];

export const supportColumns: Column<SupportRow>[] = [
  { name: 'Loại', render: row => <span className="ns-trade">{label(row.source)}<small>Mã hồ sơ {idCell(row.id)}</small></span> },
  { name: 'Khách hàng', render: row => row.customer_name ?? idCell(row.customer_id) },
  { name: 'Người báo', render: row => label(row.reporter_kind) },
  { name: 'Trạng thái', render: row => <StatePill value={row.status} /> },
  { name: 'Ghi nhận lúc', render: row => formatDate(row.created_at) },
];

export const journeyColumns: Column<JourneyRow>[] = [
  { name: 'Mã đơn', render: row => row.order_reference ?? '—' },
  { name: 'Trạng thái', render: row => <StatePill value={row.status} /> },
  { name: 'Khách hàng', render: row => idCell(row.customer_id) },
  { name: 'Báo giá', render: row => row.quote_version ?? '—' },
  { name: 'Công việc', render: row => row.job_id ? label(row.job_stage) : '—' },
  { name: 'Ghi nhận lúc', render: row => formatDate(row.created_at) },
];

function OrderReference({ reference }: { reference: string }) {
  const [notice, setNotice] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(reference);
      setNotice('Đã sao chép mã đơn.');
    } catch {
      setNotice('Hãy chọn mã đơn để sao chép.');
    }
  }
  return <div className="flex flex-wrap items-center gap-2">
    <span>{reference}</span>
    <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>Sao chép mã đơn</Button>
    <span role="status">{notice}</span>
  </div>;
}

export function Records<T extends RecordRow>({ rows, columns, onSelect }: { rows: T[]; columns: Column<T>[]; onSelect: (row: T) => void }) {
  return (
    <div className="ns-records overflow-hidden rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((column, index) => <TableHead key={column.name} scope="col" className={index === 0 ? "px-4" : "px-3"}>{column.name}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? <TableRow className="hover:bg-transparent"><TableCell colSpan={columns.length} className="h-24 px-4 text-center text-muted-foreground">Không có kết quả phù hợp.</TableCell></TableRow> :
            rows.slice(0, pageSize).map((row, position) => (
              <TableRow style={{ animationDelay: Math.min(position, 6) * 28 + 'ms' }} key={'source' in row ? row.source + row.id : row.id} className="cursor-pointer hover:bg-muted" onClick={event => { event.currentTarget.querySelector('button')?.focus(); onSelect(row); }}>
                {columns.map((column, index) => <TableCell data-heading={column.name} key={column.name} className={index === 0 ? 'px-4 py-4' : 'px-3 py-4 text-sm'}>
                  {index === 0 ? <button className="admin-feedback ns-row-open" type="button" onClick={event => { event.stopPropagation(); onSelect(row); }} aria-label={'Mở chi tiết ' + ('accepting_jobs' in row && row.display_name ? row.display_name + ' ' + row.id.slice(0, 8) : 'order_reference' in row && row.order_reference ? row.order_reference : row.id)}>{column.render(row)}<ChevronRight className="ns-card-drill" size={16} aria-hidden /></button> : column.render(row)}{index === columns.length - 1 && <ChevronRight className="ns-drill" size={18} aria-hidden />}
                </TableCell>)}
              </TableRow>
            ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function Pagination({ page, next, change }: { page: number; next: boolean; change: (page: number) => void }) {
  if (page === 0 && !next) return null;
  return <div className="flex items-center justify-end gap-2" aria-label="Phân trang">
    <Button variant="outline" disabled={page === 0} onClick={() => change(page - 1)}>Trang trước</Button>
    <span className="text-sm text-muted-foreground">Trang {page + 1}</span>
    <Button variant="outline" disabled={!next} onClick={() => change(page + 1)}>Trang sau</Button>
  </div>;
}

function Timeline({ client, id, deny }: { client: AdminClient; id: string; deny: () => void }) {
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const loader = useCallback((signal: AbortSignal) => loadTimeline(client, id, page, signal), [client, id, page]);
  const state = useRead(id + '/' + page + '/' + retry, loader, deny);
  if (!state?.value) return <LoadState failed={state?.failed} retry={() => setRetry(value => value + 1)} />;
  return <>
    <ol className="ns-timeline">
      {state.value.slice(0, pageSize).map((event: EventRow, index) => <li style={{ animationDelay: Math.min(index, 5) * 32 + 'ms' }} key={event.source + event.id + event.state} className="rounded-xl border p-3">
        <p className="font-medium">{label(event.state)}</p>
        <p className="text-sm text-muted-foreground">{label(event.source)} · {formatDate(event.at)}{event.version === null ? '' : ' · Phiên bản ' + event.version}</p>
      </li>)}
    </ol>
    {state.value.length === 0 && <p>Chưa ghi nhận sự kiện.</p>}
    <Pagination page={page} next={state.value.length > pageSize} change={setPage} />
  </>;
}

export function RecordDetails({ row, close, client, deny }: { row: RecordRow | null; close: () => void; client: AdminClient; deny: () => void }) {
  const opener = useRef<HTMLElement | null>(null);
  let fields: [string, ReactNode][] = [];
  if (row && 'granted_at' in row) {
    fields = [
      ['Mã thợ', row.id], ['Quyền', label(row.status)], ['Tên hiển thị', row.display_name],
      ['Nghề', row.trade], ['Khu vực', row.area], ['Hiển thị hồ sơ', yesNo(row.listed, 'Đang hiển thị', 'Đang ẩn')],
      ['Nhận việc', yesNo(row.accepting_jobs, 'Có thể nhận', 'Đã tắt')], ['Cấp quyền', formatDate(row.granted_at)], ['Thu hồi', formatDate(row.revoked_at)],
    ];
  } else if (row && 'source' in row) {
    fields = [
      ['Mã hồ sơ', row.id], ['Loại', label(row.source)], ['Mã khách hàng', row.customer_id],
      ['Tên hiển thị', row.customer_name], ['Người báo', label(row.reporter_kind)], ['Mã người báo', row.reporter_id],
      ['Chủ đề', row.subject], ['Trạng thái', row.status ? label(row.status) : 'Chưa có trạng thái'],
      ['Yêu cầu liên kết', row.request_id ? <a className="underline" href={'#quy-trinh/' + row.request_id} onClick={close}>Mở đơn</a> : 'Chưa có liên kết'],
      ['Ghi nhận lúc', formatDate(row.created_at)],
    ];
  } else if (row) {
    fields = [
      ...(row.order_reference ? [['Mã đơn', <OrderReference key={row.order_reference} reference={row.order_reference} />] as [string, ReactNode]] : []),
      ['Mã khách hàng', row.customer_id], ['Dịch vụ', row.service_id ? serviceName(row.service_id) + ' · ' + row.service_id : serviceName(null)],
      ['Trạng thái', label(row.status)], ['Ghi nhận lúc', formatDate(row.created_at)], ['Hủy lúc', formatDate(row.cancelled_at)],
      ['Mã báo giá', row.quote_id], ['Phiên bản báo giá', row.quote_version], ['Điều phối', label(row.dispatch_outcome)],
      ['Giữ lịch', label(row.hold_state)], ['Phiên bản công việc', row.job_version],
      ['Mã thợ', row.worker_id], ['Giai đoạn công việc', label(row.job_stage)],
    ];
  }

  const workerId = row && ('granted_at' in row ? row.id : 'worker_id' in row ? row.worker_id : null);
  const worker = row && 'granted_at' in row;
  const support = row && 'source' in row;
  const Icon = worker ? UserRound : support ? Headphones : ClipboardList;
  const title = worker ? 'Hồ sơ thợ' : support ? 'Chi tiết hỗ trợ' : 'Chi tiết đơn dịch vụ';
  const sections = worker
    ? [['Thông tin thợ', 0, 5], ['Hiển thị và quyền làm thợ', 5, fields.length]] as const
    : support ? [['Thông tin hồ sơ', 0, 6], ['Nội dung và xử lý', 6, fields.length]] as const
    : [['Thông tin đơn', 0, fields.length - 7], ['Báo giá và điều phối', fields.length - 7, fields.length]] as const;

  return <Sheet open={row !== null} onOpenChange={open => { if (!open) close(); }}>
    <SheetContent side="right" className="w-full gap-0 overflow-y-auto sm:max-w-xl"
      onOpenAutoFocus={() => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
      onCloseAutoFocus={event => {
        if (!opener.current?.isConnected) return;
        event.preventDefault();
        opener.current.focus({ preventScroll: true });
      }}>
      <SheetHeader className="border-b px-6 py-5">
        <SheetTitle><Icon size={25} aria-hidden />{title}</SheetTitle>
        <SheetDescription>Mốc thời gian theo giờ Việt Nam.</SheetDescription>
      </SheetHeader>
      {row && <div className="ns-detail-body">
        {'accepting_jobs' in row && <div className="ns-identity"><WorkerIdentity worker={row} /><StatePill value={row.status} /></div>}
        {!worker && <div className="ns-identity">
          <strong>{'source' in row ? label(row.source) : 'order_reference' in row && row.order_reference || 'Đơn dịch vụ'}</strong>
          <StatePill value={row.status} />
        </div>}
        {sections.map(([heading, start, end]) => <section key={heading}>
          <h3>{heading}</h3>
          <dl className="ns-fields rounded-xl border bg-card">
            {fields.slice(start, end).map(([name, value]) => <div key={name}>
              <dt>{name}</dt><dd>{value ?? '—'}</dd>
            </div>)}
          </dl>
        </section>)}
        {workerId && <a href={'#duyet-ho-so/' + workerId} onClick={close}
          className="admin-feedback rounded-xl border bg-card px-4 py-3 text-center text-sm font-medium hover:bg-secondary">Xem hồ sơ xét duyệt của thợ</a>}
        {'job_stage' in row && <><h3 className="font-medium">Diễn tiến</h3><Timeline key={row.id} client={client} id={row.id} deny={deny} /></>}
      </div>}
    </SheetContent>
  </Sheet>;
}
