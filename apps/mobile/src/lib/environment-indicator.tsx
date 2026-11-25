import { Text } from 'react-native';

export function EnvironmentIndicator() {
  const target = process.env.EXPO_PUBLIC_NESTSCOUT_TARGET;
  if (!__DEV__ || (target !== 'local' && target !== 'hosted-canary')) return null;
  const identity = JSON.stringify({ commit: process.env.EXPO_PUBLIC_NESTSCOUT_CANDIDATE_SHA, tree: process.env.EXPO_PUBLIC_NESTSCOUT_CANDIDATE_TREE,
    dirty: process.env.EXPO_PUBLIC_NESTSCOUT_CANDIDATE_DIRTY !== '0', backend: process.env.EXPO_PUBLIC_SUPABASE_URL });
  return <Text nativeID="nestscout-environment" accessibilityRole="text" accessibilityLabel={`${target} ${identity}`} style={{ backgroundColor: '#692600', color: '#fff', textAlign: 'center', fontWeight: '700' }}>
    {target === 'hosted-canary' ? 'CANARY TEST ENVIRONMENT' : 'LOCAL TEST ENVIRONMENT'}
  </Text>;
}
