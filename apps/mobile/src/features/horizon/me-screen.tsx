import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useRef, type ElementRef } from 'react';
import { Image, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';

import { GuidedScrollView, GuideTarget, useOnboardingTarget } from '@/features/onboarding';
import { PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { ProfileAvatar } from './profile-avatar';
import { PopBadge } from './motion-count';
import { SupportCard, SupportRow, SupportSection, supportStyles } from './support-shell';
import { meIconImages } from './sidebar-icon-assets';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;

export type MeMode = 'guest' | 'client' | 'worker';

function rowArt(source: ImageSourcePropType) {
  return <Image accessibilityIgnoresInvertColors source={source} resizeMode="contain" style={styles.rowArt} />;
}

export type MeScreenProps = {
  mode: MeMode;
  profileName?: string;
  avatarUri?: string;
  avatarHeaders?: Readonly<Record<string, string>>;
  modeLabel: string;
  unreadCount: number;
  operatorCases?: number | null;
  onNavigate: (id: string) => void;
  onNotifications: () => void;
  onEditProfile?: () => void;
  onChooseMode: (anchorTop: number) => void;
  onSignIn: (role: 'client' | 'worker') => void;
  onSignOut?: () => void;
  onOpenOperator?: () => void;
};

export function MeScreen({ mode, profileName, avatarUri, avatarHeaders, modeLabel, unreadCount, operatorCases, onNavigate, onNotifications, onEditProfile, onChooseMode, onSignIn, onSignOut, onOpenOperator }: MeScreenProps) {
  const roleRow = useRef<ElementRef<typeof View>>(null);
  const signInTarget = useOnboardingTarget('me-sign-in');
  const localize = useLocalizedCopy();
  const guest = mode === 'guest';
  const identityName = profileName ?? (guest ? localize('Bạn đang dùng với tư cách khách', 'You are browsing as a guest') : localize('Tài khoản của bạn', 'Your account'));
  return (
    <GuidedScrollView testID="me-scroll" style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.identity}>
        <ProfileAvatar name={profileName} uri={avatarUri} headers={avatarHeaders} size={metrics.avatarSize} initialSize={metrics.avatarInitialSize} />
        <View style={styles.identityCopy}>
          <Text numberOfLines={1} style={styles.name}>{identityName}</Text>
          <View style={styles.chip}><Text style={styles.chipText}>{modeLabel}</Text></View>
        </View>
        {!guest && onEditProfile ? (
          <PressScale accessibilityRole="button" accessibilityLabel={localize('Thông tin cá nhân', 'Personal information')} onPress={onEditProfile} style={styles.identityAction}>
            <Text style={styles.identityActionLabel}>{localize('Sửa', 'Edit')}</Text>
          </PressScale>
        ) : null}
      </View>

      {guest ? (
        <View {...signInTarget} style={styles.signIn}>
          <PressScale accessibilityRole="button" accessibilityLabel={localize('Đăng nhập với vai trò Khách hàng', 'Sign in as a customer')} onPress={() => onSignIn('client')} style={supportStyles.primary}>
            <Text style={supportStyles.primaryLabel}>{localize('Đăng nhập Khách hàng', 'Customer sign-in')}</Text>
          </PressScale>
          <PressScale accessibilityRole="button" accessibilityLabel={localize('Đăng nhập với vai trò Thợ', 'Sign in as a professional')} onPress={() => onSignIn('worker')} style={supportStyles.secondary}>
            <Text style={supportStyles.secondaryLabel}>{localize('Đăng nhập Thợ', 'Professional sign-in')}</Text>
          </PressScale>
        </View>
      ) : null}

      <SupportSection title={localize('Vai trò', 'Role')}>
        <SupportCard>
          <View ref={roleRow} collapsable={false}>
            <SupportRow leading={rowArt(meIconImages.role)} title={localize('Đổi vai trò', 'Switch role')} detail={modeLabel} onPress={() => roleRow.current?.measureInWindow((_x, y, _width, height) => onChooseMode(y + height + horizonLayout.modePicker.roleMenuGap))} />
          </View>
        </SupportCard>
      </SupportSection>

      {guest ? null : (
        <>
        <SupportSection title={localize('Hoạt động', 'Activity')}>
          <SupportCard>
            <SupportRow leading={rowArt(meIconImages.notifications)} title={localize('Thông báo', 'Notifications')} onPress={onNotifications} trailing={unreadCount > 0 ? <PopBadge count={unreadCount} style={styles.badge} textStyle={styles.badgeText} /> : undefined} />
          </SupportCard>
        </SupportSection>

        <SupportSection title={localize('Tài khoản', 'Account')}>
          <SupportCard>
            <SupportRow leading={rowArt(meIconImages.profile)} title={localize('Thông tin cá nhân', 'Personal information')} detail={localize('Tên, email, địa chỉ', 'Name, email, and address')} onPress={() => onNavigate('personal-info')} />
            <GuideTarget id="me-security"><SupportRow leading={rowArt(meIconImages.security)} title={localize('Đăng nhập và bảo mật', 'Sign-in and security')} detail={localize('Cách đăng nhập, quyền riêng tư', 'Sign-in methods and privacy')} onPress={() => onNavigate('security')} /></GuideTarget>
          </SupportCard>
        </SupportSection>
        </>
      )}

      <SupportSection title={localize('Ứng dụng', 'App')}>
        <SupportCard>
          <SupportRow leading={rowArt(meIconImages.settings)} title={localize('Cài đặt', 'Settings')} onPress={() => onNavigate('settings')} />
        </SupportCard>
      </SupportSection>

      <SupportSection title={localize('Hỗ trợ', 'Support')}>
        <SupportCard>
          <SupportRow leading={rowArt(meIconImages.help)} title={localize('Trợ giúp', 'Help')} onPress={() => onNavigate('help')} />
          {mode === 'worker' ? <SupportRow leading={rowArt(meIconImages.kael)} title={localize('Trợ lý Kael', 'Kael assistant')} onPress={() => onNavigate('worker-kael')} /> : null}
        </SupportCard>
      </SupportSection>

      {operatorCases !== undefined && operatorCases !== null && onOpenOperator ? (
        <SupportSection title={localize('Vận hành', 'Operations')}>
          <SupportCard>
            <SupportRow icon="help" title={localize('Xử lý sự cố', 'Manage incidents')} detail={operatorCases === 0 ? localize('Không có sự cố nào đang chờ', 'No pending incidents') : localize(`${operatorCases} sự cố đang chờ`, `${operatorCases} pending incidents`)} onPress={onOpenOperator} />
          </SupportCard>
        </SupportSection>
      ) : null}

      {!guest && onSignOut ? (
        <SupportSection>
          <SupportCard>
            <SupportRow icon="login" title={localize('Đăng xuất', 'Sign out')} danger onPress={onSignOut} />
          </SupportCard>
        </SupportSection>
      ) : null}
    </GuidedScrollView>
  );
}

const styles = StyleSheet.create({
  rowArt: { width: horizonLayout.supportScreens.rowArtSize, height: horizonLayout.supportScreens.rowArtSize },
  scroll: { flex: 1, backgroundColor: horizonColors.bg },
  content: { paddingTop: metrics.contentPaddingTop, paddingBottom: metrics.contentPaddingTop, paddingHorizontal: metrics.rowPaddingHorizontal, gap: metrics.sectionGap },
  identity: { flexDirection: 'row', alignItems: 'center', gap: metrics.rowGap },
  identityCopy: { flex: 1, minWidth: 0, gap: metrics.rowDetailGap },
  name: { color: horizonColors.text, fontSize: metrics.profileNameSize, fontWeight: metrics.rowTitleWeight },
  chip: { alignSelf: 'flex-start', minHeight: metrics.heroChipHeight, paddingHorizontal: metrics.heroChipPaddingHorizontal, borderRadius: metrics.heroChipRadius, backgroundColor: colors.chipFill, justifyContent: 'center' },
  chipText: { color: colors.chipText, fontSize: metrics.heroChipSize, fontWeight: metrics.heroChipWeight },
  identityAction: { minHeight: metrics.rowMinHeight, justifyContent: 'center', paddingHorizontal: metrics.rowPaddingHorizontal },
  identityActionLabel: { color: colors.actionLabel, fontSize: metrics.rowDetailSize, fontWeight: metrics.heroChipWeight },
  signIn: { gap: metrics.primaryGap },
  badge: { minWidth: horizonLayout.sidebarList.badgeSize, height: horizonLayout.sidebarList.badgeSize, paddingHorizontal: horizonLayout.sidebarList.badgePaddingHorizontal, borderRadius: horizonLayout.sidebarList.badgeRadius, backgroundColor: colors.unreadDot, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: horizonColors.sidebarList.onBadge, fontSize: horizonLayout.sidebarList.badgeFontSize, fontWeight: horizonLayout.sidebarList.badgeFontWeight },
});
