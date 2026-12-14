import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';

import { GlassIconButton, Icon, PressScale } from '@/features/shared';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { CommunityError, type CommunityErrorCode } from './community-api';

const metrics = horizonLayout.supportScreens;
const community = horizonLayout.communityStyle;
const colors = horizonColors.supportScreens;

export type Localize = (vi: string, en: string) => string;

export function errorCode(caught: unknown): CommunityErrorCode {
  return caught instanceof CommunityError ? caught.code : 'unknown';
}

export function errorText(code: CommunityErrorCode | null, localize: Localize): string {
  switch (code) {
    case 'unavailable': return localize('Tính năng này chưa khả dụng với tài khoản hiện tại.', 'This is not available for your account yet.');
    case 'unverified': return localize('Xác minh số điện thoại để tham gia Cộng đồng.', 'Verify your phone number to join the community.');
    case 'worker_incomplete': return localize('Hoàn thiện hồ sơ thợ để xem và tham gia Cộng đồng.', 'Complete your worker profile to read and join the community.');
    case 'muted': return localize('Tài khoản đang tạm bị hạn chế tham gia Cộng đồng.', 'Your account is temporarily restricted from the community.');
    case 'invalid': return localize('Nội dung chưa hợp lệ. Kiểm tra chủ đề, nội dung và ảnh.', 'The content is not valid. Check the topic, text and images.');
    case 'rate_limited': return localize('Bạn đăng quá nhanh. Thử lại sau ít phút.', 'You are posting too fast. Try again in a few minutes.');
    case 'duplicate': return localize('Nội dung này vừa được đăng.', 'This content was just posted.');
    case 'upload': return localize('Không tải được ảnh. Thử lại.', 'The images could not be uploaded. Try again.');
    case 'network': return localize('Mất kết nối. Thử lại sau.', 'Connection lost. Try again later.');
    case 'unknown': return localize('Có lỗi xảy ra. Thử lại.', 'Something went wrong. Try again.');
    case null: return localize('Có lỗi xảy ra. Thử lại.', 'Something went wrong. Try again.');
  }
}

export function ScreenHeader({ title, onBack }: { title: string; onBack: () => void }) {
  const localize = useLocalizedCopy();
  return (
    <View style={styles.topBar}>
      <GlassIconButton label={localize('Quay về', 'Back')} onPress={onBack} style={styles.back}>
        <Icon name="back" size={horizonLayout.glass.iconSize} />
      </GlassIconButton>
      <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>{title}</Text>
    </View>
  );
}

export function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <PressScale accessibilityRole="button" accessibilityState={{ selected: active }} accessibilityLabel={label} onPress={onPress} style={[styles.chip, active && styles.chipActive]}>
      <Text style={[styles.chipLabel, active && styles.chipLabelActive]}>{label}</Text>
    </PressScale>
  );
}

export function Initials({ name }: { name: string }) {
  const letter = [...name.trim()][0] ?? '?';
  return (
    <View style={styles.avatar} accessible={false}>
      <Text style={styles.avatarLabel}>{letter.toUpperCase()}</Text>
    </View>
  );
}

export function Notice({ text, tone = 'info', action }: { text: string; tone?: 'info' | 'danger'; action?: { label: string; onPress: () => void } }) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      <Text style={[styles.noticeText, tone === 'danger' && styles.noticeTextDanger]}>{text}</Text>
      {action ? (
        <PressScale accessibilityRole="button" accessibilityLabel={action.label} onPress={action.onPress} style={styles.noticeAction}>
          <Text style={styles.noticeActionLabel}>{action.label}</Text>
        </PressScale>
      ) : null}
    </View>
  );
}

export function PrimaryButton({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <PressScale accessibilityRole="button" accessibilityState={{ disabled }} accessibilityLabel={label} disabled={disabled} onPress={onPress} style={[styles.primary, disabled && styles.disabled]}>
      <Text style={styles.primaryLabel}>{label}</Text>
    </PressScale>
  );
}

export type ChoiceOption = { label: string; onPress: () => void; danger?: boolean };

export function ChoiceSheet({ visible, title, options, onClose, closeLabel }: { visible: boolean; title: string; options: readonly ChoiceOption[]; onClose: () => void; closeLabel: string }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.scrim}>
        <View style={styles.sheet}>
          <Text accessibilityRole="header" style={styles.sheetTitle}>{title}</Text>
          <ScrollView>
            {options.map(option => (
              <PressScale key={option.label} accessibilityRole="button" accessibilityLabel={option.label} onPress={() => { onClose(); option.onPress(); }} style={styles.option}>
                <Text style={[styles.optionLabel, option.danger && styles.optionLabelDanger]}>{option.label}</Text>
              </PressScale>
            ))}
          </ScrollView>
          <PressScale accessibilityRole="button" accessibilityLabel={closeLabel} onPress={onClose} style={styles.option}>
            <Text style={styles.optionLabel}>{closeLabel}</Text>
          </PressScale>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  chip: { minHeight: community.size34, paddingHorizontal: community.space14, borderRadius: community.radius17, backgroundColor: colors.tileFill, alignItems: 'center', justifyContent: 'center' },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: metrics.headerGap, marginTop: metrics.backMarginTop },
  back: { marginLeft: metrics.backMarginLeft },
  title: { flex: 1, minWidth: 0, color: horizonColors.text, fontSize: metrics.titleSize, lineHeight: metrics.titleLineHeight, fontWeight: metrics.titleWeight },
  chipActive: { backgroundColor: colors.primaryFill },
  chipLabel: { color: horizonColors.text, fontSize: metrics.rowDetailSize, fontWeight: community.weightSemibold },
  chipLabelActive: { color: colors.primaryLabel },
  avatar: { width: community.size40, height: community.size40, borderRadius: community.radius20, backgroundColor: colors.unreadTile, alignItems: 'center', justifyContent: 'center' },
  avatarLabel: { color: colors.unreadIcon, fontSize: metrics.rowTitleSize, fontWeight: community.weightBold },
  notice: { borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, padding: community.space14, gap: community.space10, marginBottom: metrics.sectionGap },
  noticeText: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  noticeTextDanger: { color: colors.danger },
  noticeAction: { alignSelf: 'flex-start', minHeight: community.size32, justifyContent: 'center' },
  noticeActionLabel: { color: colors.unreadIcon, fontSize: metrics.rowDetailSize, fontWeight: community.weightBold },
  primary: { minHeight: metrics.primaryHeight, borderRadius: metrics.primaryRadius, backgroundColor: colors.primaryFill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: community.space16 },
  primaryLabel: { color: colors.primaryLabel, fontSize: metrics.primarySize, fontWeight: metrics.primaryWeight },
  disabled: { opacity: community.opacity45 },
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: horizonColors.editSheet.scrim },
  sheet: { maxHeight: community.sheetMaxHeight, borderTopLeftRadius: metrics.cardRadius, borderTopRightRadius: metrics.cardRadius, backgroundColor: colors.cardFill, paddingBottom: community.space24, paddingTop: community.space12 },
  sheetTitle: { color: colors.sectionTitle, fontSize: metrics.sectionTitleSize, fontWeight: metrics.sectionTitleWeight, paddingHorizontal: community.space20, paddingBottom: community.space8 },
  option: { minHeight: community.size52, justifyContent: 'center', paddingHorizontal: community.space20 },
  optionLabel: { color: horizonColors.text, fontSize: metrics.rowTitleSize, fontWeight: metrics.rowTitleWeight },
  optionLabelDanger: { color: colors.danger },
});
