'use client';

import { createContext, useContext, useState, useSyncExternalStore, type ComponentProps } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { AnimatePresence, motion, type Variants } from 'motion/react';
import { horizonEasing, horizonLayout } from '../../../../mobile/src/theme/layout';
import { cn } from '@/lib/utils';

const SheetOpen = createContext(false);
const reduceMotionQuery = '(prefers-reduced-motion: reduce)';

function subscribeMotionPreference(listener: () => void) {
  const media = window.matchMedia(reduceMotionQuery);
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}

function Sheet({ open, defaultOpen, onOpenChange, ...props }: ComponentProps<typeof Dialog.Root>) {
  const [internalOpen, setOpen] = useState(defaultOpen ?? false);
  const isOpen = open ?? internalOpen;
  return (
    <SheetOpen.Provider value={isOpen}>
      <Dialog.Root {...props} open={isOpen} onOpenChange={next => {
        if (open === undefined) setOpen(next);
        onOpenChange?.(next);
      }} />
    </SheetOpen.Provider>
  );
}

function SheetTrigger(props: ComponentProps<typeof Dialog.Trigger>) {
  return <Dialog.Trigger data-slot="sheet-trigger" {...props} />;
}

type Side = 'top' | 'bottom' | 'left' | 'right';
const sideStyles: Record<Side, { position: string; displacement: { x?: string; y?: string } }> = {
  right: { position: 'inset-y-0 right-0 h-full w-[350px] border-l', displacement: { x: '100%' } },
  left: { position: 'inset-y-0 left-0 h-full w-[350px] border-r', displacement: { x: '-100%' } },
  top: { position: 'inset-x-0 top-0 h-[350px] w-full border-b', displacement: { y: '-100%' } },
  bottom: { position: 'inset-x-0 bottom-0 h-[350px] w-full border-t', displacement: { y: '100%' } },
};

function SheetContent({ className, children, side = 'right', showCloseButton = true, ...props }:
  ComponentProps<typeof Dialog.Content> & { side?: Side; showCloseButton?: boolean }) {
  const isOpen = useContext(SheetOpen);
  const reduce = useSyncExternalStore(subscribeMotionPreference, () => window.matchMedia(reduceMotionQuery).matches, () => false);
  const drawer = side === 'left';
  const timings = drawer ? horizonLayout.sidebar : horizonLayout.editSheet;
  const compactDuration = drawer ? horizonLayout.sidebar.reducedDuration : 0;
  const displacement = reduce ? {} : sideStyles[side].displacement;
  const enter = {
    duration: (reduce ? compactDuration : timings.enterDuration) / 1000,
    ease: drawer ? horizonEasing.standard : horizonEasing.sheetEnter,
  } as const;
  const exit = {
    duration: (reduce ? compactDuration : timings.exitDuration) / 1000,
    ease: horizonEasing.standard,
  } as const;
  const overlay: Variants = {
    open: { opacity: 1, transition: enter },
    closed: { opacity: 0, transition: exit },
  };
  const panel: Variants = {
    open: { opacity: 1, x: 0, y: 0, transition: reduce ? { ...enter, x: { duration: 0 }, y: { duration: 0 } } : enter },
    closed: { opacity: 0, ...displacement, transition: exit },
  };

  return (
    <AnimatePresence>
      {isOpen && <Dialog.Portal forceMount>
        <Dialog.Overlay asChild forceMount>
          <motion.div data-slot="sheet-overlay" className="fixed inset-0 z-50 bg-(--sheet-scrim)"
            variants={overlay} initial="closed" animate="open" exit="closed" />
        </Dialog.Overlay>
        <Dialog.Content asChild forceMount {...props}>
          <motion.div data-slot="sheet-content" data-side={side}
            className={cn('fixed z-50 flex flex-col gap-4 bg-popover shadow-(--panel-shadow)', sideStyles[side].position, className)}
            variants={panel} initial="closed" animate="open" exit="closed">
            {children}
            {showCloseButton && <Dialog.Close className="admin-feedback absolute top-4 right-4 inline-grid size-9 place-items-center rounded-full bg-secondary text-secondary-foreground hover:bg-accent">
              <X className="size-4" aria-hidden /><span className="sr-only">Đóng</span>
            </Dialog.Close>}
          </motion.div>
        </Dialog.Content>
      </Dialog.Portal>}
    </AnimatePresence>
  );
}

function SheetHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="sheet-header" className={cn('flex flex-col gap-1.5 p-4', className)} {...props} />;
}

function SheetTitle({ className, ...props }: ComponentProps<typeof Dialog.Title>) {
  return <Dialog.Title data-slot="sheet-title" className={cn('admin-section-title text-foreground', className)} {...props} />;
}

function SheetDescription({ className, ...props }: ComponentProps<typeof Dialog.Description>) {
  return <Dialog.Description data-slot="sheet-description" className={cn('text-sm text-muted-foreground', className)} {...props} />;
}

export { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription };
