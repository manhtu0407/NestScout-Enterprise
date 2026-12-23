import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';

import { nativeDriver } from '@/lib/native-driver';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { PressScale } from './glass-controls';
import { useGlassAccessibility } from './glass-interaction';
import { Icon } from './icon';
import { RuleLine, type RuleArtId } from './rule-art';

const metrics = horizonLayout.ruleParts;
const colors = horizonColors.supportScreens;
const marks = horizonColors.requestsScreen;
const action = horizonLayout.requestsScreen;
const tones = horizonColors.designKit;
const easeOut = Easing.bezier(0.23, 1, 0.32, 1);

export const bareDigits = (value: string) => value.replace(/\./gu, '');
export const groupDigits = (value: string) => /^\d+$/u.test(value) ? value.replace(/\B(?=(\d{3})+$)/gu, '.') : value;

export function CheckMark({ checked }: { checked: boolean }) {
  const { reduceMotion } = useGlassAccessibility();
  const [progress] = useState(() => new Animated.Value(checked ? 1 : 0));
  useEffect(() => {
    const motion = Animated.timing(progress, { toValue: checked ? 1 : 0, duration: reduceMotion ? 0 : metrics.popDuration, easing: easeOut, useNativeDriver: nativeDriver });
    motion.start();
    return () => motion.stop();
  }, [checked, progress, reduceMotion]);
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [metrics.popFrom, 1] });
  return (
    <View style={styles.box}>
      <Animated.View style={[styles.boxFill, { opacity: progress, transform: [{ scale }] }]}>
        <Icon name="check" size={metrics.boxGlyph} strokeWidth={metrics.boxStroke} color={marks.timelineDoneIcon} />
      </Animated.View>
    </View>
  );
}

type MoneyRowProps = { label: string; value: string; note?: string; strong?: boolean; tone?: 'plain' | 'good' | 'warn'; selectable?: boolean };

export function MoneyRow({ label, value, note, strong = false, tone = 'plain', selectable = false }: MoneyRowProps) {
  return (
    <View accessible accessibilityLabel={`${note ? `${label} · ${note}` : label} ${value}`} style={styles.row}>
      <View style={styles.copy}>
        <Text style={[styles.label, strong && styles.strong]}>{label}</Text>
        {note ? <Text style={styles.note}>{note}</Text> : null}
      </View>
      <Text selectable={selectable} style={[styles.value, strong && styles.strong, tone === 'good' && styles.good, tone === 'warn' && styles.warn]}>{value}</Text>
    </View>
  );
}

export function PanelRule() {
  return <View style={styles.rule} />;
}

export function RulePanel({ children }: { children: ReactNode }) {
  return <View style={styles.panel}>{children}</View>;
}

export function RuleNote({ id, title, detail }: { id: RuleArtId; title: string; detail?: string }) {
  return (
    <RuleLine id={id}>
      <Text style={styles.noteTitle}>{title}</Text>
      {detail === undefined ? null : <Text style={styles.noteDetail}>{detail}</Text>}
    </RuleLine>
  );
}

export function AmountHero({ label, value }: { label: string; value: string }) {
  return (
    <View accessible accessibilityLabel={`${label} ${value}`} style={styles.hero}>
      <Text style={styles.heroLabel}>{label}</Text>
      <Text adjustsFontSizeToFit numberOfLines={1} style={styles.heroValue}>{value}</Text>
    </View>
  );
}

type Mark = { span: number; label: string; note?: string; reached?: boolean };

export function RuleMeter({ fills, marks: labels, tone = 'good' }: { fills: readonly number[]; marks: readonly Mark[]; tone?: 'good' | 'warn' | 'bad' }) {
  const fill = tone === 'bad' ? styles.fillBad : tone === 'warn' ? styles.fillWarn : styles.fillGood;
  return (
    <View style={styles.meter}>
      <View style={styles.segments}>
        {fills.map((part, index) => {
          const share = Math.min(1, Math.max(0, part));
          return (
            <View key={index} style={styles.segment}>
              <View style={[styles.fill, fill, { flex: share }]} />
              <View style={{ flex: 1 - share }} />
            </View>
          );
        })}
      </View>
      <View style={styles.segments}>
        {labels.map(mark => (
          <View key={mark.label} style={[styles.mark, { flex: mark.span }]}>
            <Text numberOfLines={1} style={[styles.markLabel, mark.reached && styles.markReached]}>{mark.label}</Text>
            {mark.note ? <Text numberOfLines={1} style={styles.note}>{mark.note}</Text> : null}
          </View>
        ))}
      </View>
    </View>
  );
}

type ButtonProps = { label: string; onPress: () => void; busy?: boolean; blocked?: boolean; secondary?: boolean };

export function RuleButton({ label, onPress, busy = false, blocked = false, secondary = false }: ButtonProps) {
  const locked = busy || blocked;
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ busy, disabled: locked }} disabled={locked}
      onPress={onPress} style={[styles.button, secondary && styles.buttonSecondary, locked && styles.disabled]}>
      <Text style={[styles.buttonLabel, secondary && styles.buttonSecondaryLabel]}>{label}</Text>
    </PressScale>
  );
}

type PillProps = { label: string; accessibilityLabel?: string; onPress: () => void; danger?: boolean; disabled?: boolean; expanded?: boolean };

export function SmallPill({ label, accessibilityLabel = label, onPress, danger = false, disabled = false, expanded }: PillProps) {
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={expanded === undefined ? { disabled } : { disabled, expanded }}
      disabled={disabled} hitSlop={metrics.pillSlop} onPress={onPress} style={[styles.pill, disabled && styles.disabled]}>
      <Text style={[styles.pillLabel, danger && styles.pillDanger]}>{label}</Text>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  box: { width: metrics.boxSize, height: metrics.boxSize, borderRadius: metrics.boxRadius, borderWidth: metrics.boxBorder, borderColor: marks.timelinePending },
  boxFill: { position: 'absolute', top: -metrics.boxBorder, right: -metrics.boxBorder, bottom: -metrics.boxBorder, left: -metrics.boxBorder, borderRadius: metrics.boxRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: marks.timelineDone },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: metrics.gap },
  copy: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: metrics.copyGap },
  label: { color: horizonColors.muted, fontSize: metrics.labelSize, lineHeight: metrics.labelLine },
  note: { color: horizonColors.muted, fontSize: metrics.noteSize, lineHeight: metrics.noteLine },
  noteTitle: { color: horizonColors.text, fontSize: metrics.strongSize, lineHeight: metrics.strongLine, fontWeight: metrics.markWeight },
  noteDetail: { color: horizonColors.muted, fontSize: metrics.labelSize, lineHeight: metrics.labelLine },
  value: { flexShrink: 0, maxWidth: metrics.valueMaxWidth, textAlign: 'right', color: horizonColors.text, fontSize: metrics.labelSize, lineHeight: metrics.labelLine, fontWeight: metrics.valueWeight, fontVariant: ['tabular-nums'] },
  strong: { color: horizonColors.text, fontSize: metrics.strongSize, lineHeight: metrics.strongLine, fontWeight: metrics.strongWeight },
  good: { color: tones.successFg },
  warn: { color: tones.warnFg },
  panel: { gap: metrics.panelGap, padding: metrics.panelPadding, borderRadius: metrics.panelRadius, backgroundColor: marks.tileFill },
  rule: { height: metrics.hair, backgroundColor: colors.separator },
  hero: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: metrics.copyGap },
  heroLabel: { color: horizonColors.muted, fontSize: metrics.heroLabelSize, lineHeight: metrics.heroLabelLine, fontWeight: metrics.heroLabelWeight },
  heroValue: { color: horizonColors.text, fontSize: metrics.heroSize, lineHeight: metrics.heroLine, fontWeight: metrics.heroWeight, letterSpacing: metrics.heroTracking, fontVariant: ['tabular-nums'] },
  meter: { gap: metrics.meterBlockGap },
  segments: { flexDirection: 'row', gap: metrics.meterGap },
  segment: { flex: 1, flexDirection: 'row', height: metrics.meterHeight, borderRadius: metrics.meterRadius, overflow: 'hidden', backgroundColor: marks.stepTrack },
  fill: { borderRadius: metrics.meterRadius },
  fillGood: { backgroundColor: marks.stepFill },
  fillWarn: { backgroundColor: colors.ratingStar },
  fillBad: { backgroundColor: colors.danger },
  mark: { minWidth: 0, alignItems: 'flex-end' },
  markLabel: { color: horizonColors.muted, fontSize: metrics.noteSize, lineHeight: metrics.noteLine, fontWeight: metrics.markWeight },
  markReached: { color: horizonColors.text },
  pill: { minHeight: metrics.pillHeight, paddingHorizontal: metrics.pillPadding, borderRadius: metrics.pillRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.secondaryFill },
  pillLabel: { color: colors.secondaryLabel, fontSize: metrics.pillSize, fontWeight: metrics.pillWeight },
  pillDanger: { color: colors.danger },
  button: { minHeight: action.actionHeight, borderRadius: action.actionRadius, paddingHorizontal: metrics.footPadding, alignItems: 'center', justifyContent: 'center', backgroundColor: marks.actionFill },
  buttonLabel: { color: marks.actionLabel, fontSize: action.actionSize, fontWeight: action.actionWeight },
  buttonSecondary: { backgroundColor: marks.actionSecondaryFill },
  buttonSecondaryLabel: { color: marks.actionSecondaryLabel },
  disabled: { opacity: metrics.disabledOpacity },
});
