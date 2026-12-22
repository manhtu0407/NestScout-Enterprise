import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Animated, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { GlassSurface, Icon, useGlassAccessibility, SwipeView } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';
import { roleIconImages } from './sidebar-icon-assets';

export type HorizonMode = 'guest' | 'client' | 'worker';
export type ModeNotice = 'worker_unverified' | null;

type Props = {
  mode: HorizonMode;
  pending: boolean;
  notice: ModeNotice;
  anchorTop?: number;
  onSelect: (mode: HorizonMode) => void;
  onClose: () => void;
};

const metrics = horizonLayout.modePicker;
const colors = horizonColors.modePicker;
const menu = horizonLayout.conversationMenu;
const menuColors = horizonColors.conversationMenu;
const glass = horizonLayout.glass;
const webControlStyle = Platform.select({ web: { outlineStyle: 'solid', outlineWidth: 0 } as const, default: undefined });

export function ModePicker({ mode, pending, notice, anchorTop, onSelect, onClose }: Props) {
  const localize = useLocalizedCopy();
  const [focused, setFocused] = useState<HorizonMode | null>(null);
  const { reduceMotion } = useGlassAccessibility();
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduceMotion) { progress.setValue(1); return; }
    const entrance = Animated.spring(progress, { toValue: 1, ...glass.menuSpring, useNativeDriver: nativeDriver });
    entrance.start();
    return () => entrance.stop();
  }, [progress, reduceMotion]);
  const scale = reduceMotion ? 1 : progress.interpolate({ inputRange: [0, 1], outputRange: [glass.menuFromScale, 1] });
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const sheet = document.getElementById('horizon-mode-picker');
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const controls = () => Array.from(sheet?.querySelectorAll<HTMLElement>('button:not([disabled]), [role="radio"][tabindex="0"]:not([aria-disabled="true"])') ?? []);
    controls()[0]?.focus();
    const trapFocus = (event: KeyboardEvent) => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.getAttribute('role') === 'radio' && ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key)) {
        const radios = controls().filter(control => control.getAttribute('role') === 'radio');
        if (radios.length < 2) return;
        const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
        const next = radios[(radios.indexOf(active) + direction + radios.length) % radios.length];
        if (next) { event.preventDefault(); next.focus(); next.click(); }
        return;
      }
      if (event.key !== 'Tab') return;
      const available = controls();
      const first = available[0];
      const last = available[available.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && (active === first || !sheet?.contains(active))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (active === last || !sheet?.contains(active))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', trapFocus);
    return () => { document.removeEventListener('keydown', trapFocus); if (previous?.isConnected) previous.focus(); };
  }, []);
  const error = notice === 'worker_unverified' ? localize('Chưa thể kiểm tra quyền sử dụng vai trò Thợ. Vui lòng thử lại.', "We could not verify access to the professional role. Please try again.") : null;
  const signedIn = mode !== 'guest';
  const options = [
    { id: 'guest' as const, label: localize('Khách', "Guest"), detail: signedIn ? localize('Đăng xuất để dùng như khách', "Sign out to continue as a guest") : localize('Dùng thử, chưa cần đăng nhập', "Try the app without signing in"), selected: mode === 'guest', locked: signedIn },
    { id: 'client' as const, label: localize('Khách hàng', "Customer"), detail: signedIn ? localize('Giao diện khách hàng', "Customer workspace") : localize('Đăng nhập để dùng dịch vụ', "Sign in to use services"), selected: mode === 'client', locked: false },
    { id: 'worker' as const, label: localize('Thợ', "Professional"), detail: signedIn ? localize('Giao diện dành cho thợ', "Professional workspace") : localize('Đăng nhập để nhận việc', "Sign in to take jobs"), selected: mode === 'worker', locked: false },
  ];
  const status = pending ? localize('Đang kiểm tra quyền sử dụng vai trò Thợ…', "Checking access to the professional role…") : error;
  return <View style={styles.overlay}>
    <Animated.View style={[styles.scrim, { opacity: progress }]}><Pressable style={styles.scrimTarget} onPress={onClose} accessibilityRole="button" accessibilityLabel={localize("Đóng bảng chọn vai trò", "Close role selection")} /></Animated.View>
    <Animated.View nativeID="horizon-mode-picker" style={[styles.menu, { top: anchorTop ?? menu.top, opacity: progress, transform: [{ scale }] }]} role="dialog" accessibilityLabel={localize("Chọn vai trò", "Choose a role")}>
      <SwipeView testID="mode-picker-swipe" onSwipeDown={onClose}>
      <GlassSurface variant="sheet" radius={glass.sheetRadius} style={styles.surface}>
        <Text style={styles.title}>{localize('Vai trò', 'Role')}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={localize("Vai trò hoạt động", "Active role")}>
          {options.map(option => <Pressable key={option.id} onPress={() => onSelect(option.id)} onFocus={() => setFocused(option.id)} onBlur={() => setFocused(null)} disabled={pending || option.locked} accessibilityRole="radio" accessibilityState={{ checked: option.selected, disabled: pending || option.locked }} aria-checked={option.selected} accessibilityLabel={option.label} accessibilityHint={option.detail} style={({ pressed }) => [styles.option, webControlStyle, (pressed || focused === option.id) && styles.optionActive]}>
            <Image source={roleIconImages[option.id]} style={styles.optionImage} />
            <View style={styles.optionCopy}><Text style={styles.optionLabel}>{option.label}</Text><Text style={styles.optionDetail}>{option.detail}</Text></View>
            {option.selected && <Icon name="check" size={metrics.checkSize} color={colors.popoverCheck}/>}
          </Pressable>)}
        </View>
        <View accessibilityLiveRegion="polite">
          {status && <View style={styles.notice}>
            {pending && <ActivityIndicator size="small" color={colors.popoverCheck}/>}
            <Text style={[styles.noticeText, error && !pending && styles.noticeError]}>{status}</Text>
          </View>}
        </View>
      </GlassSurface>
      </SwipeView>
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: menuColors.scrim },
  scrimTarget: { flex: 1 },
  menu: { position: 'absolute', right: horizonLayout.kaelHomeScreen.rootPaddingHorizontal, width: menu.width, transformOrigin: 'top right' },
  surface: { padding: menu.padding },
  title: { color: menuColors.title, fontSize: menu.titleFontSize, fontWeight: menu.titleFontWeight, paddingHorizontal: menu.titlePaddingHorizontal, paddingTop: menu.titlePaddingTop, paddingBottom: menu.titlePaddingBottom },
  option: { minHeight: menu.rowHeight, flexDirection: 'row', alignItems: 'center', gap: menu.rowGap, paddingHorizontal: menu.rowPaddingHorizontal, paddingVertical: metrics.popoverRowPadding, borderRadius: menu.rowRadius },
  optionActive: { backgroundColor: menuColors.pressed },
  optionImage: { width: metrics.optionImageSize, height: metrics.optionImageSize },
  optionCopy: { flex: 1 },
  optionLabel: { color: horizonColors.text, fontSize: menu.labelFontSize, fontWeight: menu.labelFontWeight },
  optionDetail: { color: horizonColors.muted, fontSize: metrics.optionDetailSize, marginTop: metrics.optionDetailGap },
  notice: { flexDirection: 'row', alignItems: 'center', gap: metrics.noticeGap, paddingHorizontal: metrics.popoverRowPadding, paddingVertical: metrics.noticeGap },
  noticeText: { flex: 1, color: horizonColors.muted, fontSize: metrics.noticeSize, lineHeight: metrics.noticeLineHeight },
  noticeError: { color: colors.notice },
});
