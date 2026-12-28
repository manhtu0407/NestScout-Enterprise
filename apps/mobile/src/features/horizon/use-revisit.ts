import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';

export function useRevisit(onRevisit: () => void): void {
  const visited = useRef(false);
  const latest = useRef(onRevisit);
  useEffect(() => { latest.current = onRevisit; });
  useFocusEffect(useCallback(() => {
    if (visited.current) latest.current();
    visited.current = true;
  }, []));
}
