import { useId } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { horizonLayout } from '@/theme/layout';
import { useHorizonPalette } from '@/theme/palette';
import { useGlassAccessibility } from '@/features/shared';

const { ramp, blur } = horizonLayout.kaelCompanion.edgeFade;

type Props = { edge: 'top' | 'bottom'; solid: number; fade: number; testID?: string; color?: string; blurred?: boolean };

export function ScrollEdgeFade({ edge, solid, fade, testID, color, blurred = true }: Props) {
  const paletteBackground = useHorizonPalette().bg;
  const background = color ?? paletteBackground;
  const id = `edgeFade${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const height = Math.max(0, solid) + fade;
  if (height <= 0) return null;
  const solidShare = Math.max(0, solid) / height;
  const stops = ramp.map(([position, opacity]) => ({ offset: solidShare + position * (1 - solidShare), opacity }));
  const fromTop = edge === 'top';
  return <View testID={testID} pointerEvents="none" style={[styles.edge, fromTop ? styles.top : styles.bottom, { height }]}>
    {blurred && Platform.OS === 'web' && <EdgeBlur edge={edge} solidShare={solidShare}/>}
    <Svg width="100%" height={height}>
      <Defs>
        <LinearGradient id={id} x1={0} y1={fromTop ? 0 : 1} x2={0} y2={fromTop ? 1 : 0}>
          {[{ offset: 0, opacity: 1 }, ...stops].map((stop, index) => <Stop key={`${index}-${stop.offset}`} offset={stop.offset} stopColor={background} stopOpacity={stop.opacity}/>)}
        </LinearGradient>
      </Defs>
      <Rect width="100%" height={height} fill={`url(#${id})`}/>
    </Svg>
  </View>;
}

export function edgeBlurStyle(edge: Props['edge'], solidShare: number): ViewStyle {
  const filter = `blur(${blur}px)`;
  const mask = `linear-gradient(to ${edge === 'top' ? 'bottom' : 'top'}, #000 ${Math.round(solidShare * 100)}%, transparent 100%)`;
  return { backdropFilter: filter, WebkitBackdropFilter: filter, maskImage: mask, WebkitMaskImage: mask } as ViewStyle;
}

function EdgeBlur({ edge, solidShare }: { edge: Props['edge']; solidShare: number }) {
  const { reduceTransparency, increaseContrast } = useGlassAccessibility();
  if (reduceTransparency || increaseContrast) return null;
  return <View testID="edge-blur" style={[StyleSheet.absoluteFill, edgeBlurStyle(edge, solidShare)]}/>;
}

const styles = StyleSheet.create({
  edge: { position: 'absolute', left: 0, right: 0 },
  top: { top: 0 },
  bottom: { bottom: 0 },
});
