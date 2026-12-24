import { useCallback, useEffect, useRef, useState } from 'react';

import type { KaelApproval, KaelQuestion, KaelTask } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';

import type { KaelStateName } from './kael-3d-acts';
import type { KaelFailure } from './kael-failure-note';
import { kaelHazardReply } from './kael-hazard-reply';
import { expressionForPhase } from './kael-phase';
import type { KaelExpression, KaelPhase, KaelPhaseIssue } from './kael-phase';
import type { KaelProgress } from './kael-progress';
import type { KaelChatMessage, KaelRecoveryKind, KaelRunStep } from './use-kael-conversation';

const metrics = horizonLayout.kaelCompanion;

export type KaelMoment = Readonly<{ state: KaelStateName; id: number }>;

export type KaelSituation = Readonly<{
  conversationKey: number;
  messages: readonly KaelChatMessage[];
  busy: boolean;
  steps: readonly KaelRunStep[];
  tasks: readonly KaelTask[];
  approvals: readonly KaelApproval[];
  question: KaelQuestion | null;
  photosRequested: boolean;
  failure: KaelFailure | null;
  composerError: string | null;
  processingTaskId: string | null;
  phase: KaelPhase | null;
  phaseIssue: KaelPhaseIssue | null;
  progress: KaelProgress | null;
  receipt: string | null;
  imageCount: number;
  opening: boolean;
  listening: boolean;
  revealing: boolean;
}>;

type Signals = Readonly<{
  condition: KaelStateName;
  conversationKey: number;
  phase: KaelPhase | null;
  receipt: string | null;
  progressKind: string | null;
  progressStep: number;
  progressDone: boolean;
  imageCount: number;
  thanks: string | null;
  answered: string | null;
  resumed: boolean;
  taskId: string | null;
  taskDone: boolean;
}>;

const toolStates: Readonly<Record<string, KaelStateName>> = {
  web_search: 'searching',
  knowledge_search: 'searching',
  task_create: 'listing',
  task_update: 'listing',
  service_request_draft: 'listing',
  ask_user_choice: 'asking',
};

const recoveryStates: Readonly<Record<KaelRecoveryKind, KaelStateName>> = { retry: 'failed', continue: 'paused', reload: 'connecting', settings: 'warning' };
const phaseStates: Readonly<Record<KaelPhase, KaelStateName>> = { clarifying: 'thinking', matching: 'searching', quotes: 'waiting', approval: 'waiting', booked: 'idle', enroute: 'calm', working: 'working', completed: 'idle' };
const phaseIssueStates: Readonly<Record<KaelPhaseIssue, KaelStateName>> = { needs_information: 'asking', unmatched: 'confused', unavailable: 'connecting' };
const phaseMoments: Readonly<Partial<Record<KaelPhase, KaelStateName>>> = { quotes: 'excited', booked: 'celebrate', completed: 'done' };
const requestMoments: Readonly<Record<string, KaelStateName>> = { 'Có báo giá': 'excited', 'Thực hiện': 'celebrate', 'Đã nhận': 'excited' };

const stateExpressions: Readonly<Partial<Record<KaelStateName, KaelExpression>>> = {
  thinking: 'thinking', asking: 'thinking', confused: 'thinking',
  searching: 'focus', listing: 'focus', working: 'focus', viewing: 'focus', uploading: 'focus', connecting: 'focus',
  warning: 'alert', failed: 'alert', surprised: 'alert',
  calm: 'calm', sleepy: 'calm', waiting: 'calm', paused: 'calm',
  happy: 'happy', excited: 'happy', hello: 'happy', done: 'happy', celebrate: 'happy', resuming: 'happy',
  love: 'heart', shy: 'heart',
};

const gratitude = /(?:^|[^\p{L}])(?:cảm ơn|cám ơn|thank you|thanks)(?:$|[^\p{L}])/iu;

export function expressionForKael(phase: KaelPhase | null, state: KaelStateName): KaelExpression | null {
  return expressionForPhase(phase) ?? stateExpressions[state] ?? null;
}

function stateWhileRunning({ messages, steps, processingTaskId }: KaelSituation): KaelStateName {
  const last = messages.at(-1);
  const asked = messages.findLast(message => message.role === 'user');
  if (asked?.imageDelivery === 'uploading' || asked?.imageDelivery === 'admitting') return 'uploading';
  const step = steps.findLast(candidate => candidate.outcome === null);
  if (step) return toolStates[step.tool] ?? 'working';
  if (last?.role === 'assistant' && last.text !== '') return 'answering';
  if (processingTaskId !== null) return 'working';
  if (steps.length === 0 && asked !== undefined && (asked.mediaId !== undefined || asked.localImageUri !== undefined)) return 'viewing';
  return 'thinking';
}

function stateWhileResting({ messages, tasks, approvals, question, photosRequested, failure, composerError, revealing }: KaelSituation): KaelStateName {
  const last = messages.at(-1);
  if (last !== undefined && kaelHazardReply(last.text) !== null) return 'warning';
  if (approvals.some(approval => approval.kind === 'reconcile')) return 'warning';
  if (failure !== null) return failure.recovery === null ? 'failed' : recoveryStates[failure.recovery];
  if (revealing) return 'answering';
  if (question !== null || photosRequested) return 'asking';
  if (approvals.length > 0) return 'waiting';
  if (last?.imageDelivery === 'unconfirmed') return 'connecting';
  if (composerError !== null || last?.incomplete === true) return 'confused';
  const task = tasks.at(-1);
  if (task?.status === 'waiting_for_input') return 'asking';
  if (task?.status === 'waiting_for_approval') return 'warning';
  if (task?.status === 'paused') return 'paused';
  return 'idle';
}

export function kaelCondition(situation: KaelSituation): KaelStateName {
  const { opening, listening, busy, phase, phaseIssue } = situation;
  if (opening) return 'connecting';
  if (listening) return 'listening';
  if (phase !== null) return phaseIssue === null ? phaseStates[phase] : phaseIssueStates[phaseIssue];
  return busy ? stateWhileRunning(situation) : stateWhileResting(situation);
}

function signalsOf(situation: KaelSituation): Signals {
  const { messages, busy, revealing, tasks, progress } = situation;
  const last = messages.at(-1);
  const task = tasks.at(-1);
  const condition = kaelCondition(situation);
  return {
    condition,
    conversationKey: situation.conversationKey,
    phase: situation.phase,
    receipt: situation.receipt,
    progressKind: progress === null ? null : progress.hint.split(' · ')[0] ?? null,
    progressStep: progress?.current ?? 0,
    progressDone: progress?.finished ?? false,
    imageCount: situation.imageCount,
    thanks: busy && last?.role === 'user' && gratitude.test(last.text) ? last.id : null,
    answered: last?.role === 'assistant' && last.arrivedAt !== undefined && !busy && !revealing && condition === 'idle' ? last.id : null,
    resumed: busy || task?.status === 'running',
    taskId: task?.id ?? null,
    taskDone: task?.status === 'completed',
  };
}

function sameSignals(before: Signals, after: Signals): boolean {
  return (Object.keys(after) as (keyof Signals)[]).every(key => before[key] === after[key]);
}

function momentBetween(before: Signals, after: Signals, progress: KaelProgress | null): KaelStateName | null {
  if (before.conversationKey !== after.conversationKey) return 'hello';
  if (after.phase !== null && after.phase !== before.phase) return phaseMoments[after.phase] ?? null;
  if (after.receipt !== null && after.receipt !== before.receipt) return 'done';
  if (after.progressKind !== null && after.progressKind === before.progressKind) {
    if (after.progressDone && !before.progressDone) return 'done';
    if (after.progressStep > before.progressStep) {
      const moment = requestMoments[progress?.steps[after.progressStep] ?? ''];
      if (moment !== undefined) return moment;
    }
  }
  if (after.taskId !== null && after.taskId === before.taskId && after.taskDone && !before.taskDone) return 'done';
  if (before.condition === 'paused' && after.resumed && !before.resumed) return 'resuming';
  if (after.imageCount > before.imageCount) return 'surprised';
  if (after.thanks !== null && after.thanks !== before.thanks) return 'shy';
  if (after.answered !== null && after.answered !== before.answered) return 'happy';
  return null;
}

export function kaelMomentBetween(before: KaelSituation, after: KaelSituation): KaelStateName | null {
  return momentBetween(signalsOf(before), signalsOf(after), after.progress);
}

export function useKaelLiveState(situation: Omit<KaelSituation, 'listening' | 'revealing'>) {
  const [voice, setVoice] = useState(false);
  const [typing, setTyping] = useState(false);
  const [revealing, setRevealing] = useState<string | null>(null);
  const [moment, setMoment] = useState<KaelMoment | null>(null);
  const [rest, setRest] = useState<Readonly<{ since: Signals; moment: KaelMoment | null; state: KaelStateName }> | null>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const now = signalsOf({ ...situation, listening: voice || typing, revealing: revealing !== null && revealing === situation.messages.at(-1)?.id });
  const [seen, setSeen] = useState(now);
  const cue = useCallback((state: KaelStateName) => setMoment(current => ({ state, id: (current?.id ?? 0) + 1 })), []);
  if (!sameSignals(seen, now)) {
    setSeen(now);
    const state = momentBetween(seen, now, situation.progress);
    if (state !== null) cue(state);
  }

  const noteTyping = useCallback(() => {
    setTyping(true);
    if (typingTimer.current !== null) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => setTyping(false), metrics.typingPause);
  }, []);
  useEffect(() => () => { if (typingTimer.current !== null) clearTimeout(typingTimer.current); }, []);
  const noteReveal = useCallback((id: string, on: boolean) => setRevealing(current => on ? id : current === id ? null : current), []);

  useEffect(() => {
    if (seen.condition !== 'idle') return undefined;
    const timers = ([['calm', metrics.calmAfter], ['sleepy', metrics.sleepyAfter]] as const).map(([state, delay]) => setTimeout(() => setRest({ since: seen, moment, state }), delay));
    return () => { for (const timer of timers) clearTimeout(timer); };
  }, [moment, seen]);

  const resting = rest !== null && rest.since === seen && rest.moment === moment;
  return { state: resting ? rest.state : now.condition, moment, cue, noteVoice: setVoice, noteTyping, noteReveal };
}
