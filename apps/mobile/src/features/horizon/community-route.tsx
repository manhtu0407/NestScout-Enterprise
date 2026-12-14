import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { KaelTabBar } from './kael-tab-bar';

const metrics = horizonLayout.supportScreens;

export function CommunityRoute() {
  const localize = useLocalizedCopy();
  const router = useRouter();
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.body}>
        <Text accessibilityRole="header" style={styles.title}>{localize('Cộng đồng', 'Community')}</Text>
        <Text style={styles.detail}>{localize('Tính năng này đang được xây dựng.', 'This feature is under construction.')}</Text>
      </View>
      <View style={styles.tabs}>
        <KaelTabBar active="community" onChat={() => router.dismissTo('/')} onCommunity={() => undefined} onMe={() => router.replace('/me')} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: horizonColors.bg },
  body: { flex: 1, paddingHorizontal: metrics.rowPaddingHorizontal, paddingTop: metrics.contentPaddingTop },
  title: { color: horizonColors.text, fontSize: metrics.heroNameSize, fontWeight: metrics.heroNameWeight },
  detail: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, marginTop: metrics.sectionTitleGap },
  tabs: { alignItems: 'center' },
});
