import { useEffect, useState } from 'react';
import { Image, Linking, Platform, StyleSheet, Text, View } from 'react-native';

import { GuideTarget, useOnboardingTarget, useTrailHold, useTrailSettled } from '@/features/onboarding';
import { PressScale, RuleArt, WorkflowError } from '@/features/shared';
import { readSignInMethods, type SignInMethods } from '@/lib/authenticated-rest';
import { useLocalizedCopy, usePreferences } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { AccountDeletionView, type AccountDeletionApi } from './account-deletion-view';
import { ConfirmMorph } from './confirm-morph';
import { DataExportView, type DataExportApi } from './data-export-view';
import { LiquidSwitch } from './liquid-switch';
import { settingsArt, type SettingsArtId } from './settings-art';
import { signInArt, type SignInArtId } from './sign-in-art';
import { settingsStrings, type SettingsStrings } from './settings-strings';
import { SupportCard, SupportRow, SupportSection, SupportShell, supportStyles } from './support-shell';
import type { AiConsent } from './use-ai-consent';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;

function rowArt(id: SettingsArtId) {
  return <Image accessibilityIgnoresInvertColors source={settingsArt[id]} style={styles.artImage} />;
}

function signInRowArt(id: SignInArtId) {
  return <Image accessibilityIgnoresInvertColors source={signInArt[id]} style={styles.artImage} />;
}

type ClearState = { status: 'idle' | 'busy' | 'done'; error: string | null };

function ClearHistoryView({ strings, onClear, onBack }: { strings: SettingsStrings; onClear?: () => Promise<void>; onBack: () => void }) {
  const [state, setState] = useState<ClearState>({ status: 'idle', error: null });
  const confirm = async () => {
    if (!onClear || state.status === 'busy') return;
    setState({ status: 'busy', error: null });
    try {
      await onClear();
      setState({ status: 'done', error: null });
    } catch (error) {
      setState({ status: 'idle', error: error instanceof WorkflowError && error.failure === 'unavailable' ? strings.clearActive : strings.clearFailed });
      throw error;
    }
  };
  return (
    <SupportShell backLabel={strings.back} title={strings.clearTitle} onBack={onBack}>
      {state.status === 'done' ? (
        <Text accessibilityLiveRegion="polite" style={styles.paragraph}>{strings.clearDone}</Text>
      ) : (
        <>
          <Text style={styles.paragraph}>{strings.clearBody}</Text>
          {!onClear ? <Text accessibilityLiveRegion="polite" style={styles.error}>{strings.clearSignedOut}</Text> : null}
          {state.error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{state.error}</Text> : null}
          <View style={styles.actions}>
            <ConfirmMorph
              mode="hold"
              label={strings.clearConfirm}
              accessibilityLabel={strings.clearConfirm}
              prompt={strings.holdPrompt}
              confirmLabel={strings.holdConfirm}
              cancelLabel={strings.holdCancel}
              pendingLabel={strings.clearBusy}
              errorLabel={strings.clearFailed}
              retryLabel={strings.holdRetry}
              disabled={!onClear || state.status === 'busy'}
              onConfirm={confirm}
            />
            <PressScale accessibilityRole="button" accessibilityLabel={strings.clearCancel} onPress={onBack} style={supportStyles.secondary}>
              <Text style={supportStyles.secondaryLabel}>{strings.clearCancel}</Text>
            </PressScale>
          </View>
        </>
      )}
    </SupportShell>
  );
}

type Props = {
  userId: string;
  phone: string;
  onBack: () => void;
  onClearHistory?: () => Promise<void>;
  accountDeletion?: AccountDeletionApi;
  aiConsent?: AiConsent;
  dataExport?: DataExportApi;
  forgetLocations?: () => Promise<unknown>;
};

type Methods = { userId: string; value: SignInMethods | null };

export function SecurityScreen({ userId, phone, onBack, onClearHistory, accountDeletion, aiConsent, dataExport, forgetLocations }: Props) {
  const localize = useLocalizedCopy();
  const { language } = usePreferences();
  const strings = settingsStrings(language);
  const [view, setView] = useState<'main' | 'clear' | 'deleteAccount' | 'export'>('main');
  const [methods, setMethods] = useState<Methods | null>(null);
  const [locationError, setLocationError] = useState(false);
  const [aiError, setAiError] = useState(false);
  const noteTarget = useOnboardingTarget('ai-note');
  useTrailHold(view !== 'main');
  useTrailSettled('ai-sharing', aiConsent?.granted ?? false);
  const [forgetting, setForgetting] = useState<'forgetLocationsDetail' | 'forgetLocationsBusy' | 'forgetLocationsDone' | 'forgetLocationsFailed'>('forgetLocationsDetail');

  useEffect(() => {
    const controller = new AbortController();
    readSignInMethods(userId, controller.signal).then(
      value => { if (!controller.signal.aborted) setMethods({ userId, value }); },
      () => { if (!controller.signal.aborted) setMethods({ userId, value: null }); },
    );
    return () => controller.abort();
  }, [userId]);

  const current = methods?.userId === userId ? methods : null;
  const linked = (provider: string) => {
    if (current === null) return localize('Đang kiểm tra…', 'Checking…');
    if (current.value === null) return localize('Chưa kiểm tra được', 'Could not check');
    return current.value.providers.includes(provider) ? localize('Đã liên kết', 'Linked') : localize('Chưa liên kết', 'Not linked');
  };
  const email = current?.value?.providers.includes('email') && current.value.email ? current.value.email : linked('email');

  const openLocationSettings = () => {
    setLocationError(false);
    Linking.openSettings().catch(() => setLocationError(true));
  };
  const forget = async () => {
    if (!forgetLocations || forgetting === 'forgetLocationsBusy') return;
    setForgetting('forgetLocationsBusy');
    try {
      await forgetLocations();
      setForgetting('forgetLocationsDone');
    } catch {
      setForgetting('forgetLocationsFailed');
    }
  };
  const toggleAiSharing = () => {
    if (!aiConsent || aiConsent.status !== 'ready') return;
    setAiError(false);
    aiConsent.set(!aiConsent.granted).catch(() => setAiError(true));
  };
  const toMain = () => setView('main');
  const formatDate = (iso: string) => new Date(iso).toLocaleDateString(language === 'en' ? 'en-GB' : 'vi-VN');

  if (view === 'deleteAccount') return <AccountDeletionView api={accountDeletion} strings={strings} formatDate={formatDate} onBack={toMain} />;
  if (view === 'export') return <DataExportView api={dataExport} strings={strings} onBack={toMain} />;
  if (view === 'clear') return <ClearHistoryView strings={strings} onClear={onClearHistory} onBack={toMain} />;

  return (
    <SupportShell backLabel={strings.back} title={localize('Đăng nhập và bảo mật', 'Sign-in and security')} onBack={onBack}>
      <SupportSection title={localize('Cách đăng nhập', 'Sign-in methods')}>
        <SupportCard>
          <SupportRow leading={signInRowArt('phone')} title={localize('Số điện thoại', 'Phone number')} detail={phone || localize('Chưa liên kết', 'Not linked')} />
          <SupportRow leading={signInRowArt('email')} title="Email" detail={email} />
          <SupportRow leading={signInRowArt('google')} title="Google" detail={linked('google')} />
          <SupportRow leading={signInRowArt('apple')} title="Apple" detail={linked('apple')} />
        </SupportCard>
      </SupportSection>
      <SupportSection title={strings.privacy}>
        {locationError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{strings.locationOpenFailed}</Text> : null}
        {aiError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{strings.aiShareFailed}</Text> : null}
        {aiConsent ? <View {...noteTarget} style={styles.notice}>
          <Text style={styles.noticeText}>{strings.consentBody.join(' ')}</Text>
        </View> : null}
        <SupportCard>
          {Platform.OS === 'web' ? null : <SupportRow leading={rowArt('location')} title={strings.location} detail={strings.locationDetail} onPress={openLocationSettings} />}
          {aiConsent ? <GuideTarget id="ai-sharing"><SupportRow leading={rowArt('ai-share')} title={strings.aiShare} detail={aiConsent.status === 'loading' ? strings.aiShareLoading : strings.aiShareDetail} trailing={<LiquidSwitch accessibilityLabel={strings.aiShare} value={aiConsent.granted} onValueChange={toggleAiSharing} />} /></GuideTarget> : null}
          {forgetLocations ? <SupportRow leading={<RuleArt id="forget-location" />} title={strings.forgetLocations} detail={strings[forgetting]} onPress={() => { void forget(); }} /> : null}
          <SupportRow leading={rowArt('export-data')} title={strings.exportData} onPress={() => setView('export')} />
          <SupportRow leading={rowArt('clear-history')} title={strings.clearHistory} danger onPress={() => setView('clear')} />
        </SupportCard>
      </SupportSection>
      <SupportSection title={localize('Tài khoản', 'Account')}>
        <SupportCard>
          <SupportRow leading={rowArt('delete-account')} title={strings.deleteAccount} danger onPress={() => setView('deleteAccount')} />
        </SupportCard>
      </SupportSection>
    </SupportShell>
  );
}

const styles = StyleSheet.create({
  error: { color: colors.danger, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, marginBottom: metrics.sectionTitleGap, marginLeft: metrics.sectionTitleInset },
  notice: { borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, padding: metrics.rowPaddingHorizontal, marginBottom: metrics.sectionGap },
  noticeText: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  paragraph: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, marginBottom: metrics.sectionTitleGap, marginLeft: metrics.sectionTitleInset },
  actions: { gap: metrics.rowGap, marginTop: metrics.sectionGap },
  artImage: { width: metrics.rowArtSize, height: metrics.rowArtSize },
});
