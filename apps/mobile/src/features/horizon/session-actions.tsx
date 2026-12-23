import { nativeDriver } from '@/lib/native-driver';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';

import { fieldText, GlassSurface, Icon, type IconName, type KaelSessionFailure, PressScale, useGlassAccessibility, SwipeView } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import type { TriggerFrame } from './popover-anchor';
import type { SessionMenuTrigger } from './recent-session';

export type SessionActionResult = { ok: true } | { ok: false; failure: KaelSessionFailure };

export const maxSessionTitleLength = 80;

export const sessionFailureMessages: Readonly<Record<KaelSessionFailure, string>> = {
  unavailable: 'Cuộc trò chuyện này không còn. Hãy thử lại từ danh sách.',
  run_active: 'Kael đang trả lời. Đợi Kael xong rồi thử lại.',
  effect_unresolved: 'Có yêu cầu chưa rõ kết quả. Kiểm tra yêu cầu trước khi xóa cuộc trò chuyện.',
  invalid: `Tên chưa hợp lệ. Dùng tối đa ${maxSessionTitleLength} ký tự.`,
  failed: 'Chưa thực hiện được. Vui lòng thử lại.',
};

type Props = {
  title: string;
  pinned: boolean;
  archived: boolean;
  trigger: SessionMenuTrigger;
  onClose: () => void;
  onRename: (title: string | null) => Promise<SessionActionResult>;
  onPin: () => Promise<SessionActionResult>;
  onArchive: () => Promise<SessionActionResult>;
  onDelete: () => Promise<SessionActionResult>;
};

type Step = 'menu' | 'rename' | 'confirm';

export type SessionMenuPlacement = { top: number; right: number; width: number; opensUp: boolean };

const metrics = horizonLayout.conversationMenu;
const placementMetrics = horizonLayout.sessionMenu;
const glass = horizonLayout.glass;
const colors = horizonColors.conversationMenu;
const fieldMetrics = horizonLayout.supportScreens;
const fieldColors = horizonColors.supportScreens;
const webInputStyle = { outlineStyle: 'solid', outlineWidth: 0 } as const;

export function placeSessionMenu(frame: TriggerFrame | null, menuHeight: number, window: { width: number; height: number }): SessionMenuPlacement {
  const edge = placementMetrics.edgeGap;
  const width = Math.min(metrics.width, window.width - edge * 2);
  if (frame === null) return { top: placementMetrics.fallbackTop, right: edge, width, opensUp: false };
  const right = Math.min(Math.max(edge, window.width - frame.x - frame.width), window.width - width - edge);
  const below = frame.y + frame.height + placementMetrics.anchorGap;
  const fitsBelow = below + menuHeight <= window.height - edge;
  const above = frame.y - placementMetrics.anchorGap - menuHeight;
  const opensUp = !fitsBelow && above >= edge;
  const top = opensUp ? above : Math.max(edge, Math.min(below, window.height - edge - menuHeight));
  return { top, right, width, opensUp };
}

export function SessionActions({ title, pinned, archived, trigger, onClose, onRename, onPin, onArchive, onDelete }: Props) {
  const localize = useLocalizedCopy();
  const { reduceMotion } = useGlassAccessibility();
  const window = useWindowDimensions();
  const [step, setStep] = useState<Step>('menu');
  const [name, setName] = useState(title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState<TriggerFrame | null | undefined>(undefined);
  const [menuHeight, setMenuHeight] = useState(0);
  const [progress] = useState(() => new Animated.Value(0));
  const leaving = useRef(false);
  const alive = useRef(true);
  const animation = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    let active = true;
    const fallback = setTimeout(() => { if (active) setFrame(current => current === undefined ? null : current); }, placementMetrics.measureTimeout);
    trigger?.measureInWindow((x, y, width, height) => {
      if (!active) return;
      clearTimeout(fallback);
      setFrame(width > 0 && height > 0 ? { x, y, width, height } : null);
    });
    return () => { active = false; clearTimeout(fallback); };
  }, [trigger]);

  const placed = frame !== undefined && menuHeight > 0;
  useEffect(() => {
    alive.current = true;
    if (!placed || leaving.current) return () => { alive.current = false; };
    const entrance = reduceMotion
      ? Animated.timing(progress, { toValue: 1, duration: glass.reducedDuration, useNativeDriver: nativeDriver })
      : Animated.spring(progress, { toValue: 1, ...glass.menuSpring, useNativeDriver: nativeDriver });
    animation.current = entrance;
    entrance.start();
    return () => { alive.current = false; entrance.stop(); };
  }, [placed, progress, reduceMotion]);

  const dismiss = () => {
    if (leaving.current) return;
    leaving.current = true;
    animation.current?.stop();
    const exit = Animated.timing(progress, { toValue: 0, duration: reduceMotion ? glass.reducedDuration : glass.exitDuration, easing: Easing.bezier(0.23, 1, 0.32, 1), useNativeDriver: nativeDriver });
    animation.current = exit;
    exit.start(({ finished }) => { if (finished && alive.current) onClose(); });
  };

  const run = async (action: () => Promise<SessionActionResult>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await action();
    setBusy(false);
    if (result.ok) onClose();
    else setError(sessionFailureMessages[result.failure]);
  };

  const items: readonly { id: string; label: string; icon: IconName; danger?: boolean; onPress: () => void }[] = [
    { id: 'rename', label: localize('Đổi tên', "Rename"), icon: 'compose', onPress: () => { setError(null); setStep('rename'); } },
    { id: 'pin', label: pinned ? localize('Bỏ ghim', "Unpin") : localize('Ghim', "Pin"), icon: 'pin', onPress: () => void run(onPin) },
    { id: 'archive', label: archived ? localize('Bỏ lưu trữ', "Unarchive") : localize('Lưu trữ', "Archived"), icon: 'archive', onPress: () => void run(onArchive) },
    { id: 'delete', label: localize('Xóa', "Delete"), icon: 'trash', danger: true, onPress: () => { setError(null); setStep('confirm'); } },
  ];

  const confirmDelete = () => { void onDelete(); dismiss(); };
  const placement = placeSessionMenu(frame ?? null, menuHeight, window);
  const scale = reduceMotion ? 1 : progress.interpolate({ inputRange: [0, 1], outputRange: [glass.menuFromScale, 1] });
  const menuOpacity = progress.interpolate({ inputRange: [...glass.menuFadeInput], outputRange: [...glass.menuFadeOutput] });
  const contentOpacity = progress.interpolate({ inputRange: [...metrics.contentFadeInput], outputRange: [...metrics.contentFadeOutput] });

  return <View style={styles.overlay}>
    <Animated.View style={[styles.scrim, { opacity: progress }]}>
      <Pressable style={styles.scrimTarget} onPress={busy ? undefined : dismiss} accessibilityRole="button" accessibilityLabel={localize("Đóng tùy chọn cuộc trò chuyện", "Close conversation options")}/>
    </Animated.View>
    <Animated.View
      testID="session-actions-menu"
      onLayout={event => setMenuHeight(event.nativeEvent.layout.height)}
      style={[styles.menu, { top: placement.top, right: placement.right, width: placement.width, opacity: placed ? menuOpacity : 0, transformOrigin: placement.opensUp ? 'bottom right' : 'top right', transform: [{ scale }] }]}>
      <SwipeView onSwipeDown={busy ? undefined : dismiss}>
      <GlassSurface variant="sheet" radius={glass.sheetRadius} role="dialog" accessibilityLabel={localize(`Tùy chọn cho ${title}`, "Options for " + (title))} style={styles.surface}>
        <Animated.View style={{ opacity: contentOpacity }}>
          {step !== 'confirm' && <Text numberOfLines={1} style={styles.heading}>{title}</Text>}
          {step === 'menu' && items.map(item => <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={item.label} disabled={busy} onPress={item.onPress} style={({ pressed }) => [styles.option, pressed && styles.optionActive]}>
            <Icon name={item.icon} size={metrics.iconSize} color={item.danger ? colors.danger : colors.icon}/>
            <Text style={[styles.optionLabel, item.danger && styles.danger]}>{item.label}</Text>
          </Pressable>)}
          {step === 'confirm' && <View style={styles.confirm}>
            <Text style={styles.confirmTitle}>{localize("Xóa cuộc trò chuyện?", "Delete this conversation?")}</Text>
            <Text style={styles.confirmBody}>{localize("Không thể hoàn tác.", "This can't be undone.")}</Text>
            <PressScale accessibilityRole="button" accessibilityLabel={localize("Xác nhận xóa cuộc trò chuyện", "Confirm delete conversation")} onPress={confirmDelete} style={styles.confirmButton}>
              <Text style={styles.confirmDanger}>{localize("Xóa", "Delete")}</Text>
            </PressScale>
          </View>}
          {step === 'rename' && <View style={styles.body}>
            <TextInput accessibilityLabel={localize("Tên cuộc trò chuyện", "Conversation name")} autoFocus value={name} onChangeText={setName} maxLength={maxSessionTitleLength} placeholder={localize("Để trống để dùng tên mặc định", "Leave blank to use the default name")} placeholderTextColor={fieldColors.searchPlaceholder} style={[fieldText.line, styles.input, webInputStyle]}/>
            <View style={styles.actions}>
              <Pressable accessibilityRole="button" accessibilityLabel={localize("Hủy đổi tên", "Cancel renaming")} disabled={busy} onPress={() => setStep('menu')} style={styles.secondary}><Text style={styles.secondaryLabel}>{localize("Hủy", "Cancel")}</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={localize("Lưu tên", "Save name")} disabled={busy} onPress={() => void run(() => onRename(name.trim() === '' ? null : name.trim()))} style={styles.primary}><Text style={styles.primaryLabel}>{localize("Lưu", "Save")}</Text></Pressable>
            </View>
          </View>}
          {busy && <ActivityIndicator size="small" color={colors.icon}/>}
          <View accessibilityLiveRegion="polite">{error !== null && <Text style={styles.error}>{error}</Text>}</View>
        </Animated.View>
      </GlassSurface>
      </SwipeView>
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.scrim },
  scrimTarget: { flex: 1 },
  menu: { position: 'absolute' },
  surface: { padding: metrics.padding },
  heading: { color: colors.title, fontSize: metrics.titleFontSize, fontWeight: metrics.titleFontWeight, paddingHorizontal: metrics.titlePaddingHorizontal, paddingTop: metrics.titlePaddingTop, paddingBottom: metrics.titlePaddingBottom },
  option: { minHeight: metrics.rowHeight, flexDirection: 'row', alignItems: 'center', gap: metrics.rowGap, paddingHorizontal: metrics.rowPaddingHorizontal, borderRadius: metrics.rowRadius },
  optionActive: { backgroundColor: colors.pressed },
  optionLabel: { flex: 1, color: horizonColors.text, fontSize: metrics.labelFontSize, fontWeight: metrics.labelFontWeight },
  danger: { color: colors.danger },
  body: { paddingHorizontal: metrics.rowPaddingHorizontal, paddingBottom: metrics.rowPaddingHorizontal, gap: placementMetrics.bodyGap },
  confirm: { padding: metrics.confirmPadding, gap: metrics.confirmGap },
  confirmTitle: { color: horizonColors.text, fontSize: metrics.confirmTitleSize, fontWeight: metrics.confirmTitleWeight },
  confirmBody: { color: colors.title, fontSize: metrics.confirmBodySize, lineHeight: metrics.confirmBodyLineHeight },
  confirmButton: { height: metrics.confirmButtonHeight, borderRadius: metrics.confirmButtonRadius, marginTop: metrics.confirmGap, backgroundColor: colors.pressed, alignItems: 'center', justifyContent: 'center' },
  confirmDanger: { color: colors.danger, fontSize: metrics.confirmButtonSize, fontWeight: metrics.confirmButtonWeight },
  input: { height: fieldMetrics.fieldHeight, borderRadius: fieldMetrics.fieldRadius, paddingHorizontal: fieldMetrics.fieldPaddingHorizontal, backgroundColor: fieldColors.searchFill, color: horizonColors.text, fontSize: fieldMetrics.fieldFontSize },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: fieldMetrics.buttonGap },
  secondary: { minHeight: fieldMetrics.buttonHeight, borderRadius: fieldMetrics.buttonRadius, paddingHorizontal: fieldMetrics.consentPadding, backgroundColor: fieldColors.secondaryFill, alignItems: 'center', justifyContent: 'center' },
  secondaryLabel: { color: fieldColors.secondaryLabel, fontSize: fieldMetrics.buttonSize, fontWeight: fieldMetrics.primaryWeight },
  primary: { minHeight: fieldMetrics.buttonHeight, borderRadius: fieldMetrics.buttonRadius, paddingHorizontal: fieldMetrics.consentPadding, backgroundColor: fieldColors.primaryFill, alignItems: 'center', justifyContent: 'center' },
  primaryLabel: { color: fieldColors.primaryLabel, fontSize: fieldMetrics.buttonSize, fontWeight: fieldMetrics.primaryWeight },
  error: { color: colors.danger, fontSize: placementMetrics.copySize, lineHeight: placementMetrics.copyLineHeight, paddingHorizontal: metrics.rowPaddingHorizontal, paddingBottom: placementMetrics.bodyGap },
});
