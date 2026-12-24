import { horizonLayout } from '@/theme/layout';

const metrics = horizonLayout.kaelIntro;
const companion = horizonLayout.kaelCompanion;

export type KaelIntroFrame = { width: number; stageHeight: number; footerHeight: number; fontScale: number };

export function introTitleSize(width: number) {
  return width < metrics.compactWidth
    ? { fontSize: metrics.compactSize, lineHeight: metrics.compactLineHeight, letterSpacing: metrics.compactSpacing }
    : { fontSize: metrics.titleSize, lineHeight: metrics.titleLineHeight, letterSpacing: metrics.titleSpacing };
}

export function introLayout({ width, stageHeight, footerHeight, fontScale }: KaelIntroFrame) {
  const open = Math.max(0, stageHeight - footerHeight);
  const titleHeight = introTitleSize(width).lineHeight * Math.min(fontScale, metrics.titleFontScale) * metrics.titleLines;
  const wanted = Math.min(width * metrics.figureWidthShare, open * metrics.figureHeightShare / companion.plushAspectRatio);
  const figureWidth = Math.min(metrics.figureMax, Math.max(metrics.figureMin, wanted));
  const figureHeight = figureWidth * companion.plushAspectRatio;
  const spare = Math.max(0, open - figureHeight - metrics.titleGap - titleHeight - metrics.titleBottom);
  const titleBottom = footerHeight + metrics.titleBottom + spare * metrics.groupLift;
  return {
    figureWidth,
    figureHeight,
    figureLeft: (width - figureWidth) * metrics.half,
    figureBottom: titleBottom + titleHeight + metrics.titleGap,
    titleBottom,
  };
}
