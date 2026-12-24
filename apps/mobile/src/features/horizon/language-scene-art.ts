import type { ImageSourcePropType } from 'react-native';

import type { Language } from '@/lib/preferences';

export type SceneMotion = 'rise' | 'drive-right' | 'drive-left' | 'blow' | 'fall';

export type SceneLayer = Readonly<{
  id: string;
  source: ImageSourcePropType;
  aspect: number;
  span: number;
  x: number;
  lift: number;
  order: number;
  motion: SceneMotion;
  mirrored?: boolean;
}>;

export type SceneArt = Readonly<{ distance: SceneLayer; layers: readonly SceneLayer[] }>;

const bamboo = { source: require('../../../assets/language-scene/bamboo.png'), aspect: 760 / 767, motion: 'rise' } as const;
const lotus = { source: require('../../../assets/language-scene/lotus.png'), aspect: 960 / 569, motion: 'rise' } as const;
const petalRound = { source: require('../../../assets/language-scene/petal-round.png'), aspect: 72 / 80, motion: 'fall' } as const;
const petalLong = { source: require('../../../assets/language-scene/petal-long.png'), aspect: 72 / 85, motion: 'fall' } as const;
const petalFolded = { source: require('../../../assets/language-scene/petal-folded.png'), aspect: 72 / 74, motion: 'fall' } as const;

const vietnam: SceneArt = {
  distance: { id: 'bay', source: require('../../../assets/language-scene/bay-islands.png'), aspect: 1440 / 370, span: 1.5, x: -0.25, lift: 0.46, order: 0, motion: 'rise' },
  layers: [
    { id: 'pavilion', source: require('../../../assets/language-scene/literature-pavilion.png'), aspect: 640 / 666, span: 0.46, x: 0.13, lift: 0.33, order: 1, motion: 'rise' },
    { id: 'pagoda', source: require('../../../assets/language-scene/one-pillar-pagoda.png'), aspect: 600 / 684, span: 0.42, x: 0.56, lift: 0.27, order: 2, motion: 'rise' },
    { ...bamboo, id: 'bamboo-left', span: 0.76, x: -0.42, lift: 0.24, order: 3 },
    { ...bamboo, id: 'bamboo-right', span: 0.64, x: 0.74, lift: 0.24, order: 4, mirrored: true },
    { id: 'motorbike', source: require('../../../assets/language-scene/flower-motorbike.png'), aspect: 640 / 544, span: 0.42, x: 0.04, lift: 0.2, order: 3, motion: 'drive-right' },
    { id: 'cyclo', source: require('../../../assets/language-scene/cyclo.png'), aspect: 720 / 514, span: 0.48, x: 0.47, lift: 0.16, order: 4, motion: 'drive-left' },
    { ...lotus, id: 'lotus-left', span: 0.62, x: -0.16, lift: -0.07, order: 5 },
    { ...lotus, id: 'lotus-middle', span: 0.54, x: 0.28, lift: -0.13, order: 6, mirrored: true },
    { ...lotus, id: 'lotus-right', span: 0.6, x: 0.58, lift: -0.07, order: 7 },
    { id: 'hat', source: require('../../../assets/language-scene/conical-hat.png'), aspect: 300 / 275, span: 0.24, x: 0.6, lift: 1.2, order: 5, motion: 'blow' },
    { ...petalRound, id: 'petal-one', span: 0.05, x: 0.16, lift: 0.1, order: 1 },
    { ...petalLong, id: 'petal-two', span: 0.045, x: 0.82, lift: 0.42, order: 2 },
    { ...petalFolded, id: 'petal-three', span: 0.04, x: 0.44, lift: 0.26, order: 4 },
    { ...petalLong, id: 'petal-four', span: 0.035, x: 0.3, lift: 0.56, order: 6 },
    { ...petalRound, id: 'petal-five', span: 0.04, x: 0.68, lift: 0.02, order: 7 },
  ],
};

const maple = { source: require('../../../assets/language-scene/maple-tree.png'), aspect: 700 / 720, motion: 'rise' } as const;
const tulips = { source: require('../../../assets/language-scene/tulips.png'), aspect: 960 / 363, motion: 'rise' } as const;
const leafRed = { source: require('../../../assets/language-scene/leaf-red.png'), aspect: 84 / 100, motion: 'fall' } as const;
const leafOrange = { source: require('../../../assets/language-scene/leaf-orange.png'), aspect: 84 / 95, motion: 'fall' } as const;
const leafGold = { source: require('../../../assets/language-scene/leaf-gold.png'), aspect: 84 / 101, motion: 'fall' } as const;

const newYork: SceneArt = {
  distance: { id: 'skyline', source: require('../../../assets/language-scene/manhattan-skyline.png'), aspect: 1440 / 508, span: 1.5, x: -0.25, lift: 0.46, order: 0, motion: 'rise' },
  layers: [
    { id: 'bridge', source: require('../../../assets/language-scene/brooklyn-bridge.png'), aspect: 760 / 725, span: 0.84, x: 0.24, lift: 0.24, order: 1, motion: 'rise' },
    { id: 'statue', source: require('../../../assets/language-scene/liberty-statue.png'), aspect: 420 / 1144, span: 0.27, x: 0.14, lift: 0.3, order: 2, motion: 'rise' },
    { ...maple, id: 'maple-left', span: 0.62, x: -0.38, lift: 0.24, order: 3 },
    { ...maple, id: 'maple-right', span: 0.54, x: 0.78, lift: 0.24, order: 4, mirrored: true },
    { id: 'taxi', source: require('../../../assets/language-scene/yellow-taxi.png'), aspect: 720 / 232, span: 0.54, x: 0.03, lift: 0.2, order: 3, motion: 'drive-right' },
    { id: 'cyclist', source: require('../../../assets/language-scene/city-cyclist.png'), aspect: 640 / 651, span: 0.38, x: 0.56, lift: 0.14, order: 4, motion: 'drive-left' },
    { ...tulips, id: 'tulips-left', span: 0.66, x: -0.16, lift: -0.03, order: 5 },
    { ...tulips, id: 'tulips-middle', span: 0.58, x: 0.26, lift: -0.06, order: 6, mirrored: true },
    { ...tulips, id: 'tulips-right', span: 0.64, x: 0.56, lift: -0.03, order: 7 },
    { id: 'pigeon', source: require('../../../assets/language-scene/pigeon.png'), aspect: 320 / 353, span: 0.22, x: 0.6, lift: 1.2, order: 5, motion: 'blow' },
    { ...leafRed, id: 'leaf-one', span: 0.055, x: 0.16, lift: 0.1, order: 1 },
    { ...leafGold, id: 'leaf-two', span: 0.05, x: 0.82, lift: 0.42, order: 2 },
    { ...leafOrange, id: 'leaf-three', span: 0.045, x: 0.44, lift: 0.26, order: 4 },
    { ...leafGold, id: 'leaf-four', span: 0.04, x: 0.3, lift: 0.56, order: 6 },
    { ...leafRed, id: 'leaf-five', span: 0.045, x: 0.68, lift: 0.02, order: 7 },
  ],
};

export const languageScenes: Readonly<Record<Language, SceneArt>> = { vi: vietnam, en: newYork };
