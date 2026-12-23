import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';

import { AccessProvider, AccessStack, AppUsageTracker, getDefaultAccessServices } from '@/features/access';
import { SectionCacheGuard, JobSignoffHost } from '@/features/horizon';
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
        <View style={{ flex: 1 }}>
          <AccessStack />
        </View>
        <JobSignoffHost />
      </AccessProvider>
    </PreferencesProvider>
  );
}
