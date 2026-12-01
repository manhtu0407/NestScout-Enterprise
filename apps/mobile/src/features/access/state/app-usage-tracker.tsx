import { useEffect } from 'react';
import { AppState } from 'react-native';

import { appUsageClock, usageBeatMs, type AppUsageClock } from '@/lib/app-usage';

import { useAccess } from './access-provider';

export function AppUsageTracker({ clock = appUsageClock }: { clock?: AppUsageClock }) {
  const { phase, userId } = useAccess();
  const restored = phase !== 'bootstrapping';

  useEffect(() => {
    clock.setForeground(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
    const appState = AppState.addEventListener('change', next => clock.setForeground(next === 'active'));
    const beat = setInterval(() => clock.beat(), usageBeatMs);
    return () => {
      appState.remove();
      clearInterval(beat);
      clock.setForeground(false);
    };
  }, [clock]);

  useEffect(() => {
    if (restored) clock.setUser(userId);
  }, [clock, restored, userId]);

  return null;
}
