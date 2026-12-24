import type { ImageSourcePropType } from 'react-native';

export const jobArt = {
  address: require('../../../assets/job-art/address.png') as ImageSourcePropType,
  locked: require('../../../assets/job-art/address-locked.png') as ImageSourcePropType,
  customer: require('../../../assets/job-art/customer.png') as ImageSourcePropType,
  visit: require('../../../assets/job-art/visit.png') as ImageSourcePropType,
  price: require('../../../assets/job-art/price.png') as ImageSourcePropType,
  paused: require('../../../assets/job-art/paused.png') as ImageSourcePropType,
  safety: require('../../../assets/job-art/safety.png') as ImageSourcePropType,
  revise: require('../../../assets/job-art/revise.png') as ImageSourcePropType,
  busy: require('../../../assets/job-art/busy.png') as ImageSourcePropType,
  barrier: require('../../../assets/job-art/barrier.png') as ImageSourcePropType,
  other: require('../../../assets/job-art/other.png') as ImageSourcePropType,
} as const;

export type JobArtId = keyof typeof jobArt;
