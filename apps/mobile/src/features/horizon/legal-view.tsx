import { StyleSheet, Text, View } from 'react-native';

import type { Language } from '@/lib/preferences';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { legalDocument, type LegalDocumentId } from './legal-content';
import type { SettingsStrings } from './settings-strings';
import { SupportCard, SupportSection, SupportShell } from './support-shell';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;

export function LegalView({ id, language, strings, onBack }: { id: LegalDocumentId; language: Language; strings: SettingsStrings; onBack: () => void }) {
  const document = legalDocument(language, id);
  return (
    <SupportShell backLabel={strings.back} title={id === 'privacy' ? strings.privacyHeader : document.title} subtitle={document.version} onBack={onBack}>
      <View style={styles.notice}><Text style={styles.noticeText}>{document.notice}</Text></View>
      {document.summary.length > 0 ? (
        <SupportSection title={strings.legalSummary}>
          <SupportCard>
            {document.summary.map(line => <Text key={line} style={styles.summaryLine}>{line}</Text>)}
          </SupportCard>
        </SupportSection>
      ) : null}
      {document.sections.map(section => (
        <SupportSection key={section.heading} title={section.heading}>
          {section.paragraphs.map(paragraph => <Text key={paragraph} style={styles.paragraph}>{paragraph}</Text>)}
        </SupportSection>
      ))}
    </SupportShell>
  );
}

const styles = StyleSheet.create({
  notice: { borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, padding: metrics.rowPaddingHorizontal, marginBottom: metrics.sectionGap },
  noticeText: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  summaryLine: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, paddingHorizontal: metrics.rowPaddingHorizontal, paddingVertical: metrics.rowPaddingVertical },
  paragraph: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, marginBottom: metrics.sectionTitleGap, marginLeft: metrics.sectionTitleInset },
});
