import { Segment } from './segment';
import { SegmentedGauge } from './segmented-gauge';
import { useState } from 'react';
import { BriefcaseBusiness, Eye, UsersRound } from '@/components/tallie/section-icons';
import type { WorkerRow } from '@/lib/data';
import { pageSize } from '@/lib/labels';
import { workerGroups } from '@/lib/worker-groups';

export function WorkerOverview({ workers, page }: { workers: WorkerRow[]; page: number }) {
  const [area, setArea] = useState(false);
  const rows = workers.slice(0, pageSize);
  if (!rows.length) return null;
  const groups = workerGroups(rows, area ? 'area' : 'trade');
  const available = rows.filter(worker => worker.accepting_jobs === true).length;
  const listed = rows.filter(worker => worker.listed === true).length;
  const facts = [
    { title: 'Hồ sơ trên trang', count: rows.length, icon: UsersRound },
    { title: 'Đang hiển thị', count: listed, icon: Eye },
    { title: 'Bật nhận việc', count: available, icon: BriefcaseBusiness },
  ];
  return <div className="ns-worker-overview">
    <section className="ns-chart" aria-label="Tình trạng hồ sơ">
      <div className="ns-chart-head">
        <h2 className="admin-section-title">Tình trạng hồ sơ</h2>
        <span className="ns-hint">Trang {page + 1}</span>
      </div>
      <div className="ns-worker-summary">
        <SegmentedGauge share={available / rows.length} caption="Bật nhận việc" />
        <dl>{facts.map(({ title, count, icon: Icon }) => <div key={title}>
          <dt><Icon size={18} aria-hidden />{title}</dt><dd>{count}</dd>
        </div>)}</dl>
      </div>
    </section>
    <section className="ns-chart" aria-label="Phân bố thợ trên trang">
      <div className="ns-chart-head">
        <h2 className="admin-section-title">Phân bố thợ</h2>
        <div role="group" aria-label="Phân nhóm thợ" className="ns-segments">
          <Segment group="worker-overview0" active={!area} onClick={() => setArea(false)}>Nghề</Segment>
          <Segment group="worker-overview0" active={area} onClick={() => setArea(true)}>Khu vực</Segment>
        </div>
      </div>
      <ul className="ns-ranks" aria-live="polite" key={String(area)}>
        {groups.map(([title, count]) => <li key={title}>
          <span title={title}>{title}</span>
          <i aria-hidden><i style={{ width: count * 100 / rows.length + '%' }} /></i>
          <b>{count}</b><small>{Math.round(count * 100 / rows.length)}%</small>
        </li>)}
      </ul>
    </section>
  </div>;
}
