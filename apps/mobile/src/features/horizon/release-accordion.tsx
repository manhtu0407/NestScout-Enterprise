import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';

import { Icon, PressScale, useGlassAccessibility } from '@/features/shared';
import type { Language } from '@/lib/preferences';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import type { Release, ReleaseNote } from './release-notes';
import type { SettingsStrings } from './settings-strings';

const metrics = horizonLayout.releaseList;
const card = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;
const revealEasing = Easing.bezier(0.23, 1, 0.32, 1);
const noteLabels = {
  vi: { feature: 'Tính năng mới', fix: 'Cải thiện' },
  en: { feature: 'New', fix: 'Improved' },
} as const;

function ReleaseNoteRow({ note, language }: { note: ReleaseNote; language: Language }) {
  return <View style={styles.noteRow} accessible accessibilityLabel={`${noteLabels[language][note.kind]}: ${note.text}`}>
    <Text style={styles.noteBullet}>•</Text>
    <Text style={styles.noteText}>{note.text}</Text>
  </View>;
}

type ItemProps = {
  title: string;
  detail: string;
  expanded: boolean;
  onToggle: () => void;
  joinsPrevious: boolean;
  joinsNext: boolean;
  first: boolean;
  children: ReactNode;
};

function AccordionItem({ title, detail, expanded, onToggle, joinsPrevious, joinsNext, first, children }: ItemProps) {
  const { reduceMotion } = useGlassAccessibility();
  const [progress] = useState(() => new Animated.Value(expanded ? 1 : 0));
  const [closed, setClosed] = useState(!expanded);
  const [height, setHeight] = useState(0);
  if (expanded && closed) setClosed(false);

  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: expanded ? 1 : 0,
      duration: reduceMotion ? 0 : expanded ? metrics.revealDuration : metrics.hideDuration,
      easing: revealEasing,
      useNativeDriver: false,
    });
    animation.start(({ finished }) => { if (finished && !expanded) setClosed(true); });
    return () => animation.stop();
  }, [expanded, progress, reduceMotion]);

  const rotate = progress.interpolate({ inputRange: [0, 1], outputRange: [metrics.chevronClosedRotation, metrics.chevronOpenRotation] });
  const bodyHeight = Animated.multiply(progress, new Animated.Value(height));

  return (
    <View style={[styles.item, !joinsPrevious && styles.roundTop, !joinsNext && styles.roundBottom, !first && !joinsPrevious && styles.split]}>
      {joinsPrevious ? <View style={styles.separator} /> : null}
      <PressScale accessibilityRole="button" accessibilityLabel={`${title}, ${detail}`} accessibilityState={{ expanded }} aria-expanded={expanded} onPress={onToggle} style={styles.header}>
        <View style={styles.copy}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.detail}>{detail}</Text>
        </View>
        <Animated.View style={{ transform: [{ rotate }] }}>
          <Icon name="chevron" size={card.chevronSize} color={colors.chevron} />
        </Animated.View>
      </PressScale>
      {expanded || !closed ? (
        <Animated.View style={[styles.clip, { height: bodyHeight, opacity: progress }]}>
          <View testID="release-body" style={styles.body} onLayout={event => setHeight(event.nativeEvent.layout.height)}>{children}</View>
        </Animated.View>
      ) : null}
    </View>
  );
}

export function ReleaseAccordion({ releases, language, strings, formatDate }: { releases: readonly Release[]; language: Language; strings: SettingsStrings; formatDate: (iso: string) => string }) {
  const [openVersion, setOpenVersion] = useState<string | null>(releases[0]?.version ?? null);
  const joined = (upper: Release | undefined, lower: Release | undefined) => upper !== undefined && lower !== undefined && upper.version !== openVersion && lower.version !== openVersion;
  return (
    <View>
      {releases.map((release, index) => (
        <AccordionItem
          key={release.version}
          title={`${strings.version} ${release.version}`}
          detail={release.notes.length > 0 ? `${formatDate(release.date)} · ${strings.releaseCount(release.notes.length)}` : formatDate(release.date)}
          expanded={release.version === openVersion}
          onToggle={() => setOpenVersion(current => current === release.version ? null : release.version)}
          joinsPrevious={joined(releases[index - 1], release)}
          joinsNext={joined(release, releases[index + 1])}
          first={index === 0}
        >
          {release.notes.length > 0
            ? release.notes.map(note => <ReleaseNoteRow key={`${note.kind}:${note.text}`} note={note} language={language} />)
            : <Text style={styles.empty}>{strings.releaseEmpty}</Text>}
        </AccordionItem>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  item: { backgroundColor: colors.cardFill, overflow: 'hidden' },
  roundTop: { borderTopLeftRadius: card.cardRadius, borderTopRightRadius: card.cardRadius },
  roundBottom: { borderBottomLeftRadius: card.cardRadius, borderBottomRightRadius: card.cardRadius },
  split: { marginTop: metrics.splitGap },
  separator: { height: card.separatorHeight, marginLeft: card.optionSeparatorInset, backgroundColor: colors.separator },
  header: { minHeight: card.rowMinHeight, flexDirection: 'row', alignItems: 'center', gap: card.rowGap, paddingHorizontal: card.rowPaddingHorizontal, paddingVertical: card.rowPaddingVertical },
  copy: { flex: 1, minWidth: 0 },
  title: { color: horizonColors.text, fontSize: card.rowTitleSize, fontWeight: card.rowTitleWeight },
  detail: { color: horizonColors.muted, fontSize: card.rowDetailSize, lineHeight: card.rowDetailLineHeight, marginTop: card.rowDetailGap },
  clip: { overflow: 'hidden' },
  body: { position: 'absolute', top: 0, left: 0, right: 0, gap: metrics.noteGap, paddingHorizontal: card.rowPaddingHorizontal, paddingTop: metrics.bodyPaddingTop, paddingBottom: card.rowPaddingHorizontal },
  noteRow: { flexDirection: 'row', alignItems: 'flex-start', gap: metrics.noteRowGap },
  noteBullet: { color: horizonColors.text, fontSize: metrics.noteTextSize, lineHeight: metrics.noteLineHeight },
  noteText: { flex: 1, color: horizonColors.text, fontSize: metrics.noteTextSize, lineHeight: metrics.noteLineHeight },
  empty: { color: horizonColors.muted, fontSize: card.rowDetailSize, lineHeight: card.rowDetailLineHeight },
});
