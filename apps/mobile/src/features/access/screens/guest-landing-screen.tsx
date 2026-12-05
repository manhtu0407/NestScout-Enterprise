import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useRouter } from 'expo-router';
import { TextInput } from 'react-native';

import { ActionButton, BodyText, Heading, Screen } from '@/features/shared';

import { useAccess } from '../state/access-provider';

export function GuestLandingScreen() {
  const localize = useLocalizedCopy();
  const router = useRouter();
  const access = useAccess();
  const signIn = (intent: 'client' | 'worker' | null) => {
    access.setIntent(intent);
    router.push('/phone');
  };
  return (
    <Screen>
      <Heading>NestScout</Heading>
      <BodyText>
        Hãy mô tả nhu cầu của bạn. Nội dung được giữ tạm đến khi bạn đăng nhập; hiện chưa có yêu cầu nào được gửi.
      </BodyText>
      <TextInput accessibilityLabel={localize("Mô tả nhu cầu", "Describe what you need")} value={access.guestDraft ?? ''} onChangeText={access.editGuestDraft} multiline maxLength={4000} placeholder={localize("Mô tả vấn đề của bạn", "Describe the problem")} />
      <ActionButton label={localize("Đăng nhập bằng số điện thoại", "Sign in with your phone number")} onPress={() => signIn(null)} hint={localize("Nhập số điện thoại để tiếp tục", "Enter your phone number to continue")} />
      <BodyText muted>Đăng nhập để sử dụng các tính năng dành cho khách hàng và thợ.</BodyText>
      <ActionButton
        secondary
        label={localize("Tiếp tục với vai trò khách hàng", "Continue as a customer")}
        onPress={() => signIn('client')}
        hint="Đăng nhập để tiếp tục với các tính năng dành cho khách hàng"
      />
      <ActionButton
        secondary
        label={localize("Tiếp tục với vai trò thợ", "Continue as a professional")}
        onPress={() => signIn('worker')}
        hint="Đăng nhập và được cấp quyền để sử dụng các tính năng dành cho thợ"
      />
    </Screen>
  );
}
