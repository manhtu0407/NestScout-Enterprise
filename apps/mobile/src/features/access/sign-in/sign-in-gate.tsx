import type { Language } from '@/lib/preferences';
import { usePreferences } from '@/lib/preferences-provider';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon, PressScale, SocialButton, socialLabels } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import type { SocialProvider } from '../auth/auth-gateway';
import { authCopy } from '../auth/auth-messages';
import { AuthFooterLink, AuthScreen } from './auth-screen';
import { CodeCells } from './code-cells';
import { isCompleteNational } from './phone-format';
import { PhoneField } from './phone-field';
import { RoleSwitch } from './role-switch';
import type { SignInRole, SignInStep } from './sign-in-types';

const metrics = horizonLayout.signIn;
const colors = horizonColors.signIn;

export const codeLength = 6;

export type SignInGateProps = {
  role: SignInRole;
  onRoleChange: (role: SignInRole) => void;
  step: SignInStep;
  digits: string;
  onDigitsChange: (digits: string) => void;
  code: string;
  onCodeChange: (code: string) => void;
  maskedPhone: string;
  busy: boolean;
  success: boolean;
  phoneError: string | null;
  codeError: string | null;
  failure: string | null;
  shakeKey: number;
  resendSeconds: number;
  onSubmitPhone: () => void;
  onSocialSignIn: (provider: SocialProvider) => void;
  onEmailSignUp?: () => void;
  onSubmitCode: () => void;
  onResend: () => void;
  onChangeNumber: () => void;
  onBack?: () => void;
};

function isReady(props: SignInGateProps): boolean {
  return props.step === 'phone' ? isCompleteNational(props.digits) : props.code.length === codeLength;
}

function footerFor(props: SignInGateProps, language: Language) {
  const { signInCopy } = authCopy(language);
  const tint = colors.accentText[props.role];
  if (props.step === 'code') {
    return <AuthFooterLink prompt={signInCopy.wrongNumber} action={signInCopy.changeNumber} accessibilityLabel={signInCopy.changeNumber} disabled={props.busy} tint={tint} onPress={props.onChangeNumber} />;
  }
  if (!props.onEmailSignUp) return null;
  const { email } = socialLabels[language];
  return <AuthFooterLink action={email} accessibilityLabel={email} disabled={props.busy} tint={tint} onPress={props.onEmailSignUp} />;
}

export function SignInGate(props: SignInGateProps) {
  const { language } = usePreferences();
  const { signInCopy } = authCopy(language);
  const { role, step, busy, success } = props;
  const copy = signInCopy.roles[role];
  const ready = isReady(props);
  const error = step === 'phone' ? props.phoneError ?? props.failure : props.codeError ?? props.failure;
  const title = step === 'phone' ? copy.title : signInCopy.codeTitle;
  const subtitle = step === 'phone' ? null : signInCopy.codeSent(props.maskedPhone);
  const ctaLabel = success ? signInCopy.verified : step === 'phone' ? signInCopy.sendCode : signInCopy.verify;
  const ctaDisabled = !ready || busy || success;

  return (
    <AuthScreen stateKey={step} onBack={props.onBack} footer={footerFor(props, language)}>
      <View style={styles.copy}>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        {subtitle !== null && <Text style={styles.subtitle}>{subtitle}</Text>}
      </View>
      {step === 'phone' ? (
        <>
          <RoleSwitch role={role} onChange={props.onRoleChange} disabled={busy} />
          <View style={styles.social}>
            <SocialButton brand="google" disabled={busy} onPress={() => props.onSocialSignIn('google')} />
            <SocialButton brand="apple" disabled={busy} onPress={() => props.onSocialSignIn('apple')} />
          </View>
          <View style={styles.divider}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerLabel}>{signInCopy.or}</Text>
            <View style={styles.dividerLine} />
          </View>
          <PhoneField digits={props.digits} onChange={props.onDigitsChange} onSubmit={props.onSubmitPhone} role={role} invalid={props.phoneError !== null} disabled={busy} />
        </>
      ) : (
        <CodeCells code={props.code} length={codeLength} onChange={props.onCodeChange} role={role} invalid={props.codeError !== null || props.failure !== null} disabled={busy || success} shakeKey={props.shakeKey} />
      )}
      <View>
        <View accessibilityLiveRegion="polite" role="alert">
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </View>
        <PressScale
          accessibilityRole="button"
          accessibilityLabel={ctaLabel}
          accessibilityState={{ disabled: ctaDisabled, busy }}
          disabled={ctaDisabled}
          onPress={step === 'phone' ? props.onSubmitPhone : props.onSubmitCode}
          style={[styles.cta, ready ? styles.ctaOn : styles.ctaOff]}
        >
          {busy ? (
            <ActivityIndicator color={colors.ctaLabel} />
          ) : (
            <>
              <Text style={[styles.ctaLabel, !ready && styles.ctaLabelOff]}>{ctaLabel}</Text>
              <Icon name={success ? 'check' : 'arrowRight'} size={metrics.ctaIconSize} color={ready ? colors.ctaLabel : colors.ctaOffLabel} />
            </>
          )}
        </PressScale>
      </View>
      {step === 'code' && (
        <Pressable accessibilityRole="button" disabled={busy || props.resendSeconds > 0} onPress={props.onResend} style={styles.link}>
          <Text style={[styles.linkLabel, { color: props.resendSeconds > 0 ? colors.muted : colors.accentText[role] }]}>
            {props.resendSeconds > 0 ? signInCopy.resendIn(props.resendSeconds) : signInCopy.resend}
          </Text>
        </Pressable>
      )}
      <Text style={styles.footnote}>{signInCopy.footnote}</Text>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  copy: { gap: metrics.copyGap },
  social: { gap: metrics.copyGap },
  title: { fontSize: metrics.titleSize, lineHeight: metrics.titleLineHeight, fontWeight: metrics.titleWeight, letterSpacing: metrics.titleTracking, color: colors.title, textAlign: 'center' },
  subtitle: { fontSize: metrics.subtitleSize, lineHeight: metrics.subtitleLineHeight, color: colors.body, textAlign: 'center' },
  divider: { flexDirection: 'row', alignItems: 'center', gap: metrics.dividerGap },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.divider },
  dividerLabel: { fontSize: metrics.noteSize, color: colors.muted },
  error: { fontSize: metrics.noteSize, lineHeight: metrics.noteLineHeight, color: colors.error, textAlign: 'center', marginBottom: metrics.sheetGap },
  cta: { minHeight: metrics.ctaHeight, borderRadius: metrics.ctaRadius, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: metrics.ctaGap },
  ctaOn: { backgroundColor: colors.cta },
  ctaOff: { backgroundColor: colors.ctaOff },
  ctaLabel: { fontSize: metrics.ctaSize, fontWeight: metrics.ctaWeight, color: colors.ctaLabel },
  ctaLabelOff: { color: colors.ctaOffLabel },
  link: { minHeight: metrics.linkHeight, alignItems: 'center', justifyContent: 'center' },
  linkLabel: { fontSize: metrics.linkSize, fontWeight: metrics.linkWeight },
  footnote: { fontSize: metrics.footnoteSize, lineHeight: metrics.footnoteLineHeight, color: colors.muted, textAlign: 'center' },
});
