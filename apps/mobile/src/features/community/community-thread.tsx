import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon, PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { createComment, readComments, readPost, requestModeration, setHelpful, type CommunityErrorCode, type ModerationOutcome } from './community-api';
import { ageLabel, authorLine, PostCard } from './community-post-card';
import { ageOf, buildThreads, communityLimits, replyProblems, type CommunityComment, type CommunityPost } from './community-model';
import { Initials, Notice, PrimaryButton, ScreenHeader, errorCode, errorText, type Localize } from './community-ui';

const metrics = horizonLayout.supportScreens;
const community = horizonLayout.communityStyle;
const colors = horizonColors.supportScreens;

type Draft = { commentId: string; idempotencyKey: string; fingerprint: string };

function commentRejection(localize: Localize): string {
  return localize('Bình luận chưa đạt kiểm duyệt. Sửa rồi gửi lại.', 'The comment did not pass review. Edit it and send again.');
}

function CommentRow({ comment, localize, now, reply, onAuthor, onHelpful, onReply, onReport }: {
  comment: CommunityComment;
  localize: Localize;
  now: number;
  reply: boolean;
  onAuthor: () => void;
  onHelpful: () => void;
  onReply?: () => void;
  onReport: () => void;
}) {
  const age = ageLabel(ageOf(comment.createdAt, now), localize);
  return (
    <View style={[styles.comment, reply && styles.reply]}>
      <PressScale accessibilityRole="button" accessibilityLabel={comment.author.displayName} onPress={onAuthor} style={styles.commentHeader}>
        <Initials name={comment.author.displayName} />
        <View style={styles.commentCopy}>
          <Text style={styles.name} numberOfLines={1}>{comment.author.displayName}</Text>
          <Text style={styles.meta} numberOfLines={1}>{`${authorLine(comment.author, localize)} · ${age}`}</Text>
        </View>
      </PressScale>
      <Text style={styles.body}>{comment.body}</Text>
      <View style={styles.actions}>
        <PressScale accessibilityRole="button" accessibilityState={{ selected: comment.viewerHelpful }} accessibilityLabel={localize(`Hữu ích, ${comment.helpfulCount}`, `Helpful, ${comment.helpfulCount}`)} onPress={onHelpful} style={styles.action}>
          <Icon name="heart" size={16} color={comment.viewerHelpful ? colors.unreadIcon : horizonColors.muted} fill={comment.viewerHelpful ? colors.unreadIcon : 'none'} />
          <Text style={[styles.actionLabel, comment.viewerHelpful && styles.actionLabelActive]}>{`${comment.helpfulCount}`}</Text>
        </PressScale>
        {onReply ? (
          <PressScale accessibilityRole="button" accessibilityLabel={localize('Trả lời', 'Reply')} onPress={onReply} style={styles.action}>
            <Text style={styles.actionLabel}>{localize('Trả lời', 'Reply')}</Text>
          </PressScale>
        ) : null}
        <PressScale accessibilityRole="button" accessibilityLabel={localize('Báo cáo bình luận', 'Report comment')} onPress={onReport} style={styles.action}>
          <Text style={styles.actionLabel}>{localize('Báo cáo', 'Report')}</Text>
        </PressScale>
      </View>
    </View>
  );
}

export function PostThread({ userId, localize, postId, canWrite, onBack, onAuthor, onPostMenu, onCommentReport, onWriteBlocked }: {
  userId: string | null;
  localize: Localize;
  postId: string;
  canWrite: boolean;
  onBack: () => void;
  onAuthor: (authorId: string) => void;
  onPostMenu: (post: CommunityPost) => void;
  onCommentReport: (commentId: string) => void;
  onWriteBlocked: () => void;
}) {
  const [post, setPost] = useState<CommunityPost | null>(null);
  const [comments, setComments] = useState<CommunityComment[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [failure, setFailure] = useState<CommunityErrorCode | null>(null);
  const [replyTo, setReplyTo] = useState<CommunityComment | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'info' | 'danger' } | null>(null);
  const [now] = useState(() => Date.now());
  const draft = useRef<Draft | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([readPost(userId, postId, controller.signal), readComments(userId, postId, controller.signal)])
      .then(([loaded, thread]) => {
        setPost(loaded);
        setComments(thread);
        setStatus('ready');
      })
      .catch(caught => {
        if (controller.signal.aborted) return;
        setFailure(errorCode(caught));
        setStatus('error');
      });
    return () => controller.abort();
  }, [userId, postId]);

  const reload = async () => {
    const [loaded, thread] = await Promise.all([readPost(userId, postId, new AbortController().signal), readComments(userId, postId, new AbortController().signal)]);
    setPost(loaded);
    setComments(thread);
  };

  const toggleHelpful = (target: { id: string; viewerHelpful: boolean; helpfulCount: number }, kind: 'post' | 'comment') => {
    if (userId === null || !canWrite) {
      onWriteBlocked();
      return;
    }
    const next = !target.viewerHelpful;
    const apply = (on: boolean) => {
      if (kind === 'post') setPost(current => current && current.id === target.id ? { ...current, viewerHelpful: on, helpfulCount: current.helpfulCount + (on ? 1 : -1) } : current);
      else setComments(current => current.map(item => item.id === target.id ? { ...item, viewerHelpful: on, helpfulCount: item.helpfulCount + (on ? 1 : -1) } : item));
    };
    apply(next);
    setHelpful(userId, kind, target.id, next, new AbortController().signal).catch(() => {
      apply(!next);
      setNotice({ text: localize('Không lưu được lượt hữu ích. Thử lại.', 'Could not save the helpful mark. Try again.'), tone: 'danger' });
    });
  };

  const send = async () => {
    if (userId === null || !canWrite) {
      onWriteBlocked();
      return;
    }
    const problems = replyProblems(text);
    if (problems.length > 0) {
      setNotice({ text: localize(`Nhập nội dung từ 1 đến ${communityLimits.replyMax} ký tự.`, `Write 1 to ${communityLimits.replyMax} characters.`), tone: 'danger' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const trimmed = text.trim();
    const parentId = replyTo?.id ?? null;
    const fingerprint = JSON.stringify([postId, parentId, trimmed]);
    const current = draft.current?.fingerprint === fingerprint ? draft.current : { commentId: randomUUID(), idempotencyKey: randomUUID(), fingerprint };
    draft.current = current;
    const controller = new AbortController();
    try {
      await createComment(userId, { commentId: current.commentId, idempotencyKey: current.idempotencyKey, postId, parentId, body: trimmed }, controller.signal);
      const outcome: ModerationOutcome = await requestModeration(userId, 'comment', current.commentId, controller.signal).catch((): ModerationOutcome => 'pending');
      draft.current = null;
      if (outcome === 'rejected') {
        setNotice({ text: commentRejection(localize), tone: 'danger' });
        return;
      }
      setText('');
      setReplyTo(null);
      await reload().catch(() => setNotice({ text: localize('Đã gửi bình luận. Mở lại bài viết để xem.', 'Comment sent. Reopen the post to see it.'), tone: 'info' }));
    } catch (caught) {
      if (errorCode(caught) !== 'network') draft.current = null;
      setNotice({ text: errorText(errorCode(caught), localize), tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  if (status === 'loading') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <ScreenHeader title={localize('Bài viết', 'Post')} onBack={onBack} />
        <Text style={styles.empty}>{localize('Đang tải…', 'Loading…')}</Text>
      </SafeAreaView>
    );
  }

  if (status === 'error' || post === null) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <ScreenHeader title={localize('Bài viết', 'Post')} onBack={onBack} />
        <View style={styles.padded}>
          <Notice tone="danger" text={status === 'error' ? errorText(failure, localize) : localize('Bài viết này không còn hiển thị.', 'This post is no longer available.')} />
        </View>
      </SafeAreaView>
    );
  }

  const threads = buildThreads(comments);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScreenHeader title={localize('Bài viết', 'Post')} onBack={onBack} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <PostCard
          post={post}
          userId={userId}
          localize={localize}
          now={now}
          onAuthor={() => onAuthor(post.author.id)}
          onHelpful={() => toggleHelpful(post, 'post')}
          onMenu={post.author.id === userId ? undefined : () => onPostMenu(post)}
        />
        <Text style={styles.sectionTitle}>{localize(`Bình luận (${comments.length})`, `Comments (${comments.length})`)}</Text>
        {threads.length === 0 ? <Text style={styles.empty}>{localize('Chưa có bình luận.', 'No comments yet.')}</Text> : null}
        {threads.map(thread => (
          <View key={thread.comment.id} style={styles.thread}>
            <CommentRow
              comment={thread.comment}
              localize={localize}
              now={now}
              reply={false}
              onAuthor={() => onAuthor(thread.comment.author.id)}
              onHelpful={() => toggleHelpful(thread.comment, 'comment')}
              onReply={() => setReplyTo(thread.comment)}
              onReport={() => onCommentReport(thread.comment.id)}
            />
            {thread.replies.map(reply => (
              <CommentRow
                key={reply.id}
                comment={reply}
                localize={localize}
                now={now}
                reply
                onAuthor={() => onAuthor(reply.author.id)}
                onHelpful={() => toggleHelpful(reply, 'comment')}
                onReport={() => onCommentReport(reply.id)}
              />
            ))}
          </View>
        ))}
        {notice && notice.text !== '' ? <Notice tone={notice.tone} text={notice.text} /> : null}
      </ScrollView>
      <View style={styles.composer}>
        {replyTo ? (
          <View style={styles.replyingTo}>
            <Text style={styles.replyingLabel} numberOfLines={1}>{localize(`Trả lời ${replyTo.author.displayName}`, `Replying to ${replyTo.author.displayName}`)}</Text>
            <PressScale accessibilityRole="button" accessibilityLabel={localize('Hủy trả lời', 'Cancel reply')} onPress={() => setReplyTo(null)}>
              <Icon name="close" size={16} color={horizonColors.muted} />
            </PressScale>
          </View>
        ) : null}
        <View style={styles.inputRow}>
          <TextInput
            accessibilityLabel={localize('Viết bình luận', 'Write a comment')}
            value={text}
            onChangeText={setText}
            multiline
            placeholder={localize('Viết bình luận…', 'Write a comment…')}
            placeholderTextColor={horizonColors.muted}
            style={styles.input}
          />
          <PrimaryButton label={busy ? localize('Đang gửi…', 'Sending…') : localize('Gửi', 'Send')} disabled={busy || replyProblems(text).length > 0} onPress={send} />
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: horizonColors.bg },
  content: { paddingHorizontal: metrics.paddingHorizontal, paddingTop: community.space8, paddingBottom: community.space24 },
  padded: { paddingHorizontal: metrics.paddingHorizontal, paddingTop: community.space16 },
  sectionTitle: { color: colors.sectionTitle, fontSize: metrics.sectionTitleSize, fontWeight: metrics.sectionTitleWeight, marginBottom: community.space10 },
  empty: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, textAlign: 'center', marginTop: community.space20 },
  thread: { borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, padding: community.space12, marginBottom: community.space10 },
  comment: { gap: community.space8 },
  reply: { marginLeft: community.space36, marginTop: community.space10, paddingLeft: community.space12, borderLeftWidth: community.border2, borderLeftColor: colors.separator },
  commentHeader: { flexDirection: 'row', alignItems: 'center', gap: community.space10 },
  commentCopy: { flex: 1, minWidth: community.size0 },
  name: { color: horizonColors.text, fontSize: metrics.rowDetailSize, fontWeight: community.weightBold },
  meta: { color: horizonColors.muted, fontSize: community.metaSize, marginTop: community.space2 },
  body: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  actions: { flexDirection: 'row', gap: community.space18 },
  action: { flexDirection: 'row', alignItems: 'center', gap: community.space5, minHeight: community.size28 },
  actionLabel: { color: horizonColors.muted, fontSize: community.metaSize, fontWeight: community.weightSemibold },
  actionLabelActive: { color: colors.unreadIcon },
  composer: { borderTopWidth: community.border1, borderTopColor: colors.separator, paddingHorizontal: metrics.paddingHorizontal, paddingVertical: community.space10, gap: community.space8, backgroundColor: horizonColors.bg },
  replyingTo: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  replyingLabel: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, flex: 1 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: community.space10 },
  input: { flex: 1, maxHeight: community.size120, minHeight: community.size44, borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, paddingHorizontal: community.space12, paddingVertical: community.space10, color: horizonColors.text, fontSize: metrics.rowDetailSize },
});
