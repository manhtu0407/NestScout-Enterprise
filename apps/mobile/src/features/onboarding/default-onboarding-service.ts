import { hostedKaelPreviewEnabled } from '@/lib/config';
import { deviceStorage } from '@/lib/device-storage';
import { getSupabaseClient } from '@/lib/supabase-client';

import { createOnboardingLocalStore, type OnboardingLocalStore } from './onboarding-local-store';
import { createSupabaseOnboardingRemote } from './onboarding-remote';
import { createGuestOnboardingService, createOnboardingService, type GuestOnboardingService, type OnboardingService } from './onboarding-service';

let store: OnboardingLocalStore | undefined;
let service: OnboardingService | undefined;
let guestService: GuestOnboardingService | undefined;

function localStore(): OnboardingLocalStore {
  store ??= createOnboardingLocalStore(deviceStorage, hostedKaelPreviewEnabled() ? 'nestscout.kael-hosted-preview.onboarding' : undefined);
  return store;
}

export function getDefaultOnboardingService(): OnboardingService {
  service ??= createOnboardingService(localStore(), createSupabaseOnboardingRemote(getSupabaseClient()));
  return service;
}

export function getGuestOnboardingService(): GuestOnboardingService {
  guestService ??= createGuestOnboardingService(localStore());
  return guestService;
}
