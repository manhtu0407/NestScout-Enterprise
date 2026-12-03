import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ReadError } from '@/lib/data';

type State<T> = { key: string; value?: T; failed?: boolean; at?: string };

export function useRead<T>(key: string, loader: (signal: AbortSignal) => Promise<T>, deny: () => void) {
  const [state, setState] = useState<State<T>>();
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort('timeout'), 15_000);
    loader(controller.signal).then(value => {
      if (!controller.signal.aborted) setState({ key, value, at: new Date().toISOString() });
    }).catch((error: unknown) => {
      if (controller.signal.aborted && controller.signal.reason !== 'timeout') return;
      if (error instanceof ReadError && error.denied) deny();
      setState({ key, failed: true });
    }).finally(() => clearTimeout(timeout));

    return () => { clearTimeout(timeout); controller.abort(); };
  }, [key, loader, deny]);
  return state?.key === key ? state : undefined;
}

export function LoadState({ failed, retry }: { failed?: boolean; retry: () => void }) {
  return failed ? (
    <div role="alert" className="admin-presence flex items-center justify-between gap-4 rounded-xl border bg-card p-4">
      <p>Không tải được dữ liệu.</p><Button onClick={retry} variant="outline">Thử lại</Button>
    </div>
  ) : (
    <div role="status" className="grid gap-3 rounded-xl border bg-card p-4">
      <p className="text-sm text-muted-foreground">Đang tải dữ liệu…</p>
      <div aria-hidden className="admin-skeleton h-8 w-full rounded-lg" />
    </div>
  );
}
