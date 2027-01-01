import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { kaelTabBarHostPadding, SwipeView, type SwipeHandlers } from '@/features/shared';
import type { AppMode } from '@/features/access';
import { useAccountIdentity } from '@/features/horizon';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { deleteMyPost, reportItem, readAccess, setBlock } from './community-api';
import { AuthorProfile } from './community-author';
import { ComposeSheet, type PublishedAs } from './community-compose';
import { CommunityFeed } from './community-feed';
import { MyPostHistory } from './community-history';
import { MyPosts } from './community-mine';
import { communityReportReasons, writeGate, type CommunityPost, type CommunityReportReason, type CommunityState, type WriteGate } from './community-model';
import { ChoiceSheet, Toast, type ChoiceOption, type Localize } from './community-ui';
import { PostThread } from './community-thread';

type Screen =
  | { kind: 'feed' }
  | { kind: 'thread'; id: string; from?: 'history' }
  | { kind: 'author'; id: string }
  | { kind: 'mine' }
  | { kind: 'history'; id: string };
type Banner = { text: string; tone: 'info' | 'danger' };
type Target = { kind: 'post' | 'comment'; id: string };

function gateTitle(gate: WriteGate, localize: Localize): string {
  switch (gate) {
    case 'sign_in': return localize('Đăng nhập để tham gia Cộng đồng', 'Sign in to join the community');
    case 'complete_profile': return localize('Hoàn thiện hồ sơ thợ để tham gia', 'Complete your worker profile to join');
    case 'muted': return localize('Tài khoản đang tạm bị hạn chế', 'Your account is temporarily restricted');
    case 'loading': return localize('Đang kiểm tra quyền tham gia. Thử lại sau nếu chưa xong.', 'Checking your access. Try again shortly if this does not clear.');
    case 'open': return '';
  }
}

export function CommunityView({ userId, tabBar, onSignIn, onCompleteProfile, onAskKael, onSwipeToChat, onSwipeToMe }: {
  userId: string | null;
  tabBar: ReactNode;
  onSignIn: (role: AppMode) => void;
  onCompleteProfile: () => void;
  onAskKael: (prompt: string) => void;
  onSwipeToChat?: () => void;
  onSwipeToMe?: () => void;
}) {
  const localize = useLocalizedCopy();
  const safeArea = useSafeAreaInsets();
  const identity = useAccountIdentity(userId);
  const [screen, setScreen] = useState<Screen>({ kind: 'feed' });
  const [revision, setRevision] = useState(0);
  const [access, setAccess] = useState<{ userId: string; state: CommunityState | null } | null>(null);
  const [composing, setComposing] = useState(false);
  const [gateOpen, setGateOpen] = useState(false);
  const [menuPost, setMenuPost] = useState<CommunityPost | null>(null);
  const [report, setReport] = useState<Target | null>(null);
  const [blockTarget, setBlockTarget] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);

  useEffect(() => {
    if (userId === null) return;
    const controller = new AbortController();
    readAccess(userId, controller.signal)
      .then(state => {
        if (!controller.signal.aborted) setAccess({ userId, state });
      })
      .catch(() => {
        if (!controller.signal.aborted) setAccess({ userId, state: null });
      });
    return () => controller.abort();
  }, [userId]);

  useEffect(() => {
    if (banner === null || banner.tone === 'danger') return;
    const timer = setTimeout(() => setBanner(null), horizonLayout.notificationBanner.autoDismiss);
    return () => clearTimeout(timer);
  }, [banner]);

  const state = userId === null ? 'guest' : access?.userId === userId ? access.state : null;
  const gate: WriteGate = writeGate(state);
  const canWrite = gate === 'open';
  const onWriteBlocked = () => setGateOpen(true);

  const openCompose = () => {
    if (!canWrite || userId === null) {
      onWriteBlocked();
      return;
    }
    setComposing(true);
  };

  const reasonOptions: ChoiceOption[] = communityReportReasons.map(reason => ({
    label: localize(reason.vi, reason.en),
    onPress: () => {
      if (userId === null || report === null) return;
      const target = report;
      reportItem(userId, target.kind, target.id, reason.id as CommunityReportReason, new AbortController().signal)
        .then(() => setBanner({ text: localize('Cảm ơn bạn đã báo cáo. Chúng tôi sẽ xem xét.', 'Thanks for reporting. We will review it.'), tone: 'info' }))
        .catch(() => setBanner({ text: localize('Không gửi được báo cáo. Thử lại.', 'Could not send the report. Try again.'), tone: 'danger' }));
    },
  }));

  const gateOptions: ChoiceOption[] = gate === 'sign_in'
    ? [
      { label: localize('Đăng nhập với tư cách khách hàng', 'Sign in as a customer'), onPress: () => onSignIn('client') },
      { label: localize('Đăng nhập với tư cách thợ', 'Sign in as a worker'), onPress: () => onSignIn('worker') },
    ]
    : gate === 'complete_profile'
      ? [{ label: localize('Hoàn thiện hồ sơ', 'Complete profile'), onPress: onCompleteProfile }]
      : [];

  const feedKey = `${userId ?? 'guest'}:${revision}`;

  const onPublished = (as: PublishedAs) => {
    setComposing(false);
    if (as === 'published') setRevision(current => current + 1);
    setBanner(as === 'published'
      ? { text: localize('Bài đã được đăng.', 'Your post is live.'), tone: 'info' }
      : as === 'held'
        ? { text: localize('Bài đang chờ duyệt thủ công trước khi hiển thị.', 'Your post is waiting for manual review before it appears.'), tone: 'info' }
        : { text: localize('Bài đang được kiểm duyệt. Xem trong Bài của tôi.', 'Your post is being reviewed. See it in My posts.'), tone: 'info' });
  };

  let content: ReactNode;
  if (screen.kind === 'thread') {
    content = (
      <PostThread
        key={screen.id}
        userId={userId}
        localize={localize}
        postId={screen.id}
        canWrite={canWrite}
        onBack={() => setScreen(screen.from === 'history' ? { kind: 'history', id: screen.id } : { kind: 'feed' })}
        onAuthor={authorId => setScreen({ kind: 'author', id: authorId })}
        onPostMenu={post => setMenuPost(post)}
        onCommentReport={commentId => (canWrite ? setReport({ kind: 'comment', id: commentId }) : onWriteBlocked())}
        onWriteBlocked={onWriteBlocked}
      />
    );
  } else if (screen.kind === 'author') {
    content = (
      <AuthorProfile
        key={screen.id}
        userId={userId}
        localize={localize}
        authorId={screen.id}
        canWrite={canWrite}
        onBack={() => setScreen({ kind: 'feed' })}
        onAskKael={onAskKael}
        onRequestBlock={id => setBlockTarget(id)}
        onWriteBlocked={onWriteBlocked}
      />
    );
  } else if (screen.kind === 'mine' && userId !== null) {
    content = <MyPosts userId={userId} localize={localize} onBack={() => setScreen({ kind: 'feed' })} onOpenHistory={post => setScreen({ kind: 'history', id: post.id })} />;
  } else if (screen.kind === 'history' && userId !== null) {
    content = (
      <MyPostHistory
        key={screen.id}
        userId={userId}
        postId={screen.id}
        localize={localize}
        onBack={() => setScreen({ kind: 'mine' })}
        onOpenPost={id => setScreen({ kind: 'thread', id, from: 'history' })}
        onDelete={id => setDeleteTarget(id)}
      />
    );
  } else {
    content = (
      <CommunityFeed
        key={feedKey}
        userId={userId}
        gate={gate}
        canWrite={canWrite}
        localize={localize}
        profileName={identity.name}
        avatarUri={identity.avatar?.uri}
        avatarHeaders={identity.avatar?.headers}
        onOpenPost={post => setScreen({ kind: 'thread', id: post.id })}
        onAuthor={post => setScreen({ kind: 'author', id: post.author.id })}
        onWriteBlocked={onWriteBlocked}
        onCompose={openCompose}
        onMine={() => setScreen({ kind: 'mine' })}
        onMenu={post => setMenuPost(post)}
        onGateAction={action => (action === 'sign_in' ? setGateOpen(true) : onCompleteProfile())}
      />
    );
  }

  const menuOptions: ChoiceOption[] = menuPost === null ? [] : menuPost.author.id === userId
    ? [{ label: localize('Xoá bài', 'Delete post'), danger: true, onPress: () => setDeleteTarget(menuPost.id) }]
    : [
      { label: localize('Báo cáo bài viết', 'Report post'), onPress: () => (canWrite ? setReport({ kind: 'post', id: menuPost.id }) : onWriteBlocked()) },
      { label: localize('Chặn tác giả', 'Block author'), danger: true, onPress: () => (userId === null ? onWriteBlocked() : setBlockTarget(menuPost.author.id)) },
    ];

  const showFeed = screen.kind === 'feed';
  const back = screen.kind === 'thread'
    ? () => setScreen(screen.from === 'history' ? { kind: 'history', id: screen.id } : { kind: 'feed' })
    : screen.kind === 'history'
      ? () => setScreen({ kind: 'mine' })
      : () => setScreen({ kind: 'feed' });
  const swipes: SwipeHandlers = showFeed ? { onSwipeLeft: onSwipeToMe, onSwipeRight: onSwipeToChat } : { onSwipeRight: back };

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <SwipeView testID="community-pages" style={styles.body} {...swipes}>
        {content}
        {banner ? <Toast tone={banner.tone} text={banner.text} dismissLabel={localize('Đóng', 'Dismiss')} onDismiss={() => setBanner(null)} /> : null}
      </SwipeView>
      {showFeed ? <View style={[styles.tabs, { paddingBottom: kaelTabBarHostPadding(safeArea.bottom) }]}>{tabBar}</View> : null}
      {userId !== null ? (
        <ComposeSheet visible={composing && canWrite} userId={userId} localize={localize} profileName={identity.name} avatarUri={identity.avatar?.uri} avatarHeaders={identity.avatar?.headers} onClose={() => setComposing(false)} onPublished={onPublished} />
      ) : null}
      <ChoiceSheet
        visible={gateOpen && gate !== 'open'}
        title={gateTitle(gate, localize)}
        options={gateOptions}
        onClose={() => setGateOpen(false)}
        closeLabel={localize('Đóng', 'Close')}
      />
      <ChoiceSheet
        visible={menuPost !== null}
        title={localize('Tùy chọn bài viết', 'Post options')}
        options={menuOptions}
        onClose={() => setMenuPost(null)}
        closeLabel={localize('Đóng', 'Close')}
      />
      <ChoiceSheet
        visible={report !== null}
        title={localize('Vì sao bạn báo cáo?', 'Why are you reporting this?')}
        options={reasonOptions}
        onClose={() => setReport(null)}
        closeLabel={localize('Đóng', 'Close')}
      />
      <ChoiceSheet
        visible={blockTarget !== null}
        title={localize('Chặn người này?', 'Block this person?')}
        options={[{
          label: localize('Chặn', 'Block'),
          danger: true,
          onPress: () => {
            if (userId === null || blockTarget === null) return;
            const target = blockTarget;
            setBlock(userId, target, true, new AbortController().signal)
              .then(() => {
                setBanner({ text: localize('Đã chặn. Bạn sẽ không thấy nội dung của người này.', 'Blocked. You will no longer see their content.'), tone: 'info' });
                setRevision(current => current + 1);
                setScreen({ kind: 'feed' });
              })
              .catch(() => setBanner({ text: localize('Không chặn được. Thử lại.', 'Could not block. Try again.'), tone: 'danger' }));
          },
        }]}
        onClose={() => setBlockTarget(null)}
        closeLabel={localize('Hủy', 'Cancel')}
      />
      <ChoiceSheet
        visible={deleteTarget !== null}
        title={localize('Xoá bài này? Bài và bình luận sẽ không hiện lại nữa.', 'Delete this post? The post and its comments will not come back.')}
        options={[{
          label: localize('Xoá bài', 'Delete post'),
          danger: true,
          onPress: () => {
            if (userId === null || deleteTarget === null) return;
            const fromMine = screen.kind === 'history' || (screen.kind === 'thread' && screen.from === 'history');
            deleteMyPost(userId, deleteTarget, new AbortController().signal)
              .then(() => {
                setBanner({ text: localize('Đã xoá bài.', 'Post deleted.'), tone: 'info' });
                setRevision(current => current + 1);
                setScreen({ kind: fromMine ? 'mine' : 'feed' });
              })
              .catch(() => setBanner({ text: localize('Không xoá được bài. Thử lại.', 'Could not delete the post. Try again.'), tone: 'danger' }));
          },
        }]}
        onClose={() => setDeleteTarget(null)}
        closeLabel={localize('Hủy', 'Cancel')}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: horizonColors.bg },
  body: { flex: 1 },
  tabs: { alignItems: 'center' },
});
