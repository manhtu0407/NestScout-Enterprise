import { StyleSheet } from 'react-native';
import type { StyleProp, TextStyle } from 'react-native';
import { interStyleFor } from '@/theme/typeface';
import { writePerfResult } from './perf-report';

const styles = StyleSheet.create({
  plain: { fontSize: 16, lineHeight: 24, color: '#222' },
  bold: { fontSize: 16, fontWeight: '600', color: '#222' },
});

test('typeface interception cost per Text render (jest environment, relative only)', () => {
  const calls = 200_000;
  const inputs: StyleProp<TextStyle>[] = [styles.plain, [styles.plain, styles.bold], undefined, [styles.bold, { color: 'red' }, null]];
  const started = performance.now();
  let hits = 0;
  for (let index = 0; index < calls; index += 1) if (interStyleFor(inputs[index % inputs.length])) hits += 1;
  const microsecondsPerCall = ((performance.now() - started) * 1000) / calls;
  writePerfResult('typeface-intercept', { calls, microsecondsPerCall, hits });
  expect(hits).toBe(calls);
});
