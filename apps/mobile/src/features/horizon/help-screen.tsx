import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { Image, StyleSheet, Text, TextInput, View, type TextStyle } from 'react-native';

import { GuidePlayer, journeyGuideIds, journeyGuides, type GuideCapabilities, type JourneyGuideId, type OnboardingRole } from '@/features/onboarding';
import { fieldText, Icon, PressScale } from '@/features/shared';
import { useLocalizedCopy, usePreferences } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { helpContent } from './content';
import { helpContactArt, helpFaqArt, helpGuideArt, helpIntroArt } from './help-art';
import { SupportCard, SupportEmpty, SupportRow, SupportSection, SupportShell, supportStyles } from './support-shell';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;
const webInputStyle = { outlineStyle: 'solid', outlineWidth: 0 } as const;

type SupportOutcome = 'idle' | 'sending' | 'sent' | 'failed';

export type HelpGuides = { role: OnboardingRole; workerAccess: boolean; capabilities?: GuideCapabilities; onOpenSection: (sectionId: string) => void };

type Props = { onBack: () => void; onAskKael?: () => void; onReplayTour?: () => void; onSubmitSupport?: (key: string, subject: string, body: string) => Promise<void>; guides?: HelpGuides };

const guideStrings = {
  vi: { section: 'Hướng dẫn chi tiết', needsAccess: 'Cần quyền Thợ để dùng' },
  en: { section: 'Detailed guides', needsAccess: 'Needs service pro access to use' },
} as const;

export function HelpScreen({ onBack, onAskKael, onReplayTour, onSubmitSupport, guides }: Props) {
  const localize = useLocalizedCopy();
  const { language } = usePreferences();
  const [playing, setPlaying] = useState<JourneyGuideId | null>(null);
  const playingGuide = playing === null ? null : journeyGuides[playing];
  const actionsEnabled = guides !== undefined && playing !== null && (playing === 'kael' || playing === guides.role);
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [outcome, setOutcome] = useState<SupportOutcome>('idle');
  const submissionKey = useRef<string | null>(null);
  const feedbackSubject = localize("Phản hồi từ ứng dụng", "App feedback");
  const canSend = feedback.trim().length > 0 && outcome !== 'sending';
  const send = async () => {
    if (!onSubmitSupport || !canSend) return;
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
  const { contacts, topics: allTopics } = helpContent(language);
  const needle = query.trim().toLocaleLowerCase(language);
  const topics = needle ? allTopics.filter(topic => `${topic.question} ${topic.answer}`.toLocaleLowerCase(language).includes(needle)) : allTopics;
  return (
    <>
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
            const available = contact.id === 'kael' || (contact.id === 'feedback' && onSubmitSupport !== undefined);
            return (
              <PressScale
                key={contact.id}
                accessibilityRole="button"
                accessibilityLabel={`${contact.label}, ${contact.detail}`}
                accessibilityState={{ disabled: !available, expanded: contact.id === 'feedback' ? feedbackOpen : undefined }}
                disabled={!available}
                onPress={contact.id === 'feedback' ? () => setFeedbackOpen(open => !open) : onAskKael}
                style={[styles.contact, !available && styles.contactIdle]}
                wrapperStyle={styles.contactWrapper}
              >
                <Image accessibilityIgnoresInvertColors source={helpContactArt[contact.id]} style={styles.contactArt} />
                <View style={styles.contactCopy}>
                  <Text style={styles.contactLabel}>{contact.label}</Text>
                  <Text style={styles.contactDetail}>{contact.detail}</Text>
                </View>
              </PressScale>
            );
          })}
        </View>
        {feedbackOpen && onSubmitSupport ? (
          <View style={styles.form}>
            <TextInput accessibilityLabel={localize("Nội dung phản hồi", "Feedback message")} style={[fieldText.area, styles.feedbackInput, webInputStyle]} value={feedback} onChangeText={edit} placeholder={localize("Bạn muốn góp ý điều gì?", "What would you like to tell us?")} placeholderTextColor={colors.searchPlaceholder} multiline maxLength={4000} />
            {outcome === 'sent' ? <Text accessibilityLiveRegion="polite" style={styles.formStatus}>{localize("Đã gửi phản hồi. Cảm ơn bạn!", "Thanks, your feedback was sent.")}</Text> : null}
            {outcome === 'failed' ? <Text accessibilityLiveRegion="polite" style={styles.formStatus}>{localize("Chưa gửi được. Nội dung vẫn được giữ, hãy thử lại.", "Could not send. Your message is still here, try again.")}</Text> : null}
            <PressScale accessibilityRole="button" accessibilityLabel={localize("Gửi phản hồi", "Send feedback")} accessibilityState={{ disabled: !canSend }} disabled={!canSend} onPress={() => void send()} style={[supportStyles.primary, !canSend && styles.contactIdle]}>
              <Text style={supportStyles.primaryLabel}>{outcome === 'sending' ? localize('Đang gửi…', "Sending…") : localize('Gửi', "Send")}</Text>
            </PressScale>
          </View>
        ) : null}
      </SupportSection>
      {guides ? (
        <SupportSection title={guideStrings[language].section}>
          <SupportCard>
            {journeyGuideIds.map(id => {
              const guide = journeyGuides[id];
              const locked = id === 'worker' && !guides.workerAccess;
              const detail = locked ? guideStrings[language].needsAccess : guide.summary[language];
              return <SupportRow key={id} leading={<Image accessibilityIgnoresInvertColors source={helpGuideArt[id]} style={styles.guideArt} />} title={guide.title[language]} detail={detail} onPress={() => setPlaying(id)} />;
            })}
          </SupportCard>
        </SupportSection>
      ) : null}
      {onReplayTour ? (
        <SupportSection title={localize("Làm quen", "Getting started")}>
          <SupportCard>
            <SupportRow leading={<Image accessibilityIgnoresInvertColors source={helpIntroArt} style={styles.guideArt} />} title={localize("Xem lại hướng dẫn làm quen", "Replay the introduction")} detail={localize("Giới thiệu NestScout và Kael", "Quick tour of NestScout and Kael")} onPress={onReplayTour} />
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
    <GuidePlayer guide={playingGuide} language={language} actionsEnabled={actionsEnabled} capabilities={guides?.capabilities} onClose={() => setPlaying(null)} onOpenSection={target => guides?.onOpenSection(target)} />
    </>
  );
}

const styles = StyleSheet.create({
  search: { height: metrics.searchHeight, borderRadius: metrics.searchRadius, paddingHorizontal: metrics.searchPaddingHorizontal, backgroundColor: colors.searchFill, flexDirection: 'row', alignItems: 'center', gap: metrics.searchGap, marginBottom: metrics.searchMarginBottom },
  searchInput: { flex: 1, minWidth: 0, color: horizonColors.text, fontSize: metrics.searchFontSize, height: metrics.searchHeight },
  contacts: { flexDirection: 'row', gap: metrics.contactGap },
  form: { gap: metrics.supportFormGap, marginTop: metrics.feedbackGap },
  feedbackInput: { minHeight: metrics.feedbackMinHeight, borderRadius: metrics.contactRadius, paddingHorizontal: metrics.contactPadding, backgroundColor: colors.searchFill, color: horizonColors.text, fontSize: metrics.searchFontSize, lineHeight: metrics.feedbackLineHeight },
  formStatus: { color: horizonColors.muted, fontSize: metrics.contactDetailSize },
  contactWrapper: { flex: 1 },
  contact: { flex: 1, minHeight: metrics.contactMinHeight, borderRadius: metrics.contactRadius, padding: metrics.contactPadding, backgroundColor: colors.cardFill, alignItems: 'center', justifyContent: 'center', gap: metrics.contactInnerGap },
  contactCopy: { alignItems: 'center' },
  contactIdle: { opacity: metrics.contactIdleOpacity },
  contactArt: { width: metrics.contactArtSize, height: metrics.contactArtSize },
  guideArt: { width: metrics.guideArtSize, height: metrics.guideArtSize },
  contactLabel: { textAlign: 'center', color: horizonColors.text, fontSize: metrics.contactLabelSize, fontWeight: metrics.contactLabelWeight },
  contactDetail: { textAlign: 'center', color: horizonColors.muted, fontSize: metrics.contactDetailSize, overflowWrap: 'anywhere' } as TextStyle,
  faqHead: { flexDirection: 'row', alignItems: 'center', gap: metrics.rowGap, marginBottom: metrics.faqHeadGap, marginLeft: metrics.sectionTitleInset },
  faqArt: { width: metrics.faqArtSize, height: metrics.faqArtSize },
  faqCopy: { flex: 1, minWidth: 0, gap: metrics.rowDetailGap },
  faqTitle: { color: horizonColors.text, fontSize: metrics.faqTitleSize, fontWeight: metrics.sectionTitleWeight },
  faqHint: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  chevronOpen: { transform: [{ rotate: metrics.faqChevronRotation }] },
  answer: { color: horizonColors.muted, fontSize: metrics.faqAnswerSize, lineHeight: metrics.faqAnswerLineHeight, paddingLeft: metrics.faqAnswerInset, paddingRight: metrics.rowPaddingHorizontal, paddingBottom: metrics.faqAnswerPaddingBottom },
});
