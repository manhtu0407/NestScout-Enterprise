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
  const blocked = !online && missingCount > 0;
  const [pressed, setPressed] = useState(false);
  return <Pressable
    accessibilityRole="switch"
    accessibilityLabel="Nhận việc mới"
    accessibilityHint={hint ?? (blocked ? `Hồ sơ còn thiếu ${missingCount} mục. Chạm để mở hồ sơ và bổ sung` : online ? 'Đang nhận việc. Chạm để tắt nhận việc' : 'Đang tắt. Chạm để bắt đầu nhận việc')}
    accessibilityState={{ checked: online }}
    onPress={onToggle}
    onPressIn={() => setPressed(true)}
    onPressOut={() => setPressed(false)}
    style={styles.row}
  >
    <View style={styles.copy}>
      <Text style={styles.title}>Nhận việc mới</Text>
      <Text numberOfLines={1} style={[styles.status, online && styles.statusOn, blocked && styles.statusNeeds]}>
        {blocked ? `Cần bổ sung ${missingCount} mục hồ sơ` : online ? 'Đang bật · sẵn sàng nhận việc' : 'Đang tắt · tạm dừng nhận việc'}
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
