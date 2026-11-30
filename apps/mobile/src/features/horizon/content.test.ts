import { quickServices } from './content';

test('every service in the menu has its own icon', () => {
  const icons = quickServices.map(service => service.icon);
  expect(new Set(icons).size).toBe(icons.length);
  expect(quickServices.find(service => service.id === 'aircon')?.icon).toBe('aircon');
  expect(quickServices.find(service => service.id === 'house-cleaning')?.icon).toBe('houseClean');
  expect(quickServices.find(service => service.id === 'sofa-cleaning')?.icon).toBe('sofaClean');
});
