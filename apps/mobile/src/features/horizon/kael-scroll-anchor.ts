export type AnchorMode = 'bottom_follow' | 'user_reading' | 'sending' | 'restoring' | 'keyboard_transition';

export type ScrollCommand = { animated: boolean } | null;

export type AnchorState = {
  mode: AnchorMode;
  resume: 'bottom_follow' | 'user_reading' | 'sending' | 'restoring';
  offset: number;
  reportedOffset: number;
  content: number;
  viewport: number;
  issuedContent: number;
  issuedViewport: number;
};

export type Transition = { state: AnchorState; command: ScrollCommand };

type Frame = { offset: number; content: number; viewport: number };

export function initialAnchor(): AnchorState {
  return { mode: 'bottom_follow', resume: 'bottom_follow', offset: 0, reportedOffset: 0, content: 0, viewport: 0, issuedContent: -1, issuedViewport: -1 };
}

function gap(frame: Frame): number {
  return frame.content - (frame.offset + frame.viewport);
}

function sticky(mode: AnchorMode): boolean {
  return mode === 'sending' || mode === 'restoring';
}

function wantsEnd(mode: AnchorMode, near: boolean): boolean {
  return sticky(mode) || near;
}

function issue(state: AnchorState, animated: boolean): Transition {
  if (state.issuedContent === state.content && state.issuedViewport === state.viewport) return { state, command: null };
  const offset = animated ? state.offset : Math.max(0, state.content - state.viewport);
  const next: AnchorState = { ...state, offset, mode: state.mode === 'restoring' ? 'bottom_follow' : state.mode, issuedContent: state.content, issuedViewport: state.viewport };
  return { state: next, command: { animated } };
}

function measured(before: AnchorState, change: Partial<Frame>, threshold: number, mayAnimate: boolean, reduceMotion: boolean): Transition {
  const after = { ...before, ...change };
  const near = Math.min(gap(before), gap(after)) <= threshold;
  if (after.mode === 'keyboard_transition') return after.resume === 'user_reading' ? { state: after, command: null } : issue(after, false);
  if (!wantsEnd(after.mode, near)) return { state: after, command: null };
  const animated = mayAnimate && after.mode === 'sending' && after.issuedContent === -1 && !reduceMotion;
  return issue(after, animated);
}

export function contentChanged(state: AnchorState, height: number, threshold: number, reduceMotion: boolean): Transition {
  return measured(state, { content: height }, threshold, true, reduceMotion);
}

export function viewportChanged(state: AnchorState, height: number, threshold: number): Transition {
  return measured(state, { viewport: height }, threshold, false, true);
}

export function scrolled(state: AnchorState, frame: Frame, threshold: number): AnchorState {
  if (frame.content < state.content) return state;
  const after = { ...state, ...frame, reportedOffset: frame.offset };
  const near = gap(frame) <= threshold;
  const movedUp = frame.offset < state.reportedOffset && frame.content === state.content && frame.viewport === state.viewport;
  if (state.mode === 'sending' && movedUp && !near) return { ...after, mode: 'user_reading' };
  if (state.mode === 'user_reading' && near) return { ...after, mode: 'bottom_follow' };
  return after;
}

export function dragBegan(state: AnchorState): AnchorState {
  if (state.mode === 'keyboard_transition') return { ...state, resume: 'user_reading' };
  return { ...state, mode: 'user_reading' };
}

export function messageSent(state: AnchorState): AnchorState {
  if (state.mode === 'keyboard_transition') return { ...state, resume: 'sending', issuedContent: -1, issuedViewport: -1 };
  return { ...state, mode: 'sending', issuedContent: -1, issuedViewport: -1 };
}

export function sessionRestored(state: AnchorState): Transition {
  const restoring: AnchorState = { ...state, mode: 'restoring', resume: 'restoring', offset: 0, issuedContent: -1, issuedViewport: -1 };
  if (restoring.content === 0) return { state: restoring, command: null };
  return issue(restoring, false);
}

export function keyboardStarted(state: AnchorState, threshold: number): AnchorState {
  if (state.mode === 'keyboard_transition') return state;
  const near = gap(state) <= threshold;
  const resume = sticky(state.mode) ? state.mode : near && state.mode !== 'user_reading' ? 'bottom_follow' : 'user_reading';
  return { ...state, mode: 'keyboard_transition', resume };
}

export function keyboardSettled(state: AnchorState): Transition {
  if (state.mode !== 'keyboard_transition') return { state, command: null };
  const resumed: AnchorState = { ...state, mode: state.resume, issuedContent: -1, issuedViewport: -1 };
  if (state.resume === 'user_reading') return { state: resumed, command: null };
  return issue(resumed, false);
}
