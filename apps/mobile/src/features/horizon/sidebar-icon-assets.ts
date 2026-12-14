import type { ImageSourcePropType } from 'react-native';
import type { ServiceCategoryId } from './service-catalog';

const serviceIconImages: Readonly<Record<ServiceCategoryId, ImageSourcePropType>> = {
  electric: require('../../../assets/sidebar-icons/electric.png'),
  plumbing: require('../../../assets/sidebar-icons/plumbing.png'),
  aircon: require('../../../assets/sidebar-icons/aircon.png'),
  'house-cleaning': require('../../../assets/sidebar-icons/house-cleaning.png'),
  'sofa-cleaning': require('../../../assets/sidebar-icons/sofa-cleaning.png'),
  'minor-repair': require('../../../assets/sidebar-icons/minor-repair.png'),
  other: require('../../../assets/sidebar-icons/other.png'),
};

export function sidebarIconImageFor(id: string): ImageSourcePropType | undefined {
  return Object.prototype.hasOwnProperty.call(serviceIconImages, id) ? serviceIconImages[id as ServiceCategoryId] : undefined;
}
