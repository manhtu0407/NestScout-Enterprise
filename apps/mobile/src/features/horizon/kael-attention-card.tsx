import { StyleSheet, type ColorValue } from 'react-native';

import type { IconName } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import type { KaelAttention, KaelAttentionTone } from './kael-attention';
import { Presence, useRetained } from './motion-presence';
import { NoticeCard } from './notice-card';

const metrics = horizonLayout.kaelAttention;
const colors = horizonColors.kaelAttention;

const toneGlyphs: Readonly<Record<KaelAttentionTone, { icon: IconName; color: ColorValue }>> = {
  wait: { icon: 'clock', color: colors.waitGlyph },
  warn: { icon: 'alert', color: colors.warnGlyph },
  ok: { icon: 'check', color: colors.okGlyph },
};

type Props = { attention: KaelAttention | null; onAction: (attention: KaelAttention) => void; onHeight: (height: number) => void };

export function KaelAttentionCard({ attention, onAction, onHeight }: Props) {
  const shown = useRetained(attention);
  return <Presence visible={attention !== null} style={noticeSlot.wrap} offset={-metrics.gap}>
    {shown && <NoticeCard
      icon={toneGlyphs[shown.tone].icon}
      iconColor={toneGlyphs[shown.tone].color}
      title={shown.title}
      body={shown.body}
      timer={shown.countdown}
      close={shown.actionLabel === null ? null : { label: shown.actionLabel, onPress: () => onAction(shown) }}
      onHeight={onHeight}
    />}
  </Presence>;
}

export const noticeSlot = StyleSheet.create({
  wrap: { position: 'absolute', left: metrics.inset, right: metrics.inset, top: horizonLayout.kaelCompanion.navHeight + metrics.top, zIndex: metrics.layer },
});
