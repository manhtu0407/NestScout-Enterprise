import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Modal, Platform, ScrollView, StyleSheet, Text, View, type ColorValue, type ScrollViewInstance } from 'react-native';

import { HeartGlyph, RollingNumber } from '@/features/horizon';
import { GlassIconButton, GlassSurface, Icon, PressScale, useGlassAccessibility, SwipeShield, SwipeView } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { CommunityError, type CommunityErrorCode } from './community-api';
import { moderationReasonCopy, type CommunityStatus } from './community-model';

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

export function statusLabel(status: CommunityStatus, localize: Localize): string {
  switch (status) {
    case 'pending': return localize('Đang kiểm duyệt', 'Under review');
    case 'published': return localize('Đã đăng', 'Published');
    case 'rejected': return localize('Chưa được đăng', 'Not published');
    case 'held': return localize('Đang chờ duyệt', 'Awaiting review');
    case 'removed': return localize('Đã gỡ', 'Removed');
  }
}

export function reasonCopy(reasonCode: string | null, localize: Localize): string | null {
  const copy = reasonCode === null ? undefined : moderationReasonCopy.get(reasonCode);
  return copy === undefined ? null : localize(copy[0], copy[1]);
}

export function statusReason(status: CommunityStatus, reasonCode: string | null, localize: Localize): string | null {
  const copy = reasonCopy(reasonCode, localize);
  if (copy !== null) return copy;
  switch (status) {
    case 'held': return localize('Bài đang chờ quản trị viên xem xét trước khi hiển thị.', 'The post is waiting for a moderator before it appears.');
    case 'rejected': return localize('Bài chưa đạt tiêu chuẩn Cộng đồng nên chưa được đăng.', 'The post did not meet the community standards, so it was not published.');
    case 'removed': return localize('Bài đã được gỡ khỏi Cộng đồng.', 'The post was removed from the community.');
    case 'pending':
    case 'published': return null;
  }
}

function statusInk(status: CommunityStatus): ColorValue {
  switch (status) {
    case 'published': return colors.unreadIcon;
    case 'rejected':
    case 'removed': return colors.danger;
    case 'pending':
    case 'held': return horizonColors.muted;
  }
}

export function StatusPill({ status, localize }: { status: CommunityStatus; localize: Localize }) {
  return (
    <GlassSurface variant="control" radius={community.radius11} tone={status === 'published' ? 'accent' : 'neutral'} style={styles.pill}>
      <Text style={[styles.pillLabel, { color: statusInk(status) }]}>{statusLabel(status, localize)}</Text>
    </GlassSurface>
  );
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
    <PressScale accessibilityRole="button" accessibilityState={{ selected: active }} accessibilityLabel={label} onPress={onPress}>
      <GlassSurface variant="control" radius={community.radius17} tone={active ? 'accent' : 'neutral'} style={styles.chip}>
        <Text style={styles.chipLabel}>{label}</Text>
      </GlassSurface>
    </PressScale>
  );
}

const dragThreshold = 4;

export function ChipRow({ children }: { children: ReactNode }) {
  const scroller = useRef<ScrollViewInstance>(null);
  useEffect(() => (Platform.OS === 'web' ? attachMouseDrag(scroller.current) : undefined), []);
  return (
    <SwipeShield><ScrollView ref={scroller} horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow} style={[styles.chipScroll, webChipScroll]}>
      {children}
    </ScrollView></SwipeShield>
  );
}

function attachMouseDrag(view: ScrollViewInstance | null): (() => void) | undefined {
  const node = view?.getScrollableNode() as HTMLElement | null | undefined;
  if (!node) return undefined;
  let grab: { pointer: number; scroll: number } | null = null;
  let moved = false;
  const press = (event: MouseEvent) => {
    if (event.button !== 0) return;
    grab = { pointer: event.clientX, scroll: node.scrollLeft };
    moved = false;
  };
  const drag = (event: MouseEvent) => {
    if (grab === null) return;
    const offset = event.clientX - grab.pointer;
    if (Math.abs(offset) > dragThreshold) moved = true;
    if (moved) node.scrollLeft = grab.scroll - offset;
  };
  const release = () => {
    grab = null;
  };
  const swallowClick = (event: MouseEvent) => {
    if (!moved) return;
    moved = false;
    event.stopPropagation();
    event.preventDefault();
  };
  node.addEventListener('mousedown', press);
  window.addEventListener('mousemove', drag);
  window.addEventListener('mouseup', release);
  node.addEventListener('click', swallowClick, true);
  return () => {
    node.removeEventListener('mousedown', press);
    window.removeEventListener('mousemove', drag);
    window.removeEventListener('mouseup', release);
    node.removeEventListener('click', swallowClick, true);
  };
}

export function Initials({ name, size = community.size40 }: { name: string; size?: number }) {
  const letter = [...name.trim()][0] ?? '?';
  return (
    <View style={[styles.avatar, { width: size, height: size }]} accessible={false}>
      <Text style={styles.avatarLabel}>{letter.toUpperCase()}</Text>
    </View>
  );
}

export function ActionButton({ name, label, count, active, activeColor, onPress, iconSize }: { name: 'heart' | 'chat'; label: string; count: number; active: boolean; activeColor?: ColorValue; onPress: () => void; iconSize: number }) {
  const tint = active && activeColor ? activeColor : horizonColors.muted;
  return (
    <PressScale accessibilityRole="button" accessibilityState={{ selected: active }} accessibilityLabel={label} onPress={onPress} style={styles.action}>
      {name === 'heart' ? (
        <HeartGlyph saved={active} iconSize={iconSize} idleColor={horizonColors.muted} />
      ) : (
        <Icon name={name} size={iconSize} color={tint} fill={active && activeColor ? activeColor : 'none'} />
      )}
      {count > 0 ? <RollingNumber value={count} style={[styles.actionLabel, { color: tint }]} /> : null}
    </PressScale>
  );
}

export function Arrival({ arrive, children }: { arrive: boolean; children: ReactNode }) {
  const { reduceMotion } = useGlassAccessibility();
  const [progress] = useState(() => new Animated.Value(arrive && !reduceMotion ? 0 : 1));
  useEffect(() => {
    if (!arrive) return;
    if (reduceMotion) {
      progress.setValue(1);
      return;
    }
    const animation = Animated.timing(progress, { toValue: 1, duration: community.revealDuration, useNativeDriver: nativeDriver });
    animation.start();
    return () => animation.stop();
  }, [arrive, reduceMotion, progress]);
  const lift = progress.interpolate({ inputRange: [0, 1], outputRange: [-horizonLayout.appMotion.presenceOffset, 0] });
  return <Animated.View style={{ opacity: progress, transform: [{ translateY: lift }] }}>{children}</Animated.View>;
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

export function Toast({ text, tone = 'info', dismissLabel, onDismiss }: { text: string; tone?: 'info' | 'danger'; dismissLabel: string; onDismiss: () => void }) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.toast}>
      <View style={[styles.toastDot, tone === 'danger' && styles.toastDotDanger]} />
      <Text style={styles.toastText}>{text}</Text>
      <PressScale accessibilityRole="button" accessibilityLabel={dismissLabel} onPress={onDismiss} style={styles.toastClose}>
        <Icon name="close" size={community.iconSize18} color={colors.chevron} />
      </PressScale>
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
        <SwipeView style={styles.sheetFrame} onSwipeDown={onClose}>
        <GlassSurface variant="sheet" radius={metrics.cardRadius} style={styles.sheet}>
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
        </GlassSurface>
        </SwipeView>
      </View>
    </Modal>
  );
}

const webChipScroll = Platform.select({ web: { cursor: 'grab', userSelect: 'none' } as const, default: undefined });

const styles = StyleSheet.create({
  chipScroll: { flexGrow: community.size0, flexShrink: community.size0 },
  chipRow: { gap: community.space8, paddingBottom: community.space4 },
  pill: { alignSelf: 'flex-start', borderRadius: community.radius11, paddingHorizontal: community.space8, paddingVertical: community.space4 },
  pillLabel: { fontSize: community.metaSize, fontWeight: community.weightSemibold },
  action: { flexDirection: 'row', alignItems: 'center', gap: community.space6, minHeight: community.size44 },
  actionLabel: { fontSize: metrics.rowDetailSize, fontWeight: community.weightSemibold },
  chip: { minHeight: community.size34, paddingHorizontal: community.space14, alignItems: 'center', justifyContent: 'center' },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: metrics.headerGap, marginTop: metrics.backMarginTop, paddingHorizontal: metrics.paddingHorizontal },
  back: { marginLeft: metrics.backMarginLeft },
  title: { flex: 1, minWidth: 0, color: horizonColors.text, fontSize: metrics.titleSize, lineHeight: metrics.titleLineHeight, fontWeight: metrics.titleWeight },
  chipLabel: { color: horizonColors.text, fontSize: metrics.rowDetailSize, fontWeight: community.weightSemibold },
  avatar: { width: community.size40, height: community.size40, borderRadius: community.radius20, backgroundColor: colors.unreadTile, alignItems: 'center', justifyContent: 'center' },
  avatarLabel: { color: colors.unreadIcon, fontSize: metrics.rowTitleSize, fontWeight: community.weightBold },
  notice: { flexDirection: 'row', alignItems: 'center', gap: community.space12, borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, paddingLeft: community.space14, paddingRight: community.space4, paddingVertical: community.space8, marginBottom: metrics.sectionGap },
  noticeText: { flex: 1, color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  noticeTextDanger: { color: colors.danger },
  noticeAction: { minHeight: community.size44, paddingHorizontal: community.space10, justifyContent: 'center' },
  toast: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10, flexDirection: 'row', alignItems: 'center', gap: community.space10, marginHorizontal: metrics.paddingHorizontal, marginTop: community.space8, paddingLeft: community.space14, paddingRight: community.space4, paddingVertical: community.space4, borderRadius: metrics.cardRadius, backgroundColor: colors.tileFill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.separator },
  toastDot: { width: community.space8, height: community.space8, borderRadius: community.space4, backgroundColor: colors.unreadDot },
  toastDotDanger: { backgroundColor: colors.danger },
  toastText: { flex: 1, color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, paddingVertical: community.space8 },
  toastClose: { width: community.size44, height: community.size44, alignItems: 'center', justifyContent: 'center' },
  noticeActionLabel: { color: colors.unreadIcon, fontSize: metrics.rowDetailSize, fontWeight: community.weightBold },
  primary: { minHeight: metrics.primaryHeight, borderRadius: metrics.primaryRadius, backgroundColor: colors.primaryFill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: community.space16 },
  primaryLabel: { color: colors.primaryLabel, fontSize: metrics.primarySize, fontWeight: metrics.primaryWeight },
  disabled: { opacity: community.opacity45 },
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: horizonColors.editSheet.scrim },
  sheetFrame: { maxHeight: community.sheetMaxHeight },
  sheet: { flexShrink: 1, borderTopLeftRadius: metrics.cardRadius, borderTopRightRadius: metrics.cardRadius, borderBottomLeftRadius: 0, borderBottomRightRadius: 0, paddingBottom: community.space24, paddingTop: community.space12 },
  sheetTitle: { color: colors.sectionTitle, fontSize: metrics.sectionTitleSize, fontWeight: metrics.sectionTitleWeight, paddingHorizontal: community.space20, paddingBottom: community.space8 },
  option: { minHeight: community.size52, justifyContent: 'center', paddingHorizontal: community.space20 },
  optionLabel: { color: horizonColors.text, fontSize: metrics.rowTitleSize, fontWeight: metrics.rowTitleWeight },
  optionLabelDanger: { color: colors.danger },
});
