import { requireOptionalNativeModule } from 'expo';
import type { GLView } from 'expo-gl';
import { Platform } from 'react-native';

import type { openKaelScene } from './kael-3d-scene';

export type KaelKit = Readonly<{ View: typeof GLView; open: typeof openKaelScene }>;

export function canShowKael3d(): boolean {
  return Platform.OS === 'web' ? typeof WebGL2RenderingContext !== 'undefined' : requireOptionalNativeModule('ExpoGL') !== null;
}

export async function loadKaelKit(): Promise<KaelKit> {
  const [gl, scene] = await Promise.all([import('expo-gl'), import('./kael-3d-scene')]);
  await scene.loadKaelModel();
  return { View: gl.GLView, open: scene.openKaelScene };
}
