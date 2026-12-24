import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { Skeleton, SkeletonBlock } from './skeleton';

const metrics = horizonLayout.skeleton;
const home = horizonLayout.kaelHomeScreen;
const companion = horizonLayout.kaelCompanion;
const composer = horizonLayout.chatComposer;
const sidebarList = horizonLayout.sidebarList;

export function KaelHomeLoading({ label }: { label: string }) {
  return <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
    <Skeleton label={label} style={styles.root}>
      <View style={styles.body}>
        <SkeletonBlock width={companion.companionWidth} height={companion.companionWidth * companion.plushAspectRatio} radius={companion.companionWidth} style={styles.figure}/>
      </View>
      <View style={styles.footer}>
        <SkeletonBlock width="100%" height={composer.frameMinHeight} radius={composer.frameRadius}/>
        <SkeletonBlock width={metrics.disclaimerWidth} height={metrics.disclaimerHeight} radius={metrics.lineRadius} style={styles.disclaimer}/>
      </View>
    </Skeleton>
  </SafeAreaView>;
}

export function RecentSkeleton({ label }: { label: string }) {
  return <Skeleton label={label}>
    {metrics.recentRows.map((width, index) => <View key={index} style={styles.recentRow}>
      <SkeletonBlock width={width} height={metrics.recentTitleHeight} radius={metrics.recentTitleRadius}/>
    </View>)}
  </Skeleton>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: horizonColors.bg },
  root: { flex: 1, paddingHorizontal: home.rootPaddingHorizontal, overflow: 'hidden' },
  body: { flex: 1, marginTop: companion.navHeight },
  figure: { position: 'absolute', bottom: -companion.companionSeatOverlap, left: companion.companionLeft - home.rootPaddingHorizontal },
  footer: { paddingBottom: home.footerPaddingBottom },
  disclaimer: { alignSelf: 'center', marginTop: home.disclaimerMarginTop },
  recentRow: { minHeight: sidebarList.rowHeight, justifyContent: 'center', paddingHorizontal: sidebarList.rowPadding },
});
