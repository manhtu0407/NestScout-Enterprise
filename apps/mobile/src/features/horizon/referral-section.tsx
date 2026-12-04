import { useEffect, useState } from 'react';
import { Share, StyleSheet, Text, TextInput, View } from 'react-native';

import { financeRpc, PressScale } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

import { SupportCard, SupportRow, SupportSection, supportStyles } from './support-shell';

type Referral = { code: string; claimed: boolean; can_claim: boolean };

const codePattern = /^[0-9a-f]{18}$/iu;

function readState(value: unknown): Referral | null {
  if (typeof value !== 'object' || value === null || !('state' in value) || value.state !== 'ready') return null;
  const row = value as Record<string, unknown>;
  if (typeof row.code !== 'string' || !codePattern.test(row.code)
    || typeof row.claimed !== 'boolean' || typeof row.can_claim !== 'boolean') return null;
  return row as Referral;
}

export function ReferralSection({ userId, claim }: { userId: string; claim: boolean }) {
  const [referral, setReferral] = useState<Referral | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const control = new AbortController();
    financeRpc(userId, 'finance_referral', {}, control.signal).then(value => {
      if (!control.signal.aborted) setReferral(readState(value));
    }, () => undefined);
    return () => control.abort();
  }, [userId]);

  async function apply() {
    if (busy || !codePattern.test(code)) return;
    setBusy(true);
    setNotice('');
    const control = new AbortController();
    const timeout = setTimeout(() => control.abort(), 15_000);
    try {
      const result = await financeRpc(userId, 'finance_referral', { p_code: code }, control.signal);
      const ready = readState(result);
      if (ready?.claimed) {
        setReferral(ready);
        setCode('');
      } else {
        const state = typeof result === 'object' && result !== null && 'state' in result ? result.state : null;
        setNotice(state === 'rate_limited' ? 'Bạn đã thử nhiều lần. Vui lòng thử lại sau.' : 'Không thể dùng mã giới thiệu này.');
      }
    } catch {
      setNotice('Chưa cập nhật được mã giới thiệu. Hãy kiểm tra kết nối.');
    } finally {
      clearTimeout(timeout);
      setBusy(false);
    }
  }

  if (!referral) return null;
  return <SupportSection title="Giới thiệu">
    <SupportCard>
      <SupportRow icon="user" title="Mã của bạn" detail={referral.code}
        onPress={() => { void Share.share({ message: 'Mã giới thiệu NestScout của tôi ' + referral.code }).catch(() => setNotice('Chưa chia sẻ được mã.')); }} />
      {claim && referral.claimed ? <Text accessibilityLiveRegion="polite" style={styles.text}>Đã ghi nhận mã giới thiệu.</Text> : null}
      {claim && referral.can_claim ? <View style={styles.form}>
        <TextInput accessibilityLabel="Mã của người giới thiệu" autoCapitalize="characters" autoCorrect={false}
          editable={!busy} maxLength={18} onChangeText={setCode} placeholder="Mã của người giới thiệu"
          placeholderTextColor={horizonColors.muted} style={styles.field} value={code} />
        <PressScale accessibilityRole="button" accessibilityState={{ disabled: busy || !codePattern.test(code), busy }}
          disabled={busy || !codePattern.test(code)} onPress={() => void apply()} style={supportStyles.secondary}>
          <Text style={supportStyles.secondaryLabel}>Xác nhận mã giới thiệu</Text>
        </PressScale>
      </View> : null}
      {notice ? <Text accessibilityRole="alert" style={styles.text}>{notice}</Text> : null}
    </SupportCard>
  </SupportSection>;
}

const metrics = horizonLayout.requestsScreen;
const styles = StyleSheet.create({
  form: { gap: metrics.cardGap },
  field: { color: horizonColors.text, fontSize: metrics.metaSize, minHeight: metrics.actionHeight },
  text: { color: horizonColors.text, fontSize: metrics.metaSize },
});
