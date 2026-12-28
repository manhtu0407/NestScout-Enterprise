import { StyleSheet } from 'react-native';

import { horizonLayout } from '@/theme/layout';

import type { KaelAttention } from './kael-attention';
import { Presence, useRetained } from './motion-presence';
import { NoticeCard } from './notice-card';

const metrics = horizonLayout.kaelAttention;

type Props = { attention: KaelAttention | null; onAction: (attention: KaelAttention) => void; onHeight: (height: number) => void };

export function KaelAttentionCard({ attention, onAction, onHeight }: Props) {
  const shown = useRetained(attention);
  return <Presence visible={attention !== null} style={noticeSlot.wrap} offset={-metrics.gap}>
    {shown && <NoticeCard
      testID="kael-attention-notice"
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
