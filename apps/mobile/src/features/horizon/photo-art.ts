import type { ImageSourcePropType } from 'react-native';

export const photoArt = {
  capture: require('../../../assets/photo-art/capture.png') as ImageSourcePropType,
  library: require('../../../assets/photo-art/library.png') as ImageSourcePropType,
} as const;
