import { render, screen } from '@testing-library/react-native';
import { forwardRef, type ComponentRef } from 'react';
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewProps } from 'react-native';

import { applyInterTo, interFamilyFor, interStyleFor, typefaceAssets } from './typeface';

describe('Inter weight mapping', () => {
  it('maps every weight to its face', () => {
    const weights = [undefined, 'normal', '400', '500', '600', '700', 'bold', '800', '300'] as const;
    expect(Object.fromEntries(weights.map(weight => [String(weight), interFamilyFor(weight)]))).toEqual({
      undefined: 'Inter_400Regular',
      normal: 'Inter_400Regular',
      400: 'Inter_400Regular',
      500: 'Inter_500Medium',
      600: 'Inter_600SemiBold',
      700: 'Inter_700Bold',
      bold: 'Inter_700Bold',
      800: 'Inter_700Bold',
      300: 'Inter_400Regular',
    });
  });

  it('registers a font file for every mapped family', () => {
    for (const family of ['Inter_400Regular', 'Inter_500Medium', 'Inter_600SemiBold', 'Inter_700Bold'] as const) {
      expect(typefaceAssets[family]).toBeDefined();
    }
  });

  it('leaves text with an explicit family untouched and resets the weight so the weight-specific face is not synthesised twice', () => {
    expect(interStyleFor({ fontFamily: 'Menlo', fontSize: 12 })).toBeNull();
    expect(interStyleFor({ fontWeight: '600' })).toMatchObject({ fontFamily: 'Inter_600SemiBold', fontWeight: 'normal' });
  });
});

type ProbeProps = ViewProps & { style?: StyleProp<TextStyle> };

const Probe = forwardRef<ComponentRef<typeof View>, ProbeProps>(function Probe(props, ref) {
  return <View ref={ref} {...props} />;
});

describe('applied typeface', () => {
  beforeAll(() => { expect(applyInterTo(Probe)).toBe(true); });

  it('styles by weight keeping other style props, defaults unweighted text to the regular face and keeps the monospace timer family', async () => {
    await render(<><Probe testID="weighted" style={{ fontSize: 20, fontWeight: '700' }} /><Probe testID="plain" /><Probe testID="timer" style={{ fontFamily: 'Menlo' }} /></>);
    expect(StyleSheet.flatten(screen.getByTestId('weighted').props.style)).toMatchObject({ fontSize: 20, fontFamily: 'Inter_700Bold', fontWeight: 'normal' });
    expect(StyleSheet.flatten(screen.getByTestId('plain').props.style)).toMatchObject({ fontFamily: 'Inter_400Regular' });
    expect(StyleSheet.flatten(screen.getByTestId('timer').props.style)).toMatchObject({ fontFamily: 'Menlo' });
  });

  it('reports components that cannot be patched', () => {
    expect(applyInterTo(() => null)).toBe(false);
  });
});
