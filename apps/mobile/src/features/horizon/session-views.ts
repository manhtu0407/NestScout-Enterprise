import type { KaelSession } from '@/features/shared';
import type { Language } from '@/lib/preferences';

import type { RecentSession } from './recent-session';
import { relativeTimeLabel } from './request-views';

export const untitledSession = 'Cuộc trò chuyện mới';

export function toSessionRows(sessions: readonly KaelSession[], now: Date, language: Language = 'vi'): RecentSession[] {
  return sessions.map(session => ({
    id: session.id,
    title: session.title || (language === 'en' ? 'New conversation' : untitledSession),
    preview: session.preview,
    timeLabel: relativeTimeLabel(session.updatedAt, now, language),
    phase: null,
    pinned: session.pinned,
  }));
}
