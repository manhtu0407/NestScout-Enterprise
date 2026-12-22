import { Image, StyleSheet } from 'react-native';

import { horizonLayout } from '@/theme/layout';

import { payoutIconImages, type PayoutIconId } from './sidebar-icon-assets';

export function PayoutArt({ id, hero = false }: { id: PayoutIconId; hero?: boolean }) {
  return <Image accessibilityIgnoresInvertColors source={payoutIconImages[id]} resizeMode="contain" style={hero ? styles.hero : styles.row} />;
}

const styles = StyleSheet.create({
  row: { width: horizonLayout.supportScreens.rowArtSize, height: horizonLayout.supportScreens.rowArtSize },
  hero: { width: horizonLayout.workerEarningsScreenStyle.heroArtSize, height: horizonLayout.workerEarningsScreenStyle.heroArtSize },
});
