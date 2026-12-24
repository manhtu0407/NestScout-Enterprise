import { horizonLayout } from '@/theme/layout';

const metrics = horizonLayout.kaelIntro;
const companion = horizonLayout.kaelCompanion;

export type KaelIntroFrame = { width: number; stageHeight: number; footerHeight: number };

export function introLayout({ width, stageHeight, footerHeight }: KaelIntroFrame) {
  const open = Math.max(0, stageHeight - footerHeight);
  const wanted = Math.min(width * metrics.figureWidthShare, open * metrics.figureHeightShare / companion.plushAspectRatio);
  const figureWidth = Math.min(metrics.figureMax, Math.max(metrics.figureMin, wanted));
  const figureHeight = figureWidth * companion.plushAspectRatio;
  return {
    figureWidth,
    figureHeight,
    figureLeft: (width - figureWidth) * metrics.half,
    figureBottom: footerHeight + Math.max(0, open - figureHeight) * metrics.figureLift,
  };
}
