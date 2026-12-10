import { usePreferences } from '@/lib/preferences-provider';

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
  background: '#071a1a', surface: '#172d2c', text: '#f1f8f6', mutedText: '#b2c7c3',
  border: '#819994', accent: '#a5e6d8', onAccent: '#253436', danger: '#ff8f96',
  success: '#8bd7aa', warning: '#f2c86b', shadow: '#000000', brandPrimary: '#a5e6d8', brandSecondary: '#8fe3d4',
};

export function paletteForAppearance(appearance: 'light' | 'dark' | null | undefined): Palette {
  return appearance === 'dark' ? dark : light;
}

export function usePalette(): Palette {
  return paletteForAppearance(usePreferences().resolvedAppearance);
}

export const horizonColors = {
  sidebarList: {
    groupChevron: '#6B7683',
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
    surfaceShadow: '0 2px 12px rgba(60,60,67,0.08)',
    inputText: '#0B0F14',
    placeholder: '#8A8A90',
    mediaIcon: '#1C2127',
    voiceIcon: '#4A525C',
    idleSendSurface: 'rgba(118,118,128,0.16)',
    idleSendBorder: 'rgba(60,60,67,0.06)',
    idleSendIcon: '#8E8E93',
    activeSendSurface: '#0B0F14',
    activeSendBorder: '#0B0F14',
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
    controlFill: 'rgba(255,255,255,0.16)',
    sheetFill: 'rgba(255,255,255,0.74)',
    solidFill: '#F7F8FA',
    solidBorder: 'rgba(60,60,67,0.18)',
    controlShadow: '0 8px 18px rgba(20,73,66,0.08), inset 0 1px 0 rgba(255,255,255,0.40)',
    sheetShadow: '0 18px 38px rgba(20,73,66,0.14), inset 0 1px 0 rgba(255,255,255,0.40)',
    pressHighlight: 'rgba(60,60,67,0.08)',
    tint: { neutral: undefined, accent: '#91E5D6', light: '#FFFFFF' },
    lightFill: 'rgba(255,255,255,0.97)',
    lightShadow: '0 10px 26px rgba(20,30,40,0.16), inset 0 1px 0 rgba(255,255,255,0.9)',
    accentFill: 'rgba(145,229,214,0.62)',
    accentSolid: '#91E5D6',
    accentShadow: '0 10px 22px rgba(20,120,105,0.20), inset 0 1px 0 rgba(255,255,255,0.45)',
    frost: [
      { offset: 0, color: '#FFFFFF', opacity: 0.56 },
      { offset: 0.48, color: '#FFFFFF', opacity: 0.2 },
      { offset: 1, color: '#FFFFFF', opacity: 0.08 },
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
    composerFill: '#FFFFFF', fieldFill: '#F5F6F8', fieldText: '#0B0F14', fieldBorder: 'transparent', fieldFocusBorder: '#0B0F14', placeholder: '#9A9AA1', factIcon: '#6B7683',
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
  autonomyPicker: {
    scrim: 'rgba(0,0,0,0.06)', menuSurface: '#FFFFFF', menuBorder: 'rgba(60,60,67,0.12)', menuShadow: '0 10px 30px rgba(11,15,20,0.16)',
    rowActive: 'rgba(118,118,128,0.12)', iconSurface: '#EEEFF1', icon: '#1C2127', title: '#0B0F14', detail: '#6B7078',
    check: '#0E9E8E', triggerText: '#4A525C', accentText: '#0A7F72', askSurface: 'rgba(118,118,128,0.14)', autoSurface: 'rgba(14,158,142,0.14)', failure: '#B3261E',
  },
  onboarding: {
    scrim: 'rgba(11,15,20,0.58)', ringBorder: 'rgba(255,255,255,0.94)',
    cardSurface: '#FFFFFF', cardBorder: 'rgba(60,60,67,0.12)', cardShadow: '0 18px 48px rgba(11,15,20,0.30)',
    label: '#6B7683', title: '#0B0F14', body: '#4A525C', skip: '#6B7683',
    noteSurface: '#FDEEE6', noteText: '#8A3B12',
    primaryFill: '#91E5D6', primaryText: '#0B0F14', ghostFill: 'rgba(118,118,128,0.12)', ghostText: '#0B0F14', link: '#0A6F64',
    dot: 'rgba(60,60,67,0.18)', dotActive: '#0B0F14',
  },
  onboardingGuide: {
    tileFill: 'rgba(14,158,142,0.14)', tileIcon: '#0A6F64', tileFillUpcoming: 'rgba(118,118,128,0.14)', tileIconUpcoming: '#4A525C',
    badgeFill: 'rgba(118,118,128,0.14)', badgeText: '#4A525C', scrim: 'rgba(11,15,20,0.42)',
    ringBorder: '#0E9E8E', ringGlow: 'rgba(14,158,142,0.22)',
  },
  chatHistory: {
    scrim: 'rgba(0,0,0,0.06)', menuSurface: '#FFFFFF', menuBorder: 'rgba(60,60,67,0.12)', menuShadow: '0 10px 30px rgba(11,15,20,0.16)',
    rowActive: 'rgba(118,118,128,0.12)', iconSurface: '#EEEFF1', icon: '#1C2127', header: '#6B7078', text: '#0B0F14', time: '#8A8A90',
  },
  kaelNav: { title: '#11161C' },
  bottomNav: {
    barBorder: 'rgba(0,0,0,0.08)',
    barSurface: 'rgba(255,255,255,0.14)',
    barShadow: '0 6px 24px rgba(0,0,0,0.08), inset 0 1px 0 rgba(255,255,255,0.68)',
    pillBorder: 'rgba(255,255,255,0.72)',
    pillShadow: '0 4px 12px rgba(0,0,0,0.08), inset 0 1px 0 rgba(255,255,255,0.9)',
    inactiveIcon: '#6B7683',
    tabs: {
      home: {
        tintFill: 'rgba(145,229,214,0.10)',
        pillFill: 'rgba(255,255,255,0.52)',
        activeIcon: '#0B3B36',
      },
      activity: {
        tintFill: 'rgba(168,216,255,0.12)',
        pillFill: 'rgba(218,238,255,0.56)',
        activeIcon: '#0A3D6B',
      },
      services: {
        tintFill: 'rgba(182,235,200,0.12)',
        pillFill: 'rgba(220,247,229,0.56)',
        activeIcon: '#0E4B2E',
      },
    },
  },
  conversationMenu: {
    scrim: 'rgba(0,0,0,0.12)', pressed: 'rgba(60,60,67,0.08)', icon: '#11161C', title: '#6B7683', danger: '#D4322C',
  },
  horizonEntry: { noticeSurface: '#FDEEE6', noticeText: '#8A3B12' },
  previewDemo: { surface: 'rgba(17,22,28,0.72)', text: '#FFFFFF' },
  signIn: {
    backdrop: '#F3F4F6',
    aurora: {
      client: ['#D9DCE1', '#E6E8EC', '#DDE0E5'],
      worker: ['#D9DCE1', '#E6E8EC', '#DDE0E5'],
    },
    accent: { client: '#0E9E8E', worker: '#B45F06' },
    accentText: { client: '#0A6F64', worker: '#8F4A00' },
    accentSoft: { client: 'rgba(14,158,142,0.14)', worker: 'rgba(180,95,6,0.14)' },
    glow: { client: '#12B5A3', worker: '#F29A2E' },
    title: '#0B0F14', body: '#4A525C', muted: '#6B7683',
    switchTrack: 'rgba(118,118,128,0.14)', switchThumb: '#FFFFFF', switchThumbShadow: '0 3px 10px rgba(11,15,20,0.14), 0 0 0 0.5px rgba(60,60,67,0.10)',
    switchActive: '#0B0F14', switchIdle: '#5B6672',
    fieldFill: 'rgba(118,118,128,0.12)', fieldFocusFill: '#FFFFFF', fieldBorder: 'transparent', fieldFocusBorder: '#0B0F14', fieldFocusShadow: '0 6px 22px rgba(11,15,20,0.08)',
    prefixFill: '#FFFFFF', prefixText: '#0B0F14', prefixShadow: '0 1px 4px rgba(11,15,20,0.10)',
    inputText: '#0B0F14', placeholder: '#9A9AA1', caret: '#0B0F14',
    ctaShadow: { client: '0 14px 30px rgba(18,181,163,0.34)', worker: '0 14px 30px rgba(242,154,46,0.34)' },
    halo: { client: 'rgba(160,166,176,0.28)', worker: 'rgba(160,166,176,0.28)' },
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
    drawerBorderRightColor: '#E3E7EC',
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
