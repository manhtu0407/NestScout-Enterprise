/// <reference types="next/image-types/global" />

'use client';

import { useEffect, useRef } from 'react';
import atlas from '../../../../mobile/assets/sidebar-icons/dashboard-motion.webp';
import partnerAtlas from '../../../../mobile/assets/sidebar-icons/partner-motion.webp';

const frames = 24;
const target = '.ns-records tbody tr, .ns-worker-summary dl > div, .ns-group, .ns-search, .ns-payable .ns-chart-head, [data-slot=sheet-title], .ns-notice, .ns-list-head label, button, a';

function tile(name: string, row: number, defaultSize = 22, duration = 720, sheet = atlas, rows = 25) {
  function DashboardIcon({ size = defaultSize, className = '', active = false }: {
    size?: number; className?: string; active?: boolean;
  }) {
    const ref = useRef<HTMLSpanElement>(null);
    const playOnSelect = useRef<(() => void) | null>(null);

    useEffect(() => {
      const icon = ref.current;
      if (!icon) return;
      const trigger = icon.closest<HTMLElement>(target) ?? icon.parentElement;
      if (!trigger) return;
      const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
      let animation: Animation | undefined;
      function play() {
        if (motion.matches || !icon?.animate || !icon.clientWidth || animation?.playState === 'running') return;
        animation = icon.animate(
          [{ backgroundPositionX: '0%' }, { backgroundPositionX: '100%' }],
          { duration, easing: 'steps(' + frames + ', end)' },
        );
      }
      const stop = () => animation?.cancel();
      trigger.addEventListener('pointerenter', play);
      trigger.addEventListener('focusin', play);
      trigger.addEventListener('pointerdown', play);
      motion.addEventListener('change', stop);
      playOnSelect.current = play;
      return () => {
        trigger.removeEventListener('pointerenter', play);
        trigger.removeEventListener('focusin', play);
        trigger.removeEventListener('pointerdown', play);
        motion.removeEventListener('change', stop);
        playOnSelect.current = null;
        stop();
      };
    }, []);

    useEffect(() => {
      if (active) playOnSelect.current?.();
    }, [active]);

    return <span ref={ref} data-icon={name} aria-hidden="true" className={'ns-icon ' + className} style={{
      fontSize: size, backgroundImage: 'url("' + sheet.src + '")',
      backgroundSize: '2500% ' + rows * 100 + '%', backgroundPositionY: row * 100 / (rows - 1) + '%',
    }} />;
  }
  DashboardIcon.displayName = name;
  return DashboardIcon;
}

export const Megaphone = tile('Announcement', 0, 22, 720, partnerAtlas, 6);
export const MessagesSquare = tile('Messages', 1, 22, 840, partnerAtlas, 6);
export const Bell = tile('Bell', 2, 23, 800, partnerAtlas, 6);
export const Clock3 = tile('Clock', 3, 22, 960, partnerAtlas, 6);
export const ListChecks = tile('Tasks', 4, 22, 800, partnerAtlas, 6);
export const EmployeeBadge = tile('Employee', 5, 23, 800, partnerAtlas, 6);
export const OverviewIcon = tile('Overview', 0, 26);
export const WorkerIcon = tile('Worker', 1, 28);
export const ReviewIcon = tile('Review', 2, 26);
export const SupportIcon = tile('Support', 3, 26);
export const JourneyIcon = tile('Journey', 4, 26, 800);
export const WalletIcon = tile('Wallet', 5, 26);
export const CommissionIcon = tile('Commission', 6, 26, 960);
export const PanelLeftClose = tile('Collapse', 7);
export const PanelLeftOpen = tile('Expand', 8);
export const LogOut = tile('Logout', 9, 24);
export const Moon = tile('Moon', 10, 24);
export const Sun = tile('Sun', 11, 24);
export const RefreshCcw = tile('Reload', 12, 22, 840);
export const Search = tile('Search', 13, 22, 620);
export const Menu = tile('Menu', 14, 22, 580);
export const Settings = tile('Settings', 15, 24, 960);
export const ArrowUpRight = tile('Open', 16, 22, 540);
export const SlidersHorizontal = tile('Filter', 17);
export const X = tile('Close', 18, 22, 520);
export const Eye = tile('Visible', 19);
export const EyeOff = tile('Hidden', 20);
export const ChartNoAxesCombined = tile('Chart', 21, 22, 800);
export const ReceiptText = tile('Receipt', 22);
export const UsersRound = tile('Users', 23);
export const BriefcaseBusiness = tile('Briefcase', 24);
export { WalletIcon as Wallet, WorkerIcon as UserRound, ReviewIcon as ShieldCheck,
  SupportIcon as Headphones, JourneyIcon as ClipboardList, ArrowUpRight as ChevronRight };
