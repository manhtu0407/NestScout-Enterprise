import { useCallback, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Input } from '@/components/ui/input';
import type { AdminClient } from '@/lib/client';
import { formatDate } from '@/lib/labels';
import { loadCaseHistory, loadQueue, queues, type Queue, type QueueItem } from '@/lib/operator-queues';
import { LoadState, useRead } from './read-state';
import { Pagination } from './records';
import { OperatorActions } from './operator-actions';
import { Segment } from './segment';

const panels = {
  'ho-tro': { heading: 'Hồ sơ cần xử lý', sources: ['operator_open_service_cases', 'operator_escalation_queue'] },
  'rut-tien': { heading: 'Theo dõi chi trả', sources: ['operator_pending_worker_payouts', 'operator_payable_settlements'] },
  'hoa-hong': { heading: 'Đối soát và hoàn tiền', sources: ['operator_finance_exceptions'] },
} as const;

type Props = { client: AdminClient; revision: number; deny: () => void; reload: () => void };

export function OperatorQueues({ section, initialQueue, ...props }: Props & { initialQueue?: Queue; section: keyof typeof panels }) {
  const { heading, sources } = panels[section];
  const target = sources.find(key => key === initialQueue);
  const [source, select] = useState<Queue>(target ?? sources[0]);
  const [open, setOpen] = useState(Boolean(target));
  return <section className="ns-list ns-queues">
    <h2 className="admin-section-title">
      <button type="button" className="flex w-full items-center justify-between gap-3 text-left" aria-expanded={open}
        aria-controls="operator-panel" onClick={() => setOpen(!open)}>
        {heading}
        <span className="flex items-center gap-1 text-sm font-medium text-muted-foreground">
          {open ? 'Thu gọn' : 'Xem danh sách'} <ChevronDown size={16} aria-hidden />
        </span>
      </button>
    </h2>
    <div id="operator-panel" hidden={!open}>
      {open && <div className="admin-presence grid min-w-0 gap-4">
        {sources.length > 1 && <div className="ns-segments" role="group" aria-label={heading}>
          {sources.map(key => <Segment group="operator-queue" key={key} active={source === key}
            onClick={() => select(key)}>{queues[key].title}</Segment>)}
        </div>}
        <QueueResults key={source} source={source} {...props} />
      </div>}
    </div>
  </section>;
}

function QueueResults({ source, client, revision, deny, reload }: Props & { source: Queue }) {
  const [message, setMessage] = useState('');
  const loader = useCallback((signal: AbortSignal) => loadQueue(client, source, signal), [client, source]);
  const state = useRead(source + '/' + revision, loader, deny);
  if (!state?.value) return <LoadState failed={state?.failed} retry={reload} />;
  if (typeof state.value === 'string') return <Notice reason={state.value} />;
  return <>
    {message && <p role="status" className="admin-presence rounded-xl border bg-muted px-4 py-3 text-sm">{message}</p>}
    <QueueList client={client} deny={deny} items={state.value} source={source} at={state.at ?? null}
      finish={result => { setMessage(result); reload(); }} />
  </>;
}

const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
const perPage = 5;
const rowKey = (item: QueueItem) => item.id + '/' + item.title;

function QueueList({ items, source, at, client, deny, finish }: Pick<Props, 'client' | 'deny'> & { finish: (message: string) => void; items: QueueItem[]; source: Queue; at: string | null }) {
  const [expanded, setExpanded] = useState<string>();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const search = normalize(query.trim());
  const matches = search ? items.filter(item =>
    normalize([item.title, item.status, item.id, ...Object.values(item.fields)].join(' ')).includes(search)) : items;
  const start = perPage * page;
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="ns-hint" role="status">
        {matches.length} kết quả{items.length === queues[source].limit && ' · Đã đạt giới hạn tải'} · {formatDate(at)} giờ Việt Nam
      </p>
      {items.length > 0 && <Input type="search" className="max-w-xs" value={query} aria-label={'Tìm trong ' + queues[source].title}
        placeholder="Tìm theo mã hoặc trạng thái" onChange={event => { setQuery(event.target.value); setPage(0); }} />}
    </div>
    {!matches.length ? <p className="ns-hint">{search ? 'Không tìm thấy kết quả phù hợp.' : 'Danh sách hiện trống.'}</p> :
      <div className="divide-y">
        {matches.slice(start, start + perPage).map(item => <details key={rowKey(item)} className="ns-queue-row" open={expanded === rowKey(item)}
          onToggle={event => {
            const open = event.currentTarget.open;
            setExpanded(previous => open ? rowKey(item) : previous === rowKey(item) ? undefined : previous);
          }}>
          <summary>
            <span className="grid gap-1">{item.title}<small className="text-muted-foreground">{item.date} · {item.id.slice(0, 8)}</small></span>
            <span className="text-muted-foreground tabular-nums">{item.status}</span>
            <ChevronDown size={16} aria-hidden />
          </summary>
          <dl className="ns-fields admin-presence">
            <div><dt>Mã hồ sơ</dt><dd>{item.id}</dd></div>
            {Object.entries(item.fields).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}
            {item.request && <div><dt>Quy trình dịch vụ</dt><dd><a className="underline" href={'#quy-trinh/' + item.request}>Mở đơn</a></dd></div>}
          </dl>
          {source === 'operator_open_service_cases' && expanded === rowKey(item) &&
            <CaseHistory client={client} deny={deny} id={item.id} />}
          {expanded === rowKey(item) && <OperatorActions item={item} source={source} client={client} deny={deny} finish={finish} />}
        </details>)}
      </div>}
    <Pagination page={page} next={start + perPage < matches.length} change={setPage} />
  </>;
}

function Notice({ reason }: { reason: 'restricted' | 'unavailable' }) {
  return <p className="ns-hint" role="status">{reason === 'restricted'
    ? 'Tài khoản chưa có quyền điều phối để xem mục này.' : 'Môi trường này chưa hỗ trợ mục này.'}</p>;
}

function CaseHistory({ client, id, deny }: Pick<Props, 'client' | 'deny'> & { id: string }) {
  const [retry, setRetry] = useState(0);
  const loader = useCallback((signal: AbortSignal) => loadCaseHistory(client, id, signal), [client, id]);
  const state = useRead(id + '/' + retry, loader, deny);
  if (!state?.value) return <LoadState failed={state?.failed} retry={() => setRetry(n => n + 1)} />;
  if (typeof state.value === 'string') return <Notice reason={state.value} />;
  return <div className="mb-4 grid gap-2 text-sm">
    <h3 className="font-medium">Lịch sử xử lý</h3>
    {state.value.length === 0 && <p className="ns-hint">Chưa ghi nhận sự kiện.</p>}
    <ol className="grid gap-2 border-l pl-4">
      {state.value.map((event, i) => <li key={i} className="flex flex-wrap justify-between gap-1">
        {event.title}<span className="text-muted-foreground tabular-nums">{event.at}</span>
      </li>)}
    </ol>
  </div>;
}
