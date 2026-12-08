import { StyleSheet, Text, View } from 'react-native';

import { useLocalizedCopy } from '@/lib/preferences-provider';
import { PressScale, type WorkerQualificationRecord, type WorkerQualificationStatus } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

const metrics = horizonLayout.profileKit;
const colors = horizonColors.profileKit;
const button = horizonLayout.workerReadinessCardStyle;

type Props = {
  qualification: WorkerQualificationRecord;
  busy: boolean;
  onSubmit: () => void;
};

export function WorkerQualificationCard({ qualification, busy, onSubmit }: Props) {
  const localize = useLocalizedCopy();
  const { status, reason, can_submit: canSubmit, work_available: workAvailable } = qualification;
  const ok = status === 'approved';
  const copy: Record<WorkerQualificationStatus, readonly [string, string]> = {
    incomplete: [localize('Chưa gửi xét duyệt', 'Not submitted for review'), localize('Hoàn thiện hồ sơ rồi gửi để NestScout xét duyệt trước khi nhận việc.', 'Finish your profile, then submit it to NestScout for review before taking jobs.')],
    pending_review: [localize('Đang chờ xét duyệt', 'Review pending'), localize('NestScout đang xem hồ sơ của bạn. Bạn vẫn có thể xem và chuẩn bị hồ sơ.', 'NestScout is reviewing your profile. You can still browse and prepare it.')],
    approved: [localize('Hồ sơ đã được duyệt', 'Profile approved'), workAvailable ? localize('Bạn có thể bật nhận việc.', 'You can switch on job intake.') : localize('Hồ sơ đã duyệt nhưng chưa đủ điều kiện nhận việc. Kiểm tra các mục còn thiếu.', 'Approved, but not yet eligible for jobs. Check the missing items.')],
    rejected: [localize('Hồ sơ chưa được duyệt', 'Profile not approved'), localize('Sửa hồ sơ theo lý do bên dưới rồi gửi lại.', 'Fix your profile as described below, then submit again.')],
    suspended: [localize('Nhận việc đang tạm ngưng', 'Job intake suspended'), localize('Liên hệ NestScout để được hỗ trợ.', 'Contact NestScout for support.')],
  };
  const systemReasons: Record<string, string> = {
    'Profile changed; submit again for review': localize('Hồ sơ đã thay đổi. Hãy gửi xét duyệt lại.', 'Your profile changed. Submit it for review again.'),
    'Account ownership was re-established; submit again for review': localize('Quyền sở hữu tài khoản đã được xác lập lại. Hãy gửi xét duyệt lại.', 'Account ownership was re-established. Submit it for review again.'),
  };
  const shownReason = reason === null ? null : systemReasons[reason] ?? reason;
  const [title, caption] = copy[status];
  const label = status === 'rejected' ? localize('Gửi lại xét duyệt', 'Resubmit for review') : localize('Gửi xét duyệt', 'Submit for review');
  return (
    <View accessibilityRole="summary" style={[styles.card, ok ? styles.cardOk : styles.cardWarn]}>
      <Text style={[styles.title, ok ? styles.textOk : styles.textWarn]}>{title}</Text>
      <Text style={[styles.caption, ok ? styles.textOk : styles.textWarn]}>{caption}</Text>
      {shownReason !== null && status !== 'approved' ? <Text accessibilityLabel={localize(`Lý do: ${shownReason}`, `Reason: ${shownReason}`)} style={[styles.caption, styles.textWarn]}>{shownReason}</Text> : null}
      {status === 'incomplete' || status === 'rejected' ? (
        <PressScale accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: busy || !canSubmit }} disabled={busy || !canSubmit} onPress={onSubmit} style={[styles.action, (busy || !canSubmit) && styles.disabled]}>
          <Text style={styles.actionLabel}>{label}</Text>
        </PressScale>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: metrics.cardRadius, padding: metrics.cardPadding, gap: metrics.innerGap, marginBottom: metrics.cardGap },
  cardWarn: { backgroundColor: colors.warnFill },
  cardOk: { backgroundColor: colors.okFill },
  title: { fontSize: button.titleFontSize, fontWeight: button.titleFontWeight },
  caption: { fontSize: button.captionFontSize, lineHeight: button.captionLineHeight },
  textWarn: { color: colors.warnText },
  textOk: { color: colors.okText },
  action: { minHeight: metrics.stepHeight, borderRadius: metrics.cardRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.warnBar },
  actionLabel: { color: colors.okFill, fontSize: metrics.stepTitleSize, fontWeight: button.stepTitleFontWeight },
  disabled: { opacity: horizonLayout.workerReadinessCardStyle.stepDoneOpacity },
});
