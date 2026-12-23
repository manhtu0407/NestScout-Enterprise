export type Position = { latitude: number; longitude: number };

export type PositionResult = { status: 'found'; position: Position } | { status: 'denied' | 'unavailable' | 'coarse' | 'outside' };

export const servedBounds = { south: 10.3, north: 11.2, west: 106.3, east: 107.1 } as const;

const coarseAccuracyMetres = 1000;
const waitMilliseconds = 15000;

export function roundPosition({ latitude, longitude }: Position): Position {
  return { latitude: Math.round(latitude * 1000) / 1000, longitude: Math.round(longitude * 1000) / 1000 };
}

export function isServedPosition({ latitude, longitude }: Position): boolean {
  return latitude >= servedBounds.south && latitude <= servedBounds.north && longitude >= servedBounds.west && longitude <= servedBounds.east;
}

type LocationModule = Pick<typeof import('expo-location'), 'Accuracy' | 'getCurrentPositionAsync' | 'requestForegroundPermissionsAsync'>;

export async function readCurrentPosition(load: () => Promise<LocationModule> = () => import('expo-location')): Promise<PositionResult> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const Location = await load();
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) return { status: 'denied' };
    const found = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>(resolve => { timeout = setTimeout(() => resolve(null), waitMilliseconds); }),
    ]);
    if (found === null) return { status: 'unavailable' };
    if (found.coords.accuracy !== null && found.coords.accuracy > coarseAccuracyMetres) return { status: 'coarse' };
    const position = roundPosition(found.coords);
    return isServedPosition(position) ? { status: 'found', position } : { status: 'outside' };
  } catch {
    return { status: 'unavailable' };
  } finally {
    clearTimeout(timeout);
  }
}
