import { Segment } from './segment';
import { SegmentedGauge } from './segmented-gauge';
import { useCallback, useState } from 'react';
import type { AdminClient } from '@/lib/client';
import type { SupportRow } from '@/lib/data';
import { chartLimit, type dailyRequests, dayCenter, loadDailyRequests, trendPath } from '@/lib/daily-requests';
import { label, pageSize } from '@/lib/labels';
import { LoadState, useRead } from './read-state';

const decimal = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });

export function RequestChart({ initialDays, client, revision, deny, reload }: {
  initialDays: number; client: AdminClient; revision: number; deny: () => void; reload: () => void;
}) {
  const [days, setDays] = useState(initialDays);
  const loader = useCallback((signal: AbortSignal) => loadDailyRequests(client, signal), [client]);
  const state = useRead('chart/' + revision, loader, deny);
  return <section className="ns-chart ns-trend" aria-labelledby="request-chart">
    <div className="ns-chart-head">
      <h2 id="request-chart" className="admin-section-title">Yêu cầu dịch vụ</h2>
      <div className="ns-segments" role="group" aria-label="Khoảng thời gian">
        {[7, 14, 30].map(period => <Segment group="overview-charts0" key={period} active={days === period} onClick={() => setDays(period)}>{period} ngày</Segment>)}
      </div>
    </div>
    <p className="ns-hint">Theo ngày tạo · Giờ Việt Nam</p>
    {state?.value
      ? <Plot days={days} points={state.value} />
      : <LoadState failed={state?.failed} retry={reload} />}
  </section>;
}

function Plot({ points, days }: { days: number; points: ReturnType<typeof dailyRequests> }) {
  const [hover, setHover] = useState<{ days: number; index: number } | null>(null);
  const active = hover?.days === days ? hover.index : null;
  const setActive = (index: number | null) => setHover(index === null ? null : { days, index });
  const visible = points.slice(-days);
  const peak = Math.max(...visible.map(p => Math.max(p.count ?? 0, p.average ?? 0)));
  const extent = Math.max(1, ...points.map(p => p.average ?? 0));
  const width = points.length * 100 / days + '%';
  const start = points.length - days;
  const ticks = peak <= 3 ? 3 : 4;
  const step = Math.max(1, Math.ceil(peak / ticks));
  const ceiling = step * ticks;
  const x = (i: number) => dayCenter(i - start, days);
  const y = (value: number) => 100 - value * 100 / ceiling;
  const path = trendPath(points.map(p => p.average === null ? null : 100 - p.average * 100 / extent));
  const total = visible.reduce((sum, p) => sum + (p.count ?? 0), 0);
  const point = active === null ? null : points[active];
  const incomplete = visible.some(p => p.average === null);
  const description = (p: typeof points[number]) => p.count === null ? 'Thiếu dữ liệu' : p.count + ' yêu cầu';
  return <>
    <div className="ns-plot" onPointerLeave={event => { if (event.pointerType === 'mouse') setActive(null); }} onBlur={() => setActive(null)}>
      {Array.from({ length: ticks + 1 }, (_, i) => ticks - i).map(tick => <div key={tick} className="ns-gridline" style={{ top: (ticks - tick) * 100 / ticks + '%' }}><span>{tick * step}</span></div>)}
      <div className="ns-window">
        <div className="ns-series" style={{ width }}>
          {points.map((p, i) => <button disabled={i < start} aria-hidden={i < start} key={p.date} className="ns-day" aria-label={p.date + ', ' + description(p) + (p.average === null ? '' : ', trung bình 3 ngày ' + decimal.format(p.average))}
            data-active={active === i} data-missing={p.count === null}
            onPointerMove={event => { if (i >= start && active !== i && event.pointerType === 'mouse') setActive(i); }} onFocus={() => setActive(i)} onClick={() => setActive(i)}
            onKeyDown={event => {
              if (event.key === 'Escape') setActive(null);
              if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                event.preventDefault();
                const next = event.key === 'ArrowRight' ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
                if (next instanceof HTMLButtonElement) next.focus();
              }
            }}>
            <i style={{ height: (p.count ?? 0) * 100 / ceiling + '%', animationDelay: i * 12 + 'ms' }} />
          </button>)}
        </div>
      </div>
      <div className="ns-line" style={{ clipPath: 'inset(-6px -6px -6px calc(' + (50 / days) + '% - 1px))' }}>
        <svg style={{ width, height: extent * 100 / ceiling + '%' }} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path d={path} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
      </div>
      <div className="ns-axis" aria-hidden="true" key={days}>
        {visible.map((p, i) => (days - 1 - i) % Math.ceil(days / 7) === 0 &&
          <span key={p.date} style={{ left: dayCenter(i, days) + '%' }}>{p.date}</span>)}
      </div>
      {points.map((p, i) => p.average !== null && (i === active || i === points.length - 1) &&
        <i className="ns-marker" key={i} style={{ left: x(i) + '%', top: y(p.average) + '%' }} />)}
      {point && active !== null && <div className="ns-tip" style={active - start < days / 2 ? { left: x(active) + 3 + '%' } : { right: 103 - x(active) + '%' }}>
        <strong>Ngày {point.date}</strong>
        <span>{description(point)}</span>
        <span>TB 3 ngày <b>{point.average === null ? '—' : decimal.format(point.average)}</b></span>
      </div>}
    </div>
    <div className="ns-key"><span>{incomplete ? 'Yêu cầu mới' : total + ' yêu cầu mới'}</span><span>Trung bình 3 ngày</span></div>
    {incomplete && <p className="ns-hint">Chỉ tính ngày có đủ dữ liệu trong {chartLimit} yêu cầu gần nhất.</p>}
  </>;
}

export function SupportChart({ rows, sources }: { rows: SupportRow[]; sources: string[] }) {
  const [byStatus, setByStatus] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  const keys = rows.slice(0, pageSize).map(row => byStatus ? row.status : row.source);
  const groups = [...new Set(byStatus ? keys : [...sources, ...keys])].map(key => {
    const count = keys.filter(value => value === key).length;
    return { title: key ? label(key) : 'Chưa có trạng thái', count, share: keys.length ? count / keys.length : 0 };
  });
  const current = selected ?? groups.findIndex(group => group.count > 0);
  const chosen = groups[current];
  return <section className="ns-chart ns-distribution" aria-labelledby="support-chart">
    <div className="ns-chart-head">
      <h2 id="support-chart" className="admin-section-title">Phân bố hỗ trợ</h2>
      <div className="ns-segments" role="group" aria-label="Phân nhóm hỗ trợ">
        {[false,true].map(status => <Segment group="overview-charts1" key={String(status)} active={byStatus === status} onClick={() => { setByStatus(status); setSelected(null); }}>{status ? 'Trạng thái' : 'Loại'}</Segment>)}
      </div>
    </div>
    <p className="ns-hint">Dựa trên danh sách gần đây</p>
    <SegmentedGauge share={chosen?.share} caption={chosen ? chosen.count + ' / ' + keys.length + ' hồ sơ' : 'Chưa có hồ sơ'} />
    <div className="ns-breakdown" key={String(byStatus)}>
      {groups.map(({ title, count, share }, index) => <button key={index} aria-pressed={index === current} onClick={() => setSelected(index)}>
        <span>{title}</span><i aria-hidden><i style={{ width: share * 100 + '%' }} /></i><b>{count}</b>
      </button>)}
    </div>
  </section>;
}
