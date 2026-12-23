import { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { financeRpc, PressScale, RuleArt } from '@/features/shared';
import { authenticatedFunctionRequest } from '@/lib/authenticated-rest';
import { horizonColors } from '@/theme/palette';

import { vnd } from './booking-views';
import { PayoutArt } from './payout-art';
import { SupportCard, SupportRow, SupportSection, supportStyles } from './support-shell';

type Progress = { points: string; released: string; claim_available: boolean; orders?: string; cycle?: string };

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
      {current.orders !== undefined && current.cycle ? <SupportRow leading={<RuleArt id="monthly-orders" />}
        title={'Đơn đủ điều kiện tháng ' + current.cycle.slice(5, 7) + '/' + current.cycle.slice(0, 4)}
        detail={Number(current.orders).toLocaleString('vi-VN') + ' đơn · Các mốc 5, 25, 50 và 100'} /> : null}
      {current.orders !== undefined ? <SupportRow leading={<RuleArt id="milestones" />} title="Mốc thưởng tháng"
        detail="Tổng thưởng cả tháng: đủ 5 đơn 100.000 ₫, 25 đơn 300.000 ₫, 50 đơn 500.000 ₫, 100 đơn 1.000.000 ₫. Đơn cần có tiền công từ 150.000 ₫, tối đa 2 đơn mỗi khách mỗi tháng." /> : null}
      <SupportRow leading={<RuleArt id="referral-points" />} title={current.orders === undefined ? 'Điểm đủ điều kiện' : 'Điểm giới thiệu'} detail={Number(current.points).toLocaleString('vi-VN')} />
      <SupportRow leading={<PayoutArt id="cash" />} title="Thưởng đã ghi vào quyết toán" detail={vnd(Number(current.released))} />
      {current.claim_available ? <PressScale accessibilityRole="button" accessibilityState={{ busy, disabled: busy }}
        disabled={busy} onPress={() => void claim()} style={supportStyles.secondary}>
        <Text style={supportStyles.secondaryLabel}>Nhận thưởng</Text>
      </PressScale> : null}
      {failure ? <Text accessibilityRole="alert" style={styles.text}>Chưa xác nhận được khoản thưởng. Xem lại trạng thái trước khi thử lại.</Text> : null}
    </SupportCard>
  </SupportSection>;
}

const styles = StyleSheet.create({ text: { color: horizonColors.text } });
