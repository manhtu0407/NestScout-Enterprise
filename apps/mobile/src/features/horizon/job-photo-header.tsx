import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ImageSourcePropType } from 'react-native';

import { SwipeShield } from '@/features/shared';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors, useHorizonPalette } from '@/theme/palette';

import { ScrollEdgeFade } from './scroll-edge-fade';
import { StoredImage } from './stored-image';

const metrics = horizonLayout.workerJobs;
const colors = horizonColors.workerJobs;

type Props = { photos: readonly ImageSourcePropType[]; title: string };

const photoKey = (photo: ImageSourcePropType, index: number) => typeof photo === 'object' && 'uri' in photo && photo.uri ? photo.uri : String(index);

export function JobPhotoHeader({ photos: stored, title }: Props) {
  const localize = useLocalizedCopy();
  const [missing, setMissing] = useState<readonly string[]>([]);
  const [tried, setTried] = useState(stored);
  if (tried !== stored) {
    setTried(stored);
    setMissing([]);
  }
  const drop = useCallback((key: string) => setMissing(keys => keys.includes(key) ? keys : [...keys, key]), []);
  const photos = stored.map((source, index) => ({ source, key: photoKey(source, index) })).filter(photo => !missing.includes(photo.key));
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(0);
  const [browsed, setBrowsed] = useState(false);
  const cardFill = useHorizonPalette().requestsScreen.cardFill;
  const several = photos.length > 1;
  if (photos.length === 0) return null;
  const shown = Math.min(page, photos.length - 1) + 1;
  return (
    <SwipeShield style={styles.frame}>
      <ScrollView
        testID="scene-photos"
        horizontal
        pagingEnabled
        scrollEnabled={several}
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={metrics.photoScrollThrottle}
        onLayout={event => setWidth(event.nativeEvent.layout.width)}
        onScrollBeginDrag={() => setBrowsed(true)}
        onScroll={event => { if (event.nativeEvent.contentOffset.x > 0) setBrowsed(true); if (width > 0) setPage(Math.min(photos.length - 1, Math.max(0, Math.round(event.nativeEvent.contentOffset.x / width)))); }}
      >
        {photos.map((photo, index) => (
          <HeaderPhoto key={photo.key} id={photo.key} source={browsed || index === 0 ? photo.source : null} onMissing={drop} label={localize(`Ảnh hiện trường ${index + 1}/${photos.length}, ${title}`, `Scene photo ${index + 1} of ${photos.length}, ${title}`)} width={width} />
        ))}
      </ScrollView>
      <ScrollEdgeFade edge="bottom" solid={metrics.photoSeam} fade={metrics.photoFade} color={cardFill} blurred={false} />
      {several ? (
        <View pointerEvents="none" style={styles.count}>
          <Text style={styles.countText}>{`${shown}/${photos.length}`}</Text>
        </View>
      ) : null}
    </SwipeShield>
  );
}

function HeaderPhoto({ id, source, label, width, onMissing }: { id: string; source: ImageSourcePropType | null; label: string; width: number; onMissing: (key: string) => void }) {
  const unavailable = useCallback(() => onMissing(id), [id, onMissing]);
  if (source === null) return <View accessible accessibilityRole="image" accessibilityLabel={label} style={[styles.photo, { width }]} />;
  return <StoredImage source={source} onUnavailable={unavailable} resizeMode="cover" accessibilityIgnoresInvertColors accessibilityRole="image" accessibilityLabel={label} style={[styles.photo, { width }]} />;
}

const styles = StyleSheet.create({
  frame: { height: metrics.photoHeight, backgroundColor: horizonColors.requestsScreen.cardFill },
  photo: { height: metrics.photoHeight - metrics.photoSeam },
  count: { position: 'absolute', top: metrics.photoCountInset, right: metrics.photoCountInset, height: metrics.photoCountHeight, justifyContent: 'center', paddingHorizontal: metrics.photoCountPadding, borderRadius: metrics.photoCountRadius, backgroundColor: colors.photoCountFill },
  countText: { color: colors.photoCountText, fontSize: metrics.photoCountSize, fontWeight: metrics.photoCountWeight, fontVariant: ['tabular-nums'] },
});
