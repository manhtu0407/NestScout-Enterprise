import type { ImageSourcePropType } from 'react-native';

import type { CommunityStickerId } from './community-model';

export const myPostsIconImage: ImageSourcePropType = require('../../../assets/community-art/my-posts.png');
export const photoToolImage: ImageSourcePropType = require('../../../assets/community-art/photo.png');
export const stickerToolImage: ImageSourcePropType = require('../../../assets/community-art/sticker.png');

export const stickerImages: Readonly<Record<CommunityStickerId, ImageSourcePropType>> = {
  hello: require('../../../assets/kael-stickers/hello.png'),
  happy: require('../../../assets/kael-stickers/happy.png'),
  laugh: require('../../../assets/kael-stickers/laugh.png'),
  wink: require('../../../assets/kael-stickers/wink.png'),
  love: require('../../../assets/kael-stickers/love.png'),
  'send-heart': require('../../../assets/kael-stickers/send-heart.png'),
  shy: require('../../../assets/kael-stickers/shy.png'),
  wow: require('../../../assets/kael-stickers/wow.png'),
  surprised: require('../../../assets/kael-stickers/surprised.png'),
  thinking: require('../../../assets/kael-stickers/thinking.png'),
  question: require('../../../assets/kael-stickers/question.png'),
  sleepy: require('../../../assets/kael-stickers/sleepy.png'),
  sad: require('../../../assets/kael-stickers/sad.png'),
  cry: require('../../../assets/kael-stickers/cry.png'),
  angry: require('../../../assets/kael-stickers/angry.png'),
  sorry: require('../../../assets/kael-stickers/sorry.png'),
  nervous: require('../../../assets/kael-stickers/nervous.png'),
  dizzy: require('../../../assets/kael-stickers/dizzy.png'),
  cool: require('../../../assets/kael-stickers/cool.png'),
  calm: require('../../../assets/kael-stickers/calm.png'),
  idea: require('../../../assets/kael-stickers/idea.png'),
  done: require('../../../assets/kael-stickers/done.png'),
  no: require('../../../assets/kael-stickers/no.png'),
  celebrate: require('../../../assets/kael-stickers/celebrate.png'),
  music: require('../../../assets/kael-stickers/music.png'),
  wait: require('../../../assets/kael-stickers/wait.png'),
  notify: require('../../../assets/kael-stickers/notify.png'),
  secure: require('../../../assets/kael-stickers/secure.png'),
  gift: require('../../../assets/kael-stickers/gift.png'),
  rating: require('../../../assets/kael-stickers/rating.png'),
  quote: require('../../../assets/kael-stickers/quote.png'),
  payment: require('../../../assets/kael-stickers/payment.png'),
  plumbing: require('../../../assets/kael-stickers/plumbing.png'),
  electric: require('../../../assets/kael-stickers/electric.png'),
  cleaning: require('../../../assets/kael-stickers/cleaning.png'),
  aircon: require('../../../assets/kael-stickers/aircon.png'),
  photo: require('../../../assets/kael-stickers/photo.png'),
};
