import { useLocalizedCopy } from '@/lib/preferences-provider';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FloatingField, Icon, PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import type { UserProfile } from './content';
import { EditSheet } from './edit-sheet';
import { ProfileAvatar } from './profile-avatar';
import { SupportShell, supportStyles } from './support-shell';

const metrics = horizonLayout.supportScreens;
const card = horizonLayout.profileCard;
const colors = horizonColors.supportScreens;
const sheetColors = horizonColors.editSheet;

type Props = { profile: UserProfile; onBack: () => void; onSave: (next: UserProfile) => void | Promise<void>; avatarEnabled?: boolean };

export function ProfileEditScreen({ profile, onBack, onSave, avatarEnabled = true }: Props) {
  const localize = useLocalizedCopy();
  const [editing, setEditing] = useState(false);
  const rows = [
    { label: localize('Số điện thoại', "Phone number"), value: profile.phone || profile.contactPhone },
    { label: 'Email', value: profile.email },
    { label: localize('Địa chỉ', "Address"), value: profile.address },
    { label: localize('Mô tả', 'Description'), value: profile.bio },
  ];
  return (
    <SupportShell title={localize("Thông tin cá nhân", "Personal information")} onBack={onBack}>
      <View style={styles.card}>
        <View style={styles.identity}>
          <ProfileAvatar name={profile.name} uri={profile.avatarUri} headers={profile.avatarHeaders} size={card.avatarSize} initialSize={card.avatarInitialSize} />
          <Text style={styles.name}>{profile.name || localize('Chưa thêm họ tên', "No name added")}</Text>
        </View>
        <View style={styles.rows}>
          {rows.map(row => (
            <View key={row.label} accessible accessibilityLabel={`${row.label}: ${row.value || localize('Chưa thêm', "Not added")}`} style={styles.row}>
              <Text style={styles.rowLabel}>{row.label}</Text>
              <Text style={styles.rowValue}>{row.value || localize('Chưa thêm', "Not added")}</Text>
            </View>
          ))}
        </View>
        <PressScale accessibilityRole="button" accessibilityLabel={localize("Chỉnh sửa hồ sơ", "Edit profile")} onPress={() => setEditing(true)} style={supportStyles.primary}>
          <Text style={supportStyles.primaryLabel}>{localize("Chỉnh sửa hồ sơ", "Edit profile")}</Text>
        </PressScale>
      </View>
      {editing ? <ProfileEditSheet profile={profile} onSave={onSave} onClose={() => setEditing(false)} avatarEnabled={avatarEnabled} /> : null}
    </SupportShell>
  );
}

type SheetProps = { profile: UserProfile; onSave: Props['onSave']; onClose: () => void; avatarEnabled: boolean };

type EditableField = 'name' | 'email' | 'address' | 'bio' | 'contactPhone';

const contactPhonePattern = /^(?:\+?[0-9]{9,15})?$/;

function tidyPhone(value: string): string {
  return value.replace(/[\s.()-]/g, '');
}

function ProfileEditSheet({ profile, onSave, onClose, avatarEnabled }: SheetProps) {
  const localize = useLocalizedCopy();
  const [initial] = useState(profile);
  const [draft, setDraft] = useState(profile);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const changed = draft.name !== initial.name || draft.email !== initial.email || draft.address !== initial.address || draft.bio !== initial.bio || draft.contactPhone !== initial.contactPhone || draft.avatarUri !== initial.avatarUri;
  const pickAvatar = async () => {
    setPickError(null);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
      const uri = result.canceled ? undefined : result.assets[0]?.uri;
      const asset = result.canceled ? undefined : result.assets[0];
      if (uri) setDraft(current => ({ ...current, avatarUri: uri, avatarHeaders: undefined, avatarMimeType: asset?.mimeType }));
    } catch {
      setPickError(localize('Chưa mở được thư viện ảnh. Thử lại nhé.', "Could not open the photo library. Please try again."));
    }
  };
  const removeAvatar = () => setDraft(current => ({ ...current, avatarUri: undefined, avatarHeaders: undefined, avatarMimeType: undefined }));
  const phoneValid = contactPhonePattern.test(tidyPhone(draft.contactPhone));
  const canSave = changed && draft.name.trim().length > 0 && phoneValid && !saving;
  const update = (field: EditableField) => (value: string) => setDraft(current => ({ ...current, [field]: value }));
  const save = async () => {
    if (!canSave) return;
    const latest = (field: EditableField) => draft[field] === initial[field] ? profile[field] : draft[field];
    const photo = draft.avatarUri === initial.avatarUri ? profile : draft;
    const next = {
      ...draft, name: latest('name').trim(), email: latest('email').trim(), address: latest('address').trim(), bio: latest('bio').trim(), contactPhone: tidyPhone(latest('contactPhone')),
      avatarUri: photo.avatarUri, avatarHeaders: photo.avatarHeaders, avatarMimeType: photo.avatarMimeType,
    };
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(next);
      setSaved(true);
    } catch {
      setSaving(false);
      setSaveError(localize('Chưa lưu được. Hãy kiểm tra họ tên, email và địa chỉ rồi thử lại.', "Could not save. Check your name, email, and address, then try again."));
    }
  };
  const avatar = <ProfileAvatar name={draft.name} uri={draft.avatarUri} headers={draft.avatarHeaders} size={metrics.editAvatarSize} initialSize={metrics.editAvatarInitialSize} />;
  return (
    <EditSheet
      title={localize("Chỉnh sửa hồ sơ", "Edit profile")}
      dirty={changed}
      busy={saving}
      done={saved}
      onClose={onClose}
      footer={
        <>
          {saveError ? <Text accessibilityLiveRegion="polite" style={styles.hint}>{saveError}</Text> : null}
          <PressScale
            accessibilityRole="button"
            accessibilityLabel={localize("Lưu thay đổi", "Save changes")}
            accessibilityState={{ disabled: !canSave }}
            disabled={!canSave}
            onPress={save}
            style={[supportStyles.primary, !canSave && styles.saveDisabled]}
          >
            <Text style={supportStyles.primaryLabel}>{localize("Lưu thay đổi", "Save changes")}</Text>
          </PressScale>
        </>
      }
    >
      <View style={styles.avatarBlock}>
        {avatarEnabled ? (
          <Pressable accessibilityRole="button" accessibilityLabel={draft.avatarUri ? localize('Đổi ảnh đại diện', "Change profile photo") : localize('Thêm ảnh đại diện', "Add profile photo")} onPress={pickAvatar}>
            {avatar}
            <View style={styles.badge}>
              <Icon name="compose" size={card.badgeIconSize} color={sheetColors.badgeIcon} />
            </View>
          </Pressable>
        ) : avatar}
        {avatarEnabled && draft.avatarUri ? (
          <PressScale accessibilityRole="button" accessibilityLabel={localize('Xoá ảnh đại diện', 'Remove profile photo')} onPress={removeAvatar} style={styles.avatarAction}>
            <Text style={styles.avatarActionDanger}>{localize('Xoá ảnh', 'Remove photo')}</Text>
          </PressScale>
        ) : null}
        {pickError ? <Text style={styles.hint}>{pickError}</Text> : null}
      </View>
      <FloatingField label={localize('Họ và tên', 'Full name')} value={draft.name} onChangeText={update('name')} placeholder={localize('Nhập họ và tên', 'Enter your full name')} autoComplete="name" autoCapitalize="words" spellCheck={false} />
      {profile.phone
        ? <FloatingField label={localize('Số điện thoại', 'Phone number')} value={profile.phone} editable={false} hint={localize('Số điện thoại đã xác thực bằng mã OTP nên không đổi tại đây.', 'Your verified phone number cannot be changed here.')} />
        : <FloatingField label={localize('Số điện thoại', 'Phone number')} value={draft.contactPhone} onChangeText={update('contactPhone')} placeholder={localize('Không bắt buộc', 'Optional')} autoComplete="tel" keyboardType="phone-pad" maxLength={20} error={phoneValid ? undefined : localize('Số điện thoại cần 9 đến 15 chữ số.', 'The phone number needs 9 to 15 digits.')} />}
      <FloatingField label="Email" value={draft.email} onChangeText={update('email')} placeholder={localize('Không bắt buộc', 'Optional')} autoComplete="email" keyboardType="email-address" autoCapitalize="none" spellCheck={false} />
      <FloatingField label={localize('Địa chỉ', 'Address')} value={draft.address} onChangeText={update('address')} placeholder={localize('Số nhà, đường, phường, quận', 'House number, street, ward, and district')} autoComplete="street-address" autoCapitalize="words" spellCheck={false} />
      <FloatingField label={localize('Mô tả', 'Description')} value={draft.bio} onChangeText={update('bio')} placeholder={localize('Không bắt buộc', 'Optional')} multiline maxLength={300} />
    </EditSheet>
  );
}

const styles = StyleSheet.create({
  card: { padding: card.padding, gap: card.gap, borderRadius: card.radius, backgroundColor: colors.cardFill },
  identity: { alignItems: 'center', gap: card.actionGap },
  name: { color: horizonColors.text, fontSize: card.nameSize, fontWeight: card.nameWeight, textAlign: 'center' },
  rows: { gap: card.rowSpacing },
  row: { gap: card.rowGap },
  rowLabel: { color: colors.sectionTitle, fontSize: card.rowLabelSize },
  rowValue: { color: horizonColors.text, fontSize: card.rowValueSize, lineHeight: card.rowValueLine },
  avatarBlock: { alignItems: 'center' },
  badge: { position: 'absolute', right: 0, bottom: 0, width: card.badgeSize, height: card.badgeSize, borderRadius: card.badgeRadius, borderWidth: card.badgeBorder, borderColor: sheetColors.badgeRing, backgroundColor: sheetColors.badgeFill, alignItems: 'center', justifyContent: 'center' },
  avatarAction: { minHeight: metrics.avatarActionHeight, paddingHorizontal: metrics.avatarActionPadding, alignItems: 'center', justifyContent: 'center' },
  avatarActionDanger: { color: colors.danger, fontSize: metrics.avatarActionSize, fontWeight: metrics.notificationActionWeight },
  hint: { color: horizonColors.muted, fontSize: metrics.fieldHintSize, lineHeight: metrics.rowDetailLineHeight, textAlign: 'center' },
  saveDisabled: { opacity: metrics.saveDisabledOpacity },
});
