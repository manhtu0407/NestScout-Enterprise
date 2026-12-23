import type { ImageSourcePropType } from 'react-native';

export type SignInArtId = 'phone' | 'email' | 'google' | 'apple';

export const signInArt: Readonly<Record<SignInArtId, ImageSourcePropType>> = {
  phone: require('../../../assets/sign-in-art/phone.png'),
  email: require('../../../assets/sign-in-art/email.png'),
  google: require('../../../assets/sign-in-art/google.png'),
  apple: require('../../../assets/sign-in-art/apple.png'),
};
