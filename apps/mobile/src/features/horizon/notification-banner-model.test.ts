import type { NotificationItem } from './content';
import { BannerLive, noticeFromItem, pullProgress, releaseOutcome, surfaceNotice } from './notification-banner-model';

const item = (id: string, unread = true): NotificationItem => ({ id, icon: 'bell', title: `Tiêu đề ${id}`, body: `Nội dung ${id}`, time: '1 phút trước', unread, today: true });

test('a new unread notification surfaces once as the newest banner keeping its kind, and a read one never does', () => {
  const seeded = surfaceNotice(null, [item('a')]);
  const next = surfaceNotice(seeded.seen, [{ ...item('c'), kind: 'work_approved' }, item('b'), item('a')]);
  expect(next.notice).toMatchObject({ id: 'c', title: 'Tiêu đề c', body: 'Nội dung c', time: 'Bây giờ', kind: 'work_approved' });
  expect(surfaceNotice(next.seen, [item('c'), item('b'), item('a')]).notice).toBeNull();
  expect(noticeFromItem(item('k'))).not.toHaveProperty('kind');
  expect(surfaceNotice(next.seen, [item('r', false)]).notice).toBeNull();
});

const base = { offset: 0, velocity: 0, height: 76, moved: true, expanded: false };

test('a gesture that barely moved is a tap, an upward flick or a slow drag past half the height dismisses, and a shorter one settles back', () => {
  expect(releaseOutcome({ ...base, moved: false })).toBe('open');
  expect(releaseOutcome({ ...base, offset: -8, velocity: -600 })).toBe('dismiss');
  expect(releaseOutcome({ ...base, offset: -45 })).toBe('dismiss');
  expect(releaseOutcome({ ...base, offset: -20 })).toBe('settle');
});

test('pulling down past half the pull distance or flicking down expands once, and a reversal does not expand', () => {
  expect(pullProgress(-20)).toBe(0);
  expect(pullProgress(28)).toBeCloseTo(0.5, 5);
  expect(pullProgress(500)).toBe(1);
  expect(releaseOutcome({ ...base, offset: 40 })).toBe('expand');
  expect(releaseOutcome({ ...base, offset: 4, velocity: 500 })).toBe('expand');
  expect(releaseOutcome({ ...base, offset: 10 })).toBe('settle');
  expect(releaseOutcome({ ...base, offset: 40, expanded: true })).toBe('settle');
  expect(releaseOutcome({ ...base, offset: -12, velocity: 500 })).toBe('settle');
});

test('the live gesture holder tracks the grab point and the drag offset', () => {
  const live = new BannerLive();
  live.grab(-10);
  expect(live.drag(25)).toBe(15);
  live.sync({ expanded: true });
  expect(live.expanded).toBe(true);
  expect(live.offset).toBe(15);
});
