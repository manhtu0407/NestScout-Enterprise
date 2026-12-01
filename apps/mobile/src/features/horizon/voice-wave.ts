import type { Animated } from 'react-native';

import { horizonLayout } from '@/theme/layout';

const metrics = horizonLayout.chatComposer;

export const voiceBarPitch = metrics.voiceBarWidth + metrics.voiceBarGap;

export type VoiceMeter = {
  hear: (level: number) => void;
  read: () => number;
  subscribe: (listener: () => void) => () => void;
};

export function createVoiceMeter(): VoiceMeter {
  let level = 0;
  let heardAt = 0;
  const listeners = new Set<() => void>();
  return {
    hear(next) {
      level = next > 0 ? Math.min(1, next) : 0;
      if (level > 0) heardAt = Date.now();
      for (const listener of listeners) listener();
    },
    read: () => (level > 0 && Date.now() - heardAt < metrics.voiceActivityHold ? level : 0),
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export function voiceBarCountFor(width: number): number {
  return width > 0 ? Math.ceil(width / voiceBarPitch) + 2 : 0;
}

export function voiceBarEdgeOpacity(index: number, count: number): number {
  const fromEdge = Math.min(index, count - 1 - index);
  return Math.min(1, metrics.voiceBarFadeFloor + (1 - metrics.voiceBarFadeFloor) * fromEdge / metrics.voiceBarFadeBars);
}

type WaveParts = { meter: VoiceMeter; bars: readonly Animated.Value[]; shift: Animated.Value; travel: boolean };

export function runVoiceWave({ meter, bars, shift, travel }: WaveParts): () => void {
  const samples = bars.map(() => 0);
  const still = bars.map((_, index) => metrics.voiceBarStillEdge + (1 - metrics.voiceBarStillEdge) * Math.sin(Math.PI * (index + 0.5) / bars.length));
  let shown = 0;
  let frame: number | null = null;
  let tickedAt = 0;

  const advance = () => {
    const heard = meter.read();
    shown += (heard - shown) * (heard > shown ? metrics.voiceAttackStep : metrics.voiceReleaseStep);
    if (heard === 0 && shown < metrics.voiceSettleBelow) shown = 0;
    if (travel) {
      samples.shift();
      samples.push(shown);
    } else {
      still.forEach((share, index) => { samples[index] = shown * share; });
    }
    bars.forEach((bar, index) => bar.setValue(metrics.voiceBarRest + (samples[index] ?? 0) * (1 - metrics.voiceBarRest)));
  };

  const step = () => {
    const now = Date.now();
    const late = now - tickedAt;
    if (late >= metrics.voiceBarTick) {
      tickedAt = late >= metrics.voiceBarTick * 2 ? now : tickedAt + metrics.voiceBarTick;
      advance();
      if (meter.read() === 0 && samples.every(sample => sample === 0)) {
        frame = null;
        shift.setValue(0);
        return;
      }
    }
    if (travel) shift.setValue(voiceBarPitch * (1 - Math.min(1, (now - tickedAt) / metrics.voiceBarTick)));
    frame = requestAnimationFrame(step);
  };

  const wake = () => {
    if (frame !== null || bars.length === 0 || meter.read() === 0) return;
    tickedAt = 0;
    frame = requestAnimationFrame(step);
  };

  shift.setValue(0);
  const leave = meter.subscribe(wake);
  wake();
  return () => {
    leave();
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
}
