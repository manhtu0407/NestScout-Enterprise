import { useState, type ReactNode } from 'react';
import { Image, type ImageSourcePropType, Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';

import { fieldText } from '@/features/shared';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { claimInviteCode, inviteCodePattern, useInviteCode, type InviteStatus } from './invite-code';
import { inviteEnterImage, inviteGiftImage } from './sidebar-icon-assets';

type Localize = ReturnType<typeof useLocalizedCopy>;
type ClipboardLike = { writeText(text: string): Promise<void> };

const list = horizonLayout.sidebarList;
const metrics = horizonLayout.sidebarInvite;
const listColors = horizonColors.sidebarList;
const webInputStyle = { outlineStyle: 'solid', outlineWidth: 0 } as const;

function statusCopy(status: InviteStatus, localize: Localize): string {
  if (status === 'loading') return localize('Đang tải…', 'Loading…');
  if (status === 'failed') return localize('Chưa tải được. Thử lại sau.', 'Could not load. Try again later.');
  return localize('Sắp có', 'Coming soon');
}

async function copyCode(code: string): Promise<boolean> {
  const clipboard = (globalThis as { navigator?: { clipboard?: ClipboardLike } }).navigator?.clipboard;
  if (clipboard === undefined) return false;
  try {
    await clipboard.writeText(code);
    return true;
  } catch {
    return false;
  }
}

function InviteFrame({ icon, title, subtitle, label, disabled, expanded, onPress, children }: { icon: ImageSourcePropType; title: string; subtitle?: string; label: string; disabled: boolean; expanded?: boolean; onPress: () => void; children?: ReactNode }) {
  return <View>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, expanded }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.row, pressed && !disabled && styles.pressed, disabled && styles.disabled]}>
      <Image source={icon} style={styles.icon} resizeMode="contain" accessibilityIgnoresInvertColors/>
      <View style={styles.copy}>
        <Text style={styles.title}>{title}</Text>
        {subtitle ? <Text numberOfLines={1} style={styles.subtitle}>{subtitle}</Text> : null}
      </View>
    </Pressable>
    {children}
  </View>;
}

export function CustomerInviteRow({ userId }: { userId: string }) {
  const localize = useLocalizedCopy();
  const invite = useInviteCode(userId, 'customer');
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const referral = invite.status === 'ready' ? invite.referral : null;
  const claimable = referral !== null && referral.can_claim && !referral.claimed;
  const valid = inviteCodePattern.test(code.trim());
  const subtitle = referral === null ? statusCopy(invite.status, localize)
    : referral.claimed ? localize('Đã ghi nhận mã mời', 'Invite code saved')
      : referral.can_claim ? undefined
        : localize('Không thể nhập thêm mã', 'No more codes can be entered');

  async function submit() {
    if (busy || !valid) return;
    setBusy(true);
    setNotice('');
    const control = new AbortController();
    const timeout = setTimeout(() => control.abort(), 15_000);
    try {
      const result = await claimInviteCode(userId, code, control.signal);
      if (result.ok) {
        invite.setReferral(result.referral);
        setCode('');
        setOpen(false);
      } else {
        setNotice(result.reason === 'rate_limited'
          ? localize('Bạn đã thử nhiều lần. Vui lòng thử lại sau.', 'Too many attempts. Try again later.')
          : localize('Mã này không dùng được. Kiểm tra lại mã của thợ.', "This code can't be used. Check the professional's code."));
      }
    } catch {
      setNotice(localize('Chưa cập nhật được. Hãy kiểm tra kết nối.', 'Could not update. Check your connection.'));
    } finally {
      clearTimeout(timeout);
      setBusy(false);
    }
  }

  const toggle = () => {
    setNotice('');
    setOpen(value => !value);
  };

  const panel = open && claimable ? <View style={styles.panel}>
    <Text numberOfLines={1} style={styles.hint}>{localize('Nhập mã từ thợ để nhận ưu đãi đơn đầu.', 'Enter a code for a first-job discount.')}</Text>
    <TextInput accessibilityLabel={localize('Mã mời từ thợ', "Professional's invite code")} autoCapitalize="none" autoCorrect={false} editable={!busy} maxLength={18} onChangeText={setCode} onSubmitEditing={() => void submit()} placeholder={localize('Nhập mã mời', 'Enter invite code')} placeholderTextColor={horizonColors.supportScreens.searchPlaceholder} returnKeyType="done" selectionColor={horizonColors.chatComposer.activeSendSurface} style={[fieldText.line, styles.field, webInputStyle]} value={code}/>
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || !valid, busy }} disabled={busy || !valid} onPress={() => void submit()} style={({ pressed }) => [styles.button, (busy || !valid) && styles.disabled, pressed && !busy && styles.buttonPressed]}>
      <Text style={styles.buttonLabel}>{busy ? localize('Đang xác nhận…', 'Confirming…') : localize('Xác nhận mã mời', 'Confirm invite code')}</Text>
    </Pressable>
    {notice ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}
  </View> : null;

  return <InviteFrame icon={inviteEnterImage} title={localize('Nhập mã mời', 'Enter invite code')} subtitle={subtitle} label={localize('Nhập mã mời', 'Enter invite code')} disabled={!claimable} expanded={claimable ? open : undefined} onPress={toggle}>
    {panel}
  </InviteFrame>;
}

export function WorkerInviteRow({ userId }: { userId: string }) {
  const localize = useLocalizedCopy();
  const invite = useInviteCode(userId, 'worker');
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const referral = invite.referral;

  const toggle = () => {
    setNotice('');
    setOpen(value => !value);
  };

  async function share(current: string) {
    setNotice('');
    try {
      await Share.share({ message: localize('Mã mời NestScout của tôi: ', 'My NestScout invite code: ') + current });
    } catch {
      const copied = await copyCode(current);
      setNotice(copied
        ? localize('Đã sao chép mã.', 'Code copied.')
        : localize('Chưa chia sẻ được. Bạn có thể chọn mã để sao chép.', 'Could not share. You can select the code to copy it.'));
    }
  }

  const panel = open && referral !== null ? <View style={styles.panel}>
    <View style={styles.codeChip}>
      <Text selectable style={styles.code}>{referral.code}</Text>
    </View>
    <Text numberOfLines={1} style={styles.hint}>{localize('Khách nhập mã để nhận ưu đãi đơn đầu.', 'Customers get a first-job discount.')}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={localize('Chia sẻ mã', 'Share code')} onPress={() => void share(referral.code)} style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}>
      <Text style={styles.buttonLabel}>{localize('Chia sẻ mã', 'Share code')}</Text>
    </Pressable>
    {notice ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}
  </View> : null;

  return <InviteFrame icon={inviteGiftImage} title={localize('Mã mời của bạn', 'Your invite code')} subtitle={referral === null ? statusCopy(invite.status, localize) : undefined} label={localize('Mã mời của bạn', 'Your invite code')} disabled={referral === null} expanded={referral === null ? undefined : open} onPress={toggle}>
    {panel}
  </InviteFrame>;
}

const styles = StyleSheet.create({
  row: { minHeight: list.rowHeight, flexDirection: 'row', alignItems: 'center', gap: list.rowGap, paddingVertical: list.rowPaddingVertical },
  pressed: { backgroundColor: listColors.pressed },
  disabled: { opacity: metrics.disabledOpacity },
  icon: { width: list.serviceIconSize, height: list.serviceIconSize, marginRight: list.rowIconSize - list.serviceIconSize + list.serviceIconTextInset },
  copy: { flex: 1 },
  title: { color: horizonColors.text, fontSize: list.rowFontSize, fontWeight: list.rowFontWeight },
  subtitle: { color: listColors.groupTitle, fontSize: metrics.subtitleSize, lineHeight: metrics.subtitleLineHeight, marginTop: metrics.subtitleGap },
  hint: { color: listColors.groupTitle, fontSize: metrics.subtitleSize, lineHeight: metrics.subtitleLineHeight },
  codeChip: { alignSelf: 'flex-start', borderRadius: metrics.fieldRadius, backgroundColor: horizonColors.supportScreens.searchFill, paddingHorizontal: metrics.fieldPaddingHorizontal, paddingVertical: metrics.codePaddingVertical },
  code: { color: horizonColors.text, fontSize: metrics.codeFontSize, fontWeight: metrics.codeFontWeight, letterSpacing: metrics.codeLetterSpacing },
  panel: { gap: metrics.panelGap, paddingBottom: metrics.panelPaddingBottom, paddingLeft: list.rowIconSize + list.serviceIconTextInset + list.rowGap },
  field: { height: metrics.fieldHeight, borderRadius: metrics.fieldRadius, paddingHorizontal: metrics.fieldPaddingHorizontal, backgroundColor: horizonColors.supportScreens.searchFill, color: horizonColors.text, fontSize: metrics.fieldFontSize },
  button: { height: metrics.buttonHeight, borderRadius: metrics.buttonRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: listColors.accent },
  buttonPressed: { opacity: metrics.pressedOpacity },
  buttonLabel: { color: listColors.onAccent, fontSize: metrics.buttonFontSize, fontWeight: metrics.buttonFontWeight },
  notice: { color: horizonColors.text, fontSize: metrics.noticeFontSize, lineHeight: metrics.noticeLineHeight },
});
