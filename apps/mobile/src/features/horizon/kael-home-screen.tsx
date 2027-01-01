import { useOnboardingTarget } from '@/features/onboarding';
import { kaelTabBarHostPadding } from '@/features/shared';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps, ComponentRef } from 'react';
import { Animated, AppState, Easing, Keyboard, Platform, Share, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollViewInstance } from 'react-native';
import { horizonLayout } from '@/theme/layout';
import { horizonColors as colors } from '@/theme/palette';
import type { KaelApproval, KaelQuestion, KaelTask } from '@/features/shared';
import { ChatComposer, type ComposerAutonomy } from './chat-composer';
import { ChatHistory, recentQuestions } from './chat-history';
import type { ChatHistoryEntry } from './chat-history';
import type { FeedbackKind, FeedbackReason } from './message-actions';
import { ReplyRow, UserRow } from './kael-message-rows';
import type { ReplyRowHandlers } from './kael-message-rows';
import { useKaelSpeech } from './kael-speech';
import { isDecisionEcho } from './use-kael-conversation';
import type { KaelChatMessage, KaelRunStep } from './use-kael-conversation';
import { ChatMarker } from './chat-marker';
import { chatDayBetween, type ChatDay } from './message-time';
import { openRequestDraft } from './request-draft';
import { PhotoRequestCard, type PhotoBox } from './photo-request-card';
import { RequestSummary } from './request-summary';
import type { ComposerImage } from './composer-media';
import { ConversationMenu } from './conversation-menu';
import type { ConversationMenuItem } from './conversation-menu';
import { KaelFailureNote, type KaelFailure } from './kael-failure-note';
import { KaelIntro } from './kael-intro';
import { expressionForKael, useKaelLiveState } from './kael-live-state';
import { kaelIntroSession } from './kael-intro-session';
import { KaelChatNav } from './kael-nav';
import type { KaelPhase, KaelPhaseIssue } from './kael-phase';
import { useKaelMotion, useReduceMotion } from './kael-motion';
import { KaelProgressSheet } from './kael-progress-sheet';
import type { KaelProgress } from './kael-progress';
import { shareConversation, shareNotices } from './conversation-share';
import { KaelApprovalCard, KaelRunActivity, KaelTaskList } from './kael-run-panels';
import type { CitationResolver } from './citation-resolver';
import { isKaelThinking, KaelThinkingRow } from './kael-thinking-row';
import { KaelStage } from './kael-stage';
import { KaelTabBar, type KaelNavTab } from './kael-tab-bar';
import { ScrollEdgeFade } from './scroll-edge-fade';
import { contentChanged, dragBegan, initialAnchor, keyboardSettled, keyboardStarted, messageSent, scrolled, sessionRestored, viewportChanged } from './kael-scroll-anchor';
import type { Transition } from './kael-scroll-anchor';

const metrics = horizonLayout.kaelCompanion;
const intro = horizonLayout.kaelIntro;
const bubbles = horizonLayout.kaelHomeScreen;
const mascotClearance = Math.max(0, metrics.companionWidth * metrics.plushAspectRatio - metrics.companionSeatOverlap);

type Props = {
  settling?: boolean;
  covered?: boolean;
  sessionTitle?: string | null;
  input: string;
  onInput: (value: string) => void;
  onSubmit: (images: readonly ComposerImage[]) => void;
  composerError: string | null;
  failure?: KaelFailure | null;
  onRecover?: () => void | Promise<void>;
  onClearComposerError: () => void;
  draftImages?: readonly ComposerImage[];
  onDraftImagesChange?: (images: readonly ComposerImage[]) => void;
  mediaOwnerId?: string | null;
  autonomy?: ComposerAutonomy;
  composerOpen?: boolean;
  resolveCitations?: CitationResolver;
  draftLocked?: boolean;
  conversationKey: number;
  kaelPhase?: KaelPhase | null;
  kaelPhaseIssue?: KaelPhaseIssue | null;
  requestProgress?: KaelProgress | null;
  onMenu: () => void;
  onOptionsOpen?: (open: boolean) => void;
  onMemory?: () => void;
  onNew: () => void;
  messages: KaelChatMessage[];
  question?: KaelQuestion | null;
  photoBox?: PhotoBox | null;
  onAnswer?: (answer: string) => void;
  onRate?: (message: KaelChatMessage, rating: FeedbackKind | null, reason: FeedbackReason | null) => Promise<boolean>;
  onRegenerate?: (message: KaelChatMessage) => void;
  activity?: string | null;
  steps?: readonly KaelRunStep[];
  tasks?: readonly KaelTask[];
  approvals?: readonly KaelApproval[];
  busy?: boolean;
  onDecide?: (approval: KaelApproval, approve: boolean) => void;
  topInset?: number;
  processingTaskId?: string | null;
  suggestion?: string | null;
  receipt?: string | null;
  opening?: boolean;
  onCommunity?: () => void;
  onMe?: () => void;
  navTab?: KaelNavTab;
};

const SteadyIntro = memo(function SteadyIntro(props: ComponentProps<typeof KaelIntro>) { return <KaelIntro {...props}/>; });
const SteadyStage = memo(function SteadyStage(props: ComponentProps<typeof KaelStage>) { return <KaelStage {...props}/>; });
const SteadyComposer = memo(function SteadyComposer(props: ComponentProps<typeof ChatComposer>) { return <ChatComposer {...props}/>; });
const SteadyNav = memo(function SteadyNav(props: ComponentProps<typeof KaelChatNav>) { return <KaelChatNav {...props}/>; });

function sameQuestions(before: readonly ChatHistoryEntry[], after: readonly ChatHistoryEntry[]): boolean {
  return before.length === after.length && before.every((entry, index) => entry.id === after[index]?.id && entry.text === after[index]?.text && entry.sentAt === after[index]?.sentAt);
}

const noTasks: readonly KaelTask[] = [];
const noApprovals: readonly KaelApproval[] = [];
const noSteps: readonly KaelRunStep[] = [];

function chatDays(messages: readonly KaelChatMessage[]): ReadonlyMap<string, ChatDay> {
  const days = new Map<string, ChatDay>();
  let previous: number | null = null;
  for (const message of messages) {
    if (message.sentAt === undefined) continue;
    const day = chatDayBetween(previous, message.sentAt);
    if (day !== null) days.set(message.id, day);
    previous = message.sentAt;
  }
  return days;
}

export function KaelHomeScreen({ settling = false, covered = false, input, onInput, onSubmit, onMenu, onOptionsOpen, onMemory, onNew, messages, question = null, photoBox = null, onAnswer, onRate, onRegenerate, composerError, failure = null, onRecover, onClearComposerError, conversationKey, kaelPhase = null, kaelPhaseIssue = null, requestProgress, draftImages, onDraftImagesChange, mediaOwnerId, autonomy, composerOpen = false, resolveCitations, draftLocked, activity = null, steps = noSteps, tasks = noTasks, approvals = noApprovals, busy = false, onDecide, topInset = 0, processingTaskId = null, sessionTitle = null, suggestion = null, receipt = null, opening = false, onCommunity, onMe, navTab = 'chat' }: Props) {
  const localize = useLocalizedCopy();
  const speech = useKaelSpeech();
  const pendingConfirmation = approvals.some(approval => approval.kind === 'confirm');
  const reduceMotion = useReduceMotion();
  const [inset] = useState(() => new Animated.Value(topInset));
  const conversationRef = useRef<ScrollViewInstance>(null);
  const anchor = useRef(initialAnchor());
  const lastMessage = messages[messages.length - 1];
  const sentCount = messages.length;
  const pendingFrame = useRef<number | null>(null);
  const cancelPendingScroll = useCallback(() => {
    if (pendingFrame.current === null) return;
    cancelAnimationFrame(pendingFrame.current);
    pendingFrame.current = null;
  }, []);
  const holdUntil = useRef(0);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelHold = useCallback(() => {
    if (holdTimer.current === null) return;
    clearTimeout(holdTimer.current);
    holdTimer.current = null;
  }, []);
  const queueFrame = useCallback(() => {
    if (pendingFrame.current !== null) return;
    pendingFrame.current = requestAnimationFrame(() => {
      pendingFrame.current = null;
      conversationRef.current?.scrollToEnd({ animated: false });
    });
  }, []);
  const run = useCallback((next: Transition) => {
    anchor.current = next.state;
    const { command } = next;
    if (command === null) return;
    if (command.animated) {
      cancelPendingScroll();
      cancelHold();
      holdUntil.current = Date.now() + metrics.sendScrollHold;
      conversationRef.current?.scrollToEnd(command);
      return;
    }
    const remaining = holdUntil.current - Date.now();
    if (remaining <= 0) {
      queueFrame();
      return;
    }
    if (holdTimer.current !== null) return;
    holdTimer.current = setTimeout(() => { holdTimer.current = null; queueFrame(); }, remaining);
  }, [cancelPendingScroll, cancelHold, queueFrame]);
  useEffect(() => () => { cancelPendingScroll(); cancelHold(); }, [cancelPendingScroll, cancelHold]);
  useEffect(() => {
    if (lastMessage?.role === 'user') anchor.current = messageSent(anchor.current);
  }, [lastMessage?.role, sentCount]);
  useEffect(() => {
    run(sessionRestored(anchor.current));
  }, [conversationKey, run]);
  const trackScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    anchor.current = scrolled(anchor.current, { offset: contentOffset.y, content: contentSize.height, viewport: layoutMeasurement.height }, metrics.followThreshold);
  };
  const followContent = (_width: number, height: number) => run(contentChanged(anchor.current, height, metrics.followThreshold, reduceMotion));
  const followViewport = (event: LayoutChangeEvent) => run(viewportChanged(anchor.current, event.nativeEvent.layout.height, metrics.followThreshold));
  useEffect(() => {
    const slide = Animated.timing(inset, { toValue: topInset, duration: reduceMotion ? 0 : metrics.insetDuration, easing: Easing.bezier(0.23, 1, 0.32, 1), useNativeDriver: false });
    slide.start();
    return () => slide.stop();
  }, [inset, reduceMotion, topInset]);
  const hasConversation = messages.length > 0;
  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [chatActive, setChatActive] = useState(() => hasConversation || kaelIntroSession.hasPlayed());
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuNotice, setMenuNotice] = useState<string | null>(null);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const optionsOpen = menuOpen || timelineOpen;
  useEffect(() => { onOptionsOpen?.(optionsOpen); }, [optionsOpen, onOptionsOpen]);
  const [rootHeight, setRootHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);
  const rootRef = useRef<ComponentRef<typeof View>>(null);
  const footerRef = useRef<ComponentRef<typeof View>>(null);
  const remeasure = useCallback(() => {
    rootRef.current?.measure((_x, _y, _width, height) => { if (height > 0) setRootHeight(height); });
    footerRef.current?.measure((_x, _y, _width, height) => { if (height > 0) setFooterHeight(height); });
  }, []);
  useEffect(() => {
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    const stopWatchdog = () => {
      if (watchdog === null) return;
      clearTimeout(watchdog);
      watchdog = null;
    };
    const settle = () => { stopWatchdog(); remeasure(); run(keyboardSettled(anchor.current)); };
    const begin = () => {
      cancelPendingScroll();
      anchor.current = keyboardStarted(anchor.current, metrics.followThreshold);
      stopWatchdog();
      watchdog = setTimeout(settle, metrics.keyboardSettleTimeout);
    };
    const subscriptions = [
      ...(Platform.OS === 'ios' ? [Keyboard.addListener('keyboardWillShow', begin), Keyboard.addListener('keyboardWillHide', begin), Keyboard.addListener('keyboardWillChangeFrame', begin), Keyboard.addListener('keyboardDidChangeFrame', settle)] : []),
      Keyboard.addListener('keyboardDidShow', settle),
      Keyboard.addListener('keyboardDidHide', settle),
      AppState.addEventListener('change', state => { if (state === 'active') settle(); }),
    ];
    return () => { stopWatchdog(); subscriptions.forEach(subscription => subscription.remove()); };
  }, [remeasure, run, cancelPendingScroll]);
  const { progress, landing, reaction, react } = useKaelMotion(chatActive, reduceMotion);
  const { state: kaelState, moment: kaelMoment, cue, noteVoice, noteTyping, noteReveal } = useKaelLiveState({
    conversationKey, messages, busy, steps, tasks, approvals, question, photosRequested: photoBox !== null, failure, composerError, processingTaskId, phase: kaelPhase, phaseIssue: kaelPhaseIssue,
    progress: requestProgress ?? null, receipt, imageCount: draftImages?.length ?? 0, opening,
  });
  const expression = expressionForKael(kaelPhase, kaelState);
  const previousExpression = useRef(expression);

  const [seenConversation, setSeenConversation] = useState(hasConversation);
  if (seenConversation !== hasConversation) {
    setSeenConversation(hasConversation);
    if (hasConversation) setChatActive(true);
  }

  const [seenKey, setSeenKey] = useState(conversationKey);
  if (seenKey !== conversationKey) {
    setSeenKey(conversationKey);
    setChatActive(true);
    setTimelineOpen(false);
  }

  useEffect(() => {
    if (chatActive) kaelIntroSession.markPlayed();
  }, [chatActive]);

  const enterChat = useCallback(() => setChatActive(true), []);
  const [appearedAt, setAppearedAt] = useState<number | null>(null);
  const noteAppeared = useCallback(() => setAppearedAt(at => at ?? Date.now()), []);
  useEffect(() => {
    if (chatActive || settling) return undefined;
    const wait = appearedAt === null ? intro.pictureAfter + metrics.introAutoEnterDelay : appearedAt + metrics.introAutoEnterDelay - Date.now();
    const timer = setTimeout(enterChat, Math.max(0, wait));
    return () => clearTimeout(timer);
  }, [appearedAt, chatActive, enterChat, settling]);

  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!settling) return undefined;
    const timer = setTimeout(() => setSlow(true), intro.patience);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [settling]);

  useEffect(() => {
    if (previousExpression.current === expression) return;
    previousExpression.current = expression;
    if (chatActive && expression !== null) react();
  }, [chatActive, expression, react]);

  const safeArea = useSafeAreaInsets();
  const [keyboardShown, setKeyboardShown] = useState(false);
  useEffect(() => {
    const showing = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboardShown(true));
    const hiding = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardShown(false));
    return () => { showing.remove(); hiding.remove(); };
  }, []);
  const footerBottom = keyboardShown ? metrics.footerBottomInset : kaelTabBarHostPadding(safeArea.bottom);

  const seatTarget = useOnboardingTarget('kael-seat');
  const seatTop =rootHeight > 0 && footerHeight > 0 ? Math.max(0, rootHeight - footerHeight) : null;
  const mascotDocked = seatTop === null || seatTop - metrics.navHeight - topInset - mascotClearance >= metrics.conversationMinHeight;
  const recent = recentQuestions(messages);
  const [history, setHistory] = useState(recent);
  if (!sameQuestions(history, recent)) setHistory(recent);
  const conversationBottom = footerHeight + (mascotDocked ? mascotClearance : 0);

  const toggleMenu = useCallback(() => setMenuOpen(open => !open), []);
  const notify = (message: string) => setMenuNotice(message);
  const startNew = () => { setMenuOpen(false); setMenuNotice(null); onNew(); };
  const share = async () => {
    const outcome = await shareConversation(messages);
    if (outcome !== 'shared' && outcome !== 'cancelled') notify(shareNotices[outcome]);
  };
  const copyText = async (text: string): Promise<boolean> => {
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        return true;
      }
      await Share.share({ message: text });
      return false;
    } catch {
      notify(localize('Thiết bị này chưa sao chép được.', "This device cannot copy the conversation."));
      return false;
    }
  };
  const latest = useRef({ copyText, onRate, onRegenerate, onAnswer, speech, onInput, onSubmit, onClearComposerError });
  useLayoutEffect(() => { latest.current = { copyText, onRate, onRegenerate, onAnswer, speech, onInput, onSubmit, onClearComposerError }; });
  const changeInput = useCallback((value: string) => { setMenuNotice(null); noteTyping(); latest.current.onInput(value); }, [noteTyping]);
  const submitInput = useCallback((images: readonly ComposerImage[]) => { setChatActive(true); latest.current.onSubmit(images); }, []);
  const mediaChanged = useCallback(() => { setMenuNotice(null); latest.current.onClearComposerError(); }, []);
  const rowHandlers = useMemo<ReplyRowHandlers>(() => ({
    onCopy: text => latest.current.copyText(text),
    onRate: async (message, rating, reason) => {
      const saved = await (latest.current.onRate?.(message, rating, reason) ?? false);
      if (saved && rating !== null) cue(rating === 'up' ? 'love' : 'confused');
      return saved;
    },
    onRegenerate: message => latest.current.onRegenerate?.(message),
    onSpeak: (id, text) => latest.current.speech.toggle(id, text),
    onToggleSelect: id => setSelectingId(current => current === id ? null : id),
    onAnswer: answer => latest.current.onAnswer?.(answer),
    onReveal: noteReveal,
  }), [cue, noteReveal]);
  const days = chatDays(messages);
  const draft = busy || draftLocked || question !== null || photoBox !== null || !onAnswer ? null : openRequestDraft(tasks, approvals);
  const fillDraft = (label: string) => changeInput(input.trim() === '' ? `${label}: ` : `${input.trimEnd()}\n${label}: `);
  const menuItems: readonly ConversationMenuItem[] = [
    { id: 'new', label: localize('Trò chuyện mới', "New conversation"), icon: 'compose', onPress: startNew },
    { id: 'share', label: localize('Chia sẻ', "Share"), icon: 'share', onPress: share },
    ...(requestProgress === undefined ? [] : [{ id: 'timeline', label: localize('Tiến độ', "Progress"), icon: 'clock' as const, onPress: () => setTimelineOpen(true) }]),
    ...(onMemory ? [{ id: 'memory', label: localize('Bộ nhớ Kael', "Kael memory"), icon: 'memory' as const, onPress: () => { setMenuOpen(false); onMemory(); } }] : []),
  ];
  const firstUserMessage = messages.find(m => m.role === 'user');
  const title = sessionTitle?.trim() || firstUserMessage?.text.trim() || localize('Cuộc trò chuyện mới', "New conversation");
  const chatOpacity = progress.interpolate({ inputRange: [0, metrics.chatFadeStart, 1], outputRange: [0, 0, 1] });
  const chatShift = progress.interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 0 : metrics.chatEnterOffset, 0] });

  return <><View ref={rootRef} testID="kael-home-layout" style={styles.root} onLayout={event => setRootHeight(event.nativeEvent.layout.height)}>
    <Animated.View testID="kael-conversation-layer" pointerEvents={chatActive ? 'box-none' : 'none'} style={[styles.layer, { opacity: chatOpacity, transform: [{ translateY: chatShift }] }]}>
      <Animated.View testID="kael-conversation-viewport" style={styles.viewport}>
      <Animated.ScrollView testID="kael-conversation" ref={conversationRef} onContentSizeChange={followContent} onLayout={followViewport} onScroll={trackScroll} onScrollBeginDrag={() => { cancelPendingScroll(); cancelHold(); anchor.current = dragBegan(anchor.current); }} scrollEventThrottle={metrics.scrollThrottle} style={styles.conversation} contentContainerStyle={[styles.conversationContent, { paddingBottom: bubbles.chatContentPaddingBottom + conversationBottom }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Animated.View testID="kael-conversation-header-space" style={{ height: Animated.add(inset, metrics.navHeight - metrics.chatGap) }}/>
        {messages.map((m, index) => {
          const day = days.get(m.id);
          const marker = day === undefined ? null : <ChatMarker label={day.kind === 'date' ? day.text : day.kind === 'today' ? localize('Hôm nay', 'Today') : localize('Hôm qua', 'Yesterday')}/>;
          if (m.role === 'user') return <Fragment key={m.id}>{marker}<UserRow message={m} userId={mediaOwnerId}/></Fragment>;
          const isLast = m.id === lastMessage?.id;
          const asked = messages[index - 1];
          const canRegenerate = Boolean(onRegenerate) && isLast && !busy && !pendingConfirmation;
          return <Fragment key={m.id}>{marker}<ReplyRow
            message={m}
            running={busy && isLast}
            latest={isLast}
            askedAt={m.arrivedAt === undefined ? undefined : asked?.sentAt}
            failureShown={failure !== null && !busy && isLast}
            canRegenerate={canRegenerate}
            canRetry={canRegenerate && asked?.role === 'user' && !isDecisionEcho(asked.text)}
            canRate={Boolean(onRate) && (m.runId !== undefined || m.storedId !== undefined)}
            speechAvailable={speech.available}
            speaking={speech.speakingId === m.id}
            speechFailed={speech.failed && speech.speakingId === null}
            canSelect={Boolean(onAnswer)}
            selecting={selectingId === m.id}
            question={isLast && !busy && onAnswer ? question : null}
            resolveCitations={resolveCitations}
            handlers={rowHandlers}/></Fragment>;
        })}
        {failure !== null && !busy && <KaelFailureNote key={failure.message} failure={failure} onRecover={onRecover}/>}
        {photoBox !== null && <PhotoRequestCard key={photoBox.request.id} {...photoBox} disabled={busy}/>}
        {draft !== null && onAnswer && <RequestSummary draft={draft} onFill={fillDraft} onContinue={() => onAnswer(localize('Đủ thông tin rồi, mở bước xác nhận gửi giúp tôi.', 'The details are complete. Please open the confirmation step.'))}/>}
        <KaelTaskList tasks={draft === null ? tasks : tasks.filter(task => task.id !== draft.taskId)} processingTaskId={processingTaskId} processingLabel={busy ? activity : null} idle={!busy && !isKaelThinking(kaelPhase) && activity === null} approvals={approvals}/>
        {onDecide && approvals.map(approval => <KaelApprovalCard key={approval.id} approval={approval} userId={mediaOwnerId} disabled={busy} onDecide={onDecide}/>)}
        {isKaelThinking(kaelPhase) ? <KaelThinkingRow phase={kaelPhase} issue={kaelPhaseIssue}/> : activity !== null && <KaelRunActivity label={activity} steps={steps}/>}
      </Animated.ScrollView>
      </Animated.View>
    </Animated.View>
    {chatActive && <ScrollEdgeFade testID="kael-edge-top" edge="top" solid={topInset} fade={metrics.navHeight + metrics.edgeFade.top}/>}
    {chatActive && footerHeight > 0 && <ScrollEdgeFade testID="kael-edge-bottom" edge="bottom" solid={footerHeight} fade={metrics.edgeFade.bottom}/>}
    <SteadyIntro progress={progress} stageHeight={rootHeight} footerHeight={footerHeight} interactive={!chatActive} reduceMotion={reduceMotion} onEnter={enterChat}/>
    <SteadyStage progress={progress} landing={landing} reaction={reaction} expression={expression} nod={kaelPhase === 'completed'} state={slow ? 'connecting' : kaelState} moment={kaelMoment} seatHeight={footerHeight > 0 ? footerHeight : null} stageHeight={rootHeight > 0 ? rootHeight : null} hidden={chatActive && !mascotDocked} covered={covered} onAppear={noteAppeared}/>
    {chatActive && mascotDocked && footerHeight > 0 && history.length > 0 && <View testID="kael-history-dock" style={[styles.historyDock, { bottom: footerHeight + metrics.historyDockGap }]}>
      <ChatHistory entries={history} onPick={changeInput} disabled={draftLocked}/>
    </View>}
    {chatActive && mascotDocked && footerHeight > 0 && <View {...seatTarget} pointerEvents="none" style={[styles.seat, { bottom: footerHeight }]}/>}
    <View ref={footerRef} testID="kael-footer-layout" style={[styles.footer, { paddingBottom: footerBottom }]} onLayout={event => setFooterHeight(event.nativeEvent.layout.height)}>
      <SteadyComposer key={conversationKey} value={input} onChange={changeInput} onSubmit={submitInput} error={composerError ?? menuNotice} besideHistory={hasConversation} onMediaChange={mediaChanged} onListening={noteVoice} initialImages={draftImages} autonomy={autonomy} holdOpen={composerOpen} onImagesChange={onDraftImagesChange} mediaExternallyManaged={Boolean(onDraftImagesChange)} locked={draftLocked} suggestion={busy || question !== null || approvals.length > 0 ? null : suggestion}/>
      {!keyboardShown && onCommunity && onMe && <KaelTabBar active={navTab} onCommunity={onCommunity} onMe={onMe}/>}
    </View>
    {chatActive && <SteadyNav title={title} onMenu={onMenu} onOptions={toggleMenu}/>}
  </View>
  <KaelProgressSheet open={timelineOpen} progress={requestProgress ?? null} bottomOffset={footerHeight + metrics.progressBottomInset} statusBarHeight={safeArea.top} onClose={() => setTimelineOpen(false)}/>
  {menuOpen && <ConversationMenu title={title} items={menuItems} statusBarHeight={safeArea.top} onClose={() => setMenuOpen(false)}/>}
  </>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, justifyContent: 'flex-end', overflow: 'hidden' },
  layer: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  viewport: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  conversation: { position: 'absolute', top: 0, left: metrics.conversationSideInset, right: metrics.conversationSideInset, bottom: 0 },
  conversationContent: { gap: metrics.chatGap, paddingTop: metrics.conversationTop, paddingBottom: bubbles.chatContentPaddingBottom },
  footer: { paddingHorizontal: metrics.composerSideInset, paddingBottom: metrics.footerBottomInset },
  seat: { position: 'absolute', left: metrics.companionLeft, width: metrics.companionWidth, height: mascotClearance },
  historyDock: { position: 'absolute', right: metrics.composerSideInset + horizonLayout.chatComposer.framePadding },
});
