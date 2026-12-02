import { render, screen } from '@testing-library/react-native';

import { edgeBlurStyle, ScrollEdgeFade } from './scroll-edge-fade';

test('the blur runs from the covered edge toward the content', () => {
  expect(edgeBlurStyle('top', 0.25)).toMatchObject({ maskImage: 'linear-gradient(to bottom, #000 25%, transparent 100%)' });
  expect(edgeBlurStyle('bottom', 0.5)).toMatchObject({ maskImage: 'linear-gradient(to top, #000 50%, transparent 100%)' });
});

test('native platforms keep the fade without a browser blur layer', async () => {
  await render(<ScrollEdgeFade testID="edge" edge="top" solid={20} fade={60}/>);
  expect(screen.getByTestId('edge')).toBeTruthy();
  expect(screen.queryByTestId('edge-blur')).toBeNull();
});
