import { act, renderHook, waitFor } from '@testing-library/react-native';

import * as shared from '@/features/shared';

import { sidebarIdentityName, useAccountIdentity } from './account-identity';
import { announceProfileChange } from './profile-changes';
import { useCustomerData } from './use-customer-data';

jest.mock('@/features/shared', () => ({
  ...jest.requireActual('@/features/shared'),
  readCustomerProfile: jest.fn(),
  readAvatarSource: jest.fn(),
  readCustomerSettings: jest.fn(),
  readAccountPhone: jest.fn(),
  saveCustomerProfile: jest.fn(),
}));

const profile = (displayName: string, avatarPath = '') => ({ display_name: displayName, email: 'owner@example.test', address: '', avatar_path: avatarPath, updated_at: '2026-12-14T00:00:00.000Z' });

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(shared.readCustomerSettings).mockResolvedValue(null);
  jest.mocked(shared.readAccountPhone).mockResolvedValue('');
});

test('the worker name is shown only in worker mode and only once one is saved', () => {
  const identity = { name: 'TShine', avatar: null };
  expect(sidebarIdentityName(true, identity, 'Thợ Tu')).toBe('Thợ Tu');
  expect(sidebarIdentityName(true, identity, '   ')).toBe('TShine');
  expect(sidebarIdentityName(true, identity, undefined)).toBe('TShine');
  expect(sidebarIdentityName(false, identity, 'Thợ Tu')).toBe('TShine');
  expect(sidebarIdentityName(true, { name: undefined, avatar: null }, undefined)).toBeUndefined();
});

test('the identity carries only the profile details that were filled in', async () => {
  jest.mocked(shared.readCustomerProfile).mockResolvedValue({ ...profile('TShine'), address: '', email: '', bio: 'Thích nhà gọn', contact_phone: '0912345678' });
  jest.mocked(shared.readAccountPhone).mockResolvedValue('');
  const { result } = await renderHook(() => useAccountIdentity('user-1'));
  await waitFor(() => expect(result.current.details).toEqual([{ kind: 'phone', value: '0912345678' }, { kind: 'bio', value: 'Thích nhà gọn' }]));
});

test('the identity loads the account name and avatar of a signed-in user', async () => {
  jest.mocked(shared.readAccountPhone).mockResolvedValue('');
  jest.mocked(shared.readCustomerProfile).mockResolvedValue(profile('TShine', 'avatars/owner.jpg'));
  jest.mocked(shared.readAvatarSource).mockResolvedValue({ uri: 'https://storage.example.test/owner.jpg', headers: {} } as unknown as shared.StorageSource);
  const { result } = await renderHook(() => useAccountIdentity('user-1'));
  await waitFor(() => expect(result.current.name).toBe('TShine'));
  expect(result.current.avatar?.uri).toBe('https://storage.example.test/owner.jpg');
  expect(shared.readAvatarSource).toHaveBeenCalledWith('user-1', 'avatars/owner.jpg', '2026-12-14T00:00:00.000Z', expect.any(AbortSignal));
});

test('a profile change announced for this account reloads the identity', async () => {
  jest.mocked(shared.readCustomerProfile).mockResolvedValueOnce(profile('TShine')).mockResolvedValue(profile('Tu Phan'));
  const { result } = await renderHook(() => useAccountIdentity('user-1'));
  await waitFor(() => expect(result.current.name).toBe('TShine'));
  await act(async () => { announceProfileChange('user-1', {}); });
  await waitFor(() => expect(result.current.name).toBe('Tu Phan'));
});

test('a change announced for another account leaves this identity alone', async () => {
  jest.mocked(shared.readCustomerProfile).mockResolvedValue(profile('TShine'));
  const { result } = await renderHook(() => useAccountIdentity('user-1'));
  await waitFor(() => expect(result.current.name).toBe('TShine'));
  await act(async () => { announceProfileChange('user-2', {}); });
  expect(shared.readCustomerProfile).toHaveBeenCalledTimes(1);
  expect(result.current.name).toBe('TShine');
});

test('saving the account name in the settings view updates the identity shown elsewhere', async () => {
  jest.mocked(shared.readCustomerProfile).mockResolvedValue(profile('TShine'));
  jest.mocked(shared.saveCustomerProfile).mockResolvedValue(undefined);
  const identity = await renderHook(() => useAccountIdentity('user-1'));
  const settings = await renderHook(() => useCustomerData('user-1', 'settings'));
  await waitFor(() => expect(identity.result.current.name).toBe('TShine'));
  await waitFor(() => expect(settings.result.current.loaded).toBe(true));
  jest.mocked(shared.readCustomerProfile).mockResolvedValue(profile('TShine Mới'));
  await act(async () => { await settings.result.current.saveProfile({ display_name: 'TShine Mới', email: 'owner@example.test', address: '' }); });
  await waitFor(() => expect(identity.result.current.name).toBe('TShine Mới'));
});
