import * as ImagePicker from 'expo-image-picker';
import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { Image, Modal, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon, PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { createPost, readPost, requestModeration, type ModerationOutcome, type PickedImage } from './community-api';
import { communityLimits, communityTopics, draftProblems, moderationReasonCopy, type CommunityTopic, type DraftProblem } from './community-model';
import { Chip, Notice, errorCode, errorText, type Localize } from './community-ui';

const metrics = horizonLayout.supportScreens;
const community = horizonLayout.communityStyle;
const colors = horizonColors.supportScreens;

export type PublishedAs = 'published' | 'pending' | 'held';

type Draft = { postId: string; idempotencyKey: string; fingerprint: string };

function problemText(problem: DraftProblem, localize: Localize): string {
  switch (problem) {
    case 'topic': return localize('Chọn chủ đề trước khi đăng.', 'Choose a topic before posting.');
    case 'body_empty': return localize('Nhập nội dung trước khi đăng.', 'Write something before posting.');
    case 'body_long': return localize(`Nội dung tối đa ${communityLimits.bodyMax} ký tự.`, `The post can be up to ${communityLimits.bodyMax} characters.`);
    case 'images': return localize(`Tối đa ${communityLimits.imagesMax} ảnh.`, `Up to ${communityLimits.imagesMax} images.`);
  }
}

function rejectionText(reasonCode: string | null, localize: Localize): string {
  const copy = reasonCode === null ? undefined : moderationReasonCopy.get(reasonCode);
  const reason = copy ? localize(copy[0], copy[1]) : localize('Bài chưa đạt kiểm duyệt.', 'The post did not pass review.');
  return `${reason} ${localize('Sửa nội dung rồi đăng lại.', 'Edit the post and post again.')}`;
}

export function ComposeSheet({ visible, userId, localize, onClose, onPublished }: {
  visible: boolean;
  userId: string;
  localize: Localize;
  onClose: () => void;
  onPublished: (as: PublishedAs) => void;
}) {
  const [topic, setTopic] = useState<CommunityTopic | null>(null);
  const [body, setBody] = useState('');
  const [images, setImages] = useState<PickedImage[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'info' | 'danger' } | null>(null);
  const draft = useRef<Draft | null>(null);

  const length = [...body.trim()].length;
  const problems = draftProblems({ topic, body, imageCount: images.length });
  const canSubmit = problems.length === 0 && !busy;

  const pick = async () => {
    const remaining = communityLimits.imagesMax - images.length;
    if (remaining <= 0 || busy) return;
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: remaining, quality: 0.8 }).catch(() => null);
    if (!result || result.canceled) return;
    const picked = result.assets.filter(asset => asset.uri).map(asset => ({ uri: asset.uri, mimeType: asset.mimeType ?? null }));
    setImages(current => [...current, ...picked].slice(0, communityLimits.imagesMax));
  };

  const submit = async () => {
    if (topic === null || problems.length > 0) {
      const first = problems[0];
      setNotice({ text: first ? problemText(first, localize) : '', tone: 'danger' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const trimmed = body.trim();
    const fingerprint = JSON.stringify([topic, trimmed, images.map(image => image.uri)]);
    const current = draft.current?.fingerprint === fingerprint ? draft.current : { postId: randomUUID(), idempotencyKey: randomUUID(), fingerprint };
    draft.current = current;
    const controller = new AbortController();
    try {
      await createPost(userId, { postId: current.postId, idempotencyKey: current.idempotencyKey, topic, body: trimmed, images }, controller.signal);
      const outcome: ModerationOutcome = await requestModeration(userId, 'post', current.postId, controller.signal).catch((): ModerationOutcome => 'pending');
      draft.current = null;
      if (outcome === 'rejected') {
        const post = await readPost(userId, current.postId, controller.signal).catch(() => null);
        setNotice({ text: rejectionText(post?.reasonCode ?? null, localize), tone: 'danger' });
        return;
      }
      setBody('');
      setImages([]);
      setTopic(null);
      onPublished(outcome === 'published' ? 'published' : outcome === 'held' ? 'held' : 'pending');
    } catch (caught) {
      if (errorCode(caught) !== 'network') draft.current = null;
      setNotice({ text: errorText(errorCode(caught), localize), tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <PressScale accessibilityRole="button" accessibilityLabel={localize('Hủy', 'Cancel')} onPress={onClose} style={styles.headerAction}>
            <Text style={styles.headerActionLabel}>{localize('Hủy', 'Cancel')}</Text>
          </PressScale>
          <Text accessibilityRole="header" style={styles.headerTitle}>{localize('Viết bài', 'New post')}</Text>
          <PressScale accessibilityRole="button" accessibilityState={{ disabled: !canSubmit }} accessibilityLabel={localize('Đăng', 'Post')} disabled={!canSubmit} onPress={submit} style={styles.headerAction}>
            <Text style={[styles.headerActionLabel, styles.headerPrimary, !canSubmit && styles.disabledLabel]}>{busy ? localize('Đang đăng…', 'Posting…') : localize('Đăng', 'Post')}</Text>
          </PressScale>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <Text style={styles.label}>{localize('Chủ đề (bắt buộc)', 'Topic (required)')}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.topics}>
            {communityTopics.map(entry => (
              <Chip key={entry.id} label={localize(entry.vi, entry.en)} active={topic === entry.id} onPress={() => setTopic(entry.id)} />
            ))}
          </ScrollView>
          <TextInput
            accessibilityLabel={localize('Nội dung bài viết', 'Post text')}
            multiline
            value={body}
            onChangeText={setBody}
            placeholder={localize('Bạn đang gặp chuyện gì về nhà cửa?', 'What is happening with your home?')}
            placeholderTextColor={horizonColors.muted}
            style={styles.input}
            textAlignVertical="top"
          />
          <Text style={[styles.counter, length > communityLimits.bodyMax && styles.counterOver]}>{`${length}/${communityLimits.bodyMax}`}</Text>
          <View style={styles.images}>
            {images.map((image, index) => (
              <View key={`${image.uri}-${index}`} style={styles.imageWrap}>
                <Image accessibilityLabel={localize(`Ảnh ${index + 1}`, `Image ${index + 1}`)} source={{ uri: image.uri }} style={styles.image} />
                <PressScale accessibilityRole="button" accessibilityLabel={localize(`Xóa ảnh ${index + 1}`, `Remove image ${index + 1}`)} onPress={() => setImages(current => current.filter((_, position) => position !== index))} style={styles.remove}>
                  <Icon name="close" size={14} color={colors.mediaIcon} />
                </PressScale>
              </View>
            ))}
            {images.length < communityLimits.imagesMax ? (
              <PressScale accessibilityRole="button" accessibilityLabel={localize('Thêm ảnh', 'Add image')} onPress={pick} style={styles.addImage}>
                <Icon name="image" size={24} color={horizonColors.muted} />
                <Text style={styles.addImageLabel}>{`${images.length}/${communityLimits.imagesMax}`}</Text>
              </PressScale>
            ) : null}
          </View>
          <Notice text={localize('Không chia sẻ SĐT/Zalo. Cần thợ? Kael sẽ kết nối giúp bạn.', 'Do not share phone numbers or Zalo. Need a worker? Kael will connect you.')} />
          {notice && notice.text !== '' ? <Notice tone={notice.tone} text={notice.text} /> : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: horizonColors.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: metrics.paddingHorizontal, paddingVertical: community.space12 },
  headerAction: { minHeight: community.size44, justifyContent: 'center', minWidth: community.size60 },
  headerActionLabel: { color: horizonColors.text, fontSize: metrics.rowTitleSize, fontWeight: metrics.rowTitleWeight },
  headerPrimary: { color: colors.unreadIcon, textAlign: 'right' },
  disabledLabel: { opacity: community.opacity40 },
  headerTitle: { color: horizonColors.text, fontSize: metrics.rowTitleSize, fontWeight: metrics.rowTitleWeight },
  content: { paddingHorizontal: metrics.paddingHorizontal, paddingBottom: community.space40, gap: community.space12 },
  label: { color: colors.sectionTitle, fontSize: metrics.sectionTitleSize, fontWeight: metrics.sectionTitleWeight },
  topics: { gap: community.space8 },
  input: { minHeight: community.size150, borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, padding: community.space14, color: horizonColors.text, fontSize: metrics.rowTitleSize, lineHeight: community.bodyLineHeight },
  counter: { alignSelf: 'flex-end', color: horizonColors.muted, fontSize: metrics.rowDetailSize },
  counterOver: { color: colors.danger },
  images: { flexDirection: 'row', flexWrap: 'wrap', gap: community.space8 },
  imageWrap: { width: community.size96, height: community.size96 },
  image: { width: community.size96, height: community.size96, borderRadius: metrics.tileRadius, backgroundColor: colors.tileFill },
  remove: { position: 'absolute', top: community.space6, right: community.space6, width: community.size24, height: community.size24, borderRadius: community.radius12, backgroundColor: colors.mediaScrim, alignItems: 'center', justifyContent: 'center' },
  addImage: { width: community.size96, height: community.size96, borderRadius: metrics.tileRadius, backgroundColor: colors.tileFill, alignItems: 'center', justifyContent: 'center', gap: community.space4 },
  addImageLabel: { color: horizonColors.muted, fontSize: metrics.rowDetailSize },
});
