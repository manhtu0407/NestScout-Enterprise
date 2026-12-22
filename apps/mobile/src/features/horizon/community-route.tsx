import { useRouter } from 'expo-router';

import { useAccess } from '@/features/access';
import { CommunityView } from '@/features/community/community-view';

import { handOffToKael } from './kael-handoff';
import { kaelIntroSession } from './kael-intro-session';
import { handOffKaelTab, KaelTabBar } from './kael-tab-bar';

export function CommunityRoute() {
  const access = useAccess();
  const router = useRouter();
  return (
    <CommunityView
      userId={access.userId}
      tabBar={<KaelTabBar active="community" onChat={() => router.dismissTo('/')} onCommunity={() => undefined} onMe={() => router.replace('/me')} />}
      onSwipeToChat={() => { handOffKaelTab('community', 'chat'); router.dismissTo('/'); }}
      onSwipeToMe={() => { handOffKaelTab('community', 'me'); router.replace('/me'); }}
      onSignIn={role => {
        kaelIntroSession.markPlayed();
        access.setIntent(role);
        router.push({ pathname: '/phone', params: { role } });
      }}
      onCompleteProfile={() => router.push({ pathname: '/section', params: { id: 'worker-profile' } })}
      onAskKael={prompt => {
        handOffToKael(prompt);
        router.dismissTo('/');
      }}
    />
  );
}
