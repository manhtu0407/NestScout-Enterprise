import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { LiquidSwitchTrack } from './liquid-switch';

type Props = {
  online: boolean;
  onToggle: () => void;
  hint?: string;
  missingCount?: number;
};

const metrics = horizonLayout.workerSidebar;
const colors = horizonColors.workerSidebar;

export function AvailabilitySwitch({ online, onToggle, hint, missingCount = 0 }: Props) {
  const localize = useLocalizedCopy();
  const blocked = !online && missingCount > 0;
  const [pressed, setPressed] = useState(false);
  return <Pressable
    accessibilityRole="switch"
    accessibilityLabel={localize("Nhận việc mới", "Take new jobs")}
    accessibilityHint={hint ?? (blocked ? localize(`Hồ sơ còn thiếu ${missingCount} mục. Chạm để mở hồ sơ và bổ sung`, "Your profile still needs " + (missingCount) + " items. Tap to open your profile and finish it.") : online ? localize('Đang nhận việc. Chạm để tắt nhận việc', "Accepting jobs. Tap to stop.") : localize('Đang tắt. Chạm để bắt đầu nhận việc', "Unavailable. Tap to start accepting jobs."))}
    accessibilityState={{ checked: online }}
    onPress={onToggle}
    onPressIn={() => setPressed(true)}
    onPressOut={() => setPressed(false)}
    style={styles.row}
  >
    <View style={styles.copy}>
      <Text style={styles.title}>{localize("Nhận việc mới", "Take new jobs")}</Text>
      <Text numberOfLines={1} style={[styles.status, online && styles.statusOn, blocked && styles.statusNeeds]}>
        {hint ?? (blocked ? localize(`Cần bổ sung ${missingCount} mục hồ sơ`, (missingCount) + " profile items still needed") : online ? localize('Đang bật · sẵn sàng nhận việc', "On · ready to take jobs") : localize('Đang tắt · tạm dừng nhận việc', "Off · not taking jobs"))}
      </Text>
    </View>
    <LiquidSwitchTrack value={online} pressed={pressed}/>
  </Pressable>;
}

const styles = StyleSheet.create({
  row: { minHeight: metrics.switchRowHeight, flexDirection: 'row', alignItems: 'center', gap: metrics.switchGap, paddingHorizontal: metrics.cardPadding, borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill },
  copy: { flex: 1, gap: metrics.statCopyGap },
  title: { color: colors.ink, fontSize: metrics.statValueSize, fontWeight: metrics.statValueWeight },
  status: { color: colors.muted, fontSize: metrics.statCaptionSize },
  statusOn: { color: colors.accentText },
  statusNeeds: { color: colors.needsText },
});
