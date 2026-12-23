import { StatusBar } from 'expo-status-bar';

import { AccessProvider, AccessStack, AppUsageTracker, getDefaultAccessServices } from '@/features/access';
import { JobSignoffHost, SectionCacheGuard, TermsGate } from '@/features/horizon';
import { PreferencesProvider, usePreferences } from '@/lib/preferences-provider';
import { useTypeface } from '@/theme/use-typeface';
import { hideWebScrollbars } from '@/theme/web-scrollbars';

hideWebScrollbars();

export const unstable_settings = { anchor: 'index' };

function AppStatusBar() {
  return <StatusBar style={usePreferences().resolvedAppearance === 'dark' ? 'light' : 'dark'} />;
}

export default function RootLayout() {
  const typefaceReady = useTypeface();
  if (!typefaceReady) return null;
  return (
    <PreferencesProvider>
      <AccessProvider services={getDefaultAccessServices()}>
        <AppStatusBar />
        <AppUsageTracker />
        <SectionCacheGuard />
        <TermsGate hosts={<JobSignoffHost />}>
          <AccessStack />
        </TermsGate>
      </AccessProvider>
    </PreferencesProvider>
  );
}
