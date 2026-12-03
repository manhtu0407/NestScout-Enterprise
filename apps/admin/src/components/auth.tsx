'use client';

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getAdminClient, type AdminClient } from '@/lib/client';
import { useTheme } from './tallie/theme-provider';

type Access = { token: string; state: 'allowed' | 'sandbox' | 'mfa_required' | 'denied' | 'error' };

export function Auth({ children }: { children: (client: AdminClient, deny: () => void, signOut: () => void, sandbox: boolean) => ReactNode }) {
  const [client, setClient] = useState<AdminClient | null | undefined>(undefined);
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [access, setAccess] = useState<Access>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [showRecoveryStatus, setShowRecoveryStatus] = useState(false);

  useEffect(() => {
    const instance = getAdminClient();
    setClient(instance);
    if (!instance) return;
    const { data } = instance.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  const token = session?.access_token;
  useEffect(() => {
    if (!client || !token) return;
    const controller = new AbortController();
    const publish = (state: Access['state']) => {
      if (!controller.signal.aborted) setAccess({ token, state });
    };
    async function verify(instance: AdminClient) {
      const result = await instance.rpc('admin_access').abortSignal(controller.signal);
      if (result.data === true && !result.error) return publish('allowed');
      if (process.env.NEXT_PUBLIC_ADMIN_TARGET === 'canary') {
        const synthetic = await instance.rpc('finance_sandbox_access').abortSignal(controller.signal);
        if (synthetic.data === 'allowed' && !synthetic.error) return publish('sandbox');
        if (synthetic.data === 'mfa_required' && !synthetic.error) return publish('mfa_required');
      }
      publish(result.error?.code === '42501' || [401, 403].includes(result.status) ? 'denied' : 'error');
    }
    void verify(client).catch(() => publish('error'));
    return () => controller.abort();
  }, [client, token, revision]);

  const deny = useCallback(() => {
    if (token) setAccess({ token, state: 'denied' });
  }, [token]);

  useEffect(() => {
    if (!token) return;
    function revalidate() {
      if (document.visibilityState === 'visible') {
        setAccess(undefined);
        setRevision(value => value + 1);
      }
    }
    document.addEventListener('visibilitychange', revalidate);
    return () => document.removeEventListener('visibilitychange', revalidate);
  }, [token]);

  function signOut() {
    if (!client || signingOut) return;
    setSession(null);
    setAccess(undefined);
    setError('');
    setSigningOut(true);
    void client.auth.signOut({ scope: 'local' }).then(({ error }) => {
      if (error) setError('Chưa xác nhận được việc thu hồi phiên trên máy chủ.');
    }).catch(() => setError('Chưa xác nhận được việc thu hồi phiên trên máy chủ.'))
      .finally(() => setSigningOut(false));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const result = await client.auth.signInWithPassword({ email: String(form.get('email')).trim(), password: String(form.get('password')) });
      if (result.error) setError('Đăng nhập không thành công.');
    } catch {
      setError('Không kết nối được máy chủ xác thực.');
    } finally {
      setBusy(false);
    }
  }

  async function verifyMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || busy) return;
    const form = event.currentTarget;
    const code = String(new FormData(form).get('otp') ?? '');
    form.reset();
    setBusy(true);
    setError('');
    try {
      const factors = await client.auth.mfa.listFactors();
      const factor = factors.data?.totp.find(item => item.status === 'verified');
      if (!factor) {
        setError('Tài khoản chưa có ứng dụng xác thực đã xác minh.');
        return;
      }
      const result = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
      if (result.error) setError('Không xác minh được mã xác thực.');
    } catch {
      setError('Không kết nối được máy chủ xác thực.');
    } finally {
      setBusy(false);
    }
  }

  const current = token && access?.token === token ? access : undefined;
  if (client && !signingOut && (current?.state === 'allowed' || current?.state === 'sandbox')) {
    return children(client, deny, signOut, current.state === 'sandbox');
  }

  return (
    <AuthFrame>
      {client === undefined ? <p role="status">Đang kiểm tra phiên…</p>
        : !client ? <p role="alert">Admin chưa được cấu hình cho môi trường này.</p>
        : signingOut ? <p role="status">Đang kết thúc phiên…</p>
        : session === undefined || (session && !current) ? <p role="status">Đang kiểm tra phiên…</p>
        : !session ? (
          <form className="flex flex-col gap-4" onSubmit={submit}>
            <label className="grid gap-2">Email <Input name="email" type="email" autoComplete="username" required /></label>
            <label className="grid gap-2">Mật khẩu <Input name="password" type="password" autoComplete="current-password" required /></label>
            <Button disabled={busy} type="submit">Đăng nhập</Button>
            <Button type="button" variant="link" className="self-start px-0"
              aria-expanded={showRecoveryStatus} aria-controls="admin-recovery-status"
              onClick={() => setShowRecoveryStatus(value => !value)}>Quên mật khẩu?</Button>
            <p id="admin-recovery-status" className="text-sm text-muted-foreground" role="status" hidden={!showRecoveryStatus}>
              Tính năng khôi phục mật khẩu Admin hiện chưa khả dụng.
            </p>
          </form>
        ) : current?.state === 'mfa_required' ? (
          <form className="flex flex-col gap-4" onSubmit={verifyMfa}>
            <label className="grid gap-2">Mã xác thực tài chính thử nghiệm
              <Input name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
            </label>
            <Button disabled={busy} type="submit">Xác minh</Button>
            <Button variant="outline" type="button" onClick={signOut}>Đăng xuất</Button>
          </form>
        ) : (
          <div className="grid gap-4">
            <p role="alert">{current?.state === 'denied' ? 'Tài khoản hoặc phiên này không có quyền Admin.' : 'Không xác minh được quyền Admin.'}</p>
            {current?.state === 'error' && <Button onClick={() => { setAccess(undefined); setRevision(value => value + 1); }}>Thử lại</Button>}
            <Button variant="outline" onClick={signOut}>Đăng xuất</Button>
          </div>
        )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </AuthFrame>
  );
}

function AuthFrame({ children }: { children: ReactNode }) {
  const { resolvedTheme, setTheme } = useTheme();
  const ThemeIcon = resolvedTheme === 'dark' ? Sun : Moon;
  const themeLabel = resolvedTheme === 'dark' ? 'Giao diện sáng' : 'Giao diện tối';
  return (
    <main className="grid min-h-svh place-items-center bg-(--auth-background) px-4 py-8">
      <section className="grid w-full max-w-sm gap-5 rounded-xl border bg-(--auth-card) p-6 shadow-(--auth-shadow)">
        <div className="flex items-center justify-between gap-2">
          <h1 className="admin-heading">NestScout Admin</h1>
          <Button variant="ghost" size="icon" aria-label={themeLabel} title={themeLabel} onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}><ThemeIcon aria-hidden /></Button>
        </div>
        {children}
      </section>
    </main>
  );
}
