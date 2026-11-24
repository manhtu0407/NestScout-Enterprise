import { render, screen } from '@testing-library/react-native';
import { EnvironmentIndicator } from './environment-indicator';

test('the local indicator never appears in a production build', async () => {
  const dev = Object.getOwnPropertyDescriptor(globalThis, '__DEV__');
  const target = process.env.EXPO_PUBLIC_NESTSCOUT_TARGET;
  try {
    process.env.EXPO_PUBLIC_NESTSCOUT_TARGET = 'local';
    Object.defineProperty(globalThis, '__DEV__', { configurable: true, value: false });
    const view = await render(<EnvironmentIndicator />);
    expect(screen.queryByText('LOCAL TEST ENVIRONMENT')).toBeNull();
    Object.defineProperty(globalThis, '__DEV__', { configurable: true, value: true });
    await view.rerender(<EnvironmentIndicator />);
    expect(screen.getByText('LOCAL TEST ENVIRONMENT')).toBeTruthy();
    process.env.EXPO_PUBLIC_NESTSCOUT_TARGET = 'testflight';
    await view.rerender(<EnvironmentIndicator />);
    expect(screen.queryByText('LOCAL TEST ENVIRONMENT')).toBeNull();
  } finally {
    if (dev) Object.defineProperty(globalThis, '__DEV__', dev);
    if (target === undefined) delete process.env.EXPO_PUBLIC_NESTSCOUT_TARGET;
    else process.env.EXPO_PUBLIC_NESTSCOUT_TARGET = target;
  }
});
