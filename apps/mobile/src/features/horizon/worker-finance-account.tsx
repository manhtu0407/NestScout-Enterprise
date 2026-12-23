import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AmountHero, financeRpc, MoneyRow, RuleArt, RuleMeter, SmallPill } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { WorkerDebtRepayment } from './worker-debt-repayment';
import { WorkerWithdrawals } from './worker-withdrawals';
import { vnd } from './booking-views';
import { PayoutArt } from './payout-art';
import { SupportCard, SupportEmpty, SupportRow, SupportSection } from './support-shell';

type Entry = { job: string; at: string; delta: string; commission: string; promotion: string; kind?: 'debt_repayment' | 'refund' };
type Debt = { job: string; due_on: string; outstanding: string };
type Account = { balance: string; available: string; held: string; reserved: string; debt: string; entries: Entry[];
  earned?: string; debt_limit?: string | null; debt_warning?: boolean; debt_obligations?: Debt[]; debt_repayment_available?: boolean };

const minor = (value: unknown): value is string => typeof value === 'string' && /^-?\d{1,16}$/u.test(value) && Number.isSafeInteger(Number(value));

function isEntry(value: unknown): value is Entry {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.job === 'string' && typeof row.at === 'string' && minor(row.delta) && minor(row.commission) && minor(row.promotion)
    && (row.kind === undefined || row.kind === 'debt_repayment' || row.kind === 'refund');
}

function isDebt(value: unknown): value is Debt {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.job === 'string' && typeof row.due_on === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(row.due_on) && minor(row.outstanding);
}

function parse(value: unknown): Account {
  if (typeof value === 'object' && value !== null) {
    const row = value as Record<string, unknown>;
    if (minor(row.balance) && minor(row.available) && minor(row.held) && minor(row.reserved) && minor(row.debt)
      && Array.isArray(row.entries) && row.entries.every(isEntry)
      && (row.earned === undefined || minor(row.earned)) && (row.debt_limit == null || minor(row.debt_limit)) && (row.debt_warning === undefined || typeof row.debt_warning === 'boolean')
      && (row.debt_repayment_available === undefined || typeof row.debt_repayment_available === 'boolean')
      && (row.debt_obligations === undefined || (Array.isArray(row.debt_obligations) && row.debt_obligations.every(isDebt)))) return row as Account;
  }
  throw new Error('Invalid settlement account');
}

const money = (value: string) => vnd(Number(value));
const today = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

function debtNotice(account: Account): { title: string; detail: string } {
  if (account.debt_limit == null) return { title: 'Hoa hồng đang gần hoặc đã chạm hạn mức', detail: 'Các khoản thu mới đủ điều kiện sẽ được dùng để trả khoản nợ đến hạn trước.' };
  const over = Number(account.debt) >= Number(account.debt_limit);
  return { title: over ? 'Nợ hoa hồng đã tới mức ' + money(account.debt_limit) : 'Nợ hoa hồng sắp tới mức ' + money(account.debt_limit),
    detail: 'Bạn vẫn nhận việc bình thường. Hãy trả NestScout trước hạn để tránh quá hạn.' };
}
const entryLabel = (entry: Entry) => entry.kind === 'debt_repayment' ? 'Trả hoa hồng'
  : entry.kind === 'refund' ? 'Điều chỉnh hoàn tiền' : 'Hoa hồng ' + money(entry.commission);

export function WorkerFinanceAccount({ userId }: { userId: string }) {
  const [account, setAccount] = useState<Account>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const control = new AbortController();
    financeRpc(userId, 'finance_worker_account', {}, control.signal).then(parse).then(value => {
      if (!control.signal.aborted) setAccount(value);
    }, () => {
      if (!control.signal.aborted) setFailed(true);
    });
    return () => control.abort();
  }, [userId, revision]);

  const notice = account?.debt_warning ? debtNotice(account) : null;
  const obligations = account?.debt_obligations ?? [];
  const owing = account !== undefined && account.debt !== '0';
  const reload = <SmallPill label={account ? 'Tải lại' : 'Thử lại'} accessibilityLabel="Tải lại quyết toán" onPress={() => { setFailed(false); setRevision(value => value + 1); }} />;
  return <>
  <SupportSection title="Tài khoản quyết toán"><View style={styles.stack}>
    {account ? <SupportCard>
      <View style={styles.block}>
        <View style={styles.head}><AmountHero label="Số dư khả dụng" value={money(account.available)} />{reload}</View>
        <MoneyRow label="Số dư" value={money(account.balance)} />
        {account.earned ? <MoneyRow label="Thu nhập đã thanh toán" value={money(account.earned)} /> : null}
        {account.reserved !== '0' ? <MoneyRow label="Hoa hồng đang chờ xác nhận" value={money(account.reserved)} /> : null}
        {account.held !== '0' ? <MoneyRow label="Đang giữ để xử lý" value={money(account.held)} /> : null}
        {failed ? <Text accessibilityRole="alert" style={styles.problem}>Chưa tải được số liệu mới. Đang hiện số liệu lần trước.</Text> : null}
      </View>
    </SupportCard> : <><Text accessibilityLabel="Số dư có thể rút chưa có thông tin" style={styles.text}>Chưa có số dư khả dụng</Text><SupportEmpty art={<PayoutArt id={failed ? 'alert' : 'wait'} hero />} title={failed ? 'Không tải được tài khoản quyết toán' : 'Đang tải tài khoản quyết toán'}
      body={failed ? 'Kiểm tra kết nối và thử lại.' : 'Vui lòng chờ trong giây lát.'} />{failed ? <View style={styles.retry}>{reload}</View> : null}</>}
    {account && (owing || notice || obligations.length > 0) ? <SupportCard>
      <View style={styles.block}>
        <View style={styles.head}>
          <RuleArt id="debt-due" />
          <View style={styles.copy}><MoneyRow strong label="Nợ hoa hồng" value={money(account.debt)} /></View>
        </View>
        {account.debt_limit != null && Number(account.debt_limit) > 0 ? <RuleMeter fills={[Number(account.debt) / Number(account.debt_limit)]}
          tone={Number(account.debt) >= Number(account.debt_limit) ? 'bad' : account.debt_warning ? 'warn' : 'good'}
          marks={[{ span: 1, label: 'Hạn mức ' + money(account.debt_limit) }]} /> : null}
        {notice ? <View accessibilityLiveRegion="polite"><Text style={styles.strong}>{notice.title}</Text><Text style={styles.text}>{notice.detail}</Text></View> : null}
        {obligations.map(debt => {
          const late = debt.due_on < today();
          return <MoneyRow key={debt.job} tone={late ? 'warn' : 'plain'} label={(late ? 'Quá hạn từ ' : 'Hạn trả ') + debt.due_on.split('-').reverse().join('/')} value={money(debt.outstanding)} />;
        })}
      </View>
      {owing && account.debt_limit != null && account.debt_repayment_available !== true
        ? <SupportRow leading={<RuleArt id="qr-soon" />} title="Trả nợ cho NestScout qua QR" detail="Sắp có. Khoản nợ vẫn được ghi rõ ở đây." /> : null}
    </SupportCard> : null}
    <WorkerDebtRepayment key={userId} userId={userId} available={account?.debt_repayment_available === true}
      onChange={() => setRevision(value => value + 1)} />
    {account?.entries.length ? <SupportCard>
      {account.entries.map(entry => <SupportRow key={entry.job} leading={<PayoutArt id="receipt" />} title={entryLabel(entry)}
        detail={new Date(entry.at).toLocaleDateString('vi-VN') + (entry.promotion === '0' ? '' : ' · NestScout hỗ trợ ' + money(entry.promotion))}
        trailing={<Text style={[styles.delta, Number(entry.delta) > 0 && styles.gain]}>{(Number(entry.delta) > 0 ? '+' : '') + money(entry.delta)}</Text>} />)}
    </SupportCard> : null}
  </View></SupportSection>
  <WorkerWithdrawals userId={userId} onChange={() => setRevision(value => value + 1)} />
  </>;
}

const metrics = horizonLayout.supportScreens;
const styles = StyleSheet.create({
  stack: { gap: metrics.contactGap },
  block: { gap: metrics.workerCardGap, padding: metrics.workerCardPadding },
  head: { flexDirection: 'row', alignItems: 'center', gap: metrics.rowGap },
  copy: { flex: 1, minWidth: 0 },
  retry: { flexDirection: 'row', justifyContent: 'center' },
  strong: { color: horizonColors.text, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight, fontWeight: metrics.workerNameWeight },
  text: { color: horizonColors.muted, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
  delta: { color: horizonColors.text, fontSize: metrics.rowTitleSize, fontWeight: metrics.workerNameWeight, fontVariant: ['tabular-nums'] },
  gain: { color: horizonColors.designKit.successFg },
  problem: { color: horizonColors.supportScreens.danger, fontSize: metrics.rowDetailSize, lineHeight: metrics.rowDetailLineHeight },
});
