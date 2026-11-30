import { memo, useEffect, useState } from 'react';
import { Image, Platform, StyleSheet, Text, View } from 'react-native';
import { storageSource, type StorageSource } from '@/lib/authenticated-rest';
import type { KaelQuestion } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { stripCitationMarkers } from './citation-markers';
import { splitWebSources, withoutWebSourceMarkers } from './web-sources';
import type { CitationResolver } from './citation-resolver';
import { ChatMessage } from './chat-message';
import { CitedReply } from './cited-reply';
import { KaelIncompleteNote } from './kael-run-panels';
import { MessageActions } from './message-actions';
import type { FeedbackKind, FeedbackReason } from './message-actions';
import { QuestionCard } from './question-card';
import { SelectionActions, selectionPrompt } from './selection-actions';
import type { SelectionAction } from './selection-actions';
import type { KaelChatMessage } from './use-kael-conversation';

const bubbles = horizonLayout.kaelHomeScreen;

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
  canRegenerate: boolean;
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

function ConversationImage({ userId, mediaId }: { userId: string; mediaId: string }) {
  const [source, setSource] = useState<{ key: string; value: StorageSource } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;
    const path = `${userId}/${mediaId}.png`;
    const load = async () => {
      const authenticated = await storageSource(userId, 'kael-media', path, mediaId, controller.signal);
      if (Platform.OS !== 'web') return authenticated;
      const response = await fetch(authenticated.uri, { headers: authenticated.headers, signal: controller.signal });
      if (!response.ok) throw new Error('image unavailable');
      const blob = await response.blob();
      if (controller.signal.aborted) return null;
      objectUrl = URL.createObjectURL(blob);
      return { uri: objectUrl, headers: {} };
    };
    void load().then(value => { if (!controller.signal.aborted && value) setSource({ key: `${userId}/${mediaId}`, value }); }, () => { if (!controller.signal.aborted) setFailedKey(`${userId}/${mediaId}`); });
    return () => { controller.abort(); if (objectUrl !== null) URL.revokeObjectURL(objectUrl); };
  }, [mediaId, userId]);
  if (failedKey === `${userId}/${mediaId}`) return <Text style={styles.imageNotice}>Không thể tải ảnh đính kèm.</Text>;
  if (source?.key !== `${userId}/${mediaId}`) return <Text style={styles.imageNotice}>Đang tải ảnh…</Text>;
  return <Image source={source.value} accessibilityLabel="Ảnh đính kèm" style={styles.image} onError={() => setFailedKey(`${userId}/${mediaId}`)}/>;
}

export const UserRow = memo(function UserRow({ message, userId }: { message: KaelChatMessage; userId?: string | null }) {
  return <View style={styles.user}>
    {message.localImageUri
      ? <Image source={{ uri: message.localImageUri }} accessibilityLabel="Ảnh đã chọn" style={styles.image}/>
      : message.mediaId && userId ? <ConversationImage userId={userId} mediaId={message.mediaId}/> : null}
    {message.text !== '' && <ChatMessage role="user" text={message.text} sentAt={message.sentAt}/>}
    {message.imageDelivery && <Text style={styles.imageNotice} accessibilityLiveRegion="polite">{message.imageDelivery === 'uploading'
      ? 'Đang tải ảnh lên…' : message.imageDelivery === 'admitting' ? 'Đang gửi…' : 'Chưa xác nhận đã gửi. Bản nháp vẫn còn.'}</Text>}
  </View>;
});

export const ReplyRow = memo(function ReplyRow({ message, running, canRegenerate, canRate, speechAvailable, speaking, speechFailed, canSelect, selecting, question, resolveCitations, handlers }: ReplyRowProps) {
  const settled = !message.incomplete && !running;
  const spoken = splitWebSources(message.text).body;
  return <View style={styles.reply}>
    <CitedReply text={message.text} style={styles.replyText} streaming={running && !message.incomplete} incomplete={message.incomplete} resolve={resolveCitations}/>
    {message.incomplete && <KaelIncompleteNote/>}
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
    {selecting && canSelect && <SelectionActions text={stripCitationMarkers(spoken)} onAction={(action: SelectionAction, selection) => { handlers.onToggleSelect(message.id); handlers.onAnswer(selectionPrompt(action, selection)); }}/>}
    {question !== null && <QuestionCard
      key={question.id}
      question={question.prompt}
      options={question.options.map((label, index) => ({ id: String(index), label }))}
      date={question.date ? {} : undefined}
      onAnswer={handlers.onAnswer}/>}
  </View>;
});

const styles = StyleSheet.create({
  user: { alignItems: 'flex-end', gap: bubbles.replyGap },
  image: { width: horizonLayout.designKit.attachConversation, height: horizonLayout.designKit.attachConversation, borderRadius: horizonLayout.designKit.attachRadius },
  imageNotice: { color: horizonColors.text, fontSize: bubbles.replyTextSize },
  reply: { alignSelf: 'stretch', paddingHorizontal: bubbles.replyInset, gap: bubbles.replyGap },
  replyText: { color: horizonColors.text, fontSize: bubbles.replyTextSize, lineHeight: bubbles.replyLineHeight },
});
