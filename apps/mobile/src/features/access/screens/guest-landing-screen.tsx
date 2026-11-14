import { useRouter } from 'expo-router';
import { TextInput } from 'react-native';

import { ActionButton, BodyText, Heading, Screen } from '@/features/shared';

import { useAccess } from '../state/access-provider';

export function GuestLandingScreen() {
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
      <TextInput accessibilityLabel="Mô tả nhu cầu" value={access.guestDraft ?? ''} onChangeText={access.editGuestDraft} multiline maxLength={4000} placeholder="Mô tả vấn đề của bạn" />
      <ActionButton label="Đăng nhập bằng số điện thoại" onPress={() => signIn(null)} hint="Nhập số điện thoại để tiếp tục" />
      <BodyText muted>Đăng nhập để sử dụng các tính năng dành cho khách hàng và thợ.</BodyText>
      <ActionButton
        secondary
        label="Tiếp tục với vai trò khách hàng"
        onPress={() => signIn('client')}
        hint="Đăng nhập để tiếp tục với các tính năng dành cho khách hàng"
      />
      <ActionButton
        secondary
        label="Tiếp tục với vai trò thợ"
        onPress={() => signIn('worker')}
        hint="Đăng nhập và được cấp quyền để sử dụng các tính năng dành cho thợ"
      />
    </Screen>
  );
}
