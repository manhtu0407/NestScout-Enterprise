import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { Animated, Dimensions, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance, Image } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ComposerMenu, usePopoverAnchor, type ComposerMenuAnchor, type ComposerMenuItem } from '@/features/horizon';
import { fieldText, GlassSurface, Icon, PressScale, useGlassAccessibility } from '@/features/shared';
import { nativeDriver } from '@/lib/native-driver';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { createComment, readComments, readPost, requestModeration, setHelpful, type CommunityErrorCode, type ModerationOutcome } from './community-api';
import { AuthorAvatar } from './community-author-avatar';
import { ageLabel, authorLine, PostCard, PostSkeleton } from './community-post-card';
import { ageOf, buildThreads, composeBody, replyProblems, type CommunityComment, type CommunityPost, type CommunityStickerId } from './community-model';
import { ActionButton, Arrival, Notice, ScreenHeader, errorCode, errorText, type Localize } from './community-ui';
import { photoToolImage, stickerToolImage } from './community-art';
import { CommunityBody, StickerAttachment, StickerPicker } from './community-sticker';

const metrics = horizonLayout.supportScreens;
const community = horizonLayout.communityStyle;
const chatInput = horizonLayout.chatComposer;
const composerMenu = horizonLayout.composerMenu;
const colors = horizonColors.supportScreens;

type Draft = { commentId: string; idempotencyKey: string; fingerprint: string };
type ReplyTarget = { commentId: string; parentId: string; authorName: string };
type NoticeState = { text: string; tone: 'info' | 'danger' };

function mentionOf(name: string): string {
  return `@${name} `;
}

function bodyOf(next: string, mention: string): string {
  if (next.startsWith(mention)) return next.slice(mention.length);
  if (mention.startsWith(next)) return '';
  return next;
}

function commentRejection(localize: Localize): string {
  return localize('Bình luận chưa đạt kiểm duyệt. Sửa rồi gửi lại.', 'The comment did not pass review. Edit it and send again.');
}

function CommentRow({ comment, viewerId, localize, now, hasNext, onAuthor, onHelpful, onReply, onReport }: {
  comment: CommunityComment;
  viewerId: string | null;
  localize: Localize;
  now: number;
  hasNext: boolean;
  onAuthor: () => void;
  onHelpful: () => void;
  onReply: () => void;
  onReport: () => void;
}) {
  const age = ageLabel(ageOf(comment.createdAt, now), localize);
  return (
    <View style={styles.commentRow}>
      <View style={styles.rail}>
        <PressScale accessibilityRole="button" accessibilityLabel={comment.author.displayName} onPress={onAuthor}>
          <AuthorAvatar author={comment.author} viewerId={viewerId} size={community.size36} />
        </PressScale>
        {hasNext ? <View style={styles.connector} /> : null}
      </View>
      <View style={styles.commentMain}>
        <View style={styles.header}>
          <Text style={styles.title} numberOfLines={1}>
            <Text style={styles.name}>{comment.author.displayName}</Text>
            <Text style={styles.age}>{` ${age}`}</Text>
          </Text>
          <PressScale accessibilityRole="button" accessibilityLabel={localize('Báo cáo bình luận', 'Report comment')} onPress={onReport} style={styles.more}>
            <Icon name="more" size={community.iconSize16} color={horizonColors.muted} />
          </PressScale>
        </View>
        <Text style={styles.meta} numberOfLines={1}>{authorLine(comment.author, localize)}</Text>
        <CommunityBody body={comment.body} localize={localize} style={styles.body} />
        <View style={styles.actions}>
          <ActionButton
            name="heart"
            label={localize(`Hữu ích, ${comment.helpfulCount}`, `Helpful, ${comment.helpfulCount}`)}
            count={comment.helpfulCount}
            active={comment.viewerHelpful}
            activeColor={colors.danger}
            onPress={onHelpful}
            iconSize={community.iconSize18}
          />
          <PressScale accessibilityRole="button" accessibilityLabel={localize('Trả lời', 'Reply')} onPress={onReply} style={styles.replyAction}>
            <Text style={styles.replyLabel}>{localize('Trả lời', 'Reply')}</Text>
          </PressScale>
        </View>
      </View>
    </View>
  );
}

const webInputStyle = Platform.select({ web: { outlineStyle: 'solid', outlineWidth: 0, caretColor: horizonColors.text } as const, default: undefined });

function ReplyComposer({ text, mention, autoFocus, canSend, notice, sticker, localize, onChangeText, onSticker, onSend, onUnsupported }: {
  text: string;
  mention: string;
  autoFocus: boolean;
  canSend: boolean;
  notice: NoticeState | null;
  sticker: CommunityStickerId | null;
  localize: Localize;
  onChangeText: (value: string) => void;
  onSticker: (value: CommunityStickerId | null) => void;
  onSend: () => void;
  onUnsupported: () => void;
}) {
  const { reduceMotion } = useGlassAccessibility();
  const [progress] = useState(() => new Animated.Value(reduceMotion ? 1 : 0));
  const [expanded, setExpanded] = useState(false);
  const scroller = useRef<ScrollViewInstance>(null);
  const [picking, setPicking] = useState(false);
  const togglePicker = () => setPicking(current => !current);
  const [caret, setCaret] = useState<{ start: number; end: number } | undefined>(() => (autoFocus ? { start: mention.length, end: mention.length } : undefined));
  const { trigger, anchor: attachAnchor, open: openAttach, close: closeAttach } = usePopoverAnchor<ComposerMenuAnchor>(frame => frame === null
    ? { x: composerMenu.fallbackX, bottom: composerMenu.fallbackBottom }
    : { x: frame.x, bottom: Dimensions.get('window').height - frame.y + composerMenu.anchorGap });
  const attachItems: readonly ComposerMenuItem[] = [
    { id: 'photos', label: localize('Thêm ảnh', 'Add image'), icon: 'image', onPress: onUnsupported },
    { id: 'sticker', label: localize('Thêm sticker', 'Add sticker'), icon: 'smile', onPress: togglePicker },
    { id: 'expand', label: localize('Mở rộng ô nhập', 'Expand the field'), icon: 'expand', onPress: () => setExpanded(current => !current) },
  ];

  useEffect(() => {
    const animation = Animated.timing(progress, { toValue: 1, duration: reduceMotion ? 0 : community.revealDuration, useNativeDriver: nativeDriver });
    animation.start();
    return () => animation.stop();
  }, [progress, reduceMotion]);

  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [community.size96, 0] });

  return (
    <Animated.View style={[styles.composer, { opacity: progress, transform: [{ translateY }] }]}>
      <GlassSurface variant="control" radius={community.radius26} style={styles.glass}>
        {picking ? <StickerPicker localize={localize} onPick={next => { onSticker(next); setPicking(false); }} /> : null}
        {sticker !== null ? <StickerAttachment sticker={sticker} localize={localize} onRemove={() => onSticker(null)} /> : null}
        <View style={styles.composerRow}>
          <View ref={trigger} collapsable={false}>
            <PressScale accessibilityRole="button" accessibilityLabel={localize('Đính kèm', 'Attach')} accessibilityState={{ expanded: attachAnchor !== null }} onPress={openAttach} style={styles.plus}>
              <Icon name="plus" size={community.iconSize20} color={horizonColors.muted} />
            </PressScale>
          </View>
          <View style={styles.field}>
            <ScrollView ref={scroller} style={[styles.inputScroll, expanded && styles.inputScrollExpanded]} keyboardShouldPersistTaps="handled" onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: false })}>
              <View>
                <Text style={[fieldText.area, styles.input]}>
                  {mention ? <Text style={styles.mention}>{mention}</Text> : null}
                  {text.length > 0 ? text : <Text style={styles.placeholder}>{mention ? localize('Trả lời…', 'Reply…') : localize('Viết bình luận…', 'Write a comment…')}</Text>}
                </Text>
                <TextInput
                  accessibilityLabel={localize('Viết bình luận', 'Write a comment')}
                  autoFocus={autoFocus}
                  multiline
                  value={`${mention}${text}`}
                  selection={caret}
                  onChangeText={next => {
                    setCaret(undefined);
                    onChangeText(bodyOf(next, mention));
                  }}
                  selectionColor={horizonColors.text}
                  style={[fieldText.area, styles.input, styles.entry, styles.entryField, webInputStyle]}
                />
              </View>
            </ScrollView>
            <View style={styles.tools}>
              {text.length === 0 && sticker === null ? (
                <>
                  <PressScale accessibilityRole="button" accessibilityLabel={localize('Thêm ảnh', 'Add image')} onPress={onUnsupported} style={styles.tool}>
                    <Image accessibilityIgnoresInvertColors source={photoToolImage} style={styles.toolImage} />
                  </PressScale>
                  <PressScale accessibilityRole="button" accessibilityLabel={localize('Thêm sticker', 'Add sticker')} accessibilityState={{ expanded: picking }} onPress={togglePicker} style={styles.tool}>
                    <Image accessibilityIgnoresInvertColors source={stickerToolImage} style={styles.toolImage} />
                  </PressScale>
                  <PressScale accessibilityRole="button" accessibilityLabel={localize('Mở rộng ô nhập', 'Expand the field')} accessibilityState={{ expanded }} onPress={() => setExpanded(current => !current)} style={styles.tool}>
                    <Icon name="expand" size={community.iconSize18} color={horizonColors.muted} />
                  </PressScale>
                </>
              ) : (
                <PressScale accessibilityRole="button" accessibilityLabel={localize('Gửi', 'Send')} accessibilityState={{ disabled: !canSend }} disabled={!canSend} onPress={onSend} style={[styles.send, !canSend && styles.sendDisabled]}>
                  <Icon name="send" size={community.iconSize18} color={canSend ? colors.primaryLabel : horizonColors.muted} />
                </PressScale>
              )}
            </View>
          </View>
        </View>
        {notice && notice.text !== '' ? <Notice tone={notice.tone} text={notice.text} /> : null}
      </GlassSurface>
      {attachAnchor && <ComposerMenu anchor={attachAnchor} items={attachItems} onClose={closeAttach} />}
    </Animated.View>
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
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [replyTo, setReplyTo] = useState<ReplyTarget | null>(null);
  const [text, setText] = useState('');
  const [sticker, setSticker] = useState<CommunityStickerId | null>(null);
  const [replyNotice, setReplyNotice] = useState<NoticeState | null>(null);
  const [busy, setBusy] = useState(false);
  const [arrivedId, setArrivedId] = useState<string | null>(null);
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

  const startReply = (target: ReplyTarget) => {
    if (userId === null || !canWrite) {
      onWriteBlocked();
      return;
    }
    if (replyTo?.commentId === target.commentId) {
      cancelReply();
      return;
    }
    setReplyTo(target);
    setReplyNotice(null);
  };

  const cancelReply = () => {
    setReplyTo(null);
    setText('');
    setSticker(null);
    setReplyNotice(null);
    draft.current = null;
  };

  const mention = replyTo ? mentionOf(replyTo.authorName) : '';
  const replyBody = composeBody(text.trim() === '' ? '' : `${mention}${text}`, sticker);
  const canSend = !busy && replyBody.length > 0 && replyProblems(replyBody).length === 0;
  const canCompose = userId !== null && canWrite;
  const blockedLabel = userId === null ? localize('Đăng nhập để bình luận', 'Sign in to comment') : localize('Xem vì sao chưa thể bình luận', 'See why you cannot comment yet');
  const showUnsupported = () => setReplyNotice({ text: localize('Ảnh trong bình luận chưa được hỗ trợ.', 'Images are not supported in comments yet.'), tone: 'info' });

  const send = async () => {
    if (userId === null || !canWrite) {
      onWriteBlocked();
      return;
    }
    if (!canSend) return;
    const parentId = replyTo?.parentId ?? null;
    setBusy(true);
    setReplyNotice(null);
    const fingerprint = JSON.stringify([postId, parentId, replyBody]);
    const current = draft.current?.fingerprint === fingerprint ? draft.current : { commentId: randomUUID(), idempotencyKey: randomUUID(), fingerprint };
    draft.current = current;
    const controller = new AbortController();
    try {
      await createComment(userId, { commentId: current.commentId, idempotencyKey: current.idempotencyKey, postId, parentId, body: replyBody }, controller.signal);
      const outcome: ModerationOutcome = await requestModeration(userId, 'comment', current.commentId, controller.signal).catch((): ModerationOutcome => 'pending');
      draft.current = null;
      if (outcome === 'rejected') {
        setReplyNotice({ text: commentRejection(localize), tone: 'danger' });
        return;
      }
      setText('');
      setSticker(null);
      setReplyTo(null);
      setArrivedId(current.commentId);
      if (outcome !== 'published') setReplyNotice({ text: localize('Bình luận đang được kiểm duyệt và sẽ hiện khi được duyệt.', 'Your comment is being reviewed and will appear once approved.'), tone: 'info' });
      await reload().catch(() => setNotice({ text: localize('Đã gửi bình luận. Mở lại bài viết để xem.', 'Comment sent. Reopen the post to see it.'), tone: 'info' }));
    } catch (caught) {
      if (errorCode(caught) !== 'network') draft.current = null;
      setReplyNotice({ text: errorText(errorCode(caught), localize), tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  if (status === 'loading') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <ScreenHeader title={localize('Bài viết', 'Post')} onBack={onBack} />
        <PostSkeleton />
      </SafeAreaView>
    );
  }

  if (status === 'error' || post === null) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <ScreenHeader title={localize('Bài viết', 'Post')} onBack={onBack} />
        <View style={styles.notice}>
          <Notice tone="danger" text={status === 'error' ? errorText(failure, localize) : localize('Bài viết này không còn hiển thị.', 'This post is no longer available.')} />
        </View>
      </SafeAreaView>
    );
  }

  const threads = buildThreads(comments);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScreenHeader title={localize('Bài viết', 'Post')} onBack={onBack} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={styles.mainPost}>
            <PostCard
              post={post}
              userId={userId}
              localize={localize}
              now={now}
              onAuthor={() => onAuthor(post.author.id)}
              onHelpful={() => toggleHelpful(post, 'post')}
              onMenu={post.author.id === userId ? undefined : () => onPostMenu(post)}
            />
          </View>
          {threads.length === 0 ? <Text style={styles.empty}>{localize('Chưa có bình luận.', 'No comments yet.')}</Text> : null}
          {threads.map(thread => (
            <View key={thread.comment.id}>
              <CommentRow
                comment={thread.comment}
                viewerId={userId}
                localize={localize}
                now={now}
                hasNext={thread.replies.length > 0}
                onAuthor={() => onAuthor(thread.comment.author.id)}
                onHelpful={() => toggleHelpful(thread.comment, 'comment')}
                onReply={() => startReply({ commentId: thread.comment.id, parentId: thread.comment.id, authorName: thread.comment.author.displayName })}
                onReport={() => onCommentReport(thread.comment.id)}
              />
              {thread.replies.map((reply, index) => (
                <Arrival key={reply.id} arrive={reply.id === arrivedId}>
                  <CommentRow
                    comment={reply}
                    viewerId={userId}
                    localize={localize}
                    now={now}
                    hasNext={index < thread.replies.length - 1}
                    onAuthor={() => onAuthor(reply.author.id)}
                    onHelpful={() => toggleHelpful(reply, 'comment')}
                    onReply={() => startReply({ commentId: reply.id, parentId: thread.comment.id, authorName: reply.author.displayName })}
                    onReport={() => onCommentReport(reply.id)}
                  />
                </Arrival>
              ))}
            </View>
          ))}
          {notice && notice.text !== '' ? <View style={styles.notice}><Notice tone={notice.tone} text={notice.text} /></View> : null}
        </ScrollView>
        {canCompose ? (
          <ReplyComposer
            key={replyTo?.commentId ?? 'top-level'}
            text={text}
            mention={mention}
            autoFocus={replyTo !== null}
            canSend={canSend}
            notice={replyNotice}
            sticker={sticker}
            localize={localize}
            onChangeText={setText}
            onSticker={setSticker}
            onSend={send}
            onUnsupported={showUnsupported}
          />
        ) : (
          <PressScale accessibilityRole="button" accessibilityLabel={blockedLabel} onPress={onWriteBlocked} style={styles.lock}>
            <Text style={styles.placeholder}>{blockedLabel}</Text>
          </PressScale>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  toolImage: { width: community.space24, height: community.space24 },
  safe: { flex: 1, backgroundColor: horizonColors.bg },
  flex: { flex: 1 },
  content: { paddingTop: community.space8, paddingBottom: community.space24 },
  mainPost: { marginBottom: community.space8, paddingBottom: community.space4, borderBottomWidth: community.border1, borderBottomColor: colors.separator },
  empty: { paddingHorizontal: metrics.paddingHorizontal, marginTop: community.space20, color: horizonColors.muted, fontSize: metrics.rowDetailSize, textAlign: 'center' },
  notice: { paddingHorizontal: metrics.paddingHorizontal, paddingTop: community.space12 },
  commentRow: { flexDirection: 'row', gap: community.space12, paddingHorizontal: metrics.paddingHorizontal },
  rail: { width: community.size36, alignItems: 'center' },
  connector: { flex: 1, width: community.railWidth, marginTop: community.space4, borderRadius: community.railWidth, backgroundColor: colors.separator },
  commentMain: { flex: 1, minWidth: community.size0, gap: community.space4, paddingBottom: community.space16 },
  header: { flexDirection: 'row', alignItems: 'center', gap: community.space8 },
  title: { flex: 1, minWidth: community.size0, color: horizonColors.text, fontSize: metrics.rowDetailSize },
  name: { color: horizonColors.text, fontSize: metrics.rowDetailSize, fontWeight: community.weightBold },
  age: { color: horizonColors.muted, fontSize: metrics.rowDetailSize },
  more: { padding: community.space4 },
  meta: { color: horizonColors.muted, fontSize: community.metaSize },
  body: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  actions: { flexDirection: 'row', alignItems: 'center', gap: community.space20 },
  replyAction: { minHeight: community.size28, justifyContent: 'center' },
  replyLabel: { color: horizonColors.muted, fontSize: community.metaSize, fontWeight: community.weightSemibold },
  composer: { paddingHorizontal: metrics.paddingHorizontal, paddingVertical: community.space10 },
  lock: { alignItems: 'center', paddingHorizontal: metrics.paddingHorizontal, paddingVertical: community.space10 },
  glass: { padding: community.space8, gap: community.space8 },
  composerRow: { flexDirection: 'row', alignItems: 'center', gap: community.space8 },
  plus: { width: community.size36, height: community.size36, alignItems: 'center', justifyContent: 'center' },
  field: { flex: 1, minWidth: community.size0, minHeight: community.size40, flexDirection: 'row', alignItems: 'center', paddingLeft: community.space4, paddingRight: community.space4 },
  inputScroll: { flex: 1, minWidth: community.size0, maxHeight: community.size120 },
  inputScrollExpanded: { maxHeight: community.size150 },
  input: { minWidth: community.size0, paddingVertical: community.space8, color: horizonColors.text, fontSize: chatInput.inputFontSize, lineHeight: chatInput.inputLineHeight },
  entry: { color: 'transparent' },
  entryField: { position: 'absolute', top: community.size0, right: community.size0, bottom: community.size0, left: community.size0 },
  mention: { color: colors.mention },
  placeholder: { color: horizonColors.muted },
  tools: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', justifyContent: 'center', gap: community.space4 },
  tool: { width: community.size28, height: community.size28, alignItems: 'center', justifyContent: 'center' },
  send: { width: community.size36, height: community.size36, borderRadius: community.radius20, backgroundColor: colors.primaryFill, alignItems: 'center', justifyContent: 'center' },
  sendDisabled: { backgroundColor: colors.tileFill },
});
