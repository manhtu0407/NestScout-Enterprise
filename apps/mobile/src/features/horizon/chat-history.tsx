import { useLocalizedCopy } from '@/lib/preferences-provider';
import { Dimensions, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { GlassIconButton, Icon, SwipeView } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { formatSentAt } from './message-time';
import { usePopoverAnchor } from './popover-anchor';

const metrics = horizonLayout.chatHistory;
const colors = horizonColors.chatHistory;

export type ChatHistoryEntry = { id: string; text: string; sentAt?: number };

export function recentQuestions(messages: readonly { id: string; role: 'user' | 'assistant'; text: string; sentAt?: number }[]): ChatHistoryEntry[] {
  const seen = new Set<string>();
  const entries: ChatHistoryEntry[] = [];
  for (let index = messages.length - 1; index >= 0 && entries.length < metrics.maxItems; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== 'user') continue;
    const text = message.text.trim();
    if (text === '' || seen.has(text)) continue;
    seen.add(text);
    entries.push({ id: message.id, text, sentAt: message.sentAt });
  }
  return entries;
}

type Props = { entries: readonly ChatHistoryEntry[]; onPick: (text: string) => void; disabled?: boolean };

type Anchor = { right: number; bottom: number };

export function ChatHistory({ entries, onPick, disabled = false }: Props) {
  const localize = useLocalizedCopy();
  const { trigger, anchor, open, close } = usePopoverAnchor<Anchor>(frame => {
    if (frame === null) return { right: metrics.edgeGap, bottom: metrics.fallbackBottom };
    const window = Dimensions.get('window');
    const widest = window.width - metrics.menuWidth - metrics.edgeGap;
    return { right: Math.max(metrics.edgeGap, Math.min(window.width - frame.x - frame.width, widest)), bottom: window.height - frame.y + metrics.anchorGap };
  });
  if (entries.length === 0) return null;
  return <>
    <View ref={trigger} collapsable={false}>
      <GlassIconButton label={localize("Lịch sử câu hỏi", "Question history")} hint={localize("Chọn lại một câu hỏi trước đó", "Choose a previous question")} expanded={anchor !== null} disabled={disabled} onPress={open}>
        <Icon name="history" size={horizonLayout.glass.iconSize}/>
      </GlassIconButton>
    </View>
    {anchor && <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
      <Pressable accessibilityRole="button" accessibilityLabel={localize("Đóng lịch sử câu hỏi", "Close question history")} onPress={close} style={styles.scrim}/>
      <View testID="chat-history-menu" accessibilityRole="menu" accessibilityLabel={localize("Lịch sử câu hỏi", "Question history")} pointerEvents="box-none" style={[styles.menu, anchor]}>
        <SwipeView testID="chat-history-grip" onSwipeUp={close}>
          <Text style={styles.header}>{localize("GẦN ĐÂY", "RECENT")}</Text>
        </SwipeView>
        <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
          {entries.map(entry => <Pressable
            key={entry.id}
            accessibilityRole="menuitem"
            accessibilityLabel={entry.text}
            onPress={() => { close(); onPick(entry.text); }}
            style={({ hovered }: { hovered?: boolean }) => [styles.row, hovered && styles.rowActive]}
          >
            <View style={styles.iconSlot}>
              <Icon name="history" size={metrics.iconSize} strokeWidth={metrics.iconStroke} color={colors.icon}/>
            </View>
            <View style={styles.copy}>
              <Text numberOfLines={metrics.textLines} style={styles.text}>{entry.text}</Text>
              {entry.sentAt !== undefined && <Text style={styles.time}>{formatSentAt(entry.sentAt)}</Text>}
            </View>
          </Pressable>)}
        </ScrollView>
      </View>
    </Modal>}
  </>;
}

const styles = StyleSheet.create({
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.scrim },
  menu: { position: 'absolute', width: metrics.menuWidth, padding: metrics.menuPadding, borderRadius: metrics.menuRadius, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.menuBorder, backgroundColor: colors.menuSurface, boxShadow: colors.menuShadow },
  header: { paddingHorizontal: metrics.headerPaddingHorizontal, paddingTop: metrics.headerPaddingTop, paddingBottom: metrics.headerPaddingBottom, color: colors.header, fontSize: metrics.headerFontSize, fontWeight: metrics.headerFontWeight, letterSpacing: metrics.headerTracking },
  list: { maxHeight: metrics.menuMaxHeight },
  row: { flexDirection: 'row', alignItems: 'center', gap: metrics.rowGap, padding: metrics.rowPadding, borderRadius: metrics.rowRadius },
  rowActive: { backgroundColor: colors.rowActive },
  iconSlot: { width: metrics.iconSlot, height: metrics.iconSlot, alignItems: 'center', justifyContent: 'center' },
  copy: { flex: 1, minWidth: 0, gap: metrics.copyGap },
  text: { color: colors.text, fontSize: metrics.textFontSize, lineHeight: metrics.textLineHeight },
  time: { color: colors.time, fontSize: metrics.timeFontSize },
});
