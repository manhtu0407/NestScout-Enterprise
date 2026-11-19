import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Language } from '@/lib/preferences';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { GuideCard } from './guide-card';
import { cardWidthFor } from './onboarding-geometry';
import { guideActionTargets, guideChrome, defaultCapabilities, type GuideActionKind, type GuideCapabilities, type GuideDefinition } from './onboarding-guides';

const metrics = horizonLayout.onboarding;
const guideMetrics = horizonLayout.onboardingGuide;
const guideColors = horizonColors.onboardingGuide;

type Props = {
  guide: GuideDefinition | null;
  language: Language;
  actionsEnabled: boolean;
  capabilities?: GuideCapabilities | undefined;
  onClose: () => void;
  onOpenSection: (sectionId: string) => void;
};

export function GuidePlayer({ guide, language, actionsEnabled, capabilities = defaultCapabilities, onClose, onOpenSection }: Props) {
  const dimensions = useWindowDimensions();
  const [position, setPosition] = useState({ id: guide?.ref.id ?? '', role: guide?.ref.role ?? 'client', index: 0 });
  const identity = guide === null ? null : `${guide.ref.role}.${guide.ref.id}`;
  const current = `${position.role}.${position.id}`;
  if (identity !== null && identity !== current) setPosition({ id: guide?.ref.id ?? '', role: guide?.ref.role ?? 'client', index: 0 });
  if (identity === null && position.index !== 0) setPosition({ ...position, index: 0 });
  const index = identity === current ? position.index : 0;
  const width = cardWidthFor({ width: dimensions.width, height: dimensions.height }, metrics.cardMaxWidth, metrics.gutter);
  const open = (kind: GuideActionKind) => {
    onClose();
    onOpenSection(guideActionTargets[kind]);
  };
  return <Modal visible={guide !== null} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
    <View style={styles.root}>
      <Pressable accessibilityRole="button" accessibilityLabel={guideChrome(language).close} onPress={onClose} style={styles.scrim}/>
      <SafeAreaView pointerEvents="box-none" style={styles.safe}>
        {guide !== null && <View style={{ width }}>
          <ScrollView bounces={false} showsVerticalScrollIndicator={false} style={{ maxHeight: dimensions.height * guideMetrics.playerMaxHeightRatio }}>
            <GuideCard guide={guide} language={language} index={index} closeLabel="close" modal actionsEnabled={actionsEnabled} capabilities={capabilities} onIndex={next => setPosition({ id: guide.ref.id, role: guide.ref.role, index: next })} onAction={open} onFinish={onClose} onDismiss={onClose}/>
          </ScrollView>
        </View>}
      </SafeAreaView>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: guideColors.scrim },
  safe: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
