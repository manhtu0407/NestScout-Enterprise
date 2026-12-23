import { useLocalizedCopy } from '@/lib/preferences-provider';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { storageSource, type StorageSource } from '@/lib/authenticated-rest';
import { useGlassAccessibility, type KaelQuestion } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { stripCitationMarkers } from './citation-markers';
import { splitWebSources, withoutWebSourceMarkers } from './web-sources';
import type { CitationResolver } from './citation-resolver';
import { ChatMessage } from './chat-message';
import { CitedReply } from './cited-reply';
import { KaelFace } from './kael-face';
import { KaelHazardReply, isKaelHazardReply } from './kael-hazard-reply';
import { kaelReplySession, replyStartsAt } from './kael-reply-pace';
import { KaelIncompleteNote } from './kael-run-panels';
import { MessageActions } from './message-actions';
import type { FeedbackKind, FeedbackReason } from './message-actions';
import { QuestionCard } from './question-card';
import { SelectionActions, selectionPrompt } from './selection-actions';
import type { SelectionAction } from './selection-actions';
import type { KaelChatMessage } from './use-kael-conversation';
import { openWebImage } from './stored-image';

const bubbles = horizonLayout.kaelHomeScreen;
const rich = horizonLayout.kaelRichReply;
const colors = horizonColors.kaelReply;

export type ReplyRowHandlers = {
  onCopy: (text: string) => Promise<boolean>;
  onRate: (message: KaelChatMessage, rating: FeedbackKind | null, reason: FeedbackReason | null) => Promise<boolean>;
  onRegenerate: (message: KaelChatMessage) => void;
  onSpeak: (id: string, text: string) => void;
  onToggleSelect: (id: string) => void;
  onAnswer: (answer: string) => void;
};

export type ReplyRowProps = {
  message: KaelChatMessage;
  running: boolean;
  latest: boolean;
  askedAt?: number;
  failureShown?: boolean;
  canRegenerate: boolean;
  canRetry: boolean;
  canRate: boolean;
  speechAvailable: boolean;
  speaking: boolean;
  speechFailed: boolean;
  canSelect: boolean;
  selecting: boolean;
  question: KaelQuestion | null;
  resolveCitations?: CitationResolver;
  handlers: ReplyRowHandlers;
};

function ConversationImage({ userId, mediaId, scene = false }: { userId: string; mediaId: string; scene?: boolean }) {
  const localize = useLocalizedCopy();
  const [source, setSource] = useState<{ key: string; value: StorageSource } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;
    const path = `${scene ? 'scene' : userId}/${mediaId}.png`;
    const load = async () => {
      const authenticated = await storageSource(userId, 'kael-media', path, mediaId, controller.signal);
      if (Platform.OS !== 'web') return authenticated;
      objectUrl = await openWebImage(authenticated, controller.signal);
      return objectUrl === null ? null : { uri: objectUrl, headers: {} };
    };
    void load().then(value => { if (!controller.signal.aborted && value) setSource({ key: `${userId}/${mediaId}`, value }); }, () => { if (!controller.signal.aborted) setFailedKey(`${userId}/${mediaId}`); });
    return () => { controller.abort(); if (objectUrl !== null) URL.revokeObjectURL(objectUrl); };
  }, [mediaId, scene, userId]);
  if (failedKey === `${userId}/${mediaId}`) return <Text style={styles.imageNotice}>{localize("Không thể tải ảnh đính kèm.", "Could not load the attached photo.")}</Text>;
  if (source?.key !== `${userId}/${mediaId}`) return <Text style={styles.imageNotice}>{localize("Đang tải ảnh…", "Loading photo…")}</Text>;
  return <Image source={source.value} accessibilityLabel={localize("Ảnh đính kèm", "Attached photo")} style={styles.image} onError={() => setFailedKey(`${userId}/${mediaId}`)}/>;
}

export const UserRow = memo(function UserRow({ message, userId }: { message: KaelChatMessage; userId?: string | null }) {
  const localize = useLocalizedCopy();
  const { mediaIds, localImageUris } = message;
  return <View style={styles.user}>
    {mediaIds !== undefined ? <View style={styles.photos}>{mediaIds.map((id, index) => {
      const uri = localImageUris?.[index];
      return uri !== undefined ? <Image key={id} source={{ uri }} accessibilityLabel={localize('Ảnh hiện trường', 'Scene photo')} style={styles.image}/>
        : userId ? <ConversationImage key={id} userId={userId} mediaId={id} scene/> : null;
    })}</View> : message.localImageUri
      ? <Image source={{ uri: message.localImageUri }} accessibilityLabel={localize('Ảnh đã chọn', 'Selected photo')} style={styles.image}/>
      : message.mediaId && userId ? <ConversationImage userId={userId} mediaId={message.mediaId}/> : null}
    {message.text !== '' && <ChatMessage role="user" text={message.text} sentAt={message.sentAt}/>}
    {message.imageDelivery && <Text style={styles.imageNotice} accessibilityLiveRegion="polite">{message.imageDelivery === 'uploading'
      ? localize('Đang tải ảnh lên…', 'Uploading photo…')
      : message.imageDelivery === 'admitting' ? localize('Đang gửi…', 'Sending…')
        : localize('Chưa xác nhận đã gửi. Vui lòng thử lại.', 'Could not confirm delivery. Please try again.')}</Text>}
  </View>;
});

function useReplyReveal({ message, latest, askedAt }: Pick<ReplyRowProps, 'message' | 'latest' | 'askedAt'>, hazard: boolean) {
  const { reduceMotion } = useGlassAccessibility();
  const { id, text, arrivedAt } = message;
  const [finished, setFinished] = useState(() => kaelReplySession.isShown(id));
  const [seen, setSeen] = useState(text);
  if (seen !== text) {
    setSeen(text);
    if (!text.startsWith(seen.trimEnd())) setFinished(true);
  }
  const revealing = arrivedAt !== undefined && latest && !finished && !hazard && !reduceMotion && !message.incomplete;
  useEffect(() => {
    if (arrivedAt !== undefined && !revealing) kaelReplySession.markShown(id);
  }, [arrivedAt, id, revealing]);
  const finish = useCallback(() => setFinished(true), []);
  const pace = useMemo(() => revealing ? { startsAt: replyStartsAt(arrivedAt, askedAt), onDone: finish } : undefined, [arrivedAt, askedAt, finish, revealing]);
  return { pace, revealing, finish };
}

export const ReplyRow = memo(function ReplyRow({ message, running, latest, askedAt, failureShown = false, canRegenerate, canRetry, canRate, speechAvailable, speaking, speechFailed, canSelect, selecting, question, resolveCitations, handlers }: ReplyRowProps) {
  const localize = useLocalizedCopy();
  const hazard = isKaelHazardReply(message.text);
  const { pace, revealing, finish } = useReplyReveal({ message, latest, askedAt }, hazard);
  const incomplete = message.incomplete === true;
  const settled = !incomplete && !running && !revealing;
  const spoken = splitWebSources(message.text).body;
  const mood = incomplete ? 'sad' : revealing ? 'think' : hazard ? 'alert' : 'smile';
  return <View style={styles.reply}>
    <View testID="kael-reply-text" onStartShouldSetResponder={() => revealing} onResponderRelease={finish}>
      {hazard ? <KaelHazardReply style={styles.replyText}/> : <CitedReply text={message.text} style={styles.replyText} streaming={running && !incomplete} incomplete={message.incomplete} resolve={resolveCitations} pace={pace}/>}
    </View>
    {!running && !(incomplete && failureShown) && <View style={styles.footer}>
      {latest && <KaelFace mood={mood}/>}
      <View style={styles.footerContent}>
        {incomplete && <View style={styles.failed}>
          <View style={styles.failedNote}><KaelIncompleteNote/></View>
          {canRetry && <Pressable accessibilityRole="button" onPress={() => handlers.onRegenerate(message)} style={({ pressed }) => [styles.retry, pressed && styles.retryPressed]}><Text style={styles.retryText}>{localize('Thử lại', 'Try again')}</Text></Pressable>}
        </View>}
        {settled && <MessageActions
          text={withoutWebSourceMarkers(message.text)}
          onCopy={handlers.onCopy}
          onFeedback={canRate ? (rating, reason) => handlers.onRate(message, rating, reason) : undefined}
          onRegenerate={canRegenerate ? () => handlers.onRegenerate(message) : undefined}
          speaking={speaking}
          speechFailed={speechFailed}
          onSpeak={speechAvailable ? () => handlers.onSpeak(message.id, spoken) : undefined}
          onSelect={canSelect ? () => handlers.onToggleSelect(message.id) : undefined}
          selecting={selecting}/>}
      </View>
    </View>}
    {selecting && canSelect && <SelectionActions text={stripCitationMarkers(spoken)} onAction={(action: SelectionAction, selection) => { handlers.onToggleSelect(message.id); handlers.onAnswer(selectionPrompt(action, selection)); }}/>}
    {question !== null && !revealing && <QuestionCard
      key={question.id}
      question={question.prompt}
      hint={question.date ? undefined : localize('Chọn một, hoặc tự ghi.', 'Pick one, or write your own.')}
      onSkip={() => handlers.onAnswer(localize('Bỏ qua câu này.', 'Skip this question.'))}
      options={question.options.map((label, index) => ({ id: String(index), label }))}
      date={question.date ? {} : undefined}
      onAnswer={handlers.onAnswer}/>}
  </View>;
});

const styles = StyleSheet.create({
  user: { alignItems: 'flex-end', gap: bubbles.replyGap },
  photos: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: horizonLayout.designKit.attachGap },
  image: { width: horizonLayout.designKit.attachConversation, height: horizonLayout.designKit.attachConversation, borderRadius: horizonLayout.designKit.attachRadius },
  imageNotice: { color: horizonColors.text, fontSize: bubbles.replyTextSize },
  reply: { alignSelf: 'stretch', paddingHorizontal: bubbles.replyInset, gap: bubbles.replyGap },
  footer: { flexDirection: 'row', alignItems: 'flex-start', gap: rich.endGap },
  footerContent: { flex: 1, minWidth: 0 },
  failed: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: rich.endGap },
  failedNote: { flexGrow: 1 },
  retry: { minHeight: rich.retryHeight, justifyContent: 'center', paddingHorizontal: rich.retryPadding, borderRadius: rich.retryRadius, backgroundColor: colors.optionFill },
  retryPressed: { opacity: horizonLayout.designKit.lockedOpacity },
  retryText: { color: colors.ink, fontSize: rich.retrySize, fontWeight: rich.labelWeight },
  replyText: { color: colors.soft, fontSize: bubbles.replyTextSize, lineHeight: bubbles.replyLineHeight },
});
