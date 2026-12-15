import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';

import { Icon, useGlassAccessibility } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { startVoiceInput, voiceFailureNotice, type VoiceSession } from './voice-input';
import { createVoiceMeter, runVoiceWave, voiceBarCountFor, voiceBarEdgeOpacity, voiceBarPitch, type VoiceMeter } from './voice-wave';

const metrics = horizonLayout.chatComposer;
const colors = horizonColors.chatComposer;

type VoicePhase = 'idle' | 'requesting' | 'listening' | 'finishing';

export function useLiquidVoice(onTranscript: (text: string) => void, onNotice: (text: string) => void) {
  const [meter] = useState(createVoiceMeter);
  const hear = meter.hear;
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const phaseRef = useRef<VoicePhase>('idle');
  const sessionRef = useRef<VoiceSession | null>(null);
  const generationRef = useRef(0);
  const callbacks = useRef({ onTranscript, onNotice });
  useEffect(() => { callbacks.current = { onTranscript, onNotice }; });
  const move = useCallback((next: VoicePhase) => { phaseRef.current = next; setPhase(next); }, []);

  useEffect(() => () => {
    generationRef.current += 1;
    sessionRef.current?.abort();
  }, []);

  const start = useCallback(async () => {
    if (phaseRef.current !== 'idle') return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    generationRef.current += 1;
    const generation = generationRef.current;
    const current = () => generationRef.current === generation;
    hear(0);
    move('requesting');
    const session = await startVoiceInput({
      onTranscript: () => undefined,
      onActivity: level => { if (current()) hear(level); },
      onEnd: transcript => {
        if (!current()) return;
        sessionRef.current = null;
        move('idle');
        callbacks.current.onTranscript(transcript);
      },
      onFailure: failure => {
        if (!current()) return;
        move('idle');
        callbacks.current.onNotice(voiceFailureNotice[failure]);
      },
    });
    if (session === null) {
      if (current()) move('idle');
      return;
    }
    if (!current()) {
      session.abort();
      return;
    }
    sessionRef.current = session;
    move('listening');
  }, [hear, move]);

  const cancel = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    generationRef.current += 1;
    sessionRef.current?.abort();
    sessionRef.current = null;
    hear(0);
    move('idle');
  }, [hear, move]);

  const finish = useCallback(() => {
    if (phaseRef.current !== 'listening') return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    hear(0);
    move('finishing');
    sessionRef.current?.stop();
  }, [hear, move]);

  return { recording: phase !== 'idle', finishing: phase === 'finishing', meter, start, cancel, finish };
}

function Waveform({ meter }: { meter: VoiceMeter }) {
  const { reduceMotion } = useGlassAccessibility();
  const [width, setWidth] = useState(0);
  const [shift] = useState(() => new Animated.Value(0));
  const count = voiceBarCountFor(width);
  const bars = useMemo(() => Array.from({ length: count }, () => new Animated.Value(metrics.voiceBarRest)), [count]);

  useEffect(() => runVoiceWave({ meter, bars, shift, travel: !reduceMotion }), [meter, bars, shift, reduceMotion]);

  return (
    <View accessible accessibilityLabel="Đang nghe" onLayout={event => setWidth(event.nativeEvent.layout.width)} style={styles.waveSlot}>
      <Animated.View testID="voice-wave" pointerEvents="none" style={[styles.wave, { width: Math.max(0, count * voiceBarPitch - metrics.voiceBarGap), transform: [{ translateX: shift }] }]}>
        {bars.map((scaleY, index) => <Animated.View key={index} testID="voice-bar" style={[styles.bar, { opacity: voiceBarEdgeOpacity(index, count), transform: [{ scaleY }] }]} />)}
      </Animated.View>
    </View>
  );
}

type CapsuleProps = { meter: VoiceMeter; onCancel: () => void; onSend: () => void };

export function LiquidVoiceCapsule({ meter, onCancel, onSend }: CapsuleProps) {
  const { reduceMotion } = useGlassAccessibility();
  const [progress] = useState(() => new Animated.Value(reduceMotion ? 1 : 0));

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(1);
      return undefined;
    }
    const animation = Animated.spring(progress, { toValue: 1, ...metrics.voiceSpring, useNativeDriver: nativeDriver });
    animation.start();
    return () => animation.stop();
  }, [progress, reduceMotion]);

  const scaleX = progress.interpolate({ inputRange: [0, 1], outputRange: [metrics.voiceEnterFrom, 1] });

  return (
    <Animated.View accessibilityLiveRegion="polite" style={[styles.capsule, { opacity: progress, transform: [{ scaleX }] }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Hủy ghi âm" hitSlop={metrics.voiceActionHitSlop} onPress={onCancel} style={[styles.action, styles.cancel]}>
        <Icon name="close" size={metrics.voiceActionIconSize} strokeWidth={metrics.voiceActionStroke} color={colors.voiceCancelIcon} />
      </Pressable>
      <Waveform meter={meter} />
      <Pressable accessibilityRole="button" accessibilityLabel="Dừng và đưa lời nói vào ô nhập" hitSlop={metrics.voiceActionHitSlop} onPress={onSend} style={[styles.action, styles.send]}>
        <Icon name="arrowUp" size={metrics.voiceActionIconSize} strokeWidth={metrics.voiceActionStroke} color={colors.voiceSendIcon} />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  capsule: { flex: 1, minHeight: metrics.inputMinHeight, flexDirection: 'row', alignItems: 'center', gap: metrics.voiceGap, padding: metrics.voicePadding, borderRadius: metrics.voiceRadius, backgroundColor: colors.voiceSurface, transformOrigin: 'right center' },
  action: { width: metrics.voiceActionSize, height: metrics.voiceActionSize, borderRadius: metrics.voiceActionRadius, alignItems: 'center', justifyContent: 'center' },
  cancel: { backgroundColor: colors.voiceCancelFill },
  send: { backgroundColor: colors.voiceSendFill },
  waveSlot: { flex: 1, height: metrics.voiceBarHeight, overflow: 'hidden' },
  wave: { alignSelf: 'flex-end', height: metrics.voiceBarHeight, flexDirection: 'row', alignItems: 'center', gap: metrics.voiceBarGap },
  bar: { width: metrics.voiceBarWidth, height: metrics.voiceBarHeight, borderRadius: metrics.voiceBarRadius, backgroundColor: colors.voiceBar },
});
