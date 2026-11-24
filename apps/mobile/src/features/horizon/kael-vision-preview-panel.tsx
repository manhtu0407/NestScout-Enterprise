import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { checkKaelCanaryReadiness, kaelCanaryReadinessNotice, type CanaryReadiness } from '@/features/shared/kael-runtime-repository';
import { loadConfig } from '@/lib/config';
import { getSupabaseClient } from '@/lib/supabase-client';
import { layout, typography } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

export function KaelVisionPreviewPanel() {
  const client = getSupabaseClient();
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ userId: string; refresh: number; readiness: CanaryReadiness }>();
  const acting = useRef(false);
  const revision = process.env.EXPO_PUBLIC_KAEL_PREVIEW_REVISION;
  const revisionValid = /^[a-f0-9]{40}$/.test(revision ?? '');
  const readiness = result && result.userId === userId && result.refresh === refresh ? result.readiness : undefined;

  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => setUserId(session?.user.id ?? null));
    return () => subscription.unsubscribe();
  }, [client]);

  useEffect(() => {
    if (!userId || !revisionValid) return;
    const request = new AbortController();
    void checkKaelCanaryReadiness(userId, request.signal).then(status => {
      if (!request.signal.aborted) setResult({ userId, refresh, readiness: status });
    });
    return () => request.abort();
  }, [userId, refresh, revisionValid]);

  async function changeSession(signIn: boolean) {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    setNotice('');
    try {
      const { error } = signIn ? await client.auth.signInWithPassword({ email: email.trim(), password })
        : await client.auth.signOut({ scope: 'local' });
      if (error) setNotice(signIn ? 'Chưa đăng nhập được tài khoản thử nghiệm.' : 'Chưa đăng xuất được khỏi phiên này.');
      else { setEmail(''); setRefresh(value => value + 1); }
    } catch {
      setNotice('Chưa kết nối được dịch vụ đăng nhập.');
    } finally {
      setPassword('');
      setBusy(false);
      acting.current = false;
    }
  }

  const summary = !revisionValid ? 'Chưa xác minh được bản Preview.'
    : userId === undefined ? 'Đang đọc phiên đăng nhập…'
      : userId === null ? 'Đăng nhập bằng tài khoản Khách hàng thử nghiệm.'
        : !readiness ? 'Đang kiểm tra quyền gửi ảnh…'
          : readiness.status === 'ready' ? `Sẵn sàng gửi ảnh · còn ${readiness.remaining} lượt thử` : kaelCanaryReadinessNotice(readiness.status);
  return <View style={styles.panel}>
    <Text style={styles.title}>Kael Vision Preview</Text>
    <Text accessibilityLiveRegion="polite" style={styles.label}>{summary}</Text>
    <Text selectable style={styles.label}>{loadConfig().supabaseUrl} · /functions/v1/kael-vision-canary{revisionValid ? ` · ${revision?.slice(0, 12)}` : ''}</Text>
    {readiness?.status === 'ready' && <Text selectable style={styles.label}>Edge {readiness.deployment}</Text>}
    {userId === null && revisionValid && <View style={styles.actions}>
      <TextInput accessibilityLabel="Email thử nghiệm" placeholder="Email thử nghiệm" autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} style={styles.input}/>
      <TextInput accessibilityLabel="Mật khẩu thử nghiệm" placeholder="Mật khẩu thử nghiệm" secureTextEntry value={password} onChangeText={setPassword} style={styles.input}/>
      <Pressable accessibilityRole="button" disabled={busy || !email.trim() || !password} onPress={() => void changeSession(true)}><Text style={styles.button}>Đăng nhập thử nghiệm</Text></Pressable>
    </View>}
    {userId && <View style={styles.actions}>
      <Pressable accessibilityRole="button" disabled={busy || !revisionValid} onPress={() => setRefresh(value => value + 1)}><Text style={styles.button}>Kiểm tra lại</Text></Pressable>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => void changeSession(false)}><Text style={styles.button}>Đăng xuất Preview</Text></Pressable>
    </View>}
    {notice !== '' && <Text accessibilityRole="alert" style={styles.label}>{notice}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  panel: { backgroundColor: horizonColors.modePicker.iconSurface, paddingHorizontal: layout.spacing.md, paddingVertical: layout.spacing.sm, gap: layout.spacing.xs },
  title: { ...typography.caption, color: horizonColors.mint },
  label: { ...typography.caption, color: horizonColors.label },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: layout.spacing.sm },
  input: { backgroundColor: horizonColors.onFill, padding: layout.spacing.xs, borderRadius: layout.radius.small, fontSize: typography.caption.fontSize },
  button: { ...typography.caption, paddingVertical: layout.spacing.sm, color: horizonColors.mint },
});
