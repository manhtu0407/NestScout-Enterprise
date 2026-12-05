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

const idCell = (value: string) => <span title={value} className="text-sm tabular-nums">{value.slice(0, 8)}</span>;
const yesNo = (value: boolean | null, yes: string, no: string) => value === null ? 'Chưa có hồ sơ' : value ? yes : no;

export const workerColumns: Column<WorkerRow>[] = [
  { name: 'Quyền', render: row => label(row.status) },
  { name: 'Mã thợ', render: row => idCell(row.id) },
  { name: 'Tên hiển thị', render: row => row.display_name ?? 'Chưa có hồ sơ' },
  { name: 'Nghề', render: row => row.trade ?? '—' },
  { name: 'Hiển thị hồ sơ', render: row => yesNo(row.listed, 'Đang hiển thị', 'Đang ẩn') },
  { name: 'Nhận việc', render: row => yesNo(row.accepting_jobs, 'Có thể nhận', 'Đã tắt') },
];

export const supportColumns: Column<SupportRow>[] = [
  { name: 'Loại', render: row => label(row.source) },
  { name: 'Mã hồ sơ', render: row => idCell(row.id) },
  { name: 'Khách hàng', render: row => row.customer_name ?? idCell(row.customer_id) },
  { name: 'Người báo', render: row => label(row.reporter_kind) },
  { name: 'Trạng thái', render: row => row.status ? label(row.status) : 'Chưa có trạng thái' },
  { name: 'Ghi nhận lúc', render: row => formatDate(row.created_at) },
];

export const journeyColumns: Column<JourneyRow>[] = [
  { name: 'Trạng thái', render: row => label(row.status) },
  { name: 'Mã yêu cầu', render: row => idCell(row.id) },
  { name: 'Mã đơn', render: row => row.order_reference ?? '—' },
  { name: 'Khách hàng', render: row => idCell(row.customer_id) },
  { name: 'Báo giá', render: row => row.quote_version ?? '—' },
  { name: 'Công việc', render: row => row.job_id ? idCell(row.job_id) : '—' },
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
    <div className="overflow-hidden rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((column, index) => <TableHead key={column.name} scope="col" className={(index === 0 ? 'min-w-40 px-4' : 'min-w-36 px-3') + ' h-12.5 bg-muted text-sm font-semibold'}>{column.name}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? <TableRow className="hover:bg-transparent"><TableCell colSpan={columns.length} className="h-24 px-4 text-center text-muted-foreground">Không có kết quả phù hợp.</TableCell></TableRow> :
            rows.slice(0, pageSize).map(row => (
              <TableRow key={'source' in row ? row.source + row.id : row.id} className="h-18 cursor-pointer hover:bg-muted" onClick={event => { event.currentTarget.querySelector('button')?.focus(); onSelect(row); }}>
                {columns.map((column, index) => <TableCell key={column.name} className={index === 0 ? 'px-4 py-4' : 'px-3 py-4 text-sm'}>
                  {index === 0 ? <button className="admin-feedback inline-flex h-7.5 items-center rounded-full bg-(--sidebar-selected) px-3 text-sm font-medium text-(--action-ink)" type="button" onClick={event => { event.stopPropagation(); onSelect(row); }} aria-label={'Mở chi tiết ' + row.id}>{column.render(row)}</button> : column.render(row)}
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
    <ol className="grid gap-3">
      {state.value.slice(0, pageSize).map((event: EventRow) => <li key={event.source + event.id + event.state} className="rounded-xl border p-3">
        <p className="font-medium">{label(event.state)}</p>
        <p className="text-sm text-muted-foreground">{label(event.source)} · {formatDate(event.at)}{event.version === null ? '' : ' · Phiên bản ' + event.version}</p>
        {event.job_id && <p className="break-all text-xs tabular-nums">{event.job_id}</p>}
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
      ['Yêu cầu liên kết', row.request_id ? <a className="underline" href={'#quy-trinh/' + row.request_id} onClick={close}>{row.request_id}</a> : 'Chưa có liên kết'],
      ['Mã công việc', row.job_id], ['Ghi nhận lúc', formatDate(row.created_at)],
    ];
  } else if (row) {
    fields = [
      ...(row.order_reference ? [['Mã đơn', <OrderReference key={row.order_reference} reference={row.order_reference} />] as [string, ReactNode]] : []),
      ['Mã yêu cầu', row.id], ['Mã khách hàng', row.customer_id], ['Dịch vụ', row.service_id],
      ['Trạng thái', label(row.status)], ['Ghi nhận lúc', formatDate(row.created_at)], ['Hủy lúc', formatDate(row.cancelled_at)],
      ['Mã báo giá', row.quote_id], ['Phiên bản báo giá', row.quote_version], ['Điều phối', label(row.dispatch_outcome)],
      ['Giữ lịch', label(row.hold_state)], ['Mã công việc', row.job_id], ['Phiên bản công việc', row.job_version],
      ['Mã thợ', row.worker_id], ['Giai đoạn công việc', label(row.job_stage)],
    ];
  }

  return <Sheet open={row !== null} onOpenChange={open => { if (!open) close(); }}>
    <SheetContent side="right" className="w-full gap-0 overflow-y-auto sm:max-w-xl"
      onOpenAutoFocus={() => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
      onCloseAutoFocus={event => {
        if (!opener.current?.isConnected) return;
        event.preventDefault();
        opener.current.focus();
      }}>
      <SheetHeader className="border-b px-6 py-5">
        <SheetTitle>Chi tiết hồ sơ</SheetTitle>
        <SheetDescription>Mốc thời gian theo giờ Việt Nam.</SheetDescription>
      </SheetHeader>
      {row && <div className="flex flex-col gap-5 p-6">
        <dl className="grid gap-3 rounded-xl border bg-card p-4">
          {fields.map(([name, value]) => <div key={name} className="grid grid-cols-[minmax(5rem,1fr)_minmax(0,2fr)] gap-2 text-sm"><dt className="text-muted-foreground">{name}</dt><dd className="break-words">{value ?? '—'}</dd></div>)}
        </dl>
        {'job_stage' in row && <><h3 className="font-medium">Diễn tiến</h3><Timeline key={row.id} client={client} id={row.id} deny={deny} /></>}
      </div>}
    </SheetContent>
  </Sheet>;
}
