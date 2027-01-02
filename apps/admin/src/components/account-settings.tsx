import { useState, type FormEvent } from 'react';
import { ShieldCheck } from '@/components/tallie/section-icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import type { AdminClient } from '@/lib/client';

export function AccountSettings({ client, deny }: { client: AdminClient; deny: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: true }>();

  function changeOpen(next: boolean) {
    if (busy) return;
    setOpen(next);
    if (next) setFeedback(undefined);
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const form = event.currentTarget;
    const data = new FormData(form);
    const password = String(data.get('password') ?? '');
    if (!password || password !== data.get('confirmation')) {
      setFeedback({ error: true, text: 'Hai mật khẩu mới phải trùng nhau.' });
      return;
    }

    form.reset();
    setBusy(true);
    setFeedback(undefined);
    try {
      const access = await client.rpc('admin_access');
      if (access.error?.code === '42501' || access.status === 401 || access.status === 403) {
        deny();
        return;
      }
      if (access.error || access.data !== true) {
        setFeedback({ error: true, text: 'Không xác minh được phiên Admin.' });
        return;
      }

      const { error } = await client.auth.updateUser({ password });
      if (!error) {
        setFeedback({ text: 'Đã đổi mật khẩu.' });
      } else {
        setFeedback({
          error: true,
          text: error.code === 'reauthentication_needed'
            ? 'Hãy đăng xuất và đăng nhập lại bằng mật khẩu và mã xác thực để thử lại.'
            : 'Không thể đổi mật khẩu. Hãy kiểm tra yêu cầu mật khẩu và thử lại.',
        });
      }
    } catch {
      setFeedback({ error: true, text: 'Không xác nhận được kết quả đổi mật khẩu.' });
    } finally {
      setBusy(false);
    }
  }

  return <Sheet open={open} onOpenChange={changeOpen}>
    <SheetTrigger asChild>
      <Button variant="outline">Đổi mật khẩu</Button>
    </SheetTrigger>
    <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-md" showCloseButton={!busy}>
      <SheetHeader className="border-b px-6 py-5 pr-16">
        <SheetTitle><ShieldCheck size={24} aria-hidden />Đổi mật khẩu</SheetTitle>
        <SheetDescription>Đổi mật khẩu khi đang đăng nhập với xác thực hai bước.</SheetDescription>
      </SheetHeader>
      <form className="ns-settings" onSubmit={changePassword} aria-busy={busy}>
        <label className="grid gap-2">Mật khẩu mới
          <Input name="password" type="password" autoComplete="new-password" disabled={busy} required />
        </label>
        <label className="grid gap-2">Xác nhận mật khẩu mới
          <Input name="confirmation" type="password" autoComplete="new-password" disabled={busy} required />
        </label>
        <div className="ns-actions">
          <Button type="button" variant="outline" disabled={busy} onClick={() => changeOpen(false)}>Hủy</Button>
          <Button type="submit" disabled={busy}>{busy ? 'Đang đổi mật khẩu…' : 'Đổi mật khẩu'}</Button>
        </div>
        {feedback && <p className={feedback.error ? 'text-sm text-destructive' : 'text-sm text-foreground'}
          role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
      </form>
    </SheetContent>
  </Sheet>;
}
