import { RefreshCw } from 'lucide-react-native';
import { Children, Fragment, useState, type ReactNode } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

import { GuidedScrollView } from '@/features/onboarding';
import { GlassIconButton, Icon, type IconName, PressScale, SwipeView } from '@/features/shared';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { emptyArt, type EmptyArtId } from './empty-art';
import { ScrollEdgeFade } from './scroll-edge-fade';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;

export function createScrollMemory() {
  let offset = 0;
  return { read: () => offset, write: (next: number) => { offset = next; } };
}

export type ScrollMemory = ReturnType<typeof createScrollMemory>;

type ShellProps = { title: string; subtitle?: string; onBack: () => void; backLabel?: string; headerAction?: ReactNode; memory?: ScrollMemory; backdrop?: ReactNode; children: ReactNode };

export function RefreshAction({ onRefresh }: { onRefresh: () => void }) {
  const localize = useLocalizedCopy();
  return <GlassIconButton label={localize('Tải lại danh sách', 'Refresh list')} onPress={onRefresh}>
    <RefreshCw size={horizonLayout.glass.iconSize} color={horizonColors.text} />
  </GlassIconButton>;
}

export function ScreenHeader({ title, onBack, action, backLabel }: { title: string; onBack: () => void; action?: ReactNode; backLabel?: string }) {
  const localize = useLocalizedCopy();
  return (
    <View style={styles.topBar}>
      <GlassIconButton label={backLabel ?? localize('Quay về', 'Back')} onPress={onBack} style={styles.back}>
        <Icon name="back" size={horizonLayout.glass.iconSize} />
      </GlassIconButton>
      <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>{title}</Text>
      {action}
    </View>
  );
}

export function SupportShell({ title, subtitle, onBack, backLabel, headerAction, memory, backdrop, children }: ShellProps) {
  const [headerHeight, setHeaderHeight] = useState(0);
  const remember = memory ? (event: NativeSyntheticEvent<NativeScrollEvent>) => memory.write(event.nativeEvent.contentOffset.y) : undefined;
  const initialOffset = memory?.read() ?? 0;
  return (
    <SwipeView style={styles.root} onSwipeRight={onBack}>
      {backdrop}
      <GuidedScrollView testID="support-scroll" style={styles.scroll} contentContainerStyle={[styles.content, { paddingTop: headerHeight + metrics.contentPaddingTop }]} contentOffset={initialOffset ? { x: 0, y: initialOffset } : undefined} onScroll={remember} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {children}
      </GuidedScrollView>
      <ScrollEdgeFade testID="support-edge-top" edge="top" solid={headerHeight + metrics.contentPaddingTop - metrics.edgeFadeLength} fade={metrics.edgeFadeLength} />
      <View testID="support-header" style={styles.header} onLayout={event => setHeaderHeight(event.nativeEvent.layout.height)}>
        <ScreenHeader title={title} onBack={onBack} action={headerAction} backLabel={backLabel} />
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      </View>
    </SwipeView>
  );
}

export function SupportSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      {title ? <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text> : null}
      {children}
    </View>
  );
}

export function SupportCard({ children, flush = false, inset }: { children: ReactNode; flush?: boolean; inset?: number }) {
  const rows = Children.toArray(children);
  return (
    <View style={styles.card}>
      {rows.map((row, index) => (
        <Fragment key={index}>
          {index > 0 ? <View style={[styles.separator, flush && styles.separatorFlush, inset !== undefined && { marginLeft: inset }]} /> : null}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

type RowProps = {
  icon?: IconName;
  title: string;
  detail?: string;
  danger?: boolean;
  highlighted?: boolean;
  onPress?: () => void;
  trailing?: ReactNode;
  leading?: ReactNode;
  accessibilityState?: { expanded?: boolean };
};

export function SupportRow({ icon, title, detail, danger = false, highlighted = false, onPress, trailing, leading, accessibilityState }: RowProps) {
  const lead = leading ?? (icon === undefined ? undefined : <Icon name={icon} size={metrics.tileIconSize} color={danger ? colors.danger : highlighted ? colors.unreadIcon : undefined} />);
  const content = (
    <>
      {lead !== undefined ? <View style={styles.lead}>{lead}</View> : null}
      <View style={styles.copy}>
        <Text style={[styles.rowTitle, danger && styles.rowTitleDanger]}>{title}</Text>
        {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
      </View>
      {trailing ?? (onPress ? <Icon name="chevron" size={metrics.chevronSize} color={colors.chevron} /> : null)}
    </>
  );
  if (!onPress) return <View style={styles.row}>{content}</View>;
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={detail ? `${title}, ${detail}` : title} accessibilityState={accessibilityState} onPress={onPress} style={styles.row}>
      {content}
    </PressScale>
  );
}

export function SupportEmpty({ art, title, body, children }: { art: EmptyArtId; title: string; body: string; children?: ReactNode }) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.empty}>
      <Image accessibilityIgnoresInvertColors source={emptyArt[art]} resizeMode="contain" style={styles.emptyArt} />
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
      {children}
    </View>
  );
}

export const supportStyles = StyleSheet.create({
  primary: { minHeight: metrics.primaryHeight, borderRadius: metrics.primaryRadius, backgroundColor: colors.primaryFill, alignItems: 'center', justifyContent: 'center' },
  primaryLabel: { color: colors.primaryLabel, fontSize: metrics.primarySize, fontWeight: metrics.primaryWeight },
  secondary: { minHeight: metrics.primaryHeight, borderRadius: metrics.primaryRadius, backgroundColor: colors.secondaryFill, alignItems: 'center', justifyContent: 'center' },
  secondaryLabel: { color: colors.secondaryLabel, fontSize: metrics.primarySize, fontWeight: metrics.primaryWeight },
});

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: metrics.paddingHorizontal },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: metrics.headerGap, marginTop: metrics.backMarginTop },
  back: { marginLeft: metrics.backMarginLeft },
  title: { flex: 1, minWidth: 0, color: horizonColors.text, fontSize: metrics.titleSize, lineHeight: metrics.titleLineHeight, fontWeight: metrics.titleWeight },
  subtitle: { color: horizonColors.muted, fontSize: metrics.subtitleSize, lineHeight: metrics.subtitleLineHeight, marginTop: metrics.titleMarginBottom, marginLeft: metrics.subtitleInset, marginBottom: metrics.subtitleMarginBottom },
  scroll: { flex: 1 },
  content: { paddingHorizontal: metrics.paddingHorizontal, paddingBottom: metrics.scrollBottom },
  section: { marginBottom: metrics.sectionGap },
  sectionTitle: { color: colors.sectionTitle, fontSize: metrics.sectionTitleSize, fontWeight: metrics.sectionTitleWeight, marginBottom: metrics.sectionTitleGap, marginLeft: metrics.sectionTitleInset },
  card: { borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, overflow: 'hidden' },
  separator: { height: metrics.separatorHeight, marginLeft: metrics.separatorInset, backgroundColor: colors.separator },
  separatorFlush: { marginLeft: metrics.optionSeparatorInset },
  row: { minHeight: metrics.rowMinHeight, flexDirection: 'row', alignItems: 'center', gap: metrics.rowGap, paddingHorizontal: metrics.rowPaddingHorizontal, paddingVertical: metrics.rowPaddingVertical },
  lead: { width: metrics.tileSize, height: metrics.tileSize, alignItems: 'center', justifyContent: 'center' },
  copy: { flex: 1, minWidth: 0 },
  rowTitle: { color: horizonColors.text, fontSize: metrics.rowTitleSize, fontWeight: metrics.rowTitleWeight },
  rowTitleDanger: { color: colors.danger },
  rowDetail: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, marginTop: metrics.rowDetailGap },
  empty: { alignItems: 'center', paddingTop: metrics.emptyPaddingTop, paddingHorizontal: metrics.emptyPaddingHorizontal, gap: metrics.emptyGap },
  emptyArt: { width: metrics.emptyArtSize, height: metrics.emptyArtSize },
  emptyTitle: { color: horizonColors.text, fontSize: metrics.emptyTitleSize, fontWeight: metrics.emptyTitleWeight, textAlign: 'center' },
  emptyBody: { color: horizonColors.muted, fontSize: metrics.emptyBodySize, lineHeight: metrics.emptyBodyLineHeight, textAlign: 'center' },
});
