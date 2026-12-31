import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';

export function useRevisit(onRevisit: () => void, refreshOnResume = false): void {
  const visited = useRef(false);
  const latest = useRef(onRevisit);
  useEffect(() => { latest.current = onRevisit; });
  useFocusEffect(useCallback(() => {
    if (visited.current) latest.current();
    visited.current = true;
    if (!refreshOnResume) return;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') latest.current();
    });
    return () => subscription.remove();
  }, [refreshOnResume]));
}
