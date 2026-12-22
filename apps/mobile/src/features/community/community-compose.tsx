import * as ImagePicker from 'expo-image-picker';
import { randomUUID } from 'expo-crypto';
import { useRef, useState } from 'react';
import { Image, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GlassSurface, Icon, PressScale, SwipeShield, SwipeView } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { createPost, readPost, requestModeration, type ModerationOutcome, type PickedImage } from './community-api';
import { ComposerAvatar } from './community-composer-avatar';
import { communityLimits, communityTopics, composeBody, customTopicId, draftProblems, moderationReasonCopy, suggestTopicLabels, type CommunityStickerId, type CommunityTopic, type DraftProblem } from './community-model';
import { Chip, ChipRow, errorCode, errorText, type Localize } from './community-ui';
import { photoToolImage, stickerToolImage } from './community-art';
import { StickerAttachment, StickerPicker } from './community-sticker';

const metrics = horizonLayout.supportScreens;
const community = horizonLayout.communityStyle;
const colors = horizonColors.supportScreens;

export type PublishedAs = 'published' | 'pending' | 'held';

type Draft = { postId: string; idempotencyKey: string; fingerprint: string };

function problemText(problem: DraftProblem, localize: Localize): string {
  switch (problem) {
    case 'topic': return localize('Chọn chủ đề trước khi đăng.', 'Choose a topic before posting.');
    case 'topic_label': return localize('Tên chủ đề dài 2 đến 40 ký tự, không gồm số hay ký hiệu.', 'The topic name must be 2 to 40 characters, without numbers or symbols.');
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

const webInputStyle = Platform.select({ web: { outlineStyle: 'solid', outlineWidth: 0 } as const, default: undefined });

export function ComposeSheet({ visible, userId, localize, profileName, avatarUri, avatarHeaders, onClose, onPublished }: {
  visible: boolean;
  userId: string;
  localize: Localize;
  profileName?: string;
  avatarUri?: string;
  avatarHeaders?: Readonly<Record<string, string>>;
  onClose: () => void;
  onPublished: (as: PublishedAs) => void;
}) {
  const [topic, setTopic] = useState<CommunityTopic | null>(null);
  const [topicLabel, setTopicLabel] = useState('');
  const [body, setBody] = useState('');
  const [images, setImages] = useState<PickedImage[]>([]);
  const [sticker, setSticker] = useState<CommunityStickerId | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'info' | 'danger' } | null>(null);
  const draft = useRef<Draft | null>(null);

  const composed = composeBody(body, sticker);
  const length = [...composed].length;
  const problems = draftProblems({ topic, topicLabel, body: composed, imageCount: images.length });
  const canSubmit = problems.length === 0 && !busy;
  const suggestions = topic === customTopicId ? suggestTopicLabels(topicLabel, localize) : [];
  const firstProblem = problems[0];
  const started = composed !== '' || topic !== null || topicLabel !== '';
  const hint = firstProblem && started ? problemText(firstProblem, localize) : null;

  const pick = async () => {
    const remaining = communityLimits.imagesMax - images.length;
    if (remaining <= 0 || busy) return;
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: remaining, quality: 0.8 }).catch(() => null);
    if (!result || result.canceled) return;
    const picked = result.assets.filter(asset => asset.uri).map(asset => ({ uri: asset.uri, mimeType: asset.mimeType ?? null }));
    setImages(current => [...current, ...picked].slice(0, communityLimits.imagesMax));
  };

  const submit = async () => {
    if (topic === null || problems.length > 0) return;
    setBusy(true);
    setNotice(null);
    const trimmed = composed;
    const label = topic === customTopicId ? topicLabel.trim() : null;
    const fingerprint = JSON.stringify([topic, label, trimmed, images.map(image => image.uri)]);
    const current = draft.current?.fingerprint === fingerprint ? draft.current : { postId: randomUUID(), idempotencyKey: randomUUID(), fingerprint };
    draft.current = current;
    const controller = new AbortController();
    try {
      await createPost(userId, { postId: current.postId, idempotencyKey: current.idempotencyKey, topic, topicLabel: label, body: trimmed, images }, controller.signal);
      const outcome: ModerationOutcome = await requestModeration(userId, 'post', current.postId, controller.signal).catch((): ModerationOutcome => 'pending');
      draft.current = null;
      if (outcome === 'rejected') {
        const post = await readPost(userId, current.postId, controller.signal).catch(() => null);
        setNotice({ text: rejectionText(post?.reasonCode ?? null, localize), tone: 'danger' });
        return;
      }
      setBody('');
      setSticker(null);
      setPicking(false);
      setImages([]);
      setTopic(null);
      setTopicLabel('');
      onPublished(outcome === 'published' ? 'published' : outcome === 'held' ? 'held' : 'pending');
    } catch (caught) {
      if (errorCode(caught) !== 'network') draft.current = null;
      setNotice({ text: errorText(errorCode(caught), localize), tone: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.scrim}>
        <SwipeView style={styles.sheetFrame} onSwipeDown={onClose}>
        <GlassSurface variant="sheet" radius={metrics.cardRadius} style={styles.sheet}>
          <SafeAreaView edges={['bottom']}>
            <View style={styles.grabber} />
            <View style={styles.header}>
              <PressScale accessibilityRole="button" accessibilityLabel={localize('Hủy', 'Cancel')} onPress={onClose} style={styles.headerAction}>
                <Text style={styles.headerActionLabel}>{localize('Hủy', 'Cancel')}</Text>
              </PressScale>
              <Text accessibilityRole="header" style={styles.headerTitle}>{localize('Viết bài', 'New post')}</Text>
              <PressScale accessibilityRole="button" accessibilityState={{ disabled: !canSubmit }} accessibilityLabel={localize('Đăng', 'Post')} disabled={!canSubmit} onPress={submit} style={styles.headerAction}>
                <Text style={[styles.headerActionLabel, styles.headerPrimary, !canSubmit && styles.disabledLabel]}>{busy ? localize('Đang đăng…', 'Posting…') : localize('Đăng', 'Post')}</Text>
              </PressScale>
            </View>
            <View style={styles.compose}>
              <ComposerAvatar name={profileName} uri={avatarUri} headers={avatarHeaders} />
              <View style={styles.composeMain}>
                <TextInput
                  accessibilityLabel={localize('Nội dung bài viết', 'Post text')}
                  autoFocus
                  multiline
                  value={body}
                  onChangeText={setBody}
                  placeholder={localize('Bạn đang cần hỏi gì về nhà cửa?', 'What home question do you have?')}
                  placeholderTextColor={horizonColors.muted}
                  style={[styles.input, webInputStyle]}
                  textAlignVertical="top"
                />
                {images.length > 0 ? (
                  <SwipeShield><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.thumbnails}>
                    {images.map((image, index) => (
                      <View key={`${image.uri}-${index}`} style={styles.imageWrap}>
                        <Image accessibilityLabel={localize(`Ảnh ${index + 1}`, `Image ${index + 1}`)} source={{ uri: image.uri }} style={styles.image} />
                        <PressScale accessibilityRole="button" accessibilityLabel={localize(`Xóa ảnh ${index + 1}`, `Remove image ${index + 1}`)} onPress={() => setImages(current => current.filter((_, position) => position !== index))} style={styles.remove}>
                          <Icon name="close" size={community.iconSize16} color={colors.mediaIcon} />
                        </PressScale>
                      </View>
                    ))}
                  </ScrollView></SwipeShield>
                ) : null}
                {sticker !== null ? <StickerAttachment sticker={sticker} localize={localize} onRemove={() => setSticker(null)} /> : null}
                <ChipRow>
                  {communityTopics.map(entry => (
                    <Chip key={entry.id} label={localize(entry.vi, entry.en)} active={topic === entry.id} onPress={() => setTopic(entry.id)} />
                  ))}
                  <Chip label={localize('Khác', 'Other')} active={topic === customTopicId} onPress={() => setTopic(customTopicId)} />
                </ChipRow>
                {topic === customTopicId ? (
                  <View style={styles.custom}>
                    <TextInput
                      accessibilityLabel={localize('Tên chủ đề', 'Topic name')}
                      maxLength={communityLimits.topicLabelMax}
                      value={topicLabel}
                      onChangeText={setTopicLabel}
                      placeholder={localize('Gõ chủ đề, ví dụ: Thuê nhà', 'Type a topic, for example: Renting a home')}
                      placeholderTextColor={horizonColors.muted}
                      style={[styles.topicInput, webInputStyle]}
                    />
                    {suggestions.length > 0 ? (
                      <ChipRow>
                        {suggestions.map(label => (
                          <Chip key={label} label={label} active={topicLabel === label} onPress={() => setTopicLabel(label)} />
                        ))}
                      </ChipRow>
                    ) : null}
                  </View>
                ) : null}
              </View>
            </View>
            {notice && notice.text !== '' ? <Text style={[styles.notice, notice.tone === 'danger' && styles.noticeDanger]}>{notice.text}</Text> : null}
            {hint ? <Text style={styles.hint}>{hint}</Text> : null}
            {picking ? <StickerPicker localize={localize} onPick={next => { setSticker(next); setPicking(false); }} /> : null}
            <View style={styles.toolbar}>
              <View style={styles.tools}>
                {images.length < communityLimits.imagesMax ? (
                  <PressScale accessibilityRole="button" accessibilityLabel={localize('Thêm ảnh', 'Add image')} onPress={pick} style={styles.attach}>
                    <Image accessibilityIgnoresInvertColors source={photoToolImage} style={styles.toolImage} />
                  </PressScale>
                ) : <View style={styles.attach} />}
                <PressScale accessibilityRole="button" accessibilityLabel={localize('Thêm sticker', 'Add sticker')} accessibilityState={{ expanded: picking }} onPress={() => setPicking(current => !current)} style={styles.attach}>
                  <Image accessibilityIgnoresInvertColors source={stickerToolImage} style={styles.toolImage} />
                </PressScale>
              </View>
              <Text style={[styles.counter, length > communityLimits.bodyMax && styles.counterOver]}>{`${images.length}/${communityLimits.imagesMax} · ${[...body.trim()].length}/${communityLimits.bodyMax}`}</Text>
            </View>
            <Text style={styles.caption}>{localize('Lưu ý: để an toàn cho cả khách và thợ, vui lòng không đăng SĐT hay Zalo. Cần thợ? Nhờ Kael kết nối giúp bạn.', 'Note: to keep customers and workers safe, please do not post phone numbers or Zalo. Need a worker? Let Kael connect you.')}</Text>
          </SafeAreaView>
        </GlassSurface>
        </SwipeView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  toolImage: { width: community.size28, height: community.size28 },
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: horizonColors.editSheet.scrim },
  sheetFrame: { maxHeight: community.sheetMaxHeight },
  sheet: { flexShrink: 1, borderTopLeftRadius: metrics.cardRadius, borderTopRightRadius: metrics.cardRadius, borderBottomLeftRadius: 0, borderBottomRightRadius: 0, paddingTop: community.space8 },
  grabber: { alignSelf: 'center', width: community.size36, height: community.space4, borderRadius: community.radius6, backgroundColor: horizonColors.muted, opacity: community.opacity40 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: metrics.paddingHorizontal, paddingVertical: community.space8 },
  headerAction: { minHeight: community.size44, justifyContent: 'center', minWidth: community.size60 },
  headerActionLabel: { color: horizonColors.text, fontSize: metrics.rowTitleSize, fontWeight: metrics.rowTitleWeight },
  headerPrimary: { color: colors.unreadIcon, textAlign: 'right' },
  disabledLabel: { opacity: community.opacity40 },
  headerTitle: { color: horizonColors.text, fontSize: metrics.rowTitleSize, fontWeight: metrics.rowTitleWeight },
  compose: { flexDirection: 'row', gap: community.space12, paddingHorizontal: metrics.paddingHorizontal, paddingTop: community.space8 },
  composeMain: { flex: 1, minWidth: community.size0, gap: community.space10 },
  input: { minHeight: community.size60, maxHeight: community.size150, paddingTop: community.space6, color: horizonColors.text, fontSize: metrics.rowTitleSize, lineHeight: community.bodyLineHeight },
  thumbnails: { gap: community.space8 },
  imageWrap: { width: community.size60, height: community.size60 },
  image: { width: community.size60, height: community.size60, borderRadius: community.radius12, backgroundColor: colors.tileFill },
  remove: { position: 'absolute', top: community.space4, right: community.space4, width: community.size22, height: community.size22, borderRadius: community.radius11, backgroundColor: colors.mediaScrim, alignItems: 'center', justifyContent: 'center' },
  custom: { gap: community.space8 },
  topicInput: { minHeight: community.size40, paddingVertical: community.space8, borderBottomWidth: community.border1, borderBottomColor: horizonColors.muted, color: horizonColors.text, fontSize: metrics.rowTitleSize },
  notice: { paddingHorizontal: metrics.paddingHorizontal, paddingTop: community.space8, color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  noticeDanger: { color: colors.danger },
  hint: { paddingHorizontal: metrics.paddingHorizontal, paddingTop: community.space8, color: horizonColors.muted, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: metrics.paddingHorizontal, paddingTop: community.space12 },
  tools: { flexDirection: 'row', alignItems: 'center', gap: community.space8 },
  attach: { width: community.size40, height: community.size40, alignItems: 'center', justifyContent: 'center' },
  counter: { color: horizonColors.muted, fontSize: metrics.rowDetailSize },
  counterOver: { color: colors.danger },
  caption: { paddingHorizontal: metrics.paddingHorizontal, paddingTop: community.space8, paddingBottom: community.space16, color: horizonColors.muted, fontSize: community.metaSize },
});
