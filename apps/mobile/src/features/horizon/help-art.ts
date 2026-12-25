import type { ImageSourcePropType } from 'react-native';

import type { TrailGuide } from '@/features/onboarding';

import type { HelpContactId } from './content';

export const helpContactArt: Readonly<Record<HelpContactId, ImageSourcePropType>> = {
  kael: require('../../../assets/horizon/kael-plush-transparent.png'),
  feedback: require('../../../assets/help-art/feedback-note.png'),
  email: require('../../../assets/help-art/email-at.png'),
};

export const helpGuideArt: Readonly<Record<TrailGuide, ImageSourcePropType>> = {
  client: require('../../../assets/sidebar-icons/requests.png'),
  worker: require('../../../assets/sidebar-icons/profile-card.png'),
  guest: require('../../../assets/help-art/intro-compass.png'),
  kael: require('../../../assets/horizon/kael-plush-transparent.png'),
};

export const helpFaqArt: ImageSourcePropType = require('../../../assets/help-art/faq-book.png');
