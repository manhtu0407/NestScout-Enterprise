'use client';

import { Partners, PartnerBell } from './partners';
import { startPreview, type Team } from '@/lib/partner-preview';
import { Segment } from './segment';
import { useCallback, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { calendarDate } from '@/lib/calendar';
import { DateField } from './ui/date-field';
import { SelectMenu } from './ui/select-menu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AdminClient } from '@/lib/client';
import { loadFinanceSummary, loadJourneys, loadOverview, loadSupport, loadWorkers, type DateRange, type JourneyRow, type Overview, type SupportRow, type WorkerRow } from '@/lib/data';
import { financeUnavailable, formatDate, label, numberFormat, pageSize } from '@/lib/labels';
import { ActivityCharts } from './activity-charts';
import { OperatorQueues } from './operator-queues';
import { WorkerOverview } from './worker-overview';
import { RequestChart, SupportChart } from './overview-charts';
import { Auth } from './auth';
import { DashboardSettings, PinnedQueues, usePreferences } from './dashboard-settings';
import { queueRoute, type Preferences } from '@/lib/preferences';
import type { Queue } from '@/lib/operator-queues';
import { LoadState, useRead } from './read-state';
import { WithdrawalInbox } from './withdrawal-inbox';
import { WorkerQualifications } from './worker-qualifications';
import { PayoutCharts, FinanceSummary, type FinanceSummaryData } from './finance-summary';
import { FinanceLedger } from './finance-ledger';
import { FinanceRefundReviews } from './finance-refund-reviews';
import { FinanceCollectionReviews } from './finance-collection-reviews';
import { QuoteQueue } from './quote-queue';
import { Pagination, RecordDetails, Records, journeyColumns, supportColumns, workerColumns, type RecordRow } from './records';
import { DashboardLayout, sections, type Section } from './tallie/dashboard-layout';
import { Wallet, ArrowUpRight, SlidersHorizontal } from '@/components/tallie/section-icons';
import { themeStorageKey } from '@/lib/theme';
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
  const section = key && (key !== 'doi-tac' || process.env.NEXT_PUBLIC_ADMIN_TARGET === 'canary') && Object.hasOwn(sections, key) ? key as Section : 'tong-quan';
  const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
  return { section, request: (section === 'quy-trinh' || section === 'rut-tien' || section === 'duyet-ho-so') && id && idPattern.test(id) ? id : null };
}

export function Admin() {
  const [preview, setPreview] = useState<{ userId: string; team: Team }>();
  return <ThemeProvider storageKey={themeStorageKey}><Auth>{(client, deny, signOut, sandbox, userId) => <Dashboard key={userId} userId={userId} client={client} deny={deny} signOut={() => { setPreview(undefined); signOut(); }} sandbox={sandbox}
    preview={preview?.userId === userId ? preview.team : undefined} change={team => setPreview({ userId, team })} />}</Auth></ThemeProvider>;
}

function Dashboard({ preview, change, userId, client, deny, signOut, sandbox }: { preview?: Team; change: (team: Team) => void; userId: string; client: AdminClient; deny: () => void; signOut: () => void; sandbox: boolean }) {
  const [emptyTeam] = useState(() => startPreview(userId));
  const settings = usePreferences(userId);
  const hash = useSyncExternalStore(subscribe, route, () => '');
  const routeState = dashboardRoute(hash || settings.preferences.home);
  const queue = sandbox ? undefined : queueRoute(hash);
  const { section, request } = sandbox && routeState.section !== 'rut-tien' ? { section: 'hoa-hong' as const, request: null } : routeState;
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState({ term: '', revision: 0 });
  const reload = () => setRevision(value => value + 1);

  function searchWorkers(term: string) {
    setSearch(previous => ({ term, revision: previous.revision + 1 }));
    window.location.hash = 'tho';
  }

  return <DashboardLayout section={section} reload={reload} signOut={signOut} searchWorkers={sandbox ? undefined : searchWorkers}
    financeOnly={sandbox} bulletin={!sandbox && process.env.NEXT_PUBLIC_ADMIN_TARGET === 'canary' && (preview || section === 'doi-tac') ? <PartnerBell team={preview ?? emptyTeam} /> : null}>
    {section === 'doi-tac' ? <Partners team={preview ?? emptyTeam} change={change} tab={hash.split('/')[1]} /> :
    section === 'cai-dat' ? <DashboardSettings settings={settings} client={client} deny={deny} revision={revision} /> :
    <DashboardPage preferences={settings.preferences} queue={queue} key={section + '/' + (request ?? queue ?? '') + '/' + (section === 'tho' ? search.revision : 0)} section={section} request={request} client={client} deny={deny} revision={revision} reload={reload} search={search.term} sandbox={sandbox} />}
  </DashboardLayout>;
}

const options = {
  tho: ['active', 'revoked', 'all'],
  'ho-tro': ['all', 'support', 'dispute', 'aftercare', 'escalation'],
  'quy-trinh': ['all', 'requested', 'quoted', 'quote_rejected', 'quote_expired', 'quote_accepted', 'held', 'hold_expired', 'invited', 'no_eligible_worker', 'limit_reached', 'assigned', 'en_route', 'arrived', 'working', 'paused', 'submitted', 'completed', 'cancelled'],
};

type Page = Exclude<Section, 'cai-dat' | 'doi-tac'>;
const descriptions: Record<Page, string> = {
  'tong-quan': 'Theo dõi hoạt động dịch vụ của NestScout',
  tho: 'Quyền làm thợ và tình trạng hồ sơ',
  'duyet-ho-so': 'Xét duyệt, từ chối, yêu cầu bổ sung và tạm ngưng hồ sơ thợ',
  'rut-tien': 'Yêu cầu rút tiền do thợ khởi tạo',
  'ho-tro': 'Yêu cầu hỗ trợ, tranh chấp, hậu mãi và chuyển xử lý',
  'quy-trinh': 'Theo dõi từ lúc gửi yêu cầu đến khi hoàn tất',
  'hoa-hong': 'Khoản hoa hồng đã xác minh theo từng đơn',
};

function DashboardPage({ preferences, queue, section, request, client, deny, revision, reload, search, sandbox }: {
  preferences: Preferences; queue: Queue | undefined; section: Page; request: string | null; client: AdminClient; deny: () => void; revision: number; reload: () => void; search: string;
  sandbox: boolean;
}) {
  const [status, setStatus] = useState<string>(section === 'tho' ? preferences.workers : 'all');
  const [reference, setReference] = useState('');
  const [dates, setDates] = useState<DateRange>({ from: '', to: '' });
  const [dateError, setDateError] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<{ row: RecordRow; revision: number }>();
  const loader = useCallback((signal: AbortSignal): Promise<{
    overview?: Overview; support?: SupportRow[]; journeys?: JourneyRow[] | null; workers?: WorkerRow[]; finance?: FinanceSummaryData | null;
  }> => {
    switch (section) {
      case 'rut-tien':
        if (sandbox || request) return Promise.resolve({});
        return loadFinanceSummary(client, false, signal).then(finance => ({ finance }));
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
    const from = calendarDate(String(form.get('from')));
    const to = calendarDate(String(form.get('to')));
    if (from === null || to === null) return setDateError('Nhập ngày hợp lệ theo dạng ngày/tháng/năm từ năm 2000.');
    if (from && to && from > to) return setDateError('Ngày kết thúc phải từ ngày bắt đầu trở đi.');
    setDateError('');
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

  const queuePanel = !sandbox && !request && (section === 'ho-tro' || section === 'rut-tien' || section === 'hoa-hong') &&
    <OperatorQueues initialQueue={queue} section={section} client={client} revision={revision} deny={deny} reload={reload} />;

  return (
    <div className="ns-page" data-page={section} data-compact={preferences.compact}>
      <div className="ns-heading">
        <div className="flex flex-col gap-1">
          <h1 className="admin-heading">{sections[section].title}</h1>
          <p className="text-base text-muted-foreground">{descriptions[section]}</p>
        </div>
        {section === 'tho' && <div className="ns-segments ns-worker-tabs" role="group" aria-label="Lọc hồ sơ">
          {options.tho.map(key => <Segment group="admin0" key={key} active={key === status} onClick={() => changeFilter(key)}>{key === 'all' ? 'Tất cả' : label(key)}</Segment>)}
        </div>}
      </div>

      {section === 'tong-quan' && preferences.pins.length > 0 && <PinnedQueues pins={preferences.pins} client={client} deny={deny} revision={revision} />}
      {section === 'tong-quan' && data?.overview && <section className="ns-overview" aria-labelledby="metrics">
        <h2 className="sr-only" id="metrics">Chỉ số</h2>
        <div className="ns-metrics">
          <Metric section="tho" value={data.overview.workers} hint="Đang có quyền làm thợ" />
          <Metric section="ho-tro" value={data.overview.support} hint="Tất cả hồ sơ hỗ trợ và sự cố" />
          <Metric section="quy-trinh" value={data.overview.journeys} hint="Tất cả yêu cầu dịch vụ" />
        </div>
        <RequestChart initialDays={preferences.days} client={client} revision={revision} deny={deny} reload={reload} />
        <SupportChart rows={data.support ?? []} sources={options['ho-tro'].slice(1)} />
        <div className="ns-finance">
          <Metric section="rut-tien" value={null} hint={sandbox ? "Yêu cầu thử nghiệm" : "Chi trả từ quyết toán"} />
          <Metric section="hoa-hong" value={null} hint="Khoản thực nhận theo đơn" />
        </div>
      </section>}

      {section === 'quy-trinh' && !request && <QuoteQueue client={client} revision={revision} reload={reload} deny={deny} />}

      {section === 'tho' && <WorkerOverview workers={data?.workers ?? []} page={page} />}
      {queue && queuePanel}
      {!request && (section === 'ho-tro' || section === 'quy-trinh') &&
        <ActivityCharts support={data?.support} journeys={data?.journeys} page={page} />}
      {section === 'rut-tien' && !sandbox && !request && <>
        <h2 className="admin-section-title">Chi trả từ quyết toán</h2>
        {data?.finance ? <PayoutCharts data={data.finance} /> : data?.finance === null
          ? <p className="ns-hint">{financeUnavailable.commission}</p>
          : <LoadState failed={state?.failed} retry={reload} />}
      </>}
      {!queue && queuePanel}
      {inactiveFinance ? <div className="ns-notice" role="status"><span className="ns-symbol"><Wallet size={18} aria-hidden /></span><div>{section === 'rut-tien' && <h2 className="admin-section-title">Yêu cầu của thợ</h2>}<p>{inactiveFinance}</p></div></div>
        : section === 'hoa-hong' ? data?.finance ? <>
        <FinanceSummary data={data.finance} />
        {sandbox ? <>
          <FinanceCollectionReviews client={client} revision={revision} reload={reload} deny={deny} />
          <FinanceRefundReviews client={client} revision={revision} reload={reload} deny={deny} />
        </> : <FinanceLedger client={client} revision={revision} reload={reload} deny={deny} />}
      </> : <LoadState failed={state?.failed} retry={reload} /> : section === 'duyet-ho-so' ? <WorkerQualifications client={client} worker={request} revision={revision} reload={reload} deny={deny} /> : section === 'rut-tien' ? <WithdrawalInbox client={client} request={request} revision={revision} reload={reload} deny={deny} /> :
        <section className="ns-list" aria-labelledby="records">
          <div className="ns-list-head">
            <div className="flex flex-col gap-1">
              <h2 id="records" className="admin-section-title">{section === 'tong-quan' ? 'Hỗ trợ gần đây' : request ? 'Yêu cầu liên kết' : section === 'tho' ? 'Danh sách thợ' : section === 'ho-tro' ? 'Hồ sơ hỗ trợ' : 'Danh sách yêu cầu'}</h2>
              {section === 'tho' && search && <p className="ns-query">Tìm kiếm “{search}”</p>}
              {state?.at && <p className="text-sm text-muted-foreground">Cập nhật {formatDate(state.at)} · Giờ Việt Nam</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {section === 'tong-quan' ? <a href="#ho-tro" className="admin-feedback rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-secondary">Xem hỗ trợ</a> :
                request ? <a href="#quy-trinh" className="admin-feedback rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-secondary">Tất cả yêu cầu</a> :
                  section === 'tho' ? null : <SelectMenu label="Lọc hồ sơ" icon={<SlidersHorizontal size={19} aria-hidden />}
                    value={status} onChange={changeFilter} options={options[section as keyof typeof options].map(item => ({
                      value: item, label: item === 'all' ? 'Tất cả' : label(item),
                    }))} />}
            </div>
          </div>
          {!request && section === 'quy-trinh' && <form className="flex flex-wrap items-end gap-2" onSubmit={submitReference}>
            <label className="grid gap-1 text-xs text-muted-foreground">Mã đơn <Input name="reference" maxLength={64} autoComplete="off" /></label>
            <Button variant="outline" type="submit">Tìm mã đơn</Button>
          </form>}
          {!request && (section === 'ho-tro' || section === 'quy-trinh') && <form className="flex flex-wrap items-end gap-2" onSubmit={submitDates}>
            <DateField label="Từ ngày" name="from" />
            <DateField label="Đến ngày" name="to" />
            <Button variant="outline" type="submit">Lọc theo ngày</Button>
            <span className="text-xs text-muted-foreground">Giờ Việt Nam</span>
            {dateError && <p role="alert" className="w-full text-sm text-destructive">{dateError}</p>}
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
  return <a href={'#' + section} className="ns-metric admin-feedback">
    <span className="ns-symbol"><Icon size={31} aria-hidden /></span>
    <span className="ns-label">{title}</span>
    <ArrowUpRight className="ns-arrow" size={16} aria-hidden />
    <strong>{value === null ? 'Xem chi tiết' : numberFormat.format(value)}</strong>
    <span className="ns-hint">{hint}</span>
  </a>;
}
