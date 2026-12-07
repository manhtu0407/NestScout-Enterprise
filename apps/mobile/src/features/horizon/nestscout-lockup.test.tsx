import { render, screen } from '@testing-library/react-native';

import { NestScoutLockup } from './nestscout-lockup';

test('the lockup is one accessible header holding the NestScout wordmark', async () => {
  await render(<NestScoutLockup label="NestScout Horizon" replayKey={0}/>);
  const lockup = screen.getByRole('header');
  expect(lockup.props.accessibilityLabel).toBe('NestScout Horizon');
  expect(screen.getByTestId('nestscout-wordmark', { includeHiddenElements: true }).props.children).toBe('NestScout');
});
