import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { GlassSurface, Icon } from '@/features/shared';
import type { Language } from '@/lib/preferences';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import type { Release, ReleaseNote } from './release-notes';
import { supportStyles } from './support-shell';

const metrics = horizonLayout.whatsNew;
const colors = horizonColors.conversationMenu;

const copy = {
  vi: { title: (version: string) => `NestScout ${version} có gì mới`, feature: 'Tính năng mới', fix: 'Sửa lỗi', done: 'Đã hiểu' },
  en: { title: (version: string) => `What's new in NestScout ${version}`, feature: 'New', fix: 'Fixed', done: 'Got it' },
} as const;

export function ReleaseNoteRow({ note, language }: { note: ReleaseNote; language: Language }) {
  const strings = copy[language];
  return <View style={styles.row} accessible accessibilityLabel={`${note.kind === 'feature' ? strings.feature : strings.fix}: ${note.text}`}>
    <View style={styles.iconSlot}><Icon name={note.kind === 'feature' ? 'bolt' : 'check'} size={metrics.iconSize} color={colors.icon}/></View>
    <Text style={styles.text}>{note.text}</Text>
  </View>;
}

export function WhatsNewSheet({ release, language, onDismiss }: { release: Release; language: Language; onDismiss: () => void }) {
  const strings = copy[language];
  return <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onDismiss}>
    <View style={styles.backdrop}>
      <GlassSurface variant="sheet" radius={horizonLayout.glass.sheetRadius} role="dialog" accessibilityLabel={strings.title(release.version)} style={styles.sheet}>
        <Text accessibilityRole="header" style={styles.title}>{strings.title(release.version)}</Text>
        <ScrollView style={styles.list} contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}>
          {release.notes.map(note => <ReleaseNoteRow key={`${note.kind}:${note.text}`} note={note} language={language}/>)}
        </ScrollView>
        <Pressable accessibilityRole="button" accessibilityLabel={strings.done} onPress={onDismiss} style={supportStyles.primary}>
          <Text style={supportStyles.primaryLabel}>{strings.done}</Text>
        </Pressable>
      </GlassSurface>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'center', padding: metrics.inset, backgroundColor: colors.scrim },
  sheet: { maxWidth: metrics.maxWidth, width: metrics.fullWidth, alignSelf: 'center', padding: metrics.padding, gap: metrics.gap },
  title: { color: horizonColors.text, fontSize: metrics.titleSize, fontWeight: metrics.titleWeight },
  list: { maxHeight: metrics.listMaxHeight },
  listContent: { gap: metrics.rowGap },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: metrics.rowInnerGap },
  iconSlot: { paddingTop: metrics.iconOffset },
  text: { flex: 1, color: horizonColors.text, fontSize: metrics.textSize, lineHeight: metrics.textLineHeight },
});
