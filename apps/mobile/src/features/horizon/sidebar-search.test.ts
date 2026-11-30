import { foldSearchText, matchingItems } from './sidebar-search';

const items = [
  { id: 'water', title: 'Sửa nước', icon: 'drop' },
  { id: 'house-cleaning', title: 'Vệ sinh nhà', icon: 'houseClean' },
  { id: 'electric', title: 'Sửa điện', icon: 'bolt' },
] as const;

test('search ignores Vietnamese accents, case and extra spaces', () => {
  expect(foldSearchText('  Vệ   SINH Nhà ')).toBe('ve sinh nha');
  expect(foldSearchText('Đổi vai trò')).toBe('doi vai tro');
});

test('menu items match typed text with or without accents', () => {
  expect(matchingItems(items, 'sua').map(item => item.id)).toEqual(['water', 'electric']);
  expect(matchingItems(items, 've sinh').map(item => item.id)).toEqual(['house-cleaning']);
  expect(matchingItems(items, 'điện').map(item => item.id)).toEqual(['electric']);
});

test('an empty query lists no menu items', () => {
  expect(matchingItems(items, '   ')).toEqual([]);
});
