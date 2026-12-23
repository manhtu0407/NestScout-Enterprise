import * as Location from 'expo-location';

import { readCurrentPosition } from './current-position';

jest.mock('expo-location', () => ({ Accuracy: { Balanced: 3 }, requestForegroundPermissionsAsync: jest.fn(), getCurrentPositionAsync: jest.fn() }));

const permission = jest.mocked(Location.requestForegroundPermissionsAsync);
const current = jest.mocked(Location.getCurrentPositionAsync);
const load = async () => Location;
const at = (latitude: number, longitude: number, accuracy: number | null = 20) => ({ coords: { latitude, longitude, accuracy }, timestamp: 0 }) as Location.LocationObject;

beforeEach(() => {
  jest.clearAllMocks();
  permission.mockResolvedValue({ granted: true } as Location.LocationPermissionResponse);
});

test('a position is rounded before it leaves the device', async () => {
  current.mockResolvedValue(at(10.73456, 106.72049));
  await expect(readCurrentPosition(load)).resolves.toEqual({ status: 'found', position: { latitude: 10.735, longitude: 106.72 } });
});

test('a refusal never reads the position', async () => {
  permission.mockResolvedValue({ granted: false } as Location.LocationPermissionResponse);
  await expect(readCurrentPosition(load)).resolves.toEqual({ status: 'denied' });
  expect(current).not.toHaveBeenCalled();
});

test('an imprecise, distant or failed position is not used', async () => {
  current.mockResolvedValueOnce(at(10.7, 106.7, 4000)).mockResolvedValueOnce(at(21.03, 105.85)).mockRejectedValueOnce(new Error('off'));
  await expect(readCurrentPosition(load)).resolves.toEqual({ status: 'coarse' });
  await expect(readCurrentPosition(load)).resolves.toEqual({ status: 'outside' });
  await expect(readCurrentPosition(load)).resolves.toEqual({ status: 'unavailable' });
});

test('a position that never arrives stops waiting', async () => {
  jest.useFakeTimers();
  try {
    current.mockReturnValue(new Promise(() => undefined));
    const result = readCurrentPosition(load);
    await jest.advanceTimersByTimeAsync(15000);
    await expect(result).resolves.toEqual({ status: 'unavailable' });
  } finally {
    jest.useRealTimers();
  }
});

test('an app build without the location module falls back instead of crashing', async () => {
  await expect(readCurrentPosition(async () => { throw new Error('Cannot find native module'); })).resolves.toEqual({ status: 'unavailable' });
});
