import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { appealConductEvent, conductAppealLimit, PressScale, readWorkerConduct, RuleArt, type ConductEvent, type ConductState, type WorkerConductRecord } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { formatVisit } from './preferred-visit-picker';
import { SupportCard, SupportRow, SupportSection, supportStyles } from './support-shell';
import { workflowMessage } from './workflow-messages';

const metrics = horizonLayout.designKit;
const colors = horizonColors.designKit;

const kindLabels: Readonly<Record<string, string>> = {
  late_withdrawal: 'Rút khỏi việc sát giờ hẹn',
  no_show: 'Không tới nơi hẹn',
};

const stateLabels: Readonly<Record<ConductState, string>> = {
  active: '',
  appealed: 'Đang chờ NestScout xem khiếu nại',
  voided: 'Đã xóa điểm',
  kept: 'NestScout giữ nguyên điểm',
};

function eventDetail(event: ConductEvent): string {
  return [`${event.points} điểm · ${formatVisit(event.occurredAt)}`, event.title, stateLabels[event.state], event.decisionNote ?? ''].filter(Boolean).join('\n');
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
  const paused = conduct.pausedUntil !== null;
  return <SupportSection title="Điểm vi phạm">
    <SupportCard>
      <SupportRow leading={<RuleArt id={paused ? 'light-paused' : conduct.points > 0 ? 'light-warn' : 'light-clear'} />} danger={paused} title={`${conduct.points} điểm trong 30 ngày`}
        detail={paused ? `Tạm dừng nhận việc mới đến ${formatVisit(conduct.pausedUntil ?? '')}. Việc đang nhận vẫn làm bình thường.`
          : 'Rút việc khi còn dưới 2 giờ hoặc sau khi bấm Đang đến: 1 điểm. Không tới nơi hẹn: 2 điểm. Đủ 3 điểm sẽ tạm dừng nhận việc mới 7 ngày.'} />
      {conduct.events.map(event => <View key={event.id}>
        <SupportRow leading={<RuleArt id={event.kind === 'no_show' ? 'no-show' : 'late-withdrawal'} />} title={kindLabels[event.kind] ?? 'Vi phạm khi nhận việc'} detail={eventDetail(event)} />
        {event.state !== 'active' || event.points === 0 ? null : appealing === event.id ? <View style={styles.form}>
          <TextInput accessibilityLabel="Lý do khiếu nại điểm" value={note} onChangeText={setNote} multiline maxLength={conductAppealLimit} editable={!busy}
            placeholder="Chuyện gì đã xảy ra?" placeholderTextColor={colors.faint} style={styles.input} />
          <PressScale accessibilityRole="button" accessibilityLabel="Gửi khiếu nại điểm" accessibilityState={{ busy, disabled: busy || note.trim() === '' }} disabled={busy || note.trim() === ''}
            onPress={() => { void appeal(event); }} style={[supportStyles.primary, (busy || note.trim() === '') && styles.disabled]}>
            <Text style={supportStyles.primaryLabel}>{busy ? 'Đang gửi…' : 'Gửi khiếu nại'}</Text>
          </PressScale>
          <PressScale accessibilityRole="button" accessibilityLabel="Chưa khiếu nại điểm" accessibilityState={{ disabled: busy }} disabled={busy}
            onPress={() => { setAppealing(null); setNote(''); setError(null); }} style={supportStyles.secondary}>
            <Text style={supportStyles.secondaryLabel}>Quay lại</Text>
          </PressScale>
          {error !== null ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        </View> : <View style={styles.form}>
          <PressScale accessibilityRole="button" accessibilityLabel={`Khiếu nại điểm của ${event.title}`} accessibilityState={{ disabled: busy }} disabled={busy}
            onPress={() => { setAppealing(event.id); setNote(''); setError(null); }} style={supportStyles.secondary}>
            <Text style={supportStyles.secondaryLabel}>Khiếu nại điểm này</Text>
          </PressScale>
        </View>}
      </View>)}
    </SupportCard>
  </SupportSection>;
}

const styles = StyleSheet.create({
  form: { gap: metrics.rowGap, padding: metrics.inputPadding },
  input: { minHeight: metrics.inputMin, borderRadius: metrics.smallRadius, borderWidth: metrics.hair, borderColor: colors.border, backgroundColor: colors.surface, color: colors.text, padding: metrics.inputPadding, fontSize: metrics.bodySize },
  disabled: { opacity: metrics.lockedOpacity },
  error: { color: colors.dangerFg, fontSize: metrics.captionSize },
});
