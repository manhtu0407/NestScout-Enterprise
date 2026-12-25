import type { ImageSourcePropType } from 'react-native';

import type { TrailArt } from './trail-stops';

export const trailArt: Readonly<Record<TrailArt, ImageSourcePropType>> = {
  messages: require('../../../assets/settings-art/messages.png'),
  photo: require('../../../assets/kael-stickers/photo.png'),
  kael: require('../../../assets/sidebar-icons/me-kael.png'),
  secure: require('../../../assets/kael-stickers/secure.png'),
  share: require('../../../assets/settings-art/ai-share.png'),
  love: require('../../../assets/kael-stickers/love.png'),
  requests: require('../../../assets/sidebar-icons/requests.png'),
  steps: require('../../../assets/sidebar-icons/progress-clock.png'),
  price: require('../../../assets/kael-stickers/quote.png'),
  agree: require('../../../assets/kael-stickers/done.png'),
  profile: require('../../../assets/sidebar-icons/profile-card.png'),
  idea: require('../../../assets/kael-stickers/idea.png'),
  area: require('../../../assets/sidebar-icons/areas-map.png'),
  offers: require('../../../assets/sidebar-icons/jobs-incoming.png'),
  notify: require('../../../assets/kael-stickers/notify.png'),
  wallet: require('../../../assets/sidebar-icons/earnings-wallet.png'),
  pay: require('../../../assets/kael-stickers/payment.png'),
  services: require('../../../assets/sidebar-icons/house-cleaning.png'),
  person: require('../../../assets/sidebar-icons/me-profile.png'),
  roles: require('../../../assets/kael-guide-art/decide-signpost.png'),
  celebrate: require('../../../assets/kael-stickers/celebrate.png'),
  hello: require('../../../assets/kael-stickers/hello.png'),
};
