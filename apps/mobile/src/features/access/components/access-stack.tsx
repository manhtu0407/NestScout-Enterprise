import { Stack, usePathname } from 'expo-router';
import { LoadingView } from '@/features/shared';

import { canEnterArea } from '../routing/route-policy';
import { useAccess } from '../state/access-provider';

export function AccessStack() {
  const access = useAccess();
  const path = usePathname();
  if (path !== '/' && path !== '/requests' && (access.phase === 'bootstrapping' || access.phase === 'resolving')) {
    return <LoadingView label={access.phase === 'bootstrapping' ? 'Starting NestScout' : 'Checking your account'} />;
  }
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="requests" />
      <Stack.Screen name="community" options={{ animation: 'none' }} />
      <Stack.Screen name="me" options={{ animation: 'none' }} />
      <Stack.Screen name="section" />
      <Stack.Screen name="service" />
      <Stack.Protected guard={canEnterArea(access, 'guest')}>
        <Stack.Screen name="(guest)/explore" />
      </Stack.Protected>
      <Stack.Protected guard={canEnterArea(access, 'auth')}>
        <Stack.Screen name="(auth)/phone" />
        <Stack.Screen name="(auth)/verify" options={{ animation: 'fade' }} />
        <Stack.Screen name="(auth)/email" options={{ animation: 'fade' }} />
      </Stack.Protected>
      <Stack.Protected guard={canEnterArea(access, 'client')}>
        <Stack.Screen name="(client)/client-home" />
      </Stack.Protected>
      <Stack.Protected guard={canEnterArea(access, 'worker')}>
        <Stack.Screen name="(worker)/worker-home" />
      </Stack.Protected>
    </Stack>
  );
}
