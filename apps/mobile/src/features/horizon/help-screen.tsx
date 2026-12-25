import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { Image, Linking, StyleSheet, Text, TextInput, View, type TextStyle } from 'react-native';

import { trailSummary, type TrailGuide, type TrailRole } from '@/features/onboarding';
import { fieldText, Icon, PressScale } from '@/features/shared';
import { useLocalizedCopy, usePreferences } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { helpContent, supportEmail, type HelpContactId } from './content';
import { helpContactArt, helpFaqArt, helpGuideArt } from './help-art';
import { SupportCard, SupportEmpty, SupportRow, SupportSection, SupportShell, supportStyles } from './support-shell';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;
const webInputStyle = { outlineStyle: 'solid', outlineWidth: 0 } as const;

const mailBreaks = /(?=services@)|(?=@)/g;

type SupportOutcome = 'idle' | 'sending' | 'sent' | 'failed';

export type HelpGuides = { role: TrailRole; switching: boolean; onStart: (guide: TrailGuide) => void };

type Props = { onBack: () => void; onAskKael?: () => void; onSubmitSupport?: (key: string, subject: string, body: string) => Promise<void>; guides?: HelpGuides };

const memberGuides: readonly TrailGuide[] = ['client', 'worker', 'kael'];

const guideStrings = {
  vi: {
    section: 'Hướng dẫn sử dụng',
    titles: { client: 'Hướng dẫn cho Khách hàng', worker: 'Hướng dẫn cho Thợ', guest: 'Hướng dẫn cho Khách', kael: 'Hướng dẫn dùng Kael' },
    other: { client: 'Đổi sang vai trò Khách hàng rồi đi thử', worker: 'Đổi sang vai trò Thợ rồi đi thử' },
    switching: 'Đang đổi vai trò…',
  },
  en: {
    section: 'How to use NestScout',
    titles: { client: 'Customer guide', worker: 'Professional guide', guest: 'Guest guide', kael: 'Using Kael' },
    other: { client: 'Switch to Customer and try it', worker: 'Switch to Professional and try it' },
    switching: 'Switching role…',
  },
} as const;

export function HelpScreen({ onBack, onAskKael, onSubmitSupport, guides }: Props) {
  const localize = useLocalizedCopy();
  const { language } = usePreferences();
  const words = guideStrings[language];
  const [mailFailed, setMailFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [outcome, setOutcome] = useState<SupportOutcome>('idle');
  const submissionKey = useRef<string | null>(null);
  const feedbackSubject = localize("Phản hồi từ ứng dụng", "App feedback");
  const canSend = feedback.trim().length > 0 && outcome !== 'sending';
  const openMail = (letter = '') => {
    setMailFailed(false);
    Linking.openURL(`mailto:${supportEmail}${letter}`).catch(() => setMailFailed(true));
  };
  const send = async () => {
    if (!canSend) return;
    if (!onSubmitSupport) {
      openMail(`?subject=${encodeURIComponent(feedbackSubject)}&body=${encodeURIComponent(feedback.trim())}`);
      return;
    }
    submissionKey.current ??= randomUUID();
    setOutcome('sending');
    try {
      await onSubmitSupport(submissionKey.current, feedbackSubject, feedback.trim());
      submissionKey.current = null;
      setFeedback('');
      setOutcome('sent');
    } catch {
      setOutcome('failed');
    }
  };
  const edit = (value: string) => {
    setFeedback(value);
    if (outcome !== 'sending') setOutcome('idle');
    if (value !== '') submissionKey.current = null;
  };
  const openContact: Readonly<Record<HelpContactId, (() => void) | undefined>> = { kael: onAskKael, feedback: () => setFeedbackOpen(open => !open), email: () => openMail() };
  const { contacts, topics: allTopics } = helpContent(language);
  const needle = query.trim().toLocaleLowerCase(language);
  const topics = needle ? allTopics.filter(topic => `${topic.question} ${topic.answer}`.toLocaleLowerCase(language).includes(needle)) : allTopics;
  return (
    <SupportShell title={localize("Trợ giúp", "Help")} onBack={onBack}>
      <View style={styles.search}>
        <Icon name="search" size={metrics.searchIconSize} color={colors.searchIcon} />
        <TextInput
          accessibilityLabel={localize("Tìm trong trợ giúp", "Search help")}
          style={[fieldText.line, styles.searchInput, webInputStyle]}
          value={query}
          onChangeText={setQuery}
          placeholder={localize("Tìm câu hỏi...", "Search questions…")}
          placeholderTextColor={colors.searchPlaceholder}
          spellCheck={false}
          returnKeyType="search"
        />
      </View>
      <SupportSection>
        <View style={styles.contacts}>
          {contacts.map(contact => {
            const open = openContact[contact.id];
            return (
              <PressScale
                key={contact.id}
                accessibilityRole="button"
                accessibilityLabel={`${contact.label}, ${contact.detail}`}
                accessibilityState={{ disabled: open === undefined, expanded: contact.id === 'feedback' ? feedbackOpen : undefined }}
                disabled={open === undefined}
                onPress={open}
                style={[styles.contact, open === undefined && styles.contactIdle]}
                wrapperStyle={styles.contactWrapper}
              >
                <Image accessibilityIgnoresInvertColors source={helpContactArt[contact.id]} style={styles.contactArt} />
                <View style={styles.contactCopy}>
                  <Text style={styles.contactLabel}>{contact.label}</Text>
                  <Text style={styles.contactDetail}>{contact.id === 'email' ? contact.detail.replace(mailBreaks, '\u200b') : contact.detail}</Text>
                </View>
              </PressScale>
            );
          })}
        </View>
        {mailFailed ? <Text accessibilityLiveRegion="polite" style={[styles.formStatus, styles.mailStatus]}>{localize(`Chưa mở được ứng dụng email. Bạn gửi tới ${supportEmail} nhé.`, `Could not open your mail app. Please write to ${supportEmail}.`)}</Text> : null}
        {feedbackOpen ? (
          <View style={styles.form}>
            <TextInput accessibilityLabel={localize("Nội dung phản hồi", "Feedback message")} style={[fieldText.area, styles.feedbackInput, webInputStyle]} value={feedback} onChangeText={edit} placeholder={localize("Bạn muốn góp ý điều gì?", "What would you like to tell us?")} placeholderTextColor={colors.searchPlaceholder} multiline maxLength={4000} />
            {outcome === 'sent' ? <Text accessibilityLiveRegion="polite" style={styles.formStatus}>{localize("Đã gửi phản hồi. Cảm ơn bạn!", "Thanks, your feedback was sent.")}</Text> : null}
            {outcome === 'failed' ? <Text accessibilityLiveRegion="polite" style={styles.formStatus}>{localize("Chưa gửi được. Nội dung vẫn được giữ, hãy thử lại.", "Could not send. Your message is still here, try again.")}</Text> : null}
            {onSubmitSupport ? null : <Text style={styles.formStatus}>{localize("Bạn chưa đăng nhập nên App sẽ mở email soạn sẵn để bạn gửi.", "You are not signed in, so the App opens an email with your message ready to send.")}</Text>}
            <PressScale accessibilityRole="button" accessibilityLabel={localize("Gửi phản hồi", "Send feedback")} accessibilityState={{ disabled: !canSend }} disabled={!canSend} onPress={() => void send()} style={[supportStyles.primary, !canSend && styles.contactIdle]}>
              <Text style={supportStyles.primaryLabel}>{outcome === 'sending' ? localize('Đang gửi…', "Sending…") : onSubmitSupport ? localize('Gửi', "Send") : localize('Gửi qua email', "Send by email")}</Text>
            </PressScale>
          </View>
        ) : null}
      </SupportSection>
      {guides ? (
        <SupportSection title={words.section}>
          <SupportCard>
            {(guides.role === 'guest' ? [guides.role] : memberGuides).map(id => {
              const other = (id === 'client' || id === 'worker') && id !== guides.role ? id : null;
              const detail = other === null ? trailSummary(id, language) : guides.switching ? words.switching : words.other[other];
              return <SupportRow key={id} leading={<Image accessibilityIgnoresInvertColors source={helpGuideArt[id]} style={styles.guideArt} />} title={words.titles[id]} detail={detail} onPress={guides.switching ? undefined : () => guides.onStart(id)} />;
            })}
          </SupportCard>
        </SupportSection>
      ) : null}
      <SupportSection>
        <View style={styles.faqHead}>
          <Image accessibilityIgnoresInvertColors source={helpFaqArt} style={styles.faqArt} />
          <View style={styles.faqCopy}>
            <Text accessibilityRole="header" style={styles.faqTitle}>{localize("Câu hỏi thường gặp", "Frequently asked questions")}</Text>
            <Text style={styles.faqHint}>{localize("Chạm vào câu hỏi để xem trả lời", "Tap a question to see the answer")}</Text>
          </View>
        </View>
        {topics.length === 0 ? (
          <SupportEmpty art="search" title={localize("Không tìm thấy kết quả", "No results found")} body={localize("Thử từ khoá khác hoặc hỏi Kael.", "Try different words or ask Kael.")} />
        ) : (
          <SupportCard flush>
            {topics.map(topic => {
              const open = topic.id === openId;
              return (
                <View key={topic.id}>
                  <SupportRow
                    title={topic.question}
                    accessibilityState={{ expanded: open }}
                    onPress={() => setOpenId(open ? null : topic.id)}
                    trailing={<View style={open ? styles.chevronOpen : undefined}><Icon name="chevron" size={metrics.chevronSize} color={colors.chevron} /></View>}
                  />
                  {open ? <Text style={styles.answer}>{topic.answer}</Text> : null}
                </View>
              );
            })}
          </SupportCard>
        )}
      </SupportSection>
    </SupportShell>
  );
}

const styles = StyleSheet.create({
  search: { height: metrics.searchHeight, borderRadius: metrics.searchRadius, paddingHorizontal: metrics.searchPaddingHorizontal, backgroundColor: colors.searchFill, flexDirection: 'row', alignItems: 'center', gap: metrics.searchGap, marginBottom: metrics.searchMarginBottom },
  searchInput: { flex: 1, minWidth: 0, color: horizonColors.text, fontSize: metrics.searchFontSize, height: metrics.searchHeight },
  contacts: { flexDirection: 'row', gap: metrics.contactGap },
  form: { gap: metrics.supportFormGap, marginTop: metrics.feedbackGap },
  feedbackInput: { minHeight: metrics.feedbackMinHeight, borderRadius: metrics.contactRadius, paddingHorizontal: metrics.contactPadding, backgroundColor: colors.searchFill, color: horizonColors.text, fontSize: metrics.searchFontSize, lineHeight: metrics.feedbackLineHeight },
  formStatus: { color: horizonColors.muted, fontSize: metrics.contactDetailSize },
  mailStatus: { marginTop: metrics.feedbackGap },
  contactWrapper: { flex: 1 },
  contact: { flex: 1, minHeight: metrics.contactMinHeight, borderRadius: metrics.contactRadius, padding: metrics.contactPadding, backgroundColor: colors.cardFill, alignItems: 'center', gap: metrics.contactInnerGap },
  contactCopy: { alignItems: 'center' },
  contactIdle: { opacity: metrics.contactIdleOpacity },
  contactArt: { width: metrics.contactArtSize, height: metrics.contactArtSize },
  guideArt: { width: metrics.guideArtSize, height: metrics.guideArtSize },
  contactLabel: { textAlign: 'center', color: horizonColors.text, fontSize: metrics.contactLabelSize, fontWeight: metrics.contactLabelWeight },
  contactDetail: { textAlign: 'center', color: horizonColors.muted, fontSize: metrics.contactDetailSize, overflowWrap: 'anywhere' } as TextStyle,
  faqHead: { flexDirection: 'row', alignItems: 'center', gap: metrics.rowGap - metrics.faqArtOverhang, marginBottom: metrics.faqHeadGap, marginLeft: metrics.rowPaddingHorizontal - metrics.faqArtOverhang },
  faqArt: { width: metrics.faqArtSize, height: metrics.faqArtSize },
  faqCopy: { flex: 1, minWidth: 0, gap: metrics.rowDetailGap },
  faqTitle: { color: horizonColors.text, fontSize: metrics.faqTitleSize, fontWeight: metrics.sectionTitleWeight },
  faqHint: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  chevronOpen: { transform: [{ rotate: metrics.faqChevronRotation }] },
  answer: { color: horizonColors.muted, fontSize: metrics.faqAnswerSize, lineHeight: metrics.faqAnswerLineHeight, paddingLeft: metrics.faqAnswerInset, paddingRight: metrics.rowPaddingHorizontal, paddingBottom: metrics.faqAnswerPaddingBottom },
});
