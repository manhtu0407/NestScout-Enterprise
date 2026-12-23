import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { appealConductEvent, conductAppealLimit, fieldText, PressScale, readWorkerConduct, RuleArt, RuleMeter, SmallPill, type ConductEvent, type ConductState, type WorkerConductRecord } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { FadeIn } from './earnings-motion';
import { formatVisit } from './preferred-visit-picker';
import { SupportCard, SupportRow, SupportSection, supportStyles } from './support-shell';
import { workflowMessage } from './workflow-messages';

const metrics = horizonLayout.designKit;
const colors = horizonColors.designKit;
const rows = horizonLayout.supportScreens;

const reviewPoints = 5;
const pausePoints = 3;

const kindLabels: Readonly<Record<string, string>> = {
  late_withdrawal: 'Rút việc sát giờ',
  no_show: 'Không tới hẹn',
};

const stateLabels: Readonly<Record<ConductState, string>> = {
  active: '',
  appealed: 'Đang chờ NestScout xem khiếu nại',
  voided: 'Đã xóa điểm',
  kept: 'NestScout giữ nguyên điểm',
};

const kindLabel = (event: ConductEvent) => kindLabels[event.kind] ?? 'Vi phạm khi nhận việc';

function eventDetail(event: ConductEvent): string {
  return [`${event.title} · ${formatVisit(event.occurredAt)}`, stateLabels[event.state], event.decisionNote ?? ''].filter(Boolean).join('\n');
}

export function WorkerConduct({ userId }: { userId: string }) {
  const [conduct, setConduct] = useState<WorkerConductRecord | null>(null);
  const [failed, setFailed] = useState(false);
  const [reads, setReads] = useState(0);
  const [appealing, setAppealing] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    readWorkerConduct(userId, controller.signal).then(next => {
      if (controller.signal.aborted) return;
      setConduct(next);
      setFailed(false);
    }, () => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [reads, userId]);

  const reload = () => setReads(count => count + 1);

  const appeal = async (event: ConductEvent) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await appealConductEvent(userId, event.id, note, new AbortController().signal);
      setAppealing(null);
      setNote('');
      reload();
    } catch (failure) {
      setError(workflowMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  if (failed && conduct === null) {
    return <SupportSection title="Điểm vi phạm">
      <SupportCard><SupportRow leading={<RuleArt id="retry" />} title="Chưa tải được điểm vi phạm" detail="Bấm để thử lại." onPress={reload} /></SupportCard>
    </SupportSection>;
  }
  if (conduct === null) return null;
  const { points, events, pausedUntil } = conduct;
  const tone = pausedUntil !== null ? 'bad' : points > 0 ? 'warn' : 'good';
  const close = () => { setAppealing(null); setNote(''); setError(null); };
  return <SupportSection title="Điểm vi phạm">
    <SupportCard>
      <View style={styles.summary}>
        <View style={styles.head}>
          <RuleArt id={pausedUntil !== null ? 'conduct-paused' : points > 0 ? 'conduct-warn' : 'conduct-clear'} />
          <View style={styles.copy}>
            <Text style={styles.title}>{`${points} điểm trong 30 ngày`}</Text>
            <Text style={[styles.detail, pausedUntil !== null && styles.alert]}>{pausedUntil !== null ? `Tạm dừng nhận việc mới đến ${formatVisit(pausedUntil)}.`
              : points === 0 ? 'Bạn đang giữ hẹn rất tốt.' : `Còn ${Math.max(1, pausePoints - points)} điểm nữa sẽ tạm dừng nhận việc mới.`}</Text>
            {pausedUntil !== null ? <Text style={styles.detail}>Việc đang nhận vẫn làm bình thường.</Text> : null}
          </View>
        </View>
        <RuleMeter tone={tone} fills={Array.from({ length: reviewPoints }, (_, index) => (index < points ? 1 : 0))}
          marks={[{ span: pausePoints, label: '3 điểm: dừng 7 ngày', reached: points >= pausePoints }, { span: reviewPoints - pausePoints, label: '5 điểm: xét lại', reached: points >= reviewPoints }]} />
        <Text style={styles.detail}>Rút việc trong 2 giờ trước hẹn hoặc sau khi bấm Đang đến: 1 điểm. Không tới hẹn: 2 điểm.</Text>
      </View>
      {events.map(event => <View key={event.id}>
        <SupportRow leading={<RuleArt id={event.kind === 'no_show' ? 'no-show' : 'late-withdrawal'} />} title={kindLabel(event)} detail={`${event.points}\u00a0điểm · ${eventDetail(event)}`}
          trailing={event.state !== 'active' || event.points === 0 || appealing === event.id ? undefined
            : <SmallPill label="Khiếu nại" accessibilityLabel={`Khiếu nại điểm ${kindLabel(event).toLowerCase()} của ${event.title}`} disabled={busy} onPress={() => { setAppealing(event.id); setNote(''); setError(null); }} />} />
        {appealing === event.id && event.state === 'active' ? <FadeIn style={styles.form}>
          <TextInput accessibilityLabel="Lý do khiếu nại điểm" value={note} onChangeText={setNote} multiline maxLength={conductAppealLimit} editable={!busy}
            placeholder="Chuyện gì đã xảy ra?" placeholderTextColor={colors.faint} style={[fieldText.area, styles.input]} />
          {error !== null ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          <View style={styles.pair}>
            <PressScale accessibilityRole="button" accessibilityLabel="Chưa khiếu nại điểm" accessibilityState={{ disabled: busy }} disabled={busy} onPress={close} wrapperStyle={styles.half} style={supportStyles.secondary}>
              <Text style={supportStyles.secondaryLabel}>Quay lại</Text>
            </PressScale>
            <PressScale accessibilityRole="button" accessibilityLabel="Gửi khiếu nại điểm" accessibilityState={{ busy, disabled: busy || note.trim() === '' }} disabled={busy || note.trim() === ''}
              onPress={() => { void appeal(event); }} wrapperStyle={styles.half} style={[supportStyles.primary, (busy || note.trim() === '') && styles.disabled]}>
              <Text style={supportStyles.primaryLabel}>{busy ? 'Đang gửi…' : 'Gửi khiếu nại'}</Text>
            </PressScale>
          </View>
        </FadeIn> : null}
      </View>)}
    </SupportCard>
  </SupportSection>;
}

const styles = StyleSheet.create({
  summary: { gap: rows.workerCardGap, padding: rows.rowPaddingHorizontal },
  head: { flexDirection: 'row', alignItems: 'center', gap: rows.rowGap },
  copy: { flex: 1, minWidth: 0, gap: rows.rowDetailGap },
  title: { color: horizonColors.text, fontSize: rows.workerNameSize, fontWeight: rows.workerNameWeight },
  detail: { color: horizonColors.muted, fontSize: rows.rowDetailSize, lineHeight: rows.rowDetailLineHeight },
  alert: { color: colors.dangerFg },
  form: { gap: rows.buttonGap, paddingHorizontal: rows.rowPaddingHorizontal, paddingBottom: rows.rowPaddingHorizontal },
  pair: { flexDirection: 'row', gap: rows.buttonGap },
  half: { flex: 1 },
  input: { minHeight: rows.feedbackMinHeight, borderRadius: metrics.smallRadius, borderWidth: metrics.hair, borderColor: colors.border, backgroundColor: colors.surface, color: colors.text, paddingHorizontal: rows.fieldPaddingHorizontal, fontSize: metrics.bodySize },
  disabled: { opacity: metrics.lockedOpacity },
  error: { color: colors.dangerFg, fontSize: metrics.captionSize },
});
