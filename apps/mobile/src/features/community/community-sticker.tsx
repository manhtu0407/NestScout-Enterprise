import { Image, ScrollView, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';

import { Icon, PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { stickerImages } from './community-art';
import { communityStickers, splitSticker, stickerName, type CommunityStickerId } from './community-model';
import type { Localize } from './community-ui';

const community = horizonLayout.communityStyle;
const colors = horizonColors.supportScreens;

export function CommunityBody({ body, localize, style, numberOfLines }: { body: string; localize: Localize; style: StyleProp<TextStyle>; numberOfLines?: number }) {
  const { text, sticker } = splitSticker(body);
  return (
    <>
      {text !== '' ? <Text style={style} numberOfLines={numberOfLines}>{text}</Text> : null}
      {sticker !== null ? <Image accessibilityIgnoresInvertColors accessibilityLabel={`Sticker: ${stickerName(sticker, localize)}`} source={stickerImages[sticker]} style={styles.posted} /> : null}
    </>
  );
}

export function StickerPicker({ localize, onPick }: { localize: Localize; onPick: (sticker: CommunityStickerId) => void }) {
  return (
    <ScrollView style={styles.picker} contentContainerStyle={styles.grid} keyboardShouldPersistTaps="handled">
      {communityStickers.map(entry => (
        <PressScale key={entry.id} accessibilityRole="button" accessibilityLabel={`Sticker ${localize(entry.vi, entry.en)}`} onPress={() => onPick(entry.id)} style={styles.cell}>
          <Image accessibilityIgnoresInvertColors source={stickerImages[entry.id]} style={styles.choice} />
        </PressScale>
      ))}
    </ScrollView>
  );
}

export function StickerAttachment({ sticker, localize, onRemove }: { sticker: CommunityStickerId; localize: Localize; onRemove: () => void }) {
  return (
    <View style={styles.attachment}>
      <Image accessibilityIgnoresInvertColors accessibilityLabel={`Sticker: ${stickerName(sticker, localize)}`} source={stickerImages[sticker]} style={styles.choice} />
      <PressScale accessibilityRole="button" accessibilityLabel={localize('Xóa sticker', 'Remove sticker')} onPress={onRemove} style={styles.remove}>
        <Icon name="close" size={community.iconSize16} color={colors.mediaIcon} />
      </PressScale>
    </View>
  );
}

const styles = StyleSheet.create({
  posted: { width: community.size120, height: community.size120 },
  picker: { maxHeight: community.size150 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: community.space4, padding: community.space4 },
  cell: { width: community.size60, height: community.size60 },
  choice: { width: community.size60, height: community.size60 },
  attachment: { flexDirection: 'row', alignItems: 'flex-start', gap: community.space4 },
  remove: { width: community.size22, height: community.size22, borderRadius: community.radius11, backgroundColor: colors.mediaScrim, alignItems: 'center', justifyContent: 'center' },
});
