import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { authenticatedRequest } from '@/lib/authenticated-rest';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { ActionButton } from './worker-action-button';

const labels: Record<string, string> = {
  met: 'Đã gặp thợ',
  unseen: 'Tôi chưa thấy thợ',
  remind1: 'Nhắc khách',
  remind2: 'Nhắc khách lần cuối',
  unreachable: 'Ghi nhận chưa liên lạc được',
  support: 'Yêu cầu hỗ trợ',
};

const history: Record<string, string> = {
  arrived: 'Thợ đã đến nơi',
  met: 'Khách xác nhận đã gặp thợ',
  unseen: 'Khách chưa thấy thợ',
  remind1: 'Thợ đã nhắc khách',
  remind2: 'Thợ đã nhắc khách lần cuối',
  automatic: 'Hệ thống đã nhắc khách',
  unreachable: 'Thợ chưa liên lạc được với khách',
  support: 'Thợ đã yêu cầu hỗ trợ',
};

type VisitEvent = { kind: string; at: string };
type Visit = { active: boolean; visit: string | null; prior: VisitEvent[]; events: VisitEvent[]; actions: string[] };
type Props = { userId: string; jobId: string; waiting: boolean; worker?: boolean };

export function ArrivalPanel({ userId, jobId, waiting, worker }: Props) {
  const [visit, setVisit] = useState<Visit>();
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const load = useCallback(async (action: string | null, visitId?: string | null) => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const timer = setTimeout(() => controller.abort(), 12000);
    setBusy(true);
    try {
      const response = await authenticatedRequest(userId, 'rpc/job_arrival', {
        method: 'POST', signal: controller.signal, body: JSON.stringify({ p_job: jobId, p_action: action, p_visit: visitId }),
      });
      if (!response.ok) throw new Error('Arrival unavailable');
      const data: Visit = await response.json();
      if (typeof data?.active !== 'boolean' || !Array.isArray(data.prior) || !Array.isArray(data.events) || !Array.isArray(data?.actions)) throw new Error('Invalid arrival');
      if (controller === pending.current) {
        setVisit(data);
        setFailed(false);
      }
    } catch {
      if (controller === pending.current) setFailed(true);
    } finally {
      clearTimeout(timer);
      if (controller === pending.current) {
        pending.current = null;
        setBusy(false);
      }
    }
  }, [userId, jobId]);
  const met = visit?.events.some(event => event.kind === 'met') === true;
  const visible = waiting || expanded;
  useEffect(() => {
    if (!visible) return;
    const first = setTimeout(() => void load(null), 0);
    const refresh = () => { if (AppState.currentState === 'active') void load(null); };
    const timer = waiting ? setInterval(refresh, 10000) : undefined;
    const subscription = AppState.addEventListener('change', refresh);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      subscription.remove();
      pending.current?.abort();
      pending.current = null;
    };
  }, [load, visible, waiting]);

  if (!visible) return <ActionButton secondary accessibilityLabel="Xem lịch sử gặp mặt" label="Xem lịch sử gặp mặt" onPress={() => setExpanded(true)} />;
  const active = waiting && visit?.active === true;
  const waitingReply = active && !failed && visit.events.length > 0 && !met && !visit.events.some(event => event.kind === 'unseen');
  return (
    <View style={styles.card}>
      <Text style={styles.title}>{active ? worker ? 'Bạn đã đến nơi' : 'Thợ đã đến nơi' : 'Lịch sử gặp mặt'}</Text>
      {visit?.prior.map(event => (
        <Text style={styles.note} key={event.at + event.kind}>Lần trước · {new Date(event.at).toLocaleString('vi-VN')} · {history[event.kind]}</Text>
      ))}
      {visit?.events.map(event => (
        <Text style={styles.note} key={event.kind}>{new Date(event.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} · {history[event.kind]}</Text>
      ))}
      {visit && !visit.events.length && !visit.prior.length ? <Text style={styles.note}>Chưa có ghi nhận gặp mặt.</Text> : null}
      {waitingReply ? <Text style={styles.note}>{worker ? 'Đang chờ khách phản hồi. Bạn vẫn có thể bắt đầu làm khi đã gặp khách.' : 'Bạn đã gặp thợ chưa?'}</Text> : null}
      {failed ? <ActionButton secondary disabled={busy} accessibilityLabel="Thử lại" label="Chưa cập nhật được. Thử lại" onPress={() => void load(null)} /> : null}
      {active && !failed ? visit.actions.map(action => labels[action] ? (
        <ActionButton key={action} secondary={action !== 'met'} disabled={busy} accessibilityLabel={labels[action]} label={labels[action]} onPress={() => void load(action, visit?.visit)} />
      ) : null) : null}
    </View>
  );
}

const metrics = horizonLayout.jobChange;
const styles = StyleSheet.create({
  card: { gap: metrics.buttonGap, backgroundColor: horizonColors.requestsScreen.tileFill, borderRadius: metrics.leafRadius, padding: metrics.gap },
  title: { color: horizonColors.text, fontSize: horizonLayout.requestsScreen.stateTitleSize, fontWeight: horizonLayout.requestsScreen.cardTitleWeight },
  note: { color: horizonColors.muted, fontSize: metrics.noteSize, lineHeight: metrics.noteLine },
});
