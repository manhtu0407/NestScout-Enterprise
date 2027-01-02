import { useCallback, useState, type ReactNode } from 'react';
import { ArrowUpRight, Pin, RotateCcw } from 'lucide-react';
import type { AdminClient } from '@/lib/client';
import { ReadError } from '@/lib/data';
import { formatDate, label } from '@/lib/labels';
import { queueSize, queues, type Queue } from '@/lib/operator-queues';
import { defaults, landingPages, parsePreferences, queueKeys, type Preferences } from '@/lib/preferences';
import { AccountSettings } from './account-settings';
import { useRead } from './read-state';
import { Segment } from './segment';
import { sections } from './tallie/dashboard-layout';
import { OverviewIcon, ShieldCheck, SlidersHorizontal } from './tallie/section-icons';
import { useTheme } from './tallie/theme-provider';
import { Button } from './ui/button';
import { SelectMenu } from './ui/select-menu';

type Context = { client: AdminClient; deny: () => void; revision: number };

export function usePreferences(userId: string) {
  const key = ['nestscout-admin-preferences', process.env.NEXT_PUBLIC_ADMIN_TARGET, userId].join(':');
  const [state, setState] = useState(() => {
    try {
      return { preferences: parsePreferences(localStorage.getItem(key)), saved: true };
    } catch {
      return { preferences: defaults, saved: false };
    }
  });
  function update(patch: Partial<Preferences>) {
    const preferences = { ...state.preferences, ...patch };
    try {
      localStorage.setItem(key, JSON.stringify(preferences));
      setState({ preferences, saved: true });
    } catch {
      setState({ preferences, saved: false });
    }
  }
  return { ...state, update };
}

function Row({ title, children }: { title: string; children: ReactNode }) {
  return <div className="ns-setting"><span>{title}</span>{children}</div>;
}

function Access({ client, deny, revision }: Context) {
  const load = useCallback(async (signal: AbortSignal) => {
    const { data, error, status } = await client.rpc('operator_access').abortSignal(signal);
    if (status === 401) throw new ReadError(true);
    if (status === 403 || error?.code === '42501') return null;
    if (error || !Array.isArray(data) || data.length > 1) throw new ReadError(false);
    const expires = data[0]?.expires_at;
    if (expires && !Number.isFinite(Date.parse(expires))) throw new ReadError(false);
    return expires ?? null;
  }, [client]);
  const state = useRead('access/' + revision, load, deny);
  return <p className="ns-hint" role="status">{!state ? 'Đang kiểm tra quyền điều phối…'
    : state.failed ? 'Chưa kiểm tra được quyền điều phối. Hãy thử tải lại.'
    : !state.value ? 'Tài khoản chưa có quyền điều phối.'
    : 'Hạn điều phối · ' + formatDate(state.value) + ' (giờ Việt Nam)'}</p>;
}

const pages = landingPages.map(value => ({ value, label: sections[value].title }));
const themes = { system: 'Hệ thống', light: 'Sáng', dark: 'Tối' };

export function DashboardSettings({ settings, ...context }: Context & { settings: ReturnType<typeof usePreferences> }) {
  const { preferences, saved, update } = settings;
  const { home, days, compact, workers, pins } = preferences;
  const { theme, setTheme } = useTheme();
  const [previous, setPrevious] = useState<Preferences>();
  const customized = home !== defaults.home || days !== defaults.days || compact || workers !== defaults.workers || pins.length > 0;
  function change(patch: Partial<Preferences>) {
    setPrevious(undefined);
    update(patch);
  }
  return <div className="ns-page" data-page="cai-dat">
    <div className="ns-heading">
      <div className="flex flex-col gap-1">
        <h1 className="admin-heading">Cài đặt</h1>
        <p className="text-muted-foreground" role="status">{saved ? 'Tùy chọn được tự động lưu trên trình duyệt này.' : 'Không lưu được trên trình duyệt. Tùy chọn chỉ áp dụng trong phiên này.'}</p>
      </div>
    </div>
    <div className="ns-preferences">
      <section className="ns-list ns-config">
        <h2 className="admin-section-title"><SlidersHorizontal aria-hidden />Không gian làm việc</h2>
        <Row title="Giao diện">
          <div className="ns-segments" role="group" aria-label="Giao diện">
            {(['system', 'light', 'dark'] as const).map(key => <Segment key={key} group="prefs-theme" active={theme === key} onClick={() => setTheme(key)}>{themes[key]}</Segment>)}
          </div>
        </Row>
        <Row title="Trang khởi động">
          <SelectMenu label="Trang khởi động" value={home} options={pages} onChange={value => change({ home: landingPages.find(key => key === value) ?? defaults.home })} />
        </Row>
        <Row title="Biểu đồ yêu cầu">
          <div className="ns-segments" role="group" aria-label="Kỳ mặc định của biểu đồ yêu cầu">
            {([7, 14, 30] as const).map(day => <Segment key={day} group="prefs-days" active={day === days} onClick={() => change({ days: day })}>{day} ngày</Segment>)}
          </div>
        </Row>
        <Row title="Bộ lọc trang Thợ">
          <SelectMenu label="Bộ lọc trang Thợ" value={workers} options={['active', 'revoked', 'all'].map(value => ({ value, label: value === 'all' ? 'Tất cả' : label(value) }))}
            onChange={value => change({ workers: value === 'all' || value === 'revoked' ? value : 'active' })} />
        </Row>
        <Row title="Khoảng cách hàng">
          <div className="ns-segments" role="group" aria-label="Khoảng cách hàng trong bảng">
            <Segment group="prefs-density" active={!compact} onClick={() => change({ compact: false })}>Tiêu chuẩn</Segment>
            <Segment group="prefs-density" active={compact} onClick={() => change({ compact: true })}>Gọn</Segment>
          </div>
        </Row>
      </section>
      <section className="ns-list ns-pins">
        <h2 className="admin-section-title"><OverviewIcon aria-hidden />Ghim lên Tổng quan</h2>
        <p className="ns-hint">Xem số mục và mở thẳng danh sách cần xử lý.</p>
        {queueKeys.map(key => {
          const { path, title } = queues[key];
          const active = pins.includes(key);
          return <div className="ns-setting" key={key}>
            <a href={'#' + path}>{title}<ArrowUpRight size={15} aria-hidden /></a>
            <button className="ns-pin" type="button" title={(active ? 'Bỏ ghim ' : 'Ghim ') + title} aria-pressed={active} aria-label={'Ghim ' + title}
              onClick={() => change({ pins: active ? pins.filter(pin => pin !== key) : [...pins, key] })}>
              <span className="ns-pin-art" aria-hidden><i /></span>
              <span className="ns-pin-label" key={String(active)}>{active ? 'Đã ghim' : 'Ghim'}</span>
            </button>
          </div>;
        })}
      </section>
      <section className="ns-list ns-security">
        <div><h2 className="admin-section-title"><ShieldCheck aria-hidden />Tài khoản và bảo mật</h2><Access {...context} /></div>
        <AccountSettings client={context.client} deny={context.deny} />
      </section>
    </div>
    <div className="ns-reset">
      {previous ? <><span role="status">Đã đặt lại tùy chọn và mục ghim.</span><Button variant="outline" onClick={() => change(previous)}>Hoàn tác</Button></>
        : <Button variant="ghost" disabled={!customized} onClick={() => { setPrevious(preferences); update(defaults); }}><RotateCcw size={15} aria-hidden />Đặt lại tùy chọn và mục ghim</Button>}
    </div>
  </div>;
}

function Shortcut({ source, client, deny, revision }: Context & { source: Queue }) {
  const loader = useCallback((signal: AbortSignal) => queueSize(client, source, signal), [client, source]);
  const state = useRead(source + '/' + revision, loader, deny);
  const { title, path } = queues[source];
  return <a className="admin-feedback" href={'#' + path}>
    <span>{title}</span>
    <strong>{state?.failed ? 'Lỗi tải' : state?.value === 'restricted' ? 'Giới hạn quyền' : state?.value === 'unavailable' ? 'Chưa khả dụng' : state?.value ?? '…'}</strong>
    <ArrowUpRight size={15} aria-hidden />
  </a>;
}

export function PinnedQueues({ pins, ...context }: Context & { pins: Queue[] }) {
  return <section className="ns-list ns-shortcuts" aria-label="Danh sách đã ghim">
    <a href="#cai-dat" className="ns-hint"><Pin size={15} aria-hidden />Đã ghim</a>
    {pins.map(source => <Shortcut key={source} source={source} {...context} />)}
  </section>;
}
