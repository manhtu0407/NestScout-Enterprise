import { getRandomBytes } from 'expo-crypto';

import type { Language } from '@/lib/preferences';

import { minPasswordLength } from './email-credentials';

export type PasswordRuleId = 'length' | 'case' | 'number' | 'symbol';

type PasswordRule = { id: PasswordRuleId; test: (password: string) => boolean };

export const passwordRules: readonly PasswordRule[] = [
  { id: 'length', test: password => password.length >= minPasswordLength },
  { id: 'case', test: password => /\p{Ll}/u.test(password) && /\p{Lu}/u.test(password) },
  { id: 'number', test: password => /\d/.test(password) },
  { id: 'symbol', test: password => /[^\p{L}\p{N}\s]/u.test(password) },
];

export type PasswordLevel = 0 | 1 | 2 | 3 | 4;

type PasswordCopy = Readonly<{
  meter: string;
  suggest: string;
  suggestLabel: string;
  met: string;
  unmet: string;
  tooShort: string;
  levels: Readonly<Record<PasswordLevel, string>>;
  rules: Readonly<Record<PasswordRuleId, string>>;
}>;

export const passwordCopy: Readonly<Record<Language, PasswordCopy>> = {
  vi: {
    meter: 'Độ mạnh mật khẩu',
    suggest: 'Gợi ý mật khẩu',
    suggestLabel: 'Gợi ý mật khẩu mạnh',
    met: 'đã đạt',
    unmet: 'chưa đạt',
    tooShort: 'Quá ngắn',
    levels: { 0: 'Chưa nhập', 1: 'Yếu', 2: 'Trung bình', 3: 'Khá', 4: 'Mạnh' },
    rules: {
      length: `Ít nhất ${minPasswordLength} ký tự`,
      case: 'Có chữ hoa và chữ thường',
      number: 'Có ít nhất một chữ số',
      symbol: 'Có ít nhất một ký tự đặc biệt',
    },
  },
  en: {
    meter: 'Password strength',
    suggest: 'Suggest a password',
    suggestLabel: 'Suggest a strong password',
    met: 'met',
    unmet: 'not met',
    tooShort: 'Too short',
    levels: { 0: 'Empty', 1: 'Weak', 2: 'Fair', 3: 'Good', 4: 'Strong' },
    rules: {
      length: `At least ${minPasswordLength} characters`,
      case: 'Upper and lower case letters',
      number: 'At least one number',
      symbol: 'At least one symbol',
    },
  },
};

export const minAcceptedLevel: PasswordLevel = 3;

export type PasswordStrengthResult = { level: PasswordLevel; met: readonly PasswordRuleId[]; tooShort: boolean };

export function scorePassword(password: string): PasswordStrengthResult {
  const met = passwordRules.filter(rule => rule.test(password)).map(rule => rule.id);
  if (password.length === 0) return { level: 0, met, tooShort: false };
  if (!met.includes('length')) return { level: 1, met, tooShort: true };
  const level = Math.min(4, Math.max(1, met.length)) as PasswordLevel;
  return { level, met, tooShort: false };
}

const lower = 'abcdefghijkmnopqrstuvwxyz';
const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const digits = '23456789';
const symbols = '!@#$%^&*-_=+?';
const suggestedLength = 14;

function pick(alphabet: string, byte: number): string {
  return alphabet.charAt(byte % alphabet.length);
}

export function suggestPassword(): string {
  const bytes = getRandomBytes(suggestedLength * 2);
  const required = [pick(lower, bytes[0] ?? 0), pick(upper, bytes[1] ?? 0), pick(digits, bytes[2] ?? 0), pick(symbols, bytes[3] ?? 0)];
  const all = lower + upper + digits + symbols;
  const rest = Array.from({ length: suggestedLength - required.length }, (_, index) => pick(all, bytes[4 + index] ?? 0));
  const chars = [...required, ...rest];
  for (let index = chars.length - 1; index > 0; index -= 1) {
    const swap = (bytes[suggestedLength + index] ?? 0) % (index + 1);
    const held = chars[index] ?? '';
    chars[index] = chars[swap] ?? '';
    chars[swap] = held;
  }
  return chars.join('');
}
