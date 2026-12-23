import { usePreferences } from '@/lib/preferences-provider';
import { StyleSheet, Text, View } from 'react-native';

import { FloatingField } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { authCopy } from '../auth/auth-messages';
import { formatNational, toNationalDigits } from './phone-format';
import type { SignInRole } from './sign-in-types';
import { VietnamFlag } from './vietnam-flag';

const metrics = horizonLayout.signIn;
const colors = horizonColors.signIn;

type Props = {
  digits: string;
  onChange: (digits: string) => void;
  onSubmit: () => void;
  role: SignInRole;
  invalid: boolean;
  disabled: boolean;
};

export function PhoneField({ digits, onChange, onSubmit, role, invalid, disabled }: Props) {
  const { signInCopy } = authCopy(usePreferences().language);
  return (
    <FloatingField
      label={signInCopy.phoneLabel}
      value={formatNational(digits)}
      onChangeText={text => onChange(toNationalDigits(text))}
      onSubmitEditing={onSubmit}
      keyboardType="phone-pad"
      textContentType="telephoneNumber"
      autoComplete="tel"
      autoCorrect={false}
      returnKeyType="send"
      editable={!disabled}
      invalid={invalid}
      accent={colors.accentText[role]}
      placeholder={signInCopy.phonePlaceholder}
      selectionColor={colors.accent[role]}
      leading={
        <View style={styles.prefix} accessible={false}>
          <VietnamFlag stirredBy={digits} />
          <Text style={styles.prefixText}>{signInCopy.phonePrefix}</Text>
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  prefix: { flexDirection: 'row', alignItems: 'center', gap: metrics.prefixGap },
  prefixText: { fontSize: metrics.prefixSize, fontWeight: metrics.prefixWeight, color: colors.prefixText },
});
