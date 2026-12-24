import type { NotificationKind } from '@/features/shared';

import type { NotificationArt } from './notification-art';

export type GlyphTone = 'info' | 'success' | 'attention' | 'critical' | 'delight';
export type GlyphMotionName = 'slide' | 'drop' | 'rise' | 'tap' | 'settle' | 'pop' | 'shake' | 'spin' | 'unwind';
export type GlyphSpringName = 'calm' | 'lively' | 'wobble';
export type GlyphHaptic = 'light' | 'success' | 'warning';

export type NotificationLook = Readonly<{ art: NotificationArt; tone: GlyphTone; motion: GlyphMotionName }>;
export type GlyphMotion = Readonly<{ x?: number; y?: number; turn?: number; scale?: number; spring: GlyphSpringName; ring?: number }>;

export const glyphMotions: Readonly<Record<GlyphMotionName, GlyphMotion>> = {
  slide: { x: -26, spring: 'calm' },
  drop: { y: -26, spring: 'lively', ring: 150 },
  rise: { y: 26, spring: 'calm' },
  tap: { turn: -16, spring: 'wobble' },
  settle: { scale: 0.9, spring: 'calm' },
  pop: { scale: 0.8, spring: 'lively', ring: 0 },
  shake: { x: -7, spring: 'wobble', ring: 0 },
  spin: { turn: -24, spring: 'lively' },
  unwind: { turn: 24, spring: 'lively' },
};

export const hapticForTone: Readonly<Record<GlyphTone, GlyphHaptic>> = {
  info: 'light',
  delight: 'light',
  success: 'success',
  attention: 'warning',
  critical: 'warning',
};

const look = (art: NotificationArt, tone: GlyphTone, motion: GlyphMotionName): NotificationLook => ({ art, tone, motion });

const looks: Readonly<Record<NotificationKind, NotificationLook>> = {
  quote_received: look('quote', 'info', 'rise'),
  job_assigned: look('assigned', 'success', 'pop'),
  job_progress: look('working', 'info', 'spin'),
  job_en_route: look('enRoute', 'info', 'slide'),
  job_arrived: look('arrived', 'info', 'drop'),
  job_working: look('working', 'info', 'tap'),
  job_paused: look('paused', 'attention', 'settle'),
  work_submitted: look('submitted', 'info', 'pop'),
  job_completed: look('completed', 'success', 'pop'),
  signature_requested: look('signature', 'attention', 'tap'),
  scope_proposed: look('scope', 'info', 'rise'),
  dispatch_exhausted: look('waiting', 'attention', 'spin'),
  job_released: look('released', 'attention', 'unwind'),
  escalation_received: look('alert', 'critical', 'shake'),
  escalation_resolved: look('completed', 'success', 'pop'),
  job_offered: look('offered', 'info', 'pop'),
  work_approved: look('completed', 'success', 'pop'),
  revision_requested: look('revision', 'attention', 'unwind'),
  work_disputed: look('alert', 'critical', 'shake'),
  scope_approved: look('completed', 'success', 'pop'),
  scope_rejected: look('rejected', 'attention', 'shake'),
  resume_agreed: look('resumed', 'success', 'pop'),
  review_received: look('review', 'delight', 'pop'),
  job_auto_accepted: look('completed', 'info', 'pop'),
  job_withdrawn: look('released', 'attention', 'unwind'),
  job_escalated: look('alert', 'critical', 'shake'),
  debt_notice: look('debt', 'attention', 'shake'),
  conduct_notice: look('alert', 'attention', 'shake'),
  refund_update: look('refund', 'success', 'pop'),
  change_requested: look('schedule', 'info', 'slide'),
  change_decided: look('schedule', 'info', 'settle'),
};

const fallback = look('hello', 'info', 'settle');

const refinements: Readonly<Partial<Record<NotificationKind, readonly (readonly [string, NotificationLook])[]>>> = {
  job_progress: [
    ['có thợ đang trên đường tới.', looks.job_en_route],
    ['có thợ đã đến nơi.', looks.job_arrived],
    ['đang được thực hiện.', looks.job_working],
    ['đang tạm dừng.', looks.job_paused],
  ],
  change_decided: [
    ['đã được bên kia đồng ý đề nghị thay đổi.', look('scheduleAgreed', 'success', 'pop')],
    ['đã bị bên kia từ chối đề nghị thay đổi.', look('scheduleDeclined', 'attention', 'shake')],
  ],
};

export function lookFor(kind: NotificationKind | undefined, body: string): NotificationLook {
  if (kind === undefined) return fallback;
  const refined = refinements[kind]?.find(([ending]) => body.endsWith(ending));
  return refined === undefined ? looks[kind] : refined[1];
}
