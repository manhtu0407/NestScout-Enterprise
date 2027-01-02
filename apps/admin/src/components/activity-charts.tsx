import { useState } from 'react';
import type { JourneyRow, SupportRow } from '@/lib/data';
import { supportProgress } from '@/lib/chart-share';
import { serviceName } from '@/lib/quotes';
import { label, pageSize } from '@/lib/labels';
import type { QualityReview } from '@/lib/quality';
import { Segment } from './segment';
import { SegmentedGauge } from './segmented-gauge';

type Fact = [string, number];

function Facts({ entries }: { entries: Fact[] }) {
  return <dl>{entries.map(([title, count]) => <div key={title}><dt>{title}</dt><dd>{count}</dd></div>)}</dl>;
}

export function ActivityCharts({ support, journeys, page }: {
  support?: SupportRow[]; journeys?: JourneyRow[] | null; page: number;
}) {
  const [group, setGroup] = useState<'status' | 'stage' | 'service'>('status');
  const rows = (support ?? journeys ?? []).slice(0, pageSize);
  if (!rows.length) return null;
  const total = rows.length;
  const progress = support && supportProgress(rows);
  const done = progress?.done ?? rows.filter(row => row.status === 'completed').length;
  const groups = new Map<string, number>();
  for (const row of rows) {
    const key = group === 'status' ? label(row.status) : 'source' in row ? label(row.source)
      : group === 'service' ? serviceName(row.service_id)
      : row.job_id ? label(row.job_stage) : 'Chưa có công việc';
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return <div className="ns-worker-overview ns-activity">
    <section className="ns-chart">
      <div className="ns-chart-head">
        <h2 className="admin-section-title">{support ? 'Tình hình hỗ trợ' : 'Tiến độ dịch vụ'}</h2>
        <span className="ns-hint">Trang {page + 1}</span>
      </div>
      <div className="ns-worker-summary">
        <SegmentedGauge share={progress ? progress.share : done / total} caption={support ? 'Đã xử lý' : 'Hoàn tất'} />
        <Facts entries={progress ? [
          ['Đang xử lý', progress.pending], ['Đã xử lý', done], ['Chưa rõ trạng thái', progress.unknown],
        ] : [
          ['Đơn trên trang', total], ['Hoàn tất', done], ['Đã hủy', rows.filter(row => row.status === 'cancelled').length],
        ]} />
      </div>
    </section>
    <section className="ns-chart">
      <div className="ns-chart-head">
        <h2 className="admin-section-title">{support ? 'Phân bố hồ sơ' : 'Phân bố đơn'}</h2>
        <div className="ns-segments" role="group" aria-label="Phân nhóm trên trang">
          <Segment group="activity" active={group === 'status'} onClick={() => setGroup('status')}>Trạng thái</Segment>
          <Segment group="activity" active={group === 'stage'} onClick={() => setGroup('stage')}>{support ? 'Loại' : 'Công việc'}</Segment>
          {!support && <Segment group="activity" active={group === 'service'} onClick={() => setGroup('service')}>Dịch vụ</Segment>}
        </div>
      </div>
      <ul className="ns-ranks" key={group}>
        {[...groups].sort((a,b) => b[1] - a[1]).map(([title, count]) => <li key={title}>
          <span title={title}>{title}</span>
          <i aria-hidden><i style={{ width: count * 100 / total + '%' }} /></i>
          <b>{count}</b><small>{Math.round(count * 100 / total)}%</small>
        </li>)}
      </ul>
    </section>
  </div>;
}

export function QualityChart({ review }: { review: QualityReview }) {
  const [worker, setWorker] = useState(true);
  const [selected, setSelected] = useState<string>();
  const months = [...review.months].sort((a,b) => a.month.localeCompare(b.month));
  if (!months.length) return null;
  const points = months.map(m => ({
    month: m.month.split('-').reverse().join('/'),
    late: worker ? m.worker_late_withdrawals : m.customer_late_cancels,
    absent: worker ? m.worker_no_shows : m.customer_no_shows,
  }));
  const current = points.find(point => point.month === selected);
  const max = Math.max(1, ...points.flatMap(p => [p.late, p.absent]));
  const lateLabel = worker ? 'Rút việc sát giờ' : 'Hủy sát giờ';
  return <section className="ns-chart ns-history">
    <div className="ns-chart-head">
      <h3 className="admin-section-title">Hủy và vắng mặt theo tháng</h3>
      <div className="ns-segments" role="group" aria-label="Xem theo đối tượng">
        <Segment group="quality" active={worker} onClick={() => setWorker(true)}>Thợ</Segment>
        <Segment group="quality" active={!worker} onClick={() => setWorker(false)}>Khách hàng</Segment>
      </div>
    </div>
    <div className="ns-legend" aria-live="polite">
      <span>{lateLabel}{current && ' · ' + current.late}</span>
      <span>Vắng mặt{current && ' · ' + current.absent}</span>
      {current && <strong>{current.month}</strong>}
    </div>
    {max === 1 && points.every(p => !p.late && !p.absent) && <p className="ns-hint">Không có lượt hủy hoặc vắng mặt trong các tháng này.</p>}
    <div className="ns-columns" key={String(worker)}>
      {points.map(({ month, late, absent }, index) => <button type="button" key={month} aria-pressed={month === selected}
        onClick={() => setSelected(month === selected ? undefined : month)}
        aria-label={month + ' · ' + lateLabel + ' ' + late + ' · Vắng mặt ' + absent}>
        <div>{[late, absent].map((n, i) => <i key={i} style={{height: n * 100 / max + '%', animationDelay: Math.min(8,index) * 35 + 'ms'}}><b>{n || (selected === month ? 0 : null)}</b></i>)}</div>
        <span title={month}>{month.slice(0, 3)}<span className="ns-century">{month.slice(3, 5)}</span>{month.slice(5)}</span>
      </button>)}
    </div>
  </section>;
}
