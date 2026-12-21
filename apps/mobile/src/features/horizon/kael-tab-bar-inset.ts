import { horizonLayout } from '@/theme/layout';

const tabBar = horizonLayout.kaelTabBar;
const tabBarInset = tabBar.gapBottom + tabBar.padding;

export function kaelTabBarHostPadding(safeAreaBottom: number) {
  return Math.max(horizonLayout.kaelCompanion.footerBottomInset, safeAreaBottom - tabBarInset);
}
