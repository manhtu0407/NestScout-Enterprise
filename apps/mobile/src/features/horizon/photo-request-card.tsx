import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Check, Plus, TriangleAlert, X } from 'lucide-react-native';
import { useLocalizedCopy } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { PressScale, kaelImageUploadNotice, type KaelImage, type KaelPhotoRequest } from '@/features/shared';
import { useComposerMedia, type ComposerImage } from './composer-media';
import { photoArt } from './photo-art';
import type { ScenePhoto } from './use-kael-conversation';

const metrics = horizonLayout.designKit;
const rich = horizonLayout.kaelRichReply;
const box = horizonLayout.kaelPhotoRequest;
const colors = horizonColors.designKit;
const reply = horizonColors.kaelReply;

export type PhotoBox = Readonly<{
  request: KaelPhotoRequest;
  onUpload: (image: KaelImage, signal: AbortSignal) => Promise<string>;
  onAnswer: (photos: readonly ScenePhoto[] | null) => Promise<boolean>;
}>;

type Upload = 'uploading' | 'done' | 'failed';

export function PhotoRequestCard({ request, onUpload, onAnswer, disabled = false }: PhotoBox & { disabled?: boolean }) {
  const localize = useLocalizedCopy();
  const [images, setImages] = useState<readonly ComposerImage[]>([]);
  const media = useComposerMedia(images, setImages, true, request.max);
  const [uploads, setUploads] = useState<Readonly<Record<string, Upload>>>({});
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const uploaded = useRef(new Map<string, string>());
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const locked = sending || disabled;
  const full = images.length >= request.max;
  const failed = images.some(image => uploads[image.uri] === 'failed');

  const send = async () => {
    if (locked || images.length === 0) return;
    const controller = new AbortController();
    active.current = controller;
    setSending(true);
    setNotice(null);
    const photos: ScenePhoto[] = [];
    for (const image of images) {
      const mark = (state: Upload) => setUploads(current => ({ ...current, [image.uri]: state }));
      try {
        const known = uploaded.current.get(image.uri);
        if (known === undefined) mark('uploading');
        const mediaId = known ?? await onUpload(image, controller.signal);
        if (controller.signal.aborted) return;
        uploaded.current.set(image.uri, mediaId);
        mark('done');
        photos.push({ mediaId, uri: image.uri });
      } catch (error) {
        if (controller.signal.aborted) return;
        mark('failed');
        setNotice(kaelImageUploadNotice(error));
        setSending(false);
        return;
      }
    }
    await onAnswer(photos);
    if (controller.signal.aborted) return;
    uploaded.current.clear();
    setUploads({});
    setSending(false);
  };
  const skip = async () => {
    if (locked) return;
    const controller = new AbortController();
    active.current = controller;
    setSending(true);
    await onAnswer(null);
    if (!controller.signal.aborted) setSending(false);
  };
  const problem = notice ?? media.error;
  const ready = images.length > 0 && !locked;

  return <View testID="kael-photo-request" style={styles.root}>
    <View style={styles.head}>
      <Text accessibilityRole="header" style={styles.prompt}>{request.prompt}</Text>
      {request.hint !== '' && <Text style={styles.hint}>{request.hint}</Text>}
    </View>
    <View style={styles.tiles}>
      {Array.from({ length: request.max }, (_, index) => {
        const image = images[index];
        if (image === undefined) return index === images.length
          ? <Pressable key={`slot-${index}`} accessibilityRole="button" accessibilityLabel={localize('Thêm ảnh', 'Add a photo')} accessibilityState={{ disabled: locked }} disabled={locked} onPress={() => { setNotice(null); void media.pick(); }} style={({ pressed }) => [styles.tile, styles.next, pressed && styles.pressed]}>
            <Plus size={box.addIcon} color={reply.muted} strokeWidth={box.iconStroke}/>
          </Pressable>
          : <View key={`slot-${index}`} style={styles.tile}/>;
        const state = uploads[image.uri];
        const label = localize(`Ảnh ${index + 1}`, `Photo ${index + 1}`);
        return <View key={image.uri} style={styles.tile}>
          <Image source={{ uri: image.uri }} accessibilityLabel={label} style={styles.photo}/>
          {state !== undefined && <View accessible accessibilityLabel={state === 'uploading' ? localize(`${label}, đang tải lên`, `${label}, uploading`) : state === 'done' ? localize(`${label}, đã tải lên`, `${label}, uploaded`) : localize(`${label}, chưa tải được`, `${label}, not uploaded`)} style={styles.veil}>
            {state === 'uploading' ? <ActivityIndicator color={colors.solidFg}/> : state === 'done'
              ? <Check size={box.stateIcon} color={colors.solidFg} strokeWidth={box.stateStroke}/> : <TriangleAlert size={box.stateIcon} color={colors.solidFg} strokeWidth={box.stateStroke}/>}
          </View>}
          {!locked && <Pressable accessibilityRole="button" accessibilityLabel={localize(`Xóa ảnh ${index + 1}`, `Remove photo ${index + 1}`)} hitSlop={metrics.rowGap} onPress={() => { setNotice(null); media.remove(index); }} style={styles.dismiss}>
            <X size={box.dismissIcon} color={colors.solidFg} strokeWidth={box.stateStroke}/>
          </Pressable>}
        </View>;
      })}
    </View>
    {!full && <View style={styles.sources}>
      <PressScale accessibilityRole="button" accessibilityState={{ disabled: locked }} disabled={locked} onPress={() => { setNotice(null); void media.capture(); }} wrapperStyle={styles.grow} style={[styles.source, locked && styles.locked]}>
        <Image accessibilityIgnoresInvertColors source={photoArt.capture} style={styles.sourceArt}/><Text style={styles.sourceText}>{localize('Chụp ảnh', 'Take photo')}</Text>
      </PressScale>
      <PressScale accessibilityRole="button" accessibilityState={{ disabled: locked }} disabled={locked} onPress={() => { setNotice(null); void media.pick(); }} wrapperStyle={styles.grow} style={[styles.source, locked && styles.locked]}>
        <Image accessibilityIgnoresInvertColors source={photoArt.library} style={styles.sourceArt}/><Text style={styles.sourceText}>{localize('Thư viện', 'Library')}</Text>
      </PressScale>
    </View>}
    {problem !== null && <Text accessibilityLiveRegion="polite" style={styles.problem}>{problem}</Text>}
    <Text style={styles.privacy}>{localize('Kael phân tích ảnh. Thợ được mời xem được ảnh này.', 'Kael analyses these photos. Invited professionals can see them.')}</Text>
    <View style={styles.actions}>
      <PressScale accessibilityRole="button" accessibilityState={{ disabled: locked }} disabled={locked} onPress={() => { void skip(); }} style={styles.skip}><Text style={styles.skipText}>{localize('Bỏ qua', 'Skip')}</Text></PressScale>
      <PressScale accessibilityRole="button" accessibilityState={{ disabled: !ready, busy: sending }} disabled={!ready} onPress={() => { void send(); }} style={[styles.submit, ready && styles.submitReady]}>
        <Text style={[styles.submitText, ready && styles.submitTextReady]}>{sending ? localize('Đang gửi…', 'Sending…') : failed ? localize('Gửi lại', 'Send again') : localize('Gửi ảnh', 'Send photos')}</Text>
      </PressScale>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  root: { gap: rich.blockGap, paddingHorizontal: horizonLayout.kaelHomeScreen.replyInset },
  head: { gap: metrics.quarter },
  prompt: { color: reply.ink, fontSize: rich.leadSize, fontWeight: rich.leadWeight, lineHeight: rich.leadLineHeight, letterSpacing: rich.leadTracking },
  hint: { color: colors.muted, fontSize: metrics.bodySize, lineHeight: metrics.bodyLine },
  tiles: { flexDirection: 'row', gap: box.tileGap },
  tile: { flex: 1, aspectRatio: 1, borderRadius: box.tileRadius, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: reply.optionFill },
  next: { borderWidth: box.dash, borderStyle: 'dashed', borderColor: colors.faint },
  pressed: { opacity: metrics.pressedOpacity },
  photo: { ...StyleSheet.absoluteFill, borderRadius: box.tileRadius },
  veil: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.overlay },
  dismiss: { position: 'absolute', top: box.dismissInset, right: box.dismissInset, width: box.dismissSize, height: box.dismissSize, borderRadius: metrics.pillRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.solidBg },
  sources: { flexDirection: 'row', gap: box.tileGap },
  grow: { flex: 1 },
  source: { minHeight: metrics.questionOptionMin, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: metrics.rowGap, borderRadius: box.sourceRadius, backgroundColor: reply.optionFill },
  sourceArt: { width: box.sourceArt, height: box.sourceArt },
  sourceText: { color: reply.ink, fontSize: metrics.inputFont, fontWeight: metrics.titleWeight },
  locked: { opacity: metrics.lockedOpacity },
  problem: { color: colors.dangerFg, fontSize: metrics.bodySize, lineHeight: metrics.bodyLine },
  privacy: { color: colors.muted, fontSize: rich.captionSize, lineHeight: rich.captionLineHeight },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: metrics.rowGap },
  skip: { paddingHorizontal: metrics.taskPadding, height: metrics.questionOptionMin, justifyContent: 'center' },
  skipText: { color: colors.muted, fontSize: metrics.bodySize },
  submit: { paddingHorizontal: metrics.submitPaddingX, height: metrics.questionOptionMin, borderRadius: metrics.questionOptionRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.neutralBg },
  submitReady: { backgroundColor: colors.solidBg },
  submitText: { color: colors.faint, fontSize: metrics.bodySize, fontWeight: metrics.titleWeight },
  submitTextReady: { color: colors.solidFg },
});
