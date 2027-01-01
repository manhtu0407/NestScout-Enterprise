import { useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useAccess } from '@/features/access';
import { TrailProvider, type TrailFacts, type TrailPlace, type TrailRole } from '@/features/onboarding';

import { consumeSidebarReturn, markSidebarReturn } from './sidebar-return';
import { useTermsCleared } from './terms-gate';

type HomeState = Readonly<{ place: 'home' | 'menu' | null; facts: TrailFacts | null }>;

type HomeDoors = Readonly<{
  openMenu: () => void;
  closeMenu: () => void;
  openMe: () => void;
  navigate: (id: string) => void;
}>;

type TrailHomeLink = Readonly<{
  report: (state: HomeState) => void;
  offer: (doors: HomeDoors) => () => void;
}>;

const TrailHomeContext = createContext<TrailHomeLink | null>(null);
const away: HomeState = { place: null, facts: null };

const sectionPlaces: Readonly<Record<string, TrailPlace>> = {
  security: 'security',
  quotes: 'quotes',
  'worker-profile': 'worker-profile',
  'worker-offers': 'worker-offers',
  'worker-earnings': 'worker-earnings',
};

export function trailPlaceForSection(id: string | undefined): TrailPlace | null {
  return id === undefined ? null : sectionPlaces[id] ?? null;
}

export function trailRoleOf({ phase, identity }: Pick<ReturnType<typeof useAccess>, 'phase' | 'identity'>): TrailRole | null {
  if (phase === 'guest') return 'guest';
  return identity === 'verified' && (phase === 'client' || phase === 'worker') ? phase : null;
}

function sameHome(a: HomeState, b: HomeState): boolean {
  return a.place === b.place && (a.facts === b.facts || (a.facts !== null && b.facts !== null
    && a.facts.consentNeeded === b.facts.consentNeeded && a.facts.profileMissing === b.facts.profileMissing));
}

export function TrailHost({ children }: { children: ReactNode }) {
  const access = useAccess();
  const router = useRouter();
  const pathname = usePathname();
  const { id } = useGlobalSearchParams<{ id?: string }>();
  const cleared = useTermsCleared();
  const [home, setHome] = useState(away);
  const doors = useRef<HomeDoors | null>(null);
  const atHome = pathname === '/';

  const link = useMemo<TrailHomeLink>(() => ({
    report: next => setHome(now => sameHome(now, next) ? now : next),
    offer: next => {
      doors.current = next;
      return () => { if (doors.current === next) doors.current = null; };
    },
  }), []);

  const standing = (): TrailPlace | null => {
    if (atHome) return home.place;
    if (pathname === '/me') return 'me';
    if (pathname === '/requests') return 'requests';
    return pathname === '/section' ? trailPlaceForSection(id) : null;
  };

  const menuOpen = home.place === 'menu';
  const travel = useCallback((to: TrailPlace) => {
    const { current } = doors;
    if (to === 'home') {
      if (atHome) {
        current?.closeMenu();
        return;
      }
      consumeSidebarReturn();
      router.dismissTo('/');
      return;
    }
    if (to === 'menu') {
      if (atHome) {
        current?.openMenu();
        return;
      }
      markSidebarReturn();
      router.dismissTo('/');
      return;
    }
    if (to === 'me') {
      if (atHome && current !== null) current.openMe();
      else router.push('/me');
      return;
    }
    if (atHome && menuOpen && current !== null) current.navigate(to);
    else if (to === 'requests') router.push('/requests');
    else router.push({ pathname: '/section', params: { id: to } });
  }, [atHome, menuOpen, router]);

  return <TrailHomeContext.Provider value={link}>
    <TrailProvider role={trailRoleOf(access)} userId={access.identity === 'verified' ? access.userId : null} place={cleared ? standing() : null} facts={home.facts} onTravel={travel} onSwitch={access.switchMode}>{children}</TrailProvider>
  </TrailHomeContext.Provider>;
}

export function useTrailHome(place: HomeState['place'], facts: TrailFacts | null, doors: HomeDoors): void {
  const link = useContext(TrailHomeContext);
  const latest = useRef(doors);
  useLayoutEffect(() => { latest.current = doors; });
  useEffect(() => link?.report({ place, facts }), [facts, link, place]);
  useEffect(() => {
    if (link === null) return undefined;
    const withdraw = link.offer({
      openMenu: () => latest.current.openMenu(),
      closeMenu: () => latest.current.closeMenu(),
      openMe: () => latest.current.openMe(),
      navigate: id => latest.current.navigate(id),
    });
    return () => {
      withdraw();
      link.report(away);
    };
  }, [link]);
}
