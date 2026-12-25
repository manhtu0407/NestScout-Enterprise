import * as Haptics from 'expo-haptics';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';

import { usePreferences } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';

import { getGuestOnboardingService } from './default-onboarding-service';
import type { OnboardingOutcome, OnboardingRole } from './onboarding-record';
import type { GuestOnboardingService, OnboardingService } from './onboarding-service';
import { nextStop, trailExamples, onwardStop, trailPosition, trails, welcomeGuides, type Trail, type TrailFacts, type TrailFinale, type TrailGuide, type TrailPlace, type TrailRole, type TrailStop, type TrailTargetId } from './trail-stops';
import { useOnboarding } from './use-onboarding';

export type TrailView =
  | Readonly<{ kind: 'start'; resume: boolean }>
  | Readonly<{ kind: 'stop'; stop: TrailStop; index: number; settled: boolean }>
  | Readonly<{ kind: 'finale'; finale: TrailFinale }>;

export type TrailValue = Readonly<{
  role: TrailRole;
  trail: Trail;
  facts: TrailFacts;
  place: TrailPlace | null;
  step: number;
  view: TrailView | null;
  begin: () => void;
  skip: () => void;
  next: () => void;
  finish: (open: boolean) => void;
  seen: (index: number) => void;
}>;

export type TrailActions = Readonly<{
  touch: (id: TrailTargetId) => void;
  settle: (id: TrailTargetId, done: boolean) => void;
  hold: () => () => void;
  replay: (guide: TrailGuide) => void;
  offerWriter: (write: () => void) => () => void;
  trodden: () => number;
  tread: (distance: number) => void;
}>;

type Props = {
  role: TrailRole | null;
  userId: string | null;
  place: TrailPlace | null;
  facts: TrailFacts | null;
  onTravel: (to: TrailPlace) => void;
  onSwitch: (to: OnboardingRole) => void;
  service?: OnboardingService;
  children: ReactNode;
};

type Detour = Readonly<{ guide: TrailGuide; owner: string | null; step: number; running: boolean }>;

type Walk = Readonly<{ detour: Detour | null; seen: number | null; settled: number | null }>;

type WalkMove =
  | Readonly<{ type: 'start'; detour: Detour | null }>
  | Readonly<{ type: 'step'; step: number }>
  | Readonly<{ type: 'seen'; index: number }>
  | Readonly<{ type: 'settled'; index: number | null }>;

const TrailContext = createContext<TrailValue | null>(null);
const TrailActionsContext = createContext<TrailActions | null>(null);
const metrics = horizonLayout.trail;
const guestOwner = 'guest';
const noFacts: TrailFacts = { consentNeeded: false, profileMissing: false };

function walkReducer(walk: Walk, move: WalkMove): Walk {
  switch (move.type) {
    case 'start':
      return { detour: move.detour, seen: null, settled: null };
    case 'step':
      return walk.detour === null ? walk : { ...walk, detour: { ...walk.detour, step: move.step } };
    case 'seen':
      return { ...walk, seen: move.index };
    case 'settled':
      return { ...walk, settled: move.index };
  }
}

function guestRecords(): GuestOnboardingService | null {
  try {
    return getGuestOnboardingService();
  } catch {
    return null;
  }
}

function pulse() {
  void Haptics.selectionAsync().catch(() => undefined);
}

function cheer() {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
}

export function TrailProvider({ role, userId, place, facts, onTravel, onSwitch, service, children }: Props) {
  const guest = role === 'guest';
  const records = useMemo(() => guest ? guestRecords() ?? undefined : service, [guest, service]);
  const first = useOnboarding(guest ? guestOwner : role === null ? null : userId, role === null ? null : welcomeGuides[role], records);
  const [walk, move] = useReducer(walkReducer, { detour: null, seen: null, settled: null });
  const { detour, seen: seenStep, settled: settledStep } = walk;
  const fits = detour !== null && role !== null && detour.owner === userId && (detour.guide === 'kael' ? !guest : detour.guide === role && first.status === 'off');
  const again = fits ? detour : null;
  const status = again === null ? first.status : again.running ? 'running' : 'eligible';
  const stored = again === null ? first.step : again.step;
  const trail = trails[again?.guide ?? role ?? 'guest'];
  const { stops } = trail;
  const known = facts ?? noFacts;
  const [holds, setHolds] = useState(0);
  const writer = useRef<(() => void) | null>(null);
  const trod = useRef(0);
  const awaited = useRef<{ guide: OnboardingRole; owner: string | null } | null>(null);
  const here = facts === null || holds > 0 ? null : place;
  const running = status === 'running';
  const { step, spot } = useMemo(() => trailPosition(stops, stored, running ? here : null, known, seenStep), [stops, stored, running, here, known, seenStep]);

  useEffect(() => {
    if (userId !== null) void guestRecords()?.retire(guestOwner, welcomeGuides.guest).catch(() => undefined);
  }, [userId]);

  useEffect(() => {
    const wish = awaited.current;
    if (wish === null || (wish.owner === userId && wish.guide !== role)) return;
    awaited.current = null;
    if (wish.owner === userId) onTravel('home');
  }, [onTravel, role, userId]);

  const { begin: start, go: record, conclude: settleFirst } = first;

  const go = useCallback((to: number) => {
    if (fits) move({ type: 'step', step: to });
    else record(to);
  }, [fits, record]);

  const restart = useCallback((from: Detour | null) => {
    trod.current = 0;
    move({ type: 'start', detour: from });
  }, []);

  const conclude = useCallback((outcome: OnboardingOutcome) => {
    restart(null);
    if (!fits) settleFirst(outcome);
  }, [fits, restart, settleFirst]);

  useEffect(() => {
    if (!running || facts === null) return;
    if (step === stops.length && trail.finale === null) conclude('completed');
    else if (step !== stored) go(step);
  }, [conclude, facts, go, running, step, stops.length, stored, trail.finale]);

  const view = useMemo<TrailView | null>(() => {
    if (role === null || here === null) return null;
    if (status === 'eligible') return here === 'home' ? { kind: 'start', resume: stored > 0 } : null;
    if (spot === null) return null;
    const stop = stops[spot];
    if (stop !== undefined) return { kind: 'stop', stop, index: spot, settled: settledStep === spot && stop.settled !== undefined };
    return trail.finale === null ? null : { kind: 'finale', finale: trail.finale(settledStep === null ? known : { ...known, consentNeeded: false }) };
  }, [here, known, role, settledStep, spot, status, stops, stored, trail]);

  const begin = useCallback(() => {
    pulse();
    restart(again === null ? null : { ...again, running: true });
    if (again === null) start();
  }, [again, restart, start]);

  const skip = useCallback(() => conclude('skipped'), [conclude]);

  const next = useCallback(() => {
    if (view?.kind !== 'stop' || here === null) return;
    pulse();
    if (view.stop.leads !== undefined) {
      onTravel(view.stop.leads);
      return;
    }
    const onward = onwardStop(stops, view.index, here, known);
    const to = stops[onward];
    if (to === undefined && trail.finale === null) {
      conclude('completed');
      return;
    }
    go(onward);
    const destination = to?.place ?? 'home';
    if (destination !== here) onTravel(destination);
  }, [conclude, go, here, known, onTravel, stops, trail.finale, view]);

  const finish = useCallback((open: boolean) => {
    const to = view?.kind === 'finale' ? view.finale.action.to : null;
    pulse();
    conclude('completed');
    if (!open || to === null) return;
    if (to === 'home') writer.current?.();
    else onTravel(to);
  }, [conclude, onTravel, view]);

  const seen = useCallback((index: number) => move({ type: 'seen', index }), []);

  const touch = useCallback((id: TrailTargetId) => {
    if (view?.kind !== 'stop' || view.stop.leads !== undefined || !view.stop.targets.includes(id)) return;
    const onward = nextStop(stops, view.index + 1, known);
    if (onward === stops.length && trail.finale === null) conclude('completed');
    else if (stops[onward]?.place === view.stop.place) go(onward);
  }, [conclude, go, known, stops, trail.finale, view]);

  const settle = useCallback((id: TrailTargetId, done: boolean) => {
    if (view?.kind !== 'stop' || view.settled === done || view.stop.settled === undefined || !view.stop.targets.includes(id)) return;
    if (done) cheer();
    move({ type: 'settled', index: done ? view.index : null });
  }, [view]);

  const replay = useCallback((guide: TrailGuide) => {
    const unfinished = guide === role && (first.status === 'eligible' || first.status === 'running');
    restart(unfinished ? null : { guide, owner: userId, step: 0, running: false });
    if (guide === 'kael' || guide === 'guest' || guide === role) {
      onTravel('home');
      return;
    }
    awaited.current = { guide, owner: userId };
    onSwitch(guide);
  }, [first.status, onSwitch, onTravel, restart, role, userId]);

  const latest = useRef({ touch, settle, replay });
  useLayoutEffect(() => { latest.current = { touch, settle, replay }; });
  const actions = useMemo<TrailActions>(() => ({
    touch: id => latest.current.touch(id),
    settle: (id, done) => latest.current.settle(id, done),
    replay: guide => latest.current.replay(guide),
    hold: () => {
      setHolds(count => count + 1);
      return () => setHolds(count => count - 1);
    },
    offerWriter: write => {
      writer.current = write;
      return () => { if (writer.current === write) writer.current = null; };
    },
    trodden: () => trod.current,
    tread: distance => { trod.current = distance; },
  }), []);

  const value = useMemo<TrailValue | null>(() => role === null ? null : {
    role, trail, facts: known, place: here, step, view, begin, skip, next, finish, seen,
  }, [begin, finish, here, known, next, role, seen, skip, step, trail, view]);

  return <TrailActionsContext.Provider value={actions}><TrailContext.Provider value={value}>{children}</TrailContext.Provider></TrailActionsContext.Provider>;
}

export function useTrail(): TrailValue | null {
  return useContext(TrailContext);
}

export function useTrailActions(): TrailActions | null {
  return useContext(TrailActionsContext);
}

export function useTrailHold(active: boolean): void {
  const hold = useContext(TrailActionsContext)?.hold;
  useLayoutEffect(() => active ? hold?.() : undefined, [active, hold]);
}

export function useTrailSettled(id: TrailTargetId, done: boolean): void {
  const actions = useContext(TrailActionsContext);
  useEffect(() => { actions?.settle(id, done); }, [actions, done, id]);
}

export function useTrailWants(id: TrailTargetId): boolean {
  const view = useContext(TrailContext)?.view;
  return view?.kind === 'stop' && view.stop.targets.includes(id);
}

export function useTrailExample(): string | null {
  const view = useContext(TrailContext)?.view;
  const { language, reduceMotion } = usePreferences();
  const typing = view?.kind === 'stop' && view.stop.gesture === 'type';
  const [shown, setShown] = useState({ line: 0, length: 0 });
  const lines = trailExamples[language];
  const text = lines[shown.line % lines.length] ?? '';
  useEffect(() => {
    if (!typing || reduceMotion) return undefined;
    const full = shown.length >= text.length;
    const wait = full ? metrics.typeHold : shown.length === 0 ? metrics.typeDelay : metrics.typeStep;
    const timer = setTimeout(() => setShown(full ? { line: shown.line + 1, length: 0 } : { line: shown.line, length: shown.length + 1 }), wait);
    return () => clearTimeout(timer);
  }, [reduceMotion, shown, text, typing]);
  if (!typing) return null;
  if (reduceMotion) return lines[0] ?? null;
  return shown.length === 0 ? null : `${text.slice(0, shown.length)}${shown.length < text.length ? '|' : ''}`;
}
