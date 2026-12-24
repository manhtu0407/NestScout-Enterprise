import type { ImageSourcePropType } from 'react-native';

export const notificationArt = {
  alert: require('../../../assets/notification-art/alert.png'),
  arrived: require('../../../assets/notification-art/arrived.png'),
  assigned: require('../../../assets/notification-art/assigned.png'),
  completed: require('../../../assets/notification-art/completed.png'),
  debt: require('../../../assets/notification-art/debt.png'),
  enRoute: require('../../../assets/notification-art/en-route.png'),
  hello: require('../../../assets/notification-art/hello.png'),
  offered: require('../../../assets/notification-art/offered.png'),
  paused: require('../../../assets/notification-art/paused.png'),
  quote: require('../../../assets/notification-art/quote.png'),
  refund: require('../../../assets/notification-art/refund.png'),
  rejected: require('../../../assets/notification-art/rejected.png'),
  released: require('../../../assets/notification-art/released.png'),
  resumed: require('../../../assets/notification-art/resumed.png'),
  review: require('../../../assets/notification-art/review.png'),
  revision: require('../../../assets/notification-art/revision.png'),
  schedule: require('../../../assets/notification-art/schedule.png'),
  scheduleAgreed: require('../../../assets/notification-art/schedule-agreed.png'),
  scheduleDeclined: require('../../../assets/notification-art/schedule-declined.png'),
  scope: require('../../../assets/notification-art/scope.png'),
  signature: require('../../../assets/notification-art/signature.png'),
  submitted: require('../../../assets/notification-art/submitted.png'),
  waiting: require('../../../assets/notification-art/waiting.png'),
  working: require('../../../assets/notification-art/working.png'),
} satisfies Readonly<Record<string, ImageSourcePropType>>;

export type NotificationArt = keyof typeof notificationArt;
