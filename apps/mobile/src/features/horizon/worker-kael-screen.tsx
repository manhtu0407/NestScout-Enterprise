import { Image, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';

import { PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { SupportCard, SupportRow, SupportSection, SupportShell, supportStyles } from './support-shell';
import { workerKaelBoundaries, workerKaelPrompts } from './worker-kael';

const support = horizonLayout.supportScreens;

function rowArt(source: ImageSourcePropType) {
  return <Image accessibilityIgnoresInvertColors source={source} style={styles.rowArt} />;
}

type Props = { onBack: () => void; onAsk: (prompt: string) => void };

export function WorkerKaelScreen({ onBack, onAsk }: Props) {
  return (
    <SupportShell title="Trợ lý Kael" onBack={onBack}>
      <View style={styles.hero}>
        <Text style={styles.heroTitle}>Hỏi Kael về công việc của bạn</Text>
        <Text style={styles.heroBody}>Chọn một gợi ý bên dưới, câu hỏi sẽ được điền sẵn trong khung trò chuyện để bạn chỉnh trước khi gửi.</Text>
      </View>
      <SupportSection title="Gợi ý hỏi nhanh">
        <SupportCard>
          {workerKaelPrompts.map(item => (
            <SupportRow key={item.id} leading={rowArt(item.art)} title={item.title} detail={item.detail} onPress={() => onAsk(item.prompt)} />
          ))}
        </SupportCard>
      </SupportSection>
      <SupportSection title="Cần biết khi dùng Kael">
        <SupportCard>
          {workerKaelBoundaries.map(item => (
            <SupportRow key={item.id} leading={rowArt(item.art)} title={item.title} detail={item.detail} />
          ))}
        </SupportCard>
      </SupportSection>
      <PressScale accessibilityRole="button" accessibilityLabel="Trò chuyện với Kael" onPress={() => onAsk('')} style={supportStyles.primary}>
        <Text style={supportStyles.primaryLabel}>Trò chuyện với Kael</Text>
      </PressScale>
    </SupportShell>
  );
}

const styles = StyleSheet.create({
  rowArt: { width: support.rowArtSize, height: support.rowArtSize },
  hero: { gap: support.workerStatGap, marginBottom: support.sectionGap },
  heroTitle: { color: horizonColors.text, fontSize: support.heroNameSize, fontWeight: support.heroNameWeight },
  heroBody: { color: horizonColors.muted, fontSize: support.heroBodySize, lineHeight: support.heroBodyLineHeight },
});
