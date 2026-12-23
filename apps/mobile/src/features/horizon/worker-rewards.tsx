import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { financeRpc, PressScale, RuleArt, RuleMeter } from '@/features/shared';
import { authenticatedFunctionRequest } from '@/lib/authenticated-rest';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { vnd } from './booking-views';
import { PayoutArt } from './payout-art';
import { SupportCard, SupportRow, SupportSection, supportStyles } from './support-shell';

type Progress = { points: string; released: string; claim_available: boolean; orders?: string; cycle?: string };

const milestones = [
  { orders: 5, reward: 100_000, label: '100k' }, { orders: 25, reward: 300_000, label: '300k' },
  { orders: 50, reward: 500_000, label: '500k' }, { orders: 100, reward: 1_000_000, label: '1 triệu' },
] as const;

function MonthlyMilestones({ orders, cycle }: { orders: number; cycle: string }) {
  const next = milestones.find(item => orders < item.orders);
  return <View style={styles.month}>
    <View style={styles.head}>
      <RuleArt id="milestones" />
      <View style={styles.copy}>
        <Text style={styles.title}>{`${orders.toLocaleString('vi-VN')} đơn trong tháng ${cycle.slice(5, 7)}/${cycle.slice(0, 4)}`}</Text>
        <Text style={styles.detail}>{next ? `Còn ${next.orders - orders} đơn nữa để tổng thưởng tháng đạt ${vnd(next.reward)}.` : `Đã đạt mốc cao nhất, tổng thưởng tháng ${vnd(1_000_000)}.`}</Text>
      </View>
    </View>
    <RuleMeter fills={milestones.map((item, index) => {
      const from = milestones[index - 1]?.orders ?? 0;
      return (orders - from) / (item.orders - from);
    })} marks={milestones.map(item => ({ span: 1, label: item.label, note: `${item.orders} đơn`, reached: orders >= item.orders }))} />
    <Text style={styles.detail}>Đơn có tiền công từ 150.000 ₫, tối đa 2 đơn mỗi khách mỗi tháng.</Text>
  </View>;
}

function progress(value: unknown): Progress | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.points !== 'string' || !/^\d+$/u.test(row.points)
    || typeof row.released !== 'string' || !/^\d+$/u.test(row.released)
    || typeof row.claim_available !== 'boolean'
    || (row.orders !== undefined && (typeof row.orders !== 'string' || !/^\d+$/u.test(row.orders)))
    || (row.cycle !== undefined && (typeof row.cycle !== 'string' || !/^\d{4}-\d{2}-01$/u.test(row.cycle)))) return null;
  return row as Progress;
}

export function WorkerRewards({ userId }: { userId: string }) {
  const [current, setCurrent] = useState<Progress | null>(null);
  const [failure, setFailure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const control = new AbortController();
    financeRpc(userId, 'finance_worker_rewards', {}, control.signal).then(value => {
      if (!control.signal.aborted) setCurrent(progress(value));
    }, () => undefined);
    return () => control.abort();
  }, [revision, userId]);

  async function claim() {
    if (!current?.claim_available || busy) return;
    setBusy(true);
    setFailure(false);
    const control = new AbortController();
    const timeout = setTimeout(() => control.abort(), 15_000);
    try {
      const result = await authenticatedFunctionRequest(userId, 'finance', { action: 'reward' }, control.signal, fetch);
      if (!result.ok) setFailure(true);
    } catch {
      setFailure(true);
    } finally {
      clearTimeout(timeout);
      setBusy(false);
      setRevision(value => value + 1);
    }
  }

  if (!current) return null;
  return <SupportSection title="Thưởng theo đơn đã thanh toán">
    <SupportCard>
      {current.orders !== undefined && current.cycle ? <MonthlyMilestones orders={Number(current.orders)} cycle={current.cycle} /> : null}
      <SupportRow leading={<RuleArt id="referral-points" />} title={current.orders === undefined ? 'Điểm đủ điều kiện' : 'Điểm giới thiệu'} detail={Number(current.points).toLocaleString('vi-VN')} />
      <SupportRow leading={<PayoutArt id="cash" />} title="Thưởng đã ghi vào quyết toán" detail={vnd(Number(current.released))} />
      {current.claim_available || failure ? <View style={styles.month}>
        {failure ? <Text accessibilityRole="alert" style={styles.problem}>Chưa xác nhận được khoản thưởng. Xem lại trạng thái trước khi thử lại.</Text> : null}
        {current.claim_available ? <PressScale accessibilityRole="button" accessibilityState={{ busy, disabled: busy }}
          disabled={busy} onPress={() => void claim()} style={supportStyles.primary}>
          <Text style={supportStyles.primaryLabel}>{busy ? 'Đang gửi…' : 'Nhận thưởng'}</Text>
        </PressScale> : null}
      </View> : null}
    </SupportCard>
  </SupportSection>;
}

const metrics = horizonLayout.supportScreens;
const styles = StyleSheet.create({
  month: { gap: metrics.workerCardGap, padding: metrics.rowPaddingHorizontal },
  head: { flexDirection: 'row', alignItems: 'center', gap: metrics.rowGap },
  copy: { flex: 1, minWidth: 0, gap: metrics.rowDetailGap },
  title: { color: horizonColors.text, fontSize: metrics.workerNameSize, fontWeight: metrics.workerNameWeight },
  detail: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  problem: { color: horizonColors.supportScreens.danger, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
});
