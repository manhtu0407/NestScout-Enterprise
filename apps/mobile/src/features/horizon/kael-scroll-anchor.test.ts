import { contentChanged, dragBegan, initialAnchor, keyboardSettled, keyboardStarted, messageSent, scrolled, sessionRestored, viewportChanged } from './kael-scroll-anchor';
import type { AnchorState } from './kael-scroll-anchor';

const threshold = 48;

function atEnd(): AnchorState {
  const grown = contentChanged(sessionRestored(initialAnchor()).state, 2000, threshold, false).state;
  const sized = viewportChanged(grown, 600, threshold).state;
  return scrolled(sized, { offset: 1400, content: 2000, viewport: 600 }, threshold);
}

function reading(): AnchorState {
  return dragBegan(scrolled(atEnd(), { offset: 300, content: 2000, viewport: 600 }, threshold));
}

test('opening a session scrolls to the end once and without animation', () => {
  const first = contentChanged(sessionRestored(initialAnchor()).state, 2000, threshold, false);
  expect(first.command).toEqual({ animated: false });
  expect(first.state.mode).toBe('bottom_follow');
});

test('the same measured size never issues a second scroll command', () => {
  const first = contentChanged(sessionRestored(initialAnchor()).state, 2000, threshold, false);
  expect(contentChanged(first.state, 2000, threshold, false).command).toBeNull();
});

test('a sent message animates only its first growth and later streamed growth is immediate', () => {
  const sent = messageSent(atEnd());
  const first = contentChanged(sent, 2100, threshold, false);
  expect(first.command).toEqual({ animated: true });
  const streamed = contentChanged(first.state, 2160, threshold, false);
  expect(streamed.command).toEqual({ animated: false });
  expect(contentChanged(streamed.state, 2220, threshold, false).command).toEqual({ animated: false });
});

test('reduce motion removes the animated send scroll', () => {
  expect(contentChanged(messageSent(atEnd()), 2100, threshold, true).command).toEqual({ animated: false });
});

test('a reader away from the end is not pulled by growth or by a resized viewport', () => {
  const state = reading();
  expect(state.mode).toBe('user_reading');
  expect(contentChanged(state, 2400, threshold, false).command).toBeNull();
  expect(viewportChanged(state, 300, threshold).command).toBeNull();
});

test('dragging away from a streaming reply stops following it', () => {
  const streaming = contentChanged(messageSent(atEnd()), 2100, threshold, false).state;
  const dragged = dragBegan(scrolled(streaming, { offset: 200, content: 2100, viewport: 600 }, threshold));
  expect(contentChanged(dragged, 2300, threshold, false).command).toBeNull();
});

test('scrolling back to the end resumes following', () => {
  const back = scrolled(reading(), { offset: 1700, content: 2000, viewport: 300 }, threshold);
  expect(back.mode).toBe('bottom_follow');
  expect(contentChanged(back, 2050, threshold, false).command).toEqual({ animated: false });
});

test('a follower stays pinned to the end while the keyboard moves, never animated', () => {
  let state = keyboardStarted(atEnd(), threshold);
  const first = viewportChanged(state, 520, threshold);
  expect(first.command).toEqual({ animated: false });
  const second = viewportChanged(first.state, 400, threshold);
  expect(second.command).toEqual({ animated: false });
  expect(viewportChanged(second.state, 400, threshold).command).toBeNull();
  state = second.state;
  expect(state.mode).toBe('keyboard_transition');
  expect(keyboardSettled(state).state.mode).toBe('bottom_follow');
});

test('a keyboard transition never pulls a reader to the end', () => {
  const started = keyboardStarted(reading(), threshold);
  const resized = viewportChanged(started, 300, threshold);
  expect(resized.command).toBeNull();
  const settled = keyboardSettled(resized.state);
  expect(settled.command).toBeNull();
  expect(settled.state.mode).toBe('user_reading');
});

test('sending while the keyboard is moving still follows the reply afterwards', () => {
  const started = keyboardStarted(atEnd(), threshold);
  const sent = messageSent(started);
  expect(sent.mode).toBe('keyboard_transition');
  const settled = keyboardSettled(sent);
  expect(settled.state.mode).toBe('sending');
  expect(contentChanged(settled.state, 2300, threshold, false).command).not.toBeNull();
});

test('settling a keyboard that never started changes nothing', () => {
  const state = atEnd();
  expect(keyboardSettled(state)).toEqual({ state, command: null });
});

test('switching session while reading old messages opens the new session at its end', () => {
  const restored = sessionRestored(reading()).state;
  expect(contentChanged(restored, 900, threshold, false).command).toEqual({ animated: false });
});

test('a sticky sending state survives a keyboard transition without a reader being invented', () => {
  const started = keyboardStarted(messageSent(atEnd()), threshold);
  expect(started.resume).toBe('sending');
});

test('a reader away from the end resumes as a reader after the keyboard', () => {
  expect(keyboardStarted(reading(), threshold).resume).toBe('user_reading');
});

test('opening a session with the same height as the previous one still scrolls to its end', () => {
  const restored = sessionRestored(reading());
  expect(restored.command).toEqual({ animated: false });
  expect(restored.state.mode).toBe('bottom_follow');
  expect(contentChanged(restored.state, 2000, threshold, false).command).toBeNull();
});

test('restoring before anything was measured waits for the first size', () => {
  expect(sessionRestored(initialAnchor()).command).toBeNull();
});

test('a stale scroll event with an older content size cannot overwrite the measured size', () => {
  const grown = contentChanged(atEnd(), 2400, threshold, false).state;
  const stale = scrolled(grown, { offset: 1400, content: 2000, viewport: 600 }, threshold);
  expect(stale).toEqual(grown);
  expect(contentChanged(stale, 2400, threshold, false).command).toBeNull();
});

test('a real shrink followed by a native scroll event at the new size keeps the state consistent', () => {
  const shrunk = contentChanged(atEnd(), 1500, threshold, false).state;
  const after = scrolled(shrunk, { offset: 900, content: 1500, viewport: 600 }, threshold);
  expect(after.content).toBe(1500);
  expect(after.offset).toBe(900);
});

test('staged growth after a session switch keeps following the end', () => {
  const restored = sessionRestored(reading()).state;
  const first = contentChanged(restored, 900, threshold, false);
  expect(first.command).toEqual({ animated: false });
  const second = contentChanged(first.state, 1700, threshold, false);
  expect(second.command).toEqual({ animated: false });
});
