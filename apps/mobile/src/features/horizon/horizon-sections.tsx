import { useLocalizedCopy, usePreferences } from '@/lib/preferences-provider';
import { StatusBar } from 'expo-status-bar';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TrailSurface } from '@/features/onboarding';
import { Icon, SwipeView } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { navigationTitle } from './content';
import { CustomerSection, isCustomerSection, type CustomerSectionId } from './customer-sections';
import { SampleWorkerJobsScreen } from './sample-worker-jobs-screen';
import { previewWorkerJobs } from './sample-job-photos';
import { workerJobStageForSidebarId } from './worker-jobs';
import { WorkerSection, isWorkerSection } from './worker-sections';
import { handOffToKael } from './kael-handoff';
import { OperatorCaseDeskSection } from './operator-case-desk';
import { OperatorEscalationsSection } from './operator-escalations-screen';
import { OperatorFinanceDeskSection } from './operator-finance-desk';
import { trailPlaceForSection } from './trail-host';

export function useAskKael(): (prompt: string, options?: { fresh?: boolean }) => void {
  const router = useRouter();
  return (prompt, options) => {
    handOffToKael(prompt, options);
    router.dismissTo('/');
  };
}

const metrics = horizonLayout.horizonEntry;
const operatorEscalationsSectionId = 'operator-escalations';
const operatorCasesSectionId = 'operator-cases';
const operatorFinanceSectionId = 'operator-finance';

function useCustomerNavigation() {
  const router = useRouter();
  return (id: CustomerSectionId, focusId?: string) => {
    if (id === 'requests') router.push({ pathname: '/requests', params: focusId ? { focus: focusId } : {} });
    else router.push({ pathname: '/section', params: { id } });
  };
}

export function RequestsRoute() {
  const router = useRouter();
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const navigate = useCustomerNavigation();
  const askKael = useAskKael();
  return (
    <TrailSurface place="requests">
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <StatusBar style="auto" />
        <CustomerSection id="requests" focusId={focus} onBack={() => router.back()} onNavigate={navigate} onAskKael={askKael} />
      </SafeAreaView>
    </TrailSurface>
  );
}

export function SectionRoute() {
  const localize = useLocalizedCopy();
  const { language } = usePreferences();
  const router = useRouter();
  const navigate = useCustomerNavigation();
  const { id, sample, focus } = useLocalSearchParams<{ focus?: string; id?: string; sample?: string }>();
  const askKael = useAskKael();
  const title = id ? navigationTitle(id, language) : '';
  if (id === 'profile') return <Redirect href="/me" />;
  if (isCustomerSection(id)) {
    return (
      <TrailSurface place={trailPlaceForSection(id)}>
        <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
          <StatusBar style="auto" />
          <CustomerSection id={id} onBack={() => router.back()} onNavigate={navigate} onOpenTarget={target => router.push({ pathname: '/section', params: { id: target } })} onAskKael={askKael} />
        </SafeAreaView>
      </TrailSurface>
    );
  }
  if (id === operatorEscalationsSectionId) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <StatusBar style="auto" />
        <OperatorEscalationsSection onBack={() => router.back()} onOpenDesk={desk => router.push({ pathname: '/section', params: { id: desk } })} />
      </SafeAreaView>
    );
  }
  if (id === operatorCasesSectionId) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <StatusBar style="auto" />
        <OperatorCaseDeskSection onBack={() => router.back()} />
      </SafeAreaView>
    );
  }
  if (id === operatorFinanceSectionId) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <StatusBar style="auto" />
        <OperatorFinanceDeskSection onBack={() => router.back()} />
      </SafeAreaView>
    );
  }
  const sampleStage = __DEV__ && sample === '1' && id ? workerJobStageForSidebarId(id) : null;
  if (sampleStage !== null) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <StatusBar style="auto" />
        <SampleWorkerJobsScreen initialStage={sampleStage} initialJobs={previewWorkerJobs} onBack={() => router.back()} />
      </SafeAreaView>
    );
  }
  if (isWorkerSection(id)) {
    return (
      <TrailSurface place={trailPlaceForSection(id)}>
        <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
          <StatusBar style="auto" />
          <WorkerSection id={id} focus={focus} onBack={() => router.back()} onAskKael={askKael} onNavigate={target => router.push({ pathname: '/section', params: { id: target } })} />
        </SafeAreaView>
      </TrailSurface>
    );
  }
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <StatusBar style="auto" />
      <SwipeView style={styles.placeholder} onSwipeRight={() => router.back()}>
        <Pressable style={styles.back} onPress={() => router.back()} accessibilityRole="button" accessibilityLabel={localize("Quay về", "Back")}>
          <Icon name="back" />
        </Pressable>
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        <Text style={styles.body}>{localize("Tính năng này hiện chưa sẵn sàng. Bạn có thể quay lại sau.", "This feature is not available yet. Please check back later.")}</Text>
      </SwipeView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: horizonColors.bg },
  placeholder: { flex: 1, padding: metrics.placeholderPadding },
  back: { height: metrics.backHeight, width: metrics.backWidth, justifyContent: 'center' },
  title: { fontSize: metrics.placeholderTitleFontSize, color: horizonColors.label, fontWeight: metrics.placeholderTitleFontWeight, marginTop: metrics.placeholderTitleMarginTop },
  body: { color: horizonColors.muted, marginTop: metrics.placeholderBodyMarginTop, fontSize: metrics.placeholderBodyFontSize, lineHeight: metrics.placeholderBodyLineHeight },
});
