import { horizonDark, horizonLight } from '../../../mobile/src/theme/horizon-colors';
import { horizonEasing, horizonLayout, layout } from '../../../mobile/src/theme/layout';

type Theme = typeof horizonDark;

function colors(palette: Theme) {
  const dark = palette === horizonDark;
  const surface = dark ? '#1D1F23' : '#FFFFFF';
  const canvas = dark ? '#111316' : '#F4F5F7';
  const ink = dark ? '#F5F6F8' : '#171B23';
  const line = dark ? '#31343A' : '#E4E7EC';
  const soft = dark ? '#26292F' : '#F4F6F8';
  const teal = dark ? '#72DCC4' : '#086D60';
  const sweep = palette.skeleton.shimmer[1]!;
  return {
    background: canvas,
    foreground: ink,
    card: surface,
    popover: surface,
    primary: ink,
    'primary-foreground': canvas,
    secondary: soft,
    'search-surface': soft,
    'secondary-foreground': ink,
    muted: soft,
    'muted-foreground': dark ? '#ACB4C1' : '#606A78',
    accent: dark ? '#333840' : '#E9EDF2',
    'accent-foreground': ink,
    destructive: dark ? '#FF929A' : '#B6263A',
    border: line,
    input: dark ? '#464A54' : '#D9DEE6',
    ring: teal,
    'glass-sheet': palette.liquid.sheetFill,
    'glass-solid': palette.liquid.solidFill,
    'glass-shadow': palette.liquid.sheetShadow,
    'glass-control': palette.liquid.controlFill,
    'glass-control-shadow': palette.liquid.controlShadow,
    'glass-shine': dark ? '#ffffff0c' : '#ffffff55',
    'glass-rim': dark ? palette.liquid.solidBorder : '#ffffffb8',
    'glass-mint': dark ? '#005d52' : '#89dfce',
    'glass-sky': dark ? '#204878' : '#a4c7fa',
    'glass-lilac': dark ? '#373060' : '#cac2f5',
    sidebar: dark ? '#17191D' : '#ECEFF3',
    'sidebar-foreground': dark ? '#C5CBD6' : '#454F5F',
    'sidebar-accent': dark ? '#23262C' : '#E3E7ED',
    'sidebar-border': line,
    'sidebar-selected': dark ? '#2C3037' : surface,
    'sidebar-selected-border': line,
    'sidebar-selected-foreground': ink,
    'brand-ink': ink,
    'action-ink': teal,
    'sheet-scrim': palette.editSheet.scrim,
    'panel-shadow': palette.modePicker.popoverShadow,
    'skeleton-base': palette.skeleton.base,
    'skeleton-sweep': 'color-mix(in srgb, ' + sweep.color + ' ' + sweep.opacity * 100 + '%, transparent)',
    'number-ink': ink,
    'auth-background': canvas,
    'auth-card': surface,
    'auth-shadow': palette.signIn.cardShadow,
  };
}

const { appMotion, sidebar, skeleton } = horizonLayout;

const desktopTokens = {
  'glass-backdrop': horizonLayout.glass.backdrop.sheet,
  'glass-radius': horizonLayout.glass.sheetRadius + 'px',
  'glass-control-radius': horizonLayout.glass.controlRadius + 'px',
  'wordmark-size': '19px',
  'wordmark-line': '26px',
  'wordmark-weight': 700,
  'wordmark-tracking': '-0.035em',
  'heading-size': 'clamp(24px, 2vw, 30px)',
  'heading-weight': 600,
  'heading-tracking': '-0.04em',
  'section-size': '16px',
  'section-weight': 600,
  'caption-size': '12px',
  'caption-line': '18px',
  'nav-size': '14px',
  'nav-weight': 500,
  'control-radius': '9px',
  'row-radius': '10px',
  'card-radius': '16px',
  'pill-radius': layout.radius.pill + 'px',
  'search-radius': '10px',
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
