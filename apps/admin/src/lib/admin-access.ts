import type { AdminClient } from './client';

export type AdminAccess = 'allowed' | 'sandbox' | 'mfa_required' | 'denied' | 'error';

export async function checkAdminAccess(client: AdminClient, target: string | undefined, signal: AbortSignal): Promise<AdminAccess> {
  const admin = await client.rpc('admin_access').abortSignal(signal);
  if (admin.data === true && !admin.error) return 'allowed';
  if (target === 'canary') {
    const scoped = await client.rpc('finance_sandbox_access').abortSignal(signal);
    if (!scoped.error && scoped.data === 'allowed') return 'sandbox';
    if (!scoped.error && scoped.data === 'mfa_required') return 'mfa_required';
    if (scoped.error && scoped.error.code !== 'PGRST202' && scoped.error.code !== '42501' && ![401, 403].includes(scoped.status)) {
      return 'error';
    }
  }
  return admin.data === false || admin.error?.code === '42501' || [401, 403].includes(admin.status) ? 'denied' : 'error';
}
