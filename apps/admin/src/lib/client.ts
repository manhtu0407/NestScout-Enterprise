import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../../../supabase/database.types';
import { resolveEnvironment } from './environment';

export type AdminClient = SupabaseClient<Database>;

let browserClient: AdminClient | null | undefined;

export function getAdminClient() {
  if (browserClient !== undefined) return browserClient;
  const config = resolveEnvironment(
    process.env.NEXT_PUBLIC_ADMIN_TARGET,
    process.env.NEXT_PUBLIC_ADMIN_SUPABASE_URL,
    process.env.NEXT_PUBLIC_ADMIN_SUPABASE_KEY,
  );

  browserClient = config ? createClient<Database>(config.url, config.key, {
    auth: {
      persistSession: true,
      detectSessionInUrl: false,
      storageKey: 'nestscout-admin-session:' + new URL(config.url).host,
    },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store', redirect: 'error' }) },
  }) : null;
  return browserClient;
}
