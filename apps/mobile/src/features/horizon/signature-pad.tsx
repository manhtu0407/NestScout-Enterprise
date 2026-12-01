import { useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { canStartStroke, extendStroke, inkPath, padPoint, signaturePadUnits, startStroke, type Strokes } from './signature-strokes';

const metrics = horizonLayout.signatureSheet;
const colors = horizonColors.signatureSheet;
const webDrawing = Platform.OS === 'web' ? ({ touchAction: 'none', userSelect: 'none', cursor: 'crosshair' } as object) : null;

type Props = { strokes: Strokes; disabled: boolean; onChange: (update: (current: Strokes) => Strokes) => void };

export function SignaturePad({ strokes, disabled, onChange }: Props) {
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 0, height: metrics.padHeight });
  const drawing = useRef(false);
  const viewHeight = size.width > 0 ? Math.round((size.height * signaturePadUnits) / size.width) : signaturePadUnits;
  const point = (event: GestureResponderEvent) => padPoint(event.nativeEvent.locationX, event.nativeEvent.locationY, size.width);
  const begin = (event: GestureResponderEvent) => {
    drawing.current = size.width > 0 && canStartStroke(strokes);
    if (!drawing.current) return;
    const next = point(event);
    onChange(current => startStroke(current, next));
  };
  const move = (event: GestureResponderEvent) => {
    if (!drawing.current) return;
    const next = point(event);
    onChange(current => extendStroke(current, next));
  };
  const finish = () => { drawing.current = false; };

  return (
    <View
      accessible
      accessibilityLabel="Vùng ký tên"
      accessibilityHint="Dùng ngón tay vẽ chữ ký"
      onLayout={event => setSize({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}
      onStartShouldSetResponder={() => !disabled}
      onMoveShouldSetResponder={() => !disabled}
      onResponderTerminationRequest={() => false}
      onResponderGrant={begin}
      onResponderMove={move}
      onResponderRelease={finish}
      onResponderTerminate={finish}
      style={[styles.pad, webDrawing]}
    >
      <View pointerEvents="none" style={styles.layer}>
        <View style={styles.baseline} />
        {strokes.length === 0 ? <Text style={styles.placeholder}>Ký tại đây</Text> : null}
        <Svg width="100%" height="100%" viewBox={`0 0 ${signaturePadUnits} ${viewHeight}`}>
          {strokes.map((stroke, index) => (
            <Path key={index} d={inkPath(stroke)} fill="none" stroke={colors.ink} strokeWidth={metrics.inkWidth * (signaturePadUnits / (size.width || signaturePadUnits))} strokeLinecap="round" strokeLinejoin="round" />
          ))}
        </Svg>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { height: metrics.padHeight, borderRadius: metrics.padRadius, borderWidth: metrics.padBorder, borderStyle: 'dashed', borderColor: colors.padBorder, backgroundColor: colors.padFill, overflow: 'hidden' },
  layer: { flex: 1 },
  baseline: { position: 'absolute', left: metrics.baselineInset, right: metrics.baselineInset, bottom: metrics.baselineBottom, height: metrics.baselineHeight, backgroundColor: colors.baseline },
  placeholder: { position: 'absolute', left: metrics.baselineInset, right: metrics.baselineInset, bottom: metrics.placeholderBottom, textAlign: 'center', color: colors.placeholder, fontSize: metrics.placeholderSize },
});
