import Constants from 'expo-constants';
import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { Icon, PressScale, type CustomerSettings } from '@/features/shared';
import { appearances, languages, type Appearance, type Language } from '@/lib/preferences';
import { usePreferences } from '@/lib/preferences-provider';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { ThemeSwitch } from './theme-switch';
import { legalDocument, type LegalDocumentId } from './legal-content';
import { LiquidSwitch } from './liquid-switch';
import { releaseHistory } from './release-notes';
import { ReleaseAccordion } from './release-accordion';
import { settingsArt, type SettingsArtId } from './settings-art';
import { settingsStrings, type SettingsStrings } from './settings-strings';
import { createScrollMemory, SupportCard, SupportRow, SupportSection, SupportShell } from './support-shell';

const metrics = horizonLayout.supportScreens;
const colors = horizonColors.supportScreens;

function rowArt(id: SettingsArtId) {
  return <Image accessibilityIgnoresInvertColors source={settingsArt[id]} style={styles.artImage} />;
}

type ToggleId = keyof CustomerSettings;
type ScreenView = 'main' | 'language' | 'appearance' | 'releases' | LegalDocumentId;

function dateFormatter(language: Language) {
  const locale = language === 'en' ? 'en-GB' : 'vi-VN';
  return (iso: string) => new Date(iso).toLocaleDateString(locale);
}

export const defaultSettings: CustomerSettings = { push: true, quotes: true, messages: true, promotions: false, reduce_motion: false };

type Props = {
  onBack: () => void;
  guest?: boolean;
  onOpenPrivacy?: () => void;
  settings?: CustomerSettings;
  onChangeSettings?: (next: CustomerSettings) => Promise<void>;
  financeFailed?: boolean;
};

function OptionList<T extends string>({ options, labels, value, onSelect, note, strings }: { options: readonly T[]; labels: Record<T, string>; value: T; onSelect: (next: T) => void; note?: string; strings: SettingsStrings }) {
  return (
    <>
      <SupportSection>
        <SupportCard flush>
          {options.map(option => (
            <PressScale key={option} accessibilityRole="radio" accessibilityLabel={labels[option]} accessibilityState={{ checked: option === value }} aria-checked={option === value} onPress={() => onSelect(option)} style={styles.option}>
              <Text style={styles.optionLabel}>{labels[option]}</Text>
              {option === value ? <Icon name="check" size={metrics.chevronSize} /> : null}
            </PressScale>
          ))}
        </SupportCard>
      </SupportSection>
      {note ? <Text style={styles.note}>{note}</Text> : null}
    </>
  );
}

function ReleasesView({ language, strings, onBack }: { language: Language; strings: SettingsStrings; onBack: () => void }) {
  return (
    <SupportShell backLabel={strings.back} title={strings.version} onBack={onBack}>
      <ReleaseAccordion releases={releaseHistory} language={language} strings={strings} formatDate={dateFormatter(language)} />
    </SupportShell>
  );
}

function LegalView({ id, language, strings, onBack }: { id: LegalDocumentId; language: Language; strings: SettingsStrings; onBack: () => void }) {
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

export function SettingsScreen({ onBack, guest = false, onOpenPrivacy, settings, onChangeSettings, financeFailed }: Props) {
  const preferences = usePreferences();
  const strings = settingsStrings(preferences.language);
  const [toggles, setToggles] = useState<CustomerSettings>(settings ?? { ...defaultSettings, reduce_motion: preferences.reduceMotion });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [view, setView] = useState<ScreenView>('main');
  const [mainMemory] = useState(createScrollMemory);
  const [adopted, setAdopted] = useState(settings);
  if (settings !== adopted && !saving) {
    setAdopted(settings);
    if (settings) setToggles(settings);
  }
  const syncedMotion = settings?.reduce_motion;
  const { update, resolvedAppearance } = preferences;

  useEffect(() => {
    if (syncedMotion !== undefined) update({ reduceMotion: syncedMotion });
  }, [syncedMotion, update]);

  const toggle = (id: ToggleId) => {
    if (saving) return;
    const previous = toggles;
    const next = { ...toggles, [id]: !toggles[id] };
    setToggles(next);
    if (id === 'reduce_motion') update({ reduceMotion: next.reduce_motion });
    if (!onChangeSettings) return;
    setSaving(true);
    setSaveError(null);
    onChangeSettings(next).then(
      () => setSaving(false),
      () => {
        setToggles(previous);
        if (id === 'reduce_motion') update({ reduceMotion: previous.reduce_motion });
        setSaving(false);
        setSaveError(strings.saveError);
      },
    );
  };
  const switchFor = (id: ToggleId, label: string) => (
    <LiquidSwitch accessibilityLabel={label} value={toggles[id]} onValueChange={() => toggle(id)} />
  );
  const toMain = () => setView('main');

  if (view === 'releases') return <ReleasesView language={preferences.language} strings={strings} onBack={toMain} />;
  if (view === 'terms' || view === 'privacy') return <LegalView id={view} language={preferences.language} strings={strings} onBack={toMain} />;
  if (view === 'language') {
    return (
      <SupportShell backLabel={strings.back} title={strings.language} onBack={toMain}>
        <OptionList<Language> options={languages} labels={strings.languageNames} value={preferences.language} onSelect={language => update({ language })} note={strings.languageNote} strings={strings} />
      </SupportShell>
    );
  }
  if (view === 'appearance') {
    return (
      <SupportShell backLabel={strings.back} title={strings.appearance} onBack={toMain}>
        <SupportSection>
          <ThemeSwitch theme={resolvedAppearance} onThemeChange={appearance => update({ appearance })} label={resolvedAppearance === 'dark' ? strings.themeToLight : strings.themeToDark} accessibilityLabel={resolvedAppearance === 'dark' ? strings.themeToLight : strings.themeToDark} />
        </SupportSection>
        <OptionList<Appearance> options={appearances} labels={strings.appearanceNames} value={preferences.appearance} onSelect={appearance => update({ appearance })} strings={strings} />
      </SupportShell>
    );
  }

  return (
    <SupportShell backLabel={strings.back} title={strings.title} onBack={onBack} memory={mainMemory}>
      {financeFailed ? <Text accessibilityLiveRegion="polite" style={styles.note}>{preferences.language === 'vi' ? 'Không xác minh được quyền tài chính.' : 'Finance access could not be verified.'}</Text> : null}
      {guest ? null : <SupportSection title={strings.notifications}>
        {saveError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{saveError}</Text> : null}
        <SupportCard>
          <SupportRow leading={rowArt('push')} title={strings.push} detail={strings.pushDetail} trailing={switchFor('push', strings.push)} />
          <SupportRow leading={rowArt('quotes')} title={strings.quotes} trailing={switchFor('quotes', strings.quotes)} />
          <SupportRow leading={rowArt('messages')} title={strings.messages} trailing={switchFor('messages', strings.messages)} />
          <SupportRow leading={rowArt('promotions')} title={strings.promotions} trailing={switchFor('promotions', strings.promotions)} />
        </SupportCard>
      </SupportSection>}
      <SupportSection title={strings.general}>
        <SupportCard>
          <SupportRow leading={rowArt('language')} title={strings.language} detail={strings.languageNames[preferences.language]} onPress={() => setView('language')} />
          <SupportRow leading={rowArt('appearance')} title={strings.appearance} detail={strings.appearanceNames[preferences.appearance]} onPress={() => setView('appearance')} />
          <SupportRow leading={rowArt('reduce-motion')} title={strings.reduceMotion} trailing={switchFor('reduce_motion', strings.reduceMotion)} />
        </SupportCard>
      </SupportSection>
      {onOpenPrivacy ? <SupportSection>
        <SupportCard>
          <SupportRow leading={rowArt('ai-share')} title={strings.privacy} detail={strings.privacyDetail} onPress={onOpenPrivacy} />
        </SupportCard>
      </SupportSection> : null}
      <SupportSection title={strings.about}>
        <SupportCard>
          <SupportRow leading={rowArt('terms')} title={strings.terms} onPress={() => setView('terms')} />
          <SupportRow leading={rowArt('privacy')} title={strings.privacyPolicy} onPress={() => setView('privacy')} />
          <SupportRow leading={rowArt('version')} title={strings.version} detail={Constants.expoConfig?.version ?? ''} onPress={() => setView('releases')} />
        </SupportCard>
      </SupportSection>
    </SupportShell>
  );
}

const styles = StyleSheet.create({
  error: { color: colors.danger, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, marginBottom: metrics.sectionTitleGap, marginLeft: metrics.sectionTitleInset },
  option: { minHeight: metrics.rowMinHeight, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: metrics.rowPaddingHorizontal, paddingVertical: metrics.rowPaddingVertical },
  optionLabel: { color: horizonColors.text, fontSize: metrics.rowTitleSize, fontWeight: metrics.rowTitleWeight },
  note: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, marginLeft: metrics.sectionTitleInset },
  notice: { borderRadius: metrics.cardRadius, backgroundColor: colors.cardFill, padding: metrics.rowPaddingHorizontal, marginBottom: metrics.sectionGap },
  noticeText: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  summaryLine: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, paddingHorizontal: metrics.rowPaddingHorizontal, paddingVertical: metrics.rowPaddingVertical },
  paragraph: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, marginBottom: metrics.sectionTitleGap, marginLeft: metrics.sectionTitleInset },
  artImage: { width: metrics.rowArtSize, height: metrics.rowArtSize },
});
