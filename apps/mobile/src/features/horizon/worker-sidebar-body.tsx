import { useLocalizedCopy, usePreferences } from '@/lib/preferences-provider';
import * as Haptics from 'expo-haptics';
import { NestScoutLockup } from './nestscout-lockup';
import { Fragment, useState, type ReactNode } from 'react';
import { Animated, Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { AvailabilitySwitch } from './availability-switch';
import { AvatarImage } from './avatar-image';
import { navigationTitle, workerPreviewSummary, workerSidebarGroups } from './content';
import { CollapsibleGroup } from './sidebar-group';
import { sidebarIconImageFor } from './sidebar-icon-assets';
import { WorkerInviteRow } from './invite-rows';
import { PopBadge } from './motion-count';
import type { SidebarItem } from './content';
import { GuidedScrollView, GuideTarget, useTrailWants, type TrailTargetId } from '@/features/onboarding';
import { GlassCapsuleButton, GlassIconButton, Icon, useGlassAccessibility, usePressFeedback, type WorkerMissingItem } from '@/features/shared';

type Props = {
  lockupReplay?: number;
  profileAvatarUri?: string;
  profileAvatarHeaders?: Readonly<Record<string, string>>;
  onNavigate: (id: string) => void;
  onOpenAccount: () => void;
  profileName?: string;
  accountLabel: string;
  badges?: Readonly<Record<string, number>>;
  workerProfile?: WorkerSidebarState;
  inviteUserId?: string;
  onSetAccepting?: (accepting: boolean) => Promise<void>;
  recent?: ReactNode;
};

export type WorkerSidebarProfile = { area: string; radiusKm: number; accepting: boolean; workAvailable?: boolean; missing: readonly WorkerMissingItem[] };

export type WorkerSidebarState = WorkerSidebarProfile | null | 'loading' | 'unavailable';

const metrics = horizonLayout.workerSidebar;
const list = horizonLayout.sidebarList;
const colors = horizonColors.workerSidebar;
const listColors = horizonColors.sidebarList;
const trailRows: Readonly<Record<string, TrailTargetId>> = { 'worker-offers': 'nav-offers', 'worker-earnings': 'nav-earnings' };
const avatarColors = horizonColors.accountSheet;
const englishGroupTitles: Readonly<Record<string, string>> = {
  'Công việc': 'Jobs', 'Thu nhập': 'Earnings', 'Hồ sơ nghề': 'Professional profile', 'Hỗ trợ': 'Support',
};

function WorkerRow({ item, badge = 0, onPress }: { item: SidebarItem; badge?: number; onPress: () => void }) {
  const localize = useLocalizedCopy();
  const iconImage = sidebarIconImageFor(item.id);
  const { reduceMotion } = useGlassAccessibility();
  const feedback = usePressFeedback(reduceMotion);
  return <Animated.View style={{ transform: [{ scale: feedback.scale }] }}>
    <Pressable accessibilityRole="button" accessibilityLabel={badge > 0 ? localize(`${item.title}, ${badge} mới`, (item.title) + ", " + (badge) + " new") : item.title} onPress={onPress} onPressIn={feedback.pressIn} onPressOut={feedback.pressOut} style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}>
      {iconImage
        ? <Image source={iconImage} style={styles.rowImage} resizeMode="contain" accessibilityIgnoresInvertColors/>
        : <Icon name={item.icon} size={list.rowIconSize} color={listColors.icon} strokeWidth={1.7}/>}
      <Text style={styles.rowTitle}>{item.title}</Text>
      <PopBadge count={badge} style={styles.badge} textStyle={styles.badgeText}/>
    </Pressable>
  </Animated.View>;
}

function Profile({ profileName, avatarUri, avatarHeaders, roleLine, online, unavailable, loading, goHint, missingCount, onToggle }: { profileName?: string; avatarUri?: string; avatarHeaders?: Readonly<Record<string, string>>; roleLine: string; online: boolean; unavailable: boolean; loading: boolean; goHint?: string; missingCount: number; onToggle: () => void }) {
  const localize = useLocalizedCopy();
  const initial = profileName?.trim().charAt(0).toLocaleUpperCase();
  const initialOrIcon = initial ? <Text style={styles.avatarInitial}>{initial}</Text> : <Icon name="user" size={list.avatarIconSize + 2} color={avatarColors.avatarInitial}/>;
  return <View style={styles.profile}>
    <View style={styles.identity}>
      <View>
        <View style={styles.avatar}>{avatarUri ? <AvatarImage uri={avatarUri} headers={avatarHeaders} fallback={initialOrIcon}/> : initialOrIcon}</View>
        {unavailable || loading ? null : <View style={[styles.presence, { backgroundColor: online ? colors.online : colors.offline }]}/>}
      </View>
      <View style={styles.identityCopy}>
        <Text numberOfLines={1} style={styles.name}>{profileName ?? localize('Thợ NestScout', "NestScout professional")}</Text>
        <Text numberOfLines={1} style={styles.role}>{roleLine}</Text>
      </View>
    </View>
    {loading ? <Text style={styles.role}>{localize("Đang tải trạng thái nhận việc.", "Loading availability.")}</Text> : unavailable ? <Text style={styles.role}>{localize("Chưa rõ trạng thái nhận việc. Mở hồ sơ để thử tải lại.", "Availability is unknown. Open your profile to try again.")}</Text> : <GuideTarget id="availability"><AvailabilitySwitch online={online} hint={goHint} missingCount={missingCount} onToggle={onToggle}/></GuideTarget>}
  </View>;
}

function roleLineFor(profile: WorkerSidebarState | undefined, localize: ReturnType<typeof useLocalizedCopy>): string {
  if (profile === undefined) return localize(workerPreviewSummary.area, 'District 7 · 5 km radius');
  if (profile === 'loading') return localize('Đang tải hồ sơ…', 'Loading profile…');
  if (profile === 'unavailable') return localize('Không tải được hồ sơ nghề', 'Could not load the professional profile');
  return profile === null ? localize('Chưa có hồ sơ nghề', 'No professional profile yet') : localize(`${profile.area} · bán kính ${profile.radiusKm} km`, `${profile.area} · ${profile.radiusKm} km radius`);
}

function loadedWorkerProfile(profile: WorkerSidebarState | undefined): WorkerSidebarProfile | null {
  return profile !== undefined && profile !== null && profile !== 'loading' && profile !== 'unavailable' ? profile : null;
}

function onlineOf(profile: WorkerSidebarState | undefined, sampleOnline: boolean, requested: boolean | null): boolean {
  if (profile === undefined) return sampleOnline;
  if (requested !== null) return requested;
  return profile !== null && profile !== 'loading' && profile !== 'unavailable' && profile.accepting;
}

export function WorkerSidebarBody({ lockupReplay = 0, onNavigate, onOpenAccount, profileName, profileAvatarUri, profileAvatarHeaders, accountLabel, badges = {}, workerProfile, inviteUserId, onSetAccepting, recent }: Props) {
  const localize = useLocalizedCopy();
  const { language } = usePreferences();
  const [sampleOnline, setSampleOnline] = useState(true);
  const [pending, setPending] = useState<{ value: boolean; from: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const loadedProfile = loadedWorkerProfile(workerProfile);
  const confirmed = loadedProfile === null ? null : loadedProfile.accepting;
  const missingCount = loadedProfile === null ? 0 : loadedProfile.missing.filter(item => item !== 'identity').length;
  const requested = pending !== null && (saving || confirmed === pending.from) ? pending.value : null;
  const online = onlineOf(workerProfile, sampleOnline, requested);
  const needsReview = !online && missingCount === 0 && loadedProfile?.workAvailable === false;
  const toggle = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (workerProfile === undefined) return setSampleOnline(value => !value);
    if (workerProfile === 'loading') return;
    if (workerProfile === 'unavailable') return onNavigate('worker-profile');
    if (workerProfile === null) return onNavigate('worker-profile');
    if (needsReview || (!online && missingCount > 0)) return onNavigate('worker-profile');
    if (saving || !onSetAccepting) return;
    setPending({ value: !online, from: online });
    setSaving(true);
    onSetAccepting(!online)
      .catch(() => setPending(null))
      .finally(() => setSaving(false));
  };
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set(workerSidebarGroups.slice(0, 1).map(group => group.title)));
  const toggleGroup = (title: string) => setOpenGroups(current => { const next = new Set(current); if (!next.delete(title)) next.add(title); return next; });
  const earningsWanted = useTrailWants('nav-earnings');
  const guided = (group: { items: readonly { id: string }[] }) => earningsWanted && group.items.some(item => item.id === 'worker-earnings');
  const initial = profileName?.trim().charAt(0).toLocaleUpperCase();
  const floatingPlaceholder = initial ? <Text style={styles.floatingInitial}>{initial}</Text> : <Icon name="user" size={list.avatarIconSize} color={avatarColors.avatarInitial}/>;
  return <>
    <View style={styles.heading}>
      <View style={styles.brand}>
        <NestScoutLockup label={localize("NestScout Horizon cho Thợ", "NestScout Horizon for professionals")} replayKey={lockupReplay}/>
      </View>
    </View>
    <GuidedScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <Profile profileName={profileName} avatarUri={profileAvatarUri} avatarHeaders={profileAvatarHeaders} roleLine={roleLineFor(workerProfile, localize)} online={online} unavailable={workerProfile === 'unavailable'} loading={workerProfile === 'loading'} goHint={workerProfile === null ? localize('Chưa có hồ sơ nghề. Chạm để tạo hồ sơ', "No professional profile yet. Tap to create one.") : needsReview ? localize("Xem trạng thái xét duyệt", "Check profile review") : undefined} missingCount={missingCount} onToggle={toggle}/>
      <View style={styles.groups}>{workerSidebarGroups.map((group, index) => <Fragment key={group.title}>
        <CollapsibleGroup first={index === 0} title={localize(group.title, englishGroupTitles[group.title] ?? group.title)} expanded={openGroups.has(group.title) || guided(group)} onToggle={() => toggleGroup(group.title)} badge={group.items.reduce((total, item) => total + (badges[item.id] ?? 0), 0)}>
          {group.items.map(item => <Fragment key={item.id}>
            <GuideTarget id={trailRows[item.id] ?? 'nav-offers'} active={trailRows[item.id] !== undefined}><WorkerRow item={{ ...item, title: navigationTitle(item.id, language) || item.title }} badge={badges[item.id]} onPress={() => onNavigate(item.id)}/></GuideTarget>
            {item.id === 'worker-offers' && inviteUserId ? <WorkerInviteRow userId={inviteUserId}/> : null}
          </Fragment>)}
        </CollapsibleGroup>
        {index === 0 && recent}
      </Fragment>)}</View>
    </GuidedScrollView>
    <View pointerEvents="box-none" style={styles.floating}>
      <GlassIconButton label={accountLabel} hint={localize("Mở bảng nhanh và tài khoản", "Open quick actions and account")} onPress={onOpenAccount}>
        <View style={styles.floatingAvatar}>{profileAvatarUri ? <AvatarImage uri={profileAvatarUri} headers={profileAvatarHeaders} fallback={floatingPlaceholder}/> : floatingPlaceholder}</View>
      </GlassIconButton>
      <GlassCapsuleButton label="New" tone="light" radius={list.floatingRadius} onPress={() => onNavigate('new')} style={styles.newChat}>
        <Icon name="compose" size={22} color={listColors.onAccent} strokeWidth={2}/><Text style={styles.newChatLabel}>New</Text>
      </GlassCapsuleButton>
    </View>
  </>;
}

export const sidebarHeadingSpan = horizonLayout.sidebar.headingMarginTop + horizonLayout.sidebar.headingHeight + horizonLayout.sidebar.headingMarginBottom;

const styles = StyleSheet.create({
  heading: { height: horizonLayout.sidebar.headingHeight, flexDirection: 'row', alignItems: 'center', marginTop: horizonLayout.sidebar.headingMarginTop, marginBottom: horizonLayout.sidebar.headingMarginBottom, zIndex: 2 },
  brand: { flex: 1 },
  scroll: { flex: 1, marginTop: -sidebarHeadingSpan, marginHorizontal: -horizonLayout.sidebar.drawerPaddingHorizontal },
  content: { paddingTop: metrics.contentTop + sidebarHeadingSpan, paddingBottom: list.listBottomPadding, paddingHorizontal: horizonLayout.sidebar.drawerPaddingHorizontal },
  profile: { gap: metrics.profileGap, paddingBottom: metrics.profileGap, borderBottomWidth: metrics.hairlineWidth, borderBottomColor: colors.hairline },
  identity: { flexDirection: 'row', alignItems: 'center', gap: metrics.identityGap },
  avatar: { width: metrics.avatarSize, height: metrics.avatarSize, borderRadius: metrics.avatarRadius, backgroundColor: avatarColors.avatarFill, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarInitial: { color: avatarColors.avatarInitial, fontSize: metrics.avatarInitialSize, fontWeight: list.avatarFontWeight },
  presence: { position: 'absolute', right: -metrics.presenceRing, bottom: -metrics.presenceRing, width: metrics.presenceSize, height: metrics.presenceSize, borderRadius: metrics.presenceRadius, borderWidth: metrics.presenceRing, borderColor: colors.surface },
  identityCopy: { flex: 1, gap: metrics.identityCopyGap },
  name: { color: colors.ink, fontSize: metrics.nameSize, fontWeight: metrics.nameWeight, letterSpacing: metrics.nameTracking },
  role: { color: colors.muted, fontSize: metrics.roleSize },
  groups: { paddingTop: metrics.groupsTop },
  row: { minHeight: list.rowHeight, flexDirection: 'row', alignItems: 'center', gap: list.rowGap, paddingVertical: list.rowPaddingVertical },
  rowPressed: { backgroundColor: listColors.pressed },
  rowImage: { width: list.serviceIconSize, height: list.serviceIconSize, marginRight: list.rowIconSize - list.serviceIconSize + list.serviceIconTextInset },
  rowTitle: { flex: 1, color: colors.ink, fontSize: list.rowFontSize, fontWeight: list.rowFontWeight },
  badge: { minWidth: list.badgeSize, height: list.badgeSize, paddingHorizontal: list.badgePaddingHorizontal, borderRadius: list.badgeRadius, backgroundColor: colors.badge, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: colors.onBadge, fontSize: list.badgeFontSize, fontWeight: list.badgeFontWeight },
  floating: { position: 'absolute', left: horizonLayout.sidebar.drawerPaddingHorizontal, right: horizonLayout.sidebar.drawerPaddingHorizontal, bottom: list.floatingBottom, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  floatingAvatar: { width: list.avatarDiscSize, height: list.avatarDiscSize, borderRadius: list.avatarDiscRadius, backgroundColor: avatarColors.avatarFill, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  floatingInitial: { color: avatarColors.avatarInitial, fontSize: list.avatarInitialSize, fontWeight: list.avatarFontWeight },
  newChat: { height: list.floatingHeight, paddingHorizontal: list.floatingPaddingHorizontal, flexDirection: 'row', alignItems: 'center', gap: list.floatingGap },
  newChatLabel: { color: listColors.onAccent, fontSize: list.floatingFontSize, fontWeight: list.floatingFontWeight },
});
