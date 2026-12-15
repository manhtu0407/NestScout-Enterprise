function driverOn(os: 'web' | 'ios' | 'android'): boolean {
  jest.resetModules();
  jest.doMock('react-native', () => ({ Platform: { OS: os } }));
  return (jest.requireActual('./native-driver') as { nativeDriver: boolean }).nativeDriver;
}

afterEach(() => {
  jest.dontMock('react-native');
  jest.resetModules();
});

test('the native driver is requested only where a native animated module exists', () => {
  expect(driverOn('web')).toBe(false);
  expect(driverOn('ios')).toBe(true);
  expect(driverOn('android')).toBe(true);
});
