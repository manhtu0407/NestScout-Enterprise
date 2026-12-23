import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { financeRpc, RuleArt } from '@/features/shared';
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
  return <>
  <SupportSection title="Tài khoản quyết toán"><View style={styles.stack}>
    {account ? <SupportCard>
      <SupportRow leading={<PayoutArt id="cash" />} title="Số dư" detail={money(account.balance)} />
      <SupportRow leading={<PayoutArt id="approval" />} title="Số dư khả dụng" detail={money(account.available)} />
      {account.earned ? <SupportRow leading={<PayoutArt id="cash" />} title="Tổng thu nhập từ đơn đã thanh toán" detail={money(account.earned)} /> : null}
      {account.debt !== '0' ? <SupportRow leading={<PayoutArt id="receipt" />} title="Hoa hồng còn phải trả" detail={account.debt_limit == null ? money(account.debt) : `${money(account.debt)} · Hạn mức ${money(account.debt_limit)}`} /> : null}
      {account.reserved !== '0' ? <SupportRow leading={<PayoutArt id="wait" />} title="Hoa hồng đang chờ xác nhận" detail={money(account.reserved)} /> : null}
      {account.held !== '0' ? <SupportRow leading={<PayoutArt id="hold" />} title="Đang giữ để xử lý" detail={money(account.held)} /> : null}
    </SupportCard> : <><Text accessibilityLabel="Số dư có thể rút chưa có thông tin" style={styles.text}>Chưa có số dư khả dụng</Text><SupportEmpty art={<PayoutArt id={failed ? 'alert' : 'wait'} hero />} title={failed ? 'Không tải được tài khoản quyết toán' : 'Đang tải tài khoản quyết toán'}
      body={failed ? 'Kiểm tra kết nối và thử lại.' : 'Vui lòng chờ trong giây lát.'} /></>}
    {account?.debt_warning || account?.debt_obligations?.length ? <SupportCard>
      {notice ? <SupportRow leading={<PayoutArt id="alert" />} title={notice.title} detail={notice.detail} /> : null}
      {account.debt_obligations?.map(debt => <SupportRow key={debt.job} leading={<RuleArt id="debt-due" />} title={money(debt.outstanding)}
        detail={(debt.due_on < today() ? 'Quá hạn từ ' : 'Hạn trả ') + debt.due_on.split('-').reverse().join('/')} />)}
    </SupportCard> : null}
    <WorkerDebtRepayment key={userId} userId={userId} available={account?.debt_repayment_available === true}
      onChange={() => setRevision(value => value + 1)} />
    {account && account.debt_limit != null && account.debt !== '0' && account.debt_repayment_available !== true ? <SupportCard>
      <SupportRow leading={<RuleArt id="qr-soon" />} title="Trả nợ cho NestScout qua QR" detail="Sắp có. Khoản nợ vẫn được ghi rõ ở đây." />
    </SupportCard> : null}
    {account?.entries.length ? <SupportCard>
      {account.entries.map(entry => <SupportRow key={entry.job} leading={<PayoutArt id="receipt" />} title={money(entry.delta)}
        detail={new Date(entry.at).toLocaleDateString('vi-VN') + ' · ' + entryLabel(entry)}
        trailing={entry.promotion === '0' ? undefined : <Text accessibilityLabel={'Hỗ trợ NestScout ' + money(entry.promotion)} style={styles.text}>{money(entry.promotion)}</Text>} />)}
    </SupportCard> : null}
    {account && failed ? <Text accessibilityRole="alert" style={styles.text}>Chưa tải được số liệu mới. Đang hiện số liệu lần trước.</Text> : null}
    {account || failed ? <SupportCard>
      <SupportRow leading={<PayoutArt id="reload" />} title="Tải lại quyết toán" onPress={() => { setFailed(false); setRevision(value => value + 1); }} />
    </SupportCard> : null}
  </View></SupportSection>
  <WorkerWithdrawals userId={userId} onChange={() => setRevision(value => value + 1)} />
  </>;
}

const styles = StyleSheet.create({ stack: { gap: horizonLayout.supportScreens.contactGap }, text: { color: horizonColors.text } });
