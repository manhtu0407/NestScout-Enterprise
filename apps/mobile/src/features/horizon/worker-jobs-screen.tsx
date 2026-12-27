import { randomUUID } from 'expo-crypto';
import { useOnboardingTarget } from '@/features/onboarding';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Image, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { counterQuoteScope, decideQuoteScope, fieldText, hasCommercialQuoteTerms, Icon, isFixtureBasis, OrderReference, PressScale, readQuoteScopeProposals, type QuoteScopeProposal, SwipeView } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { formatMoney } from './content';
import { FadeIn } from './earnings-motion';
import { jobArt, type JobArtId } from './job-art';
import { JobPhotoHeader } from './job-photo-header';
import { Presence, useRetained } from './motion-presence';
import { SlideToConfirm } from './slide-to-confirm';
import { serviceIconImage, sidebarIconImageFor } from './sidebar-icon-assets';
import { SlidingChips } from './sliding-chips';
import { ScreenHeader, SupportEmpty } from './support-shell';
import { ActionButton } from './worker-action-button';
import { workerJobStages, workerJobStepActions, workerJobSteps, type WorkerCommand, type WorkerJob, type WorkerJobStage, type WorkerPerform } from './worker-jobs';
import { workflowMessage } from './workflow-messages';
import { ArrivalPanel } from './arrival-panel';
import { JobChangePanel, type JobChangesApi } from './job-change-panel';
import { DepositComingSoon } from './deposit-coming-soon';
import { FinalCheckout } from './final-checkout';
import { MaterialReceipts } from './material-receipts';
import { ScopeProposalForm } from './scope-proposal-form';

const webField = Platform.select({ web: { outlineStyle: 'solid', outlineWidth: 0 } as const, default: undefined });
const metrics = horizonLayout.workerJobs;
const colors = horizonColors.workerJobs;
const card = horizonLayout.requestsScreen;
const cardColors = horizonColors.requestsScreen;
const settlementArt = sidebarIconImageFor('worker-earnings');

type Props = {
  financeEnabled?: boolean;
  initialStage: WorkerJobStage;
  jobs: readonly WorkerJob[];
  perform: WorkerPerform;
  quoteReviewerId?: string;
  jobChanges?: { userId: string; api: JobChangesApi };
  onBack: () => void;
  onAskKael?: (job: WorkerJob) => void;
  sample?: boolean;
};

type FormKind = 'submit' | 'propose' | 'report' | 'pause' | 'release';

type FormState = { jobId: string; kind: FormKind; key: string };

type Actions = {
  busy: boolean;
  refusals: number;
  onAccept: () => void;
  onDecline: () => void;
  onReleaseHold: () => void;
  onAdvance: () => void;
  onResume: () => void;
  onOpen: (kind: FormKind) => void;
  onAskKael?: () => void;
};

type FormProps = { job: WorkerJob; form: FormState; busy: boolean; error: string | null; onCancel: () => void; onRun: (command: WorkerCommand) => void; onInvalid: (message: string) => void };

type CardProps = { financeEnabled?: boolean; job: WorkerJob; actions: Actions; form: FormState | null; busy: boolean; error: string | null; onCancelForm: () => void; onRun: (command: WorkerCommand) => void; onInvalid: (message: string) => void; jobChanges?: { userId: string; api: JobChangesApi } };

const maxText = 4000;

export function WorkerJobsScreen({ initialStage, jobs, perform, quoteReviewerId, jobChanges, financeEnabled, onBack, onAskKael, sample = false }: Props) {
  const stagesTarget = useOnboardingTarget('job-stages');
  const [stage, setStage] = useState(initialStage);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [refusals, setRefusals] = useState(0);
  const running = useRef(false);
  const mounted = useRef(true);
  const retainedNotice = useRetained(notice);
  const current = workerJobStages.find(info => info.stage === stage) ?? workerJobStages[0];
  const visible = jobs.filter(job => job.stage === stage);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const stageAt = workerJobStages.findIndex(info => info.stage === stage);
  const stageStep = (step: number) => {
    const next = workerJobStages[stageAt + step];
    return next ? () => select(next.stage) : undefined;
  };
  const nextStage = stageStep(1);
  const previousStage = stageStep(-1);

  const select = (next: WorkerJobStage) => {
    setStage(next);
    setNotice(null);
    setError(null);
    setForm(null);
  };

  const run = async (id: string, command: WorkerCommand) => {
    if (running.current) return;
    running.current = true;
    setBusyId(id);
    setNotice(null);
    setError(null);
    try {
      const message = await perform(id, command);
      if (!mounted.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setNotice(message);
      setForm(null);
    } catch (failure) {
      if (mounted.current) {
        setError(workflowMessage(failure));
        setRefusals(count => count + 1);
      }
    } finally {
      running.current = false;
      if (mounted.current) setBusyId(null);
    }
  };

  const open = (jobId: string, kind: FormKind) => {
    setError(null);
    setNotice(null);
    setForm({ jobId, kind, key: randomUUID() });
  };

  const actionsFor = (job: WorkerJob): Actions => ({
    busy: busyId !== null,
    refusals,
    onAccept: () => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      void run(job.id, { type: 'accept' });
    },
    onDecline: () => void run(job.id, { type: 'decline' }),
    onReleaseHold: () => void run(job.id, { type: 'releaseHold' }),
    onAdvance: () => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      void run(job.id, { type: 'advance' });
    },
    onResume: () => void run(job.id, { type: 'resume' }),
    onOpen: kind => open(job.id, kind),
    onAskKael: onAskKael ? () => onAskKael(job) : undefined,
  });

  return (
    <SwipeView testID="worker-jobs-pages" style={styles.root} onSwipeLeft={form === null ? nextStage : undefined} onSwipeRight={form === null ? previousStage ?? onBack : undefined}>
      <View style={styles.header}>
        <ScreenHeader title="Công việc" onBack={onBack} />
      </View>
      <View {...stagesTarget} style={styles.chipsBlock}>
        <SlidingChips
          items={workerJobStages.map(info => ({ key: info.stage, label: info.label, count: jobs.filter(job => job.stage === info.stage).length, note: info.note }))}
          selectedKey={stage}
          onSelect={key => { const next = workerJobStages.find(info => info.stage === key); if (next) select(next.stage); }}
        />
      </View>
      <ScrollView style={styles.list} contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Presence visible={notice !== null}>
          <View accessibilityLiveRegion="polite" style={styles.notice}>
            <Icon name="check" size={metrics.noticeIconSize} color={colors.noticeText} strokeWidth={card.toggleStroke} />
            <Text style={styles.noticeText}>{retainedNotice}</Text>
          </View>
        </Presence>
        {error !== null && form === null ? (
          <View accessibilityRole="alert" style={styles.problem}>
            <Text style={styles.problemText}>{error}</Text>
          </View>
        ) : null}
        {stage === 'done' && visible.length > 0 && settlementArt ? (
          <View style={styles.strip}>
            <Image accessibilityIgnoresInvertColors source={settlementArt} style={styles.factArt} />
            <Text style={styles.stripText}>Tiền đã về chưa? Xem ở Rút tiền.</Text>
          </View>
        ) : null}
        {stage === 'offer' && quoteReviewerId ? <QuoteScopeReviews userId={quoteReviewerId} /> : null}
        {visible.length > 0 ? (
          visible.map(job => (
            <JobCard
              key={job.id}
              job={job}
              actions={actionsFor(job)}
              form={form !== null && form.jobId === job.id ? form : null}
              busy={busyId === job.id}
              error={error}
              onCancelForm={() => { setForm(null); setError(null); }}
              onRun={command => void run(job.id, command)}
              onInvalid={setError}
              jobChanges={jobChanges} financeEnabled={financeEnabled}
            />
          ))
        ) : (
          <SupportEmpty art={current?.emptyArt ?? 'invite'} title={current?.emptyTitle ?? ''} body={current?.emptyBody ?? ''} />
        )}
        {stage === 'holding' && visible.length > 0 ? <DepositComingSoon audience="worker" /> : null}
        {sample ? <Text style={styles.footnote}>Dữ liệu mẫu, không gửi đi đâu.</Text> : null}
      </ScrollView>
    </SwipeView>
  );
}

function QuoteScopeReviews({ userId }: { userId: string }) {
  const [proposals, setProposals] = useState<QuoteScopeProposal[]>([]);
  const [counter, setCounter] = useState<{ quoteId: string; amount: string; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const session = useRef<AbortController | null>(null);
  const deciding = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    void readQuoteScopeProposals(userId, controller.signal).then(items => {
      if (!controller.signal.aborted) setProposals(items);
    }).catch(() => {
      if (!controller.signal.aborted) setMessage('Không tải được phạm vi và giá đề xuất. Mở lại mục Công việc để thử lại.');
    });
    return () => controller.abort();
  }, [userId]);

  const decide = async (proposal: QuoteScopeProposal, agreed: boolean | 'counter') => {
    const signal = session.current?.signal;
    if (!signal || signal.aborted || deciding.current) return;
    const amount = Number(counter?.amount);
    const reason = counter?.reason.trim() ?? '';
    if (agreed === 'counter' && (counter?.quoteId !== proposal.quote_id || !Number.isSafeInteger(amount)
      || amount < 10000 || amount > 100000000 || amount === proposal.amount_minor || Array.from(reason).length < 12)) {
      setMessage('Nhập tổng tiền khác và nêu rõ lý do đề xuất.');
      return;
    }
    deciding.current = true;
    setBusy(true);
    setMessage(null);
    try {
      if (agreed === 'counter') await counterQuoteScope(userId, proposal, amount, reason, signal);
      else await decideQuoteScope(userId, proposal, agreed, signal);
      if (signal.aborted) return;
      setProposals(current => current.filter(item => item.quote_id !== proposal.quote_id));
      setCounter(null);
      setMessage(agreed === 'counter' ? 'Đã gửi giá đề xuất lại để Kael xem xét.' : agreed ? 'Đã ghi nhận phạm vi và giá đề xuất.' : 'Đã từ chối phạm vi và giá.');
    } catch (failure) {
      if (!signal.aborted) setMessage(workflowMessage(failure));
    } finally {
      deciding.current = false;
      if (!signal.aborted) setBusy(false);
    }
  };

  return <>
    {message ? <Text accessibilityLiveRegion="polite" style={styles.noticeText}>{message}</Text> : null}
    {proposals.map(proposal => (
      <View key={proposal.quote_id} style={[styles.card, styles.body]}>
        <Text style={styles.cardTitle}>Xác nhận phạm vi và giá</Text>
        <Text style={styles.description}>{proposal.scope}</Text>
        <Text style={styles.cardMeta}>Số lượng {proposal.units}</Text>
        <Text style={styles.cardMeta}>{proposal.exclusions}</Text>
        <Text style={styles.amount}>{formatMoney(proposal.amount_minor, proposal.currency)}</Text>
        <Text style={styles.footnoteInline}>Bước này chỉ xác nhận phạm vi và giá đề xuất.</Text>
        <View style={styles.actions}>
          <ActionButton disabled={busy} label="Đồng ý" accessibilityLabel={`Đồng ý phạm vi và giá: ${proposal.scope}`} onPress={() => void decide(proposal, true)} />
          <ActionButton secondary disabled={busy} label="Từ chối" accessibilityLabel={`Từ chối phạm vi và giá: ${proposal.scope}`} onPress={() => void decide(proposal, false)} />
        </View>
        {proposal.basis === 'kael_evidence' && (counter?.quoteId === proposal.quote_id ? (
          <View style={styles.form}>
            <TextInput placeholderTextColor={colors.placeholder} style={[fieldText.line, styles.field]} editable={!busy} keyboardType="number-pad" accessibilityLabel="Tổng tiền đề xuất lại (VND)" placeholder="Tổng tiền đề xuất lại (VND)" value={counter.amount} onChangeText={amount => setCounter({ ...counter, amount })} />
            <TextInput placeholderTextColor={colors.placeholder} style={[fieldText.area, styles.field, styles.fieldMultiline]} editable={!busy} multiline accessibilityLabel="Lý do đề xuất lại" placeholder="Lý do đề xuất lại" maxLength={500} value={counter.reason} onChangeText={reason => setCounter({ ...counter, reason })} />
            <ActionButton disabled={busy} label="Gửi giá đề xuất lại" accessibilityLabel="Gửi giá đề xuất lại" onPress={() => void decide(proposal, 'counter')} />
            <ActionButton secondary disabled={busy} label="Hủy" accessibilityLabel="Hủy đề xuất lại" onPress={() => setCounter(null)} />
          </View>
        ) : <ActionButton secondary disabled={busy} label="Đề xuất giá khác" accessibilityLabel="Đề xuất giá khác" onPress={() => setCounter({ quoteId: proposal.quote_id, amount: '', reason: '' })} />)}
      </View>
    ))}
  </>;
}

function JobForm({ job, form, busy, error, onCancel, onRun, onInvalid }: FormProps) {
  const [text, setText] = useState('');
  const reportKind = job.step === 2 ? 'customer_absent' : 'delay';
  const send = () => {
    if (form.kind === 'submit') {
      const evidence = text.trim();
      if (!evidence) return onInvalid('Hãy mô tả công việc đã làm, tối đa 4000 ký tự.');
      return onRun({ type: 'submit', evidence, key: form.key });
    }
      const details = text.trim();
      if (!details) return onInvalid('Hãy ghi rõ nội dung cần báo.');
      return onRun({ type: 'report', kind: reportKind, details, key: form.key });
  };
  if (form.kind === 'propose') {
    return <ScopeProposalForm formKey={form.key} currentAmount={job.amountMinor} busy={busy} error={error} onCancel={onCancel} onRun={onRun} onInvalid={onInvalid} />;
  }
  if (form.kind === 'release') {
    return (
      <FadeIn style={styles.form}>
        <Text style={styles.formTitle}>Vì sao bạn rút khỏi việc?</Text>
        <Choice art="busy" disabled={busy} label="Tôi không rảnh nữa" accessibilityLabel={`Rút khỏi việc vì không rảnh ${job.title}`} onPress={() => onRun({ type: 'release', reason: 'unavailable', key: form.key })} />
        <Choice art="visit" disabled={busy} label="Trùng lịch" accessibilityLabel={`Rút khỏi việc vì trùng lịch ${job.title}`} onPress={() => onRun({ type: 'release', reason: 'schedule_conflict', key: form.key })} />
        <Choice art="barrier" disabled={busy} label="Không thể đến nơi" accessibilityLabel={`Rút khỏi việc vì không thể đến ${job.title}`} onPress={() => onRun({ type: 'release', reason: 'cannot_reach', key: form.key })} />
        <Choice art="other" disabled={busy} label="Lý do khác" accessibilityLabel={`Rút khỏi việc vì lý do khác ${job.title}`} onPress={() => onRun({ type: 'release', reason: 'other', key: form.key })} />
        <Text style={styles.footnoteInline}>Khách được báo ngay. Bạn sẽ không được mời lại việc này.</Text>
        {error ? <Text accessibilityRole="alert" style={styles.problemText}>{error}</Text> : null}
        <ActionButton secondary disabled={busy} label="Đóng" accessibilityLabel="Đóng lựa chọn rút khỏi việc" onPress={onCancel} />
      </FadeIn>
    );
  }
  if (form.kind === 'pause') {
    return (
      <FadeIn style={styles.form}>
        <Text style={styles.formTitle}>Vì sao bạn tạm dừng?</Text>
        <Choice art="paused" disabled={busy} label="Gián đoạn thông thường" accessibilityLabel={`Tạm dừng thông thường ${job.title}`} onPress={() => onRun({ type: 'pause', category: 'ordinary_interruption' })} />
        <Choice art="safety" disabled={busy} label="Lo ngại về an toàn" hint="Bạn không thể tự làm tiếp." accessibilityLabel={`Tạm dừng vì an toàn ${job.title}`} onPress={() => onRun({ type: 'pause', category: 'safety_concern' })} />
        {error ? <Text accessibilityRole="alert" style={styles.problemText}>{error}</Text> : null}
        <ActionButton secondary disabled={busy} label="Đóng" accessibilityLabel="Đóng lựa chọn tạm dừng" onPress={onCancel} />
      </FadeIn>
    );
  }
  const title = form.kind === 'submit' ? 'Mô tả công việc đã làm' : reportKind === 'delay' ? 'Báo chậm' : 'Khách không trả lời';
  const label = form.kind === 'submit' ? 'Kết quả công việc' : 'Nội dung báo';
  const hint = form.kind === 'report' ? 'Chỉ là ghi nhận, không tự đổi lịch hẹn.' : null;
  return (
    <FadeIn style={styles.form}>
      <Text style={styles.formTitle}>{title}</Text>
      <TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={colors.placeholder} value={text} onChangeText={setText}
        editable={!busy} multiline maxLength={maxText} style={[fieldText.area, styles.field, styles.fieldMultiline]} />
      {hint ? <Text style={styles.footnoteInline}>{hint}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.problemText}>{error}</Text> : null}
      <View style={styles.actions}>
        <ActionButton secondary disabled={busy} label="Hủy" accessibilityLabel={`Hủy ${title}`} onPress={onCancel} />
        <ActionButton disabled={busy} label={busy ? 'Đang gửi…' : 'Gửi'} accessibilityLabel={`Gửi: ${title}`} onPress={send} />
      </View>
    </FadeIn>
  );
}

function Choice({ art, label, hint, accessibilityLabel, disabled, onPress }: { art: JobArtId; label: string; hint?: string; accessibilityLabel: string; disabled: boolean; onPress: () => void }) {
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityHint={hint} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.choice, disabled && styles.choiceDisabled]}>
      <Image accessibilityIgnoresInvertColors source={jobArt[art]} style={styles.choiceArt} />
      <View style={styles.cardCopy}>
        <Text style={styles.choiceLabel}>{label}</Text>
        {hint ? <Text style={styles.footnoteInline}>{hint}</Text> : null}
      </View>
    </PressScale>
  );
}

function Fact({ art, text }: { art: JobArtId; text: string }) {
  return (
    <View style={styles.fact}>
      <Image accessibilityIgnoresInvertColors source={jobArt[art]} style={styles.factArt} />
      <Text style={styles.factText}>{text}</Text>
    </View>
  );
}

function detailOf({ title, description }: WorkerJob): string {
  const [first = '', ...rest] = description.split('\n');
  return first.trim() === title ? rest.join('\n').trim() : description;
}

function metaOf(job: WorkerJob): string {
  const step = job.step ?? 0;
  switch (job.stage) {
    case 'offer': return job.expiresLabel ?? '';
    case 'holding': return job.expiresLabel ?? 'Đang giữ chỗ';
    case 'assigned': return `Bước ${step + 1}/${workerJobSteps.length} · ${workerJobSteps[step] ?? ''}`;
    case 'active': return job.pause === 'paused' ? 'Đang tạm dừng' : job.pause === 'cleared' ? 'Hỗ trợ đã gỡ dừng an toàn' : job.pause === 'resume' ? 'Chờ khách đồng ý làm tiếp' : job.pause === 'safety' ? 'Đã tạm dừng vì an toàn' : job.stageLabel ?? 'Đang thực hiện';
    case 'review': return job.stageLabel ?? 'Chờ khách duyệt';
    default: return ['Hoàn tất', job.stageLabel].filter(Boolean).join(' · ');
  }
}

type Note = { art: JobArtId; text: string };

function noteOf(job: WorkerJob): Note | null {
  switch (job.stage) {
    case 'offer': return hasCommercialQuoteTerms(job.priceBasis, job.productionPriceVerified) ? null : isFixtureBasis(job.priceBasis ?? '')
      ? { art: 'price', text: 'Lời mời dùng giá thử, chưa thể nhận.' }
      : { art: 'price', text: 'Giá chưa được xác minh, chưa thể nhận.' };
    case 'holding': return { art: 'barrier', text: 'Chưa được giao việc, đừng di chuyển vội.' };
    case 'active': return job.pause === 'safety' ? { art: 'safety', text: 'Chỉ nhân viên hỗ trợ mới gỡ được.' }
      : job.pause === 'paused' || job.pause === 'cleared' ? { art: 'paused', text: 'Cần khách đồng ý mới làm tiếp.' } : null;
    case 'review': return job.correctionNote ? { art: 'revise', text: job.correctionNote } : null;
    default: return null;
  }
}

function JobActions({ job, actions }: { job: WorkerJob; actions: Actions }) {
  const { title } = job;
  const { busy } = actions;
  const advanceLabel = workerJobStepActions[job.step ?? 0] ?? '';
  const delayLabel = job.step === 2 ? 'Báo vắng mặt chính thức' : 'Báo chậm';
  const reportedLabel = job.step === 2 ? 'Đã ghi nhận' : 'Đã báo chậm';
  switch (job.stage) {
    case 'offer':
      return (
        <View style={styles.offerActions}>
          <SlideToConfirm key={actions.refusals} label="Trượt để đồng ý nhận" accessibilityLabel={`Nhận việc ${title}` } disabled={busy || !hasCommercialQuoteTerms(job.priceBasis, job.productionPriceVerified)} onConfirm={actions.onAccept} />
          <ActionButton secondary disabled={busy} label="Từ chối" accessibilityLabel={`Từ chối ${title}`} onPress={actions.onDecline} />
        </View>
      );
    case 'holding':
      return (
        <View style={styles.actions}>
          <ActionButton secondary disabled={busy} label="Hủy giữ chỗ" accessibilityLabel={`Hủy giữ chỗ ${title}`} onPress={actions.onReleaseHold} />
        </View>
      );
    case 'assigned':
      return (
        <View style={styles.offerActions}>
          <ActionButton disabled={busy} label={advanceLabel} accessibilityLabel={`${advanceLabel}, ${title}`} onPress={actions.onAdvance} />
          <View style={styles.actions}>
            <ActionButton secondary disabled={busy || job.delayReported === true} label={job.delayReported ? reportedLabel : delayLabel} accessibilityLabel={`${delayLabel} ${title}`} onPress={() => actions.onOpen('report')} />
            {(job.step ?? 0) < 2 ? <ActionButton secondary disabled={busy} label="Rút khỏi việc" accessibilityLabel={`Rút khỏi việc ${title}`} onPress={() => actions.onOpen('release')} /> : null}
          </View>
          {job.canPropose === true ? <ActionButton secondary disabled={busy} label="Báo giá công và vật tư" accessibilityLabel={`Báo giá công và vật tư ${title}`} onPress={() => actions.onOpen('propose')} /> : null}
        </View>
      );
    case 'active':
      if (job.pause === 'paused' || job.pause === 'cleared') {
        return (
          <View style={styles.actions}>
            <ActionButton disabled={busy} label="Xin làm tiếp" accessibilityLabel={`Xin làm tiếp ${title}`} onPress={actions.onResume} />
            {job.canRelease === true ? <ActionButton secondary disabled={busy} label="Rút khỏi việc" accessibilityLabel={`Rút khỏi việc ${title}`} onPress={() => actions.onOpen('release')} /> : null}
          </View>
        );
      }
      if (job.pause === 'resume' || job.pause === 'safety') {
        const label = job.pause === 'resume' ? 'Chờ khách đồng ý' : 'Không thể làm tiếp';
        return (
          <View style={styles.actions}>
            <ActionButton disabled label={label} accessibilityLabel={`${label} ${title}`} onPress={actions.onResume} />
            {job.canRelease === true ? <ActionButton secondary disabled={busy} label="Rút khỏi việc" accessibilityLabel={`Rút khỏi việc ${title}`} onPress={() => actions.onOpen('release')} /> : null}
          </View>
        );
      }
      return (
        <View style={styles.offerActions}>
          <ActionButton disabled={busy} label="Nộp kết quả" accessibilityLabel={`Nộp kết quả ${title}`} onPress={() => actions.onOpen('submit')} />
          <View style={styles.actions}>
            <ActionButton secondary disabled={busy} label="Tạm dừng" accessibilityLabel={`Tạm dừng ${title}`} onPress={() => actions.onOpen('pause')} />
            {job.canPropose === false ? null : <ActionButton secondary disabled={busy} label="Đổi phạm vi" accessibilityLabel={`Đề xuất đổi phạm vi ${title}`} onPress={() => actions.onOpen('propose')} />}
          </View>
        </View>
      );
    case 'review':
      if (!actions.onAskKael && !job.correctionNote) return null;
      return (
        <View style={styles.actions}>
          {actions.onAskKael ? <ActionButton secondary label="Hỏi Kael" accessibilityLabel={`Hỏi Kael về ${title}`} onPress={actions.onAskKael} /> : null}
          {job.correctionNote ? <ActionButton disabled={busy} label="Nộp lại" accessibilityLabel={`Nộp lại ${title}`} onPress={() => actions.onOpen('submit')} /> : null}
        </View>
      );
    default:
      return null;
  }
}

function JobCard({ job, actions, form, busy, error, onCancelForm, onRun, onInvalid, jobChanges, financeEnabled }: CardProps) {
  const { stage } = job;
  const [checkoutOpened, setCheckoutOpened] = useState(false);
  const step = job.step ?? 0;
  const amount = formatMoney(job.amountMinor, 'VND');
  const deciding = stage === 'offer' || stage === 'holding';
  const onTheWay = stage === 'assigned' || stage === 'active';
  const showPrice = stage !== 'offer' || hasCommercialQuoteTerms(job.priceBasis, job.productionPriceVerified);
  const photos = deciding || stage === 'assigned' ? job.photos ?? [] : [];
  const note = noteOf(job);
  const meta = metaOf(job);
  const detail = detailOf(job);
  return (
    <View style={styles.card}>
      {photos.length > 0 ? <JobPhotoHeader photos={photos} title={job.title} /> : null}
      <View style={styles.body}>
        <View style={styles.cardTop}>
          <Image accessibilityIgnoresInvertColors source={serviceIconImage(job.service)} style={styles.serviceArt} />
          <View style={styles.cardCopy}>
            <Text numberOfLines={2} style={styles.cardTitle}>{job.title}</Text>
            <Text style={styles.cardMeta}>{meta}</Text>
          </View>
          {deciding ? null : <Text accessibilityLabel={`Giá khách đã chấp nhận ${amount}`} style={styles.headAmount}>{amount}</Text>}
          {stage === 'offer' && photos.length === 0 && job.photoCount > 0 ? (
            <View style={styles.chipTag}>
              <Text style={styles.chipTagText}>{`${job.photoCount} ảnh`}</Text>
            </View>
          ) : null}
        </View>
        {stage === 'assigned' ? (
          <View accessibilityRole="progressbar" accessibilityLabel={meta} style={styles.segments}>
            {workerJobSteps.map((label, index) => (
              <View key={label} style={[styles.segment, index <= step && styles.segmentDone]} />
            ))}
          </View>
        ) : null}
        {stage === 'offer' && detail ? <Text numberOfLines={3} style={styles.description}>{detail}</Text> : null}
        {job.photoNote && (deciding || onTheWay) ? (
          <View style={styles.seen}>
            <Text style={styles.seenLabel}>Kael thấy trong ảnh</Text>
            <Text style={styles.description}>{job.photoNote}</Text>
          </View>
        ) : null}
        {onTheWay || stage === 'offer' || job.preferredVisitLabel ? (
          <View style={styles.facts}>
            {job.preferredVisitLabel ? <Fact art="visit" text={`${job.preferredVisitLabel} (chưa chốt)`} /> : null}
            {stage === 'offer' ? <Fact art="locked" text="Địa chỉ hiện sau khi nhận việc" /> : null}
            {onTheWay ? <Fact art="address" text={job.address} /> : null}
            {onTheWay ? <Fact art="customer" text={job.clientName} /> : null}
          </View>
        ) : null}
        {deciding ? (
          <View style={styles.priceRow}>
            <Image accessibilityIgnoresInvertColors source={jobArt.price} style={styles.priceArt} />
            {showPrice ? <>
              <Text accessibilityLabel={`Giá khách đã chấp nhận ${amount}`} style={styles.amount}>{amount}</Text>
              <Text style={styles.amountLabel}>Khách đã đồng ý</Text>
            </> : <Text style={styles.amountLabel}>Giá chưa xác minh</Text>}
          </View>
        ) : null}
        {jobChanges && ((stage === 'assigned' && step === 2) || stage === 'active' || stage === 'review' || stage === 'done') ? (
          <ArrivalPanel key={jobChanges.userId + job.id} jobId={job.id} userId={jobChanges.userId} worker waiting={stage === 'assigned'} />
        ) : null}
        {onTheWay && jobChanges ? <JobChangePanel jobId={job.id} userId={jobChanges.userId} counterpart="customer" api={jobChanges.api} /> : null}
        {job.proposedMinor === undefined ? null : <Text accessibilityLiveRegion="polite" style={styles.footnoteInline}>{`Đã gửi báo giá ${formatMoney(job.proposedMinor, 'VND')}. Đang chờ khách đồng ý.`}</Text>}
        {job.materials ? <MaterialReceipts key={job.materials.changeId} title={job.title} changeId={job.materials.changeId} materials={job.materials.lines} closed={checkoutOpened} busy={busy} onRun={onRun} onInvalid={onInvalid} /> : null}
        {financeEnabled && stage === 'done' && jobChanges ? <FinalCheckout key={jobChanges.userId + job.id} userId={jobChanges.userId} jobId={job.id} audience="worker" onOpened={setCheckoutOpened} /> : null}
        {note ? (
          <View accessible accessibilityLabel={stage === 'review' ? `Khách yêu cầu chỉnh sửa: ${note.text}` : note.text} style={styles.strip}>
            <Image accessibilityIgnoresInvertColors source={jobArt[note.art]} style={styles.factArt} />
            <Text style={styles.stripText}>{note.text}</Text>
          </View>
        ) : null}
        {form ? <JobForm key={form.key} job={job} form={form} busy={busy} error={error} onCancel={onCancelForm} onRun={onRun} onInvalid={onInvalid} /> : <JobActions job={job} actions={actions} />}
        {job.orderReference ? <OrderReference compact key={job.orderReference} reference={job.orderReference} language="vi" /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { paddingHorizontal: card.paddingHorizontal },
  chipsBlock: { marginTop: metrics.chipsMarginTop },
  list: { flex: 1 },
  listContent: { gap: card.listGap, paddingHorizontal: card.paddingHorizontal, paddingTop: card.listPaddingTop, paddingBottom: card.listPaddingBottom },
  notice: { flexDirection: 'row', alignItems: 'center', gap: metrics.noticeGap, padding: metrics.noticePadding, borderRadius: metrics.noticeRadius, backgroundColor: colors.noticeFill },
  noticeText: { flex: 1, minWidth: 0, color: colors.noticeText, fontSize: metrics.noticeSize, lineHeight: metrics.noticeLineHeight, fontWeight: card.stepCaptionWeight },
  card: { overflow: 'hidden', borderRadius: card.cardRadius, backgroundColor: cardColors.cardFill },
  body: { padding: card.cardPadding, gap: card.cardGap },
  serviceArt: { width: card.tileSize, height: card.tileSize },
  headAmount: { color: horizonColors.text, fontSize: metrics.headAmountSize, fontWeight: metrics.amountWeight, fontVariant: ['tabular-nums'] },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: metrics.priceGap },
  priceArt: { width: metrics.priceArtSize, height: metrics.priceArtSize },
  strip: { flexDirection: 'row', alignItems: 'center', gap: metrics.factGap, padding: metrics.noticePadding, borderRadius: metrics.noticeRadius, backgroundColor: colors.waitingFill },
  stripText: { flex: 1, minWidth: 0, color: colors.waitingText, fontSize: metrics.noticeSize, lineHeight: metrics.noticeLineHeight },
  choice: { minHeight: metrics.choiceHeight, flexDirection: 'row', alignItems: 'center', gap: metrics.choiceGap, paddingHorizontal: metrics.choicePadding, paddingVertical: metrics.factsGap, borderRadius: metrics.choiceRadius, backgroundColor: cardColors.actionSecondaryFill },
  choiceDisabled: { opacity: metrics.disabledOpacity },
  choiceArt: { width: metrics.choiceArtSize, height: metrics.choiceArtSize },
  choiceLabel: { color: horizonColors.text, fontSize: metrics.choiceSize, fontWeight: metrics.choiceWeight },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: card.cardGap },
  cardCopy: { flex: 1, minWidth: 0 },
  cardTitle: { color: horizonColors.text, fontSize: card.cardTitleSize, fontWeight: card.cardTitleWeight },
  cardMeta: { color: horizonColors.muted, fontSize: card.metaSize, marginTop: card.metaGap },
  chipTag: { alignSelf: 'flex-start', height: card.chipHeight, paddingHorizontal: card.chipPaddingHorizontal, borderRadius: card.chipRadius, backgroundColor: cardColors.chipFill, justifyContent: 'center' },
  chipTagText: { color: cardColors.chipText, fontSize: card.chipFontSize, fontWeight: card.chipFontWeight },
  description: { color: horizonColors.text, fontSize: metrics.descriptionSize, lineHeight: metrics.descriptionLineHeight },
  seen: { gap: metrics.seenGap },
  seenLabel: { color: cardColors.infoLabel, fontSize: metrics.seenLabelSize, fontWeight: card.stepCaptionWeight },
  amountLabel: { color: cardColors.infoLabel, fontSize: metrics.amountLabelSize, fontWeight: card.stepCaptionWeight },
  amount: { color: horizonColors.text, fontSize: metrics.amountSize, fontWeight: metrics.amountWeight, letterSpacing: metrics.amountTracking, fontVariant: ['tabular-nums'] },
  facts: { gap: metrics.factsGap },
  fact: { flexDirection: 'row', alignItems: 'center', gap: metrics.factGap },
  factArt: { width: metrics.factArtSize, height: metrics.factArtSize },
  factText: { flex: 1, minWidth: 0, color: horizonColors.muted, fontSize: metrics.factSize, lineHeight: metrics.factLineHeight },
  segments: { flexDirection: 'row', gap: card.stepSegmentGap },
  segment: { flex: 1, height: card.stepSegmentHeight, borderRadius: card.stepSegmentRadius, backgroundColor: cardColors.stepTrack },
  segmentDone: { backgroundColor: cardColors.stepFill },
  problem: { padding: metrics.noticePadding, borderRadius: metrics.noticeRadius, backgroundColor: colors.waitingFill },
  problemText: { color: colors.waitingText, fontSize: metrics.noticeSize, lineHeight: metrics.noticeLineHeight },
  form: { gap: metrics.composerGap },
  formTitle: { color: horizonColors.text, fontSize: card.statusSize, fontWeight: card.statusWeight },
  field: { ...webField, minHeight: metrics.fieldHeight, paddingHorizontal: metrics.fieldPaddingHorizontal, borderRadius: metrics.fieldRadius, backgroundColor: colors.fieldFill, color: colors.fieldText, fontSize: metrics.fieldFontSize },
  fieldMultiline: { minHeight: metrics.fieldMultilineHeight },
  footnoteInline: { color: horizonColors.muted, fontSize: metrics.footnoteSize, lineHeight: metrics.footnoteLineHeight },
  actions: { flexDirection: 'row', gap: card.actionGap },
  offerActions: { gap: card.actionGap },
  footnote: { color: horizonColors.muted, fontSize: metrics.footnoteSize, lineHeight: metrics.footnoteLineHeight, textAlign: 'center' },
});
