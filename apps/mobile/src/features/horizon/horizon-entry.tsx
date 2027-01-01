import { horizonLayout } from '@/theme/layout';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect, useRouter } from 'expo-router';
import { EntryRedirect, useAccess } from '@/features/access';
import { useDevicePush } from './device-push';
import { Sidebar } from './sidebar';
import { createDraftSync } from './composer-draft-sync';
import { loadPendingRequest, SwipeView } from '@/features/shared';
import { OnboardingTargetsProvider, TrailLayer, useTrail, type TrailFacts } from '@/features/onboarding';
import { createCitationResolver } from './citation-resolver';
import { useKaelAutonomy } from './kael-autonomy';
import { KaelHomeScreen } from './kael-home-screen';
import { handOffKaelTab } from './kael-tab-bar';
import { kaelIntroSession } from './kael-intro-session';
import type { KaelNavTab } from './kael-tab-bar';
import { useDrawerDrag } from './sidebar-drag';
import type { ComposerAutonomy } from './chat-composer';
import { KaelMemorySettings } from './kael-memory-settings';
import { openSignatureFrom } from './signature-notice';
import type { ComposerImage } from './composer-media';
import type { PhotoBox } from './photo-request-card';
import { createComposerDrafts, emptyComposerDraft, isEmptyDraft } from './composer-drafts';
import type { ComposerDraft } from './composer-drafts';
import { KaelHomeLoading } from './skeleton-layouts';
import { Presence, useRetained } from './motion-presence';
import { horizonColors as colors } from '@/theme/palette';
import { deriveKaelAttention } from './kael-attention';
import type { KaelAttention } from './kael-attention';
import { KaelAttentionCard, noticeSlot } from './kael-attention-card';
import { NoticeCard } from './notice-card';
import { countActionableQuotes, countUnreadNotifications, toNotificationItems, toRequestViews } from './request-views';
import { pickProgressJob, pickProgressRequest, progressForRequest, progressForWorkerJob } from './kael-progress';
import type { KaelProgress } from './kael-progress';
import { readIntakeDraft } from './service-intake-drafts';
import { NotificationBanner } from './notification-banner';
import type { BannerNotice } from './notification-banner-model';
import { useNotificationBanner } from './use-notification-banner';
import { toSessionRows } from './session-views';
import { useKaelSessions } from './use-kael-sessions';
import { useActiveSessionTitle } from './use-active-session-title';
import type { SessionHandlers } from './sidebar';
import { sidebarIdentityName, useAccountIdentity } from './account-identity';
import { useCustomerData } from './use-customer-data';
import { useWorkerData } from './use-worker-data';
import { workerBadgesFor } from './worker-jobs';
import { toWorkerJobs, toWorkerProfileView } from './worker-views';
import { isDecisionEcho, useKaelConversation, type KaelChatMessage } from './use-kael-conversation';
import { useAiConsent } from './use-ai-consent';
import { settingsStrings } from './settings-strings';
import { useLocalizedCopy, usePreferences } from '@/lib/preferences-provider';
import { consumeSidebarReturn, markSidebarReturn } from './sidebar-return';
import { takeKaelHandoff } from './kael-handoff';
import { guestSendNotice, isServiceOpening, planServiceEntry, serviceEntryKeptNotice } from './service-entry';
import { useTrailHome } from './trail-host';

const isSettling = (phase: ReturnType<typeof useAccess>['phase']) => phase === 'bootstrapping' || phase === 'resolving';
const renderPending = (label: string) => <KaelHomeLoading label={label}/>;

export function HorizonEntry() {
  const localize = useLocalizedCopy();
  const { language } = usePreferences();
  const router = useRouter();
  const access = useAccess();
  const settling = isSettling(access.phase);
  const [openingRequestsFor, setOpeningRequestsFor] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerDrag = useDrawerDrag(drawerOpen, setDrawerOpen);
  const [memoryScope, setMemoryScope] = useState<string | null>(null);
  const [input, setInput] = useState(access.horizonDraft?.text ?? '');
  const [draftImages, setDraftImages] = useState<readonly ComposerImage[]>(() => access.horizonDraft?.images ?? []);
  const inputRef = useRef(input);
  const imagesRef = useRef(draftImages);
  const [draftSync] = useState(() => createDraftSync<ComposerDraft>(horizonLayout.chatComposer.draftSyncDelay));
  const updateHorizonDraft = access.updateHorizonDraft;
  useEffect(() => { draftSync.bind(updateHorizonDraft); }, [draftSync, updateHorizonDraft]);
  const accessClearDraft = access.clearHorizonDraft;
  const accessUserId = access.userId;
  const clearHorizonDraft = useCallback(() => {
    draftSync.cancel();
    accessClearDraft(accessUserId);
  }, [accessClearDraft, accessUserId, draftSync]);
  const foregroundRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') foregroundRef.current();
      else draftSync.flush();
    });
    return () => { subscription.remove(); draftSync.flush(); };
  }, [draftSync]);
  useLayoutEffect(() => { draftSync.cancel(); }, [accessUserId, draftSync]);
  const [conversationKey, setConversationKey] = useState(0);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [dataNotice, setDataNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const customerUserId = access.phase === 'client' && access.identity === 'verified' ? access.userId : null;
  const customer = useCustomerData(customerUserId);
  const { data } = customer;
  const workerUserId = access.phase === 'worker' && access.identity === 'verified' ? access.userId : null;
  const worker = useWorkerData(workerUserId);
  const identityUserId = (access.phase === 'client' || access.phase === 'worker') && access.identity === 'verified' ? access.userId : null;
  const identity = useAccountIdentity(identityUserId);
  const sidebarName = sidebarIdentityName(access.phase === 'worker', identity, worker.data.profile?.display_name);
  const kaelUserId = (access.phase === 'client' || access.phase === 'worker') && access.identity === 'verified' ? access.userId : null;
  const kaelMode = access.phase === 'worker' ? 'worker' : 'client';
  const pendingPush = useRef<{ userId: string; destination: string; focus?: string; mode: 'worker' | 'client' } | null>(null);
  const navigatePush = useCallback((destination: string, focus?: string) => {
    if (destination === 'requests') return router.push(focus ? { pathname: '/requests', params: { focus } } : '/requests');
    if (focus && destination === 'worker-notifications') return router.push({ pathname: '/section', params: { id: 'worker-assigned', focus } });
    const id = destination === 'worker-offers' || destination === 'worker-earnings' || destination === 'quotes'
      ? destination : kaelMode === 'worker' ? 'worker-notifications' : 'notifications';
    router.push({ pathname: '/section', params: { id } });
  }, [kaelMode, router]);
  const openPush = useCallback((destination: string, focus?: string) => {
    if (!kaelUserId) return;
    pendingPush.current = null;
    if (destination === 'community') return router.push('/community');
    const mode = destination === 'worker-offers' || destination === 'worker-earnings' || destination === 'worker-notifications' ? 'worker'
      : destination === 'quotes' || destination === 'requests' ? 'client' : kaelMode;
    if (mode === kaelMode) return navigatePush(destination, focus);
    pendingPush.current = { userId: kaelUserId, destination, focus, mode };
    access.switchMode(mode);
  }, [access, kaelMode, kaelUserId, navigatePush, router]);
  useDevicePush(kaelUserId, openPush);
  useEffect(() => {
    const pushTarget = pendingPush.current;
    if (!pushTarget) return;
    if (access.userId !== pushTarget.userId) {
      pendingPush.current = null;
      return;
    }
    if (!kaelUserId || access.pendingMode) return;
    pendingPush.current = null;
    if (kaelMode === pushTarget.mode) navigatePush(pushTarget.destination, pushTarget.focus);
  }, [access.pendingMode, access.userId, kaelMode, kaelUserId, navigatePush]);
  const kael = useKaelConversation(kaelUserId, kaelMode);
  const refreshCards = kael.refreshCards;
  useEffect(() => { foregroundRef.current = refreshCards; }, [refreshCards]);
  const autonomy = useKaelAutonomy(kaelUserId, kaelMode);
  const autonomyValue = autonomy.value;
  const autonomyChoose = autonomy.choose;
  const autonomyFailed = autonomy.failed;
  const autonomyBusy = !autonomy.ready && !autonomy.failed;
  const composerAutonomy = useMemo<ComposerAutonomy | undefined>(() => kaelUserId === null ? undefined : { value: autonomyValue, onChange: autonomyChoose, failed: autonomyFailed, busy: autonomyBusy }, [kaelUserId, autonomyValue, autonomyChoose, autonomyFailed, autonomyBusy]);
  const resolveCitations = useMemo(() => kaelUserId === null ? undefined : createCitationResolver(kaelUserId), [kaelUserId]);
  const sessions = useKaelSessions(kaelUserId, kaelMode, drawerOpen);
  const aiConsent = useAiConsent(kaelUserId);
  const consentStrings = settingsStrings(language);
  const trail = useTrail();
  const scope = kaelUserId === null ? null : `${kaelUserId}:${kaelMode}`;
  const draftOwnerRef = useRef({ scope, conversationKey });
  useLayoutEffect(() => { draftOwnerRef.current = { scope, conversationKey }; }, [scope, conversationKey]);
  const [previousScope, setPreviousScope] = useState(scope);
  if (previousScope !== scope) {
    setPreviousScope(scope);
    setMemoryScope(null);
  }
  const [clock, setClock] = useState(() => Date.now());
  const [dismissedReceipt, setDismissedReceipt] = useState<string | null>(null);
  const [attentionHeight, setAttentionHeight] = useState(0);
  const [noticeHeight, setNoticeHeight] = useState(0);
  const approvals = kael.approvals;
  const counting = approvals.some(approval => approval.kind === 'confirm' && approval.expires_at !== null);
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => setClock(Date.now()), horizonLayout.kaelAttention.countdownTick);
    return () => clearInterval(timer);
  }, [counting]);
  const activeSessionTitle = useActiveSessionTitle(kael.conversationId, sessions.sessions);
  const recentSessions = useMemo(() => toSessionRows(sessions.sessions, now, language), [sessions.sessions, now, language]);
  const workerSnapshotReady = workerUserId !== null && worker.loaded
    && !worker.data.pending?.includes('snapshot') && !worker.data.unavailable?.includes('snapshot');
  const workerJobs = useMemo(() => workerSnapshotReady ? toWorkerJobs(worker.data.snapshot, worker.data.cards, new Date()) : [],
    [workerSnapshotReady, worker.data.snapshot, worker.data.cards]);
  const badges = useMemo(() => ({
    quotes: countActionableQuotes(data.requests, data.quotes, now),
    notifications: countUnreadNotifications(data.notifications),
    ...(workerUserId === null ? {} : {
      ...workerBadgesFor(workerJobs),
      ...([...(worker.data.unavailable ?? []), ...(worker.data.pending ?? [])].includes('notifications') ? {} : { 'worker-notifications': countUnreadNotifications(worker.data.notifications) }),
    }),
  }), [data, now, workerUserId, workerJobs, worker.data.unavailable, worker.data.pending, worker.data.notifications]);

  const requestProgress = useMemo<KaelProgress | null>(() => {
    if (access.phase === 'worker') {
      const job = pickProgressJob(workerJobs);
      return job === null ? null : progressForWorkerJob(job);
    }
    const request = pickProgressRequest(toRequestViews({ requests: data.requests, quotes: data.quotes, activity: data.activity, holds: data.holds, workers: data.jobWorkers, photos: data.photos, dispatch: data.dispatch }, now));
    return request === null ? null : progressForRequest(request);
  }, [access.phase, data, now, workerJobs]);
  const bannerSource = access.phase === 'worker' ? worker.data.notifications : data.notifications;
  const bannerItems = useMemo(() => toNotificationItems(bannerSource, new Date(), language), [bannerSource, language]);
  const bannerReady = access.phase === 'worker' ? workerUserId !== null && worker.loaded && ![...(worker.data.unavailable ?? []), ...(worker.data.pending ?? [])].includes('notifications') : customerUserId !== null && customer.loaded;
  const { notice: bannerNotice, dismiss: dismissBanner, hold: holdBanner } = useNotificationBanner(bannerItems, bannerReady, scope);
  const bannerSection = access.phase === 'worker' ? 'worker-notifications' : 'notifications';
  const openBanner = useCallback((notice: BannerNotice) => {
    dismissBanner(notice.id);
    const opened = bannerItems.find(item => item.id === notice.id);
    if (opened) openSignatureFrom(opened);
    router.push({ pathname: '/section', params: { id: bannerSection } });
  }, [bannerItems, bannerSection, dismissBanner, router]);

  const workerProfile = useMemo(() => {
    if (access.phase !== 'worker') return undefined;
    if (workerUserId === null || !worker.loaded) return 'loading' as const;
    if ((worker.data.pending ?? []).includes('profile') && !worker.data.profile) return 'loading' as const;
    if ((worker.data.unavailable ?? []).includes('profile')) return 'unavailable' as const;
    const view = toWorkerProfileView(worker.data.profile, now);
    return view === null ? null : { area: view.area, radiusKm: view.radiusKm, accepting: view.accepting, missing: view.missing, workAvailable: worker.data.qualification?.work_available };
  }, [access.phase, now, worker.data.profile, worker.data.qualification, worker.data.unavailable, worker.data.pending, worker.loaded, workerUserId]);

  const performWorkerProfile = worker.performProfile;
  const setAccepting = useCallback(async (accepting: boolean) => {
    try {
      await performWorkerProfile({ type: 'accepting', accepting });
    } catch {
      setDataNotice(localize('Chưa lưu được. Thử lại nhé.', "Not saved. Try again."));
      throw new Error('accepting not saved');
    }
  }, [localize, performWorkerProfile]);

  const refreshCustomer = customer.refresh;
  const refreshWorker = worker.refresh;
  const openMenu = useCallback(() => {
    setNow(new Date());
    if (customer.status !== 'loading') refreshCustomer();
    refreshWorker();
    setDrawerOpen(true);
  }, [customer.status, refreshCustomer, refreshWorker]);

  const changeDraftImages = useCallback((images: readonly ComposerImage[]) => {
    imagesRef.current = images;
    setDraftImages(images);
    draftSync.write(accessUserId, { text: inputRef.current, images });
  }, [accessUserId, draftSync]);

  const openMenuRef = useRef(openMenu);
  useEffect(() => { openMenuRef.current = openMenu; });
  const openPrivacy = useCallback(() => router.push({ pathname: '/section', params: { id: 'security' } }), [router]);
  const [navTab, setNavTab] = useState<KaelNavTab>('chat');
  const [covered, setCovered] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  useFocusEffect(useCallback(() => {
    setNavTab('chat');
    setCovered(false);
    foregroundRef.current();
    return () => setCovered(true);
  }, []));
  const openCommunity = useCallback(() => { setNavTab('community'); router.push('/community'); }, [router]);
  const openMe = useCallback(() => { setNavTab('me'); router.push('/me'); }, [router]);
  const [menuReturning, setMenuReturning] = useState(false);
  const newConversationRef = useRef<() => void>(() => undefined);
  const lastPrefill = useRef<string | null>(null);
  const adoptPromptRef = useRef<(prompt: string, fresh: boolean) => void>(() => undefined);
  useEffect(() => {
    adoptPromptRef.current = (prompt, fresh) => {
      const current = inputRef.current;
      if (fresh && kael.conversationId === null && (imagesRef.current.length > 0 || (current.trim() !== '' && !isServiceOpening(current) && current !== lastPrefill.current))) {
        setComposerError(serviceEntryKeptNotice[language]);
        return;
      }
      lastPrefill.current = fresh ? prompt : null;
      const carried = fresh ? '' : current;
      if (fresh) newConversationRef.current();
      const text = carried.trim() === '' ? prompt : `${carried.trimEnd()}\n\n${prompt}`;
      inputRef.current = text;
      setInput(text);
      draftSync.write(access.userId, { text, images: imagesRef.current });
    };
  });

  const [parkedDrafts] = useState(createComposerDrafts);
  useEffect(() => () => parkedDrafts.clear(), [parkedDrafts, scope]);
  const activeConversationId = kael.conversationId;
  const switchDraft = useCallback((targetId: string | null) => {
    const owner = scope ?? 'guest';
    if (activeConversationId !== null) parkedDrafts.park(owner, activeConversationId, { text: inputRef.current, images: imagesRef.current });
    const next = targetId === null ? emptyComposerDraft : parkedDrafts.recall(owner, targetId);
    inputRef.current = next.text;
    imagesRef.current = next.images;
    setInput(next.text);
    setDraftImages(next.images);
    if (isEmptyDraft(next)) clearHorizonDraft();
    else draftSync.write(access.userId, next);
  }, [access.userId, activeConversationId, clearHorizonDraft, draftSync, parkedDrafts, scope]);

  const resetKael = kael.reset;
  const newConversation = useCallback(() => {
    switchDraft(null);
    resetKael();
    setConversationKey(key => key + 1);
    setComposerError(null);
    setDrawerOpen(false);
  }, [resetKael, switchDraft]);

  useEffect(() => { newConversationRef.current = newConversation; });
  const applyServiceEntryRef = useRef<(categoryId: string) => void>(() => undefined);
  useEffect(() => {
    applyServiceEntryRef.current = categoryId => {
      if (access.phase === 'worker') return;
      const plan = planServiceEntry(categoryId, { text: inputRef.current, language, hasConversation: kael.conversationId !== null || kael.messages.length > 0, canParkDraft: kael.conversationId !== null });
      if (plan === null) return;
      if (plan.kind === 'keep') {
        setComposerError(plan.notice);
        return;
      }
      if (plan.fresh) newConversationRef.current();
      inputRef.current = plan.text;
      setInput(plan.text);
      draftSync.write(access.userId, { text: plan.text, images: imagesRef.current });
      setComposerError(null);
    };
  });
  useFocusEffect(useCallback(() => {
    const handoff = takeKaelHandoff();
    if (handoff !== null) {
      consumeSidebarReturn();
      if ('service' in handoff) applyServiceEntryRef.current(handoff.service);
      else adoptPromptRef.current(handoff.prompt, handoff.fresh);
      return undefined;
    }
    if (!consumeSidebarReturn()) return undefined;
    setMenuReturning(true);
    const timer = setTimeout(() => {
      setMenuReturning(false);
      openMenuRef.current();
    }, horizonLayout.sidebar.returnDelay);
    return () => {
      clearTimeout(timer);
      setMenuReturning(false);
    };
  }, []));

  const openKaelSession = kael.open;
  const openSession = useCallback((id: string) => {
    switchDraft(id);
    setDrawerOpen(false);
    setComposerError(null);
    setConversationKey(key => key + 1);
    void openKaelSession(id);
  }, [openKaelSession, switchDraft]);

  const leaveIfActive = useCallback((id: string, discardDraft: boolean) => {
    if (id !== activeConversationId) {
      if (discardDraft) parkedDrafts.discard(scope ?? 'guest', id);
      return;
    }
    if (discardDraft) {
      inputRef.current = '';
      imagesRef.current = [];
    }
    newConversation();
  }, [activeConversationId, newConversation, parkedDrafts, scope]);
  const { rename: renameSession, setPinned: pinSession, setSessionArchived: archiveSession, remove: removeSession } = sessions;
  const sessionHandlers = useMemo<SessionHandlers>(() => ({
    rename: renameSession,
    setPinned: pinSession,
    setArchived: async (id, archived) => {
      const result = await archiveSession(id, archived);
      if (result.ok && archived) leaveIfActive(id, false);
      return result;
    },
    remove: async id => {
      const result = await removeSession(id);
      if (result.ok) leaveIfActive(id, true);
      return result;
    },
  }), [archiveSession, leaveIfActive, pinSession, removeSession, renameSession]);

  const sendToKael = kael.send;
  const sendImageToKael = kael.sendImage;
  const kaelAvailable = kael.available;
  const kaelRunning = kael.running;
  const kaelOpening = kael.opening;
  const aiConsentGranted = aiConsent.granted;
  const aiConsentStatus = aiConsent.status;
  const consentCheckingMessage = consentStrings.consentChecking;
  const consentFailedMessage = consentStrings.consentFailed;
  const consentNeededMessage = consentStrings.consentNeeded;
  const deliver = useCallback(() => {
    const text = inputRef.current.trim();
    if (!text) return;
    setComposerError(null);
    sendToKael(text);
    setInput('');
    inputRef.current = '';
    clearHorizonDraft();
  }, [clearHorizonDraft, sendToKael]);
  const markConsentRequired = aiConsent.markRequired;
  const serverRequiresConsent = kael.consentRequired;
  useEffect(() => { if (serverRequiresConsent) markConsentRequired(); }, [serverRequiresConsent, markConsentRequired]);
  const refuseWithoutConsent = useCallback(() => {
    if (aiConsentStatus === 'ready') setComposerError(consentNeededMessage);
    else setComposerError(aiConsentStatus === 'error' ? consentFailedMessage : consentCheckingMessage);
  }, [aiConsentStatus, consentCheckingMessage, consentFailedMessage, consentNeededMessage]);
  const sendText = useCallback((text: string) => {
    if (!kaelAvailable || kaelRunning || kaelOpening !== null) return;
    if (!aiConsentGranted) {
      refuseWithoutConsent();
      return;
    }
    sendToKael(text);
  }, [aiConsentGranted, kaelAvailable, kaelOpening, kaelRunning, refuseWithoutConsent, sendToKael]);
  const regenerate = useCallback((message: KaelChatMessage) => {
    const index = kael.messages.findIndex(item => item.id === message.id);
    const prompt = kael.messages.slice(0, index).reverse().find(item => item.role === 'user');
    if (prompt?.mediaId) {
      setComposerError(localize('Gửi lại ảnh và câu hỏi nhé.', "Send the photo and question again."));
      return;
    }
    if (prompt && !isDecisionEcho(prompt.text)) sendText(prompt.text);
  }, [kael.messages, localize, sendText]);
  const recovery = kael.recovery?.kind ?? null;
  const resumable = recovery !== 'settings' || !aiConsentGranted ? recovery : kael.recovery?.text === null ? null : 'retry';
  const failure = kael.notice === null || kaelOpening !== null ? null : { message: kael.notice, recovery: resumable };
  const recoverKael = kael.recover;
  const recover = useCallback(() => {
    if (resumable === 'settings') {
      openPrivacy();
      return undefined;
    }
    if (resumable !== 'reload' && !aiConsentGranted) {
      refuseWithoutConsent();
      return undefined;
    }
    setComposerError(null);
    return recoverKael();
  }, [aiConsentGranted, openPrivacy, recoverKael, refuseWithoutConsent, resumable]);
  const stillReplying = localize('Kael đang trả lời. Đợi một chút nhé.', "Kael is still replying.");
  const sendMessage = useCallback((images: readonly ComposerImage[]) => {
    if (settling) return;
    if (!kaelAvailable) {
      setComposerError(guestSendNotice[language]);
      return;
    }
    if (kaelOpening !== null) {
      setComposerError(kaelOpening.failed ? localize('Chưa mở được cuộc trò chuyện.', "Could not open this chat.") : localize('Đang mở. Đợi một chút nhé.', "Opening. One moment."));
      return;
    }
    if (kaelRunning) {
      setComposerError(stillReplying);
      return;
    }
    if (!aiConsentGranted) {
      refuseWithoutConsent();
      return;
    }
    if (images.length > 0) {
      if (kaelMode !== 'client' || images.length !== 1) {
        setComposerError(localize('Mỗi lần chỉ gửi được một ảnh.', "One photo at a time."));
        return;
      }
      const image = images[0]!;
      const text = inputRef.current;
      const owner = { scope, conversationKey };
      setComposerError(null);
      inputRef.current = '';
      imagesRef.current = [];
      setInput('');
      setDraftImages([]);
      draftSync.cancel();
      void sendImageToKael(text, image).then(sent => {
        if (draftOwnerRef.current.scope !== owner.scope || draftOwnerRef.current.conversationKey !== owner.conversationKey
          || !isEmptyDraft({ text: inputRef.current, images: imagesRef.current })) return;
        if (sent) { clearHorizonDraft(); return; }
        inputRef.current = text;
        imagesRef.current = [image];
        setInput(text);
        setDraftImages([image]);
        draftSync.write(accessUserId, { text, images: [image] });
      });
      return;
    }
    deliver();
  }, [accessUserId, aiConsentGranted, clearHorizonDraft, conversationKey, deliver, draftSync, kaelAvailable, kaelMode, kaelOpening, kaelRunning, language, localize, refuseWithoutConsent, scope, sendImageToKael, settling, stillReplying]);

  const { photoRequest, uploadPhoto, answerPhotos } = kael;
  const photoBox = useMemo<PhotoBox | null>(() => photoRequest === null ? null : {
    request: photoRequest,
    onUpload: uploadPhoto,
    onAnswer: photos => {
      if (aiConsentGranted) return answerPhotos(photoRequest, photos);
      refuseWithoutConsent();
      return Promise.resolve(false);
    },
  }, [aiConsentGranted, answerPhotos, photoRequest, refuseWithoutConsent, uploadPhoto]);

  const openService = useCallback((categoryId: string) => {
    setDrawerOpen(false);
    if (customerUserId === null) {
      applyServiceEntryRef.current(categoryId);
      return;
    }
    const recover = () => router.push({ pathname: '/service', params: { category: categoryId } });
    if (Object.values(readIntakeDraft(customerUserId, categoryId)).some(value => value.trim() !== '')) {
      recover();
      return;
    }
    loadPendingRequest(customerUserId).then(
      item => { if (item === null) applyServiceEntryRef.current(categoryId); else recover(); },
      recover,
    );
  }, [customerUserId, router]);

  const waitingForRequests = customer.status === 'loading' && !customer.requestsReady;
  const canOpenRequests = drawerOpen && !covered && !access.pendingMode && customerUserId === openingRequestsFor;
  if (openingRequestsFor !== null && !canOpenRequests) setOpeningRequestsFor(null);
  useEffect(() => {
    if (!canOpenRequests || openingRequestsFor === null) return;
    const timer = setTimeout(() => {
      setOpeningRequestsFor(null);
      setDrawerOpen(false);
      markSidebarReturn();
      router.push('/requests');
    }, waitingForRequests ? 5000 : 0);
    return () => clearTimeout(timer);
  }, [canOpenRequests, openingRequestsFor, router, waitingForRequests]);

  const navigate = useCallback((id: string) => {
    if (id === 'requests' && drawerOpen && customerUserId && waitingForRequests) {
      setOpeningRequestsFor(customerUserId);
      return;
    }
    setOpeningRequestsFor(null);
    setDrawerOpen(false);
    if (id === 'home' || id === 'new') {
      newConversation();
      return;
    }
    markSidebarReturn();
    if (id === 'requests') router.push('/requests');
    else router.push({ pathname: '/section', params: { id } });
  }, [customerUserId, drawerOpen, newConversation, router, waitingForRequests]);

  const consentReady = aiConsent.status === 'ready';
  const trailFacts = useMemo<TrailFacts | null>(() => {
    if (access.phase === 'guest') return { consentNeeded: false, profileMissing: false };
    if (access.phase === 'worker') return workerProfile === 'loading' || workerProfile === 'unavailable' ? null : { consentNeeded: consentReady && !aiConsentGranted, profileMissing: workerProfile === null };
    return access.phase === 'client' && consentReady ? { consentNeeded: !aiConsentGranted, profileMissing: false } : null;
  }, [access.phase, aiConsentGranted, consentReady, workerProfile]);
  const trailPaused = settling || memoryScope !== null || kaelRunning || menuReturning;
  useTrailHome(trailPaused ? null : drawerOpen ? 'menu' : 'home', trailFacts, { openMenu, closeMenu: () => setDrawerOpen(false), openMe, navigate });

  const accessMessage = access.notice === null ? null
    : localize('Chưa xác minh được quyền Thợ.', "Professional access not verified.");
  const openFailed = kael.opening?.failed === true;
  const openingMessage = openFailed ? localize('Chưa mở được cuộc trò chuyện.', "Could not open this chat.") : null;
  const guestBlocked = access.phase === 'guest' && composerError === guestSendNotice[language];
  const noticeMessage = useRetained(accessMessage ?? dataNotice ?? openingMessage ?? (guestBlocked ? composerError : null));
  const dismissNotice = () => { access.dismissNotice(); setDataNotice(null); if (guestBlocked) setComposerError(null); if (openFailed) newConversation(); };
  const accountNoticeVisible = access.notice !== null || dataNotice !== null || openFailed || guestBlocked;
  const signIn = (mode: 'client' | 'worker') => {
    kaelIntroSession.markPlayed();
    draftSync.cancel();
    access.prepareHorizonDraftTransfer({ text: inputRef.current, images: imagesRef.current });
    access.setIntent(mode);
    setDrawerOpen(false);
    setComposerError(null);
    router.push({ pathname: '/phone', params: { role: mode } });
  };
  const attention = accountNoticeVisible ? null : deriveKaelAttention({ approvals, tasks: kael.tasks, running: kael.running, notice: kael.notice, receipt: kael.receipt, dismissedReceipt, now: clock });
  const onAttentionAction = (item: KaelAttention) => { if (item.kind === 'receipt') setDismissedReceipt(item.receiptId); };

  return <OnboardingTargetsProvider>
    <StatusBar style="auto"/>
    <SafeAreaView testID="horizon-home" pointerEvents={settling ? 'none' : 'auto'} aria-busy={settling} style={styles.safe} edges={['top']} {...drawerDrag.edgeHandlers}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Presence visible={accountNoticeVisible} style={noticeSlot.wrap} onExited={() => setNoticeHeight(0)}>
          <NoticeCard
            testID="horizon-account-notice"
            body={noticeMessage ?? ''}
            action={guestBlocked && !openFailed && access.notice === null && dataNotice === null ? { label: localize("Đăng nhập", "Sign in"), accessibilityLabel: localize("Đăng nhập với vai trò Khách hàng", "Sign in as a customer"), onPress: () => signIn('client') } : openFailed && access.notice === null && dataNotice === null ? { label: localize("Thử lại", "Try again"), accessibilityLabel: localize("Thử mở lại cuộc trò chuyện", "Try opening the conversation again"), onPress: kael.retryOpen } : null}
            close={{ label: localize("Đóng thông báo", "Dismiss notice"), onPress: dismissNotice }}
            onHeight={setNoticeHeight}
          />
        </Presence>
        <KaelAttentionCard attention={attention} onAction={onAttentionAction} onHeight={setAttentionHeight}/>
        <SwipeView testID="chat-pages" style={[styles.fill, optionsOpen && styles.aboveBanner]} onSwipeLeft={() => { handOffKaelTab('chat', 'community'); openCommunity(); }}>
          <KaelHomeScreen settling={settling} covered={covered} onOptionsOpen={setOptionsOpen} sessionTitle={activeSessionTitle} resolveCitations={resolveCitations} autonomy={composerAutonomy} composerOpen={trail !== null && trail.place === 'home' && trail.view !== null} requestProgress={requestProgress} input={input} onInput={value => { inputRef.current = value; setInput(value); draftSync.schedule(access.userId, { text: value, images: imagesRef.current }); setComposerError(null); }} onSubmit={sendMessage} question={kael.question} photoBox={photoBox} suggestion={kael.suggestion} receipt={kael.receipt} opening={kaelOpening !== null && !kaelOpening.failed} onAnswer={sendText} onRate={kael.rate} onRegenerate={regenerate} onNew={newConversation} onMenu={openMenu} onMemory={scope === null ? undefined : () => setMemoryScope(scope)} messages={kael.messages} mediaOwnerId={kaelUserId} activity={kael.activity} steps={kael.steps} tasks={kael.tasks} approvals={kael.approvals} busy={kael.running} processingTaskId={kael.processingTaskId} topInset={attention !== null ? attentionHeight : noticeHeight} onDecide={kael.decide} composerError={(guestBlocked || composerError === stillReplying && !kaelRunning ? null : composerError) ?? (kaelOpening !== null && !kaelOpening.failed ? localize('Đang mở cuộc trò chuyện…', "Opening conversation…") : null)} failure={failure} onRecover={recover} onClearComposerError={() => setComposerError(null)} conversationKey={conversationKey} draftImages={draftImages} onDraftImagesChange={changeDraftImages} onCommunity={openCommunity} onMe={openMe} navTab={navTab}/>
        </SwipeView>
      </KeyboardAvoidingView>
    </SafeAreaView>
    {kaelUserId !== null && scope === memoryScope && <KaelMemorySettings key={scope} userId={kaelUserId} mode={kaelMode} onClose={() => setMemoryScope(null)}/>}
    <Sidebar visible={drawerOpen} drag={drawerDrag} onClose={() => setDrawerOpen(false)} onNavigate={navigate} onSelectService={openService} recentSessions={recentSessions} profileName={sidebarName} profileDetails={identity.details} profileAvatarUri={identity.avatar?.uri} profileAvatarHeaders={identity.avatar?.headers} badges={badges} workerProfile={workerProfile} inviteUserId={access.userId ?? undefined} onSetAccepting={setAccepting} activeSessionId={kael.conversationId ?? undefined} onOpenSession={openSession} sessionHandlers={sessionHandlers} sessionsStatus={sessions.status} sessionQuery={sessions.query} onSessionQuery={sessions.setQuery} archivedView={sessions.archived} onToggleArchivedView={() => sessions.setArchived(!sessions.archived)} onRetrySessions={sessions.reload} onRefreshSessions={sessions.reload} mode={access.phase === 'worker' ? 'worker' : access.phase === 'guest' ? 'guest' : 'client'} modePending={access.pendingMode === 'worker'} modeNotice={access.notice} onModeSelect={mode => {
      if (access.phase === 'guest') signIn(mode);
      else access.switchMode(mode);
    }} onModeCancel={access.cancelModeRequest} onDismissModeNotice={access.dismissNotice}/>
    <NotificationBanner notice={bannerNotice} onOpen={openBanner} onDismiss={dismissBanner} onHold={holdBanner}/>
    <TrailLayer place="home"/>
  </OnboardingTargetsProvider>;
}


export function HorizonRoute() {
  const localize = useLocalizedCopy();
  const access = useAccess();
  const settling = isSettling(access.phase);
  const owner = access.userId ?? 'guest';
  const [openedAs, setOpenedAs] = useState<string | null>(null);
  if (!settling && openedAs === null) setOpenedAs(owner);
  if (settling && (openedAs !== null || access.horizonDraftLocked)) return <EntryRedirect pending={renderPending}/>;
  if (access.horizonDraftLocked) return <SafeAreaView style={styles.locked}>
    <Text style={styles.lockedTitle}>{localize("Không thể mở bản nháp", "Could not open your draft")}</Text>
    <Text style={styles.lockedBody}>{localize("Cần xác minh tài khoản trước khi khôi phục bản nháp.", "Verify your account before restoring the draft.")}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={localize("Thử xác minh lại", "Try verifying again")} disabled={access.identityPending} onPress={access.recheck} style={styles.lockedAction}><Text style={styles.lockedActionText}>{access.identityPending ? localize('Đang xác minh…', "Verifying…") : localize('Thử lại', "Try again")}</Text></Pressable>
  </SafeAreaView>;
  return <HorizonEntry key={openedAs === null || openedAs === owner ? 'opening' : owner} />;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  fill: { flex: 1 },
  aboveBanner: { zIndex: horizonLayout.conversationMenu.layer },
  locked: { flex: 1, backgroundColor: colors.bg, padding: horizonLayout.horizonEntry.placeholderPadding, justifyContent: 'center' },
  lockedTitle: { fontSize: horizonLayout.horizonEntry.placeholderTitleFontSize, color: colors.label, fontWeight: horizonLayout.horizonEntry.placeholderTitleFontWeight },
  lockedBody: { color: colors.muted, marginTop: horizonLayout.horizonEntry.placeholderBodyMarginTop, fontSize: horizonLayout.horizonEntry.placeholderBodyFontSize, lineHeight: horizonLayout.horizonEntry.placeholderBodyLineHeight },
  lockedAction: { marginTop: horizonLayout.horizonEntry.placeholderBodyMarginTop, minHeight: horizonLayout.modePicker.closeSize, justifyContent: 'center' },
  lockedActionText: { color: colors.mint, fontSize: horizonLayout.horizonEntry.placeholderBodyFontSize },
});
