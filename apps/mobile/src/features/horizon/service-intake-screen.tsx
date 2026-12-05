import { useLocalizedCopy, usePreferences } from '@/lib/preferences-provider';
import { StyleSheet, Text, View } from 'react-native';

import { PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { descriptionField, locationField, maxDescriptionLength, maxLocationLength, preferredField, preferredOptions, type IntakeField, type ServiceCategory } from './service-catalog';
import { IntakeFieldInput } from './service-intake-fields';
import { activeSafetyNotice, kaelIntakePrompt, summaryLines } from './service-intake';
import { navigationTitle } from './content';
import { intakeText } from './service-intake-strings';
import { SupportCard, SupportShell, supportStyles } from './support-shell';
import { useServiceIntake } from './use-service-intake';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;

type Props = {
  category: ServiceCategory;
  userId: string;
  onBack: () => void;
  onOpenRequests: (requestId: string) => void;
  onAskKael: (prompt: string) => void;
};

const commonFields = (category: ServiceCategory): readonly IntakeField[] => [
  { id: descriptionField, label: category.descriptionLabel, kind: 'multiline', required: true, placeholder: category.descriptionPlaceholder, maxLength: maxDescriptionLength },
  { id: locationField, label: 'Địa điểm thực hiện', kind: 'text', required: true, placeholder: 'Số nhà, đường, phường, quận', maxLength: maxLocationLength },
];

const preferredFieldDefinition: IntakeField = { id: preferredField, label: 'Thời gian mong muốn (chưa phải lịch hẹn đã xác nhận)', kind: 'choice', options: preferredOptions, maxLength: 40 };

function Action({ label, onPress, disabled = false, secondary = false }: { label: string; onPress: () => void; disabled?: boolean; secondary?: boolean }) {
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[secondary ? supportStyles.secondary : supportStyles.primary, disabled && styles.disabled]} wrapperStyle={styles.action}>
      <Text style={secondary ? supportStyles.secondaryLabel : supportStyles.primaryLabel}>{label}</Text>
    </PressScale>
  );
}

export function ServiceIntakeScreen({ category, userId, onBack, onOpenRequests, onAskKael }: Props) {
  const localize = useLocalizedCopy();
  const { language } = usePreferences();
  const intake = useServiceIntake(userId, category);
  const title = navigationTitle(category.id, language);
  const notice = activeSafetyNotice(category, intake.answers);
  const safety = notice ? intakeText(notice, language) : null;
  const fields = [...commonFields(category), ...category.fields, preferredFieldDefinition];
  const submitting = intake.phase === 'submitting';
  const lines = summaryLines(category, intake.answers);
  const pendingLines = intake.pending === null ? [] : intake.pending.description.split('\n');

  if (intake.phase === 'submitted' && intake.requestId !== null) {
    const requestId = intake.requestId;
    return (
      <SupportShell title={localize("Đã ghi nhận yêu cầu", "Request received")} onBack={onBack}>
        <View accessibilityLiveRegion="polite" style={styles.card}>
          <Text style={styles.cardTitle}>{localize(`Yêu cầu ${title} đã được gửi`, `Your request for ${title.toLowerCase()} was sent`)}</Text>
          <Text style={styles.cardBody}>{localize(`Mã yêu cầu: ${requestId.slice(0, 8).toUpperCase()}`, "Request ID: " + (requestId.slice(0, 8).toUpperCase()))}</Text>
          <Text style={styles.cardBody}>{localize("Trạng thái: đã gửi, đang chờ báo giá.", "Status: submitted and waiting for quotes.")}</Text>
          <Text style={styles.cardBody}>{localize("Hiện chưa có thợ, giá, lịch hẹn hay thanh toán nào được xác nhận. Khi có báo giá, bạn sẽ thấy trong mục Báo giá và Yêu cầu của tôi.", "A professional, price, appointment, and payment have yet to be confirmed. Quotes will appear under Quotes and My requests.")}</Text>
        </View>
        <Action label={localize("Xem trong Yêu cầu của tôi", "View in My requests")} onPress={() => onOpenRequests(requestId)} />
        <Action secondary label={localize("Gửi yêu cầu khác", "Send another request")} onPress={intake.startAnother} />
      </SupportShell>
    );
  }

  if (intake.storage === 'unreadable') {
    return (
      <SupportShell title={title} onBack={onBack}>
        <View accessibilityLiveRegion="polite" style={styles.card}>
          <Text style={styles.cardTitle}>{localize("Chưa đọc được bản nháp chưa gửi", "Could not open your unsent draft")}</Text>
          <Text style={styles.cardBody}>{localize("Không đọc được bản nháp trên thiết bị này. Hãy thử đọc lại trước. Nếu bỏ bản nháp, NestScout có thể không xác định được yêu cầu cũ đã gửi hay chưa. Kiểm tra mục Yêu cầu của tôi trước khi gửi lại.", "This device could not read the draft. Try opening it again first. If you discard it, check My requests before resending to avoid a duplicate request.")}</Text>
        </View>
        <Action label={localize("Thử đọc lại bản nháp", "Try opening the draft again")} onPress={intake.retryStorage} />
        <Action secondary label={localize("Bỏ bản nháp chưa gửi", "Discard unsent draft")} onPress={intake.discardUnreadable} />
      </SupportShell>
    );
  }

  if (intake.phase === 'uncertain' && intake.pending !== null) {
    return (
      <SupportShell title={title} onBack={onBack}>
        <View accessibilityLiveRegion="polite" style={styles.card}>
          <Text style={styles.cardTitle}>{localize("Yêu cầu chưa xác nhận được kết quả gửi", "Could not confirm whether the request was sent")}</Text>
          <Text style={styles.cardBody}>{intake.message ?? ''}</Text>
        </View>
        <SupportCard>
          {pendingLines.map((line, index) => <Text key={`${index}-${line}`} style={styles.line}>{line}</Text>)}
          {intake.pending.location ? <Text style={styles.line}>{localize(`Địa điểm thực hiện: ${intake.pending.location}`, "Service address: " + (intake.pending.location))}</Text> : <Text style={styles.line}>{localize("Không có địa điểm.", "No service address.")}</Text>}
        </SupportCard>
        <Action label={localize("Kiểm tra và gửi nếu cần", "Check and send if needed")} onPress={() => void intake.submit()} />
        <Action secondary label={localize("Xem Yêu cầu của tôi", "View My requests")} onPress={() => onOpenRequests('')} />
      </SupportShell>
    );
  }

  if (intake.phase === 'review' || submitting) {
    return (
      <SupportShell title={localize("Xem lại yêu cầu", "Review request")} subtitle={title} onBack={onBack}>
        <SupportCard>
          {lines.map(line => (
            <View key={line.id} style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>{intakeText(line.label, language)}</Text>
              <Text style={styles.line}>{fields.find(field => field.id === line.id)?.kind === 'choice' ? intakeText(line.value, language) : line.value}</Text>
            </View>
          ))}
        </SupportCard>
        {safety ? <View style={styles.card}><Text style={styles.cardBody}>{safety}</Text></View> : null}
        <Text style={styles.note}>{localize("Bấm Xác nhận gửi để tạo yêu cầu. Gửi yêu cầu chưa có nghĩa là đã có thợ, giá hay lịch hẹn được xác nhận.", "Confirm to send your request. The professional, price, and appointment are still pending.")}</Text>
        {intake.message ? <Text accessibilityLiveRegion="polite" style={styles.error}>{intake.message}</Text> : null}
        <Action label={submitting ? localize('Đang gửi…', "Sending…") : localize('Xác nhận gửi yêu cầu', "Confirm and send request")} disabled={submitting} onPress={() => void intake.submit()} />
        <Action secondary label={localize("Chỉnh sửa", "Edit")} disabled={submitting} onPress={intake.edit} />
      </SupportShell>
    );
  }

  return (
    <SupportShell title={title} subtitle={intakeText(category.intro, language)} onBack={onBack}>
      {fields.map(field => (
        <IntakeFieldInput key={field.id} field={field} value={intake.answers[field.id] ?? ''} error={intake.errors[field.id]} onChange={value => intake.setAnswer(field.id, value)} />
      ))}
      {safety ? <View accessibilityLiveRegion="polite" style={styles.card}><Text style={styles.cardBody}>{safety}</Text></View> : null}
      <Text style={styles.note}>{localize("Chưa đính kèm ảnh ở bước này. Hãy mô tả bằng chữ; Kael không phân tích ảnh trong luồng này.", "Describe the work in writing. This form does not accept photos.")}</Text>
      {intake.message ? <Text accessibilityLiveRegion="polite" style={styles.error}>{intake.message}</Text> : null}
      <Action label={localize("Xem lại yêu cầu", "Review request")} disabled={intake.storage !== 'ready'} onPress={intake.review} />
      <Text style={styles.note}>{localize("Kael tư vấn trong cuộc trò chuyện mới và không tự điền hay gửi biểu mẫu này. Những gì bạn đã nhập được giữ lại để quay lại điền tiếp.", "You can ask Kael in a new conversation. Your draft stays here so you can return and finish it.")}</Text>
      <Action secondary label={localize("Trao đổi với Kael", "Ask Kael")} onPress={() => onAskKael(kaelIntakePrompt(category, intake.answers))} />
    </SupportShell>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, padding: metrics.workerCardPadding, gap: metrics.noteGap, marginBottom: metrics.sectionGap },
  cardTitle: { color: horizonColors.text, fontSize: metrics.emptyTitleSize, fontWeight: metrics.emptyTitleWeight },
  cardBody: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.emptyBodyLineHeight },
  note: { color: horizonColors.muted, fontSize: metrics.fieldHintSize, lineHeight: metrics.rowDetailLineHeight, marginBottom: metrics.sectionGap, marginLeft: metrics.sectionTitleInset },
  error: { color: colors.danger, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, marginBottom: metrics.sectionGap, marginLeft: metrics.sectionTitleInset },
  action: { marginBottom: metrics.primaryGap },
  disabled: { opacity: metrics.saveDisabledOpacity },
  summaryRow: { padding: metrics.workerCardPadding, gap: metrics.reviewGap },
  summaryLabel: { color: colors.sectionTitle, fontSize: metrics.fieldLabelSize, fontWeight: metrics.fieldLabelWeight },
  line: { color: horizonColors.text, fontSize: metrics.rowTitleSize, lineHeight: metrics.emptyBodyLineHeight, padding: metrics.reviewGap },
});
