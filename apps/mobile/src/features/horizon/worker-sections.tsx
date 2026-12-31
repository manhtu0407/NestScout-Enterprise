import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Text } from 'react-native';

import { useAccess } from '@/features/access';
import { PressScale, readPayoutQrSource } from '@/features/shared';

import { NotificationsScreen } from './notifications-screen';
import { SupportCard, SupportEmpty, SupportRow, SupportSection, SupportShell, supportStyles } from './support-shell';
import { useFinanceCapability } from './use-finance-capability';
import { useRevisit } from './use-revisit';
import { useWorkerData } from './use-worker-data';
import { toEarningsView } from './worker-earnings';
import { WorkerEarningsScreen } from './worker-earnings-screen';
import { workerJobStageForSidebarId, type WorkerJobStage } from './worker-jobs';
import { WorkerJobsScreen } from './worker-jobs-screen';
import { jobChangesApiFor } from './job-changes-api';
import { toWorkerPayoutView } from './worker-payout';
import { useWorkerSettlements } from './worker-settlements';
import { workerJobPrompt } from './kael-handoff';
import { WorkerKaelScreen } from './worker-kael-screen';
import { workerProfileTabForSidebarId } from './worker-profile';
import { WorkerProfileScreen } from './worker-profile-screen';
import { toWorkerJobs, toWorkerNotificationItems, toWorkerProfileView } from './worker-views';

const workerKaelSectionId = 'worker-kael';

export function isWorkerSection(id: string | undefined): id is string {
  return id !== undefined && (workerJobStageForSidebarId(id) !== null || workerProfileTabForSidebarId(id) !== null || id === 'worker-earnings' || id === 'worker-payout' || id === 'worker-notifications' || id === workerKaelSectionId);
}

type Props = { id: string; focus?: string; onBack: () => void; onNavigate?: (id: string) => void; onAskKael?: (prompt: string) => void };

function StateShell({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  return <SupportShell title={title} onBack={onBack}>{children}</SupportShell>;
}

export function WorkerSection({ id, focus, onBack, onNavigate, onAskKael }: Props) {
  const localize = useLocalizedCopy();
  const access = useAccess();
  const userId = access.phase === 'worker' && access.identity === 'verified' ? access.userId : null;
  const worker = useWorkerData(userId);
  const [now, setNow] = useState(() => new Date());
  const stage = workerJobStageForSidebarId(id);
  useRevisit(() => { setNow(new Date()); worker.refresh(); }, stage !== null);
  const { data } = worker;
  const jobs = useMemo(() => toWorkerJobs(data.snapshot, data.cards, new Date()), [data.snapshot, data.cards]);
  const [place, setPlace] = useState<{ owner: string | null; id: string; stage: WorkerJobStage; notice: string | null } | null>(null);
  const kept = place?.owner === userId && place.id === id ? place : null;
  const profileTab = workerProfileTabForSidebarId(id);
  const profile = useMemo(() => toWorkerProfileView(data.profile, now), [data.profile, now]);
  const earningsMode = id === 'worker-earnings' ? 'overview' : id === 'worker-payout' ? 'payout' : null;
  const finance = useFinanceCapability(earningsMode !== null || stage !== null ? userId : null, 'worker');
  const earnings = useMemo(() => toEarningsView(data.earnings, now), [data.earnings, now]);
  const payout = useMemo(() => toWorkerPayoutView(data.payout), [data.payout]);
  const loadQr = useCallback((path: string, version: string, signal: AbortSignal) => readPayoutQrSource(userId ?? '', path, version, signal), [userId]);
  const settlements = useWorkerSettlements(userId, earningsMode !== null);
  const notices = id === 'worker-notifications';
  const notificationItems = useMemo(() => toWorkerNotificationItems(data.notifications, now), [data.notifications, now]);
  const title = notices ? localize('Thông báo', "Notifications") : earningsMode === 'payout' ? localize('Rút tiền', "Withdraw funds") : earningsMode !== null ? localize('Thu nhập', "Earnings") : profileTab === null ? localize('Công việc', "Jobs") : localize('Hồ sơ nghề', "Professional profile");

  if (userId !== null && id === workerKaelSectionId && onAskKael) return <WorkerKaelScreen onBack={onBack} onAsk={onAskKael} />;
  if (userId === null || (stage === null && profileTab === null && earningsMode === null && !notices)) {
    return <StateShell title={title} onBack={onBack}>
      <SupportEmpty art="worker" title={localize("Chỉ dành cho Thợ", "For professionals only")} body={localize("Cần tài khoản Thợ để xem mục này.", "Use a professional account to view this.")} />
    </StateShell>;
  }

  const unavailable = data.unavailable ?? [];
  const pending = data.pending ?? [];
  const snapshotUnavailable = unavailable.includes('snapshot') || pending.includes('snapshot');
  const cardsUnavailable = unavailable.includes('cards') || pending.includes('cards');
  if (worker.loaded && stage !== null && (snapshotUnavailable || cardsUnavailable)) {
    const failed = unavailable.includes('snapshot') || unavailable.includes('cards');
    const isInvitationTab = stage === 'offer' || stage === 'holding';
    const previews = snapshotUnavailable
      ? cardsUnavailable ? [] : data.cards.filter(card => stage !== 'holding' && card.kind === (isInvitationTab ? 'offer' : 'job'))
        .map(card => ({ id: card.ref_id, title: card.title || card.description }))
      : jobs.filter(job => job.stage === stage).map(job => ({ id: job.id, title: job.title }));
    return <StateShell title={title} onBack={onBack}>
      <SupportEmpty art={failed ? 'offline' : 'loading'}
        title={data.snapshotChanged ? localize('Dữ liệu vừa thay đổi', "The information has changed") : failed ? localize('Không tải được dữ liệu', "Could not load data") : localize('Đang tải', "Loading")}
        body={failed ? localize('Tải lại để xem trạng thái mới nhất.', "Reload to see the latest status.") : localize('Đang kiểm tra trạng thái công việc.', "Checking job status.")}
      />
      {previews.length > 0 ? <SupportSection title={localize("Tóm tắt công việc", "Job summary")}>
        <SupportCard>{previews.map(preview => <SupportRow key={preview.id} icon="briefcase" title={preview.title} />)}</SupportCard>
      </SupportSection> : null}
      {failed ? <PressScale accessibilityRole="button" accessibilityLabel={localize("Tải lại", "Reload")} onPress={worker.refresh} style={supportStyles.primary}>
        <Text style={supportStyles.primaryLabel}>{localize("Tải lại", "Reload")}</Text>
      </PressScale> : null}
    </StateShell>;
  }

  const waitingSource = profileTab !== null ? pending.includes('profile') && data.profile === null
      : earningsMode === 'overview' ? pending.includes('earnings')
        : notices ? pending.includes('notifications') && data.notificationsLoaded !== true : false;
  const missingSource = profileTab !== null ? unavailable.includes('profile')
      : earningsMode === 'overview' ? unavailable.includes('earnings')
        : notices ? unavailable.includes('notifications') : false;

  if ((worker.status === 'error' && !worker.loaded) || (worker.loaded && missingSource)) {
    return <StateShell title={title} onBack={onBack}>
      <SupportEmpty art="offline" title={localize("Không tải được dữ liệu", "Could not load data")} body={localize("Kiểm tra kết nối rồi thử lại.", "Check your connection and try again.")} />
      <PressScale accessibilityRole="button" accessibilityLabel={localize("Tải lại", "Reload")} onPress={worker.refresh} style={supportStyles.primary}>
        <Text style={supportStyles.primaryLabel}>{localize("Tải lại", "Reload")}</Text>
      </PressScale>
    </StateShell>;
  }

  if (!worker.loaded || waitingSource) {
    return <StateShell title={title} onBack={onBack}>
      <SupportEmpty art="loading" title={localize("Đang tải", "Loading")} body={localize("Vui lòng chờ trong giây lát.", "Please wait a moment.")} />
    </StateShell>;
  }


  if (notices) return <NotificationsScreen items={notificationItems} onBack={onBack} onMarkRead={worker.markRead} onOpenTarget={onNavigate} />;
  if (earningsMode !== null) return <WorkerEarningsScreen key={earningsMode} initialMode={earningsMode} financeUserId={finance === 'enabled' ? userId : undefined} financeFailed={finance === 'failed'} earnings={earnings} payout={payout} payoutUnavailable={data.payoutUnavailable === true && data.payoutLoaded !== true} payoutDenied={data.payoutDenied} qualificationStatus={data.qualification?.status} onOpenProfile={onNavigate ? () => onNavigate('worker-profile') : undefined} payoutLoading={(pending.includes('payout') && data.payoutLoaded !== true) || (data.payoutDenied === true && data.qualification === null && pending.includes('qualification'))} settlements={earningsMode === 'payout' ? settlements : undefined} performPayout={worker.performPayout} loadQr={loadQr} onBack={onBack} />;
  if (profileTab !== null) return <WorkerProfileScreen key={profileTab} initialTab={profileTab} userId={userId ?? undefined} profile={profile} qualification={data.qualification} fallbackName="" perform={worker.performProfile} onBack={onBack} />;
  if (stage === null) return null;
  const target = jobs.find(job => job.id === focus);
  const selected = target?.stage ?? stage;
  return <WorkerJobsScreen key={`${userId}:${selected}`} initialStage={target ? selected : kept?.stage ?? selected} initialNotice={kept?.notice} onPlace={(next, notice) => setPlace({ owner: userId, id, stage: next, notice })} jobs={target ? [target, ...jobs.filter(job => job !== target)] : jobs} perform={worker.perform} onRefresh={worker.refresh} financeEnabled={finance === 'enabled'} jobChanges={{ userId, api: jobChangesApiFor(userId) }} onBack={onBack} onAskKael={onAskKael ? job => onAskKael(workerJobPrompt(job)) : undefined} onOpenPayout={onNavigate ? () => onNavigate('worker-payout') : undefined} />;
}
