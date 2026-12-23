import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

export function StatusTag({ alert = false, children }: { alert?: boolean; children: ReactNode }) {
  return <span className={cn('inline-flex h-6 shrink-0 items-center rounded-full px-2 text-xs font-semibold tabular-nums whitespace-nowrap',
    alert ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground')}>{children}</span>;
}
