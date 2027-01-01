import { useLocalizedCopy, usePreferences } from '@/lib/preferences-provider';
import { useMemo, useState, type ReactNode } from 'react';
import { Text } from 'react-native';
import { useFinanceCapability } from './use-finance-capability';

import { formatNational, toNationalDigits, useAccess } from '@/features/access';
import { useTrailActions } from '@/features/onboarding';
import { PressScale, decideSubmission, setPreferredVisit, acceptedImageTypes, cancelAccountDeletion, exportPersonalData, forgetMyLocations, readDeletionRequest, readReviewReactions, toggleReviewReaction, requestAccountDeletion, submitSupportRequest, type CustomerSettings, type ReviewReactionId } from '@/features/shared';

import { navigationTitle, type UserProfile } from './content';
import { HelpScreen } from './help-screen';
import { jobChangesApiFor } from './job-changes-api';
import { setDevicePush, useDevicePreference } from './device-push';
import { useAiConsent } from './use-ai-consent';
import { useRevisit } from './use-revisit';
import { NotificationsScreen } from './notifications-screen';
import { ProfileEditScreen } from './profile-edit-screen';
import { QuotesScreen } from './quotes-screen';
import { toNotificationItems, toQuoteItems, toRequestViews, toSavedWorkers } from './request-views';
import { RequestsScreen } from './requests-screen';
import { SavedWorkersScreen } from './saved-workers-screen';
import { SecurityScreen } from './security-screen';
import { SettingsScreen, defaultSettings } from './settings-screen';
import { SupportCard, SupportEmpty, SupportRow, SupportShell, supportStyles } from './support-shell';
import { useRequestPreview } from './request-preview';
import { requestSummaries } from './customer-cache';
import { useCustomerData } from './use-customer-data';
import { helpPrompt, quotePrompt, requestPrompt, savedWorkerPrompt } from './kael-handoff';
import { trailRoleOf } from './trail-host';
import { retryMessage } from './dispatch-copy';

export const customerSectionIds = ['requests', 'quotes', 'saved', 'notifications', 'help', 'settings', 'personal-info', 'security'] as const;

export type CustomerSectionId = (typeof customerSectionIds)[number];

export function isCustomerSection(id: string | undefined): id is CustomerSectionId {
  return customerSectionIds.some(section => section === id);
}

type Props = { id: CustomerSectionId; focusId?: string; onBack: () => void; onNavigate: (id: CustomerSectionId, focusId?: string) => void; onOpenTarget?: (target: string) => void; onAskKael?: (prompt: string, options?: { fresh?: boolean }) => void };

function StateShell({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  return <SupportShell title={title} onBack={onBack}>{children}</SupportShell>;
}

export function CustomerSection({ id, focusId, onBack, onNavigate, onOpenTarget, onAskKael }: Props) {
  const localize = useLocalizedCopy();
  const { language } = usePreferences();
  const access = useAccess();
  const trail = useTrailActions();
  const userId = access.identity === 'verified' ? access.userId : null;
  const finance = useFinanceCapability(id === 'requests' || id === 'settings' ? userId : null, 'customer');
  const customer = useCustomerData(userId, id === 'personal-info' || id === 'security' ? 'settings' : id);
  const preview = useRequestPreview(id === 'requests' && (!customer.loaded || customer.data.requestDetailsPending) ? userId : null, language);
  const reviewReactions = useMemo(() => userId === null ? undefined : {
    load: (reviewIds: readonly string[], signal: AbortSignal) => readReviewReactions(userId, reviewIds, signal),
    toggle: (reviewId: string, reaction: ReviewReactionId, signal: AbortSignal) => toggleReviewReaction(userId, reviewId, reaction, signal),
  }, [userId]);
  const aiConsent = useAiConsent(userId);
  const compliance = useMemo(() => userId === null ? null : {
    accountDeletion: {
      read: () => readDeletionRequest(userId, new AbortController().signal),
      request: () => requestAccountDeletion(userId, new AbortController().signal),
      cancel: () => cancelAccountDeletion(userId, new AbortController().signal),
    },
  }, [userId]);
  const forgetLocations = useMemo(() => userId === null ? undefined : () => forgetMyLocations(userId, new AbortController().signal), [userId]);
  const dataExport = useMemo(() => userId === null ? undefined : () => exportPersonalData(userId, new AbortController().signal), [userId]);
  const jobChanges = useMemo(() => userId === null ? undefined : { userId, api: jobChangesApiFor(userId) }, [userId]);
  const [now, setNow] = useState(() => new Date());
  useRevisit(() => { setNow(new Date()); customer.refresh(); }, id === 'requests' || id === 'quotes');
  const { data } = customer;
  const title = navigationTitle(id, language);

  const profile: UserProfile = useMemo(() => ({
    name: data.profile?.display_name ?? '',
    phone: data.phone ? `+84 ${formatNational(toNationalDigits(data.phone))}` : '',
    email: data.profile?.email ?? '',
    address: data.profile?.address ?? '',
    bio: data.profile?.bio ?? '',
    contactPhone: data.profile?.contact_phone ?? '',
    avatarUri: data.avatar?.uri,
    avatarHeaders: data.avatar?.headers,
  }), [data.profile, data.phone, data.avatar]);

  const device = useDevicePreference(id === 'settings' ? userId : null);
  const currentSettings = useMemo(() => ({ ...(data.settings ?? defaultSettings), push: device.enabled && (data.settings?.push ?? true) }), [data.settings, device.enabled]);
  const changeSettings = async (next: CustomerSettings) => {
    if (userId !== null && next.push !== currentSettings.push) {
      await setDevicePush(userId, next.push);
      device.setEnabled(next.push);
      await customer.saveSettings(next);
      return;
    }
    await customer.saveSettings({ ...next, push: data.settings?.push ?? true });
  };

  if (id === 'help') {
    const submitSupport = userId === null ? undefined : (key: string, subject: string, body: string) => submitSupportRequest(userId, key, subject, body, new AbortController().signal).then(() => undefined);
    const role = trailRoleOf(access);
    const guides = role === null || trail === null ? undefined : { role, switching: access.pendingMode !== null, onStart: trail.replay };
    return <HelpScreen onBack={onBack} onAskKael={onAskKael && (() => onAskKael(localize(helpPrompt.vi, helpPrompt.en)))} onSubmitSupport={submitSupport} guides={guides} />;
  }

  if (userId === null && (access.phase === 'bootstrapping' || (id === 'requests' && access.phase === 'resolving') || (access.userId !== null && access.identityPending))) {
    if (id === 'requests') return <RequestsScreen loading onBack={onBack} />;
    return <StateShell title={title} onBack={onBack}>
      <SupportEmpty art="loading" title={localize("Đang tải", "Loading")} body={localize("Vui lòng chờ trong giây lát.", "Please wait a moment.")} />
    </StateShell>;
  }

  if (userId === null && id === 'settings') return <SettingsScreen onBack={onBack} guest />;

  if (userId === null) {
    return <StateShell title={title} onBack={onBack}>
      <SupportEmpty art="signIn" title={localize("Cần đăng nhập", "Sign-in required")} body={localize("Đăng nhập để xem mục này.", "Sign in to view this section.")} />
    </StateShell>;
  }

  if (customer.status === 'error' && !customer.loaded) {
    return <StateShell title={title} onBack={onBack}>
      <SupportEmpty art="offline" title={localize("Không tải được dữ liệu", "Could not load data")} body={localize("Kiểm tra kết nối rồi thử lại.", "Check your connection and try again.")} />
      <PressScale accessibilityRole="button" accessibilityLabel={localize("Tải lại", "Reload")} onPress={customer.refresh} style={supportStyles.primary}>
        <Text style={supportStyles.primaryLabel}>{localize("Tải lại", "Reload")}</Text>
      </PressScale>
    </StateShell>;
  }

  if (id === 'requests' && (!customer.loaded || data.requestDetailsPending)) {
    const summaries = requestSummaries(userId);
    if (!summaries || !customer.loaded || !data.requests.every(request => summaries.has(request.id))) {
      return <RequestsScreen loading requests={preview} onBack={onBack} showKael={Boolean(onAskKael)} />;
    }
    const requests = toRequestViews({ requests: data.requests, activity: data.activity, quotes: [] }, now, language)
      .map(request => ({ ...request, ...summaries.get(request.id) }));
    return <RequestsScreen loading requests={requests} onBack={onBack} showKael={Boolean(onAskKael)} />;
  }

  if (!customer.loaded) {
    return <StateShell title={title} onBack={onBack}>
      <SupportEmpty art="loading" title={localize("Đang tải", "Loading")} body={localize("Vui lòng chờ trong giây lát.", "Please wait a moment.")} />
    </StateShell>;
  }

  if (id === 'requests' && data.requestDetailsUnavailable) {
    return <StateShell title={title} onBack={onBack}>
      <SupportEmpty art="offline" title={localize('Không tải được trạng thái yêu cầu', "Could not load request status")}
        body={localize('Kiểm tra kết nối rồi thử lại.', "Check your connection and try again.")} />
      {data.requests.length > 0 ? <SupportCard>{data.requests.map(request => <SupportRow key={request.id} icon="clock" title={request.description} detail={localize("Chưa xác minh được trạng thái", "Status could not be verified")} />)}</SupportCard> : null}
      <PressScale accessibilityRole="button" accessibilityLabel={localize("Tải lại", "Reload")} onPress={customer.refresh} style={supportStyles.primary}>
        <Text style={supportStyles.primaryLabel}>{localize("Tải lại", "Reload")}</Text>
      </PressScale>
    </StateShell>;
  }

  if (id === 'requests') {
    return <RequestsScreen key={focusId}
      requests={toRequestViews({ requests: data.requests, quotes: data.quotes, activity: data.activity, holds: data.holds, bookings: data.bookings, settlements: data.settlements, workers: data.jobWorkers, photos: data.photos, dispatch: data.dispatch }, now, language)}
      focusId={focusId}
      bookingStatusUnavailable={data.bookingStatusUnavailable}
      settlementStatusUnavailable={data.settlementStatusUnavailable}
      financeFailed={finance === 'failed'}
      activity={{ userId, financeEnabled: finance === 'enabled', data: data.activity, onRefresh: customer.refresh }}
      deposit={{ onPrepare: customer.prepareDeposit, onLoadTerms: customer.loadDepositTerms, onConsent: customer.consentDeposit }}
      jobChanges={jobChanges}
      onBack={onBack}
      onViewQuotes={() => onNavigate('quotes')}
      onAskKael={onAskKael ? request => onAskKael(requestPrompt(request), { fresh: true }) : undefined}
      onSetPreferredVisit={async (request, at) => {
        await setPreferredVisit(userId, request.id, at, new AbortController().signal);
        customer.refresh();
      }}
      onDecideSubmission={async (request, decision, reason) => {
        const pending = request.pendingSubmission;
        if (!pending) return;
        await decideSubmission(userId, pending.id, pending.jobVersion, decision, reason, new AbortController().signal);
        customer.refresh();
      }}
      onToggleSaveWorker={worker => customer.setWorkerSaved(worker.profileId, !worker.saved)}
      onReviewWorker={(worker, review) => customer.reviewJob(worker.jobId, review)}
      onRetryDispatch={async request => retryMessage(await customer.retryDispatch(request.id))}
      onSetRequestService={(request, serviceId) => customer.classifyRequest(request.id, serviceId)}
      onReassign={request => customer.reassignRequest(request.id)}
      onEscalate={request => customer.escalateRequest(request.id)}
      onCancelRequest={request => customer.cancelServiceRequest(request.id)}
    />;
  }

  if (id === 'quotes') {
    return <QuotesScreen
      items={toQuoteItems(data.requests, data.quotes, now, language)}
      onBack={onBack}
      onAskKael={onAskKael ? quote => onAskKael(quotePrompt(quote), { fresh: true }) : undefined}
      onDecide={(quote, decision) => customer.decideQuote({ id: quote.id, version: quote.version }, decision)}
    />;
  }

  if (id === 'saved') {
    return <SavedWorkersScreen
      items={toSavedWorkers(data.savedWorkers, now)}
      onBack={onBack}
      onAskKael={onAskKael ? worker => onAskKael(savedWorkerPrompt(worker)) : undefined}
      onRemove={worker => customer.removeSavedWorker(worker.id)}
      reactions={reviewReactions}
    />;
  }

  if (id === 'notifications') {
    return <NotificationsScreen
      items={toNotificationItems(data.notifications, now, language)}
      onBack={onBack}
      onMarkRead={customer.markRead}
      onOpenRequest={requestId => onNavigate('requests', requestId)}
      onOpenTarget={onOpenTarget}
    />;
  }

  if (id === 'personal-info') {
    return <ProfileEditScreen
      profile={profile}
      onBack={onBack}
      onSave={async next => {
        await customer.saveProfile({
          display_name: next.name, email: next.email, address: next.address,
          ...(next.bio === profile.bio ? {} : { bio: next.bio }),
          ...(next.contactPhone === profile.contactPhone ? {} : { contact_phone: next.contactPhone }),
        });
        if (next.avatarUri === profile.avatarUri) return;
        if (!next.avatarUri) await customer.clearAvatar();
        else if (next.avatarMimeType && acceptedImageTypes.includes(next.avatarMimeType)) await customer.changeAvatar({ uri: next.avatarUri, mimeType: next.avatarMimeType });
        else throw new Error('Unsupported image type');
      }}
    />;
  }

  if (id === 'security') {
    return <SecurityScreen
      userId={userId}
      phone={profile.phone}
      onBack={onBack}
      onClearHistory={customer.clearChatHistory}
      accountDeletion={compliance?.accountDeletion}
      aiConsent={aiConsent}
      dataExport={dataExport}
      forgetLocations={forgetLocations}
    />;
  }

  return <SettingsScreen
    onBack={onBack}
    onOpenPrivacy={() => onNavigate('security')}
    settings={currentSettings}
    onChangeSettings={changeSettings}
    financeFailed={finance === 'failed'}
  />;
}
