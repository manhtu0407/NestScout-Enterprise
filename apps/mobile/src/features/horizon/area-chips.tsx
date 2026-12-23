import { StyleSheet, Text, View } from 'react-native';

import { PressScale, type ServiceArea } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;
const parts = horizonLayout.ruleParts;

type Props = { areas: readonly ServiceArea[]; selected: readonly string[]; role: 'radio' | 'checkbox'; disabled: boolean; onToggle: (code: string) => void };

export function AreaChips({ areas, selected, role, disabled, onToggle }: Props) {
  return <View accessibilityRole={role === 'radio' ? 'radiogroup' : undefined} style={styles.chips}>
    {areas.map(area => {
      const checked = selected.includes(area.code);
      return <PressScale key={area.code} accessibilityRole={role} accessibilityLabel={area.label} accessibilityState={{ checked, disabled }} disabled={disabled} hitSlop={parts.chipSlop}
        onPress={() => onToggle(area.code)} style={[styles.chip, checked && styles.chipSelected]}>
        <Text style={[styles.label, checked && styles.labelSelected]}>{area.label}</Text>
      </PressScale>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: metrics.skillChipGap },
  chip: { minHeight: parts.chipHeight, paddingHorizontal: parts.chipPadding, borderRadius: parts.chipRadius, backgroundColor: colors.secondaryFill, justifyContent: 'center' },
  chipSelected: { backgroundColor: colors.primaryFill },
  label: { color: colors.secondaryLabel, fontSize: metrics.skillChipSize },
  labelSelected: { color: colors.primaryLabel },
});
