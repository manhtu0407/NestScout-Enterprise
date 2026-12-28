import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAccess } from '@/features/access';
import { TrailSurface, useTrailActions, useTrailHold } from '@/features/onboarding';
import { readOperatorAccess, kaelTabBarHostPadding, SwipeView } from '@/features/shared';
import { horizonColors } from '@/theme/palette';

import { sidebarIdentityName } from './account-identity';
import { handOffKaelTab, KaelTabBar } from './kael-tab-bar';
import { MeScreen, type MeMode } from './me-screen';
import { ModePicker, type HorizonMode } from './mode-picker';
import { kaelIntroSession } from './kael-intro-session';
import { countUnreadNotifications } from './request-views';
import { useCustomerData } from './use-customer-data';
import { useRevisit } from './use-revisit';
import { useWorkerData } from './use-worker-data';

export function MeRoute() {
  const localize = useLocalizedCopy();
  const router = useRouter();
  const access = useAccess();
  const safeArea = useSafeAreaInsets();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerAnchorTop, setPickerAnchorTop] = useState<number | undefined>(undefined);
  useTrailHold(pickerOpen);
  const trail = useTrailActions();
  const userId = (access.phase === 'client' || access.phase === 'worker') && access.identity === 'verified' ? access.userId : null;
  const mode: MeMode = access.phase === 'worker' ? 'worker' : access.phase === 'client' ? 'client' : 'guest';
  const customer = useCustomerData(userId, mode === 'worker' ? 'settings' : 'all');
  const worker = useWorkerData(access.phase === 'worker' && access.identity === 'verified' ? access.userId : null);
  useRevisit(() => { customer.refresh(); worker.refresh(); });
  const identity = { name: customer.data.profile?.display_name.trim() || undefined, avatar: customer.data.avatar };
  const [found, setFound] = useState<{ userId: string; cases: number | null } | null>(null);
  useEffect(() => {
    if (userId === null) return undefined;
    const controller = new AbortController();
    readOperatorAccess(userId, controller.signal).then(
      operator => { if (!controller.signal.aborted) setFound({ userId, cases: operator === null ? null : operator.openCases }); },
      () => { if (!controller.signal.aborted) setFound({ userId, cases: null }); },
    );
    return () => controller.abort();
  }, [userId]);
  const operatorCases = found !== null && found.userId === userId ? found.cases : null;

  const unreadCount = mode === 'worker' ? countUnreadNotifications(worker.data.notifications) : countUnreadNotifications(customer.data.notifications);
  const modeLabel = mode === 'worker' ? localize('Thợ', 'Professional') : mode === 'guest' ? localize('Khách', 'Guest') : localize('Khách hàng', 'Customer');

  const chooseMode = (next: HorizonMode) => {
    setPickerOpen(false);
    if (next === mode || next === 'guest') return;
    if (access.phase === 'guest') {
      kaelIntroSession.markPlayed();
      access.setIntent(next);
      router.push({ pathname: '/phone', params: { role: next } });
      return;
    }
    access.switchMode(next);
  };

  return (
    <TrailSurface place="me"><SafeAreaView style={styles.safe} edges={['top']}>
      <SwipeView testID="me-pages" style={styles.page} onSwipeRight={() => { handOffKaelTab('me', 'community'); router.replace('/community'); }}>
      <MeScreen
        mode={mode}
        profileName={sidebarIdentityName(mode === 'worker', identity, worker.data.profile?.display_name)}
        avatarUri={identity.avatar?.uri}
        avatarHeaders={identity.avatar?.headers}
        modeLabel={modeLabel}
        unreadCount={unreadCount}
        operatorCases={operatorCases}
        onNavigate={id => router.push({ pathname: '/section', params: { id } })}
        onNotifications={() => router.push({ pathname: '/section', params: { id: mode === 'worker' ? 'worker-notifications' : 'notifications' } })}
        onEditProfile={userId === null ? undefined : () => router.push({ pathname: '/section', params: { id: 'personal-info' } })}
        onChooseMode={anchorTop => { setPickerAnchorTop(anchorTop); setPickerOpen(true); }}
        onSignIn={role => { trail?.touch('me-sign-in'); access.setIntent(role); router.push({ pathname: '/phone', params: { role } }); }}
        onSignOut={() => { void access.signOut(); }}
        onOpenOperator={() => router.push({ pathname: '/section', params: { id: 'operator-escalations' } })}
      />
      <View style={[styles.tabs, { paddingBottom: kaelTabBarHostPadding(safeArea.bottom) }]}>
        <KaelTabBar active="me" onChat={() => router.dismissTo('/')} onCommunity={() => router.replace('/community')} onMe={() => undefined} />
      </View>
      </SwipeView>
      {pickerOpen && (
        <ModePicker
          anchorTop={pickerAnchorTop}
          mode={mode === 'worker' ? 'worker' : mode === 'guest' ? 'guest' : 'client'}
          pending={access.pendingMode === 'worker'}
          notice={access.notice}
          onSelect={chooseMode}
          onClose={() => { access.cancelModeRequest(); setPickerOpen(false); }}
        />
      )}
    </SafeAreaView></TrailSurface>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: horizonColors.bg },
  page: { flex: 1 },
  tabs: { alignItems: 'center' },
});
