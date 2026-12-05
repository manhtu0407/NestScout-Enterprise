import { useLocalizedCopy } from '@/lib/preferences-provider';
import { StyleSheet, Text, View } from 'react-native';

import { PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { ProfileAvatar } from './profile-avatar';
import { SupportCard, SupportRow, SupportSection, SupportShell, supportStyles } from './support-shell';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;

type Props = {
  mode: 'guest' | 'client' | 'worker';
  profileName?: string;
  avatarUri?: string;
  phoneLabel?: string;
  onBack: () => void;
  onSignIn: (role: 'client' | 'worker') => void;
  onChangeMode: () => void;
  onSignOut?: () => void;
  onEditProfile?: () => void;
  operatorCases?: number | null;
  onOpenOperator?: () => void;
};

export function AccountScreen({ mode, profileName, avatarUri, phoneLabel, onBack, onSignIn, onChangeMode, onSignOut, onEditProfile, operatorCases, onOpenOperator }: Props) {
  const localize = useLocalizedCopy();
  if (mode === 'guest') {
    return (
      <SupportShell title={localize("Tài khoản và đăng nhập", "Account and sign-in")} onBack={onBack}>
        <View style={styles.hero}>
          <ProfileAvatar size={metrics.avatarSize} initialSize={metrics.avatarInitialSize} />
          <Text style={styles.heroName}>{localize("Bạn đang dùng với tư cách khách", "You are browsing as a guest")}</Text>
          <Text style={styles.heroBody}>{localize("Đăng nhập để gửi yêu cầu và nhận báo giá từ thợ gần bạn.", "Sign in to send requests and receive quotes from nearby professionals.")}</Text>
          <View style={styles.actions}>
            <PressScale accessibilityRole="button" accessibilityLabel={localize("Đăng nhập với vai trò Khách hàng", "Sign in as a customer")} onPress={() => onSignIn('client')} style={supportStyles.primary}>
              <Text style={supportStyles.primaryLabel}>{localize("Đăng nhập Khách hàng", "Customer sign-in")}</Text>
            </PressScale>
            <PressScale accessibilityRole="button" accessibilityLabel={localize("Đăng nhập với vai trò Thợ", "Sign in as a professional")} onPress={() => onSignIn('worker')} style={supportStyles.secondary}>
              <Text style={supportStyles.secondaryLabel}>{localize("Đăng nhập Thợ", "Professional sign-in")}</Text>
            </PressScale>
          </View>
        </View>
        <SupportSection title={localize("Vai trò", "Role")}>
          <SupportCard>
            <SupportRow icon="user" title={localize("Đổi vai trò", "Switch role")} detail={localize("Khách", "Guest")} onPress={onChangeMode} />
          </SupportCard>
        </SupportSection>
      </SupportShell>
    );
  }
  const modeLabel = mode === 'worker' ? localize('Thợ', "Professional") : localize('Khách hàng', "Customer");
  return (
    <SupportShell title={localize("Tài khoản và đăng nhập", "Account and sign-in")} onBack={onBack}>
      <View style={styles.hero}>
        <ProfileAvatar name={profileName} uri={avatarUri} size={metrics.avatarSize} initialSize={metrics.avatarInitialSize} />
        <Text style={styles.heroName}>{profileName ?? localize('Tài khoản của bạn', "Your account")}</Text>
        {phoneLabel ? <Text style={styles.heroBody}>{phoneLabel}</Text> : null}
        <View style={styles.chip}>
          <Text style={styles.chipText}>{modeLabel}</Text>
        </View>
      </View>
      <SupportSection title={localize("Tài khoản", "Account")}>
        <SupportCard>
          <SupportRow icon="user" title={localize("Thông tin cá nhân", "Personal information")} detail={localize("Tên, email, địa chỉ", "Name, email, and address")} onPress={onEditProfile} />
          <SupportRow icon="login" title={localize("Đăng nhập", "Sign-in")} detail={phoneLabel ? localize(`Đăng nhập bằng ${phoneLabel}`, "Signed in with " + (phoneLabel)) : localize('Đăng nhập bằng số điện thoại, Google, Apple hoặc email', "Sign in with a phone number, Google, Apple, or email")} />
        </SupportCard>
      </SupportSection>
      <SupportSection title={localize("Vai trò", "Role")}>
        <SupportCard>
          <SupportRow icon="user" title={localize("Đổi vai trò", "Switch role")} detail={modeLabel} onPress={onChangeMode} />
        </SupportCard>
      </SupportSection>
      {operatorCases !== undefined && operatorCases !== null && onOpenOperator ? <SupportSection title={localize("Vận hành", "Operations")}>
        <SupportCard>
          <SupportRow icon="help" title={localize("Xử lý sự cố", "Manage incidents")} detail={operatorCases === 0 ? localize('Không có sự cố nào đang chờ', "No pending incidents") : localize(`${operatorCases} sự cố đang chờ`, (operatorCases) + " pending incidents")} onPress={onOpenOperator} />
        </SupportCard>
      </SupportSection> : null}
      <SupportSection>
        <SupportCard>
          <SupportRow icon="login" title={localize("Đăng xuất", "Sign out")} danger onPress={onSignOut} />
        </SupportCard>
      </SupportSection>
    </SupportShell>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: metrics.heroRadius, padding: metrics.heroPadding, gap: metrics.heroGap, backgroundColor: colors.heroFill, alignItems: 'center', marginBottom: metrics.sectionGap },
  heroName: { color: horizonColors.text, fontSize: metrics.heroNameSize, fontWeight: metrics.heroNameWeight, textAlign: 'center' },
  heroBody: { color: horizonColors.muted, fontSize: metrics.heroBodySize, lineHeight: metrics.heroBodyLineHeight, textAlign: 'center' },
  chip: { minHeight: metrics.heroChipHeight, paddingHorizontal: metrics.heroChipPaddingHorizontal, borderRadius: metrics.heroChipRadius, backgroundColor: colors.chipFill, justifyContent: 'center' },
  chipText: { color: colors.chipText, fontSize: metrics.heroChipSize, fontWeight: metrics.heroChipWeight },
  actions: { alignSelf: 'stretch', gap: metrics.primaryGap, marginTop: metrics.primaryGap },
});
