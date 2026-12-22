import { StyleSheet, Text, View } from 'react-native';
import type { StyleProp, TextStyle } from 'react-native';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

const metrics = horizonLayout.kaelRichReply;
const colors = horizonColors.kaelReply;

export const kaelHazardParts = {
  warning: 'Hãy tránh xa ổ cắm và cảnh báo người xung quanh.',
  actions: [
    'Đừng chạm vào ổ cắm, rút phích hoặc tự sửa. Chỉ ngắt điện ở aptomat riêng nếu bạn có thể tới đó an toàn.',
    'Nếu có khói, lửa hoặc không thể ngắt điện an toàn, hãy rời khu vực và gọi lực lượng ứng cứu địa phương từ nơi an toàn.',
  ],
  afterwards: 'Giữ mạch điện ngắt cho đến khi thợ điện có chuyên môn kiểm tra. Chỉ xem xét phạm vi và giá sửa sau khi khu vực đã an toàn.',
} as const;

const hazardReply = [kaelHazardParts.warning, ...kaelHazardParts.actions, kaelHazardParts.afterwards].join(' ');

export function isKaelHazardReply(text: string): boolean {
  return text.trim() === hazardReply;
}

export function KaelHazardReply({ style }: { style: StyleProp<TextStyle> }) {
  return <View accessibilityLiveRegion="assertive" style={styles.root}>
    <Text accessibilityRole="header" selectable style={[style, styles.warning]}>{kaelHazardParts.warning}</Text>
    {kaelHazardParts.actions.map(action => <Text key={action} selectable style={[style, styles.action]}>{action}</Text>)}
    <Text selectable style={style}>{kaelHazardParts.afterwards}</Text>
  </View>;
}

const styles = StyleSheet.create({
  root: { gap: metrics.blockGap },
  warning: { color: colors.danger, fontSize: metrics.dangerSize, lineHeight: metrics.dangerLineHeight, letterSpacing: metrics.dangerTracking, fontWeight: metrics.dangerWeight },
  action: { color: colors.ink },
});
