import type { SidebarItem } from './content';

export function foldSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLocaleLowerCase('vi')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchingItems(items: readonly SidebarItem[], query: string): SidebarItem[] {
  const needle = foldSearchText(query);
  if (needle === '') return [];
  return items.filter(item => foldSearchText(item.title).includes(needle));
}
