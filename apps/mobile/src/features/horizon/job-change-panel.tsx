import { useCallback, useEffect, useState } from 'react';
import { Image, StyleSheet, Text, TextInput, View } from 'react-native';

import { DateCalendar, fieldText, PressScale, WorkflowError, type JobChange, type JobChangeKind } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { FadeIn } from './earnings-motion';
import { requestStateImages } from './sidebar-icon-assets';
import { supportStyles } from './support-shell';
import { TimePicker } from './time-picker';
import { combineDateAndTime } from './time-slots';

const metrics = horizonLayout.jobChange;
const requestMetrics = horizonLayout.requestsScreen;
const requestColors = horizonColors.requestsScreen;
const webInputStyle = { outlineStyle: 'solid', outlineWidth: 0 } as const;

export type JobChangesApi = {
  read: (jobId: string) => Promise<JobChange[]>;
  request: (jobId: string, kind: JobChangeKind, proposedFor: string | null, reason: string | null) => Promise<string>;
  decide: (changeId: string, decision: 'agreed' | 'declined' | 'withdrawn') => Promise<void>;
};

type Counterpart = 'worker' | 'customer';
type Props = { jobId: string; userId: string; counterpart: Counterpart; api: JobChangesApi; started?: boolean; now?: () => Date };

const kindLabels: Record<JobChangeKind, string> = { cancel: 'hủy việc', reschedule: 'đổi lịch' };
const counterpartLabels: Record<Counterpart, string> = { worker: 'Thợ', customer: 'Khách' };
const weekdays = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'] as const;
const startedNotes: Record<Counterpart, string> = {
  worker: 'Thợ đã bắt đầu làm nên không đổi lịch hay hủy bằng đề nghị được nữa. Cần dừng thì nói với thợ để thợ tạm dừng. Khi thợ nộp kết quả, bạn duyệt, yêu cầu sửa hoặc khiếu nại.',
  customer: 'Việc đã bắt đầu nên không đổi lịch hay hủy bằng đề nghị được nữa. Cần dừng thì bấm Tạm dừng. Làm xong thì nộp kết quả để khách duyệt.',
};
const refused: Record<JobChangeKind, string> = {
  reschedule: 'Chưa đổi được: việc vừa thay đổi hoặc thợ đã đến nơi. Trạng thái mới nhất đã được tải lại; nếu hôm nay không làm được thì đề nghị hủy việc.',
  cancel: 'Chưa hủy được: việc vừa thay đổi hoặc đã bắt đầu. Trạng thái mới nhất đã được tải lại.',
};
const clash = 'Giờ này trùng với việc khác của thợ. Chọn giờ khác nhé.';
const maxReason = 500;

const pad = (value: number) => String(value).padStart(2, '0');

function headline(change: JobChange, mine: boolean, other: string): string {
  const kind = kindLabels[change.kind];
  switch (change.status) {
    case 'pending': return mine ? `Bạn đã đề nghị ${kind}` : `${other} muốn ${kind}`;
    case 'agreed': return `Hai bên đã đồng ý ${kind}`;
    case 'declined': return mine ? `${other} đã từ chối ${kind}` : `Bạn đã từ chối ${kind}`;
    case 'withdrawn': return mine ? `Bạn đã rút đề nghị ${kind}` : `${other} đã rút đề nghị ${kind}`;
  }
}

function ChangeArt({ change }: { change: JobChange }) {
  if (change.kind === 'cancel' || change.proposedFor === null) return <Image accessibilityIgnoresInvertColors source={requestStateImages.cancelled} style={styles.art} />;
  const date = new Date(change.proposedFor);
  return <View accessible={false} importantForAccessibility="no-hide-descendants" aria-hidden style={[styles.leaf, change.status !== 'pending' && change.status !== 'agreed' && styles.faded]}>
    <Text style={styles.leafMonth}>{`Thg ${date.getMonth() + 1}`}</Text>
    <Text style={styles.leafDay}>{date.getDate()}</Text>
  </View>;
}

function When({ iso }: { iso: string }) {
  const date = new Date(iso);
  return <Text style={styles.when}>{`${pad(date.getHours())}:${pad(date.getMinutes())} · ${weekdays[date.getDay()]}, ${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`}</Text>;
}

export function JobChangePanel({ jobId, userId, counterpart, api, started = false, now = () => new Date() }: Props) {
  const [changes, setChanges] = useState<JobChange[] | null>(null);
  const [composing, setComposing] = useState<JobChangeKind | null>(null);
  const [reason, setReason] = useState('');
  const [day, setDay] = useState<Date | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api.read(jobId).then(next => { setChanges(next); setError(null); }, () => setError('Chưa tải được đề nghị. Thử lại nhé.'));
  }, [api, jobId]);

  useEffect(() => { load(); }, [load]);

  const run = async (kind: JobChangeKind, action: () => Promise<void>, failure: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
      setComposing(null);
      setReason('');
      setDay(null);
      setTime(null);
      load();
    } catch (thrown) {
      const why = thrown instanceof WorkflowError ? thrown.failure : 'unknown';
      const moved = why === 'rejected' || why === 'stale';
      if (moved) await api.read(jobId).then(setChanges, () => undefined);
      setError(moved ? refused[kind] : why === 'capacity' ? clash : failure);
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    if (composing === null) return;
    const when = day !== null && time !== null ? combineDateAndTime(day, time) : null;
    const proposedFor = composing === 'reschedule' && when !== null && when.getTime() > now().getTime() ? when.toISOString() : null;
    if (composing === 'reschedule' && proposedFor === null) {
      setError('Chọn ngày và giờ mới ở tương lai.');
      return;
    }
    const kind = composing;
    void run(kind, async () => { await api.request(jobId, kind, proposedFor, reason.trim() || null); }, 'Chưa gửi được. Kiểm tra kết nối rồi thử lại.');
  };

  if (changes === null && error === null) return null;
  if (changes === null) return <View style={styles.panel}>
    <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>
    <PressScale accessibilityRole="button" accessibilityLabel="Tải lại đề nghị" onPress={load} style={styles.action}>
      <Text style={styles.actionLabel}>Thử lại</Text>
    </PressScale>
  </View>;
  const latest = changes[0] ?? null;
  const pending = latest !== null && latest.status === 'pending' ? latest : null;
  const mine = latest?.requestedBy === userId;
  const other = counterpartLabels[counterpart];
  const compose = (kind: JobChangeKind) => { setComposing(kind); setError(null); };
  const answer = (change: JobChange, decision: 'agreed' | 'declined') => void run(change.kind, () => api.decide(change.id, decision), 'Chưa trả lời được đề nghị. Kiểm tra kết nối rồi thử lại.');

  return (
    <View style={styles.panel}>
      {composing !== null && pending === null ? (
        <FadeIn key={composing} style={styles.form}>
          <View style={styles.copy}>
            <Text accessibilityRole="header" style={styles.title}>{`Đề nghị ${kindLabels[composing]}`}</Text>
            <Text style={styles.note}>{`${other} sẽ nhận được đề nghị và trả lời bạn.`}</Text>
          </View>
          {composing === 'reschedule' ? (
            <View style={styles.form}>
              <DateCalendar value={day} onChange={setDay} today={now()} label="Chọn ngày mới" />
              <TimePicker label="Giờ mới" value={time} onChange={setTime} minuteStep={30} />
            </View>
          ) : null}
          <View style={styles.box}>
            <TextInput accessibilityLabel="Lý do" placeholder="Lý do (không bắt buộc)" placeholderTextColor={horizonColors.muted} value={reason} onChangeText={setReason} maxLength={maxReason} multiline style={[fieldText.area, styles.input, webInputStyle]} />
          </View>
          <View style={styles.row}>
            <PressScale accessibilityRole="button" accessibilityLabel="Hủy soạn đề nghị" onPress={() => { setComposing(null); setError(null); }} wrapperStyle={styles.half} style={styles.action}>
              <Text style={styles.actionLabel}>Đóng</Text>
            </PressScale>
            <PressScale accessibilityRole="button" accessibilityLabel="Gửi đề nghị" accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={submit} wrapperStyle={styles.half} style={[supportStyles.primary, styles.primaryAction, busy && styles.busy]}>
              <Text style={supportStyles.primaryLabel}>{busy ? 'Đang gửi…' : 'Gửi đề nghị'}</Text>
            </PressScale>
          </View>
        </FadeIn>
      ) : <>
        {latest !== null ? (
          <FadeIn key={`${latest.id}-${latest.status}`} style={styles.latest}>
            <View accessibilityLiveRegion="polite" style={styles.summary}>
              <ChangeArt change={latest} />
              <View style={styles.copy}>
                <Text accessibilityRole="header" style={styles.title}>{headline(latest, mine, other)}</Text>
                {latest.kind === 'reschedule' && latest.proposedFor ? <When iso={latest.proposedFor} /> : null}
                {pending !== null && mine ? <Text style={styles.note}>{`Đang chờ ${other.toLocaleLowerCase('vi')} trả lời.`}</Text> : null}
              </View>
            </View>
            {latest.reason ? <View style={styles.reason}>
              <Text style={styles.reasonLabel}>Lý do</Text>
              <Text style={styles.reasonText}>{latest.reason}</Text>
            </View> : null}
            {latest.status === 'agreed' && latest.kind === 'reschedule' ? <Text style={styles.note}>Lịch hẹn đã đổi sang giờ này.</Text> : null}
          </FadeIn>
        ) : started ? null : <Text accessibilityRole="header" style={styles.title}>Cần đổi lịch hoặc hủy việc?</Text>}
        {started ? <Text style={styles.note}>{startedNotes[counterpart]}</Text> : null}
        {pending === null ? started ? null : (
          <View style={styles.row}>
            <PressScale accessibilityRole="button" accessibilityLabel="Đề nghị đổi lịch" onPress={() => compose('reschedule')} wrapperStyle={styles.half} style={styles.action}>
              <Text style={styles.actionLabel}>Đổi lịch</Text>
            </PressScale>
            <PressScale accessibilityRole="button" accessibilityLabel="Đề nghị hủy việc" onPress={() => compose('cancel')} wrapperStyle={styles.half} style={styles.action}>
              <Text style={styles.actionLabel}>Hủy việc</Text>
            </PressScale>
          </View>
        ) : mine ? (
          <PressScale accessibilityRole="button" accessibilityLabel="Rút lại đề nghị" accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={() => void run(pending.kind, () => api.decide(pending.id, 'withdrawn'), 'Chưa rút lại được đề nghị. Kiểm tra kết nối rồi thử lại.')} style={[styles.action, busy && styles.busy]}>
            <Text style={styles.actionLabel}>Rút lại đề nghị</Text>
          </PressScale>
        ) : <>
          <View style={styles.row}>
            <PressScale accessibilityRole="button" accessibilityLabel="Từ chối đề nghị" accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={() => answer(pending, 'declined')} wrapperStyle={styles.half} style={[styles.action, busy && styles.busy]}>
              <Text style={styles.actionLabel}>Từ chối</Text>
            </PressScale>
            {started ? null : <PressScale accessibilityRole="button" accessibilityLabel="Đồng ý đề nghị" accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={() => answer(pending, 'agreed')} wrapperStyle={styles.half} style={[supportStyles.primary, styles.primaryAction, busy && styles.busy]}>
              <Text style={supportStyles.primaryLabel}>{pending.kind === 'cancel' ? 'Đồng ý hủy' : 'Đồng ý'}</Text>
            </PressScale>}
          </View>
          {started ? null : <Text style={styles.note}>{pending.kind === 'cancel' ? 'Đồng ý thì việc được hủy ngay và không mở lại được.' : 'Đồng ý thì lịch hẹn đổi ngay sang giờ này.'}</Text>}
        </>}
      </>}
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: metrics.gap },
  latest: { gap: metrics.gap },
  form: { gap: metrics.gap },
  summary: { flexDirection: 'row', alignItems: 'center', gap: metrics.gap },
  copy: { flex: 1, minWidth: 0, gap: metrics.copyGap },
  title: { color: horizonColors.text, fontSize: requestMetrics.stateTitleSize, lineHeight: requestMetrics.stateLineHeight, fontWeight: requestMetrics.cardTitleWeight },
  when: { color: horizonColors.text, fontSize: requestMetrics.stateTextSize, lineHeight: requestMetrics.stateTextLineHeight, fontVariant: ['tabular-nums'] },
  note: { color: horizonColors.muted, fontSize: metrics.noteSize, lineHeight: metrics.noteLine },
  art: { width: metrics.leafSize, height: metrics.leafSize },
  leaf: { width: metrics.leafSize, height: metrics.leafSize, borderRadius: metrics.leafRadius, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: requestColors.tileFill },
  leafMonth: { color: requestColors.nextAccent, fontSize: metrics.leafMonthSize, lineHeight: metrics.leafMonthLine, fontWeight: requestMetrics.cardTitleWeight },
  leafDay: { color: horizonColors.text, fontSize: metrics.leafDaySize, lineHeight: metrics.leafDayLine, fontWeight: requestMetrics.cardTitleWeight, fontVariant: ['tabular-nums'] },
  faded: { opacity: requestMetrics.actionLockedOpacity },
  reason: { gap: metrics.copyGap },
  reasonLabel: { color: requestColors.infoLabel, fontSize: metrics.noteSize, lineHeight: metrics.noteLine },
  reasonText: { color: horizonColors.text, fontSize: requestMetrics.stateTextSize, lineHeight: requestMetrics.stateTextLineHeight },
  row: { flexDirection: 'row', gap: metrics.buttonGap },
  half: { flex: 1 },
  box: { borderRadius: metrics.leafRadius, backgroundColor: requestColors.actionSecondaryFill, paddingHorizontal: requestMetrics.cardPadding },
  input: { minHeight: metrics.inputMin, paddingVertical: metrics.gap, color: horizonColors.text, fontSize: requestMetrics.stateTextSize, lineHeight: requestMetrics.stateTextLineHeight },
  action: { height: requestMetrics.actionHeight, paddingHorizontal: requestMetrics.cardPadding, borderRadius: requestMetrics.actionRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: requestColors.actionSecondaryFill },
  primaryAction: { minHeight: requestMetrics.actionHeight, paddingHorizontal: requestMetrics.cardPadding },
  busy: { opacity: requestMetrics.actionLockedOpacity },
  actionLabel: { color: requestColors.actionSecondaryLabel, fontSize: requestMetrics.actionSize, fontWeight: requestMetrics.actionWeight },
  error: { color: horizonColors.supportScreens.danger, fontSize: metrics.noteSize, lineHeight: metrics.noteLine },
});
