import type { ExpoWebGLRenderingContext } from 'expo-gl';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform, StyleSheet } from 'react-native';

import type { KaelStateName } from './kael-3d-acts';
import { loadKaelKit } from './kael-3d-kit';
import type { KaelKit } from './kael-3d-kit';
import type { KaelScene } from './kael-3d-scene';
import type { KaelMoment } from './kael-live-state';

type Props = {
  seated: boolean;
  state: KaelStateName;
  moment: KaelMoment | null;
  active: boolean;
  reduceMotion: boolean;
  onReady: (ready: boolean) => void;
  onFail: () => void;
};

const isInFront = () => AppState.currentState === 'active';
const watchFront = (notify: () => void) => {
  const subscription = AppState.addEventListener('change', notify);
  return () => subscription.remove();
};

export function Kael3dView({ seated, state, moment, active, reduceMotion, onReady, onFail }: Props) {
  const [kit, setKit] = useState<KaelKit | null>(null);
  const [surfaced, setSurfaced] = useState(false);
  const awake = useSyncExternalStore(watchFront, isInFront);
  const scene = useRef<KaelScene | null>(null);
  const opening = useRef(0);
  const running = active && awake;
  const latest = useRef({ state, running, onReady, onFail });
  useLayoutEffect(() => { latest.current = { state, running, onReady, onFail }; });

  useEffect(() => {
    let mounted = true;
    loadKaelKit().then(loaded => { if (mounted) setKit(loaded); }, () => { if (mounted) latest.current.onFail(); });
    return () => { mounted = false; };
  }, []);

  const close = useCallback(() => {
    opening.current += 1;
    scene.current?.dispose();
    scene.current = null;
  }, []);
  useEffect(() => close, [close]);

  useEffect(() => { scene.current?.hold(state); }, [state]);
  useEffect(() => { if (moment !== null) scene.current?.play(moment.state); }, [moment]);
  useEffect(() => { scene.current?.setActive(running); }, [running]);

  const wanted = kit !== null && seated;
  if (surfaced !== wanted && (awake || !wanted)) setSurfaced(wanted);
  if (!wanted || !surfaced) return null;
  const start = async (gl: ExpoWebGLRenderingContext) => {
    close();
    const turn = opening.current;
    try {
      const opened = await kit.open(gl, { reduceMotion, onFail: () => { if (turn === opening.current) latest.current.onFail(); } });
      if (turn !== opening.current) {
        opened.dispose();
        return;
      }
      scene.current = opened;
      opened.hold(latest.current.state);
      if (latest.current.state === 'idle') opened.play('hello');
      opened.setActive(latest.current.running);
      latest.current.onReady(true);
    } catch {
      if (turn === opening.current) latest.current.onFail();
    }
  };
  const lost = Platform.OS === 'web' ? { onContextLost: () => { close(); latest.current.onReady(false); } } : null;
  return <kit.View key={String(reduceMotion)} style={StyleSheet.absoluteFill} onContextCreate={gl => { void start(gl); }} {...lost}/>;
}
