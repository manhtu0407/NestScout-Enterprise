import { Platform } from 'react-native';

const styleId = 'nestscout-hidden-scrollbars';

export const hiddenScrollbarRules = '*{scrollbar-width:none}*::-webkit-scrollbar{display:none}';

export function hideWebScrollbars(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined' || document.getElementById(styleId)) return;
  const style = document.createElement('style');
  style.id = styleId;
  style.textContent = hiddenScrollbarRules;
  document.head.appendChild(style);
}
