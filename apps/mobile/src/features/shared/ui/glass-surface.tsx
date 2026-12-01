import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import type { LayoutChangeEvent, ViewProps, ViewStyle } from 'react-native';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { useGlassAccessibility } from './glass-interaction';
import { GlassSheen } from './glass-sheen';

const metrics = horizonLayout.glass;
const colors = horizonColors.liquid;

export type GlassVariant = 'control' | 'sheet';

export type GlassTone = 'neutral' | 'accent' | 'light';

type Props = ViewProps & { variant: GlassVariant; radius: number; interactive?: boolean; tone?: GlassTone };

export function nativeGlassAvailable(): boolean {
  return isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
}

function backdropStyle(variant: GlassVariant): ViewStyle | undefined {
  if (Platform.OS !== 'web') return undefined;
  const backdropFilter = metrics.backdrop[variant];
  return { backdropFilter, WebkitBackdropFilter: backdropFilter } as ViewStyle;
}

export function GlassSurface({ variant, radius, interactive = false, tone = 'neutral', children, style, onLayout, ...rest }: Props) {
  const { reduceTransparency, increaseContrast } = useGlassAccessibility();
  const opaque = reduceTransparency || increaseContrast;
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const shape = { borderRadius: radius, borderCurve: 'continuous' } as const;
  const accent = tone === 'accent';
  if (!opaque && nativeGlassAvailable()) {
    return <GlassView {...rest} glassEffectStyle="regular" colorScheme="auto" isInteractive={interactive} tintColor={colors.tint[tone]} onLayout={onLayout} style={[styles.surface, shape, style]}>{children}</GlassView>;
  }
  const handleLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize(previous => previous?.width === width && previous.height === height ? previous : { width, height });
    onLayout?.(event);
  };
  const material = opaque ? accent ? styles.accentSolid : styles.solid : variant === 'sheet' ? styles.sheet : accent ? styles.accent : tone === 'light' ? styles.light : styles.control;
  return <View {...rest} onLayout={handleLayout} style={[styles.surface, shape, material, !opaque && backdropStyle(variant), increaseContrast && styles.contrastEdge, style]}>
    {!opaque && size && <GlassSheen width={size.width} height={size.height} radius={radius}/>}
    {children}
  </View>;
}

const styles = StyleSheet.create({
  surface: { overflow: 'hidden' },
  control: { backgroundColor: colors.controlFill, boxShadow: colors.controlShadow },
  sheet: { backgroundColor: colors.sheetFill, boxShadow: colors.sheetShadow },
  accent: { backgroundColor: colors.accentFill, boxShadow: colors.accentShadow },
  light: { backgroundColor: colors.lightFill, boxShadow: colors.lightShadow },
  accentSolid: { backgroundColor: colors.accentSolid },
  solid: { backgroundColor: colors.solidFill, borderWidth: metrics.rimWidth, borderColor: colors.solidBorder },
  contrastEdge: { borderWidth: metrics.rimWidth, borderColor: colors.contrastBorder },
});
