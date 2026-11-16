import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { KaelQuestion } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { stripCitationMarkers } from './citation-markers';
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

export const UserRow = memo(function UserRow({ message }: { message: KaelChatMessage }) {
  return <ChatMessage role="user" text={message.text} sentAt={message.sentAt}/>;
});

export const ReplyRow = memo(function ReplyRow({ message, running, canRegenerate, canRate, speechAvailable, speaking, speechFailed, canSelect, selecting, question, resolveCitations, handlers }: ReplyRowProps) {
  const settled = !message.incomplete && !running;
  return <View style={styles.reply}>
    <CitedReply text={message.text} style={styles.replyText} streaming={running && !message.incomplete} incomplete={message.incomplete} resolve={resolveCitations}/>
    {message.incomplete && <KaelIncompleteNote/>}
    {settled && <MessageActions
      text={message.text}
      onCopy={handlers.onCopy}
      onFeedback={canRate ? (rating, reason) => handlers.onRate(message, rating, reason) : undefined}
      onRegenerate={canRegenerate ? () => handlers.onRegenerate(message) : undefined}
      speaking={speaking}
      speechFailed={speechFailed}
      onSpeak={speechAvailable ? () => handlers.onSpeak(message.id, message.text) : undefined}
      onSelect={canSelect ? () => handlers.onToggleSelect(message.id) : undefined}
      selecting={selecting}/>}
    {selecting && canSelect && <SelectionActions text={stripCitationMarkers(message.text)} onAction={(action: SelectionAction, selection) => { handlers.onToggleSelect(message.id); handlers.onAnswer(selectionPrompt(action, selection)); }}/>}
    {question !== null && <QuestionCard
      key={question.id}
      question={question.prompt}
      options={question.options.map((label, index) => ({ id: String(index), label }))}
      date={question.date ? {} : undefined}
      onAnswer={handlers.onAnswer}/>}
  </View>;
});

const styles = StyleSheet.create({
  reply: { alignSelf: 'stretch', paddingHorizontal: bubbles.replyInset, gap: bubbles.replyGap },
  replyText: { color: horizonColors.text, fontSize: bubbles.replyTextSize, lineHeight: bubbles.replyLineHeight },
});
