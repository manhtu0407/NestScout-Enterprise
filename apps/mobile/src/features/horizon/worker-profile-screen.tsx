import * as Haptics from 'expo-haptics';
import { useOnboardingTarget } from '@/features/onboarding';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Icon, PressScale, type WorkerQualificationRecord, SwipeView } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { formatRating, minReviewsToShowRating } from './content';
import { Rating } from './rating';
import { LiquidSwitch } from './liquid-switch';
import { Presence, useRetained } from './motion-presence';
import { SlidingChips } from './sliding-chips';
import { ScreenHeader, SupportCard, SupportRow, SupportSection, supportStyles } from './support-shell';
import { ActionButton } from './worker-action-button';
import {
  otherServiceId, radiusOptionsKm, workerProfileTabs, workerServiceOptions,
  type ReadinessStep, type WorkerProfileCommand, type WorkerProfilePerform, type WorkerProfileTab, type WorkerProfileView,
} from './worker-profile';
import { WorkerProfileForm, type WorkerFormSection } from './worker-profile-form';
import { WorkerOtherServiceCheck } from './worker-other-service-check';
import { WorkerQualificationCard } from './worker-qualification-card';
import { WorkerReadinessCard } from './worker-readiness-card';
import { workflowMessage } from './workflow-messages';

const support = horizonLayout.supportScreens;
const supportColors = horizonColors.supportScreens;
const jobs = horizonLayout.workerJobs;
const jobColors = horizonColors.workerJobs;
const card = horizonLayout.requestsScreen;
const kit = horizonLayout.profileKit;
const kitColors = horizonColors.profileKit;

type Props = {
  initialTab: WorkerProfileTab;
  profile: WorkerProfileView | null;
  qualification: WorkerQualificationRecord | null;
  fallbackName: string;
  perform: WorkerProfilePerform;
  onBack: () => void;
};

type Run = (command: WorkerProfileCommand) => Promise<boolean>;

type Coverage = { radiusKm: number; serviceIds: readonly string[] };

export function WorkerProfileScreen({ initialTab, profile, qualification, fallbackName, perform, onBack }: Props) {
  const tabsTarget = useOnboardingTarget('profile-tabs');
  const [tab, setTab] = useState(initialTab);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState<WorkerFormSection | null>(null);
  const running = useRef(false);
  const mounted = useRef(true);
  const retainedNotice = useRetained(notice);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run: Run = async command => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const message = await perform(command);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (mounted.current) setNotice(message);
      return true;
    } catch (failure) {
      if (mounted.current) setError(workflowMessage(failure));
      return false;
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const tabAt = workerProfileTabs.findIndex(item => item.tab === tab);
  const tabStep = (step: number) => {
    const next = workerProfileTabs[tabAt + step];
    return next ? () => select(next.tab) : undefined;
  };
  const nextTab = tabStep(1);
  const previousTab = tabStep(-1);

  const select = (next: WorkerProfileTab) => {
    setTab(next);
    setNotice(null);
    setError(null);
  };

  const openEditor = (section: WorkerFormSection) => {
    setNotice(null);
    setError(null);
    setEditor(section);
  };

  const closeEditor = () => {
    setEditor(null);
    setError(null);
  };

  const createProfile = () => {
    select('profile');
    openEditor('info');
  };

  return (
    <SwipeView testID="worker-profile-pages" style={styles.root} onSwipeLeft={nextTab} onSwipeRight={previousTab ?? onBack}>
      <View style={styles.header}>
        <ScreenHeader title="Hồ sơ nghề" onBack={onBack} />
      </View>
      <View {...tabsTarget} style={styles.tabs}>
        <SlidingChips items={workerProfileTabs.map(item => ({ key: item.tab, label: item.label }))} selectedKey={tab} onSelect={key => { const next = workerProfileTabs.find(item => item.tab === key); if (next) select(next.tab); }} />
      </View>
      <ScrollView style={styles.list} contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Presence visible={notice !== null}>
          <View accessibilityLiveRegion="polite" style={styles.notice}>
            <Icon name="check" size={jobs.noticeIconSize} color={jobColors.noticeText} strokeWidth={card.toggleStroke} />
            <Text style={styles.noticeText}>{retainedNotice}</Text>
          </View>
        </Presence>
        {tab === 'profile' ? <ProfileTab profile={profile} qualification={qualification} busy={busy} onSubmit={() => { void run({ type: 'submitQualification' }); }} onEdit={openEditor} onAreas={() => select('areas')} /> : null}
        {tab === 'areas' ? <AreasTab profile={profile} busy={busy} error={error} run={run} onCreate={createProfile} /> : null}
        {tab === 'reviews' ? <ReviewsTab profile={profile} onCreate={createProfile} /> : null}
      </ScrollView>
      {editor !== null ? (
        <WorkerProfileForm profile={profile} fallbackName={fallbackName} section={editor} busy={busy} notice={notice} error={error} onError={setError} run={run} onClose={closeEditor} />
      ) : null}
    </SwipeView>
  );
}

function initialOf(name: string): string {
  const word = name.trim().split(/\s+/).at(-1) ?? '';
  return Array.from(word)[0]?.toLocaleUpperCase('vi-VN') ?? '';
}

function Problem({ message }: { message: string | null }) {
  return message === null ? null : (
    <View accessibilityRole="alert" style={styles.problem}>
      <Text style={styles.problemText}>{message}</Text>
    </View>
  );
}

type ProfileTabProps = { profile: WorkerProfileView | null; qualification: WorkerQualificationRecord | null; onSubmit: () => void; busy: boolean; onEdit: (section: WorkerFormSection) => void; onAreas: () => void };

function ProfileTab({ profile, qualification, onSubmit, busy, onEdit, onAreas }: ProfileTabProps) {
  if (profile === null) return <EmptyProfile onCreate={() => onEdit('info')} body="Khách sẽ thấy nghề và khu vực của bạn sau khi hồ sơ được duyệt." />;

  const openStep = (step: ReadinessStep) => {
    if (step.target === 'areas') onAreas();
    else onEdit(step.target === 'documents' ? 'documents' : 'info');
  };

  return (
    <>
      <View style={styles.summary}>
        <View style={styles.hero}>
          <View style={styles.avatar}>
            <Text style={styles.avatarInitial}>{initialOf(profile.name)}</Text>
          </View>
          <View style={styles.heroCopy}>
            <Text numberOfLines={2} style={styles.heroName}>{profile.name}</Text>
            <Text numberOfLines={2} style={styles.heroMeta}>{profile.trade} · {profile.experienceYears} năm kinh nghiệm</Text>
            <View style={styles.heroTags}>
              <View style={[styles.statusTag, profile.listed ? styles.statusLive : styles.statusDraft]}>
                <Text style={[styles.statusText, profile.listed ? styles.statusLiveText : styles.statusDraftText]}>{profile.listed ? 'Đang công khai' : 'Chưa công khai'}</Text>
              </View>
            </View>
          </View>
        </View>
        {profile.about ? <Text style={styles.body}>{profile.about}</Text> : <Text style={styles.emptyNote}>Chưa có phần giới thiệu. Bấm Chỉnh sửa hồ sơ để thêm.</Text>}
        {profile.skills.length > 0 ? (
          <View style={styles.chips}>
            {profile.skills.map(skill => (
              <View key={skill} style={styles.skillChip}>
                <Text style={styles.skillText}>{skill}</Text>
              </View>
            ))}
          </View>
        ) : (
          <Text style={styles.emptyNote}>Chưa có kỹ năng nào.</Text>
        )}
        <PressScale accessibilityRole="button" accessibilityLabel="Chỉnh sửa hồ sơ nghề" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => onEdit('info')} style={supportStyles.primary}>
          <Text style={supportStyles.primaryLabel}>Chỉnh sửa hồ sơ</Text>
        </PressScale>
      </View>
      {qualification !== null ? <WorkerQualificationCard qualification={qualification} busy={busy} onSubmit={onSubmit} /> : null}
      <WorkerReadinessCard missing={profile.missing} onStep={openStep} />
    </>
  );
}

function EmptyProfile({ onCreate, body }: { onCreate: () => void; body: string }) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.empty}>
      <Icon name="user" size={card.emptyIconSize} color={horizonColors.requestsScreen.emptyIcon} />
      <Text style={styles.emptyTitle}>Chưa có hồ sơ nghề</Text>
      <Text style={styles.emptyBody}>{body}</Text>
      <ActionButton label="Tạo hồ sơ" accessibilityLabel="Tạo hồ sơ nghề" onPress={onCreate} wide />
    </View>
  );
}

type AreasTabProps = { profile: WorkerProfileView | null; busy: boolean; error: string | null; run: Run; onCreate: () => void };

function coverageKey(radiusKm: number, serviceIds: readonly string[]): string {
  return `${radiusKm}|${[...serviceIds].sort().join(',')}`;
}

function AreasTab({ profile, busy, error, run, onCreate }: AreasTabProps) {
  const [pending, setPending] = useState<{ coverage: Coverage; base: string } | null>(null);
  const [askingOther, setAskingOther] = useState(false);

  if (profile === null) return <EmptyProfile onCreate={onCreate} body="Tạo hồ sơ trước để chọn khu vực và dịch vụ nhận việc." />;

  const saved: Coverage = { radiusKm: profile.radiusKm, serviceIds: profile.serviceIds };
  const base = coverageKey(saved.radiusKm, saved.serviceIds);
  const shown = pending !== null && pending.base === base ? pending.coverage : saved;
  const apply = async (next: Coverage) => {
    setPending({ coverage: next, base });
    if (!(await run({ type: 'coverage', radiusKm: next.radiusKm, serviceIds: next.serviceIds }))) setPending(null);
  };
  const toggle = (id: string, on: boolean) => {
    if (on && id === otherServiceId) {
      setAskingOther(true);
      return;
    }
    setAskingOther(false);
    return apply({ radiusKm: shown.radiusKm, serviceIds: on ? [...shown.serviceIds, id] : shown.serviceIds.filter(item => item !== id) });
  };
  const confirmOther = async () => {
    setAskingOther(false);
    await apply({ radiusKm: shown.radiusKm, serviceIds: [...shown.serviceIds, otherServiceId] });
  };

  return (
    <>
      <SupportSection title="Khu vực nhận việc">
        <SupportCard>
          <SupportRow icon="pin" title={profile.area} detail={`Bán kính ${shown.radiusKm} km`} />
        </SupportCard>
        <View style={styles.radii}>
          <SlidingChips inset={false} role="radio" items={radiusOptionsKm.map(option => ({ key: String(option), label: `${option} km`, accessibilityLabel: `Bán kính ${option} km` }))} selectedKey={String(shown.radiusKm)} onSelect={key => void apply({ radiusKm: Number(key), serviceIds: shown.serviceIds })} />
        </View>
      </SupportSection>
      <SupportSection title={`Dịch vụ nhận · ${shown.serviceIds.length}/${workerServiceOptions.length}`}>
        <SupportCard>
          {workerServiceOptions.map(option => (
            <SupportRow
              key={option.id}
              icon={option.icon}
              title={option.label}
              trailing={<LiquidSwitch accessibilityLabel={`Nhận việc ${option.label}`} value={shown.serviceIds.includes(option.id)} onValueChange={on => { if (!busy) void toggle(option.id, on); }} />}
            />
          ))}
        </SupportCard>
        {askingOther ? <WorkerOtherServiceCheck busy={busy} onConfirm={() => void confirmOther()} onCancel={() => setAskingOther(false)} /> : null}
        <Problem message={error} />
        <Text style={[styles.footnote, styles.footnoteLeft]}>Lựa chọn được lưu vào hồ sơ. Việc mới chỉ gửi tới bạn khi hệ thống ghép việc hoạt động; hiện chưa có ghép việc tự động.</Text>
      </SupportSection>
    </>
  );
}

function ReviewsTab({ profile, onCreate }: { profile: WorkerProfileView | null; onCreate: () => void }) {
  if (profile === null) return <EmptyProfile onCreate={onCreate} body="Tạo hồ sơ trước để nhận đánh giá từ khách sau mỗi việc hoàn tất." />;
  const count = profile.reviewCount;
  const rated = count >= minReviewsToShowRating;
  return (
    <>
      <View style={styles.stats}>
        <View style={styles.stat}>
          <View style={styles.statValueRow}>
            {rated ? <Icon name="star" size={support.workerStatIconSize} color={supportColors.ratingStar} fill={supportColors.ratingStar} /> : null}
            <Text style={styles.statValue}>{rated ? formatRating(profile.ratingAverage) : 'Chưa đủ'}</Text>
          </View>
          <Text style={styles.statLabel}>Điểm trung bình</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.stat}>
          <Text style={styles.statValue}>{count}</Text>
          <Text style={styles.statLabel}>Đánh giá</Text>
        </View>
      </View>
      {rated ? <Rating label="Điểm trung bình" value={profile.ratingAverage} readOnly allowHalf size="md" /> : null}
      <SupportSection title="Điểm mạnh khách khen">
        <View style={styles.strengthPanel}>
          {rated && profile.strengths.length > 0 ? (
            profile.strengths.map(strength => (
              <View key={strength.label} style={styles.strengthRow}>
                <View style={styles.strengthHead}>
                  <Text style={styles.strengthLabel}>{strength.label}</Text>
                  <Text style={styles.strengthCount}>{strength.count} khách khen</Text>
                </View>
                <View style={styles.strengthTrack}>
                  <View style={[styles.strengthBar, { flex: strength.count }]} />
                  <View style={{ flex: Math.max(count - strength.count, 0) }} />
                </View>
              </View>
            ))
          ) : (
            <Text style={styles.body}>Điểm mạnh sẽ hiện khi bạn có ít nhất {minReviewsToShowRating} đánh giá từ khách.</Text>
          )}
        </View>
      </SupportSection>
      <SupportSection title="Nhận xét gần đây">
        {profile.reviews.length > 0 ? (
          <View style={styles.reviews}>
            {profile.reviews.map(review => (
              <View key={review.id} style={styles.review}>
                <Text style={styles.reviewMeta}>{review.author} · {review.service} · {review.time}</Text>
                {review.text ? <Text style={styles.reviewText}>{review.text}</Text> : null}
              </View>
            ))}
          </View>
        ) : (
          <Text style={styles.body}>Chưa có nhận xét nào.</Text>
        )}
      </SupportSection>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { paddingHorizontal: card.paddingHorizontal },
  tabs: { marginTop: jobs.chipsMarginTop },
  radii: { marginTop: jobs.chipsGap },
  list: { flex: 1 },
  listContent: { paddingHorizontal: card.paddingHorizontal, paddingTop: card.listPaddingTop, paddingBottom: card.listPaddingBottom },
  notice: { flexDirection: 'row', alignItems: 'center', gap: jobs.noticeGap, padding: jobs.noticePadding, borderRadius: jobs.noticeRadius, backgroundColor: jobColors.noticeFill, marginBottom: support.sectionGap },
  noticeText: { flex: 1, minWidth: 0, color: jobColors.noticeText, fontSize: jobs.noticeSize, lineHeight: jobs.noticeLineHeight, fontWeight: card.stepCaptionWeight },
  problem: { padding: jobs.noticePadding, borderRadius: jobs.noticeRadius, backgroundColor: jobColors.waitingFill, marginTop: jobs.noticeGap },
  problemText: { color: jobColors.waitingText, fontSize: jobs.noticeSize, lineHeight: jobs.noticeLineHeight },
  summary: { gap: kit.innerGap, padding: kit.cardPadding, borderRadius: kit.cardRadius, backgroundColor: kitColors.cardFill, marginBottom: kit.cardGap },
  hero: { flexDirection: 'row', alignItems: 'flex-start', gap: support.heroGap },
  avatar: { width: support.avatarSize, height: support.avatarSize, borderRadius: support.avatarRadius, backgroundColor: supportColors.avatarFill, alignItems: 'center', justifyContent: 'center' },
  avatarInitial: { color: supportColors.avatarInitial, fontSize: support.avatarInitialSize, fontWeight: support.avatarInitialWeight },
  heroCopy: { flex: 1, minWidth: 0, gap: support.workerStatGap },
  heroName: { color: horizonColors.text, fontSize: support.heroNameSize, fontWeight: support.heroNameWeight },
  heroMeta: { color: horizonColors.muted, fontSize: support.workerMetaSize },
  heroTags: { flexDirection: 'row', marginTop: horizonLayout.workerProfileScreenStyle.heroTagsMarginTop },
  statusTag: { height: kit.tagHeight, borderRadius: kit.tagRadius, paddingHorizontal: kit.tagPaddingHorizontal, justifyContent: 'center' },
  statusLive: { backgroundColor: kitColors.verifiedFill },
  statusDraft: { backgroundColor: kitColors.optionalFill },
  statusText: { fontSize: kit.tagSize, fontWeight: horizonLayout.workerProfileScreenStyle.statusTextFontWeight },
  statusLiveText: { color: kitColors.verifiedText },
  statusDraftText: { color: kitColors.optional },
  emptyNote: { color: horizonColors.muted, fontSize: kit.slotBodySize, lineHeight: kit.slotBodyLineHeight },
  body: { color: horizonColors.text, fontSize: support.quoteScopeSize, lineHeight: support.quoteScopeLineHeight },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: support.skillChipGap },
  skillChip: { minHeight: support.skillChipHeight, paddingHorizontal: support.skillChipPaddingHorizontal, borderRadius: support.skillChipRadius, backgroundColor: supportColors.skillChipFill, justifyContent: 'center' },
  skillText: { color: supportColors.skillChipText, fontSize: support.skillChipSize, fontWeight: support.fieldLabelWeight },
  empty: { alignItems: 'center', paddingTop: card.emptyPaddingTop, paddingHorizontal: card.emptyPaddingHorizontal, gap: card.emptyGap },
  emptyTitle: { color: horizonColors.text, fontSize: card.emptyTitleSize, fontWeight: card.emptyTitleWeight, textAlign: 'center' },
  emptyBody: { color: horizonColors.muted, fontSize: card.emptyBodySize, lineHeight: card.emptyBodyLineHeight, textAlign: 'center' },
  stats: { flexDirection: 'row', alignItems: 'center', paddingVertical: support.workerStatsPaddingVertical, borderRadius: support.workerStatsRadius, backgroundColor: supportColors.cardFill, marginBottom: support.sectionGap },
  stat: { flex: 1, alignItems: 'center', gap: support.workerStatGap },
  statValueRow: { flexDirection: 'row', alignItems: 'center', gap: support.workerStatInlineGap },
  statValue: { color: horizonColors.text, fontSize: support.workerStatValueSize, fontWeight: support.workerStatValueWeight, lineHeight: support.workerStatValueLineHeight, fontVariant: ['tabular-nums'] },
  statLabel: { color: supportColors.sectionTitle, fontSize: support.workerStatLabelSize },
  statDivider: { width: support.separatorHeight, alignSelf: 'stretch', backgroundColor: supportColors.separator },
  strengthPanel: { gap: support.strengthListGap, padding: support.strengthPanelPadding, borderRadius: support.workerStatsRadius, backgroundColor: supportColors.cardFill },
  strengthRow: { gap: support.strengthRowGap },
  strengthHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: support.rowGap },
  strengthLabel: { flex: 1, minWidth: 0, color: horizonColors.text, fontSize: support.strengthLabelSize, fontWeight: support.strengthLabelWeight },
  strengthCount: { color: supportColors.sectionTitle, fontSize: support.strengthCountSize, fontVariant: ['tabular-nums'] },
  strengthTrack: { flexDirection: 'row', height: support.strengthBarHeight, borderRadius: support.strengthBarRadius, backgroundColor: supportColors.strengthTrack, overflow: 'hidden' },
  strengthBar: { borderRadius: support.strengthBarRadius, backgroundColor: supportColors.strengthBar },
  reviews: { gap: support.reviewListGap },
  review: { gap: support.reviewGap, padding: support.strengthPanelPadding, borderRadius: support.workerStatsRadius, backgroundColor: supportColors.cardFill },
  reviewMeta: { color: supportColors.sectionTitle, fontSize: support.reviewMetaSize },
  reviewText: { color: horizonColors.text, fontSize: support.reviewTextSize, lineHeight: support.reviewTextLineHeight },
  footnote: { color: horizonColors.muted, fontSize: jobs.footnoteSize, lineHeight: jobs.footnoteLineHeight, textAlign: 'center' },
  footnoteLeft: { textAlign: 'left', marginTop: jobs.noticeGap, marginLeft: support.sectionTitleInset },
});
