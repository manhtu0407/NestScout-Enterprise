import { Image, StyleSheet, Text, View } from 'react-native';
import type { ImageSourcePropType } from 'react-native';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { Badge } from './badge';

const metrics = horizonLayout.designKit;
const colors = horizonColors.designKit;

type Props = { title: string; hint: string; art: ImageSourcePropType };

export function QrFrame({ title, hint, art }: Props) {
  return <View accessibilityLabel={`${title}. Sắp ra mắt`} style={styles.root}>
    <Image accessibilityIgnoresInvertColors source={art} style={styles.art}/>
    <View style={styles.copy}>
      <Badge label="Sắp ra mắt" tone="warning" size="sm"/>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.hint}>{hint}</Text>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  root: { flexDirection: 'row', alignItems: 'center', gap: metrics.gap, padding: metrics.taskPadding, borderRadius: metrics.radius, backgroundColor: colors.surface, borderWidth: metrics.hair, borderColor: colors.border },
  art: { width: metrics.qrArtSize, height: metrics.qrArtSize },
  copy: { flex: 1, gap: metrics.tiny, alignItems: 'flex-start' },
  title: { color: colors.text, fontSize: metrics.bodySize, fontWeight: metrics.titleWeight },
  hint: { color: colors.muted, fontSize: metrics.captionSize, lineHeight: metrics.captionLine },
});
