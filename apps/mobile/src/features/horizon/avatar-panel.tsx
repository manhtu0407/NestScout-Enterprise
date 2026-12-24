import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, Platform, Pressable, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';

import { formatNational } from '@/features/access';
import { dayLabel, Icon, useGlassAccessibility, SwipeView } from '@/features/shared';
import { appUsageClock } from '@/lib/app-usage';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { nativeDriver } from '@/lib/native-driver';

import type { ProfileDetail, ProfileDetailKind } from './account-identity';

const metrics = horizonLayout.avatarPanel;
const details = metrics.details;
const motion = horizonLayout.composerMenu;
const glass = horizonLayout.glass;
const list = horizonLayout.sidebarList;
const inset = horizonLayout.sidebar.drawerPaddingHorizontal;
const colors = horizonColors.avatarPanel;
const leave = Easing.bezier(0.23, 1, 0.32, 1);
const anchorTop = list.floatingBottom + glass.controlSize;
const timeImage = require('../../../assets/panel-icons/time.png');
const accountImage = require('../../../assets/panel-icons/account.png');
const webControlStyle = Platform.select({ web: { outlineStyle: 'solid', outlineWidth: 0 } as const, default: undefined });
const parts = ['shell', 'greeting', 'details', 'usage', 'account'] as const;
const localPhone = /^0\d{9}$/;
const detailLook: Record<ProfileDetailKind, { image: ImageSourcePropType; vi: string; en: string }> = {
  phone: { image: require('../../../assets/panel-icons/phone.png'), vi: 'Số điện thoại', en: 'Phone number' },
  email: { image: require('../../../assets/panel-icons/mail.png'), vi: 'Email', en: 'Email' },
  address: { image: require('../../../assets/panel-icons/place.png'), vi: 'Địa chỉ', en: 'Address' },
  bio: { image: require('../../../assets/panel-icons/bio.png'), vi: 'Giới thiệu', en: 'About' },
};

export const avatarPanelClockMs = metrics.clockTick;

export function avatarPanelGreeting(now: Date, profileName?: string): string {
  const hour = now.getHours();
  const part = hour >= 5 && hour < 11 ? 'sáng' : hour >= 11 && hour < 13 ? 'trưa' : hour >= 13 && hour < 18 ? 'chiều' : 'tối';
  const givenName = profileName?.trim().split(/\s+/).pop();
  return givenName ? `Chào buổi ${part}, ${givenName}` : `Chào buổi ${part}`;
}

export function avatarPanelDate(now: Date): string {
  return `${dayLabel(now)} · ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function avatarPanelUsage(ms: number): string {
  const total = Math.floor(ms / 60_000);
  if (total < 1) return 'Dưới 1 phút';
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return `${minutes} phút`;
  return minutes === 0 ? `${hours} giờ` : `${hours} giờ ${minutes} phút`;
}

function detailText({ kind, value }: ProfileDetail): string {
  return kind === 'phone' && localPhone.test(value) ? formatNational(value) : value;
}

const readClockUsage = () => appUsageClock.read();
const readDeviceTime = () => new Date();

function ramp(value: Animated.Value, input: readonly number[], output: readonly number[]) {
  return value.interpolate({ inputRange: [...input], outputRange: [...output], extrapolate: 'clamp' });
}

function shift(value: Animated.Value, from: number, to: number) {
  return value.interpolate({ inputRange: [0, 1], outputRange: [from, to] });
}

type Props = {
  profileName?: string;
  profileDetails?: readonly ProfileDetail[];
  closeRequest: number;
  onClose: () => void;
  onOpenAccount: () => void;
  readUsage?: () => number | null;
  readNow?: () => Date;
};

export function AvatarPanel({ profileName, profileDetails = [], closeRequest, onClose, onOpenAccount, readUsage = readClockUsage, readNow = readDeviceTime }: Props) {
  const localize = useLocalizedCopy();
  const { reduceMotion } = useGlassAccessibility();
  const [pops] = useState(() => ({ shell: new Animated.Value(0), greeting: new Animated.Value(0), details: new Animated.Value(0), usage: new Animated.Value(0), account: new Animated.Value(0) }));
  const [moment, setMoment] = useState(() => ({ now: readNow(), usage: readUsage() }));
  const [focused, setFocused] = useState(false);
  const [exiting, setExiting] = useState(false);
  const leaving = useRef(false);
  const alive = useRef(true);
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  const lastCloseRequest = useRef(closeRequest);

  useEffect(() => {
    const tick = setInterval(() => setMoment({ now: readNow(), usage: readUsage() }), avatarPanelClockMs);
    return () => clearInterval(tick);
  }, [readNow, readUsage]);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; animation.current?.stop(); };
  }, []);

  useEffect(() => {
    if (leaving.current) return;
    const entrance = reduceMotion
      ? Animated.parallel(parts.map(part => Animated.timing(pops[part], { toValue: 1, duration: glass.reducedDuration, useNativeDriver: nativeDriver })))
      : Animated.stagger(motion.stagger, parts.map(part => Animated.spring(pops[part], { toValue: 1, ...motion.spring, useNativeDriver: nativeDriver })));
    animation.current = entrance;
    entrance.start();
    return () => entrance.stop();
  }, [pops, reduceMotion]);

  const dismiss = useCallback((action?: () => void) => {
    if (leaving.current) return;
    leaving.current = true;
    setExiting(true);
    animation.current?.stop();
    const exit = Animated.parallel(parts.map(part => Animated.timing(pops[part], { toValue: 0, duration: reduceMotion ? glass.reducedDuration : motion.exitDuration, easing: leave, useNativeDriver: nativeDriver })));
    animation.current = exit;
    exit.start(({ finished }) => {
      if (!finished || !alive.current) return;
      onClose();
      action?.();
    });
  }, [onClose, pops, reduceMotion]);

  useEffect(() => {
    if (closeRequest <= lastCloseRequest.current) return;
    lastCloseRequest.current = closeRequest;
    dismiss();
  }, [closeRequest, dismiss]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.getElementById('horizon-avatar-panel')?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);

  const shellMotion = reduceMotion
    ? { opacity: pops.shell }
    : { opacity: ramp(pops.shell, motion.fadeInput, motion.fadeOutput), transform: [{ translateY: shift(pops.shell, metrics.rise, 0) }, { scale: shift(pops.shell, metrics.startScale, 1) }] };
  const rowMotion = (value: Animated.Value) => (reduceMotion ? { opacity: value } : { opacity: ramp(value, [0, 1], [0, 1]), transform: [{ translateY: shift(value, metrics.rowShift, 0) }] });
  const thin = ramp(pops.shell, motion.neckThinInput, motion.neckThin);
  const hasDetails = profileDetails.length > 0;
  const usage = moment.usage === null ? null : avatarPanelUsage(moment.usage);

  return <View style={styles.overlay}>
    <Animated.View style={[styles.scrim, { opacity: pops.shell }]}>
      <Pressable testID="avatar-panel-scrim" accessibilityRole="button" accessibilityLabel="Đóng bảng nhanh" onPress={() => dismiss()} style={styles.scrimTarget}/>
    </Animated.View>
    {!reduceMotion && <Animated.View testID="avatar-panel-neck" pointerEvents="none" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.neck, { opacity: thin, transform: [{ scaleY: pops.shell }, { scaleX: thin }] }]}/>}
    <Animated.View nativeID="horizon-avatar-panel" tabIndex={-1} role="dialog" aria-modal accessibilityViewIsModal accessibilityLabel="Bảng nhanh" onAccessibilityEscape={() => dismiss()} pointerEvents={exiting ? 'none' : 'auto'} style={[styles.panel, webControlStyle, shellMotion]}>
      <SwipeView testID="avatar-panel-swipe" onSwipeDown={() => dismiss()}>
      <Animated.View style={[styles.header, rowMotion(pops.greeting)]}>
        <Text accessibilityRole="header" style={styles.greeting}>{avatarPanelGreeting(moment.now, profileName)}</Text>
        <Text style={styles.date}>{avatarPanelDate(moment.now)}</Text>
      </Animated.View>
      {hasDetails && <Animated.View style={[styles.details, rowMotion(pops.details)]}>
        {profileDetails.map(detail => {
          const look = detailLook[detail.kind];
          const text = detailText(detail);
          return <View key={detail.kind} accessible accessibilityLabel={`${localize(look.vi, look.en)}: ${text}`} style={styles.detail}>
            <Image source={look.image} style={styles.rowImage} resizeMode="contain"/>
            <Text numberOfLines={details.lines} style={styles.detailText}>{text}</Text>
          </View>;
        })}
      </Animated.View>}
      {usage !== null && <Animated.View accessible accessibilityLabel={`Thời gian dùng: ${usage}`} style={[styles.row, !hasDetails && styles.divided, rowMotion(pops.usage)]}>
        <Image source={timeImage} style={styles.rowImage} resizeMode="contain"/>
        <Text style={styles.rowLabel}>Thời gian dùng</Text>
        <View style={styles.value}><Text style={styles.valueText}>{usage}</Text></View>
      </Animated.View>}
      <Animated.View style={[(!hasDetails || usage !== null) && styles.divided, rowMotion(pops.account)]}>
        <Pressable accessibilityRole="button" accessibilityLabel={localize("Tài khoản", "Account")} accessibilityHint="Mở thông tin tài khoản" onPress={() => dismiss(onOpenAccount)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} style={({ pressed }) => [styles.row, webControlStyle, (pressed || focused) && styles.rowActive]}>
          <Image source={accountImage} style={styles.rowImage} resizeMode="contain"/>
          <Text style={styles.rowLabel}>{localize("Tài khoản", "Account")}</Text>
          <Icon name="chevron" size={metrics.iconSize} strokeWidth={metrics.iconStroke} color={colors.muted}/>
        </Pressable>
      </Animated.View>
      </SwipeView>
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.scrim },
  scrimTarget: { flex: 1 },
  neck: { position: 'absolute', left: inset + metrics.neckInset, bottom: anchorTop - metrics.neckOverlap, height: metrics.neckHeight, width: metrics.neckWidth, borderRadius: metrics.neckRadius, backgroundColor: colors.surface, transformOrigin: 'bottom center' },
  panel: { position: 'absolute', left: inset, bottom: anchorTop + metrics.gap, width: metrics.width, padding: metrics.padding, borderRadius: metrics.radius, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.surface, boxShadow: colors.shadow, transformOrigin: 'bottom left' },
  header: { paddingHorizontal: metrics.rowPaddingHorizontal, paddingVertical: metrics.headerPaddingVertical, gap: metrics.headerGap },
  greeting: { color: colors.title, fontSize: metrics.titleSize, fontWeight: metrics.titleWeight, letterSpacing: metrics.titleTracking },
  date: { color: colors.muted, fontSize: metrics.detailSize },
  details: { marginHorizontal: details.marginHorizontal, marginBottom: details.marginBottom, paddingVertical: details.paddingVertical, borderRadius: details.radius, backgroundColor: colors.detailsFill },
  detail: { minHeight: details.rowMinHeight, flexDirection: 'row', alignItems: 'center', gap: details.rowGap, paddingHorizontal: details.rowPaddingHorizontal, paddingVertical: details.rowPaddingVertical },
  detailText: { flex: 1, color: colors.title, fontSize: details.textSize, fontWeight: details.textWeight, lineHeight: details.textLineHeight },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  row: { minHeight: metrics.rowMinHeight, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: metrics.rowGap, paddingHorizontal: metrics.rowPaddingHorizontal, paddingVertical: metrics.rowPaddingVertical },
  rowActive: { borderRadius: metrics.rowRadius, backgroundColor: colors.rowActive },
  rowImage: { width: metrics.imageSize, height: metrics.imageSize },
  rowLabel: { flex: 1, color: colors.title, fontSize: metrics.labelSize, fontWeight: metrics.labelWeight },
  value: { minHeight: metrics.valueHeight, paddingHorizontal: metrics.valuePaddingHorizontal, borderRadius: metrics.valueRadius, backgroundColor: colors.valueFill, justifyContent: 'center' },
  valueText: { color: colors.valueText, fontSize: metrics.valueSize, fontWeight: metrics.valueWeight },
});
