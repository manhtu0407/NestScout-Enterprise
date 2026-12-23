import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { toQR } from 'toqr';

export function SyntheticFinanceCode({ payload, label = 'Mã QR thử nghiệm' }: { payload: string; label?: string }) {
  const cells = toQR(payload);
  const width = Math.sqrt(cells.length);
  const ink = Array.from(cells, (set, index) => set ? 'M' + (index % width) + ' ' + Math.floor(index / width) + 'h1v1h-1z' : '').join('');
  return <View accessible accessibilityRole="image" accessibilityLabel={label}><Svg width={168} height={168}
    viewBox={`-4 -4 ${width + 8} ${width + 8}`}>
    <Rect x={-4} y={-4} width={width + 8} height={width + 8} fill="#fff" />
    <Path d={ink} fill="#000" />
  </Svg></View>;
}
