import { useEffectEvent, useLayoutEffect, type RefObject } from 'react';

export function useFloatingPanel(
  open: boolean, trigger: RefObject<HTMLElement | null>, list: RefObject<HTMLElement | null>, dismiss: () => void, maxHeight = 336,
) {
  const close = useEffectEvent(dismiss);
  useLayoutEffect(() => {
    const button = trigger.current;
    const menu = list.current;
    if (!button || !menu || !open) return;
    const place = () => {
      const rect = button.getBoundingClientRect();
      const inset = 10;
      const gap = 6;
      const below = window.innerHeight - rect.bottom - gap - inset;
      const above = rect.top - gap - inset;
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        close();
        return;
      }
      menu.style.minWidth = Math.min(window.innerWidth - inset * 2, Math.max(rect.width, 176)) + 'px';
      const flip = below < Math.min(menu.scrollHeight, maxHeight) && above > below;
      menu.style.maxHeight = Math.max(0, Math.min(maxHeight, flip ? above : below)) + 'px';
      const rightEdge = document.documentElement.clientWidth - inset;
      const anchor = rect.left + rect.width / 2 > rightEdge / 2 ? rect.right - menu.offsetWidth : rect.left;
      const left = Math.max(inset, Math.min(anchor, rightEdge - menu.offsetWidth));
      menu.style.left = left + 'px';
      menu.style.top = (flip ? rect.top - gap - menu.offsetHeight : rect.bottom + gap) + 'px';
      menu.style.transformOrigin = (rect.left + rect.width / 2 - left) + 'px ' + (flip ? 'bottom' : 'top');
    };
    const outside = (event: Event) => {
      if (event.target instanceof Node && !menu.contains(event.target) && !button.contains(event.target)) close();
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
    };
  }, [open, trigger, list, maxHeight]);
}
