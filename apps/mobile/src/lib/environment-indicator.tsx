import { Text } from 'react-native';

export function EnvironmentIndicator() {
  if (!__DEV__ || process.env.EXPO_PUBLIC_NESTSCOUT_TARGET !== 'local') return null;
  return <Text accessibilityRole="text" style={{ backgroundColor: '#692600', color: '#fff', textAlign: 'center', fontWeight: '700' }}>
    LOCAL TEST ENVIRONMENT
  </Text>;
}
