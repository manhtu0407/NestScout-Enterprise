import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { readConsent, recordConsent, registerPushToken, unregisterPushToken } from '@/features/shared';
import { legalDocument } from './legal-content';

function notifications(): typeof import('expo-notifications') {
  return require('expo-notifications');
}

const storageKey = (userId: string) => 'horizon.push.' + userId;
function supportsPush() {
  return (Platform.OS === 'ios' || Platform.OS === 'android') && Constants.executionEnvironment !== 'storeClient'
    && Boolean(Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId);
}
type Open = (destination: string, focus?: string) => void;

async function connect(userId: string, ask: boolean, signal: AbortSignal) {
  const api = notifications();
  if (Platform.OS === 'android') await api.setNotificationChannelAsync('default', {
    name: 'NestScout', importance: api.AndroidImportance.HIGH,
  });
  let permission = await api.getPermissionsAsync();
  if (!permission.granted && ask && permission.canAskAgain) permission = await api.requestPermissionsAsync();
  if (!permission.granted) {
    if (ask) await Linking.openSettings();
    throw new Error('Permission required');
  }
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) throw new Error('Missing notification project');
  const { data } = await api.getExpoPushTokenAsync({ projectId });
  if (signal.aborted) return;
  if (ask) await recordConsent(userId, 'push_notifications', true, legalDocument('vi', 'privacy').versionId, signal);
  await registerPushToken(userId, data, Platform.OS === 'ios' ? 'ios' : 'android', signal);
  const previous = await SecureStore.getItemAsync(storageKey(userId));
  await SecureStore.setItemAsync(storageKey(userId), data);
  if (previous && previous !== data) await unregisterPushToken(userId, previous, signal);
}

export async function setDevicePush(userId: string, enabled: boolean) {
  const signal = new AbortController().signal;
  if (enabled && supportsPush()) return connect(userId, true, signal);
  if (enabled) throw new Error('Native app required');
  await recordConsent(userId, 'push_notifications', false, legalDocument('vi', 'privacy').versionId, signal);
  if (supportsPush()) await SecureStore.deleteItemAsync(storageKey(userId));
}

export function useDevicePreference(userId: string | null) {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    if (!userId || !supportsPush()) return;
    const controller = new AbortController();
    const refresh = async () => {
      const token = await SecureStore.getItemAsync(storageKey(userId));
      const enabled = token && (await notifications().getPermissionsAsync()).granted
        && await readConsent(userId, 'push_notifications', controller.signal);
      if (!controller.signal.aborted) setActive(enabled ? userId : null);
    };
    const check = () => { void refresh().catch(() => setActive(null)); };
    check();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => { controller.abort(); subscription.remove(); };
  }, [userId]);
  return { enabled: !!userId && active === userId, setEnabled: (value: boolean) => setActive(value ? userId : null) };
}

export function useDevicePush(userId: string | null, open: Open) {
  const onOpen = useRef(open);
  useEffect(() => { onOpen.current = open; }, [open]);
  useEffect(() => {
    if (!userId || !supportsPush()) return;
    const controller = new AbortController();
    const { signal } = controller;
    const subscriptions: { remove(): void }[] = [];
    const start = async () => {
      const api = notifications();
      if (signal.aborted) return;
      let last: unknown;
      const handle = (response: import('expo-notifications').NotificationResponse | null) => {
        const data = response?.notification.request.content.data;
        if (!data || typeof data.delivery !== 'string' || data.delivery === last || typeof data.destination !== 'string') return;
        last = data.delivery;
        api.clearLastNotificationResponse();
        if (typeof data.focus === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(data.focus)) {
          onOpen.current(data.destination, data.focus);
        } else onOpen.current(data.destination);
      };
      subscriptions.push(api.addNotificationResponseReceivedListener(handle));
      handle(api.getLastNotificationResponse());
      const refresh = async () => {
        const token = await SecureStore.getItemAsync(storageKey(userId));
        if (!token) return;
        if (!await readConsent(userId, 'push_notifications', signal)) return SecureStore.deleteItemAsync(storageKey(userId));
        if (!(await api.getPermissionsAsync()).granted) return unregisterPushToken(userId, token, signal);
        await connect(userId, false, signal);
      };
      const sync = () => { void refresh().catch(() => undefined); };
      subscriptions.push(api.addPushTokenListener(sync), AppState.addEventListener('change', state => { if (state === 'active') sync(); }));
      sync();
    };
    void start().catch(() => undefined);
    return () => { controller.abort(); subscriptions.forEach(subscription => subscription.remove()); };
  }, [userId]);
}
