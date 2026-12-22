import { StyleSheet, Text, View, type ColorValue } from 'react-native';

import { GlassSurface, Icon, PressScale, type IconName } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

const metrics = horizonLayout.kaelAttention;
const colors = horizonColors.kaelAttention;

type NoticeAction = { label: string; accessibilityLabel?: string; onPress: () => void };

type Props = {
  icon: IconName;
  iconColor: ColorValue;
  title?: string;
  body: string;
  timer?: string | null;
  action?: NoticeAction | null;
  close?: NoticeAction | null;
  testID?: string;
  onHeight: (height: number) => void;
};

export function NoticeCard({ icon, iconColor, title, body, timer = null, action = null, close = null, testID, onHeight }: Props) {
  return <View testID={testID} onLayout={event => onHeight(event.nativeEvent.layout.height)}>
    <GlassSurface variant="sheet" radius={metrics.radius} style={styles.card}>
      <View style={styles.glyph}><Icon name={icon} size={metrics.iconSize} color={iconColor} strokeWidth={metrics.iconStroke}/></View>
      <View style={styles.copy}>
        <View accessibilityRole="alert" accessibilityLiveRegion="polite" accessibilityLabel={title === undefined ? body : `${title}. ${body}`} style={styles.message}>
          {title !== undefined && <Text style={styles.title}>{title}</Text>}
          <Text style={title === undefined ? styles.lead : styles.body}>{body}</Text>
        </View>
        {action && <PressScale accessibilityRole="button" accessibilityLabel={action.accessibilityLabel ?? action.label} onPress={action.onPress} wrapperStyle={styles.actionWrap} style={styles.action}>
          <Text style={styles.actionText}>{action.label}</Text>
        </PressScale>}
      </View>
      {timer !== null && <Text accessibilityLabel={`Còn ${timer}`} style={styles.timer}>{timer}</Text>}
      {close && <PressScale accessibilityRole="button" accessibilityLabel={close.label} onPress={close.onPress} wrapperStyle={styles.closeWrap} style={styles.close}>
        <Icon name="close" size={metrics.closeIcon} color={colors.inkMuted}/>
      </PressScale>}
    </GlassSurface>
  </View>;
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'flex-start', gap: metrics.gap, paddingHorizontal: metrics.paddingHorizontal, paddingVertical: metrics.paddingVertical },
  glyph: { height: metrics.titleLine, justifyContent: 'center' },
  copy: { flex: 1, minWidth: 0 },
  message: { gap: metrics.copyGap },
  title: { color: colors.ink, fontSize: metrics.titleSize, lineHeight: metrics.titleLine, fontWeight: metrics.titleWeight },
  body: { color: colors.inkMuted, fontSize: metrics.bodySize, lineHeight: metrics.bodyLine },
  lead: { color: colors.ink, fontSize: metrics.titleSize, lineHeight: metrics.titleLine },
  timer: { color: colors.ink, fontSize: metrics.titleSize, lineHeight: metrics.titleLine, fontWeight: metrics.titleWeight, fontVariant: ['tabular-nums'] },
  actionWrap: { alignSelf: 'flex-start', marginBottom: metrics.actionOverhang },
  action: { minHeight: metrics.touch, justifyContent: 'center' },
  actionText: { color: colors.ink, fontSize: metrics.titleSize, fontWeight: metrics.titleWeight },
  closeWrap: { marginTop: metrics.closeTop, marginBottom: metrics.closeTop, marginRight: metrics.closeRight },
  close: { width: metrics.touch, height: metrics.touch, alignItems: 'center', justifyContent: 'center' },
});
