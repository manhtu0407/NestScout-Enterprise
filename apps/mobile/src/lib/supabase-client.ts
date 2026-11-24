import 'react-native-url-polyfill/auto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { loadConfig, visionCanaryPreviewEnabled } from './config';
import { deviceStorage } from './device-storage';

let client: SupabaseClient | undefined;

export function getSupabaseClient(): SupabaseClient {
  if (!client) {
    const config = loadConfig();
    client = createClient(config.supabaseUrl, config.supabasePublishableKey, {
      auth: {
        storage: deviceStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
        flowType: 'pkce',
        ...(config.target === 'kael-hosted-preview' ? {
          storageKey: visionCanaryPreviewEnabled() ? 'nestscout.kael-vision-canary.session' : 'nestscout.kael-hosted-preview.session',
        } : {}),
      },
    });
  }
  return client;
}
