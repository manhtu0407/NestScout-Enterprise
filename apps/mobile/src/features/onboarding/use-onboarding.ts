import { useCallback, useEffect, useMemo, useReducer } from 'react';

import { getDefaultOnboardingService } from './default-onboarding-service';
import { guideKey, type GuideRef, type OnboardingOutcome } from './onboarding-record';
import type { OnboardingService } from './onboarding-service';

export type OnboardingStatus = 'checking' | 'off' | 'eligible' | 'running';

type Phase =
  | { status: 'checking' }
  | { status: 'off' }
  | { status: 'eligible'; step: number; replay: boolean }
  | { status: 'running'; step: number; replay: boolean };

type State = { scope: string | null; phase: Phase };

type Action =
  | { type: 'scope'; scope: string | null }
  | { type: 'decided'; scope: string; show: boolean; step: number }
  | { type: 'replay'; scope: string }
  | { type: 'begin' }
  | { type: 'go'; step: number }
  | { type: 'end' };

function phaseFor(scope: string | null): Phase {
  return scope === null ? { status: 'off' } : { status: 'checking' };
}

function scopeOf(userId: string | null, guide: GuideRef | null): string | null {
  return userId === null || guide === null ? null : `${userId}|${guideKey(guide)}`;
}

function reduce(state: State, action: Action): State {
  switch (action.type) {
    case 'scope':
      return state.scope === action.scope ? state : { scope: action.scope, phase: phaseFor(action.scope) };
    case 'decided':
      if (state.scope !== action.scope || state.phase.status !== 'checking') return state;
      return { ...state, phase: action.show ? { status: 'eligible', step: action.step, replay: false } : { status: 'off' } };
    case 'replay':
      if (state.scope !== action.scope || (state.phase.status !== 'off' && state.phase.status !== 'checking')) return state;
      return { ...state, phase: { status: 'eligible', step: 0, replay: true } };
    case 'begin':
      return state.phase.status === 'eligible' ? { ...state, phase: { ...state.phase, status: 'running' } } : state;
    case 'go':
      return state.phase.status === 'running' ? { ...state, phase: { ...state.phase, step: action.step } } : state;
    case 'end':
      return state.phase.status === 'running' || state.phase.status === 'eligible' ? { ...state, phase: { status: 'off' } } : state;
  }
}

export type OnboardingController = Readonly<{
  status: OnboardingStatus;
  step: number;
  replay: boolean;
  begin: () => void;
  go: (step: number) => void;
  conclude: (outcome: OnboardingOutcome) => void;
  requestReplay: () => void;
}>;

export function useOnboarding(userId: string | null, guide: GuideRef | null, service?: OnboardingService, presentation: 'automatic' | 'manual' = 'automatic'): OnboardingController {
  const scope = scopeOf(userId, guide);
  const [state, dispatch] = useReducer(reduce, scope, (initial): State => ({ scope: initial, phase: phaseFor(initial) }));
  const phase = state.scope === scope ? state.phase : phaseFor(scope);
  const replay = phase.status === 'eligible' || phase.status === 'running' ? phase.replay : false;

  const resolve = useCallback((): OnboardingService | null => {
    try {
      return service ?? getDefaultOnboardingService();
    } catch {
      return null;
    }
  }, [service]);

  useEffect(() => {
    dispatch({ type: 'scope', scope });
    if (userId === null || guide === null || scope === null) return undefined;
    if (presentation === 'manual') {
      dispatch({ type: 'decided', scope, show: false, step: 0 });
      return undefined;
    }
    const resolved = resolve();
    if (resolved === null) {
      dispatch({ type: 'decided', scope, show: false, step: 0 });
      return undefined;
    }
    const controller = new AbortController();
    resolved.evaluate(userId, guide, controller.signal).then(
      decision => { if (!controller.signal.aborted) dispatch({ type: 'decided', scope, show: decision.show, step: decision.show ? decision.step : 0 }); },
      () => { if (!controller.signal.aborted) dispatch({ type: 'decided', scope, show: false, step: 0 }); },
    );
    return () => controller.abort();
  }, [guide, presentation, resolve, scope, userId]);

  const begin = useCallback(() => dispatch({ type: 'begin' }), []);

  const go = useCallback((step: number) => {
    dispatch({ type: 'go', step });
    if (userId === null || guide === null || replay) return;
    void resolve()?.progress(userId, guide, step).catch(() => undefined);
  }, [guide, replay, resolve, userId]);

  const conclude = useCallback((outcome: OnboardingOutcome) => {
    dispatch({ type: 'end' });
    if (userId === null || guide === null || replay) return;
    void resolve()?.conclude(userId, guide, outcome).catch(() => undefined);
  }, [guide, replay, resolve, userId]);

  const requestReplay = useCallback(() => {
    if (scope !== null) dispatch({ type: 'replay', scope });
  }, [scope]);

  return useMemo<OnboardingController>(() => ({
    status: phase.status,
    step: phase.status === 'eligible' || phase.status === 'running' ? phase.step : 0,
    replay,
    begin,
    go,
    conclude,
    requestReplay,
  }), [phase, replay, begin, go, conclude, requestReplay]);
}
