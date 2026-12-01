import { signoffEvents } from '@/features/shared';

import type { NotificationItem } from './content';

export function openSignatureFrom(notice: Pick<NotificationItem, 'kind' | 'requestId'>): void {
  if (notice.kind === 'signature_requested' && notice.requestId) signoffEvents.emit({ type: 'open-requested', requestId: notice.requestId });
}
