import { DynamicColorIOS, Platform, type ColorValue } from 'react-native';

import { usePreferences } from '@/lib/preferences-provider';
import { parseLaunchAppearance, webLaunchAppearanceKey, type ResolvedAppearance } from '@/lib/preferences';
import { horizonLayout } from '@/theme/layout';

export type Palette = Readonly<{
  background: string;
  surface: string;
  text: string;
  mutedText: string;
  border: string;
  accent: string;
  onAccent: string;
  danger: string;
  success: string;
  warning: string;
  shadow: string;
  brandPrimary: string;
  brandSecondary: string;
}>;

const light: Palette = {
  background: '#f5fbf9', surface: '#ffffff', text: '#253436', mutedText: '#465e5d',
  border: '#687d7a', accent: '#145c57', onAccent: '#ffffff', danger: '#b00020',
  success: '#176b43', warning: '#795200', shadow: '#000000', brandPrimary: '#a5e6d8', brandSecondary: '#8fe3d4',
};

const dark: Palette = {
  background: '#000000', surface: '#1c1c1e', text: '#ffffff', mutedText: '#98989f',
  border: '#8e8e93', accent: '#a5e6d8', onAccent: '#253436', danger: '#ff8f96',
  success: '#8bd7aa', warning: '#f2c86b', shadow: '#000000', brandPrimary: '#a5e6d8', brandSecondary: '#8fe3d4',
};

export function paletteForAppearance(appearance: 'light' | 'dark' | null | undefined): Palette {
  return appearance === 'dark' ? dark : light;
}

export function usePalette(): Palette {
  return paletteForAppearance(usePreferences().resolvedAppearance);
}

export const horizonLight = {
  lockup: { wordmark: '#141820' },
  sidebarList: {
    groupTitle: '#6E6E73', groupChevron: '#6B7683',
    pressed: 'rgba(60,60,67,0.08)', icon: '#11161C', accent: '#91E5D6', onAccent: '#0B0F14', badge: '#11161C', onBadge: '#FFFFFF',
  },
  profileKit: {
    cardFill: '#F4F6F8', warnFill: '#FFF1F3', warnText: '#9F1239', warnTrack: 'rgba(190,18,60,0.14)', warnBar: '#E11D48',
    okFill: '#E3F5F1', okText: '#0A6F64', okBar: '#0E9E8E', tileFill: '#FFFFFF', tileIcon: '#11161C', required: '#9F1239', requiredFill: '#FFE4E9',
    optional: '#6B7683', optionalFill: '#E7EAEE', pendingFill: '#EEF1F4', pendingText: '#4A5563', verifiedFill: '#DDF3EC', verifiedText: '#0A6F64',
    rejectedFill: '#FDE6EA', rejectedText: '#C2294A', dropBorder: '#B8C0CA', dropFill: '#FFFFFF', dropText: '#11161C', dropMuted: '#6B7683',
    separator: 'rgba(60,60,67,0.12)', removeFill: 'rgba(60,60,67,0.08)', removeIcon: '#4A5563',
  },
  workerSidebar: {
    surface: '#FFFFFF', cardFill: '#F4F6F8', ink: '#11161C', muted: '#6B7683', hairline: 'rgba(60,60,67,0.12)',
    accentText: '#0A6F64', accentSoft: 'rgba(14,158,142,0.14)', online: '#0E9E8E', offline: '#9AA0AB',
    statFill: '#FFFFFF', statIcon: '#11161C', switchOff: '#D3D8DF', switchThumb: '#FFFFFF', needsText: '#BE123C', badge: '#11161C', onBadge: '#FFFFFF',
  },
  kaelAvatar: { background: '#FFFFFF', border: '#E3E9EE', shadow: '#4F7482', ring: 'rgba(255,255,255,0.74)' },
  chatComposer: {
    surface: 'rgba(118,118,128,0.12)',
    mediaRemoveSurface: '#DDE1E6',
    noticeText: '#6B7078',
    surfaceBorder: 'rgba(60,60,67,0.16)',
    focusedBorder: 'rgba(60,60,67,0.3)',
    surfaceShadow: '0 2px 12px rgba(60,60,67,0.08)',
    inputText: '#0B0F14',
    placeholder: '#8A8A90',
    mediaIcon: '#1C2127',
    voiceIcon: '#4A525C',
    idleSendSurface: 'rgba(118,118,128,0.16)',
    idleSendBorder: 'rgba(60,60,67,0.06)',
    idleSendIcon: '#8E8E93',
    activeSendSurface: '#0B0F14',
    activeSendIcon: '#FFFFFF',
    voiceSurface: '#DEDEE1',
    voiceBar: '#3C4650',
    voiceCancelFill: '#0B0F14',
    voiceCancelIcon: '#FFFFFF',
    voiceSendFill: 'rgba(60,60,67,0.16)',
    voiceSendIcon: '#0B0F14',
  },
  slideConfirm: {
    track: '#0B0F14',
    fill: '#0E9E8E',
    thumb: '#FFFFFF',
    thumbIcon: '#0B0F14',
    label: 'rgba(255,255,255,0.68)',
    thumbShadow: '0 2px 8px rgba(0,0,0,0.28)',
  },
  notificationBanner: {
    title: '#0B0F14',
    body: 'rgba(11,15,20,0.78)',
    time: 'rgba(60,60,67,0.62)',
    actionFill: 'rgba(60,60,67,0.12)',
    actionInk: '#0B0F14',
    primaryFill: '#0E9E8E',
    primaryInk: '#FFFFFF',
  },
  notificationGlyph: {
    info: { ink: '#0A7F72', fill: '#BFEAE3' },
    success: { ink: '#1E8449', fill: '#C4EBCF' },
    attention: { ink: '#B25E00', fill: '#FFDDB0' },
    critical: { ink: '#D1203F', fill: '#FFC9D2' },
    delight: { ink: '#A86B00', fill: '#FFE59A' },
    badgeSurface: '#FFFFFF',
  },
  kaelHomeScreen: {
    userBubbleBackgroundColor: '#D9F2EE',
    userBubbleText: '#0B3B36',
    disclaimerColor: '#6B7683',
    consentSurface: '#EEF6F4',
    consentText: '#2B3A38',
    consentActionSurface: '#91E5D6',
    consentActionText: '#0B3B36',
  },
  liquid: {
    controlFill: 'rgba(255,255,255,0.36)',
    sheetFill: 'rgba(255,255,255,0.74)',
    solidFill: '#F7F8FA',
    solidBorder: 'rgba(60,60,67,0.18)',
    contrastBorder: 'rgba(0,0,0,0.55)',
    controlShadow: '0 8px 18px rgba(20,73,66,0.08), inset 0 0 0 0.5px rgba(0,0,0,0.08), inset 0 1px 0 rgba(255,255,255,0.40)',
    sheetShadow: '0 18px 38px rgba(20,73,66,0.14), inset 0 1px 0 rgba(255,255,255,0.40)',
    pressHighlight: 'rgba(60,60,67,0.08)',
    glow: 'rgba(255,255,255,0.55)',
    tint: { neutral: undefined, accent: '#91E5D6', light: '#FFFFFF' },
    lightFill: 'rgba(255,255,255,0.97)',
    lightShadow: '0 10px 26px rgba(20,30,40,0.16), inset 0 1px 0 rgba(255,255,255,0.9)',
    accentFill: 'rgba(145,229,214,0.62)',
    accentSolid: '#91E5D6',
    accentShadow: '0 10px 22px rgba(20,120,105,0.20), inset 0 1px 0 rgba(255,255,255,0.45)',
    frost: [
      { offset: 0, color: '#FFFFFF', opacity: 0.32 },
      { offset: 0.48, color: '#FFFFFF', opacity: 0.12 },
      { offset: 1, color: '#FFFFFF', opacity: 0.06 },
    ],
    rim: [
      { offset: 0, color: '#FFFFFF', opacity: 0.95 },
      { offset: 0.5, color: '#144942', opacity: 0.14 },
      { offset: 1, color: '#FFFFFF', opacity: 0.95 },
    ],
  },
  affectLab: {
    accent: '#2F6BFF', accentSoft: 'rgba(47,107,255,0.14)', surface: '#FFFFFF', border: '#E3E7EC', text: '#141820', muted: '#5B6672', faint: '#9AA3AF',
    error: '#D4322C', errorFill: 'rgba(212,50,44,0.08)', success: '#0E9E8E', successFill: 'rgba(14,158,142,0.12)', track: '#EEF1F4', chip: '#F2F4F7',
    skeleton: '#E9ECF0', sweep: 'rgba(255,255,255,0.75)', shimmerBase: '#9AA3AF', shimmerHighlight: '#141820', page: '#F7F8FA',
  },
  designKit: {
    page: '#F7F8FA', surface: '#FFFFFF', border: '#E3E7EC', text: '#141820', muted: '#5B6672', faint: '#9AA3AF',
    kaelBubble: '#F2F4F7', userBubble: '#141820', userText: '#FFFFFF', accent: '#2F6BFF', accentSoft: 'rgba(47,107,255,0.12)',
    neutralFg: '#5B6672', neutralBg: '#EEF1F4', infoFg: '#2F6BFF', infoBg: 'rgba(47,107,255,0.12)',
    successFg: '#0B7A6D', successBg: 'rgba(14,158,142,0.14)', warnFg: '#9A5B00', warnBg: '#FFF1D6', dangerFg: '#C02B25', dangerBg: 'rgba(212,50,44,0.10)',
    solidFg: '#FFFFFF', solidBg: '#141820', ring: '#FFFFFF', qrDark: '#141820', qrLight: '#FFFFFF', overlay: 'rgba(20,24,32,0.55)',
    googleBlue: '#4285F4', googleRed: '#EA4335', googleYellow: '#FBBC05', googleGreen: '#34A853', facebookBlue: '#1877F2', gmailGreen: '#4CAF50', gmailBlue: '#1E88E5', gmailRed: '#E53935', gmailDarkRed: '#C62828', gmailYellow: '#FBC02D',
    chipLime: { fg: '#2F6B12', bg: '#E4F4C8' }, chipRose: { fg: '#A8123E', bg: '#F8CBD6' }, chipYellow: { fg: '#7D5200', bg: '#FCEFB4' }, chipCyan: { fg: '#17617E', bg: '#C9ECF0' },
    chipNeutral: { fg: '#666666', bg: '#EBEBEB' }, chipGray: { fg: '#0B0B0B', bg: '#F7F7F7' }, chipSoft: { fg: '#666666', bg: '#F7F7F7' },
    dotGreen: '#22A06B', dotYellow: '#E8A317', dotIndigo: '#5B5BD6', dotRed: '#D4322C',
    calendarToday: '#2F6BFF', calendarOff: '#C4CAD2',
    sourceTints: ['#FFE1D6', '#DCE8FB', '#E8DFF8', '#DDF3E4', '#FFEFC9'],
    avatars: ['#FDE2E4', '#DCE8FB', '#DDF3E4', '#FFEFC9', '#E8DFF8'],
  },
  kaelMotion: {
    shimmerBase: '#7C7C7C', shimmerHighlight: '#0D0D0D',
    orbDot: '#141820', orbCore: '#141820', orbRest: '#9AA3AF',
    noteText: '#4A5260',
    spinnerTrack: '#E4E7EC', spinnerArc: '#141820', spinnerDone: '#141820', spinnerCheck: '#FFFFFF',
  },
  kaelRuntime: {
    cardSurface: '#F2F4F7', cardBorder: 'rgba(60,60,67,0.10)', title: '#11161C', detailLabel: '#5B6672', detailValue: '#11161C',
    decline: '#5B6672', taskTitle: '#11161C', taskStatus: '#5B6672', incomplete: '#6B7683', taskSurface: '#F5F6F8',
    dotActive: '#0E9E8E', dotDone: '#176B43', dotStopped: '#9AA3AF',
  },
  kaelAttention: {
    ink: '#11161C', inkMuted: '#5B6672', accent: '#145C57', onAccent: '#FFFFFF', border: 'rgba(60,60,67,0.12)',
    waitDot: '#0E9E8E', warnDot: '#B26B00', okDot: '#176B43',
    waitSurface: '#F0F2F5', warnSurface: '#FFF5E2', okSurface: '#E8F5EC',
    warnBorder: '#B26B0040', okBorder: '#176B4340',
  },
  appMotion: {
    heartIdle: '#9AA3AF', labBadge: '#0E9E8E', labBadgeText: '#FFFFFF', labNotice: '#141820', labNoticeText: '#FFFFFF',
  },
  skeleton: {
    base: '#ECEFF3',
    shimmer: [
      { offset: 0, color: '#FFFFFF', opacity: 0 },
      { offset: 0.5, color: '#FFFFFF', opacity: 0.75 },
      { offset: 1, color: '#FFFFFF', opacity: 0 },
    ],
  },
  recentSession: {
    activeFill: 'rgba(14,158,142,0.10)', busyText: '#4A525C', actionIcon: '#1C2127',
  },
  pinnedShuffle: {
    fill: '#F4F6F8', activeFill: '#E3F5F1', badgeFill: '#FFFFFF', badgeIcon: '#0A6F64', turnFill: '#FFFFFF', turnIcon: '#1C2127',
  },
  requestsScreen: {
    tabsFill: 'rgba(118,118,128,0.12)', indicator: '#FFFFFF', indicatorShadow: '0 1px 4px rgba(0,0,0,0.12)',
    tabText: '#5B6672', tabTextActive: '#11161C', cardFill: '#F5F6F8', tileFill: '#FFFFFF',
    chipFill: '#11161C', chipText: '#FFFFFF', emptyIcon: '#8A8A90',
    stepFill: '#0E9E8E', stepTrack: 'rgba(118,118,128,0.18)', photoFill: 'rgba(118,118,128,0.18)', stepCaption: '#5B6672', nextFill: '#FFFFFF', nextAccent: '#0A6F64', nextAccentFill: 'rgba(14,158,142,0.12)', infoLabel: '#6B7683',
    timelineDone: '#0E9E8E', timelineDoneIcon: '#FFFFFF', timelineCurrent: '#11161C', timelinePending: 'rgba(118,118,128,0.22)', timelineLine: 'rgba(118,118,128,0.22)', timelinePendingText: '#8A8A90', actionFill: '#0B0F14', actionLabel: '#FFFFFF', actionSecondaryFill: 'rgba(118,118,128,0.12)', actionSecondaryLabel: '#11161C', chevron: '#9AA0AB', toggleFill: 'rgba(118,118,128,0.12)', toggleIcon: '#3C4650',
  },
  confirmMorph: {
    restFill: '#F4F5F7', restLabel: '#11161C', promptText: '#11161C', cancelLabel: '#11161C',
    dangerFill: '#D4322C', dangerLabel: '#FFFFFF', neutralFill: '#0B0F14', neutralLabel: '#FFFFFF', holdTrack: 'rgba(255,255,255,0.34)',
    pendingText: '#5B6672', doneFill: 'rgba(14,158,142,0.12)', doneText: '#0A6F64', errorFill: 'rgba(212,50,44,0.10)', errorText: '#C02B25', undoLabel: '#0A6F64',
  },
  rating: { on: '#E8A317', empty: '#D3D8DF', word: '#11161C', wordEmpty: '#8A8A90' },
  passwordStrength: {
    track: 'rgba(118,118,128,0.18)', levels: ['#D4322C', '#E8A317', '#0E9E8E', '#0A6F64'], word: '#5B6672', action: '#0A6F64',
    ruleOff: 'rgba(118,118,128,0.28)', ruleOn: '#0E9E8E', checkIcon: '#FFFFFF', ruleText: '#6B7683', ruleTextOn: '#11161C',
  },
  timePicker: {
    label: '#5B6672', surface: '#FFFFFF', border: '#E3E7EC', text: '#141820', placeholder: '#9AA3AF', icon: '#5B6672',
    accent: '#2F6BFF', accentSoft: 'rgba(47,107,255,0.12)',
  },
  reactions: {
    fill: '#FFFFFF', border: '#E3E7EC', text: '#11161C', icon: '#5B6672', trayFill: '#F4F5F7',
    reactedFill: 'rgba(14,158,142,0.12)', reactedBorder: 'rgba(14,158,142,0.4)', reactedText: '#0A6F64',
  },
  themeSwitch: { fill: '#F4F5F7', text: '#11161C', sun: '#E8A317', moon: '#5B6672' },
  workerEarnings: {
    heroFill: '#E9EBEE', heroLabel: '#5B6672', heroAmount: '#11161C', heroMeta: '#5B6672',
    chartFill: '#F5F6F8', barFill: 'rgba(14,158,142,0.28)', barToday: '#0E9E8E', barLabel: '#6B7683', barLabelToday: '#11161C', chartTitle: '#6B7683',
    amount: '#0B7C70', quickFill: 'rgba(118,118,128,0.12)', quickText: '#11161C',
    cardFill: '#F4F5F7', deltaFill: 'rgba(14,158,142,0.16)', deltaText: '#0A6F64', segmentTrack: 'rgba(118,118,128,0.12)', segmentActive: '#FFFFFF', segmentText: '#6B7683', segmentActiveText: '#11161C',
    heat1: 'rgba(14,158,142,0.26)', heat2: 'rgba(14,158,142,0.5)', heat3: 'rgba(14,158,142,0.76)', heat4: '#0B7C70', plotTrack: '#E6E9ED', plotBar: 'rgba(14,158,142,0.38)', plotBarActive: '#0E9E8E', axisLabel: '#7A8491', statFill: '#FFFFFF', statLabel: '#6B7683', statValue: '#11161C',
    stateFill: 'rgba(118,118,128,0.12)', stateText: '#4A5563', stateDoneFill: 'rgba(14,158,142,0.16)', stateDoneText: '#0A6F64', stepIndexFill: '#FFFFFF',
  },
  workerJobs: {
    chipFill: 'rgba(118,118,128,0.12)', chipClearFill: 'rgba(118,118,128,0)', chipText: '#3C4650', chipActiveFill: '#0B0F14', chipActiveText: '#FFFFFF',
    chipCountFill: 'rgba(60,60,67,0.14)', chipCountText: '#3C4650', chipActiveCountFill: 'rgba(255,255,255,0.22)',
    noticeFill: 'rgba(14,158,142,0.12)', noticeText: '#0A6F64',
    waitingFill: 'rgba(118,118,128,0.12)', waitingText: '#11161C',
    composerFill: '#FFFFFF', fieldFill: '#F5F6F8', fieldText: '#0B0F14', fieldBorder: 'transparent', placeholder: '#9A9AA1', factIcon: '#6B7683',
  },
  floatingField: {
    fill: '#FFFFFF', labelFill: '#FFFFFF', border: 'rgba(60,60,67,0.20)', borderActive: '#0E9E8E', borderError: '#D4322C',
    value: '#0B0F14', placeholder: '#8A8A90', label: '#5B6672', labelActive: '#0A6F64', error: '#B3261E',
  },
  editSheet: {
    scrim: 'rgba(11,15,20,0.36)', surface: '#FFFFFF', handle: 'rgba(60,60,67,0.22)', title: '#0B0F14', closeFill: 'rgba(118,118,128,0.12)',
    closeIcon: '#11161C', confirmText: '#3C4650', badgeFill: '#0B0F14', badgeIcon: '#FFFFFF', badgeRing: '#FFFFFF',
  },
  signatureSheet: {
    padFill: '#F7F8FA', padBorder: 'rgba(60,60,67,0.28)', ink: '#0B0F14', baseline: 'rgba(60,60,67,0.18)', placeholder: '#6B7683',
    countdownFill: 'rgba(118,118,128,0.12)', countdownText: '#3C4650', paid: '#0A6F64', note: '#5B6672', signedFill: 'rgba(14,158,142,0.14)', signedText: '#0A6F64',
  },
  supportScreens: {
    cardFill: '#F5F6F8', tileFill: '#FFFFFF', separator: 'rgba(60,60,67,0.10)',
    sectionTitle: '#6B7683', chevron: '#9AA0AB', unreadDot: '#0E9E8E', unreadTile: 'rgba(14,158,142,0.14)', unreadIcon: '#0A6F64',
    danger: '#D4322C', valid: '#1E7B3C', switchOn: '#0E9E8E', switchOff: '#D9DCE1', switchThumb: '#FFFFFF',
    searchFill: 'rgba(118,118,128,0.12)', searchPlaceholder: '#8A8A90', searchIcon: '#5B6672',
    heroFill: '#F5F6F8', avatarFill: '#ECEEF1', avatarInitial: '#11161C', chipFill: 'rgba(118,118,128,0.12)', chipText: '#3C4650',
    primaryFill: '#0B0F14', primaryLabel: '#FFFFFF', secondaryFill: 'rgba(118,118,128,0.12)', secondaryLabel: '#11161C',
    actionLabel: '#0B7C70', quoteAccepted: '#0B7C70', quoteAcceptedFill: 'rgba(14,158,142,0.12)', quoteDeclined: '#B3261E', quoteDeclinedFill: 'rgba(212,50,44,0.10)', heartFilled: '#D4322C', emptyIcon: '#8A8A90',
    switchThumbShadow: '0 3px 8px rgba(0,0,0,0.15), 0 1px 1px rgba(0,0,0,0.16)', ratingStar: '#E8A317', strengthTrack: 'rgba(118,118,128,0.16)', strengthBar: '#0E9E8E', skillChipFill: 'rgba(14,158,142,0.10)', skillChipText: '#0A6F64',
  },
  accountSheet: {
    handle: 'rgba(60,60,67,0.22)', closeFill: 'rgba(118,118,128,0.12)', closeFocus: 'rgba(118,118,128,0.24)',
    avatarFill: '#ECEEF1', avatarRing: '#FFFFFF', avatarInitial: '#11161C',
    chipFill: 'rgba(118,118,128,0.12)', chipText: '#3C4650',
    cardFill: '#F5F6F8', tileFill: '#FFFFFF', separator: 'rgba(60,60,67,0.10)', rowActive: 'rgba(60,60,67,0.07)',
  },
  composerMenu: {
    scrim: 'rgba(0,0,0,0.06)', fill: '#DEDEE1', icon: '#11161C', labelSurface: '#FFFFFF', labelBorder: 'rgba(60,60,67,0.12)', detail: '#8A8A90',
  },
  avatarPanel: {
    scrim: 'rgba(0,0,0,0.10)', surface: '#FFFFFF', border: 'rgba(60,60,67,0.12)', shadow: '0 18px 44px rgba(11,15,20,0.22)', title: '#11161C', muted: '#5B6470', divider: 'rgba(60,60,67,0.10)', rowActive: 'rgba(118,118,128,0.12)', valueFill: 'rgba(14,158,142,0.14)', valueText: '#0A6F64',
  },
  autonomyPicker: {
    triggerText: '#4A525C', accentText: '#0A6F64', askSurface: 'rgba(118,118,128,0.14)', autoSurface: 'rgba(14,158,142,0.14)',
  },
  onboarding: {
    scrim: 'rgba(11,15,20,0.58)', ringBorder: 'rgba(255,255,255,0.94)', spotlightShadow: `0 0 0 ${horizonLayout.onboarding.spotlightSpread}px rgba(11,15,20,0.58)`,
    cardSurface: '#FFFFFF', cardBorder: 'rgba(60,60,67,0.12)', cardShadow: '0 18px 48px rgba(11,15,20,0.30)',
    label: '#6B7683', title: '#0B0F14', body: '#4A525C', skip: '#6B7683',
    noteSurface: '#FDEEE6', noteText: '#8A3B12',
    primaryFill: '#91E5D6', primaryText: '#0B0F14', ghostFill: 'rgba(118,118,128,0.12)', ghostText: '#0B0F14', link: '#0A6F64',
    dot: 'rgba(60,60,67,0.18)', dotActive: '#0B0F14',
  },
  onboardingGuide: {
    tileFill: 'rgba(14,158,142,0.14)', tileIcon: '#0A6F64', tileFillUpcoming: 'rgba(118,118,128,0.14)', tileIconUpcoming: '#4A525C',
    badgeFill: 'rgba(118,118,128,0.14)', badgeText: '#4A525C', scrim: 'rgba(11,15,20,0.42)',
    ringBorder: '#0E9E8E', ringGlow: 'rgba(14,158,142,0.22)', ringShadow: `0 0 0 ${horizonLayout.onboardingGuide.ringGlowSpread}px rgba(14,158,142,0.22)`,
  },
  chatHistory: {
    scrim: 'rgba(0,0,0,0.06)', menuSurface: '#FFFFFF', menuBorder: 'rgba(60,60,67,0.12)', menuShadow: '0 10px 30px rgba(11,15,20,0.16)',
    rowActive: 'rgba(118,118,128,0.12)', iconSurface: '#EEEFF1', icon: '#1C2127', header: '#6B7078', text: '#0B0F14', time: '#8A8A90',
  },
  kaelNav: { title: '#11161C' },
  conversationMenu: {
    scrim: 'rgba(0,0,0,0.12)', pressed: 'rgba(60,60,67,0.08)', icon: '#11161C', title: '#6B7683', danger: '#D4322C',
  },
  horizonEntry: { noticeSurface: '#FDEEE6', noticeText: '#8A3B12' },
  previewDemo: { surface: 'rgba(17,22,28,0.72)', text: '#FFFFFF' },
  signIn: {
    backdrop: '#F3F4F6',
    cardFill: '#FFFFFF', cardFooterFill: '#ECEDF0', cardBorder: 'rgba(60,60,67,0.16)', cardShadow: '0 18px 44px rgba(11,15,20,0.08)', divider: 'rgba(60,60,67,0.18)',
    accent: { client: '#0E9E8E', worker: '#B45F06' },
    accentText: { client: '#0A6F64', worker: '#8F4A00' },
    accentSoft: { client: 'rgba(14,158,142,0.14)', worker: 'rgba(180,95,6,0.14)' },
    glow: { client: '#12B5A3', worker: '#F29A2E' },
    title: '#0B0F14', body: '#4A525C', muted: '#6B7683',
    switchTrack: 'rgba(118,118,128,0.14)', switchThumb: '#FFFFFF', switchThumbShadow: '0 3px 10px rgba(11,15,20,0.14), 0 0 0 0.5px rgba(60,60,67,0.10)',
    switchActive: '#0B0F14', switchIdle: '#5B6672',
    fieldBorder: 'transparent',
    prefixFill: 'rgba(118,118,128,0.12)', prefixText: '#0B0F14',
    caret: '#0B0F14',
    ctaShadow: { client: '0 14px 30px rgba(18,181,163,0.34)', worker: '0 14px 30px rgba(242,154,46,0.34)' },
    cta: '#0B0F14', ctaLabel: '#FFFFFF', ctaOff: 'rgba(118,118,128,0.20)', ctaOffLabel: '#8E8E93',
    error: '#C0262D', errorSoft: 'rgba(192,38,45,0.10)', success: '#176B43', successSoft: 'rgba(23,107,67,0.14)',
    otpFill: 'rgba(118,118,128,0.12)', otpFilledFill: '#FFFFFF', otpDigit: '#0B0F14',
    backFill: 'rgba(255,255,255,0.62)', backIcon: '#0B0F14', backShadow: '0 2px 10px rgba(11,15,20,0.10)',
    previewBadge: 'rgba(11,15,20,0.06)',
  },
  kaelCompanion: {
    body: '#66707D',
    navSurface: '#FFFFFF',
    navBorder: '#EEF0F3',
    introTitle: '#141820',
    introUnderline: '#9AA0AB',
    progressScrim: 'rgba(20,24,32,0.32)', progressSurface: '#FFFFFF', progressBorder: '#E4E7EC', progressTitle: '#141820', progressMuted: '#8A909C',
    progressClose: '#F1F2F5', progressCloseGlyph: '#4A5260', progressMarkerIdle: '#D5D9E0', progressMarkerDone: '#141820', progressMarkerCurrent: '#141820', progressMarkerGlyph: '#FFFFFF', progressTextIdle: '#8A909C', progressTextActive: '#141820',
    ambient: '#F3F4F7',
    userBubble: '#ECEEF1',
    assistantBubble: '#F7F8FA',
    cardTitle: '#181E27',
    chipText: '#303844',
    scrim: 'rgba(26,33,43,0.13)',
  },
  sidebarComponent: {
    brandIconColor: '#0E9E8E',
    brandAccentColor: '#0E9E8E',
    selectedIconColor: '#0E9E8E',
    serviceIconColor: '#46515C',
    drawerBackgroundColor: '#FFFFFF',
    brandIconBackgroundColor: '#E3F5F2',
    closeBackgroundColor: '#EEF1F4',
    searchBackgroundColor: '#EEF1F4',
    selectedBackgroundColor: '#E3F5F2',
    selectedBorderColor: '#9ADBD1',
    selectedLabelColor: '#0A6F64',
    countBackgroundColor: '#5B6672',
    serviceLabelColor: '#2A323B',
    profileBackgroundColor: '#F2F4F7',
    profileAvatarBackgroundColor: '#8A94A0',
    avatarFill: '#D4D4D4',
    avatarForeground: '#666666',
    pillBackgroundColor: '#0B0F14',
    pillTextColor: '#FFFFFF',
  },
  modePicker: {
    popoverScrim: 'rgba(0,0,0,0.12)', popoverFill: '#FFFFFF', popoverShadow: '0 8px 28px rgba(0,0,0,0.16)', popoverPressed: 'rgba(118,118,128,0.12)', optionIcon: '#1C2127', popoverCheck: '#11161C',
    rowSurface: '#F2F4F7',
    sheetSurface: '#FFFFFF',
    iconSurface: '#E3F5F2',
    focusSurface: '#E6EAEE',
    separator: 'rgba(60,60,67,0.12)',
    check: '#0E9E8E',
    notice: '#8A4A1F',
  },

  bg: '#FFFFFF',
  bgRaised: '#F7F8FA',
  bgCard: '#F2F4F7',
  bgCardLight: '#E9ECF0',
  sidebar: '#FFFFFF',
  label: '#0B0F14',
  onFill: '#FFFFFF',
  text: '#11161C',
  muted: '#5B6672',
  mutedSecondary: '#6B7683',
  mint: '#0E9E8E',
  mintBright: '#12B5A3',
  border: 'rgba(60,60,67,0.10)',
  borderBright: 'rgba(60,60,67,0.18)',
  glass: 'rgba(60,60,67,0.06)',
  scrim: 'rgba(0,0,0,0.36)',
  earningsContributionsCardStyle: { cellTextOnColor: '#FFFFFF' },
  workerPayoutSectionStyle: { propColor: "#FFFFFF", optionActiveBackgroundColor: '#0B0F14', optionTextActiveColor: '#FFFFFF', qrPreviewBackgroundColor: '#FFFFFF', boxOnBackgroundColor: '#0E9E8E', boxOnBorderColor: '#0E9E8E', qrThumbBackgroundColor: '#FFFFFF' },
  workerReadinessCardStyle: { propColor: "#FFFFFF" }
} as const;

type Variant<T> = T extends string ? string : T extends number ? number : T extends readonly (infer Item)[] ? readonly Variant<Item>[] : T extends object ? { readonly [K in keyof T]: Variant<T[K]> } : T;

const ink = '#0B0F14';
const label = '#FFFFFF';
const secondaryLabel = 'rgba(235,235,245,0.6)';
const tertiaryLabel = 'rgba(235,235,245,0.3)';
const placeholder = '#7C7C82';
const gray2 = '#636366';
const base = '#000000';
const elevated = '#1C1C1E';
const elevatedSecond = '#2C2C2E';
const elevatedThird = '#3A3A3C';
const opaqueSeparator = '#38383A';
const hairline = 'rgba(84,84,88,0.65)';
const pressed = 'rgba(255,255,255,0.08)';
const fill = 'rgba(118,118,128,0.24)';
const fillStrong = 'rgba(118,118,128,0.32)';
const scrim = 'rgba(0,0,0,0.44)';
const menuShadow = '0 10px 30px rgba(0,0,0,0.5)';
const mint = '#2FD4BF';
const mintText = '#5EE0CD';
const mintSoft = 'rgba(47,212,191,0.18)';
const onMint = '#04201C';
const red = '#FF4245';
const redText = '#FF6165';
const redSoft = 'rgba(255,66,69,0.16)';
const orangeText = '#FFB27A';
const orangeSoft = 'rgba(255,146,48,0.16)';
const amber = '#FFB020';
const green = '#30D158';
const blue = '#5C8DFF';
const blueSoft = 'rgba(92,141,255,0.2)';

export const horizonDark: Variant<typeof horizonLight> = {
  lockup: { wordmark: label },
  sidebarList: { groupTitle: secondaryLabel, groupChevron: tertiaryLabel, pressed, icon: label, accent: '#91E5D6', onAccent: ink, badge: label, onBadge: ink },
  profileKit: {
    cardFill: elevated, warnFill: 'rgba(255,77,109,0.16)', warnText: '#FF8AA0', warnTrack: 'rgba(255,99,120,0.24)', warnBar: '#FF4D6D',
    okFill: mintSoft, okText: mintText, okBar: mint, tileFill: elevatedSecond, tileIcon: label, required: '#FF8AA0', requiredFill: 'rgba(255,99,120,0.18)',
    optional: secondaryLabel, optionalFill: fill, pendingFill: elevatedSecond, pendingText: secondaryLabel, verifiedFill: mintSoft, verifiedText: mintText,
    rejectedFill: redSoft, rejectedText: redText, dropBorder: '#48484A', dropFill: elevated, dropText: label, dropMuted: secondaryLabel,
    separator: hairline, removeFill: pressed, removeIcon: secondaryLabel,
  },
  workerSidebar: {
    surface: base, cardFill: elevated, ink: label, muted: secondaryLabel, hairline,
    accentText: mintText, accentSoft: mintSoft, online: mint, offline: gray2,
    statFill: elevated, statIcon: label, switchOff: '#39393D', switchThumb: '#FFFFFF', needsText: '#FF8AA0', badge: label, onBadge: ink,
  },
  kaelAvatar: { background: elevatedSecond, border: elevatedThird, shadow: base, ring: 'rgba(255,255,255,0.18)' },
  chatComposer: {
    surface: fill,
    mediaRemoveSurface: elevatedThird,
    noticeText: secondaryLabel,
    surfaceBorder: 'rgba(255,255,255,0.10)',
    focusedBorder: 'rgba(255,255,255,0.26)',
    surfaceShadow: '0 2px 12px rgba(0,0,0,0.40)',
    inputText: label,
    placeholder,
    mediaIcon: label,
    voiceIcon: secondaryLabel,
    idleSendSurface: fillStrong,
    idleSendBorder: 'rgba(255,255,255,0.06)',
    idleSendIcon: tertiaryLabel,
    activeSendSurface: '#FFFFFF',
    activeSendIcon: ink,
    voiceSurface: elevatedSecond,
    voiceBar: label,
    voiceCancelFill: '#FFFFFF',
    voiceCancelIcon: ink,
    voiceSendFill: 'rgba(255,255,255,0.16)',
    voiceSendIcon: label,
  },
  slideConfirm: { track: elevatedSecond, fill: '#14A896', thumb: '#FFFFFF', thumbIcon: ink, label: secondaryLabel, thumbShadow: '0 2px 8px rgba(0,0,0,0.40)' },
  notificationBanner: {
    title: label, body: label, time: secondaryLabel, actionFill: 'rgba(255,255,255,0.14)', actionInk: label, primaryFill: mint, primaryInk: onMint,
  },
  notificationGlyph: {
    info: { ink: mintText, fill: 'rgba(47,212,191,0.20)' },
    success: { ink: green, fill: 'rgba(48,209,88,0.20)' },
    attention: { ink: '#FFA04D', fill: 'rgba(255,146,48,0.20)' },
    critical: { ink: redText, fill: 'rgba(255,66,69,0.20)' },
    delight: { ink: '#FFD600', fill: 'rgba(255,214,0,0.18)' },
    badgeSurface: elevatedSecond,
  },
  kaelHomeScreen: {
    userBubbleBackgroundColor: '#1D3A36', userBubbleText: '#D9F2EE', disclaimerColor: secondaryLabel,
    consentSurface: elevated, consentText: label, consentActionSurface: '#91E5D6', consentActionText: '#0B3B36',
  },
  liquid: {
    controlFill: 'rgba(40,40,40,0.55)',
    sheetFill: 'rgba(28,28,30,0.80)',
    solidFill: elevated,
    solidBorder: 'rgba(255,255,255,0.14)',
    contrastBorder: 'rgba(255,255,255,0.60)',
    controlShadow: '0 8px 18px rgba(0,0,0,0.32), inset 0 0 0 0.5px rgba(255,255,255,0.08), inset 0 1px 0 rgba(255,255,255,0.10)',
    sheetShadow: '0 18px 38px rgba(0,0,0,0.50), inset 0 1px 0 rgba(255,255,255,0.10)',
    pressHighlight: 'rgba(255,255,255,0.10)',
    glow: 'rgba(255,255,255,0.18)',
    tint: { neutral: undefined, accent: '#91E5D6', light: '#FFFFFF' },
    lightFill: 'rgba(242,242,247,0.96)',
    lightShadow: '0 10px 26px rgba(0,0,0,0.50), inset 0 1px 0 rgba(255,255,255,0.90)',
    accentFill: 'rgba(145,229,214,0.62)',
    accentSolid: '#91E5D6',
    accentShadow: '0 10px 22px rgba(0,0,0,0.40), inset 0 1px 0 rgba(255,255,255,0.30)',
    frost: [
      { offset: 0, color: '#FFFFFF', opacity: 0.14 },
      { offset: 0.48, color: '#FFFFFF', opacity: 0.06 },
      { offset: 1, color: '#FFFFFF', opacity: 0.02 },
    ],
    rim: [
      { offset: 0, color: '#FFFFFF', opacity: 0.28 },
      { offset: 0.5, color: '#FFFFFF', opacity: 0.04 },
      { offset: 1, color: '#FFFFFF', opacity: 0.28 },
    ],
  },
  affectLab: {
    accent: blue, accentSoft: blueSoft, surface: elevated, border: opaqueSeparator, text: label, muted: secondaryLabel, faint: tertiaryLabel,
    error: redText, errorFill: redSoft, success: mint, successFill: mintSoft, track: elevatedSecond, chip: elevatedSecond,
    skeleton: elevatedSecond, sweep: 'rgba(255,255,255,0.10)', shimmerBase: tertiaryLabel, shimmerHighlight: label, page: base,
  },
  designKit: {
    page: base, surface: elevated, border: opaqueSeparator, text: label, muted: secondaryLabel, faint: tertiaryLabel,
    kaelBubble: elevated, userBubble: label, userText: ink, accent: blue, accentSoft: blueSoft,
    neutralFg: secondaryLabel, neutralBg: elevatedSecond, infoFg: '#5CB8FF', infoBg: 'rgba(0,145,255,0.20)',
    successFg: mintText, successBg: mintSoft, warnFg: '#FFB340', warnBg: 'rgba(255,146,48,0.18)', dangerFg: redText, dangerBg: 'rgba(255,66,69,0.18)',
    solidFg: ink, solidBg: label, ring: elevated, qrDark: '#141820', qrLight: '#FFFFFF', overlay: 'rgba(0,0,0,0.60)',
    googleBlue: '#4285F4', googleRed: '#EA4335', googleYellow: '#FBBC05', googleGreen: '#34A853', facebookBlue: '#1877F2', gmailGreen: '#4CAF50', gmailBlue: '#1E88E5', gmailRed: '#E53935', gmailDarkRed: '#C62828', gmailYellow: '#FBC02D',
    chipLime: { fg: '#B5E48C', bg: 'rgba(132,204,22,0.20)' }, chipRose: { fg: '#FF8AAB', bg: 'rgba(244,63,94,0.20)' }, chipYellow: { fg: '#FFD600', bg: 'rgba(255,214,0,0.16)' }, chipCyan: { fg: '#6DD9FF', bg: 'rgba(60,211,254,0.18)' },
    chipNeutral: { fg: secondaryLabel, bg: elevatedSecond }, chipGray: { fg: label, bg: elevated }, chipSoft: { fg: secondaryLabel, bg: elevated },
    dotGreen: green, dotYellow: '#FFD600', dotIndigo: '#6D7CFF', dotRed: red,
    calendarToday: blue, calendarOff: '#48484A',
    sourceTints: ['#3A2620', '#1E2A3D', '#2B2440', '#1E3326', '#3A321C'],
    avatars: ['#3D2428', '#1E2A3D', '#1E3326', '#3A321C', '#2B2440'],
  },
  kaelMotion: {
    shimmerBase: secondaryLabel, shimmerHighlight: '#FFFFFF',
    orbDot: label, orbCore: label, orbRest: tertiaryLabel,
    noteText: secondaryLabel,
    spinnerTrack: elevatedSecond, spinnerArc: label, spinnerDone: label, spinnerCheck: ink,
  },
  kaelRuntime: {
    cardSurface: elevated, cardBorder: 'rgba(255,255,255,0.10)', title: label, detailLabel: secondaryLabel, detailValue: label,
    decline: secondaryLabel, taskTitle: label, taskStatus: secondaryLabel, incomplete: secondaryLabel, taskSurface: elevated,
    dotActive: mint, dotDone: green, dotStopped: tertiaryLabel,
  },
  kaelAttention: {
    ink: label, inkMuted: secondaryLabel, accent: '#91E5D6', onAccent: '#0B3B36', border: hairline,
    waitDot: mint, warnDot: '#FF9230', okDot: green,
    waitSurface: elevated, warnSurface: 'rgba(255,146,48,0.14)', okSurface: 'rgba(48,209,88,0.14)',
    warnBorder: '#FF923040', okBorder: '#30D15840',
  },
  appMotion: { heartIdle: tertiaryLabel, labBadge: mint, labBadgeText: onMint, labNotice: label, labNoticeText: ink },
  skeleton: {
    base: elevated,
    shimmer: [
      { offset: 0, color: '#FFFFFF', opacity: 0 },
      { offset: 0.5, color: '#FFFFFF', opacity: 0.08 },
      { offset: 1, color: '#FFFFFF', opacity: 0 },
    ],
  },
  recentSession: { activeFill: 'rgba(47,212,191,0.14)', busyText: secondaryLabel, actionIcon: label },
  pinnedShuffle: { fill: elevated, activeFill: mintSoft, badgeFill: elevatedSecond, badgeIcon: mintText, turnFill: elevatedSecond, turnIcon: label },
  requestsScreen: {
    tabsFill: fill, indicator: gray2, indicatorShadow: '0 1px 4px rgba(0,0,0,0.30)',
    tabText: secondaryLabel, tabTextActive: label, cardFill: elevated, tileFill: elevatedSecond,
    chipFill: label, chipText: ink, emptyIcon: tertiaryLabel,
    stepFill: mint, stepTrack: fillStrong, photoFill: fillStrong, stepCaption: secondaryLabel, nextFill: elevated, nextAccent: mintText, nextAccentFill: mintSoft, infoLabel: secondaryLabel,
    timelineDone: mint, timelineDoneIcon: onMint, timelineCurrent: label, timelinePending: 'rgba(118,118,128,0.40)', timelineLine: 'rgba(118,118,128,0.40)', timelinePendingText: secondaryLabel, actionFill: label, actionLabel: ink, actionSecondaryFill: fill, actionSecondaryLabel: label, chevron: tertiaryLabel, toggleFill: fill, toggleIcon: secondaryLabel,
  },
  confirmMorph: {
    restFill: elevated, restLabel: label, promptText: label, cancelLabel: label,
    dangerFill: red, dangerLabel: '#FFFFFF', neutralFill: label, neutralLabel: ink, holdTrack: 'rgba(120,120,128,0.45)',
    pendingText: secondaryLabel, doneFill: mintSoft, doneText: mintText, errorFill: redSoft, errorText: redText, undoLabel: mintText,
  },
  rating: { on: amber, empty: '#48484A', word: label, wordEmpty: secondaryLabel },
  passwordStrength: {
    track: fill, levels: [red, amber, mint, mintText], word: secondaryLabel, action: mintText,
    ruleOff: 'rgba(118,118,128,0.40)', ruleOn: mint, checkIcon: onMint, ruleText: secondaryLabel, ruleTextOn: label,
  },
  timePicker: { label: secondaryLabel, surface: elevated, border: opaqueSeparator, text: label, placeholder, icon: secondaryLabel, accent: blue, accentSoft: blueSoft },
  reactions: {
    fill: elevated, border: opaqueSeparator, text: label, icon: secondaryLabel, trayFill: elevatedSecond,
    reactedFill: mintSoft, reactedBorder: 'rgba(47,212,191,0.45)', reactedText: mintText,
  },
  themeSwitch: { fill: elevated, text: label, sun: amber, moon: secondaryLabel },
  workerEarnings: {
    heroFill: elevated, heroLabel: secondaryLabel, heroAmount: label, heroMeta: secondaryLabel,
    chartFill: elevated, barFill: 'rgba(47,212,191,0.32)', barToday: mint, barLabel: secondaryLabel, barLabelToday: label, chartTitle: secondaryLabel,
    amount: mintText, quickFill: fill, quickText: label,
    cardFill: elevated, deltaFill: 'rgba(47,212,191,0.20)', deltaText: mintText, segmentTrack: fill, segmentActive: gray2, segmentText: secondaryLabel, segmentActiveText: label,
    heat1: 'rgba(47,212,191,0.22)', heat2: 'rgba(47,212,191,0.45)', heat3: 'rgba(47,212,191,0.72)', heat4: mint, plotTrack: elevatedSecond, plotBar: 'rgba(47,212,191,0.40)', plotBarActive: mint, axisLabel: secondaryLabel, statFill: elevatedSecond, statLabel: secondaryLabel, statValue: label,
    stateFill: fill, stateText: secondaryLabel, stateDoneFill: 'rgba(47,212,191,0.20)', stateDoneText: mintText, stepIndexFill: elevatedSecond,
  },
  workerJobs: {
    chipFill: fill, chipClearFill: 'rgba(118,118,128,0)', chipText: label, chipActiveFill: label, chipActiveText: ink,
    chipCountFill: 'rgba(255,255,255,0.14)', chipCountText: label, chipActiveCountFill: 'rgba(0,0,0,0.12)',
    noticeFill: mintSoft, noticeText: mintText,
    waitingFill: fill, waitingText: label,
    composerFill: elevated, fieldFill: elevatedSecond, fieldText: label, fieldBorder: 'transparent', placeholder, factIcon: tertiaryLabel,
  },
  floatingField: {
    fill: elevated, labelFill: elevated, border: opaqueSeparator, borderActive: mint, borderError: redText,
    value: label, placeholder, label: secondaryLabel, labelActive: mintText, error: redText,
  },
  editSheet: {
    scrim, surface: elevated, handle: tertiaryLabel, title: label, closeFill: fill,
    closeIcon: label, confirmText: secondaryLabel, badgeFill: label, badgeIcon: ink, badgeRing: elevated,
  },
  signatureSheet: {
    padFill: elevatedSecond, padBorder: 'rgba(235,235,245,0.3)', ink: label, baseline: hairline, placeholder: secondaryLabel,
    countdownFill: fill, countdownText: label, paid: mintText, note: secondaryLabel, signedFill: mintSoft, signedText: mintText,
  },
  supportScreens: {
    cardFill: elevated, tileFill: elevatedSecond, separator: hairline,
    sectionTitle: secondaryLabel, chevron: tertiaryLabel, unreadDot: mint, unreadTile: mintSoft, unreadIcon: mintText,
    danger: redText, valid: green, switchOn: '#1FB8A6', switchOff: '#39393D', switchThumb: '#FFFFFF',
    searchFill: fill, searchPlaceholder: secondaryLabel, searchIcon: secondaryLabel,
    heroFill: elevated, avatarFill: elevatedSecond, avatarInitial: label, chipFill: fill, chipText: label,
    primaryFill: label, primaryLabel: ink, secondaryFill: fill, secondaryLabel: label,
    actionLabel: mintText, quoteAccepted: mintText, quoteAcceptedFill: mintSoft, quoteDeclined: redText, quoteDeclinedFill: redSoft, heartFilled: red, emptyIcon: tertiaryLabel,
    switchThumbShadow: '0 3px 8px rgba(0,0,0,0.15), 0 1px 1px rgba(0,0,0,0.16)', ratingStar: amber, strengthTrack: fill, strengthBar: mint, skillChipFill: 'rgba(47,212,191,0.16)', skillChipText: mintText,
  },
  accountSheet: {
    handle: tertiaryLabel, closeFill: fill, closeFocus: 'rgba(118,118,128,0.40)',
    avatarFill: elevatedSecond, avatarRing: elevated, avatarInitial: label,
    chipFill: fill, chipText: label,
    cardFill: elevatedSecond, tileFill: elevatedThird, separator: hairline, rowActive: pressed,
  },
  composerMenu: { scrim, fill: elevatedSecond, icon: label, labelSurface: elevatedSecond, labelBorder: 'rgba(255,255,255,0.10)', detail: secondaryLabel },
  avatarPanel: { scrim, surface: elevatedSecond, border: 'rgba(255,255,255,0.10)', shadow: '0 18px 44px rgba(0,0,0,0.60)', title: label, muted: secondaryLabel, divider: 'rgba(84,84,88,0.65)', rowActive: 'rgba(118,118,128,0.28)', valueFill: mintSoft, valueText: mintText },
  autonomyPicker: {
    triggerText: secondaryLabel, accentText: mintText, askSurface: 'rgba(118,118,128,0.28)', autoSurface: mintSoft,
  },
  onboarding: {
    scrim: 'rgba(0,0,0,0.68)', ringBorder: 'rgba(255,255,255,0.94)', spotlightShadow: `0 0 0 ${horizonLayout.onboarding.spotlightSpread}px rgba(0,0,0,0.68)`,
    cardSurface: elevated, cardBorder: 'rgba(255,255,255,0.10)', cardShadow: '0 18px 48px rgba(0,0,0,0.60)',
    label: secondaryLabel, title: label, body: secondaryLabel, skip: secondaryLabel,
    noteSurface: orangeSoft, noteText: orangeText,
    primaryFill: '#91E5D6', primaryText: ink, ghostFill: fill, ghostText: label, link: mintText,
    dot: tertiaryLabel, dotActive: label,
  },
  onboardingGuide: {
    tileFill: mintSoft, tileIcon: mintText, tileFillUpcoming: fill, tileIconUpcoming: secondaryLabel,
    badgeFill: fill, badgeText: label, scrim: 'rgba(0,0,0,0.60)',
    ringBorder: mint, ringGlow: 'rgba(47,212,191,0.28)', ringShadow: `0 0 0 ${horizonLayout.onboardingGuide.ringGlowSpread}px rgba(47,212,191,0.28)`,
  },
  chatHistory: {
    scrim, menuSurface: elevatedSecond, menuBorder: 'rgba(255,255,255,0.10)', menuShadow,
    rowActive: fill, iconSurface: elevatedThird, icon: label, header: secondaryLabel, text: label, time: secondaryLabel,
  },
  kaelNav: { title: label },
  conversationMenu: { scrim, pressed, icon: label, title: secondaryLabel, danger: redText },
  horizonEntry: { noticeSurface: orangeSoft, noticeText: orangeText },
  previewDemo: { surface: 'rgba(44,44,46,0.82)', text: label },
  signIn: {
    backdrop: base,
    cardFill: elevated, cardFooterFill: elevatedSecond, cardBorder: opaqueSeparator, cardShadow: '0 18px 44px rgba(0,0,0,0.42)', divider: opaqueSeparator,
    accent: { client: mint, worker: '#FF9F2E' },
    accentText: { client: mintText, worker: '#FFB45E' },
    accentSoft: { client: mintSoft, worker: 'rgba(255,159,46,0.18)' },
    glow: { client: mint, worker: '#FF9F2E' },
    title: label, body: secondaryLabel, muted: secondaryLabel,
    switchTrack: fill, switchThumb: gray2, switchThumbShadow: '0 3px 10px rgba(0,0,0,0.30), 0 0 0 0.5px rgba(255,255,255,0.06)',
    switchActive: label, switchIdle: secondaryLabel,
    fieldBorder: 'transparent',
    prefixFill: elevatedSecond, prefixText: label,
    caret: label,
    ctaShadow: { client: '0 14px 30px rgba(47,212,191,0.22)', worker: '0 14px 30px rgba(255,159,46,0.22)' },
    cta: '#FFFFFF', ctaLabel: ink, ctaOff: 'rgba(118,118,128,0.28)', ctaOffLabel: tertiaryLabel,
    error: redText, errorSoft: redSoft, success: green, successSoft: 'rgba(48,209,88,0.16)',
    otpFill: fill, otpFilledFill: elevatedSecond, otpDigit: label,
    backFill: 'rgba(44,44,46,0.70)', backIcon: label, backShadow: '0 2px 10px rgba(0,0,0,0.40)',
    previewBadge: 'rgba(255,255,255,0.08)',
  },
  kaelCompanion: {
    body: secondaryLabel,
    navSurface: elevated,
    navBorder: elevatedSecond,
    introTitle: label,
    introUnderline: tertiaryLabel,
    progressScrim: 'rgba(0,0,0,0.50)', progressSurface: elevated, progressBorder: opaqueSeparator, progressTitle: label, progressMuted: secondaryLabel,
    progressClose: elevatedSecond, progressCloseGlyph: secondaryLabel, progressMarkerIdle: '#48484A', progressMarkerDone: label, progressMarkerCurrent: label, progressMarkerGlyph: ink, progressTextIdle: secondaryLabel, progressTextActive: label,
    ambient: '#0A0A0B',
    userBubble: elevatedSecond,
    assistantBubble: elevated,
    cardTitle: label,
    chipText: label,
    scrim,
  },
  sidebarComponent: {
    brandIconColor: mint,
    brandAccentColor: mint,
    selectedIconColor: mint,
    serviceIconColor: secondaryLabel,
    drawerBackgroundColor: base,
    brandIconBackgroundColor: 'rgba(47,212,191,0.16)',
    closeBackgroundColor: elevated,
    searchBackgroundColor: elevated,
    selectedBackgroundColor: 'rgba(47,212,191,0.16)',
    selectedBorderColor: 'rgba(47,212,191,0.40)',
    selectedLabelColor: mintText,
    countBackgroundColor: '#48484A',
    serviceLabelColor: label,
    profileBackgroundColor: elevated,
    profileAvatarBackgroundColor: gray2,
    avatarFill: elevatedThird,
    avatarForeground: secondaryLabel,
    pillBackgroundColor: label,
    pillTextColor: ink,
  },
  modePicker: {
    popoverScrim: scrim, popoverFill: elevatedSecond, popoverShadow: '0 8px 28px rgba(0,0,0,0.50)', popoverPressed: fill, optionIcon: label, popoverCheck: label,
    rowSurface: elevated,
    sheetSurface: elevated,
    iconSurface: 'rgba(47,212,191,0.16)',
    focusSurface: elevatedSecond,
    separator: hairline,
    check: mint,
    notice: orangeText,
  },

  bg: base,
  bgRaised: elevated,
  bgCard: elevated,
  bgCardLight: elevatedSecond,
  sidebar: base,
  label: '#FFFFFF',
  onFill: '#FFFFFF',
  text: label,
  muted: secondaryLabel,
  mutedSecondary: secondaryLabel,
  mint,
  mintBright: '#3EE0CB',
  border: 'rgba(255,255,255,0.10)',
  borderBright: 'rgba(255,255,255,0.18)',
  glass: 'rgba(255,255,255,0.06)',
  scrim: 'rgba(0,0,0,0.56)',
  earningsContributionsCardStyle: { cellTextOnColor: '#FFFFFF' },
  workerPayoutSectionStyle: { propColor: onMint, optionActiveBackgroundColor: label, optionTextActiveColor: ink, qrPreviewBackgroundColor: '#FFFFFF', boxOnBackgroundColor: mint, boxOnBorderColor: mint, qrThumbBackgroundColor: '#FFFFFF' },
  workerReadinessCardStyle: { propColor: onMint },
};

type Contrast = 'standard' | 'increased';
type Dynamic<T> = T extends `#${string}` | `rgb${string}` | 'transparent' ? ColorValue : T extends string ? string : T extends number ? number : T extends readonly (infer Item)[] ? readonly Dynamic<Item>[] : T extends object ? { readonly [K in keyof T]: Dynamic<T[K]> } : T;

const colorLiteral = /^(#|rgba?\(|transparent$)/;
const launchAppearance: ResolvedAppearance = Platform.OS === 'web' && typeof window !== 'undefined' ? parseLaunchAppearance(window.localStorage.getItem(webLaunchAppearanceKey)) : 'light';

const darkAccentContrast: Readonly<Record<string, string>> = {
  [red]: redText, [redText]: '#FF8A8D', [green]: '#4AD968', '#FF9230': '#FFA056', '#FFD600': '#FEDF43',
  '#6D7CFF': '#A7AAFF', [mint]: mintText, [mintText]: '#8AEADC', [blue]: '#8AAEFF', '#5CB8FF': '#8ACBFF',
};
const translucent = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/;
const opaqueHex = /^#([0-9a-f]{6})$/i;

function isNeutral(channels: readonly number[]): boolean {
  return Math.max(...channels) - Math.min(...channels) <= 24;
}

function relativeLuminance(channels: readonly number[]): number {
  const [r = 0, g = 0, b = 0] = channels.map(channel => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function heighten(color: string, appearance: ResolvedAppearance): string {
  const accent = appearance === 'dark' ? darkAccentContrast[color.toUpperCase()] : undefined;
  if (accent) return accent;
  const overlay = translucent.exec(color);
  if (overlay) {
    const channels = [Number(overlay[1]), Number(overlay[2]), Number(overlay[3])];
    const alpha = Number(overlay[4]);
    if (!isNeutral(channels) || alpha === 0) return color;
    return `rgba(${channels.join(',')},${Math.min(1, Math.round(alpha * 130) / 100)})`;
  }
  const hex = opaqueHex.exec(color);
  if (appearance === 'light' && hex) {
    const value = Number.parseInt(hex[1] ?? '000000', 16);
    const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
    const luminance = relativeLuminance(channels);
    if (!isNeutral(channels) || luminance < 0.02 || luminance > 0.45) return color;
    return `#${channels.map(channel => Math.round(channel * 0.75).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  }
  return color;
}

function contrastVariant<T>(value: T, appearance: ResolvedAppearance): T {
  if (typeof value === 'string') return (colorLiteral.test(value) ? heighten(value, appearance) : value) as T;
  if (Array.isArray(value)) return value.map(item => contrastVariant(item, appearance)) as T;
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, contrastVariant(item, appearance)])) as T;
  return value;
}

const horizonLightContrast = contrastVariant(horizonLight, 'light');
const horizonDarkContrast = contrastVariant(horizonDark, 'dark');

function adapt(lightValue: unknown, darkValue: unknown, lightContrast: unknown, darkContrast: unknown): unknown {
  if (typeof lightValue === 'string' && typeof darkValue === 'string') {
    const highContrastLight = typeof lightContrast === 'string' && lightContrast !== lightValue ? lightContrast : undefined;
    const highContrastDark = typeof darkContrast === 'string' && darkContrast !== darkValue ? darkContrast : undefined;
    const varies = lightValue !== darkValue || highContrastLight !== undefined || highContrastDark !== undefined;
    if (Platform.OS === 'ios' && varies && colorLiteral.test(lightValue)) {
      return DynamicColorIOS({ light: lightValue, dark: darkValue, ...(highContrastLight ? { highContrastLight } : {}), ...(highContrastDark ? { highContrastDark } : {}) });
    }
    return launchAppearance === 'dark' ? darkValue : lightValue;
  }
  const at = (source: unknown, key: string | number): unknown => (source !== null && typeof source === 'object' ? (source as Record<string | number, unknown>)[key] : undefined);
  if (Array.isArray(lightValue) && Array.isArray(darkValue)) return lightValue.map((item, index) => adapt(item, darkValue[index], at(lightContrast, index), at(darkContrast, index)));
  if (lightValue !== null && typeof lightValue === 'object' && darkValue !== null && typeof darkValue === 'object') {
    return Object.fromEntries(Object.entries(lightValue).map(([key, value]) => [key, adapt(value, at(darkValue, key), at(lightContrast, key), at(darkContrast, key))]));
  }
  return lightValue;
}

export const horizonColors = adapt(horizonLight, horizonDark, horizonLightContrast, horizonDarkContrast) as Dynamic<typeof horizonLight>;

export function horizonPalette(appearance: ResolvedAppearance, contrast: Contrast = 'standard'): Variant<typeof horizonLight> {
  if (appearance === 'dark') return contrast === 'increased' ? horizonDarkContrast : horizonDark;
  return contrast === 'increased' ? horizonLightContrast : horizonLight;
}

export function useHorizonPalette(): Variant<typeof horizonLight> {
  return horizonPalette(usePreferences().resolvedAppearance);
}
