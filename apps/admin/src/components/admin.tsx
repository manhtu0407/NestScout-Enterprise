'use client';

import { useCallback, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AdminClient } from '@/lib/client';
import { loadFinanceSummary, loadJourneys, loadOverview, loadSupport, loadWorkers, type DateRange, type JourneyRow, type Overview, type SupportRow, type WorkerRow } from '@/lib/data';
import { financeUnavailable, formatDate, label, numberFormat, pageSize } from '@/lib/labels';
import { Auth } from './auth';
import { AccountSettings } from './account-settings';
import { LoadState, useRead } from './read-state';
import { WithdrawalInbox } from './withdrawal-inbox';
import { WorkerQualifications } from './worker-qualifications';
import { FinanceSummary, type FinanceSummaryData } from './finance-summary';
import { FinanceLedger } from './finance-ledger';
import { FinanceRefundReviews } from './finance-refund-reviews';
import { FinanceCollectionReviews } from './finance-collection-reviews';
import { QuoteQueue } from './quote-queue';
import { Pagination, RecordDetails, Records, journeyColumns, supportColumns, workerColumns, type RecordRow } from './records';
import { DashboardLayout, sections, type Section } from './tallie/dashboard-layout';
import { RefreshCcw, SlidersHorizontal } from 'lucide-react';
import { ThemeProvider } from './tallie/theme-provider';

function subscribe(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

function route() {
  return window.location.hash.slice(1);
}

function dashboardRoute(hash: string) {
  const [key, id] = hash.split('/');
  const section = key && Object.hasOwn(sections, key) ? key as Section : 'tong-quan';
  const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
  return { section, request: (section === 'quy-trinh' || section === 'rut-tien' || section === 'duyet-ho-so') && id && idPattern.test(id) ? id : null };
}

export function Admin() {
  return <ThemeProvider storageKey="nestscout-admin-theme"><Auth>{(client, deny, signOut, sandbox) => <Dashboard client={client} deny={deny} signOut={signOut} sandbox={sandbox} />}</Auth></ThemeProvider>;
}

function Dashboard({ client, deny, signOut, sandbox }: { client: AdminClient; deny: () => void; signOut: () => void; sandbox: boolean }) {
  const routeState = dashboardRoute(useSyncExternalStore(subscribe, route, () => ''));
  const { section, request } = sandbox && routeState.section !== 'rut-tien' ? { section: 'hoa-hong' as const, request: null } : routeState;
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState({ term: '', revision: 0 });
  const reload = () => setRevision(value => value + 1);

  function searchWorkers(term: string) {
    setSearch(previous => ({ term, revision: previous.revision + 1 }));
    window.location.hash = 'tho';
  }

  return <DashboardLayout section={section} reload={reload} signOut={signOut} searchWorkers={sandbox ? undefined : searchWorkers}
    accountSettings={sandbox ? null : <AccountSettings client={client} deny={deny} />} financeOnly={sandbox}>
    <DashboardPage key={section + '/' + (request ?? '') + '/' + (section === 'tho' ? search.revision : 0)} section={section} request={request} client={client} deny={deny} revision={revision} reload={reload} search={search.term} sandbox={sandbox} />
  </DashboardLayout>;
}

const options = {
  tho: ['active', 'revoked', 'all'],
  'ho-tro': ['all', 'support', 'dispute', 'aftercare', 'escalation'],
  'quy-trinh': ['all', 'requested', 'quoted', 'quote_rejected', 'quote_expired', 'quote_accepted', 'held', 'hold_expired', 'invited', 'no_eligible_worker', 'limit_reached', 'assigned', 'en_route', 'arrived', 'working', 'paused', 'submitted', 'completed', 'cancelled'],
};

const descriptions: Record<Section, string> = {
  'tong-quan': 'Theo dõi hoạt động dịch vụ của NestScout',
  tho: 'Quyền làm thợ và tình trạng hồ sơ',
  'duyet-ho-so': 'Xét duyệt, từ chối, yêu cầu bổ sung và tạm ngưng hồ sơ thợ',
  'rut-tien': 'Yêu cầu rút tiền do thợ khởi tạo',
  'ho-tro': 'Yêu cầu hỗ trợ, tranh chấp, hậu mãi và chuyển xử lý',
  'quy-trinh': 'Theo dõi từ lúc gửi yêu cầu đến khi hoàn tất',
  'hoa-hong': 'Khoản hoa hồng đã xác minh theo từng đơn',
};

function DashboardPage({ section, request, client, deny, revision, reload, search, sandbox }: {
  section: Section; request: string | null; client: AdminClient; deny: () => void; revision: number; reload: () => void; search: string;
  sandbox: boolean;
}) {
  const [status, setStatus] = useState(section === 'tho' ? 'active' : 'all');
  const [reference, setReference] = useState('');
  const [dates, setDates] = useState<DateRange>({ from: '', to: '' });
  const [dateError, setDateError] = useState(false);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<{ row: RecordRow; revision: number }>();
  const loader = useCallback((signal: AbortSignal): Promise<{
    overview?: Overview; support?: SupportRow[]; journeys?: JourneyRow[] | null; workers?: WorkerRow[]; finance?: FinanceSummaryData | null;
  }> => {
    switch (section) {
      case 'hoa-hong': return loadFinanceSummary(client, sandbox, signal).then(finance => ({ finance }));
      case 'tong-quan':
        return Promise.all([loadOverview(client, signal), loadSupport(client, 'all', 0, signal)])
          .then(([overview, support]) => ({ overview, support }));
      case 'tho': return loadWorkers(client, status, search, page, signal).then(workers => ({ workers }));
      case 'ho-tro': return loadSupport(client, status, page, signal, dates).then(support => ({ support }));
      case 'quy-trinh': return loadJourneys(client, status, request, page, signal, dates, reference).then(journeys => ({ journeys }));
      default: return Promise.resolve({});
    }
  }, [client, dates, page, reference, request, sandbox, search, section, status]);

  const state = useRead([section, sandbox, page, reference, request, search, status, dates.from, dates.to, revision].join('|'), loader, deny);
  const data = state?.value;
  const inactiveFinance = !sandbox && (section === 'hoa-hong' ? data?.finance === null && financeUnavailable.commission
    : section === 'rut-tien' ? financeUnavailable.withdrawals : null);
  const select = (row: RecordRow) => setSelected({ row, revision });

  function changeFilter(value: string) {
    setStatus(value);
    setPage(0);
    setSelected(undefined);
  }

  function submitReference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setReference(String(new FormData(event.currentTarget).get('reference') ?? '').trim());
    setPage(0);
    setSelected(undefined);
  }

  function submitDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const from = String(form.get('from'));
    const to = String(form.get('to'));
    const invalid = Boolean(from && to && from > to);
    setDateError(invalid);
    if (invalid) return;
    setDates({ from, to });
    setPage(0);
    setSelected(undefined);
  }

  let records: ReactNode;
  let size = 0;
  if (data?.workers) {
    records = <Records rows={data.workers} columns={workerColumns} onSelect={select} />;
    size = data.workers.length;
  } else if (data?.support) {
    records = <Records rows={data.support} columns={supportColumns} onSelect={select} />;
    size = data.support.length;
  } else if (data?.journeys) {
    records = <Records rows={data.journeys} columns={journeyColumns} onSelect={select} />;
    size = data.journeys.length;
  } else if (data?.journeys === null) {
    records = <p className="rounded-xl border bg-card p-4" role="status">Máy chủ này chưa hỗ trợ tìm theo mã đơn.</p>;
  }

  return (
    <div className="flex flex-col gap-10 px-4 py-6 md:px-8 md:py-10">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="admin-heading">{sections[section].title}</h1>
          <p className="text-base text-muted-foreground">{descriptions[section]}</p>
        </div>
        <Button variant="outline" className="h-10 w-fit gap-1 px-3.5 shadow-sm" onClick={reload}>Tải lại <RefreshCcw aria-hidden /></Button>
      </div>

      {section === 'tong-quan' && data?.overview && <section className="flex flex-col gap-3" aria-labelledby="metrics">
        <h2 className="admin-section-title" id="metrics">Chỉ số</h2>
        <div className="grid gap-3 sm:grid-cols-2 min-[80.0625rem]:grid-cols-5">
          <Metric section="tho" value={data.overview.workers} hint="Đang có quyền làm thợ" />
          <Metric section="rut-tien" value={null} hint="Yêu cầu do thợ tạo" />
          <Metric section="ho-tro" value={data.overview.support} hint="Tất cả hồ sơ hỗ trợ và sự cố" />
          <Metric section="quy-trinh" value={data.overview.journeys} hint="Tất cả yêu cầu dịch vụ" />
          <Metric section="hoa-hong" value={null} hint="Khoản thực nhận theo đơn" />
        </div>
      </section>}

      {section === 'quy-trinh' && !request && <QuoteQueue client={client} revision={revision} reload={reload} deny={deny} />}

      {inactiveFinance ? <p className="rounded-xl border bg-card p-4" role="status">{inactiveFinance}</p>
        : section === 'hoa-hong' ? data?.finance ? <>
        <FinanceSummary data={data.finance} />
        {sandbox ? <>
          <FinanceCollectionReviews client={client} revision={revision} reload={reload} deny={deny} />
          <FinanceRefundReviews client={client} revision={revision} reload={reload} deny={deny} />
        </> : <FinanceLedger client={client} revision={revision} reload={reload} deny={deny} />}
      </> : <LoadState failed={state?.failed} retry={reload} /> : section === 'duyet-ho-so' ? <WorkerQualifications client={client} worker={request} revision={revision} reload={reload} deny={deny} /> : section === 'rut-tien' ? <WithdrawalInbox client={client} request={request} revision={revision} reload={reload} deny={deny} /> :
        <section className="flex flex-col gap-5" aria-labelledby="records">
          <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
            <div className="flex flex-col gap-2">
              <h2 id="records" className="admin-section-title">{section === 'tong-quan' ? 'Hỗ trợ gần đây' : request ? 'Yêu cầu liên kết' : 'Danh sách'}</h2>
              {state?.at && <p className="text-sm text-muted-foreground">Cập nhật {formatDate(state.at)} · Giờ Việt Nam</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {section === 'tong-quan' ? <a href="#ho-tro" className="admin-feedback rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-secondary">Xem hỗ trợ</a> :
                request ? <a href="#quy-trinh" className="admin-feedback rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-secondary">Tất cả yêu cầu</a> :
                  <label className="admin-feedback inline-flex h-9 items-center gap-2 rounded-md border bg-card px-3 text-sm focus-within:border-ring"><SlidersHorizontal className="size-4" aria-hidden /><select aria-label="Lọc hồ sơ" value={status} className="bg-card" onChange={event => changeFilter(event.target.value)}>
                    {options[section as keyof typeof options].map(item => <option key={item} value={item}>{item === 'all' ? 'Tất cả' : label(item)}</option>)}
                  </select></label>}
            </div>
          </div>
          {!request && section === 'quy-trinh' && <form className="flex flex-wrap items-end gap-2" onSubmit={submitReference}>
            <label className="grid gap-1 text-xs text-muted-foreground">Mã đơn <Input name="reference" maxLength={64} autoComplete="off" /></label>
            <Button variant="outline" type="submit">Tìm mã đơn</Button>
          </form>}
          {!request && (section === 'ho-tro' || section === 'quy-trinh') && <form className="flex flex-wrap items-end gap-2" onSubmit={submitDates}>
            <label className="grid gap-1 text-xs text-muted-foreground">Từ ngày <Input name="from" type="date" min="2000-01-01" max="9999-12-31" /></label>
            <label className="grid gap-1 text-xs text-muted-foreground">Đến ngày <Input name="to" type="date" min="2000-01-01" max="9999-12-31" /></label>
            <Button variant="outline" type="submit">Lọc theo ngày</Button>
            <span className="text-xs text-muted-foreground">Giờ Việt Nam</span>
            {dateError && <p role="alert" className="w-full text-sm text-destructive">Ngày kết thúc phải từ ngày bắt đầu trở đi.</p>}
          </form>}
          {records ?? <LoadState failed={state?.failed} retry={reload} />}
          {section !== 'tong-quan' && records && <Pagination page={page} next={size > pageSize} change={value => { setPage(value); setSelected(undefined); }} />}
        </section>}
      <RecordDetails row={selected?.revision === revision ? selected.row : null} close={() => setSelected(undefined)} client={client} deny={deny} />
    </div>
  );
}

function Metric({ section, value, hint }: { section: Section; value: number | null; hint: string }) {
  const { title, icon: Icon } = sections[section];
  return <a href={'#' + section} className="admin-feedback flex h-37.5 flex-col justify-between rounded-xl border bg-card p-4 hover:border-ring hover:bg-muted">
    <div className="flex items-start gap-2"><Icon aria-hidden className="size-5 shrink-0 text-(--action-ink)" /><span className="text-sm font-medium">{title}</span></div>
    <div className="flex flex-col gap-3">
      <p className={value === null ? 'text-lg leading-none font-semibold' : 'text-3xl leading-none font-semibold tabular-nums text-(--number-ink)'}>{value === null ? 'Chưa khả dụng' : numberFormat.format(value)}</p>
      <p className="admin-caption text-muted-foreground">{hint}</p>
    </div>
  </a>;
}
