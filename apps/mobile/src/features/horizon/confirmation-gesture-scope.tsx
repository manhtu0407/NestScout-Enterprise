import { useNavigation } from 'expo-router';
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

type Registration = (token: symbol, active: boolean) => void;

const ConfirmationGestureContext = createContext<Registration>(() => undefined);

export function ConfirmationGestureScope({ ownsSwipe = false, children }: { ownsSwipe?: boolean; children: ReactNode }) {
  const navigation = useNavigation();
  const tokens = useRef(new Set<symbol>());
  const [active, setActive] = useState(false);
  const register = useCallback<Registration>((token, present) => {
    if (present) tokens.current.add(token);
    else tokens.current.delete(token);
    setActive(tokens.current.size > 0);
  }, []);
  const locked = ownsSwipe || active;

  useLayoutEffect(() => {
    navigation.setOptions({ gestureEnabled: locked ? false : undefined, fullScreenGestureEnabled: locked ? false : undefined });
    return () => navigation.setOptions({ gestureEnabled: undefined, fullScreenGestureEnabled: undefined });
  }, [locked, navigation]);

  return <ConfirmationGestureContext.Provider value={register}>{children}</ConfirmationGestureContext.Provider>;
}

export function useConfirmationGesture(active: boolean) {
  const register = useContext(ConfirmationGestureContext);
  const token = useRef(Symbol('confirmation'));
  useLayoutEffect(() => {
    if (!active) return undefined;
    const current = token.current;
    register(current, true);
    return () => register(current, false);
  }, [active, register]);
}
