import { accessReducer, deriveAccess, initialAccessState } from '@/features/access/state/access-reducer';
import type { AccessAction, AccessState, HorizonDraft } from '@/features/access/state/access-reducer';
import { createDraftSync } from './composer-draft-sync';

const delay = 250;
const verifiedAs = (userId: string): AccessState => ({ ...initialAccessState, bootstrapped: true, userId, identity: 'verified' });

function generator(seed: number) {
  let state = seed >>> 0;
  return (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % below;
  };
}

type Operation =
  | { kind: 'type'; text: string }
  | { kind: 'write'; text: string }
  | { kind: 'clear' }
  | { kind: 'switch-user' }
  | { kind: 'sign-out' }
  | { kind: 'transfer' }
  | { kind: 'verify' }
  | { kind: 'background' }
  | { kind: 'wait'; ms: number };

function program(seed: number, length: number): Operation[] {
  const next = generator(seed);
  const kinds: Operation['kind'][] = ['type', 'type', 'type', 'type', 'write', 'clear', 'switch-user', 'sign-out', 'transfer', 'verify', 'background', 'wait', 'wait'];
  return Array.from({ length }, (): Operation => {
    const kind = kinds[next(kinds.length)] ?? 'type';
    if (kind === 'type' || kind === 'write') return { kind, text: `bản nháp ${next(1000)}` };
    if (kind === 'wait') return { kind, ms: 1 + next(400) };
    return { kind } as Operation;
  });
}

function run(operations: readonly Operation[], debounced: boolean, reuseUsers: boolean) {
  jest.useFakeTimers();
  let state = verifiedAs('user-0');
  let fresh = 0;
  let typed: HorizonDraft = { text: '', images: [] };
  const apply = (action: AccessAction) => { state = accessReducer(state, action); };
  const sync = createDraftSync<HorizonDraft>(delay);
  sync.bind((ownerId, draft) => apply({ type: 'horizon_draft_updated', ownerId, draft }));
  const owners = new Set<string | null>();
  const observe = (check?: (state: AccessState) => void) => { check?.(state); };
  for (const operation of operations) {
    switch (operation.kind) {
      case 'type':
        if (state.horizonDraft?.transferOnSignIn) break;
        typed = { text: operation.text, images: [] };
        if (debounced) sync.schedule(state.userId, typed);
        else apply({ type: 'horizon_draft_updated', ownerId: state.userId, draft: typed });
        break;
      case 'write':
        if (state.horizonDraft?.transferOnSignIn) break;
        typed = { text: operation.text, images: [] };
        if (debounced) sync.write(state.userId, typed);
        else apply({ type: 'horizon_draft_updated', ownerId: state.userId, draft: typed });
        break;
      case 'clear':
        typed = { text: '', images: [] };
        if (debounced) sync.cancel();
        apply({ type: 'horizon_draft_cleared', ownerId: state.userId });
        break;
      case 'switch-user': {
        if (debounced) sync.cancel();
        fresh += 1;
        const userId = reuseUsers ? `user-${fresh % 2}` : `user-${fresh}`;
        apply({ type: 'session_event', event: 'signed_in', userId });
        typed = { text: '', images: [] };
        break;
      }
      case 'sign-out':
        if (debounced) sync.cancel();
        apply({ type: 'session_ended' });
        typed = { text: '', images: [] };
        break;
      case 'transfer':
        if (state.userId === null) {
          if (debounced) sync.cancel();
          apply({ type: 'horizon_draft_transfer_requested', draft: typed });
        }
        break;
      case 'verify':
        if (state.userId !== null) apply({ type: 'otp_verified', userId: state.userId });
        break;
      case 'background':
        if (debounced) sync.flush();
        break;
      case 'wait':
        if (debounced) jest.advanceTimersByTime(operation.ms);
        break;
    }
    owners.add(state.userId);
    observe(current => {
      const draft = current.horizonDraft;
      if (draft !== null && !draft.transferOnSignIn) expect(draft.ownerId).toBe(current.userId);
    });
  }
  if (debounced) sync.flush();
  jest.useRealTimers();
  return state;
}

afterEach(() => jest.useRealTimers());

test('even when identity changes land inside the debounce window the debounced draft equals the immediate-write draft for every generated session', () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const operations = program(seed, 40);
    const immediate = run(operations, false, false);
    const debounced = run(operations, true, false);
    expect({ seed, draft: debounced.horizonDraft }).toEqual({ seed, draft: immediate.horizonDraft });
    expect({ seed, view: deriveAccess(debounced).horizonDraft }).toEqual({ seed, view: deriveAccess(immediate).horizonDraft });
  }
});

test('a draft is never visible to a different account even when accounts are reused inside the debounce window', () => {
  for (let seed = 1000; seed <= 1400; seed += 1) {
    const state = run(program(seed, 40), true, true);
    const view = deriveAccess(state);
    if (view.horizonDraft !== null) expect(state.horizonDraft?.ownerId).toBe(state.userId);
  }
});

test('an edit pending when the account changes is dropped by the owner guard instead of being written to the new account', () => {
  jest.useFakeTimers();
  let state = verifiedAs('user-a');
  const apply = (action: AccessAction) => { state = accessReducer(state, action); };
  const sync = createDraftSync<HorizonDraft>(delay);
  sync.bind((ownerId, draft) => apply({ type: 'horizon_draft_updated', ownerId, draft }));
  sync.schedule('user-a', { text: 'riêng của A', images: [] });
  apply({ type: 'session_ended' });
  apply({ type: 'session_event', event: 'signed_in', userId: 'user-b' });
  jest.advanceTimersByTime(delay);
  expect(state.horizonDraft).toBeNull();
  expect(deriveAccess(state).horizonDraft).toBeNull();
});

test('a guest edit pending when the user signs in is not adopted by the new account', () => {
  jest.useFakeTimers();
  let state: AccessState = { ...initialAccessState, bootstrapped: true, userId: null };
  const apply = (action: AccessAction) => { state = accessReducer(state, action); };
  const sync = createDraftSync<HorizonDraft>(delay);
  sync.bind((ownerId, draft) => apply({ type: 'horizon_draft_updated', ownerId, draft }));
  sync.schedule(null, { text: 'khách gõ dở', images: [] });
  apply({ type: 'session_event', event: 'signed_in', userId: 'user-b' });
  sync.flush();
  expect(state.horizonDraft).toBeNull();
});
