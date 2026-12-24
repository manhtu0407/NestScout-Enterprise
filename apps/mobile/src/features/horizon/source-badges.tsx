import { StyleSheet, Text, View } from 'react-native';
import { Globe } from 'lucide-react-native';
import { PressScale } from '@/features/shared';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { openLink } from './kael-streaming-text';
import type { WebSource } from './web-sources';

const metrics = horizonLayout.kaelSourceBadge;
const colors = horizonColors.kaelReply;

export function SourceBadges({ sources, note }: { sources: readonly WebSource[]; note?: string }) {
  const localize = useLocalizedCopy();
  return <View style={styles.root}>
    {note !== undefined && <Text style={styles.note}>{note}</Text>}
    <View style={styles.row}>{sources.map(({ url, domain, title }) => {
      const repeated = title !== '' && sources.some(other => other.url !== url && other.domain === domain);
      const label = repeated ? `${domain} · ${title}` : domain;
      return <PressScale key={url} accessibilityRole="link" accessibilityLabel={localize(`Nguồn: ${label}`, `Source: ${label}`)} accessibilityHint={localize('Mở trang web', 'Opens the web page')} hitSlop={metrics.slop} onPress={() => openLink(url)} wrapperStyle={styles.wrapper} style={styles.badge}>
        <Globe size={metrics.icon} color={colors.muted} strokeWidth={metrics.iconStroke} style={styles.icon}/>
        <Text numberOfLines={1} style={styles.label}>{label}</Text>
      </PressScale>;
    })}</View>
  </View>;
}

const styles = StyleSheet.create({
  root: { gap: metrics.gap },
  note: { color: colors.muted, fontSize: horizonLayout.kaelRichReply.captionSize, lineHeight: horizonLayout.kaelRichReply.captionLineHeight },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: metrics.gap },
  wrapper: { maxWidth: metrics.maxWidth },
  badge: { minHeight: metrics.height, flexDirection: 'row', alignItems: 'center', gap: metrics.innerGap, paddingLeft: metrics.paddingLeft, paddingRight: metrics.paddingRight, borderRadius: metrics.radius, backgroundColor: colors.optionFill },
  icon: { flexShrink: 0 },
  label: { flexShrink: 1, color: colors.ink, fontSize: metrics.size, fontWeight: metrics.weight, letterSpacing: metrics.tracking },
});
