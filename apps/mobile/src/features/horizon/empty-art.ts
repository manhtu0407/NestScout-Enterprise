import type { ImageSourcePropType } from 'react-native';

export const emptyArt = {
  invite: require('../../../assets/empty-art/job-invite.png') as ImageSourcePropType,
  hold: require('../../../assets/empty-art/hold-clock.png') as ImageSourcePropType,
  assigned: require('../../../assets/empty-art/map-pin.png') as ImageSourcePropType,
  active: require('../../../assets/empty-art/toolbox.png') as ImageSourcePropType,
  review: require('../../../assets/empty-art/checklist.png') as ImageSourcePropType,
  done: require('../../../assets/empty-art/award.png') as ImageSourcePropType,
  request: require('../../../assets/empty-art/house.png') as ImageSourcePropType,
  quote: require('../../../assets/empty-art/receipt.png') as ImageSourcePropType,
  notice: require('../../../assets/empty-art/bell.png') as ImageSourcePropType,
  saved: require('../../../assets/empty-art/heart.png') as ImageSourcePropType,
  search: require('../../../assets/empty-art/magnifier.png') as ImageSourcePropType,
  profile: require('../../../assets/empty-art/id-badge.png') as ImageSourcePropType,
  signIn: require('../../../assets/empty-art/key.png') as ImageSourcePropType,
  loading: require('../../../assets/empty-art/hourglass.png') as ImageSourcePropType,
  offline: require('../../../assets/empty-art/cloud-alert.png') as ImageSourcePropType,
  clear: require('../../../assets/empty-art/tray-check.png') as ImageSourcePropType,
  category: require('../../../assets/empty-art/blocks.png') as ImageSourcePropType,
  worker: require('../../../assets/empty-art/hard-hat.png') as ImageSourcePropType,
} as const;

export type EmptyArtId = keyof typeof emptyArt;
