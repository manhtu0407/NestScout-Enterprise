import { fireEvent } from '@testing-library/react-native';
import { PanResponder } from 'react-native';
import type { GestureResponderEvent, PanResponderCallbacks, PanResponderGestureState } from 'react-native';

type Gestured = GestureResponderEvent & { gesture: PanResponderGestureState };

export function listenForSwipes() {
  return jest.spyOn(PanResponder, 'create').mockImplementation((config: PanResponderCallbacks) => ({
    panHandlers: {
      onMoveShouldSetResponder: (event: Gestured) => config.onMoveShouldSetPanResponder?.(event, event.gesture) ?? false,
      onResponderGrant: (event: Gestured) => config.onPanResponderGrant?.(event, event.gesture),
      onResponderMove: (event: Gestured) => config.onPanResponderMove?.(event, event.gesture),
      onResponderRelease: (event: Gestured) => config.onPanResponderRelease?.(event, event.gesture),
    } as never,
    getInteractionHandle: () => undefined,
  }) as never);
}

export async function swipe(target: Parameters<typeof fireEvent>[0], dx: number, dy: number) {
  const gesture = { dx, dy, vx: 0, vy: 0 } as PanResponderGestureState;
  const still = { dx: 0, dy: 0, vx: 0, vy: 0 } as PanResponderGestureState;
  await fireEvent(target, 'moveShouldSetResponder', { gesture });
  await fireEvent(target, 'responderGrant', { gesture: still });
  await fireEvent(target, 'responderRelease', { gesture: still });
}
