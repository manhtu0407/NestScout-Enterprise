import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { ServiceArea } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;

type Props = { areas: readonly ServiceArea[]; selected: readonly string[]; role: 'radio' | 'checkbox'; disabled: boolean; onToggle: (code: string) => void };

export function AreaChips({ areas, selected, role, disabled, onToggle }: Props) {
  return <View accessibilityRole={role === 'radio' ? 'radiogroup' : undefined} style={styles.chips}>
    {areas.map(area => {
      const checked = selected.includes(area.code);
      return <Pressable key={area.code} accessibilityRole={role} accessibilityLabel={area.label} accessibilityState={{ checked, disabled }} disabled={disabled}
        onPress={() => onToggle(area.code)} style={[styles.chip, checked && styles.chipSelected]}>
        <Text style={[styles.label, checked && styles.labelSelected]}>{area.label}</Text>
      </Pressable>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: metrics.skillChipGap },
  chip: { minHeight: metrics.buttonHeight, paddingHorizontal: metrics.skillChipPaddingHorizontal, borderRadius: metrics.buttonRadius, backgroundColor: colors.secondaryFill, justifyContent: 'center' },
  chipSelected: { backgroundColor: colors.primaryFill },
  label: { color: colors.secondaryLabel, fontSize: metrics.skillChipSize },
  labelSelected: { color: colors.primaryLabel },
});
