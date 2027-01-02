import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { animate, useReducedMotion } from 'motion/react';
import type { Team } from '@/lib/partner-preview';

export const taskSpring = { type: 'spring', duration: .5, bounce: .2 } as const;

type Drop = (id: string, stage: string, before: string | null, rect: DOMRect) => boolean;

function previewSlots(card: HTMLElement, reduce: boolean) {
  const source = card.parentElement!;
  const columns = [...source.parentElement!.querySelectorAll<HTMLElement>('.pt-column')];
  const stacked = columns[0]?.offsetLeft === columns[1]?.offsetLeft;
  const gap = parseFloat(getComputedStyle(source).rowGap);
  const step = card.offsetHeight + gap;
  const slots = columns.map(column => ({
    column,
    rows: [...column.querySelectorAll<HTMLElement>('[data-task]')].filter(node => node !== card),
  }));
  const shifts = new Map<HTMLElement, Animation>();
  let target: HTMLElement | undefined;
  let anchor: HTMLElement | undefined;

  function shift(row: HTMLElement, distance: number) {
    const current = shifts.get(row);
    if (!current && !distance) return;
    const from = getComputedStyle(row).translate;
    current?.cancel();
    shifts.set(row, row.animate([{ translate: from }, { translate: '0px ' + distance + 'px' }],
      { duration: reduce ? 0 : 200, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' }));
  }

  function clear() {
    target?.removeAttribute('data-drop');
    target?.style.removeProperty('--slot-top');
    target?.style.removeProperty('--slot-height');
    anchor?.removeAttribute('data-before');
  }

  function preview(column: HTMLElement | undefined, y: number, dy: number) {
    const rows = slots.find(slot => slot.column === column)?.rows ?? [];
    const top = column?.getBoundingClientRect().top ?? 0;
    const before = rows.find(row => {
      const center = row.offsetTop + row.offsetHeight / 2;
      if (column !== source) return y - top < center;
      const edge = card.offsetTop + dy + (row.offsetTop > card.offsetTop ? card.offsetHeight : 0);
      return edge < center;
    });
    if (target === column && before === anchor) return;
    clear();
    target = column;
    anchor = before;
    const compact = stacked && target !== source;
    for (const slot of slots) {
      const inSource = slot.column === source;
      const inTarget = slot.column === target;
      const index = before ? slot.rows.indexOf(before) : slot.rows.length;
      slot.rows.forEach((row, i) => {
        const up = inSource && row.offsetTop > card.offsetTop;
        const down = inTarget && i >= index;
        shift(row, target && !compact ? (Number(down) - Number(up)) * step : 0);
      });
    }
    if (!target) return;
    if (compact) {
      target.dataset.drop = anchor ? 'insert' : 'end';
      if (anchor) anchor.dataset.before = '';
      return;
    }
    const start = target.querySelector<HTMLElement>('[data-task],.pt-empty')!.offsetTop;
    const index = before ? rows.indexOf(before) : rows.length;
    const slotTop = rows.slice(0, index).reduce((sum, row) => sum + row.offsetHeight + gap, start);
    target.style.setProperty('--slot-top', slotTop + 'px');
    target.style.setProperty('--slot-height', card.offsetHeight + 'px');
    target.dataset.drop = 'slot';
  }

  function release(accepted: boolean) {
    clear();
    for (const [row, motion] of shifts) {
      const from = getComputedStyle(row).translate;
      motion.cancel();
      if (!accepted && !reduce) row.animate([{ translate: from }, { translate: '0px 0px' }],
        { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)' });
    }
  }

  return { preview, release, destination: () => ({ stage: target?.dataset.status, before: anchor?.dataset.task ?? null }) };
}

export function useTaskDrag(team: Team, mine: boolean, drop: Drop) {
  const cancel = useRef<(() => void) | null>(null);
  const reduce = useReducedMotion();
  useLayoutEffect(() => () => cancel.current?.(), [team, mine]);

  return (event: ReactPointerEvent<HTMLElement>) => {
    if (!event.isPrimary || event.button !== 0 || cancel.current) return;
    const hit = event.target as Element;
    if (hit.closest('button,input,a,select,[role=combobox]')) return;
    if (event.pointerType === 'touch' && !hit.closest('.pt-grip')) return;
    event.preventDefault();
    const card: HTMLElement = event.currentTarget;
    const board = card.closest<HTMLElement>('.pt-kanban')!;
    const scroll = board.closest<HTMLElement>('.ns-scroll')!;
    const columns = [...board.querySelectorAll<HTMLElement>('.pt-column')];
    const { pointerId, clientX: startX, clientY: startY } = event;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let x = startX;
    let y = startY;
    let dx = 0;
    let dy = 0;
    let frame = 0;
    let active = false;
    let slots: ReturnType<typeof previewSlots> | undefined;
    const origin = card.getBoundingClientRect();
    let offsetX = 0;
    let offsetY = 0;
    const initialScroll = scroll.scrollTop;
    let lastTime = performance.now();

    function paint() {
      dx = x - startX + offsetX;
      dy = y - startY + offsetY + scroll.scrollTop - initialScroll;
      const viewport = scroll.getBoundingClientRect();
      const inside = x >= viewport.left && x < viewport.right && y >= viewport.top && y < viewport.bottom;
      const boardBottom = board.getBoundingClientRect().bottom;
      const column = inside ? columns.find(node => {
        const bounds = node.getBoundingClientRect();
        const bottom = bounds.bottom + (bounds.bottom >= boardBottom - 1 ? 24 : 0);
        return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bottom;
      }) : undefined;
      slots?.preview(column, y, dy);
      card.style.translate = dx + 'px ' + dy + 'px';
    }

    function track(now: number) {
      frame = 0;
      const bounds = scroll.getBoundingClientRect();
      const edge = 64;
      const speed = y < bounds.top + edge ? y - bounds.top - edge : Math.max(0, y - bounds.bottom + edge);
      const elapsed = Math.max(0, Math.min(32, now - lastTime));
      lastTime = now;
      if (speed && x >= bounds.left && x <= bounds.right) {
        const limit = Math.max(0, board.getBoundingClientRect().bottom - bounds.bottom + scroll.scrollTop + 24);
        const previous = scroll.scrollTop;
        scroll.scrollTop = Math.min(limit, previous + Math.sign(speed) * Math.min(1, Math.abs(speed) / edge) * elapsed * .85);
        if (previous !== scroll.scrollTop) frame = requestAnimationFrame(track);
      }
      paint();
    }

    function move(e: PointerEvent) {
      if (e.pointerId !== pointerId) return;
      x = e.clientX;
      y = e.clientY;
      if (!active) {
        if (Math.hypot(x - startX, y - startY) < 5) return;
        for (const animation of card.getAnimations()) {
          if (animation.effect instanceof KeyframeEffect && animation.effect.getKeyframes().some(key => 'transform' in key)) animation.finish();
        }
        const resting = card.getBoundingClientRect();
        offsetX = origin.left - resting.left;
        offsetY = origin.top - resting.top;
        slots = previewSlots(card, Boolean(reduce));
        active = true;
        board.dataset.dragging = '';
        card.dataset.lifted = '';
      }
      if (!frame) frame = requestAnimationFrame(track);
    }

    function finish(accept: boolean) {
      controller.abort();
      cancel.current = null;
      cancelAnimationFrame(frame);
      if (card.hasPointerCapture(pointerId)) card.releasePointerCapture(pointerId);
      if (!slots) return;
      const { stage, before } = slots.destination();
      const accepted = Boolean(accept && stage && drop(card.dataset.task!, stage, before, card.getBoundingClientRect()));
      slots.release(accepted);
      board.removeAttribute('data-dragging');
      card.removeAttribute('data-lifted');
      card.style.removeProperty('translate');
      if (!accepted && card.isConnected) {
        if (initialScroll !== scroll.scrollTop) {
          scroll.scrollTop = initialScroll;
          dy = y - startY + offsetY;
        }
        if (reduce) return;
        card.style.zIndex = '2';
        void animate(card, { transform: ['translate(' + dx + 'px,' + dy + 'px)', 'translate(0px,0px)'] },
          taskSpring).then(() => card.style.removeProperty('z-index'));
      }
    }

    const abort = () => finish(false);
    cancel.current = abort;
    card.setPointerCapture(pointerId);
    card.addEventListener('pointermove', move, options);
    card.addEventListener('pointerup', e => {
      if (e.pointerId !== pointerId) return;
      if (active) {
        x = e.clientX;
        y = e.clientY;
        paint();
      }
      finish(true);
    }, options);
    for (const type of ['pointercancel', 'lostpointercapture'] as const) {
      card.addEventListener(type, e => { if (e.pointerId === pointerId) abort(); }, options);
    }
    window.addEventListener('keydown', e => { if (e.key === 'Escape') abort(); }, options);
    window.addEventListener('blur', abort, options);
    window.addEventListener('resize', abort, options);
  };
}
