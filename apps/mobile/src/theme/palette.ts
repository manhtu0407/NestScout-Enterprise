import { DynamicColorIOS, Platform, type ColorValue } from 'react-native';

import { usePreferences } from '@/lib/preferences-provider';
import { parseLaunchAppearance, webLaunchAppearanceKey, type ResolvedAppearance } from '@/lib/preferences';
import { mint, mintText, red, redText, green, blue, horizonDark, horizonLight } from './horizon-colors';
import type { Variant } from './horizon-colors';

export { horizonDark, horizonLight } from './horizon-colors';

export type Palette = Readonly<{
  background: string;
  surface: string;
  text: string;
  mutedText: string;
  border: string;
  accent: string;
  onAccent: string;
  danger: string;
  success: string;
  warning: string;
  shadow: string;
  brandPrimary: string;
  brandSecondary: string;
}>;

const light: Palette = {
  background: '#f5fbf9', surface: '#ffffff', text: '#253436', mutedText: '#465e5d',
  border: '#687d7a', accent: '#145c57', onAccent: '#ffffff', danger: '#b00020',
  success: '#176b43', warning: '#795200', shadow: '#000000', brandPrimary: '#a5e6d8', brandSecondary: '#8fe3d4',
};

const dark: Palette = {
  background: '#000000', surface: '#1c1c1e', text: '#ffffff', mutedText: '#98989f',
  border: '#8e8e93', accent: '#a5e6d8', onAccent: '#253436', danger: '#ff8f96',
  success: '#8bd7aa', warning: '#f2c86b', shadow: '#000000', brandPrimary: '#a5e6d8', brandSecondary: '#8fe3d4',
};

export function paletteForAppearance(appearance: 'light' | 'dark' | null | undefined): Palette {
  return appearance === 'dark' ? dark : light;
}

export function usePalette(): Palette {
  return paletteForAppearance(usePreferences().resolvedAppearance);
}

type Contrast = 'standard' | 'increased';
type Dynamic<T> = T extends `#${string}` | `rgb${string}` | 'transparent' ? ColorValue : T extends string ? string : T extends number ? number : T extends readonly (infer Item)[] ? readonly Dynamic<Item>[] : T extends object ? { readonly [K in keyof T]: Dynamic<T[K]> } : T;

const colorLiteral = /^(#|rgba?\(|transparent$)/;
const launchAppearance: ResolvedAppearance = Platform.OS === 'web' && typeof window !== 'undefined' ? parseLaunchAppearance(window.localStorage.getItem(webLaunchAppearanceKey)) : 'light';

const darkAccentContrast: Readonly<Record<string, string>> = {
  [red]: redText, [redText]: '#FF8A8D', [green]: '#4AD968', '#FF9230': '#FFA056', '#FFD600': '#FEDF43',
  '#6D7CFF': '#A7AAFF', [mint]: mintText, [mintText]: '#8AEADC', [blue]: '#8AAEFF', '#5CB8FF': '#8ACBFF',
};
const translucent = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/;
const opaqueHex = /^#([0-9a-f]{6})$/i;

function isNeutral(channels: readonly number[]): boolean {
  return Math.max(...channels) - Math.min(...channels) <= 24;
}

function relativeLuminance(channels: readonly number[]): number {
  const [r = 0, g = 0, b = 0] = channels.map(channel => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function heighten(color: string, appearance: ResolvedAppearance): string {
  const accent = appearance === 'dark' ? darkAccentContrast[color.toUpperCase()] : undefined;
  if (accent) return accent;
  const overlay = translucent.exec(color);
  if (overlay) {
    const channels = [Number(overlay[1]), Number(overlay[2]), Number(overlay[3])];
    const alpha = Number(overlay[4]);
    if (!isNeutral(channels) || alpha === 0) return color;
    return `rgba(${channels.join(',')},${Math.min(1, Math.round(alpha * 130) / 100)})`;
  }
  const hex = opaqueHex.exec(color);
  if (appearance === 'light' && hex) {
    const value = Number.parseInt(hex[1] ?? '000000', 16);
    const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
    const luminance = relativeLuminance(channels);
    if (!isNeutral(channels) || luminance < 0.02 || luminance > 0.45) return color;
    return `#${channels.map(channel => Math.round(channel * 0.75).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  }
  return color;
}

function contrastVariant<T>(value: T, appearance: ResolvedAppearance): T {
  if (typeof value === 'string') return (colorLiteral.test(value) ? heighten(value, appearance) : value) as T;
  if (Array.isArray(value)) return value.map(item => contrastVariant(item, appearance)) as T;
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, contrastVariant(item, appearance)])) as T;
  return value;
}

const horizonLightContrast = contrastVariant(horizonLight, 'light');
const horizonDarkContrast = contrastVariant(horizonDark, 'dark');

function adapt(lightValue: unknown, darkValue: unknown, lightContrast: unknown, darkContrast: unknown): unknown {
  if (typeof lightValue === 'string' && typeof darkValue === 'string') {
    const highContrastLight = typeof lightContrast === 'string' && lightContrast !== lightValue ? lightContrast : undefined;
    const highContrastDark = typeof darkContrast === 'string' && darkContrast !== darkValue ? darkContrast : undefined;
    const varies = lightValue !== darkValue || highContrastLight !== undefined || highContrastDark !== undefined;
    if (Platform.OS === 'ios' && varies && colorLiteral.test(lightValue)) {
      return DynamicColorIOS({ light: lightValue, dark: darkValue, ...(highContrastLight ? { highContrastLight } : {}), ...(highContrastDark ? { highContrastDark } : {}) });
    }
    return launchAppearance === 'dark' ? darkValue : lightValue;
  }
  const at = (source: unknown, key: string | number): unknown => (source !== null && typeof source === 'object' ? (source as Record<string | number, unknown>)[key] : undefined);
  if (Array.isArray(lightValue) && Array.isArray(darkValue)) return lightValue.map((item, index) => adapt(item, darkValue[index], at(lightContrast, index), at(darkContrast, index)));
  if (lightValue !== null && typeof lightValue === 'object' && darkValue !== null && typeof darkValue === 'object') {
    return Object.fromEntries(Object.entries(lightValue).map(([key, value]) => [key, adapt(value, at(darkValue, key), at(lightContrast, key), at(darkContrast, key))]));
  }
  return lightValue;
}

export const horizonColors = adapt(horizonLight, horizonDark, horizonLightContrast, horizonDarkContrast) as Dynamic<typeof horizonLight>;

export function horizonPalette(appearance: ResolvedAppearance, contrast: Contrast = 'standard'): Variant<typeof horizonLight> {
  if (appearance === 'dark') return contrast === 'increased' ? horizonDarkContrast : horizonDark;
  return contrast === 'increased' ? horizonLightContrast : horizonLight;
}

export function useHorizonPalette(): Variant<typeof horizonLight> {
  return horizonPalette(usePreferences().resolvedAppearance);
}
