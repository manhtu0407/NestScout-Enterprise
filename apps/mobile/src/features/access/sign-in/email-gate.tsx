import { usePreferences } from '@/lib/preferences-provider';
import { useRef, useState, type ComponentProps, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type ColorValue } from 'react-native';

import { FloatingField, Icon, PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import type { AuthFailure } from '../auth/auth-gateway';
import { authCopy } from '../auth/auth-messages';
import { minPasswordLength } from '../auth/email-credentials';
import { suggestPassword } from '../auth/password-strength';
import { emailModes, type EmailFieldErrors, type EmailMode } from '../auth/use-email-auth';
import { AuthFooterLink, AuthScreen } from './auth-screen';
import { PasswordStrength } from './password-strength';
import { RoleSwitch } from './role-switch';
import type { SignInRole } from './sign-in-types';

const metrics = horizonLayout.signIn;
const colors = horizonColors.signIn;

export type EmailGateProps = {
  role: SignInRole;
  onRoleChange: (role: SignInRole) => void;
  mode: EmailMode;
  onModeChange: (mode: EmailMode) => void;
  email: string;
  onEmailChange: (value: string) => void;
  password: string;
  onPasswordChange: (value: string) => void;
  confirm: string;
  onConfirmChange: (value: string) => void;
  errors: EmailFieldErrors;
  failure: AuthFailure | null;
  busy: boolean;
  confirmationEmail: string | null;
  onSubmit: () => void;
  onBack: () => void;
};

function fieldMessages(errors: EmailFieldErrors, emailMessages: ReturnType<typeof authCopy>['emailMessages']) {
  return {
    email: errors.email ? emailMessages[errors.email] : null,
    password: errors.password === 'password_too_short' ? emailMessages.password_too_short(minPasswordLength) : errors.password ? emailMessages[errors.password] : null,
    confirm: errors.confirm ? emailMessages[errors.confirm] : null,
  };
}

type SecretFieldProps = Omit<ComponentProps<typeof FloatingField>, 'trailing' | 'secureTextEntry'> & { disabled: boolean; tint: ColorValue };

function SecretField({ disabled, tint, ...field }: SecretFieldProps) {
  const { emailCopy } = authCopy(usePreferences().language);
  const [revealed, setRevealed] = useState(false);
  return (
    <FloatingField
      {...field}
      editable={!disabled}
      secureTextEntry={!revealed}
      trailing={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={revealed ? emailCopy.hidePassword : emailCopy.showPassword}
          accessibilityState={{ selected: revealed }}
          disabled={disabled}
          hitSlop={metrics.revealHitSlop}
          onPress={() => setRevealed(current => !current)}
          style={styles.reveal}
        >
          <Icon name="eye" size={metrics.switchIconSize} color={revealed ? tint : colors.muted} />
        </Pressable>
      }
    />
  );
}

export function EmailGate(props: EmailGateProps) {
  const { authMessages, emailCopy, emailMessages } = authCopy(usePreferences().language);
  const { role, mode, busy, confirmationEmail } = props;
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);
  const confirmRef = useRef<ComponentRef<typeof TextInput>>(null);
  const signUp = mode === emailModes.signUp;
  const otherMode: EmailMode = signUp ? emailModes.signIn : emailModes.signUp;
  const messages = fieldMessages(props.errors, emailMessages);
  const ready = props.email.length > 0 && props.password.length > 0 && (!signUp || props.confirm.length > 0);
  const ctaLabel = signUp ? emailCopy.signUp : emailCopy.signIn;
  const ctaDisabled = !ready || busy;
  const sent = confirmationEmail !== null;
  const tint = colors.accentText[role];
  const shared = { accent: tint, selectionColor: colors.accent[role], autoCorrect: false, spellCheck: false, autoCapitalize: 'none' } as const;

  return (
    <AuthScreen
      stateKey={sent ? 'sent' : mode}
      onBack={props.onBack}
      footer={sent ? null : (
        <AuthFooterLink
          prompt={signUp ? emailCopy.haveAccountPrompt : emailCopy.needAccountPrompt}
          action={signUp ? emailCopy.signIn : emailCopy.signUp}
          accessibilityLabel={signUp ? emailCopy.haveAccount : emailCopy.needAccount}
          disabled={busy}
          tint={tint}
          onPress={() => props.onModeChange(otherMode)}
        />
      )}
    >
      {confirmationEmail !== null ? (
        <>
          <View style={styles.copy}>
            <Text accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={metrics.sentTitleMinScale} style={[styles.title, styles.sentTitle]}>{emailCopy.sentTitle}</Text>
            <Text style={styles.subtitle}>{emailCopy.sentBody(confirmationEmail)}</Text>
          </View>
          <PressScale accessibilityRole="button" accessibilityLabel={emailCopy.signIn} onPress={() => props.onModeChange(emailModes.signIn)} style={[styles.cta, styles.ctaOn]}>
            <Text style={styles.ctaLabel}>{emailCopy.signIn}</Text>
            <Icon name="arrowRight" size={metrics.ctaIconSize} color={colors.ctaLabel} />
          </PressScale>
        </>
      ) : (
        <>
          <View style={styles.copy}>
            <Text accessibilityRole="header" style={styles.title}>{signUp ? emailCopy.signUpTitle : emailCopy.signInTitle}</Text>
            <Text style={styles.subtitle}>{signUp ? emailCopy.signUpSubtitle : emailCopy.signInSubtitle}</Text>
          </View>
          <RoleSwitch role={role} onChange={props.onRoleChange} disabled={busy} />
          <View style={styles.fields}>
            <FloatingField
              {...shared}
              label={emailCopy.emailLabel}
              placeholder={emailCopy.emailPlaceholder}
              value={props.email}
              onChangeText={props.onEmailChange}
              error={messages.email ?? undefined}
              editable={!busy}
              keyboardType="email-address"
              textContentType="emailAddress"
              autoComplete="email"
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
            />
            <SecretField
              {...shared}
              key={`password-${mode}`}
              ref={passwordRef}
              tint={tint}
              disabled={busy}
              label={emailCopy.passwordLabel}
              placeholder={emailCopy.passwordPlaceholder}
              value={props.password}
              onChangeText={props.onPasswordChange}
              error={messages.password ?? undefined}
              textContentType={signUp ? 'newPassword' : 'password'}
              autoComplete={signUp ? 'new-password' : 'current-password'}
              returnKeyType={signUp ? 'next' : 'go'}
              onSubmitEditing={signUp ? () => confirmRef.current?.focus() : props.onSubmit}
            />
            {signUp && <PasswordStrength password={props.password} disabled={busy} onSuggest={() => { const next = suggestPassword(); props.onPasswordChange(next); props.onConfirmChange(next); }} />}
            {signUp && (
              <SecretField
                {...shared}
                ref={confirmRef}
                tint={tint}
                disabled={busy}
                label={emailCopy.confirmLabel}
                placeholder={emailCopy.confirmPlaceholder}
                value={props.confirm}
                onChangeText={props.onConfirmChange}
                error={messages.confirm ?? undefined}
                textContentType="newPassword"
                autoComplete="new-password"
                returnKeyType="go"
                onSubmitEditing={props.onSubmit}
              />
            )}
          </View>
          <View>
            <View accessibilityLiveRegion="polite" role="alert">
              {props.failure ? <Text style={styles.error}>{authMessages[props.failure]}</Text> : null}
            </View>
            <PressScale
              accessibilityRole="button"
              accessibilityLabel={ctaLabel}
              accessibilityState={{ disabled: ctaDisabled, busy }}
              disabled={ctaDisabled}
              onPress={props.onSubmit}
              style={[styles.cta, ready ? styles.ctaOn : styles.ctaOff]}
            >
              {busy ? (
                <ActivityIndicator color={colors.ctaLabel} />
              ) : (
                <>
                  <Text style={[styles.ctaLabel, !ready && styles.ctaLabelOff]}>{ctaLabel}</Text>
                  <Icon name="arrowRight" size={metrics.ctaIconSize} color={ready ? colors.ctaLabel : colors.ctaOffLabel} />
                </>
              )}
            </PressScale>
          </View>
          {signUp && <Text style={styles.footnote}>{emailCopy.footnote}</Text>}
        </>
      )}
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  copy: { gap: metrics.copyGap },
  fields: { gap: metrics.copyGap },
  reveal: { width: metrics.revealSize, height: metrics.revealSize, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: metrics.titleSize, lineHeight: metrics.titleLineHeight, fontWeight: metrics.titleWeight, letterSpacing: metrics.titleTracking, color: colors.title, textAlign: 'center' },
  sentTitle: { fontSize: metrics.sentTitleSize, lineHeight: metrics.sentTitleLineHeight },
  subtitle: { fontSize: metrics.subtitleSize, lineHeight: metrics.subtitleLineHeight, color: colors.body, textAlign: 'center' },
  error: { fontSize: metrics.noteSize, lineHeight: metrics.noteLineHeight, color: colors.error, textAlign: 'center', marginBottom: metrics.sheetGap },
  cta: { minHeight: metrics.ctaHeight, borderRadius: metrics.ctaRadius, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: metrics.ctaGap },
  ctaOn: { backgroundColor: colors.cta },
  ctaOff: { backgroundColor: colors.ctaOff },
  ctaLabel: { fontSize: metrics.ctaSize, fontWeight: metrics.ctaWeight, color: colors.ctaLabel },
  ctaLabelOff: { color: colors.ctaOffLabel },
  footnote: { fontSize: metrics.footnoteSize, lineHeight: metrics.footnoteLineHeight, color: colors.muted, textAlign: 'center' },
});
