import { StyleSheet, Text, View } from 'react-native';

import { AvatarImage } from '@/features/horizon';
import { Icon } from '@/features/shared';
import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';

const account = horizonLayout.sidebarList;
const accountColors = horizonColors.sidebarComponent;

type Headers = Readonly<Record<string, string>>;

export function ComposerAvatar({ name, uri, headers }: { name?: string; uri?: string; headers?: Headers }) {
  const initial = name?.trim().charAt(0).toLocaleUpperCase('vi');
  const placeholder = initial
    ? <Text style={styles.initial}>{initial}</Text>
    : <Icon name="user" size={account.accountAvatarIconSize} color={accountColors.avatarForeground} />;
  return (
    <View testID="composer-avatar" style={styles.disc}>
      {uri ? <AvatarImage uri={uri} headers={headers} fallback={placeholder} /> : placeholder}
    </View>
  );
}

const styles = StyleSheet.create({
  disc: { width: account.accountAvatarSize, height: account.accountAvatarSize, borderRadius: account.accountAvatarRadius, backgroundColor: accountColors.avatarFill, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  initial: { color: accountColors.avatarForeground, fontSize: account.accountAvatarInitialSize, fontWeight: account.avatarFontWeight },
});
