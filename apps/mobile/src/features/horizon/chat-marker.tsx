import { StyleSheet, Text, View, type ColorValue } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

const metrics = horizonLayout.designKit;
const colors = horizonColors.designKit;

export type MarkerTone = 'neutral' | 'info' | 'success' | 'warning';

const toneColor: Readonly<Record<MarkerTone, ColorValue>> = {
  neutral: colors.neutralFg,
  info: colors.infoFg,
  success: colors.successFg,
  warning: colors.warnFg,
};

type Props = { label: string; icon?: LucideIcon; tone?: MarkerTone };

export function ChatMarker({ label, icon: Glyph, tone = 'neutral' }: Props) {
  const tint = toneColor[tone];
  return <View accessibilityRole="text" accessibilityLabel={label} style={styles.root}>
    <View style={styles.line}/>
    <View style={styles.mark}>
      {Glyph !== undefined && <Glyph size={metrics.markerIcon} color={tint} strokeWidth={2.4}/>}
      <Text style={[styles.label, tone === 'warning' && { color: tint }]}>{label}</Text>
    </View>
    <View style={styles.line}/>
  </View>;
}

const styles = StyleSheet.create({
  root: { flexDirection: 'row', alignItems: 'center', gap: metrics.markerGap },
  line: { flex: 1, height: metrics.markerLine, backgroundColor: colors.border },
  mark: { flexDirection: 'row', alignItems: 'center', gap: metrics.quarter },
  label: { color: colors.muted, fontSize: metrics.captionSize },
});
