import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, BackHandler, Keyboard, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAccess } from '@/features/access';
import { acceptTerms, PressScale, readTermsAcceptance, RuleArt } from '@/features/shared';
import { usePreferences } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { legalDocument, type LegalDocumentId } from './legal-content';
import { LegalView } from './legal-view';
import { settingsStrings } from './settings-strings';
import { SupportCard, SupportRow, SupportSection, supportStyles } from './support-shell';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;

export const requiredTermsVersion = legalDocument('vi', 'terms').versionId;

const consentCopy = {
  vi: {
    title: 'Trước khi tiếp tục',
    intro: 'NestScout đã cập nhật luật cho Khách hàng và Thợ. Bạn đọc và đồng ý một lần cho phiên bản này.',
    points: [
      'Bạn từ đủ 18 tuổi, dù là Khách hàng hay Thợ.',
      'Tiền công và vật tư được tách riêng, Khách hàng duyệt trước khi làm.',
      'Khách hàng có 48 giờ để kiểm tra sau khi Thợ báo xong. Quá hạn mà không phản hồi thì đơn tự nghiệm thu.',
      'Khách hàng tự hủy được trước khi Thợ lên đường. Thợ hủy sát giờ hoặc không tới sẽ bị tính điểm.',
    ],
    check: 'Tôi đủ 18 tuổi và đồng ý với Điều khoản dịch vụ',
    confirm: 'Đồng ý và tiếp tục',
    saving: 'Đang lưu…',
    signOut: 'Đăng xuất',
    acceptError: 'Chưa lưu được sự đồng ý của bạn. Kiểm tra kết nối rồi thử lại.',
    signOutError: 'Chưa đăng xuất được. Kiểm tra kết nối rồi thử lại.',
  },
  en: {
    title: 'Before you continue',
    intro: 'NestScout has updated its rules for customers and workers. Read and agree once for this version.',
    points: [
      'You are at least 18, whether you are a customer or a worker.',
      'Labour and materials are listed separately, and the customer approves them before work starts.',
      'Customers have 48 hours to check the work after the worker reports it done. With no reply, the order is accepted automatically.',
      'Customers can cancel before the worker sets off. Workers who cancel late or do not show up receive conduct points.',
    ],
    check: 'I am at least 18 and agree to the Terms of Service',
    confirm: 'Agree and continue',
    saving: 'Saving…',
    signOut: 'Sign out',
    acceptError: 'Your agreement was not saved. Check your connection and try again.',
    signOutError: 'You are still signed in. Check your connection and try again.',
  },
} as const;

function TermsConsent({ onAccept, onSignOut }: { onAccept: () => Promise<void>; onSignOut: () => Promise<boolean> }) {
  const { language } = usePreferences();
  const copy = consentCopy[language];
  const strings = settingsStrings(language);
  const [reading, setReading] = useState<LegalDocumentId | null>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Keyboard.dismiss();
    if (Platform.OS === 'web') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setReading(null);
      return true;
    });
    return () => subscription.remove();
  }, []);

  const run = async (task: () => Promise<boolean>, failure: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const done = await task().catch(() => false);
    if (done) return;
    setBusy(false);
    setError(failure);
  };

  if (reading) return <LegalView id={reading} language={language} strings={strings} onBack={() => setReading(null)} />;
  const blocked = !checked || busy;
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      <View style={styles.head}>
        <RuleArt id="agreement" />
        <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
      </View>
      <Text style={styles.intro}>{copy.intro}</Text>
      <SupportSection>
        <SupportCard flush>
          {copy.points.map(point => <Text key={point} style={styles.point}>{point}</Text>)}
        </SupportCard>
      </SupportSection>
      <SupportSection>
        <SupportCard flush>
          <SupportRow title={strings.terms} onPress={() => setReading('terms')} />
          <SupportRow title={strings.privacyPolicy} onPress={() => setReading('privacy')} />
        </SupportCard>
      </SupportSection>
      <PressScale accessibilityRole="checkbox" accessibilityLabel={copy.check} accessibilityState={{ checked, disabled: busy }} aria-checked={checked} disabled={busy} onPress={() => setChecked(current => !current)} style={styles.choice}>
        <Text style={styles.mark}>{checked ? '☑' : '☐'}</Text>
        <Text style={styles.choiceLabel}>{copy.check}</Text>
      </PressScale>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <View style={styles.actions}>
        <PressScale accessibilityRole="button" accessibilityLabel={copy.confirm} accessibilityState={{ disabled: blocked, busy }} disabled={blocked} onPress={() => void run(() => onAccept().then(() => true), copy.acceptError)} style={[supportStyles.primary, blocked && styles.blocked]}>
          <Text style={supportStyles.primaryLabel}>{busy ? copy.saving : copy.confirm}</Text>
        </PressScale>
        <PressScale accessibilityRole="button" accessibilityLabel={copy.signOut} accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => void run(onSignOut, copy.signOutError)} style={supportStyles.secondary}>
          <Text style={supportStyles.secondaryLabel}>{copy.signOut}</Text>
        </PressScale>
      </View>
    </ScrollView>
  );
}

export function TermsGate({ children, hosts }: { children: ReactNode; hosts?: ReactNode }) {
  const { userId, identity, signOut } = useAccess();
  const owner = identity === 'verified' ? userId : null;
  const [pendingFor, setPendingFor] = useState<string | null>(null);
  const session = useRef<AbortController | null>(null);

  useEffect(() => {
    if (owner === null) return undefined;
    const controller = new AbortController();
    session.current = controller;
    let settled = false;
    let reading = false;
    const read = async () => {
      if (settled || reading) return;
      reading = true;
      try {
        const accepted = await readTermsAcceptance(owner, requiredTermsVersion, controller.signal);
        if (controller.signal.aborted) return;
        settled = true;
        setPendingFor(accepted ? null : owner);
      } catch {
        settled = false;
      } finally {
        reading = false;
      }
    };
    void read();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void read(); });
    return () => {
      controller.abort();
      subscription.remove();
    };
  }, [owner]);

  const accept = useCallback(async () => {
    const controller = session.current;
    if (owner === null || controller === null) throw new Error('No signed-in account');
    await acceptTerms(owner, requiredTermsVersion, controller.signal);
    if (!controller.signal.aborted) setPendingFor(null);
  }, [owner]);

  const required = owner !== null && pendingFor === owner;
  return (
    <>
      <View testID="terms-gate-app" style={styles.app} aria-hidden={required} accessibilityElementsHidden={required} importantForAccessibility={required ? 'no-hide-descendants' : 'auto'} pointerEvents={required ? 'none' : 'auto'}>
        {children}
      </View>
      {required ? (
        <SafeAreaView testID="terms-consent" accessibilityViewIsModal style={styles.overlay} edges={['top', 'bottom']}>
          <TermsConsent key={owner} onAccept={accept} onSignOut={() => signOut().then(outcome => outcome.ok)} />
        </SafeAreaView>
      ) : hosts}
    </>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1 },
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: horizonColors.bg },
  scroll: { flex: 1 },
  content: { paddingHorizontal: metrics.paddingHorizontal, paddingTop: metrics.contentPaddingTop, paddingBottom: metrics.scrollBottom },
  head: { flexDirection: 'row', alignItems: 'center', gap: metrics.headerGap },
  title: { flex: 1, minWidth: 0, color: horizonColors.text, fontSize: metrics.titleSize, lineHeight: metrics.titleLineHeight, fontWeight: metrics.titleWeight },
  intro: { color: horizonColors.muted, fontSize: metrics.subtitleSize, lineHeight: metrics.subtitleLineHeight, marginTop: metrics.headerGap, marginBottom: metrics.sectionGap },
  point: { color: horizonColors.text, fontSize: metrics.reviewTextSize, lineHeight: metrics.reviewTextLineHeight, paddingHorizontal: metrics.rowPaddingHorizontal, paddingVertical: metrics.rowPaddingVertical },
  choice: { minHeight: metrics.rowMinHeight, flexDirection: 'row', alignItems: 'center', gap: metrics.rowGap },
  mark: { color: horizonColors.text, fontSize: metrics.titleSize, lineHeight: metrics.titleLineHeight },
  choiceLabel: { flex: 1, minWidth: 0, color: horizonColors.text, fontSize: metrics.rowTitleSize, fontWeight: metrics.rowTitleWeight },
  error: { color: colors.danger, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  actions: { gap: metrics.primaryGap, marginTop: metrics.sectionTitleGap },
  blocked: { opacity: metrics.saveDisabledOpacity },
});
