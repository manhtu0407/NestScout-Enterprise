import type { ReactElement } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { StyleProp, TextStyle } from 'react-native';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import type { PriceAnswer, PriceOffer } from './price-answer';

const metrics = horizonLayout.kaelPriceAnswer;
const rich = horizonLayout.kaelRichReply;
const colors = horizonColors.kaelReply;

function PriceScale({ low, high, share }: NonNullable<PriceOffer['scale']>) {
  return <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.scale}>
    <View style={styles.track}>
      <View style={[styles.rail, { flex: share }]}/>
      <View style={styles.mark}/>
      <View style={[styles.rail, { flex: 1 - share }]}/>
    </View>
    <View style={styles.bounds}><Text style={styles.bound}>{low}</Text><Text style={styles.bound}>{high}</Text></View>
  </View>;
}

export function priceParts({ heading, price, per, facts, cautions, note, offer }: PriceAnswer, style?: StyleProp<TextStyle>): readonly ReactElement[] {
  return [
    <View key="price">
      <Text selectable accessibilityRole="header" style={styles.caption}>{heading}</Text>
      <View style={styles.priceLine}>
        <Text selectable style={styles.price}>{price}</Text>
        <Text selectable style={[style, styles.per]}>{per}</Text>
      </View>
    </View>,
    ...(offer === null ? [] : [<View key="offer" style={styles.offer}>
      <View style={styles.offerHead}>
        <Text selectable style={[style, styles.offerLabel]}>Kael đề xuất</Text>
        <Text selectable style={styles.amount}>{offer.amount} VND</Text>
      </View>
      {offer.scale !== null && <PriceScale {...offer.scale}/>}
      <Text selectable style={styles.caption}>{offer.basis}</Text>
    </View>]),
    <View key="facts" style={styles.facts}>{facts.map(({ label, value }) => <View key={label} style={styles.fact}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text selectable style={[style, styles.factValue]}>{value}</Text>
    </View>)}</View>,
    <View key="terms" style={styles.terms}>
      {cautions.map(caution => <Text key={caution} selectable style={[style, styles.caution]}>{caution}</Text>)}
      {offer !== null && <Text selectable style={style}>{offer.next}</Text>}
      <Text selectable style={styles.caption}>{note}</Text>
    </View>,
  ];
}

const styles = StyleSheet.create({
  caption: { color: colors.muted, fontSize: rich.captionSize, lineHeight: rich.captionLineHeight },
  priceLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: metrics.priceGap },
  price: { color: colors.ink, fontSize: metrics.priceSize, lineHeight: metrics.priceLineHeight, letterSpacing: metrics.priceTracking, fontWeight: metrics.strong, fontVariant: ['tabular-nums'] },
  per: { fontWeight: metrics.medium },
  offer: { gap: metrics.offerGap, paddingHorizontal: metrics.offerPaddingX, paddingVertical: metrics.offerPaddingY, borderRadius: metrics.offerRadius, backgroundColor: colors.optionFill },
  offerHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: metrics.offerGap },
  offerLabel: { color: colors.ink, fontWeight: metrics.medium },
  amount: { color: colors.ink, fontSize: metrics.amountSize, lineHeight: metrics.amountLineHeight, letterSpacing: metrics.amountTracking, fontWeight: metrics.strong, fontVariant: ['tabular-nums'] },
  scale: { gap: metrics.scaleGap },
  track: { flexDirection: 'row', alignItems: 'center', gap: metrics.markGap },
  rail: { height: metrics.railHeight, borderRadius: metrics.railHeight, backgroundColor: colors.track },
  mark: { width: metrics.markWidth, height: metrics.markHeight, borderRadius: metrics.markWidth, backgroundColor: colors.ink },
  bounds: { flexDirection: 'row', justifyContent: 'space-between' },
  bound: { color: colors.muted, fontSize: metrics.endSize, lineHeight: metrics.endLineHeight, fontVariant: ['tabular-nums'] },
  facts: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: horizonColors.ledger.rule },
  fact: { flexDirection: 'row', gap: metrics.factGap, paddingVertical: metrics.factPadding, borderTopWidth: StyleSheet.hairlineWidth, borderColor: horizonColors.ledger.rule },
  factLabel: { width: metrics.factLabelWidth, color: colors.muted, fontSize: rich.captionSize, lineHeight: metrics.factLineHeight },
  factValue: { flex: 1, color: colors.ink, fontSize: metrics.factSize, lineHeight: metrics.factLineHeight },
  terms: { gap: metrics.termGap },
  caution: { color: colors.ink },
});
