import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, type ColorValue } from 'react-native';
import { FileText, Globe, Users, X } from 'lucide-react-native';
import { openLink } from './kael-streaming-text';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

const metrics = horizonLayout.designKit;
const colors = horizonColors.designKit;

export type CitationKind = 'source' | 'community' | 'web';

export type Citation = Readonly<{ id: string; kind: CitationKind; label: string; title: string; detail: string; url?: string }>;

export type CitedSegment = Readonly<{ text: string }> | Readonly<{ cite: Citation }>;

const kindTone: Readonly<Record<CitationKind, { fg: ColorValue; bg: ColorValue; heading: string }>> = {
  source: { fg: colors.infoFg, bg: colors.infoBg, heading: 'Căn cứ của Kael' },
  community: { fg: colors.successFg, bg: colors.successBg, heading: 'Tổng hợp từ người dùng NestScout' },
  web: { fg: colors.infoFg, bg: colors.infoBg, heading: 'Nguồn trên web, chưa kiểm chứng' },
};

const kindGlyph = { source: FileText, community: Users, web: Globe } as const;

function isCite(segment: CitedSegment): segment is Readonly<{ cite: Citation }> {
  return 'cite' in segment;
}

export function citationsIn(segments: readonly CitedSegment[]): readonly Citation[] {
  return segments.filter(isCite).map(segment => segment.cite);
}

function CitationCard({ citation, onClose }: { citation: Citation; onClose: () => void }) {
  const tone = kindTone[citation.kind];
  const Glyph = kindGlyph[citation.kind];
  const url = citation.url;
  return <View accessibilityLiveRegion="polite" style={[styles.card, { borderColor: tone.bg }]}>
    <View style={styles.cardHead}>
      <View style={[styles.cardIcon, { backgroundColor: tone.bg }]}><Glyph size={metrics.citeIcon} color={tone.fg} strokeWidth={2.2}/></View>
      <Text style={[styles.cardKind, { color: tone.fg }]}>{tone.heading}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Đóng nguồn" hitSlop={8} onPress={onClose} style={styles.cardClose}><X size={metrics.citeIcon} color={colors.faint}/></Pressable>
    </View>
    <Text style={styles.cardTitle}>{citation.title}</Text>
    <Text style={styles.cardDetail}>{citation.detail}</Text>
    {url !== undefined && <Pressable accessibilityRole="link" hitSlop={8} onPress={() => openLink(url)}><Text style={[styles.cardLink, { color: tone.fg }]}>Mở trang nguồn</Text></Pressable>}
  </View>;
}

type Props = { segments: readonly CitedSegment[]; color?: ColorValue; quiet?: boolean };

export function CitedText({ segments, color = colors.text, quiet = false }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = citationsIn(segments).find(citation => citation.id === openId) ?? null;
  return <View style={styles.root}>
    <Text style={quiet ? styles.quiet : [styles.body, { color }]}>
      {segments.map((segment, index) => isCite(segment)
        ? <Text key={segment.cite.id} accessibilityRole="button" accessibilityLabel={`Nguồn: ${segment.cite.label}`} onPress={() => setOpenId(current => current === segment.cite.id ? null : segment.cite.id)} style={quiet ? styles.quietLink : [styles.chip, { color: kindTone[segment.cite.kind].fg, backgroundColor: kindTone[segment.cite.kind].bg }]}>{quiet ? segment.cite.label : ` ${segment.cite.label} `}</Text>
        : <Text key={index}>{segment.text}</Text>)}
    </Text>
    {open !== null && <CitationCard citation={open} onClose={() => setOpenId(null)}/>}
  </View>;
}

const styles = StyleSheet.create({
  root: { gap: metrics.gap },
  body: { fontSize: metrics.bodySize, lineHeight: metrics.bodyLine },
  quiet: { color: horizonColors.kaelReply.muted, fontSize: horizonLayout.kaelRichReply.captionSize, lineHeight: horizonLayout.kaelRichReply.captionLineHeight },
  quietLink: { textDecorationLine: 'underline' },
  chip: { fontSize: metrics.captionSize, fontWeight: metrics.titleWeight, borderRadius: metrics.citeRadius, overflow: 'hidden' },
  card: { gap: metrics.quarter, padding: metrics.citeCardPadding, borderRadius: metrics.citeCardRadius, borderWidth: metrics.hair, backgroundColor: colors.surface },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: metrics.rowGap },
  cardIcon: { width: metrics.citeBadge, height: metrics.citeBadge, borderRadius: metrics.pillRadius, alignItems: 'center', justifyContent: 'center' },
  cardKind: { flex: 1, fontSize: metrics.captionSize, fontWeight: metrics.titleWeight },
  cardClose: { padding: metrics.tiny },
  cardTitle: { color: colors.text, fontSize: metrics.bodySize, fontWeight: metrics.titleWeight },
  cardDetail: { color: colors.muted, fontSize: metrics.captionSize, lineHeight: metrics.captionLine },
  cardLink: { fontSize: metrics.captionSize, fontWeight: metrics.titleWeight, textDecorationLine: 'underline' },
});
