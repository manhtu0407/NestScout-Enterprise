import type { ImageSourcePropType } from 'react-native';
import type { DispatchServiceId } from '@/features/shared';
import type { ServiceCategoryId } from './service-catalog';

type ActivityIconId = 'requests' | 'quotes' | 'saved';
type WorkIconId = 'worker-offers' | 'worker-holding' | 'worker-assigned' | 'worker-active' | 'worker-review' | 'worker-history' | 'worker-earnings' | 'worker-payout' | 'worker-profile' | 'worker-areas' | 'worker-reviews';

const sidebarIconImages: Readonly<Record<ServiceCategoryId | ActivityIconId | WorkIconId, ImageSourcePropType>> = {
  electric: require('../../../assets/sidebar-icons/electric.png'),
  plumbing: require('../../../assets/sidebar-icons/plumbing.png'),
  aircon: require('../../../assets/sidebar-icons/aircon.png'),
  'house-cleaning': require('../../../assets/sidebar-icons/house-cleaning.png'),
  'sofa-cleaning': require('../../../assets/sidebar-icons/sofa-cleaning.png'),
  'minor-repair': require('../../../assets/sidebar-icons/minor-repair.png'),
  other: require('../../../assets/sidebar-icons/other.png'),
  requests: require('../../../assets/sidebar-icons/requests.png'),
  quotes: require('../../../assets/sidebar-icons/quotes.png'),
  saved: require('../../../assets/sidebar-icons/saved.png'),
  'worker-offers': require('../../../assets/sidebar-icons/jobs-incoming.png'),
  'worker-holding': require('../../../assets/sidebar-icons/jobs-deposit.png'),
  'worker-assigned': require('../../../assets/sidebar-icons/jobs-accepted.png'),
  'worker-active': require('../../../assets/sidebar-icons/jobs-active.png'),
  'worker-review': require('../../../assets/sidebar-icons/jobs-approval.png'),
  'worker-history': require('../../../assets/sidebar-icons/jobs-history.png'),
  'worker-earnings': require('../../../assets/sidebar-icons/earnings-wallet.png'),
  'worker-payout': require('../../../assets/sidebar-icons/payout-send.png'),
  'worker-profile': require('../../../assets/sidebar-icons/profile-card.png'),
  'worker-areas': require('../../../assets/sidebar-icons/areas-map.png'),
  'worker-reviews': require('../../../assets/sidebar-icons/reviews-star.png'),
};

export const archiveIconImage: ImageSourcePropType = require('../../../assets/sidebar-icons/archive.png');

export const progressClockImage: ImageSourcePropType = require('../../../assets/sidebar-icons/progress-clock.png');

export const requestStateImages: Readonly<Record<'waiting' | 'inspect' | 'quote' | 'done' | 'cancelled', ImageSourcePropType>> = {
  waiting: progressClockImage,
  inspect: require('../../../assets/sidebar-icons/request-inspect.png'),
  quote: require('../../../assets/sidebar-icons/request-quote.png'),
  done: require('../../../assets/sidebar-icons/request-done.png'),
  cancelled: require('../../../assets/sidebar-icons/request-cancelled.png'),
};

export const kaelTaskImages = {
  pending: progressClockImage,
  working: require('../../../assets/sidebar-icons/me-settings.png'),
  question: require('../../../assets/sidebar-icons/me-help.png'),
  confirm: require('../../../assets/sidebar-icons/jobs-approval.png'),
  reply: require('../../../assets/settings-art/messages.png'),
  prepare: require('../../../assets/help-art/feedback-note.png'),
  unclear: requestStateImages.inspect,
  paused: require('../../../assets/sidebar-icons/request-paused.png'),
  done: requestStateImages.done,
  failed: require('../../../assets/sidebar-icons/request-failed.png'),
  cancelled: requestStateImages.cancelled,
} satisfies Readonly<Record<string, ImageSourcePropType>>;

export const inviteEnterImage: ImageSourcePropType = require('../../../assets/sidebar-icons/invite-enter.png');

export const inviteGiftImage: ImageSourcePropType = require('../../../assets/sidebar-icons/invite-gift.png');

export const roleIconImages: Readonly<Record<'guest' | 'client' | 'worker', ImageSourcePropType>> = {
  guest: require('../../../assets/sidebar-icons/role-guest.png'),
  client: require('../../../assets/sidebar-icons/role-client.png'),
  worker: require('../../../assets/sidebar-icons/role-worker.png'),
};

export function sidebarIconImageFor(id: string): ImageSourcePropType | undefined {
  return Object.prototype.hasOwnProperty.call(sidebarIconImages, id) ? sidebarIconImages[id as keyof typeof sidebarIconImages] : undefined;
}

export function serviceIconImage(id: ServiceCategoryId): ImageSourcePropType {
  return sidebarIconImages[id];
}

export const meIconImages = {
  role: require('../../../assets/sidebar-icons/me-role.png') as ImageSourcePropType,
  settings: require('../../../assets/sidebar-icons/me-settings.png') as ImageSourcePropType,
  help: require('../../../assets/sidebar-icons/me-help.png') as ImageSourcePropType,
  kael: require('../../../assets/sidebar-icons/me-kael.png') as ImageSourcePropType,
  notifications: require('../../../assets/sidebar-icons/me-notifications.png') as ImageSourcePropType,
  profile: require('../../../assets/sidebar-icons/me-profile.png') as ImageSourcePropType,
  security: require('../../../assets/sidebar-icons/me-security.png') as ImageSourcePropType,
};

export const workerServiceImages: Readonly<Record<DispatchServiceId, ImageSourcePropType>> = {
  electric: sidebarIconImages.electric,
  water: sidebarIconImages.plumbing,
  aircon: sidebarIconImages.aircon,
  'house-cleaning': sidebarIconImages['house-cleaning'],
  sofa: sidebarIconImages['sofa-cleaning'],
  'minor-repair': sidebarIconImages['minor-repair'],
  paint: sidebarIconImages['minor-repair'],
  other: sidebarIconImages.other,
};

export const areaRadiusImage: ImageSourcePropType = require('../../../assets/sidebar-icons/area-radius.png');

export type PayoutIconId = 'cash' | 'receipt' | 'bank' | 'approval' | 'qr' | 'wait' | 'hold' | 'alert' | 'reload';

export const payoutIconImages: Readonly<Record<PayoutIconId, ImageSourcePropType>> = {
  cash: require('../../../assets/sidebar-icons/payout-cash.png'),
  receipt: require('../../../assets/sidebar-icons/payout-receipt.png'),
  bank: require('../../../assets/sidebar-icons/payout-bank.png'),
  approval: require('../../../assets/sidebar-icons/payout-shield.png'),
  qr: require('../../../assets/sidebar-icons/payout-qr.png'),
  wait: require('../../../assets/sidebar-icons/payout-wait.png'),
  hold: require('../../../assets/sidebar-icons/payout-hold.png'),
  alert: require('../../../assets/sidebar-icons/payout-alert.png'),
  reload: require('../../../assets/sidebar-icons/payout-reload.png'),
};
