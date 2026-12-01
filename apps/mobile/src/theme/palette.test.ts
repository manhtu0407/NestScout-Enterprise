import { Platform } from 'react-native';

import { horizonColors, horizonDark, horizonLight, horizonPalette } from './palette';

type Rgb = readonly [number, number, number];

function parse(color: string): { rgb: Rgb; alpha: number } {
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (hex) {
    const value = Number.parseInt(hex[1] ?? '000000', 16);
    return { rgb: [(value >> 16) & 255, (value >> 8) & 255, value & 255], alpha: hex[2] ? Number.parseInt(hex[2], 16) / 255 : 1 };
  }
  const rgba = /^rgba?\((\d+),(\d+),(\d+)(?:,([\d.]+))?\)$/.exec(color.replace(/\s/g, ''));
  if (!rgba) throw new Error(`unparsed color ${color}`);
  return { rgb: [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])], alpha: rgba[4] === undefined ? 1 : Number(rgba[4]) };
}

function over(color: string, backdrop: Rgb): Rgb {
  const { rgb, alpha } = parse(color);
  const mix = (channel: 0 | 1 | 2) => rgb[channel] * alpha + backdrop[channel] * (1 - alpha);
  return [mix(0), mix(1), mix(2)];
}

function luminance(rgb: Rgb): number {
  const linear = rgb.map(channel => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
}

function contrast(foreground: string, background: string, page: string): number {
  const backdrop = over(background, parse(page).rgb);
  const [a, b] = [luminance(over(foreground, backdrop)), luminance(backdrop)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const dark = horizonPalette('dark');

function textPairs(dark: ReturnType<typeof horizonPalette>): readonly (readonly [string, string, string])[] {
  return [
    [dark.text, dark.bg, 'text on base'],
    [dark.text, dark.bgCard, 'text on elevated card'],
    [dark.muted, dark.bg, 'muted on base'],
    [dark.muted, dark.bgCard, 'muted on elevated card'],
    [dark.sidebarList.groupTitle, dark.sidebarComponent.drawerBackgroundColor, 'sidebar group title'],
    [dark.chatComposer.inputText, dark.chatComposer.surface, 'composer input'],
    [dark.chatComposer.activeSendIcon, dark.chatComposer.activeSendSurface, 'send icon'],
    [dark.kaelHomeScreen.userBubbleText, dark.kaelHomeScreen.userBubbleBackgroundColor, 'user bubble'],
    [dark.designKit.text, dark.designKit.surface, 'kit text'],
    [dark.designKit.muted, dark.designKit.surface, 'kit muted'],
    [dark.supportScreens.primaryLabel, dark.supportScreens.primaryFill, 'primary action'],
    [dark.supportScreens.actionLabel, dark.supportScreens.cardFill, 'accent action'],
    [dark.signIn.title, dark.signIn.backdrop, 'sign-in title'],
    [dark.signIn.body, dark.signIn.backdrop, 'sign-in body'],
    [dark.signIn.ctaLabel, dark.signIn.cta, 'sign-in call to action'],
    [dark.signIn.error, dark.signIn.backdrop, 'sign-in error'],
    [dark.signIn.title, dark.signIn.cardFill, 'sign-in card title'],
    [dark.signIn.body, dark.signIn.cardFill, 'sign-in card body'],
    [dark.signIn.error, dark.signIn.cardFill, 'sign-in card error'],
    [dark.signIn.muted, dark.signIn.cardFooterFill, 'sign-in card footer'],
    [dark.signatureSheet.ink, dark.signatureSheet.padFill, 'signature ink'],
    [dark.signatureSheet.placeholder, dark.signatureSheet.padFill, 'signature placeholder'],
    [dark.signatureSheet.countdownText, dark.signatureSheet.countdownFill, 'signature countdown'],
    [dark.signatureSheet.paid, dark.editSheet.surface, 'signature payment line'],
    [dark.signatureSheet.note, dark.editSheet.surface, 'signature note'],
    [dark.signatureSheet.signedText, dark.signatureSheet.signedFill, 'signed mark'],
    [dark.autonomyPicker.triggerText, dark.autonomyPicker.askSurface, 'mode chip asking'],
    [dark.autonomyPicker.accentText, dark.autonomyPicker.autoSurface, 'mode chip automatic'],
    [dark.avatarPanel.title, dark.avatarPanel.surface, 'quick panel title'],
    [dark.avatarPanel.muted, dark.avatarPanel.surface, 'quick panel date'],
    [dark.avatarPanel.valueText, dark.avatarPanel.valueFill, 'quick panel usage value'],
    [dark.text, dark.pinnedShuffle.fill, 'pinned slot title'],
    [dark.muted, dark.pinnedShuffle.fill, 'pinned slot preview'],
    [dark.pinnedShuffle.turnIcon, dark.pinnedShuffle.turnFill, 'pinned slot turn button'],
    [dark.pinnedShuffle.badgeIcon, dark.pinnedShuffle.badgeFill, 'pinned slot mark'],
    [dark.requestsScreen.actionLabel, dark.requestsScreen.actionFill, 'request action'],
    [dark.workerJobs.noticeText, dark.workerJobs.noticeFill, 'notice'],
    [dark.confirmMorph.errorText, dark.confirmMorph.errorFill, 'error notice'],
    [dark.onboarding.body, dark.onboarding.cardSurface, 'onboarding body'],
    [dark.kaelRuntime.detailLabel, dark.kaelRuntime.cardSurface, 'runtime detail'],
    [dark.supportScreens.sectionTitle, dark.bg, 'section title'],
    [dark.chatHistory.time, dark.chatHistory.menuSurface, 'history time'],
    [dark.onboarding.body, dark.onboarding.cardSurface, 'onboarding card body'],
    [dark.requestsScreen.tabTextActive, dark.requestsScreen.indicator, 'selected segment'],
  ];
}

test.each(['standard', 'increased'] as const)('dark text keeps at least the 4.5:1 contrast Apple asks for with %s contrast', (level) => {
  const palette = horizonPalette('dark', level);
  const failing = textPairs(palette).filter(([foreground, background]) => contrast(foreground, background, palette.bg) < 4.5).map(([, , name]) => name);
  expect(failing).toEqual([]);
});

test('dark secondary text follows the Apple label hierarchy instead of fixed grays', () => {
  expect(dark.text).toBe('#FFFFFF');
  expect(dark.muted).toBe('rgba(235,235,245,0.6)');
  expect(dark.sidebarList.groupChevron).toBe('rgba(235,235,245,0.3)');
  expect(dark.supportScreens.separator).toBe('rgba(84,84,88,0.65)');
});

test('increased contrast strengthens secondary text, separators and accents in both appearances', () => {
  const increased = horizonPalette('dark', 'increased');
  expect(contrast(increased.muted, dark.bg, dark.bg)).toBeGreaterThan(contrast(dark.muted, dark.bg, dark.bg));
  expect(contrast(increased.supportScreens.separator, dark.bg, dark.bg)).toBeGreaterThan(contrast(dark.supportScreens.separator, dark.bg, dark.bg));
  expect(contrast(increased.signIn.error, dark.bg, dark.bg)).toBeGreaterThan(contrast(dark.signIn.error, dark.bg, dark.bg));
  const light = horizonPalette('light');
  const lightIncreased = horizonPalette('light', 'increased');
  expect(contrast(lightIncreased.muted, light.bg, light.bg)).toBeGreaterThan(contrast(light.muted, light.bg, light.bg));
  expect(lightIncreased.bg).toBe(light.bg);
  expect(increased.bg).toBe(dark.bg);
});

test('dark backgrounds step up from base to elevated levels so foreground layers advance', () => {
  const level = (color: string) => luminance(parse(color).rgb);
  expect(level(dark.bg)).toBeLessThan(level(dark.bgRaised));
  expect(level(dark.supportScreens.cardFill)).toBeLessThan(level(dark.supportScreens.tileFill));
  expect(level(dark.accountSheet.cardFill)).toBeLessThan(level(dark.accountSheet.tileFill));
});

test('every color that differs between appearances becomes one native dynamic color on iOS', () => {
  expect(Platform.OS).toBe('ios');
  expect(horizonColors.bg).toEqual({ dynamic: { light: horizonLight.bg, dark: horizonDark.bg } });
  expect(horizonColors.chatComposer.inputText).toEqual({ dynamic: { light: horizonLight.chatComposer.inputText, dark: horizonDark.chatComposer.inputText } });
  expect(horizonColors.designKit.qrLight).toBe('#FFFFFF');
  expect(horizonColors.designKit.qrDark).toBe(horizonLight.designKit.qrDark);
  expect(typeof horizonColors.chatComposer.surfaceShadow).toBe('string');
  expect(horizonColors.supportScreens.separator).toEqual({
    dynamic: { light: horizonLight.supportScreens.separator, dark: horizonDark.supportScreens.separator, highContrastLight: horizonPalette('light', 'increased').supportScreens.separator, highContrastDark: 'rgba(84,84,88,0.85)' },
  });
});
