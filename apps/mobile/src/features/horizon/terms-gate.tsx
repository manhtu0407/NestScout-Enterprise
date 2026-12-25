import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, BackHandler, Keyboard, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAccess } from '@/features/access';
import { acceptTerms, CheckMark, PressScale, readTermsAcceptance, RuleArt, type RuleArtId } from '@/features/shared';
import { usePreferences } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { legalDocument, type LegalDocumentId } from './legal-content';
import { LegalView } from './legal-view';
import { settingsStrings } from './settings-strings';
import { SupportCard, SupportRow, supportStyles } from './support-shell';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;
const parts = horizonLayout.ruleParts;

export const requiredTermsVersion = legalDocument('vi', 'terms').versionId;

type ConsentPoint = { art: RuleArtId; title: string; detail: string };

const consentCopy = {
  vi: {
    title: 'Trước khi tiếp tục',
    intro: 'NestScout đã cập nhật luật. Bạn chỉ cần đồng ý một lần cho phiên bản này.',
    points: [
      { art: 'adult', title: 'Từ đủ 18 tuổi', detail: 'Áp dụng cho cả Khách hàng và Thợ.' },
      { art: 'labour-quote', title: 'Tách tiền công và vật tư', detail: 'Khách hàng duyệt giá trước khi làm.' },
      { art: 'deadline', title: '48 giờ để kiểm tra', detail: 'Thợ báo xong mà Khách hàng không phản hồi thì đơn tự nghiệm thu.' },
      { art: 'late-withdrawal', title: 'Hủy đúng lúc', detail: 'Khách hàng tự hủy trước khi Thợ lên đường. Thợ hủy sát giờ hoặc không tới bị tính điểm.' },
    ] satisfies readonly ConsentPoint[],
    terms: 'Điều khoản',
    privacy: 'Quyền riêng tư',
    check: 'Tôi đủ 18 tuổi và đồng ý với Điều khoản dịch vụ',
    confirm: 'Đồng ý và tiếp tục',
    saving: 'Đang lưu…',
    signOut: 'Đăng xuất',
    acceptError: 'Chưa lưu được sự đồng ý của bạn. Kiểm tra kết nối rồi thử lại.',
    signOutError: 'Chưa đăng xuất được. Kiểm tra kết nối rồi thử lại.',
  },
  en: {
    title: 'Before you continue',
    intro: 'NestScout has updated its rules. You only need to agree once for this version.',
    points: [
      { art: 'adult', title: 'Aged 18 or over', detail: 'This applies to customers and workers.' },
      { art: 'labour-quote', title: 'Labour and materials shown apart', detail: 'Customers approve the price before work starts.' },
      { art: 'deadline', title: '48 hours to check the work', detail: 'Finished work is accepted automatically if the customer does not respond.' },
      { art: 'late-withdrawal', title: 'Cancel in good time', detail: 'Customers can cancel before the worker sets off. Workers who cancel late or do not show up receive points.' },
    ] satisfies readonly ConsentPoint[],
    terms: 'Terms',
    privacy: 'Privacy',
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
  const link = (id: LegalDocumentId, label: string, name: string) => (
    <PressScale accessibilityRole="button" accessibilityLabel={name} onPress={() => setReading(id)} wrapperStyle={styles.link} style={[supportStyles.secondary, styles.linkButton]}>
      <Text style={styles.linkLabel}>{label}</Text>
    </PressScale>
  );
  return (
    <View style={styles.sheet}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.head}>
          <RuleArt id="agreement" hero />
          <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
          <Text style={styles.intro}>{copy.intro}</Text>
        </View>
        <SupportCard>
          {copy.points.map(point => <SupportRow key={point.art} leading={<RuleArt id={point.art} />} title={point.title} detail={point.detail} />)}
        </SupportCard>
        <View style={styles.links}>
          {link('terms', copy.terms, strings.terms)}
          {link('privacy', copy.privacy, strings.privacyPolicy)}
        </View>
      </ScrollView>
      <View style={styles.actions}>
        <PressScale accessibilityRole="checkbox" accessibilityLabel={copy.check} accessibilityState={{ checked, disabled: busy }} aria-checked={checked} disabled={busy} onPress={() => setChecked(current => !current)} style={styles.choice}>
          <CheckMark checked={checked} />
          <Text style={styles.choiceLabel}>{copy.check}</Text>
        </PressScale>
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <PressScale accessibilityRole="button" accessibilityLabel={copy.confirm} accessibilityState={{ disabled: blocked, busy }} disabled={blocked} onPress={() => void run(() => onAccept().then(() => true), copy.acceptError)} style={[supportStyles.primary, blocked && styles.blocked]}>
          <Text style={supportStyles.primaryLabel}>{busy ? copy.saving : copy.confirm}</Text>
        </PressScale>
        <PressScale accessibilityRole="button" accessibilityLabel={copy.signOut} accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => void run(onSignOut, copy.signOutError)} style={styles.quiet}>
          <Text style={styles.quietLabel}>{copy.signOut}</Text>
        </PressScale>
      </View>
    </View>
  );
}

const TermsClearedContext = createContext(true);

export function useTermsCleared(): boolean {
  return useContext(TermsClearedContext);
}

export function TermsGate({ children, hosts }: { children: ReactNode; hosts?: ReactNode }) {
  const { userId, identity, signOut } = useAccess();
  const owner = identity === 'verified' ? userId : null;
  const [terms, setTerms] = useState<{ owner: string; accepted: boolean } | null>(null);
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
        setTerms({ owner, accepted });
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
    if (!controller.signal.aborted) setTerms({ owner, accepted: true });
  }, [owner]);

  const answered = owner !== null && terms?.owner === owner ? terms : null;
  const required = answered !== null && !answered.accepted;
  return (
    <TermsClearedContext.Provider value={owner === null || (answered !== null && answered.accepted)}>
      <View testID="terms-gate-app" style={styles.app} aria-hidden={required} accessibilityElementsHidden={required} importantForAccessibility={required ? 'no-hide-descendants' : 'auto'} pointerEvents={required ? 'none' : 'auto'}>
        {children}
      </View>
      {required ? (
        <SafeAreaView testID="terms-consent" accessibilityViewIsModal style={styles.overlay} edges={['top', 'bottom']}>
          <TermsConsent key={owner} onAccept={accept} onSignOut={() => signOut().then(outcome => outcome.ok)} />
        </SafeAreaView>
      ) : hosts}
    </TermsClearedContext.Provider>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1 },
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: horizonColors.bg },
  sheet: { flex: 1 },
  scroll: { flex: 1 },
  content: { gap: metrics.workerCardGap, paddingHorizontal: metrics.paddingHorizontal, paddingTop: metrics.contentPaddingTop, paddingBottom: parts.footPadding },
  head: { alignItems: 'center', gap: metrics.emptyGap, marginBottom: metrics.workerCardGap },
  title: { color: horizonColors.text, fontSize: metrics.titleSize, lineHeight: metrics.titleLineHeight, fontWeight: metrics.titleWeight, textAlign: 'center' },
  intro: { color: horizonColors.muted, fontSize: metrics.subtitleSize, lineHeight: metrics.subtitleLineHeight, textAlign: 'center' },
  links: { flexDirection: 'row', gap: metrics.buttonGap },
  link: { flex: 1 },
  linkButton: { minHeight: metrics.buttonHeight },
  linkLabel: { color: colors.secondaryLabel, fontSize: metrics.rowDetailSize, fontWeight: metrics.primaryWeight },
  choice: { flexDirection: 'row', alignItems: 'center', gap: parts.gap, minHeight: metrics.buttonHeight },
  choiceLabel: { flex: 1, minWidth: 0, color: horizonColors.text, fontSize: metrics.rowTitleSize, lineHeight: metrics.subtitleLineHeight, fontWeight: metrics.rowTitleWeight },
  error: { color: colors.danger, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  actions: { gap: metrics.primaryGap, paddingHorizontal: metrics.paddingHorizontal, paddingTop: metrics.workerCardGap, paddingBottom: metrics.sectionTitleGap, borderTopWidth: parts.hair, borderTopColor: colors.separator, backgroundColor: horizonColors.bg },
  quiet: { minHeight: metrics.buttonHeight, alignItems: 'center', justifyContent: 'center' },
  quietLabel: { color: horizonColors.muted, fontSize: metrics.primarySize, fontWeight: metrics.rowTitleWeight },
  blocked: { opacity: metrics.saveDisabledOpacity },
});
