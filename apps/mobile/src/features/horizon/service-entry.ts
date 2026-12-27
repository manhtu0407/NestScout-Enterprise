import type { Language } from '@/lib/preferences';

import { serviceCategories, serviceCategoryFor } from './service-catalog';

export type ServiceEntryComposer = {
  text: string;
  language: Language;
  hasConversation: boolean;
  canParkDraft: boolean;
};

export type ServiceEntryPlan =
  | { kind: 'prefill'; text: string; fresh: boolean }
  | { kind: 'keep'; notice: string };

export const guestSendNotice: Readonly<Record<Language, string>> = { vi: 'Tin nhắn chưa được gửi. Đăng nhập trước nhé.', en: 'Your message was not sent. Sign in first.' };

export const serviceEntryKeptNotice: Readonly<Record<Language, string>> = { vi: 'Gửi hoặc xoá tin nháp trước nhé.', en: 'Send or clear your draft first.' };

export function isServiceOpening(text: string): boolean {
  const trimmed = text.trim();
  return serviceCategories.some(({ kaelOpening, kaelOpeningEnglish }) => kaelOpening === trimmed || kaelOpeningEnglish === trimmed);
}

function replaceable(text: string): boolean {
  return text.trim() === '' || isServiceOpening(text);
}

export function planServiceEntry(categoryId: string, composer: ServiceEntryComposer): ServiceEntryPlan | null {
  const category = serviceCategoryFor(categoryId);
  if (category === undefined) return null;
  const text = composer.language === 'en' ? category.kaelOpeningEnglish : category.kaelOpening;
  const keep: ServiceEntryPlan = { kind: 'keep', notice: serviceEntryKeptNotice[composer.language] };
  if (composer.hasConversation) {
    return replaceable(composer.text) || composer.canParkDraft ? { kind: 'prefill', text, fresh: true } : keep;
  }
  return replaceable(composer.text) ? { kind: 'prefill', text, fresh: false } : keep;
}
