import { StyleSheet, Text, View } from 'react-native';
import type { StyleProp, TextStyle } from 'react-native';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

const metrics = horizonLayout.kaelRichReply;
const colors = horizonColors.kaelReply;

type HazardReply = Readonly<{ warning: string; actions: readonly string[]; afterwards: readonly string[] }>;

export const kaelHazardReplies: readonly HazardReply[] = [
  {
    warning: 'Hãy tránh xa ổ cắm và cảnh báo người xung quanh.',
    actions: [
      'Đừng chạm vào ổ cắm, rút phích hoặc tự sửa.',
      'Chỉ ngắt điện ở aptomat riêng nếu bạn có thể tới đó an toàn.',
      'Nếu có khói, lửa hoặc không thể ngắt điện an toàn, hãy rời khu vực và gọi lực lượng ứng cứu địa phương từ nơi an toàn.',
    ],
    afterwards: ['Giữ mạch điện ngắt cho đến khi thợ điện có chuyên môn kiểm tra.', 'Chỉ xem xét phạm vi và giá sửa sau khi khu vực đã an toàn.'],
  },
  {
    warning: 'Hãy giữ khoảng cách và ngừng sử dụng khu vực hoặc thiết bị có dấu hiệu nguy hiểm.',
    actions: [
      'Chỉ ngắt nguồn nếu bạn có thể thao tác ở vị trí an toàn.',
      'Không chạm, tháo hoặc tự sửa.',
      'Nếu có khói, cháy, mùi gas hoặc nguy cơ tức thời, hãy rời khỏi khu vực, cảnh báo những người xung quanh và gọi lực lượng ứng cứu địa phương từ nơi an toàn.',
    ],
    afterwards: ['Sau khi khu vực an toàn, hãy liên hệ người có chuyên môn để kiểm tra.'],
  },
];

const writtenAs = ({ warning, actions, afterwards }: HazardReply) => [warning, ...actions, ...afterwards].join(' ');

export function kaelHazardReply(text: string): HazardReply | null {
  const said = text.trim();
  for (const reply of kaelHazardReplies) {
    const written = writtenAs(reply);
    const added = said.slice(written.length);
    if (!said.startsWith(written) || !/^(?:\s|$)/.test(added)) continue;
    return added === '' ? reply : { ...reply, afterwards: [...reply.afterwards, added.trim()] };
  }
  return null;
}

export function KaelHazardReply({ reply, style }: { reply: HazardReply; style: StyleProp<TextStyle> }) {
  return <View accessibilityLiveRegion="assertive" style={styles.root}>
    <Text accessibilityRole="header" selectable style={[style, styles.warning]}>{reply.warning}</Text>
    <View style={styles.actions}>{reply.actions.map(action => <View key={action} style={styles.action}>
      <Text style={[style, styles.bullet]}>•</Text>
      <Text selectable style={[style, styles.instruction]}>{action}</Text>
    </View>)}</View>
    <Text selectable style={style}>{reply.afterwards.join(' ')}</Text>
  </View>;
}

const styles = StyleSheet.create({
  root: { gap: metrics.blockGap },
  warning: { color: colors.danger, fontSize: metrics.dangerSize, lineHeight: metrics.dangerLineHeight, letterSpacing: metrics.dangerTracking, fontWeight: metrics.dangerWeight },
  actions: { gap: metrics.listGap },
  action: { flexDirection: 'row' },
  bullet: { width: metrics.bulletWidth, color: colors.danger },
  instruction: { flex: 1, color: colors.ink },
});
