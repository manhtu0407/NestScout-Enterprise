import { StyleSheet, Text, View } from 'react-native';

import { Icon, PressScale } from '@/features/shared';
import type { Language } from '@/lib/preferences';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { guideChrome, stepCopy, stepStatus, type GuideActionKind, type GuideCapabilities, type GuideDefinition } from './onboarding-guides';

const metrics = horizonLayout.onboarding;
const guideMetrics = horizonLayout.onboardingGuide;
const colors = horizonColors.onboarding;
const guideColors = horizonColors.onboardingGuide;

type Props = {
  guide: GuideDefinition;
  language: Language;
  index: number;
  closeLabel: 'later' | 'close';
  modal: boolean;
  actionsEnabled: boolean;
  capabilities: GuideCapabilities;
  targetNote?: string | null | undefined;
  onIndex: (index: number) => void;
  onAction: (kind: GuideActionKind) => void;
  onFinish: () => void;
  onDismiss: () => void;
};

export function GuideCard({ guide, language, index, closeLabel, modal, actionsEnabled, capabilities, targetNote = null, onIndex, onAction, onFinish, onDismiss }: Props) {
  const chrome = guideChrome(language);
  const total = guide.steps.length;
  const current = guide.steps[Math.max(0, Math.min(index, total - 1))];
  if (current === undefined) return null;
  const position = guide.steps.indexOf(current);
  const copy = stepCopy(current, language, capabilities);
  const action = actionsEnabled ? current.action : undefined;
  const upcoming = stepStatus(current, capabilities) === 'upcoming';
  const last = position === total - 1;
  const title = guide.title[language];
  const dismissLabel = closeLabel === 'later' ? chrome.later : chrome.close;
  return <View
    {...(modal ? { role: 'dialog' as const, 'aria-modal': true, accessibilityViewIsModal: true } : {})}
    accessibilityLabel={chrome.dialog(title)}
    testID="guide-card"
    style={styles.card}
  >
    <View style={styles.header}>
      <View accessible accessibilityLabel={`${title}, ${chrome.stepOf(position + 1, total)}`} style={styles.dots}>
        {guide.steps.map((step, dot) => <View key={step.id} style={[styles.dot, dot === position && styles.dotActive]}/>)}
      </View>
      <PressScale accessibilityRole="button" accessibilityLabel={dismissLabel} hitSlop={metrics.hitSlop} onPress={onDismiss} style={styles.dismiss}>
        <Text style={styles.dismissLabel}>{dismissLabel}</Text>
      </PressScale>
    </View>
    <View accessibilityLiveRegion="polite" style={styles.head}>
      <View style={[styles.tile, upcoming && styles.tileUpcoming]}>
        {upcoming ? <Icon name={current.icon} size={guideMetrics.tileIconSize} color={guideColors.tileIconUpcoming} strokeWidth={guideMetrics.tileIconStroke}/> : <Icon name={current.icon} size={guideMetrics.tileIconSize} color={guideColors.tileIcon} strokeWidth={guideMetrics.tileIconStroke}/>}
      </View>
      <View style={styles.headCopy}>
        {upcoming && <View style={styles.badge}><Text style={styles.badgeLabel}>{chrome.upcoming}</Text></View>}
        <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
      </View>
    </View>
    <Text style={styles.body}>{copy.body}</Text>
    {copy.note !== undefined && <View style={styles.note}><Text style={styles.noteText}>{copy.note}</Text></View>}
    {targetNote !== null && <View testID="guide-target-note" accessibilityLiveRegion="polite" style={styles.note}><Text style={styles.noteText}>{targetNote}</Text></View>}
    {action !== undefined && <PressScale accessibilityRole="button" accessibilityLabel={action.label[language]} onPress={() => onAction(action.kind)} style={styles.link}>
      <Text style={styles.linkLabel}>{action.label[language]}</Text>
    </PressScale>}
    <View style={styles.actions}>
      {position > 0 && <PressScale accessibilityRole="button" accessibilityLabel={chrome.back} onPress={() => onIndex(position - 1)} style={[styles.button, styles.ghost]}>
        <Text style={[styles.buttonLabel, styles.ghostLabel]}>{chrome.back}</Text>
      </PressScale>}
      <PressScale accessibilityRole="button" accessibilityLabel={last ? chrome.done : chrome.next} onPress={() => (last ? onFinish() : onIndex(position + 1))} style={[styles.button, styles.primary]} wrapperStyle={styles.primaryWrapper}>
        <Text style={[styles.buttonLabel, styles.primaryLabel]}>{last ? chrome.done : chrome.next}</Text>
      </PressScale>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  card: { padding: metrics.cardPadding, gap: metrics.cardGap, borderRadius: metrics.cardRadius, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.cardBorder, backgroundColor: colors.cardSurface, boxShadow: colors.cardShadow },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dots: { flexDirection: 'row', alignItems: 'center', gap: metrics.dotGap },
  dot: { width: metrics.dotSize, height: metrics.dotSize, borderRadius: metrics.dotRadius, backgroundColor: colors.dot },
  dotActive: { width: metrics.dotActive, backgroundColor: colors.dotActive },
  dismiss: { minHeight: metrics.skipHit, justifyContent: 'center', marginVertical: -metrics.skipOffset },
  dismissLabel: { color: colors.skip, fontSize: metrics.skipSize, fontWeight: metrics.skipWeight },
  head: { flexDirection: 'row', alignItems: 'center', gap: guideMetrics.headGap },
  headCopy: { flex: 1, gap: metrics.copyGap },
  tile: { width: guideMetrics.tileSize, height: guideMetrics.tileSize, borderRadius: guideMetrics.tileRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: guideColors.tileFill },
  tileUpcoming: { backgroundColor: guideColors.tileFillUpcoming },
  badge: { alignSelf: 'flex-start', height: guideMetrics.badgeHeight, paddingHorizontal: guideMetrics.badgePaddingHorizontal, borderRadius: guideMetrics.badgeRadius, justifyContent: 'center', backgroundColor: guideColors.badgeFill },
  badgeLabel: { color: guideColors.badgeText, fontSize: guideMetrics.badgeSize, fontWeight: guideMetrics.badgeWeight, letterSpacing: guideMetrics.badgeTracking },
  title: { color: colors.title, fontSize: metrics.titleSize, lineHeight: metrics.titleLineHeight, fontWeight: metrics.titleWeight, letterSpacing: metrics.titleTracking },
  body: { color: colors.body, fontSize: metrics.bodySize, lineHeight: metrics.bodyLineHeight },
  note: { padding: metrics.notePadding, borderRadius: metrics.noteRadius, backgroundColor: colors.noteSurface },
  noteText: { color: colors.noteText, fontSize: metrics.noteSize, lineHeight: metrics.noteLineHeight },
  link: { alignSelf: 'flex-start', minHeight: metrics.linkHeight, paddingHorizontal: metrics.backPadding, borderRadius: metrics.linkRadius, backgroundColor: colors.ghostFill, justifyContent: 'center' },
  linkLabel: { color: colors.link, fontSize: metrics.linkSize, fontWeight: metrics.linkWeight },
  actions: { flexDirection: 'row', gap: metrics.actionGap, marginTop: metrics.actionTop },
  primaryWrapper: { flex: 1 },
  button: { minHeight: metrics.buttonHeight, paddingHorizontal: metrics.backPadding, borderRadius: metrics.buttonRadius, alignItems: 'center', justifyContent: 'center' },
  buttonLabel: { fontSize: metrics.buttonSize, fontWeight: metrics.buttonWeight },
  primary: { backgroundColor: colors.primaryFill },
  primaryLabel: { color: colors.primaryText },
  ghost: { backgroundColor: colors.ghostFill },
  ghostLabel: { color: colors.ghostText },
});
