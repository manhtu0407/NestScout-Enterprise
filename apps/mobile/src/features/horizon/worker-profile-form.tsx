import { useRef, useState } from 'react';
import { StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';

import { FloatingField, useGlassAccessibility } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { EditSheet } from './edit-sheet';
import { ActionButton, actionRowStyles } from './worker-action-button';
import { WorkerDocumentsSection } from './worker-documents-section';
import {
  toWorkerProfileFields, validateWorkerProfileFields,
  type WorkerProfileCommand, type WorkerProfileFields, type WorkerProfileView,
} from './worker-profile';
import { joinSkills, WorkerSkillField } from './worker-skill-field';

const metrics = horizonLayout.workerForm;
const jobs = horizonLayout.workerJobs;
const jobColors = horizonColors.workerJobs;

export type WorkerFormSection = 'info' | 'documents' | 'portfolio';

type Props = {
  profile: WorkerProfileView | null;
  fallbackName: string;
  section: WorkerFormSection;
  busy: boolean;
  notice: string | null;
  error: string | null;
  onError: (message: string | null) => void;
  run: (command: WorkerProfileCommand) => Promise<boolean>;
  onClose: () => void;
};

export function WorkerProfileForm({ profile, fallbackName, section, busy, notice, error, onError, run, onClose }: Props) {
  const { reduceMotion } = useGlassAccessibility();
  const [title] = useState(profile === null ? 'Tạo hồ sơ nghề' : 'Chỉnh sửa hồ sơ nghề');
  const [initial] = useState<WorkerProfileFields>(() => toWorkerProfileFields(profile, fallbackName));
  const [fields, setFields] = useState(initial);
  const [skillEntry, setSkillEntry] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const scroller = useRef<ScrollViewInstance>(null);
  const jumped = useRef(false);
  const changed = skillEntry.trim() !== '' || Object.entries(fields).some(([key, value]) => initial[key as keyof WorkerProfileFields] !== value);
  const edit = (key: keyof WorkerProfileFields) => (value: string) => setFields(current => ({ ...current, [key]: value }));

  const jumpTo = (target: WorkerFormSection, top: number) => {
    if (jumped.current || target !== section) return;
    jumped.current = true;
    scroller.current?.scrollTo({ y: top, animated: !reduceMotion });
  };

  const save = async () => {
    const latest = toWorkerProfileFields(profile, fallbackName);
    const kept = (key: keyof WorkerProfileFields) => fields[key] === initial[key] ? latest[key] : fields[key];
    const result = validateWorkerProfileFields({
      name: kept('name'), trade: kept('trade'), area: kept('area'), experience: kept('experience'), about: kept('about'), skills: joinSkills(kept('skills'), skillEntry),
    });
    if (result.draft === null) return onError(result.error);
    setSaving(true);
    if (await run({ type: 'save', draft: result.draft })) setSaved(true);
    else setSaving(false);
  };

  return (
    <EditSheet
      title={title}
      dirty={changed}
      busy={busy || saving}
      done={saved}
      onClose={onClose}
      scrollRef={scroller}
      footer={
        <>
          {error !== null ? (
            <View accessibilityRole="alert" style={styles.problem}>
              <Text style={styles.problemText}>{error}</Text>
            </View>
          ) : notice !== null ? (
            <Text accessibilityLiveRegion="polite" style={styles.status}>{notice}</Text>
          ) : null}
          <View style={actionRowStyles.actions}>
            <ActionButton disabled={busy || saving} label={saving ? 'Đang lưu…' : 'Lưu hồ sơ'} accessibilityLabel="Lưu hồ sơ nghề" onPress={() => void save()} />
          </View>
        </>
      }
    >
      <Text style={styles.intro}>
        {profile === null
          ? 'Khách sẽ thấy nghề và khu vực của bạn sau khi hồ sơ được duyệt.'
          : 'Giới thiệu và kỹ năng là bắt buộc để bật nhận việc. Càng rõ, khách càng dễ chọn bạn.'}
      </Text>
      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>Thông tin nghề</Text>
        <FloatingField label="Tên hiển thị" value={fields.name} onChangeText={edit('name')} editable={!saving} maxLength={80} autoCapitalize="words" />
        <FloatingField label="Nghề chính" value={fields.trade} onChangeText={edit('trade')} editable={!saving} maxLength={80} />
        <FloatingField label="Khu vực chính" value={fields.area} onChangeText={edit('area')} editable={!saving} maxLength={80} />
        <FloatingField label="Số năm kinh nghiệm" value={fields.experience} onChangeText={edit('experience')} editable={!saving} keyboardType="number-pad" maxLength={2} />
        <FloatingField label="Giới thiệu" value={fields.about} onChangeText={edit('about')} editable={!saving} multiline maxLength={600} hint={`${fields.about.length}/600 ký tự`} />
        <WorkerSkillField value={fields.skills} entry={skillEntry} onChange={(skills, entry) => { setFields(current => ({ ...current, skills })); setSkillEntry(entry); }} disabled={saving} />
      </View>
      {profile === null ? (
        <Text style={styles.intro}>Lưu thông tin nghề trước, sau đó bạn tải được giấy tờ và ảnh công việc.</Text>
      ) : (
        <>
          <View testID="worker-form-documents" onLayout={event => jumpTo('documents', event.nativeEvent.layout.y)} style={styles.section}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>Giấy tờ</Text>
            <WorkerDocumentsSection kinds={['identity', 'qualification']} documents={profile.documents} certificates={profile.certificates} busy={busy} onError={onError} run={run} />
          </View>
          <View testID="worker-form-portfolio" onLayout={event => jumpTo('portfolio', event.nativeEvent.layout.y)} style={styles.section}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>Ảnh công việc</Text>
            <WorkerDocumentsSection kinds={['portfolio']} documents={profile.documents} certificates={profile.certificates} busy={busy} onError={onError} run={run} />
          </View>
          <Text style={styles.intro}>Ảnh tải lên ngay khi bạn chọn, nút Lưu chỉ lưu phần chữ. Ảnh được lưu riêng tư và chỉ nhân viên xác minh xem được. Khách chỉ thấy chứng chỉ sau khi được xác minh.</Text>
        </>
      )}
    </EditSheet>
  );
}

const styles = StyleSheet.create({
  intro: { color: horizonColors.muted, fontSize: jobs.footnoteSize, lineHeight: jobs.footnoteLineHeight },
  section: { gap: metrics.sectionGap, paddingTop: metrics.sectionSpacing },
  sectionTitle: { color: horizonColors.text, fontSize: metrics.sectionTitleSize, fontWeight: metrics.sectionTitleWeight },
  problem: { padding: jobs.noticePadding, borderRadius: jobs.noticeRadius, backgroundColor: jobColors.waitingFill },
  problemText: { color: jobColors.waitingText, fontSize: jobs.noticeSize, lineHeight: jobs.noticeLineHeight },
  status: { color: horizonColors.muted, fontSize: jobs.noticeSize, lineHeight: jobs.noticeLineHeight, textAlign: 'center' },
});
