import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { GuidePlayer, journeyGuideIds, journeyGuides, type GuideCapabilities, type JourneyGuideId, type OnboardingRole } from '@/features/onboarding';
import { Icon, PressScale } from '@/features/shared';
import { useLocalizedCopy, usePreferences } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { helpContent } from './content';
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
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [outcome, setOutcome] = useState<SupportOutcome>('idle');
  const submissionKey = useRef<string | null>(null);
  const canSend = subject.trim().length > 0 && message.trim().length > 0 && outcome !== 'sending';
  const send = async () => {
    if (!onSubmitSupport || !canSend) return;
    submissionKey.current ??= randomUUID();
    setOutcome('sending');
    try {
      await onSubmitSupport(submissionKey.current, subject.trim(), message.trim());
      submissionKey.current = null;
      setSubject('');
      setMessage('');
      setOutcome('sent');
    } catch {
      setOutcome('failed');
    }
  };
  const edit = (setter: (value: string) => void) => (value: string) => {
    setter(value);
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
          style={[styles.searchInput, webInputStyle]}
          value={query}
          onChangeText={setQuery}
          placeholder={localize("Tìm câu hỏi...", "Search questions…")}
          placeholderTextColor={colors.searchPlaceholder}
          spellCheck={false}
          returnKeyType="search"
        />
      </View>
      <SupportSection title={localize("Liên hệ", "Contact")}>
        <View style={styles.contacts}>
          {contacts.map(contact => {
            const available = contact.id === 'kael';
            return (
              <PressScale
                key={contact.id}
                accessibilityRole="button"
                accessibilityLabel={`${contact.label}, ${contact.detail}`}
                accessibilityState={{ disabled: !available }}
                disabled={!available}
                onPress={onAskKael}
                style={[styles.contact, !available && styles.contactIdle]}
                wrapperStyle={styles.contactWrapper}
              >
                <Icon name={contact.icon} size={metrics.contactIconSize} />
                <View style={styles.contactCopy}>
                  <Text style={styles.contactLabel}>{contact.label}</Text>
                  <Text style={styles.contactDetail}>{contact.detail}</Text>
                </View>
              </PressScale>
            );
          })}
        </View>
      </SupportSection>
      {guides ? (
        <SupportSection title={guideStrings[language].section}>
          <SupportCard>
            {journeyGuideIds.map(id => {
              const guide = journeyGuides[id];
              const locked = id === 'worker' && !guides.workerAccess;
              const detail = locked ? `${guide.summary[language]} · ${guideStrings[language].needsAccess}` : guide.summary[language];
              return <SupportRow key={id} icon={id === 'kael' ? 'chat' : id === 'worker' ? 'briefcase' : 'requests'} title={guide.title[language]} detail={detail} onPress={() => setPlaying(id)} />;
            })}
          </SupportCard>
        </SupportSection>
      ) : null}
      {onReplayTour ? (
        <SupportSection title={localize("Làm quen", "Getting started")}>
          <SupportCard>
            <SupportRow icon="home" title={localize("Xem lại hướng dẫn làm quen", "Replay the introduction")} detail={localize("Giới thiệu nhanh cách dùng NestScout và Kael", "A quick guide to NestScout and Kael")} onPress={onReplayTour} />
          </SupportCard>
        </SupportSection>
      ) : null}
      {onSubmitSupport ? (
        <SupportSection title={localize("Gửi yêu cầu hỗ trợ", "Send a support request")}>
          <View style={styles.form}>
            <TextInput accessibilityLabel={localize("Chủ đề hỗ trợ", "Support request subject")} style={[styles.formInput, webInputStyle]} value={subject} onChangeText={edit(setSubject)} placeholder={localize("Chủ đề", "Subject")} placeholderTextColor={colors.searchPlaceholder} maxLength={120} />
            <TextInput accessibilityLabel={localize("Nội dung hỗ trợ", "Support request message")} style={[styles.formInput, styles.formBody, webInputStyle]} value={message} onChangeText={edit(setMessage)} placeholder={localize("Mô tả vấn đề bạn gặp", "Describe the problem")} placeholderTextColor={colors.searchPlaceholder} multiline maxLength={4000} textAlignVertical="top" />
            {outcome === 'sent' ? <Text accessibilityLiveRegion="polite" style={styles.formStatus}>{localize("Đã gửi yêu cầu hỗ trợ. Chúng tôi sẽ phản hồi sớm.", "Your support request was sent. We will get back to you soon.")}</Text> : null}
            {outcome === 'failed' ? <Text accessibilityLiveRegion="polite" style={styles.formStatus}>{localize("Chưa gửi được. Nhấn Gửi để thử lại, nội dung vẫn được giữ.", "Could not send your request. Your message is still here. Tap Send to try again.")}</Text> : null}
            <PressScale accessibilityRole="button" accessibilityLabel={localize("Gửi yêu cầu hỗ trợ", "Send a support request")} accessibilityState={{ disabled: !canSend }} disabled={!canSend} onPress={() => void send()} style={[supportStyles.primary, !canSend && styles.contactIdle]}>
              <Text style={supportStyles.primaryLabel}>{outcome === 'sending' ? localize('Đang gửi…', "Sending…") : localize('Gửi', "Send")}</Text>
            </PressScale>
          </View>
        </SupportSection>
      ) : null}
      <SupportSection title={localize("Câu hỏi thường gặp", "Frequently asked questions")}>
        {topics.length === 0 ? (
          <SupportEmpty icon="search" title={localize("Không tìm thấy kết quả", "No results found")} body={localize("Thử từ khoá khác hoặc hỏi Kael.", "Try different words or ask Kael.")} />
        ) : (
          <SupportCard>
            {topics.map(topic => {
              const open = topic.id === openId;
              return (
                <View key={topic.id}>
                  <SupportRow
                    icon="help"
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
  form: { gap: metrics.supportFormGap },
  formInput: { borderRadius: metrics.searchRadius, paddingHorizontal: metrics.searchPaddingHorizontal, backgroundColor: colors.searchFill, color: horizonColors.text, fontSize: metrics.searchFontSize, minHeight: metrics.searchHeight },
  formBody: { minHeight: metrics.supportBodyMinHeight, paddingTop: metrics.supportFormGap },
  formStatus: { color: horizonColors.muted, fontSize: metrics.contactDetailSize },
  contactWrapper: { flex: 1 },
  contact: { minHeight: metrics.contactMinHeight, borderRadius: metrics.contactRadius, padding: metrics.contactPadding, backgroundColor: colors.cardFill, alignItems: 'center', justifyContent: 'center', gap: metrics.contactInnerGap },
  contactCopy: { alignItems: 'center' },
  contactIdle: { opacity: metrics.contactIdleOpacity },
  contactLabel: { textAlign: 'center', color: horizonColors.text, fontSize: metrics.contactLabelSize, fontWeight: metrics.contactLabelWeight },
  contactDetail: { textAlign: 'center', color: horizonColors.muted, fontSize: metrics.contactDetailSize },
  chevronOpen: { transform: [{ rotate: metrics.faqChevronRotation }] },
  answer: { color: horizonColors.muted, fontSize: metrics.faqAnswerSize, lineHeight: metrics.faqAnswerLineHeight, paddingLeft: metrics.faqAnswerInset, paddingRight: metrics.rowPaddingHorizontal, paddingBottom: metrics.faqAnswerPaddingBottom },
});
