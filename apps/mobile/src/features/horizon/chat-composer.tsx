import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentRef } from 'react';
import * as Haptics from 'expo-haptics';
import { Animated, Dimensions, Easing, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { composerImageLimit, useComposerMedia, type ComposerImage } from './composer-media';
import { Icon, PressScale, useGlassAccessibility, usePressFeedback } from '@/features/shared';
import { useOnboardingTarget } from '@/features/onboarding';
import { AttachmentStrip } from './attachment-strip';
import { AutonomyPicker, useAutonomyNote } from './autonomy-picker';
import { ComposerMenu } from './composer-menu';
import type { KaelAutonomy, KaelAutonomyMode } from './kael-autonomy';
import { Presence, useRetained } from './motion-presence';
import { LiquidVoiceCapsule, useLiquidVoice } from './liquid-voice';
import { appendTranscript } from './voice-input';
import { usePopoverAnchor } from './popover-anchor';
import type { ComposerMenuAnchor, ComposerMenuItem } from './composer-menu';

export type ComposerAutonomy = { mode: KaelAutonomyMode; value: KaelAutonomy; onChange: (value: KaelAutonomy) => void; failed?: boolean; busy?: boolean };

type Props = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (images: readonly ComposerImage[]) => void;
  error?: string | null;
  onMediaChange?: () => void;
  initialImages?: readonly ComposerImage[];
  onImagesChange?: (images: readonly ComposerImage[]) => void;
  mediaExternallyManaged?: boolean;
  locked?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
  autonomy?: ComposerAutonomy;
  holdOpen?: boolean;
};

const metrics = horizonLayout.chatComposer;
const menu = horizonLayout.composerMenu;
const colors = horizonColors.chatComposer;
const modeMetrics = horizonLayout.autonomyPicker;
const modeColors = horizonColors.autonomyPicker;
const webScrollbarStyle = { outlineStyle: 'solid', outlineWidth: 0, scrollbarWidth: 'none' } as const;

export function ChatComposer({ value, onChange, onSubmit, error, onMediaChange, initialImages, onImagesChange, mediaExternallyManaged, locked = false, onFocus, onBlur, autonomy, holdOpen = false }: Props) {
  const media = useComposerMedia(initialImages, onImagesChange, mediaExternallyManaged);
  const composerTarget = useOnboardingTarget('composer');
  const autonomyTarget = useOnboardingTarget('autonomy');
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const errorText = error || media.error || voiceNotice;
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
    const reveal = Animated.spring(ready, { toValue: target, ...metrics.sendRevealSpring, useNativeDriver: true });
    reveal.start();
    return () => reveal.stop();
  }, [canSend, ready, reduceMotion]);
  const [focused, setFocused] = useState(false);
  const [focus] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const target = focused ? 1 : 0;
    if (reduceMotion) { focus.setValue(target); return undefined; }
    const fade = Animated.timing(focus, { toValue: target, duration: metrics.focusRingDuration, easing: Easing.bezier(0.23, 1, 0.32, 1), useNativeDriver: true });
    fade.start();
    return () => fade.stop();
  }, [focused, focus, reduceMotion]);
  const modeNote = useAutonomyNote(autonomy?.mode ?? 'client', autonomy?.value ?? 'ask', autonomy?.failed ?? false);
  const retainedNote = useRetained(modeNote.text);
  const controlTouched = useRef(false);
  const collapseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelCollapse = () => {
    if (collapseTimer.current === null) return;
    clearTimeout(collapseTimer.current);
    collapseTimer.current = null;
  };
  useEffect(() => () => { if (collapseTimer.current !== null) clearTimeout(collapseTimer.current); }, []);
  const enterField = () => { cancelCollapse(); controlTouched.current = false; setFocused(true); onFocus?.(); };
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
  const idleOpacity = reduceMotion ? 1 - readyLevel : ready.interpolate({ ...metrics.sendRevealFadeOut, inputRange: [...metrics.sendRevealFadeOut.inputRange], outputRange: [...metrics.sendRevealFadeOut.outputRange] });
  const readyScale = reduceMotion ? 1 : ready.interpolate({ inputRange: [0, 1], outputRange: [metrics.sendRevealScale, 1] });
  const micFeedback = usePressFeedback(reduceMotion);
  const valueRef = useRef(value);
  useEffect(() => { valueRef.current = value; });
  const voice = useLiquidVoice(text => onChange(appendTranscript(valueRef.current, text)), setVoiceNotice);
  const startVoice = () => { setVoiceNotice(null); void voice.start(); };
  useEffect(() => {
    if (!voiceNotice) return undefined;
    const timer = setTimeout(() => setVoiceNotice(null), metrics.voiceHintDuration);
    return () => clearTimeout(timer);
  }, [voiceNotice]);
  const { trigger, anchor: menuAnchor, open: openMenu, close: closeMenu } = usePopoverAnchor<ComposerMenuAnchor>(frame => frame === null ? { x: menu.fallbackX, bottom: menu.fallbackBottom } : { x: frame.x, bottom: Dimensions.get('window').height - frame.y + menu.anchorGap });
  const expanded = holdOpen || focused || value !== '' || modeNote.text !== null || menuAnchor !== null;
  const photoUnavailable = locked || media.images.length >= composerImageLimit;
  const menuItems: readonly ComposerMenuItem[] = [
    { id: 'photos', label: 'Thêm ảnh/tệp', icon: 'attach', disabled: photoUnavailable, onPress: () => { onMediaChange?.(); setTimeout(() => { void media.pick(); }, menu.pickerLaunchDelay); } },
    { id: 'camera', label: 'Chụp ảnh', icon: 'camera', disabled: photoUnavailable, onPress: () => { onMediaChange?.(); setTimeout(() => { void media.capture(); }, menu.pickerLaunchDelay); } },
  ];
  return <View>
    <Presence visible={Boolean(errorText)} style={styles.errorSlot}>
      <Text accessibilityLiveRegion="polite" style={styles.error}>{retainedError}</Text>
    </Presence>
    <Presence visible={!errorText && modeNote.text !== null} style={styles.errorSlot}>
      <View style={styles.note}>
        <Text accessibilityLiveRegion="polite" style={[styles.noteText, modeNote.failed && styles.noteFailure]}>{retainedNote}</Text>
      </View>
    </Presence>
    <View {...composerTarget} style={styles.frame}>
    <Animated.View testID="composer-focus-ring" pointerEvents="none" style={[styles.focusRing, { opacity: ringOpacity }]}/>
    <AttachmentStrip files={media.images.map((item, index) => ({ id: String(index), name: `Ảnh ${index + 1}`, kind: 'image', progress: undefined, uri: item.uri, removeLabel: `Xóa ảnh ${index + 1}` }))} onRemove={id => { media.remove(Number(id)); onMediaChange?.(); }}/>
    <View style={styles.controls}>
    <View testID="composer-input" style={[styles.inputSlot, expanded ? styles.inputExpanded : styles.inputCollapsed]}>
      <TextInput
        ref={inputRef}
        accessibilityLabel="Nhắn Kael"
        style={[styles.input, Platform.OS === 'web' && webScrollbarStyle, Platform.OS === 'web' && value !== '' && { height: inputHeight }, !value && styles.emptyInput]}
        value={value}
        editable={!locked}
        onChangeText={onChange}
        onFocus={enterField}
        onBlur={leaveField}
        placeholder="Bạn cần hỗ trợ việc gì?"
        placeholderTextColor="transparent"
        selectionColor={colors.activeSendSurface}
        cursorColor={colors.activeSendSurface}
        multiline
        maxLength={5000}
        numberOfLines={1}
        onLayout={event => {
          if (Platform.OS === 'web') setInputWidth(event.nativeEvent.layout.width);
        }}
        submitBehavior={Platform.OS === 'web' ? 'submit' : 'newline'}
        blurOnSubmit={Platform.OS === 'web'}
        scrollEnabled={Platform.OS !== 'web' || inputHeight >= metrics.inputMaxHeight}
        onSubmitEditing={() => { Keyboard.dismiss(); submit(); }}
        autoCorrect
        spellCheck={false}
      />
      {!value && <Text testID="composer-placeholder" pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden numberOfLines={1} ellipsizeMode="tail" style={[styles.placeholder, expanded && styles.placeholderExpanded]}>Bạn cần hỗ trợ việc gì?</Text>}
    </View>
    <View testID="composer-row" pointerEvents="box-none" onStartShouldSetResponderCapture={noteControlTouch} style={styles.row}>
    <View ref={trigger} collapsable={false}>
      <PressScale accessibilityRole="button" accessibilityLabel="Đính kèm" accessibilityState={{ expanded: menuAnchor !== null }} onPress={openMenu} style={styles.media}>
        <Icon name="plus" size={metrics.mediaIconSize} strokeWidth={metrics.mediaIconStroke} color={colors.mediaIcon} />
      </PressScale>
    </View>
    {menuAnchor && <ComposerMenu anchor={menuAnchor} items={menuItems} onClose={closeMenu}/>}
    {expanded && autonomy && <View {...autonomyTarget}>
      <AutonomyPicker value={autonomy.value} onChange={next => { modeNote.announce(); autonomy.onChange(next); }} disabled={locked || autonomy.busy}/>
    </View>}
    <View pointerEvents="none" style={styles.rowSpacer}/>
    <Animated.View style={{ transform: [{ scale: micFeedback.scale }] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Nói với Kael"
        accessibilityHint="Nhấn để bắt đầu nói với Kael"
        disabled={locked}
        onPress={startVoice}
        onPressIn={micFeedback.pressIn}
        onPressOut={micFeedback.pressOut}
        style={styles.media}
      >
        <Icon name="mic" size={metrics.mediaIconSize} strokeWidth={metrics.mediaIconStroke} color={colors.voiceIcon} />
      </Pressable>
    </Animated.View>
    <View style={styles.sendSlot}>
      <PressScale accessibilityRole="button" accessibilityLabel="Gửi" accessibilityState={{ disabled: !canSend }} disabled={!canSend} onPress={submit} style={styles.send}>
        <Animated.View testID="composer-send-fill" pointerEvents="none" style={[styles.sendFill, { opacity: fillOpacity, transform: [{ scale: readyScale }] }]}/>
        <Animated.View style={{ opacity: idleOpacity }}>
          <Icon name="arrowUp" color={colors.idleSendIcon} size={metrics.sendIconSize} strokeWidth={metrics.sendIconStroke} />
        </Animated.View>
        <Animated.View style={[styles.sendGlyph, { opacity: fillOpacity, transform: [{ scale: readyScale }] }]}>
          <Icon name="arrowUp" color={colors.activeSendIcon} size={metrics.sendIconSize} strokeWidth={metrics.sendIconStroke} />
        </Animated.View>
      </PressScale>
    </View>
    </View>
    {voice.recording && <View style={styles.voiceLayer}><LiquidVoiceCapsule onCancel={voice.cancel} onSend={voice.finish}/></View>}
    </View>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  frame: { minHeight: metrics.frameMinHeight, padding: metrics.framePadding, borderRadius: metrics.frameRadius, borderWidth: metrics.frameBorderWidth, borderColor: colors.surfaceBorder, backgroundColor: colors.surface, boxShadow: colors.surfaceShadow },
  controls: { gap: metrics.controlGap },
  row: { flexDirection: 'row', alignItems: 'center', gap: metrics.controlGap },
  rowSpacer: { flex: 1 },
  inputCollapsed: { position: 'absolute', left: metrics.mediaSize + metrics.controlGap, right: metrics.mediaSize + metrics.sendSlotSize + metrics.controlGap + metrics.controlGap, bottom: 0 },
  inputExpanded: { paddingHorizontal: metrics.expandedInputInset },
  placeholderExpanded: { left: metrics.inputPaddingHorizontal + metrics.expandedInputInset },
  errorSlot: { position: 'absolute', left: metrics.errorInsetLeft, right: 0, bottom: metrics.errorBottom, marginBottom: metrics.errorGap },
  error: { color: colors.noticeText, fontSize: metrics.errorSize, lineHeight: metrics.errorLineHeight, textAlign: 'right' },
  note: { alignSelf: 'flex-end', maxWidth: modeMetrics.noteMaxWidth, paddingHorizontal: modeMetrics.notePaddingHorizontal, paddingVertical: modeMetrics.notePaddingVertical, borderRadius: modeMetrics.noteRadius, borderWidth: StyleSheet.hairlineWidth, borderColor: modeColors.noteBorder, backgroundColor: modeColors.noteSurface, boxShadow: modeColors.noteShadow },
  noteText: { color: modeColors.noteText, fontSize: modeMetrics.noteSize, lineHeight: modeMetrics.noteLineHeight },
  noteFailure: { color: modeColors.failure },
  media: { height: metrics.mediaSize, width: metrics.mediaSize, borderRadius: metrics.mediaRadius, alignItems: 'center', justifyContent: 'center' },
  input: { alignSelf: 'stretch', minWidth: 0, minHeight: metrics.inputMinHeight, maxHeight: metrics.inputMaxHeight, fontSize: metrics.inputFontSize, lineHeight: metrics.inputLineHeight, paddingHorizontal: metrics.inputPaddingHorizontal, paddingVertical: metrics.inputPaddingVertical, color: colors.inputText, textAlignVertical: 'top', outlineWidth: 0, outlineColor: 'transparent' },
  inputSlot: { minWidth: 0, justifyContent: 'flex-end' },
  emptyInput: { height: metrics.inputMinHeight },
  placeholder: { position: 'absolute', left: metrics.inputPaddingHorizontal, right: metrics.inputPaddingHorizontal, bottom: metrics.inputPaddingVertical, fontSize: metrics.inputFontSize, lineHeight: metrics.inputLineHeight, color: colors.placeholder },
  voiceLayer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, flexDirection: 'row' },
  sendSlot: { height: metrics.sendSlotSize, width: metrics.sendSlotSize, alignItems: 'center', justifyContent: 'center' },
  send: { height: metrics.sendSize, width: metrics.sendSize, borderRadius: metrics.sendRadius, borderWidth: metrics.sendBorderWidth, borderColor: colors.idleSendBorder, backgroundColor: colors.idleSendSurface, alignItems: 'center', justifyContent: 'center' },
  sendFill: { position: 'absolute', top: -metrics.sendBorderWidth, right: -metrics.sendBorderWidth, bottom: -metrics.sendBorderWidth, left: -metrics.sendBorderWidth, borderRadius: metrics.sendRadius, backgroundColor: colors.activeSendSurface },
  sendGlyph: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  focusRing: { position: 'absolute', top: -metrics.frameBorderWidth, right: -metrics.frameBorderWidth, bottom: -metrics.frameBorderWidth, left: -metrics.frameBorderWidth, borderRadius: metrics.frameRadius, borderWidth: metrics.frameBorderWidth, borderColor: colors.focusedBorder },
});
