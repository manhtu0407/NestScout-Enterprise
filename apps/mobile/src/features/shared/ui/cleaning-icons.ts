import { createLucideIcon } from 'lucide-react-native';

const sparkle = (x: number, y: number, r: number) => {
  const k = r / 5;
  return `M${x} ${y - r}Q${x + k} ${y - k} ${x + r} ${y}Q${x + k} ${y + k} ${x} ${y + r}Q${x - k} ${y + k} ${x - r} ${y}Q${x - k} ${y - k} ${x} ${y - r}z`;
};

export const HouseClean = createLucideIcon('house-clean', [
  ['path', { d: 'M3 12.5a1.5 1.5 0 0 1 .55-1.16l5.5-4.6a1.5 1.5 0 0 1 1.9 0l5.5 4.6a1.5 1.5 0 0 1 .55 1.16v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 19.5z', key: 'house' }],
  ['path', { d: 'M8 21v-4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v4', key: 'door' }],
  ['path', { d: sparkle(19.5, 4.5, 3), key: 'sparkle' }],
  ['path', { d: 'M22 10v2', key: 'glint-v' }],
  ['path', { d: 'M21 11h2', key: 'glint-h' }],
]);

export const SofaClean = createLucideIcon('sofa-clean', [
  ['path', { d: 'M4 13v-2a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v2', key: 'back' }],
  ['path', { d: 'M2 17.5A1.5 1.5 0 0 0 3.5 19h15a1.5 1.5 0 0 0 1.5-1.5v-3a1.5 1.5 0 0 0-3 0V16H5v-1.5a1.5 1.5 0 0 0-3 0z', key: 'seat' }],
  ['path', { d: 'M11 9v7', key: 'seam' }],
  ['path', { d: 'M4.5 19v2', key: 'leg-l' }],
  ['path', { d: 'M17.5 19v2', key: 'leg-r' }],
  ['path', { d: sparkle(20.5, 4, 2.5), key: 'sparkle' }],
  ['path', { d: 'M15.5 3.5v2', key: 'glint-v' }],
  ['path', { d: 'M14.5 4.5h2', key: 'glint-h' }],
]);
