import * as Crypto from 'expo-crypto';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { kaelImageUploadNotice, loadKaelConversation, openKaelConversation, setKaelFeedback, streamKaelTurn, uploadKaelImage, type KaelApproval, type KaelConversationSnapshot, type KaelEvent, type KaelFailureCode, type KaelFeedbackRating, type KaelFeedbackReason, type KaelImage, type KaelMode, type KaelPhotoRequest, type KaelQuestion, type KaelTask, type KaelTaskStatus, type KaelToolOutcome, type KaelTurnAction, type KaelTurnOutcome } from '@/features/shared';
import type { Language } from '@/lib/preferences';
import { usePreferences } from '@/lib/preferences-provider';

import { kaelFailureMessage } from './kael-failure-copy';

export type KaelChatMessage = { id: string; role: 'user' | 'assistant'; text: string; incomplete?: boolean; runId?: string; storedId?: string; sentAt?: number; arrivedAt?: number; mediaId?: string; mediaIds?: readonly string[]; localImageUri?: string; localImageUris?: readonly string[]; imageDelivery?: 'uploading' | 'admitting' | 'unconfirmed' };

export type KaelRunStep = Readonly<{ id: string; tool: string; label: string; outcome: KaelToolOutcome | null; reason?: 'invalid_arguments' | 'quantity_already_given' }>;

export type KaelRecoveryKind = 'retry' | 'continue' | 'reload' | 'settings';

export type KaelRecovery = Readonly<{ kind: KaelRecoveryKind; text: string | null; replaces: string | null; requestId?: string }>;

export type KaelConversationState = {
  messages: KaelChatMessage[];
  activity: string | null;
  steps: readonly KaelRunStep[];
  tasks: KaelTask[];
  approvals: KaelApproval[];
  notice: string | null;
  recovery: KaelRecovery | null;
  running: boolean;
  conversationId: string | null;
  processingTaskId: string | null;
  receipt: string | null;
  question: KaelQuestion | null;
  photoRequest: KaelPhotoRequest | null;
  suggestion: string | null;
  consentRequired: boolean;
};

type Streamer = typeof streamKaelTurn;
type FeedbackWriter = typeof setKaelFeedback;
type Loader = (userId: string, mode: KaelMode, signal: AbortSignal) => Promise<KaelConversationSnapshot>;
type Opener = (userId: string, mode: KaelMode, conversationId: string, signal: AbortSignal) => Promise<KaelConversationSnapshot>;

export type KaelOpening = { id: string; failed: boolean };

const idleState: KaelConversationState = { messages: [], activity: null, steps: [], tasks: [], approvals: [], notice: null, recovery: null, running: false, conversationId: null, processingTaskId: null, receipt: null, question: null, photoRequest: null, suggestion: null, consentRequired: false };
const interruptedNotice = 'Kết nối bị gián đoạn. Câu trả lời có thể chưa đầy đủ.';
const unverifiedNotice = 'Mất kết nối, chưa tải lại được cuộc trò chuyện.';
const unconfirmedNotice = 'Chưa rõ Kael đã trả lời xong chưa.';
const undeliveredNotice = 'Mất kết nối nên Kael chưa nhận được tin nhắn này.';
const restoreFailedNotice = 'Chưa tải lại được cuộc trò chuyện trước.';
const stillRunningNotice = 'Kael vẫn đang xử lý. Mở lại sau ít phút.';
const busyLabel = 'Kael đang xử lý';
const reload: KaelRecovery = { kind: 'reload', text: null, replaces: null };

export function isDecisionEcho(text: string): boolean {
  return /^(Xác nhận|Không thực hiện|Kiểm tra lại): |^Mình (gửi [1-3] ảnh hiện trường|bỏ qua bước gửi ảnh)\.$/.test(text);
}

export type ScenePhoto = Readonly<{ mediaId: string; uri: string }>;

type Interrupted = { afterMessageId: string | null; userOrdinal: number; text: string | null; mediaId?: string };
type Turn = Readonly<{ requestId: string; assistantId: string; userMessageId: string; text: string | null }>;
type ImageAttempt = { userId: string; mode: KaelMode; uri: string; text: string; conversationId: string | null; requestId: string; mediaId?: string; admittedId?: string };

function stillOpen(approval: KaelApproval, status: KaelTaskStatus): boolean {
  return approval.kind === 'reconcile' || status === 'waiting_for_approval';
}

function accountChecks(approvals: readonly KaelApproval[]): KaelApproval[] {
  return approvals.filter(approval => approval.kind === 'reconcile');
}

function unexpired(approval: KaelApproval): boolean {
  return approval.expires_at === null || Date.parse(approval.expires_at) > Date.now();
}

function recoveryFrom(code: KaelFailureCode, turn: Turn, admitted: boolean): KaelRecovery | null {
  const resend = { text: turn.text, replaces: admitted ? null : turn.userMessageId };
  if (code === 'internal') return { kind: 'reload', ...resend };
  if (code === 'consent_required') return { kind: 'settings', ...resend };
  if (turn.text === null || code === 'unauthenticated' || code === 'approval_invalid' || code === 'cancelled') return null;
  return { kind: code === 'budget_exhausted' && admitted ? 'continue' : 'retry', ...resend };
}

function applyEvent(state: KaelConversationState, event: KaelEvent, turn: Turn, language: Language): KaelConversationState {
  const { assistantId } = turn;
  switch (event.type) {
    case 'run_started':
      return { ...state, conversationId: event.conversation_id };
    case 'message_delta': {
      const existing = state.messages.find(message => message.id === assistantId);
      const messages = existing
        ? state.messages.map(message => (message.id === assistantId ? { ...message, text: message.text + event.text } : message))
        : [...state.messages, { id: assistantId, role: 'assistant' as const, text: event.text, runId: event.run_id, arrivedAt: Date.now() }];
      return { ...state, messages, activity: busyLabel };
    }
    case 'tool_started':
      return { ...state, activity: event.label, steps: [...state.steps.filter(step => step.id !== event.call_id), { id: event.call_id, tool: event.tool, label: event.label, outcome: null }] };
    case 'tool_completed':
      return { ...state, activity: busyLabel, steps: state.steps.map(step => step.id === event.call_id ? { ...step, outcome: event.outcome, reason: event.reason } : step), receipt: event.tool === 'service_request_submit' && event.outcome === 'succeeded' ? event.call_id : state.receipt };
    case 'task_updated': {
      const others = state.tasks.filter(task => task.id !== event.task.id);
      const waiting = event.task.status === 'running' || event.task.status === 'waiting_for_input';
      return { ...state, photoRequest: state.photoRequest?.taskId === event.task.id && !waiting ? null : state.photoRequest, tasks: [...others, event.task], approvals: state.approvals.filter(item => item.task_id !== event.task.id || stillOpen(item, event.task.status)) };
    }
    case 'approval_required':
      return { ...state, approvals: [...state.approvals.filter(item => item.task_id !== event.approval.task_id), event.approval] };
    case 'question':
      return { ...state, question: event.question };
    case 'photo_request':
      return { ...state, photoRequest: event.photoRequest };
    case 'run_completed': {
      const existing = state.messages.some(message => message.id === assistantId);
      const messages = existing
        ? state.messages.map(message => (message.id === assistantId ? { ...message, text: event.text, incomplete: false, runId: event.run_id } : message))
        : event.text ? [...state.messages, { id: assistantId, role: 'assistant' as const, text: event.text, runId: event.run_id, arrivedAt: Date.now() }] : state.messages;
      return { ...state, messages, activity: null, running: false, processingTaskId: null, suggestion: event.suggestion ?? null };
    }
    case 'run_failed':
      return {
        ...state,
        messages: event.code === 'approval_invalid' ? state.messages : state.messages.map(message => (message.id === assistantId ? { ...message, incomplete: true } : message)),
        activity: null,
        running: false,
        processingTaskId: null,
        notice: kaelFailureMessage(event.code, language),
        recovery: event.code === 'budget_exhausted' && !event.retryable ? null : recoveryFrom(event.code, turn, true),
      };
  }
}

function settle(state: KaelConversationState, outcome: KaelTurnOutcome, turn: Turn, started: boolean, language: Language): KaelConversationState {
  if (outcome.kind === 'terminal') return state;
  const base = { ...state, activity: null, running: false, processingTaskId: null };
  if (outcome.kind === 'refused') return { ...base, notice: kaelFailureMessage(outcome.code, language), recovery: outcome.code === 'budget_exhausted' && !outcome.retryable ? null : recoveryFrom(outcome.code, turn, false), consentRequired: outcome.code === 'consent_required' };
  if (outcome.kind === 'cancelled') return base;
  const unsent: KaelRecovery = started || turn.text === null ? reload : { kind: 'reload', text: turn.text, replaces: turn.userMessageId, requestId: turn.requestId };
  return { ...base, notice: interruptedNotice, recovery: unsent, messages: state.messages.map(message => (message.id === turn.assistantId ? { ...message, incomplete: true } : message)) };
}

const interruptionNotices: readonly (string | null)[] = [interruptedNotice, unverifiedNotice, unconfirmedNotice, undeliveredNotice, stillRunningNotice];

function neverStored(snapshot: KaelConversationSnapshot, interrupted: Interrupted): boolean {
  const anchor = snapshot.messages.findIndex(message => message.id === interrupted.afterMessageId);
  return !snapshot.messages.slice(anchor + 1).some(message => message.role === 'user' && message.text === interrupted.text);
}

function replyTo(snapshot: KaelConversationSnapshot, interrupted: Interrupted): 'complete' | 'partial' | 'missing' | 'unmatched' {
  const anchor = interrupted.afterMessageId === null ? -1 : snapshot.messages.findIndex(message => message.id === interrupted.afterMessageId);
  if (!interrupted.mediaId && interrupted.afterMessageId !== null && anchor < 0) return 'unmatched';
  let seen = -1;
  const index = interrupted.mediaId
    ? snapshot.messages.findIndex(message => message.role === 'user' && message.mediaId === interrupted.mediaId)
    : snapshot.messages.findIndex((message, position) => position > anchor && message.role === 'user' && ++seen === interrupted.userOrdinal);
  if (index < 0) return 'unmatched';
  if (interrupted.text !== null && snapshot.messages[index]!.text !== interrupted.text) return 'unmatched';
  const reply = snapshot.messages[index + 1];
  if (!reply || reply.role !== 'assistant') return 'missing';
  return reply.incomplete ? 'partial' : 'complete';
}

function restoredNotice(state: KaelConversationState, snapshot: KaelConversationSnapshot, interrupted: Interrupted | null): Pick<KaelConversationState, 'notice' | 'recovery'> {
  if (snapshot.busy) return { notice: stillRunningNotice, recovery: reload };
  if (interrupted === null && (state.notice === null || state.notice === restoreFailedNotice || state.notice === stillRunningNotice) && !snapshot.approvals.length && !snapshot.photoRequest) {
    const last = snapshot.messages.at(-1);
    const pending = last?.role === 'user' ? last : last?.incomplete ? snapshot.messages.at(-2) : undefined;
    if (pending?.role === 'user' && pending.text.trim() && !pending.mediaId && !isDecisionEcho(pending.text)) {
      return { notice: interruptedNotice, recovery: { kind: 'continue', text: pending.text, replaces: null } };
    }
  }
  if (state.notice === restoreFailedNotice) return { notice: null, recovery: null };
  const interruption = interruptionNotices.includes(state.notice);
  if (!interruption && state.recovery?.kind !== 'reload') return { notice: state.notice, recovery: state.recovery };
  if (interrupted === null) return { notice: unconfirmedNotice, recovery: reload };
  const verdict = replyTo(snapshot, interrupted);
  if (verdict === 'complete') return { notice: null, recovery: null };
  if (verdict === 'unmatched') return { notice: unconfirmedNotice, recovery: reload };
  const { text, mediaId } = interrupted;
  const resend: KaelRecovery = text === null || mediaId !== undefined ? reload : { kind: 'retry', text, replaces: null };
  return { notice: interruption ? interruptedNotice : state.notice, recovery: resend };
}

function restored(state: KaelConversationState, snapshot: KaelConversationSnapshot, interrupted: Interrupted | null): KaelConversationState {
  const pendingImage = interrupted?.mediaId && !snapshot.messages.some(message => message.mediaId === interrupted.mediaId)
    ? state.messages.find(message => message.mediaId === interrupted.mediaId && message.localImageUri)
    : undefined;
  return {
    ...state,
    conversationId: snapshot.conversationId,
    messages: [
      ...snapshot.messages.map(message => ({ id: `stored-${message.id}`, storedId: message.id, role: message.role, text: message.text, incomplete: message.incomplete, sentAt: message.sentAt, mediaId: message.mediaId, mediaIds: message.mediaIds })),
      ...(pendingImage ? [{ ...pendingImage, imageDelivery: 'unconfirmed' as const }] : []),
    ],
    tasks: snapshot.tasks,
    approvals: snapshot.approvals,
    photoRequest: snapshot.photoRequest ?? null,
    ...restoredNotice(state, snapshot, interrupted),
  };
}

export function useKaelConversation(userId: string | null, mode: KaelMode, streamer: Streamer = streamKaelTurn, loader: Loader = loadKaelConversation, feedback: FeedbackWriter = setKaelFeedback, opener: Opener = openKaelConversation, imageUploader: typeof uploadKaelImage = uploadKaelImage) {
  const { language } = usePreferences();
  const scope = `${userId ?? 'guest'}:${mode}`;
  const [state, setState] = useState<KaelConversationState>(idleState);
  const [seenScope, setSeenScope] = useState(scope);
  const [opening, setOpeningState] = useState<KaelOpening | null>(null);
  const openingRef = useRef<KaelOpening | null>(null);
  const openController = useRef<AbortController | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const restoreRef = useRef<AbortController | null>(null);
  const runningRef = useRef(false);
  const usersAfterAnchorRef = useRef(0);
  const restoredTailRef = useRef<string | null>(null);
  const interruptedRef = useRef<Interrupted | null>(null);
  const imageAttemptRef = useRef<ImageAttempt | null>(null);
  const ordinalUnknownRef = useRef(true);

  const setOpening = useCallback((next: KaelOpening | null) => {
    openingRef.current = next;
    setOpeningState(next);
  }, []);

  if (seenScope !== scope) {
    setSeenScope(scope);
    setState(idleState);
    setOpeningState(null);
  }

  const read = useCallback(async (expected: string | null, signal: AbortSignal): Promise<KaelConversationSnapshot> => {
    const latest = await loader(userId!, mode, signal);
    return expected === null || latest.conversationId === expected ? latest : opener(userId!, mode, expected, signal).catch(() => latest);
  }, [loader, mode, opener, userId]);

  const rehydrate = useCallback(async (expected: string | null, firstTurn = false) => {
    if (userId === null) return;
    restoreRef.current?.abort();
    const controller = new AbortController();
    restoreRef.current = controller;
    let snapshot: KaelConversationSnapshot | null = null;
    let failed = false;
    try {
      snapshot = await read(expected, controller.signal);
    } catch {
      failed = true;
    }
    if (controller.signal.aborted || restoreRef.current !== controller) return;
    restoreRef.current = null;
    setState(current => {
      if (current.running || current.conversationId !== expected) return current;
      if (failed || !snapshot) {
        ordinalUnknownRef.current = true;
        if (current.recovery?.kind === 'reload' && current.notice !== null && !interruptionNotices.includes(current.notice)) return current;
        return { ...current, notice: interruptionNotices.includes(current.notice) ? unverifiedNotice : restoreFailedNotice, recovery: current.recovery?.requestId ? { ...current.recovery, kind: 'reload' } : reload };
      }
      const doubtful = current.recovery;
      if (doubtful?.requestId && interruptedRef.current !== null && (expected === null || snapshot.conversationId === expected) && neverStored(snapshot, interruptedRef.current)) {
        if (snapshot.busy) return { ...current, notice: stillRunningNotice, recovery: { ...doubtful, kind: 'reload' } };
        usersAfterAnchorRef.current = 0;
        restoredTailRef.current = snapshot.messages.at(-1)?.id ?? null;
        ordinalUnknownRef.current = false;
        return { ...current, notice: undeliveredNotice, recovery: { ...doubtful, kind: 'retry' } };
      }
      if (doubtful?.kind === 'reload' && doubtful.text !== null && doubtful.replaces !== null && interruptedRef.current !== null && !snapshot.busy && (firstTurn || !doubtful.requestId) && replyTo(snapshot, interruptedRef.current) === 'unmatched') {
        return { ...current, notice: doubtful.requestId ? unconfirmedNotice : current.notice, recovery: { ...doubtful, kind: 'retry' } };
      }
      if (firstTurn) {
        const evidence = interruptedRef.current;
        if (snapshot.conversationId === null || evidence === null || replyTo(snapshot, evidence) === 'unmatched') {
          ordinalUnknownRef.current = true;
          return { ...current, ...(snapshot.busy ? { notice: stillRunningNotice, recovery: reload } : interruptionNotices.includes(current.notice) ? { notice: unconfirmedNotice, recovery: reload } : {}) };
        }
      } else if (expected === null ? current.messages.length > 0 : snapshot.conversationId !== expected) return current;
      usersAfterAnchorRef.current = 0;
      restoredTailRef.current = snapshot.messages.at(-1)?.id ?? null;
      ordinalUnknownRef.current = false;
      const next = restored(current, snapshot, interruptedRef.current);
      if (next.notice === null || !interruptionNotices.includes(next.notice)) interruptedRef.current = null;
      return next;
    });
  }, [read, userId]);

  useEffect(() => {
    ordinalUnknownRef.current = true;
    void rehydrate(null);
    return () => {
      usersAfterAnchorRef.current = 0;
      restoredTailRef.current = null;
      interruptedRef.current = null;
      imageAttemptRef.current = null;
      openController.current?.abort();
      openController.current = null;
      openingRef.current = null;
      restoreRef.current?.abort();
      restoreRef.current = null;
      controllerRef.current?.abort();
      controllerRef.current = null;
      runningRef.current = false;
    };
  }, [rehydrate]);

  const verifyDecision = useCallback(async (expected: string, decided: KaelApproval, accepted: boolean) => {
    if (userId === null) return;
    restoreRef.current?.abort();
    const controller = new AbortController();
    restoreRef.current = controller;
    let snapshot: KaelConversationSnapshot | null = null;
    try {
      snapshot = await loader(userId, mode, controller.signal);
    } catch {
      snapshot = null;
    }
    if (controller.signal.aborted || restoreRef.current !== controller) return;
    restoreRef.current = null;
    setState(current => {
      if (current.running || current.conversationId !== expected) return current;
      if (snapshot === null) {
        return accepted || current.approvals.some(item => item.id === decided.id) || !unexpired(decided) ? current : { ...current, approvals: [...current.approvals, decided] };
      }
      return snapshot.conversationId === expected ? { ...current, tasks: snapshot.tasks, approvals: snapshot.approvals } : current;
    });
  }, [loader, mode, userId]);

  const cardsRef = useRef({ conversationId: state.conversationId, running: state.running });
  useEffect(() => { cardsRef.current = { conversationId: state.conversationId, running: state.running }; }, [state.conversationId, state.running]);
  const latestCardsRef = useRef(0);
  const refreshCards = useCallback(() => {
    const expected = cardsRef.current.conversationId;
    if (userId === null || expected === null || runningRef.current) return;
    const ticket = ++latestCardsRef.current;
    void loader(userId, mode, new AbortController().signal).then(snapshot => {
      if (ticket !== latestCardsRef.current || runningRef.current || snapshot.conversationId !== expected) return;
      setState(current => current.running || current.conversationId !== expected ? current : { ...current, tasks: snapshot.tasks, approvals: snapshot.approvals, photoRequest: snapshot.photoRequest ?? null });
    }, () => undefined);
  }, [loader, mode, userId]);

  const nextExpiry = useMemo(() => Math.min(...state.approvals.flatMap(approval => (approval.expires_at === null ? [] : [Date.parse(approval.expires_at)]))), [state.approvals]);
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(() => {
      setState(current => ({ ...current, approvals: current.approvals.filter(unexpired) }));
    }, Math.max(0, nextExpiry - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [nextExpiry]);

  const reset = useCallback(() => {
    openController.current?.abort();
    openController.current = null;
    setOpening(null);
    restoreRef.current?.abort();
    restoreRef.current = null;
    controllerRef.current?.abort();
    controllerRef.current = null;
    runningRef.current = false;
    usersAfterAnchorRef.current = 0;
    restoredTailRef.current = null;
    interruptedRef.current = null;
    imageAttemptRef.current = null;
    setState(current => ({ ...idleState, approvals: accountChecks(current.approvals) }));
  }, [setOpening]);

  const run = useCallback(async (action: KaelTurnAction, userText: string, decided: KaelApproval | null = null, image?: KaelImage, admitted?: () => void, photos?: readonly ScenePhoto[], resentId?: string): Promise<boolean> => {
    if (userId === null || runningRef.current || openingRef.current !== null) return false;
    runningRef.current = true;
    latestCardsRef.current += 1;
    restoreRef.current?.abort();
    restoreRef.current = null;
    interruptedRef.current = { afterMessageId: restoredTailRef.current, userOrdinal: ordinalUnknownRef.current ? -1 : usersAfterAnchorRef.current, text: action.type === 'message' ? userText : null };
    const previousImage = imageAttemptRef.current;
    const retry = image && previousImage?.userId === userId && previousImage.mode === mode && previousImage.uri === image.uri
      && previousImage.text === userText && (previousImage.conversationId === state.conversationId
        || previousImage.admittedId === state.conversationId || (previousImage.mediaId !== undefined
          && state.messages.some(message => message.mediaId === previousImage.mediaId)));
    const requestId = retry ? previousImage.requestId : resentId ?? Crypto.randomUUID();
    const attempt = image ? retry ? previousImage : { userId, mode, uri: image.uri, text: userText, conversationId: state.conversationId, requestId } : null;
    imageAttemptRef.current = attempt;
    const turn: Turn = { requestId, assistantId: `assistant-${requestId}`, userMessageId: `user-${requestId}`, text: action.type === 'message' && !image ? userText : null };
    const controller = new AbortController();
    controllerRef.current = controller;
    let conversationId = state.conversationId;
    const targetConversationId = attempt ? attempt.conversationId : conversationId;
    let replayed = false;
    let started = false;
    const approvalId = 'approval_id' in action ? action.approval_id : null;
    const photoTurn = action.type === 'photos' || action.type === 'photos_skip';
    setState(current => ({
      ...current,
      notice: null,
      recovery: null,
      consentRequired: false,
      running: true,
      activity: image ? 'Đang tải ảnh lên…' : busyLabel,
      steps: [],
      processingTaskId: decided !== null && action.type !== 'reject' ? decided.task_id : null,
      receipt: null,
      question: null,
      suggestion: null,
      messages: [...current.messages.filter(message => message.id !== `user-${requestId}` &&
        (!image || (message.imageDelivery !== 'unconfirmed' && (!attempt?.mediaId || message.mediaId !== attempt.mediaId)))),
        { id: `user-${requestId}`, role: 'user', text: userText, sentAt: Date.now(),
          ...(photos ? { mediaIds: photos.map(photo => photo.mediaId), localImageUris: photos.map(photo => photo.uri) } : {}),
          ...(image ? { localImageUri: image.uri, imageDelivery: 'uploading' as const } : {}) }],
      approvals: approvalId === null ? current.approvals : current.approvals.filter(item => item.id !== approvalId),
    }));
    let outcome: KaelTurnOutcome;
    if (image && attempt && action.type === 'message') {
      try {
        const mediaId = attempt.mediaId ?? await imageUploader(userId, image, requestId, targetConversationId, controller.signal);
        if (controller.signal.aborted || controllerRef.current !== controller) return false;
        attempt.mediaId = mediaId;
        if (interruptedRef.current) interruptedRef.current.mediaId = mediaId;
        action = { ...action, media_id: mediaId };
        setState(current => ({ ...current, activity: 'Đang gửi tin nhắn…',
          messages: current.messages.map(message => message.id === `user-${requestId}` ? { ...message, mediaId, imageDelivery: 'admitting' } : message) }));
      } catch (error) {
        if (controllerRef.current !== controller) return false;
        controllerRef.current = null;
        runningRef.current = false;
        interruptedRef.current = null;
        setState(current => ({ ...current, running: false, activity: null, notice: controller.signal.aborted ? null : kaelImageUploadNotice(error), recovery: null,
          messages: current.messages.map(message => message.id === `user-${requestId}` ? { ...message, imageDelivery: 'unconfirmed' } : message) }));
        return false;
      }
    }
    try {
      outcome = await streamer(userId, { requestId, conversationId: targetConversationId, mode, action }, event => {
        if (controller.signal.aborted) return;
        if (event.type === 'run_started') {
          conversationId = event.conversation_id;
          replayed = event.replayed;
          started = true;
          admitted?.();
          if (attempt) attempt.admittedId = event.conversation_id;
          if (event.replayed) interruptedRef.current = null;
          else usersAfterAnchorRef.current += 1;
        }
        setState(current => {
          const applied = applyEvent(current, event, turn, language);
          const next = photoTurn && event.type === 'run_started' ? { ...applied, photoRequest: null } : applied;
          if (!attempt || event.type !== 'run_started') return next;
          return { ...next, activity: busyLabel, messages: next.messages.map(message => message.id === `user-${requestId}`
            ? { ...message, imageDelivery: undefined } : message) };
        });
      }, controller.signal);
    } catch {
      outcome = controller.signal.aborted
        ? { kind: 'cancelled' }
        : { kind: 'interrupted' };
    }
    if (controllerRef.current !== controller) return false;
    controllerRef.current = null;
    runningRef.current = false;
    const imageCompleted = outcome.kind === 'terminal' && outcome.event.type === 'run_completed';
    if (attempt && outcome.kind === 'terminal') imageAttemptRef.current = null;
    setState(current => {
      const resolved = settle(current, outcome, turn, started, language);
      const settled = photoTurn && !started && outcome.kind !== 'interrupted' ? { ...resolved, messages: resolved.messages.filter(message => message.id !== turn.userMessageId) } : resolved;
      return image ? { ...settled, messages: settled.messages.map(message => message.id !== `user-${requestId}` ? message
        : started || imageCompleted ? { ...message, imageDelivery: undefined, localImageUri: imageCompleted ? undefined : message.localImageUri }
          : { ...message, imageDelivery: 'unconfirmed' }) } : settled;
    });
    const doubtful = outcome.kind === 'refused' ? outcome.code === 'internal' : outcome.kind === 'terminal' && outcome.event.type === 'run_failed' && outcome.event.code === 'internal';
    if ((outcome.kind === 'terminal' || outcome.kind === 'refused') && !doubtful) interruptedRef.current = null;
    if (outcome.kind === 'interrupted' && !started) ordinalUnknownRef.current = true;
    if (conversationId === null) {
      if (outcome.kind === 'interrupted') void rehydrate(null, true);
      return image ? imageCompleted : outcome.kind !== 'refused' && outcome.kind !== 'cancelled';
    }
    const photosFailed = photoTurn && outcome.kind === 'terminal' && outcome.event.type === 'run_failed';
    if (outcome.kind === 'interrupted' || replayed || photosFailed) void rehydrate(conversationId);
    else if (decided) void verifyDecision(conversationId, decided, outcome.kind === 'terminal' && outcome.event.type === 'run_completed');
    return image ? imageCompleted : outcome.kind !== 'refused' && outcome.kind !== 'cancelled';
  }, [imageUploader, language, mode, rehydrate, state.conversationId, state.messages, streamer, userId, verifyDecision]);

  const open = useCallback(async (conversationId: string) => {
    if (userId === null) return;
    openController.current?.abort();
    restoreRef.current?.abort();
    restoreRef.current = null;
    controllerRef.current?.abort();
    controllerRef.current = null;
    runningRef.current = false;
    usersAfterAnchorRef.current = 0;
    restoredTailRef.current = null;
    interruptedRef.current = null;
    const controller = new AbortController();
    openController.current = controller;
    setOpening({ id: conversationId, failed: false });
    setState(current => ({ ...idleState, approvals: accountChecks(current.approvals) }));
    let snapshot: KaelConversationSnapshot | null = null;
    try {
      snapshot = await opener(userId, mode, conversationId, controller.signal);
    } catch {
      snapshot = null;
    }
    if (controller.signal.aborted || openController.current !== controller) return;
    openController.current = null;
    if (snapshot === null) {
      setOpening({ id: conversationId, failed: true });
      return;
    }
    ordinalUnknownRef.current = false;
    restoredTailRef.current = snapshot.messages.at(-1)?.id ?? null;
    setOpening(null);
    setState(restored(idleState, snapshot, null));
  }, [mode, opener, setOpening, userId]);

  const retryOpen = useCallback(() => {
    const target = openingRef.current;
    if (target !== null && target.failed) void open(target.id);
  }, [open]);

  const send = useCallback((text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    void run({ type: 'message', text: trimmed }, trimmed);
  }, [run]);

  const sendImage = useCallback((text: string, image: KaelImage) => {
    if (mode !== 'client') return Promise.resolve(false);
    const trimmed = text.trim();
    return new Promise<boolean>(resolve => {
      void run({ type: 'message', text: trimmed }, trimmed, null, image, () => resolve(true)).then(resolve, () => resolve(false));
    });
  }, [mode, run]);

  const { conversationId } = state;
  const uploadPhoto = useCallback((image: KaelImage, signal: AbortSignal): Promise<string> => {
    if (userId === null || conversationId === null) return Promise.reject(new Error('No conversation for the photo'));
    return imageUploader(userId, image, Crypto.randomUUID(), conversationId, signal, true);
  }, [conversationId, imageUploader, userId]);

  const answerPhotos = useCallback((request: KaelPhotoRequest, photos: readonly ScenePhoto[] | null): Promise<boolean> => photos === null
    ? run({ type: 'photos_skip', task_id: request.taskId }, 'Mình bỏ qua bước gửi ảnh.')
    : run({ type: 'photos', task_id: request.taskId, media_ids: photos.map(photo => photo.mediaId) }, `Mình gửi ${photos.length} ảnh hiện trường.`, null, undefined, undefined, photos), [run]);

  const decide = useCallback((approval: KaelApproval, approve: boolean) => {
    if (approval.kind === 'reconcile') {
      if (approve) void run({ type: 'reconcile', approval_id: approval.id, fingerprint: approval.fingerprint }, `Kiểm tra lại: ${approval.summary}`, approval);
      return;
    }
    void run(
      { type: approve ? 'approve' : 'reject', approval_id: approval.id, fingerprint: approval.fingerprint },
      approve ? `Xác nhận: ${approval.summary}` : `Không thực hiện: ${approval.summary}`,
      approval,
    );
  }, [run]);

  const refresh = useCallback(() => rehydrate(state.conversationId, state.conversationId === null && interruptedRef.current !== null), [rehydrate, state.conversationId]);

  const { recovery } = state;
  const recover = useCallback(async (): Promise<void> => {
    if (recovery === null || runningRef.current || openingRef.current !== null) return;
    if (recovery.kind === 'reload') {
      await refresh();
      return;
    }
    const text = recovery.kind === 'continue' ? (language === 'en' ? 'Please continue.' : 'Tiếp tục giúp tôi.') : recovery.text;
    if (text === null) return;
    if (recovery.replaces !== null) setState(current => ({ ...current, messages: current.messages.filter(message => message.id !== recovery.replaces) }));
    void run({ type: 'message', text }, text, null, undefined, undefined, undefined, recovery.requestId);
  }, [language, recovery, refresh, run]);

  const rate = useCallback(async (message: KaelChatMessage, rating: KaelFeedbackRating | null, reason: KaelFeedbackReason | null): Promise<boolean> => {
    if (userId === null || message.role !== 'assistant') return false;
    const target = message.storedId !== undefined ? { messageId: message.storedId } : message.runId !== undefined ? { runId: message.runId } : null;
    if (target === null) return false;
    try {
      await feedback(userId, target, rating, reason, new AbortController().signal);
      return true;
    } catch {
      return false;
    }
  }, [feedback, userId]);

  return { ...state, available: userId !== null, opening, send, sendImage, uploadPhoto, answerPhotos, decide, reset, open, retryOpen, refresh, recover, refreshCards, rate };
}
