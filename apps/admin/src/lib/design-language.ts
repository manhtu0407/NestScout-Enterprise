import { horizonDark, horizonLight } from '../../../mobile/src/theme/horizon-colors';
import { horizonEasing, horizonLayout, layout, typography } from '../../../mobile/src/theme/layout';

type Theme = typeof horizonDark;

function colors(palette: Theme) {
  const sidebar = palette.sidebarComponent;
  const support = palette.supportScreens;
  const sweep = palette.skeleton.shimmer[1]!;
  return {
    background: palette.bgRaised,
    foreground: palette.text,
    card: support.tileFill,
    popover: palette.editSheet.surface,
    primary: support.primaryFill,
    'primary-foreground': support.primaryLabel,
    secondary: sidebar.searchBackgroundColor,
    'search-surface': support.searchFill,
    'secondary-foreground': palette.text,
    muted: palette.bgCard,
    'muted-foreground': palette.muted,
    accent: palette.sidebarList.pressed,
    'accent-foreground': palette.text,
    destructive: palette.designKit.dangerFg,
    border: palette.borderBright,
    input: palette.borderBright,
    ring: sidebar.selectedLabelColor,
    sidebar: sidebar.drawerBackgroundColor,
    'sidebar-foreground': palette.text,
    'sidebar-accent': palette.sidebarList.pressed,
    'sidebar-border': palette.border,
    'sidebar-selected': sidebar.selectedBackgroundColor,
    'sidebar-selected-border': sidebar.selectedBorderColor,
    'sidebar-selected-foreground': sidebar.selectedLabelColor,
    'brand-ink': palette.lockup.wordmark,
    'action-ink': sidebar.selectedLabelColor,
    'sheet-scrim': palette.editSheet.scrim,
    'panel-shadow': palette.modePicker.popoverShadow,
    'skeleton-base': palette.skeleton.base,
    'skeleton-sweep': 'color-mix(in srgb, ' + sweep.color + ' ' + sweep.opacity * 100 + '%, transparent)',
    'number-ink': palette.label,
    'auth-background': palette.signIn.backdrop,
    'auth-card': palette.signIn.cardFill,
    'auth-shadow': palette.signIn.cardShadow,
  };
}

const { appMotion, lockup, sidebar, sidebarList, signIn, skeleton } = horizonLayout;

const desktopTokens = {
  'wordmark-size': lockup.wordmarkSize + 'px',
  'wordmark-line': lockup.wordmarkLineHeight + 'px',
  'wordmark-weight': lockup.wordmarkWeight,
  'wordmark-tracking': lockup.wordmarkTracking + 'px',
  'heading-size': typography.heading.fontSize + 'px',
  'heading-weight': typography.heading.fontWeight,
  'heading-tracking': signIn.titleTracking + 'px',
  'section-size': typography.subheading.fontSize + 'px',
  'section-weight': typography.subheading.fontWeight,
  'caption-size': typography.caption.fontSize + 'px',
  'caption-line': typography.caption.lineHeight + 'px',
  'nav-size': sidebarList.rowFontSize + 'px',
  'nav-weight': sidebarList.rowFontWeight,
  'control-radius': layout.radius.medium + 'px',
  'row-radius': sidebar.navRowBorderRadius + 'px',
  'card-radius': layout.radius.large + 'px',
  'pill-radius': layout.radius.pill + 'px',
  'search-radius': sidebar.searchBorderRadius + 'px',
  'press-opacity': layout.opacity.pressed,
  'quick-duration': layout.motion.quick + 'ms',
  'drawer-enter': sidebar.enterDuration + 'ms',
  'drawer-exit': sidebar.exitDuration + 'ms',
  'presence-duration': appMotion.presenceEnterDuration + 'ms',
  'presence-offset': appMotion.presenceOffset + 'px',
  'standard-ease': 'cubic-bezier(' + horizonEasing.standard.join(',') + ')',
  'skeleton-duration': skeleton.shimmerDuration + 'ms',
  'skeleton-width': skeleton.shimmerWidthRatio * 100 + '%',
  'skeleton-travel': 100 / skeleton.shimmerWidthRatio + '%',
};

function declarations(values: Record<string, string | number>) {
  return Object.entries(values).map(([name, value]) => '--' + name + ':' + value).join(';');
}

const dark = declarations(colors(horizonDark));

export const designLanguageCss = ':root{' + declarations({ ...desktopTokens, ...colors(horizonLight) })
  + '}.dark{' + dark + '}@media(prefers-color-scheme:dark){:root:not(.light){' + dark + '}}';
