import { StyleSheet, Text, View } from 'react-native';
import { PressScale } from '@/features/shared';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { LedgerRow } from './ledger-row';
import { draftFields, type DraftField, type RequestDraft } from './request-draft';

const metrics = horizonLayout.designKit;
const colors = horizonColors.designKit;

type Props = {
  draft: RequestDraft;
  onFill: (label: string) => void;
  onContinue: () => void;
};

export function RequestSummary({ draft, onFill, onContinue }: Props) {
  const localize = useLocalizedCopy();
  const labels: Readonly<Record<DraftField, string>> = {
    description: localize('Mô tả', 'Description'),
    location: localize('Địa điểm', 'Location'),
    preferred_time: localize('Thời gian', 'Time'),
  };
  const missing = draft.missing.length;
  return <View style={styles.root}>
    <View style={styles.head}>
      <Text style={styles.title}>{draft.title}</Text>
      <Text style={styles.status}>{missing > 0 ? localize(`Còn thiếu ${missing} mục`, `${missing} missing`) : localize('Đủ thông tin, chưa gửi', 'Ready, not sent')}</Text>
    </View>
    <View>
      {draftFields.map(field => {
        const absent = draft.missing.includes(field);
        const label = labels[field];
        return <LedgerRow key={field} label={label} value={absent ? localize('Chưa có', 'Missing') : localize('Đã có', 'Added')} missing={absent}
          trailing={absent ? <PressScale accessibilityRole="button" accessibilityLabel={localize(`Bổ sung ${label}`, `Add ${label}`)} hitSlop={metrics.gap} onPress={() => onFill(label)}><Text style={styles.fillText}>{localize('Bổ sung', 'Add')}</Text></PressScale> : null}/>;
      })}
    </View>
    {missing === 0 && <PressScale accessibilityRole="button" onPress={onContinue} style={styles.confirm}>
      <Text style={styles.confirmText}>{localize('Tới bước xác nhận', 'Go to confirmation')}</Text>
    </PressScale>}
  </View>;
}

const styles = StyleSheet.create({
  root: { borderRadius: metrics.radius, borderCurve: 'continuous', backgroundColor: colors.kaelBubble, padding: metrics.taskPadding, gap: metrics.gap },
  head: { gap: metrics.tiny },
  title: { color: colors.text, fontSize: metrics.titleSize, fontWeight: metrics.titleWeight, lineHeight: metrics.questionLine },
  status: { color: colors.muted, fontSize: metrics.captionSize, lineHeight: metrics.captionLine },
  fillText: { color: colors.text, fontSize: metrics.bodySize, fontWeight: metrics.titleWeight },
  confirm: { height: metrics.questionOptionMin, borderRadius: metrics.questionOptionRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.solidBg },
  confirmText: { color: colors.solidFg, fontSize: metrics.bodySize, fontWeight: metrics.titleWeight },
});
