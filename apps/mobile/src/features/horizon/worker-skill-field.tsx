import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FloatingField, Icon } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { maxSkills, parseSkills } from './worker-profile';

const support = horizonLayout.supportScreens;
const metrics = horizonLayout.workerForm;
const colors = horizonColors.supportScreens;

export function joinSkills(value: string, entry: string): string {
  return parseSkills(`${value},${entry}`).join(', ');
}

type Props = {
  value: string;
  entry: string;
  onChange: (value: string, entry: string) => void;
  disabled: boolean;
};

export function WorkerSkillField({ value, entry, onChange, disabled }: Props) {
  const skills = parseSkills(value);

  const type = (text: string) => {
    const parts = text.split(/[,\n]/);
    if (parts.length === 1) return onChange(value, text);
    const rest = parts.pop() ?? '';
    onChange(joinSkills(value, parts.join(',')), rest.trimStart());
  };
  const commit = () => {
    if (entry.trim()) onChange(joinSkills(value, entry), '');
  };
  const remove = (skill: string) => onChange(skills.filter(item => item !== skill).join(', '), entry);

  return (
    <View style={styles.block}>
      <FloatingField
        label="Thêm kỹ năng"
        value={entry}
        onChangeText={type}
        onSubmitEditing={commit}
        submitBehavior="submit"
        returnKeyType="done"
        placeholder="Ví dụ: Lắp đèn và công tắc"
        hint={`${skills.length}/${maxSkills} kỹ năng. Gõ xong nhấn Enter để thêm.`}
        editable={!disabled}
        maxLength={600}
      />
      {skills.length > 0 ? (
        <View style={styles.chips}>
          {skills.map(skill => (
            <Pressable
              key={skill}
              accessibilityRole="button"
              accessibilityLabel={`Xoá kỹ năng ${skill}`}
              accessibilityState={{ disabled }}
              disabled={disabled}
              hitSlop={metrics.chipHitSlop}
              onPress={() => remove(skill)}
              style={styles.chip}
            >
              <Text style={styles.chipText}>{skill}</Text>
              <Icon name="close" size={metrics.chipIconSize} color={colors.skillChipText} />
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: metrics.sectionGap },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: support.skillChipGap },
  chip: { minHeight: support.skillChipHeight, flexDirection: 'row', alignItems: 'center', gap: metrics.chipInnerGap, paddingHorizontal: support.skillChipPaddingHorizontal, borderRadius: support.skillChipRadius, backgroundColor: colors.skillChipFill },
  chipText: { color: colors.skillChipText, fontSize: support.skillChipSize, fontWeight: support.fieldLabelWeight },
});
