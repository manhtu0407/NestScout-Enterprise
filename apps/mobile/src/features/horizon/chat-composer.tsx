import { nativeDriver } from '@/lib/native-driver';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentRef } from 'react';
import * as Haptics from 'expo-haptics';
import { Animated, Dimensions, Easing, Keyboard, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { composerImageLimit, useComposerMedia, type ComposerImage } from './composer-media';
import { fieldText, GlassSurface, Icon, PressScale, useGlassAccessibility } from '@/features/shared';
import { GuideTarget, useOnboardingTarget, useTrailActions, useTrailExample, useTrailHold } from '@/features/onboarding';
import { AttachmentStrip } from './attachment-strip';
import { AutonomyPicker, useAutonomyFeedback } from './autonomy-picker';
import { ComposerMenu } from './composer-menu';
import type { KaelAutonomy } from './kael-autonomy';
import { Presence, useRetained } from './motion-presence';
import { LiquidVoiceCapsule, useLiquidVoice } from './liquid-voice';
import { appendTranscript } from './voice-input';
import { usePopoverAnchor } from './popover-anchor';
import type { ComposerMenuAnchor, ComposerMenuItem } from './composer-menu';

export type ComposerAutonomy = { value: KaelAutonomy; onChange: (value: KaelAutonomy) => void; failed?: boolean; busy?: boolean };

type Props = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (images: readonly ComposerImage[]) => void;
  error?: string | null;
  besideHistory?: boolean;
  onMediaChange?: () => void;
  initialImages?: readonly ComposerImage[];
  onImagesChange?: (images: readonly ComposerImage[]) => void;
  mediaExternallyManaged?: boolean;
  locked?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
  onListening?: (on: boolean) => void;
  autonomy?: ComposerAutonomy;
  holdOpen?: boolean;
  suggestion?: string | null;
};

const metrics = horizonLayout.chatComposer;
const menu = horizonLayout.composerMenu;
const colors = horizonColors.chatComposer;
const webScrollbarStyle = { outlineStyle: 'solid', outlineWidth: 0, scrollbarWidth: 'none' } as const;
const actionWidth = horizonLayout.glass.controlSize + horizonLayout.glass.controlSize + metrics.actionGap;

export function ChatComposer({ value, onChange, onSubmit, error, besideHistory = false, onMediaChange, initialImages, onImagesChange, mediaExternallyManaged, locked = false, onFocus, onBlur, onListening, autonomy, holdOpen = false, suggestion = null }: Props) {
  const localize = useLocalizedCopy();
  const media = useComposerMedia(initialImages, onImagesChange, mediaExternallyManaged);
  const composerTarget = useOnboardingTarget('composer');
  const trail = useTrailActions();
  const example = useTrailExample();
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const modeFeedback = useAutonomyFeedback(autonomy?.failed ?? false);
  const errorText = error || media.error || voiceNotice || modeFeedback.failure;
  const retainedError = useRetained(errorText);
  const canSend = !locked && (value.trim().length > 0 || media.images.length > 0);
  const [inputHeight, setInputHeight] = useState<number>(metrics.inputMinHeight);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [inputWidth, setInputWidth] = useState(0);
  useLayoutEffect(() => {
    if (Platform.OS !== 'web' || !value) return;
    const node: unknown = inputRef.current;
    if (typeof HTMLTextAreaElement === 'undefined' || !(node instanceof HTMLTextAreaElement)) return;
    const shown = node.style.height;
    node.style.height = '0px';
    const content = node.scrollHeight;
    node.style.height = shown;
    setInputHeight(Math.min(metrics.inputMaxHeight, Math.max(metrics.inputMinHeight, content)));
  }, [value, inputWidth]);
  const submit = () => {
    if (!canSend) return;
    if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onSubmit(media.images);
  };
  const { reduceMotion } = useGlassAccessibility();
  const [ready] = useState(() => new Animated.Value(canSend ? 1 : 0));
  useEffect(() => {
    const target = canSend ? 1 : 0;
    if (reduceMotion) { ready.setValue(target); return undefined; }
    const reveal = Animated.spring(ready, { toValue: target, ...metrics.sendRevealSpring, useNativeDriver: nativeDriver });
    reveal.start();
    return () => reveal.stop();
  }, [canSend, ready, reduceMotion]);
  const [focused, setFocused] = useState(false);
  const [focus] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const target = focused ? 1 : 0;
    if (reduceMotion) { focus.setValue(target); return undefined; }
    const fade = Animated.timing(focus, { toValue: target, duration: metrics.focusRingDuration, easing: Easing.bezier(0.23, 1, 0.32, 1), useNativeDriver: nativeDriver });
    fade.start();
    return () => fade.stop();
  }, [focused, focus, reduceMotion]);
  const controlTouched = useRef(false);
  const collapseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelCollapse = () => {
    if (collapseTimer.current === null) return;
    clearTimeout(collapseTimer.current);
    collapseTimer.current = null;
  };
  useEffect(() => () => { if (collapseTimer.current !== null) clearTimeout(collapseTimer.current); }, []);
  const enterField = () => { cancelCollapse(); controlTouched.current = false; setFocused(true); trail?.touch('composer'); onFocus?.(); };
  const leaveField = () => {
    onBlur?.();
    cancelCollapse();
    if (!controlTouched.current) { setFocused(false); return; }
    controlTouched.current = false;
    collapseTimer.current = setTimeout(() => { collapseTimer.current = null; setFocused(false); }, metrics.controlCollapseDelay);
  };
  const noteControlTouch = () => { controlTouched.current = true; return false; };
  const readyLevel = canSend ? 1 : 0;
  const ringOpacity = reduceMotion ? (focused ? 1 : 0) : focus;
  const fillOpacity = reduceMotion ? readyLevel : ready.interpolate({ ...metrics.sendRevealFadeIn, inputRange: [...metrics.sendRevealFadeIn.inputRange], outputRange: [...metrics.sendRevealFadeIn.outputRange] });
  const readyScale = reduceMotion ? 1 : ready.interpolate({ inputRange: [0, 1], outputRange: [metrics.sendRevealScale, 1] });
  const micShift = reduceMotion ? -(horizonLayout.glass.controlSize + metrics.actionGap) * readyLevel : ready.interpolate({ inputRange: [0, 1], outputRange: [0, -(horizonLayout.glass.controlSize + metrics.actionGap)] });
  const valueRef = useRef(value);
  useEffect(() => { valueRef.current = value; });
  const voice = useLiquidVoice(text => onChange(appendTranscript(valueRef.current, text)), setVoiceNotice);
  const { recording } = voice;
  useEffect(() => {
    if (!recording) return undefined;
    onListening?.(true);
    return () => onListening?.(false);
  }, [onListening, recording]);
  const startVoice = () => { setVoiceNotice(null); void voice.start(); };
  useEffect(() => {
    if (!voiceNotice) return undefined;
    const timer = setTimeout(() => setVoiceNotice(null), metrics.voiceHintDuration);
    return () => clearTimeout(timer);
  }, [voiceNotice]);
  const { trigger, anchor: menuAnchor, open: openMenu, close: closeMenu } = usePopoverAnchor<ComposerMenuAnchor>(frame => frame === null ? { x: menu.fallbackX, bottom: menu.fallbackBottom } : { x: frame.x, bottom: Dimensions.get('window').height - frame.y + menu.anchorGap });
  useTrailHold(focused || menuAnchor !== null || recording);
  useEffect(() => trail?.offerWriter(() => inputRef.current?.focus()), [trail]);
  const expanded = holdOpen || focused || value !== '' || modeFeedback.holding || menuAnchor !== null;
  const photoUnavailable = locked || media.images.length >= composerImageLimit;
  const menuItems: readonly ComposerMenuItem[] = [
    { id: 'photos', label: localize('Thêm ảnh/tệp', "Add photo or file"), icon: 'attach', disabled: photoUnavailable, onPress: () => { onMediaChange?.(); setTimeout(() => { void media.pick(); }, menu.pickerLaunchDelay); } },
    { id: 'camera', label: localize('Chụp ảnh', "Take photo"), icon: 'camera', disabled: photoUnavailable, onPress: () => { onMediaChange?.(); setTimeout(() => { void media.capture(); }, menu.pickerLaunchDelay); } },
  ];
  return <View>
    <Presence visible={Boolean(errorText)} style={[styles.errorSlot, besideHistory && styles.errorBesideHistory]}>
      <Text accessibilityLiveRegion="polite" style={styles.error}>{retainedError}</Text>
    </Presence>
    <View {...composerTarget}>
    <GlassSurface testID="composer-frame" variant="control" radius={metrics.frameRadius} style={styles.frame}>
    <Animated.View testID="composer-focus-ring" pointerEvents="none" style={[styles.focusRing, { opacity: ringOpacity }]}/>
    <AttachmentStrip files={media.images.map((item, index) => ({ id: String(index), name: localize(`Ảnh ${index + 1}`, "Photo " + (index + 1)), kind: 'image', progress: undefined, uri: item.uri, removeLabel: localize(`Xóa ảnh ${index + 1}`, "Remove photo " + (index + 1)) }))} onRemove={id => { media.remove(Number(id)); onMediaChange?.(); }}/>
    <View style={styles.controls}>
    <View testID="composer-input" style={[styles.inputSlot, expanded ? styles.inputExpanded : styles.inputCollapsed]}>
      <TextInput
        ref={inputRef}
        accessibilityLabel={localize("Nhắn Kael", "Message Kael")}
        style={[fieldText.area, styles.input, Platform.OS === 'web' && webScrollbarStyle, Platform.OS === 'web' && value !== '' && { height: inputHeight }, !value && styles.emptyInput]}
        value={value}
        editable={!locked}
        onChangeText={onChange}
        onFocus={enterField}
        onBlur={leaveField}
        placeholder={localize("Bạn cần hỗ trợ việc gì?", "What do you need help with?")}
        placeholderTextColor="transparent"
        selectionColor={colors.activeSendSurface}
        cursorColor={colors.activeSendSurface}
        multiline
        maxLength={5000}
        onLayout={event => {
          if (Platform.OS === 'web') setInputWidth(event.nativeEvent.layout.width);
          else setInputHeight(event.nativeEvent.layout.height);
        }}
        submitBehavior={Platform.OS === 'web' ? 'submit' : 'newline'}
        blurOnSubmit={Platform.OS === 'web'}
        scrollEnabled={value !== '' && inputHeight >= metrics.inputMaxHeight}
        onSubmitEditing={() => { Keyboard.dismiss(); submit(); }}
        autoCorrect
        spellCheck={false}
      />
      {!value && <Text testID="composer-placeholder" pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden numberOfLines={1} ellipsizeMode="tail" style={[styles.placeholder, expanded && styles.placeholderExpanded]}>{example ?? ((!locked && suggestion) || null) ?? localize('Bạn cần hỗ trợ việc gì?', "What do you need help with?")}</Text>}
    </View>
    <View testID="composer-row" pointerEvents="box-none" onStartShouldSetResponderCapture={noteControlTouch} style={styles.row}>
    <GuideTarget id="attach"><View ref={trigger} collapsable={false}>
      <PressScale accessibilityRole="button" accessibilityLabel={localize("Đính kèm", "Attach")} accessibilityState={{ expanded: menuAnchor !== null }} onPress={() => { trail?.touch('attach'); openMenu(); }} style={styles.action}>
        <Icon name="plus" size={horizonLayout.glass.iconSize}/>
      </PressScale>
    </View></GuideTarget>
    {menuAnchor && <ComposerMenu anchor={menuAnchor} items={menuItems} onClose={closeMenu}/>}
    <Presence visible={expanded && autonomy !== undefined} style={styles.autonomySlot}>
      {autonomy && <GuideTarget id="kael-mode"><AutonomyPicker value={autonomy.value} onChange={next => { modeFeedback.announce(); autonomy.onChange(next); }} disabled={locked || autonomy.busy}/></GuideTarget>}
    </Presence>
    <View pointerEvents="none" style={styles.rowSpacer}/>
    <View style={styles.actions}>
      <Animated.View testID="composer-send-slot" pointerEvents={canSend ? 'auto' : 'none'} accessibilityElementsHidden={!canSend} importantForAccessibility={canSend ? 'auto' : 'no-hide-descendants'} style={[styles.send, { opacity: fillOpacity, transform: [{ scale: readyScale }] }]}>
        <PressScale accessibilityRole="button" accessibilityLabel={localize("Gửi", "Send")} disabled={!canSend} onPress={submit} style={styles.action}>
          <Animated.View testID="composer-send-fill" pointerEvents="none" style={styles.sendFill}/>
          <View pointerEvents="none" style={styles.sendGlyph}>
            <Icon name="arrowUp" color={colors.activeSendIcon} size={metrics.sendIconSize}/>
          </View>
        </PressScale>
      </Animated.View>
      <Animated.View testID="composer-mic-slot" style={[styles.mic, { transform: [{ translateX: micShift }] }]}>
        <PressScale accessibilityRole="button" accessibilityLabel={localize("Nói với Kael", "Talk to Kael")} accessibilityHint={localize("Nhấn để bắt đầu nói với Kael", "Tap to start speaking to Kael")} disabled={locked} onPress={startVoice} style={styles.action}>
          <Icon name="mic" size={horizonLayout.glass.iconSize}/>
        </PressScale>
      </Animated.View>
    </View>
    </View>
    {voice.recording && <View style={styles.voiceLayer}><LiquidVoiceCapsule meter={voice.meter} onCancel={voice.cancel} onSend={voice.finish}/></View>}
    </View>
    </GlassSurface>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  frame: { minHeight: metrics.frameMinHeight, padding: metrics.framePadding },
  controls: { gap: metrics.controlGap },
  row: { flexDirection: 'row', alignItems: 'center', gap: metrics.controlGap },
  rowSpacer: { flex: 1 },
  action: { width: horizonLayout.glass.controlSize, height: horizonLayout.glass.controlSize, alignItems: 'center', justifyContent: 'center' },
  actions: { width: actionWidth, height: horizonLayout.glass.controlSize },
  send: { position: 'absolute', top: 0, right: 0, width: horizonLayout.glass.controlSize, height: horizonLayout.glass.controlSize },
  mic: { position: 'absolute', top: 0, right: 0, width: horizonLayout.glass.controlSize, height: horizonLayout.glass.controlSize },
  autonomySlot: { marginLeft: metrics.autonomyGap },
  inputCollapsed: { position: 'absolute', left: horizonLayout.glass.controlSize + metrics.controlGap, right: metrics.inputTrailing, bottom: 0 },
  inputExpanded: { paddingHorizontal: metrics.expandedInputInset },
  placeholderExpanded: { left: metrics.inputPaddingHorizontal + metrics.expandedInputInset },
  errorSlot: { position: 'absolute', left: metrics.errorInsetLeft, right: 0, bottom: metrics.errorBottom, marginBottom: metrics.errorGap },
  errorBesideHistory: { right: metrics.framePadding + horizonLayout.glass.controlSize + horizonLayout.kaelCompanion.historyDockGap },
  error: { color: colors.noticeText, fontSize: metrics.errorSize, lineHeight: metrics.errorLineHeight, textAlign: 'right' },
  input: { alignSelf: 'stretch', minWidth: 0, minHeight: metrics.inputMinHeight, maxHeight: metrics.inputMaxHeight, fontSize: metrics.inputFontSize, lineHeight: metrics.inputLineHeight, paddingHorizontal: metrics.inputPaddingHorizontal, paddingVertical: metrics.inputPaddingVertical, color: colors.inputText, textAlignVertical: 'top', outlineWidth: 0, outlineColor: 'transparent' },
  inputSlot: { minWidth: 0, justifyContent: 'flex-end' },
  emptyInput: { height: metrics.inputMinHeight },
  placeholder: { position: 'absolute', includeFontPadding: false, left: metrics.inputPaddingHorizontal, right: metrics.inputPaddingHorizontal, bottom: metrics.inputPaddingVertical, fontSize: metrics.inputFontSize, lineHeight: metrics.inputLineHeight, color: colors.placeholder },
  voiceLayer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, flexDirection: 'row' },
  sendFill: { position: 'absolute', top: metrics.sendInset, right: metrics.sendInset, bottom: metrics.sendInset, left: metrics.sendInset, borderRadius: metrics.sendRadius, backgroundColor: colors.activeSendSurface },
  sendGlyph: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  focusRing: { position: 'absolute', top: -metrics.frameBorderWidth, right: -metrics.frameBorderWidth, bottom: -metrics.frameBorderWidth, left: -metrics.frameBorderWidth, borderRadius: metrics.frameRadius, borderWidth: metrics.frameBorderWidth, borderColor: colors.focusedBorder },
});
