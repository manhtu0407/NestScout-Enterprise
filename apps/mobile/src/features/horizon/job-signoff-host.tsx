import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { useAccess } from '@/features/access';
import { readCustomerJobSignoffs, readCustomerSettlementStatus, signJobCompletion, signoffEvents, WorkflowError, type CustomerJobSignoff, type SignatureStrokes } from '@/features/shared';

import { SignatureSheet, type SignatureOutcome } from './signature-sheet';

export const signoffPollMs = 20_000;
export const signoffRetryCapMs = 160_000;

type OpenSheet = { jobId: string; summary: string; deadline: number; outcome: SignatureOutcome };

type Controller = { close: () => void; sign: (strokes: SignatureStrokes) => Promise<void> };

const toSheet = (item: CustomerJobSignoff): OpenSheet => ({
  jobId: item.job_id,
  summary: item.request_summary,
  deadline: Date.now() + Date.parse(item.expires_at) - Date.parse(item.server_now),
  outcome: item.state,
});

function watchSignoffs(userId: string, present: (sheet: OpenSheet | null) => void) {
  const abort = new AbortController();
  const dismissed = new Set<string>();
  let shown: OpenSheet | null = null;
  let requested: string | null = null;
  let outstanding = false;
  let unsupported = false;
  let leftApp = false;
  let latest = 0;
  let missed = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const show = (next: OpenSheet | null) => {
    shown = next;
    present(next);
  };
  const settle = (jobId: string, outcome: SignatureOutcome) => {
    if (shown?.jobId === jobId && shown.outcome !== outcome) show({ ...shown, outcome });
  };
  const choose = (windows: readonly CustomerJobSignoff[]) => {
    const tapped = requested === null ? undefined : windows.find(item => item.request_id === requested);
    requested = null;
    if (tapped && tapped.state !== 'signed' && shown?.jobId !== tapped.job_id) {
      dismissed.delete(tapped.job_id);
      show(toSheet(tapped));
      return;
    }
    if (shown) {
      const current = windows.find(item => item.job_id === shown?.jobId);
      if (current && current.state !== 'awaiting') settle(current.job_id, current.state);
      return;
    }
    const next = windows.find(item => item.state === 'awaiting' && !dismissed.has(item.job_id));
    if (next) show(toSheet(next));
  };
  const check = async () => {
    clearTimeout(timer);
    if (unsupported || abort.signal.aborted) return;
    const run = ++latest;
    const stale = () => abort.signal.aborted || run !== latest;
    let known = false;
    try {
      const settlements = await readCustomerSettlementStatus(userId, abort.signal).catch(() => null);
      if (stale()) return;
      if (settlements) outstanding = settlements.some(item => item.status !== 'closed');
      const windows = await readCustomerJobSignoffs(userId, abort.signal);
      if (stale()) return;
      if (windows === null) {
        unsupported = true;
        return;
      }
      choose(windows);
      known = settlements !== null;
    } catch {
      if (stale()) return;
    }
    missed = known ? 0 : missed + 1;
    if (leftApp || (known && !outstanding)) return;
    timer = setTimeout(check, outstanding ? signoffPollMs : Math.min(signoffPollMs * 2 ** (missed - 1), signoffRetryCapMs));
  };

  const appState = AppState.addEventListener('change', next => {
    if (next === 'background') {
      leftApp = true;
      clearTimeout(timer);
    } else if (next === 'active' && leftApp) {
      leftApp = false;
      dismissed.clear();
      void check();
    }
  });
  const stopListening = signoffEvents.subscribe(event => {
    if (event.type === 'open-requested') requested = event.requestId;
    void check();
  });
  void check();

  const controller: Controller = {
    close() {
      if (shown) dismissed.add(shown.jobId);
      show(null);
      void check();
    },
    async sign(strokes) {
      const jobId = shown?.jobId;
      if (!jobId) return;
      try {
        await signJobCompletion(userId, jobId, strokes, abort.signal);
        settle(jobId, 'signed');
      } catch (error) {
        if (error instanceof WorkflowError && error.failure === 'expired') {
          settle(jobId, 'expired');
          return;
        }
        const windows = await readCustomerJobSignoffs(userId, abort.signal).catch(() => null);
        const saved = windows?.find(item => item.job_id === jobId);
        if (!saved || saved.state === 'awaiting') throw error;
        settle(jobId, saved.state);
      }
    },
  };

  return {
    controller,
    stop() {
      abort.abort();
      clearTimeout(timer);
      appState.remove();
      stopListening();
    },
  };
}

function CustomerSignoff({ userId }: { userId: string }) {
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const controller = useRef<Controller | null>(null);

  useEffect(() => {
    const watcher = watchSignoffs(userId, setSheet);
    controller.current = watcher.controller;
    return () => {
      controller.current = null;
      watcher.stop();
    };
  }, [userId]);

  if (!sheet) return null;
  return (
    <SignatureSheet
      key={sheet.jobId}
      summary={sheet.summary}
      deadline={sheet.deadline}
      outcome={sheet.outcome}
      onSign={async strokes => { await controller.current?.sign(strokes); }}
      onClose={() => controller.current?.close()}
    />
  );
}

export function JobSignoffHost() {
  const { phase, identity, userId } = useAccess();
  if (phase !== 'client' || identity !== 'verified' || !userId) return null;
  return <CustomerSignoff key={userId} userId={userId} />;
}
