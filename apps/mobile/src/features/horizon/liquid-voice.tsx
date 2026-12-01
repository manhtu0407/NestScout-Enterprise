import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, View } from 'react-native';

import { Icon, useGlassAccessibility } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { startVoiceInput, voiceFailureNotice, type VoiceSession } from './voice-input';

const metrics = horizonLayout.chatComposer;
const colors = horizonColors.chatComposer;
const middle = (metrics.voiceBarCount - 1) / 2;
const envelopes = Array.from({ length: metrics.voiceBarCount }, (_, index) => 1 - Math.abs(index - middle) * metrics.voiceBarFalloff);

type VoicePhase = 'idle' | 'requesting' | 'listening' | 'finishing';

export function useVoiceMeter(reduceMotion: boolean) {
  const [amplitude] = useState(() => new Animated.Value(0));
  const shown = useRef(0);
  const quietTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopWaiting = useCallback(() => {
    if (quietTimer.current !== null) clearTimeout(quietTimer.current);
    quietTimer.current = null;
  }, []);
  const move = useCallback((level: number) => {
    if (level === shown.current) return;
    const duration = level > shown.current ? metrics.voiceAttack : metrics.voiceRelease;
    shown.current = level;
    if (reduceMotion) { amplitude.setValue(level); return; }
    Animated.timing(amplitude, { toValue: level, duration, easing: Easing.out(Easing.ease), useNativeDriver: true }).start();
  }, [amplitude, reduceMotion]);
  const hear = useCallback((level: number) => {
    stopWaiting();
    move(level);
    if (level > 0) quietTimer.current = setTimeout(() => { quietTimer.current = null; move(0); }, metrics.voiceActivityHold);
  }, [move, stopWaiting]);
  useEffect(() => stopWaiting, [stopWaiting]);
  return { amplitude, hear };
}

export function useLiquidVoice(onTranscript: (text: string) => void, onNotice: (text: string) => void) {
  const { reduceMotion } = useGlassAccessibility();
  const { amplitude, hear } = useVoiceMeter(reduceMotion);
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

  return { recording: phase !== 'idle', finishing: phase === 'finishing', amplitude, start, cancel, finish };
}

function Waveform({ amplitude }: { amplitude: Animated.Value }) {
  const { reduceMotion } = useGlassAccessibility();
  const [bars] = useState(() => envelopes.map(envelope => new Animated.Value(reduceMotion ? envelope : metrics.voiceBarRest)));

  useEffect(() => {
    if (reduceMotion) {
      bars.forEach((bar, index) => bar.setValue(envelopes[index] ?? 1));
      return undefined;
    }
    const loops = bars.map((bar, index) => Animated.loop(Animated.sequence([
      Animated.delay(index * metrics.voiceBarStagger),
      Animated.timing(bar, { toValue: envelopes[index] ?? 1, duration: metrics.voiceBarDuration, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.timing(bar, { toValue: (envelopes[index] ?? 1) * metrics.voiceBarSwing, duration: metrics.voiceBarDuration, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    ])));
    const running = Animated.parallel(loops);
    running.start();
    return () => running.stop();
  }, [bars, reduceMotion]);

  const rest = metrics.voiceBarRest;
  const scales = useMemo(() => bars.map(bar => Animated.add(rest, Animated.multiply(amplitude, Animated.subtract(bar, rest)))), [amplitude, bars, rest]);

  return (
    <View pointerEvents="none" style={styles.wave}>
      {scales.map((scaleY, index) => <Animated.View key={index} testID="voice-bar" style={[styles.bar, { transform: [{ scaleY }] }]} />)}
    </View>
  );
}

type CapsuleProps = { amplitude: Animated.Value; onCancel: () => void; onSend: () => void };

export function LiquidVoiceCapsule({ amplitude, onCancel, onSend }: CapsuleProps) {
  const { reduceMotion } = useGlassAccessibility();
  const [progress] = useState(() => new Animated.Value(reduceMotion ? 1 : 0));

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(1);
      return undefined;
    }
    const animation = Animated.spring(progress, { toValue: 1, ...metrics.voiceSpring, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [progress, reduceMotion]);

  const scaleX = progress.interpolate({ inputRange: [0, 1], outputRange: [metrics.voiceEnterFrom, 1] });

  return (
    <Animated.View accessibilityLiveRegion="polite" style={[styles.capsule, { opacity: progress, transform: [{ scaleX }] }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Hủy ghi âm" hitSlop={metrics.voiceActionHitSlop} onPress={onCancel} style={[styles.action, styles.cancel]}>
        <Icon name="close" size={metrics.voiceActionIconSize} strokeWidth={metrics.voiceActionStroke} color={colors.voiceCancelIcon} />
      </Pressable>
      <View accessible accessibilityLabel="Đang nghe" style={styles.waveSlot}>
        <Waveform amplitude={amplitude} />
      </View>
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
  waveSlot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  wave: { height: metrics.voiceBarHeight, flexDirection: 'row', alignItems: 'center', gap: metrics.voiceBarGap },
  bar: { width: metrics.voiceBarWidth, height: metrics.voiceBarHeight, borderRadius: metrics.voiceBarRadius, backgroundColor: colors.voiceBar },
});
