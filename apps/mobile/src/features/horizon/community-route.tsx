import { useLocalSearchParams, useRouter } from 'expo-router';

import { useAccess } from '@/features/access';
import { previewMemberId } from '@/features/community/community-mock';
import { CommunityView } from '@/features/community/community-view';

import { handOffToKael } from './kael-handoff';
import { kaelIntroSession } from './kael-intro-session';
import { KaelTabBar } from './kael-tab-bar';

export function CommunityRoute() {
  const access = useAccess();
  const router = useRouter();
  const params = useLocalSearchParams<{ mock?: string }>();
  return (
    <CommunityView
      userId={access.userId ?? previewMemberId(params.mock)}
      tabBar={<KaelTabBar active="community" onChat={() => router.dismissTo('/')} onCommunity={() => undefined} onMe={() => router.replace('/me')} />}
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
