import type { ImageSourcePropType } from 'react-native';

export type SettingsArtId = 'push' | 'quotes' | 'messages' | 'promotions' | 'language' | 'appearance' | 'reduce-motion' | 'location' | 'ai-share' | 'export-data' | 'clear-history' | 'delete-account' | 'terms' | 'privacy' | 'version';

export const settingsArt: Readonly<Record<SettingsArtId, ImageSourcePropType>> = {
  push: require('../../../assets/settings-art/push.png'),
  quotes: require('../../../assets/settings-art/quotes.png'),
  messages: require('../../../assets/settings-art/messages.png'),
  promotions: require('../../../assets/settings-art/promotions.png'),
  language: require('../../../assets/settings-art/language.png'),
  appearance: require('../../../assets/settings-art/appearance.png'),
  'reduce-motion': require('../../../assets/settings-art/reduce-motion.png'),
  location: require('../../../assets/settings-art/location.png'),
  'ai-share': require('../../../assets/settings-art/ai-share.png'),
  'export-data': require('../../../assets/settings-art/export-data.png'),
  'clear-history': require('../../../assets/settings-art/clear-history.png'),
  'delete-account': require('../../../assets/settings-art/delete-account.png'),
  terms: require('../../../assets/settings-art/terms.png'),
  privacy: require('../../../assets/settings-art/privacy.png'),
  version: require('../../../assets/settings-art/release.png'),
};
