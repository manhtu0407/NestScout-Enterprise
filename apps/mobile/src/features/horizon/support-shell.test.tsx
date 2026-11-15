import { render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import { horizonLayout } from '@/theme/layout';
import { horizonColors } from '@/theme/palette';
import { SupportShell } from './support-shell';

test('the header takes its own row above the scroller, so scrolled rows are clipped below it', async () => {
  await render(<SupportShell title="Cài đặt" onBack={jest.fn()}><Text>Hàng đầu</Text></SupportShell>);
  const scroll = screen.getByTestId('support-shell-scroll');
  const title = screen.getByText('Cài đặt');
  const header = screen.getByTestId('support-shell-header');
  expect(StyleSheet.flatten(title.props.style).position).toBeUndefined();
  expect(StyleSheet.flatten(header.props.style)).toMatchObject({ backgroundColor: horizonColors.bg, zIndex: horizonLayout.supportScreens.headerLayer });
  expect(StyleSheet.flatten(scroll.props.style)).toMatchObject({ flex: 1 });
  expect(StyleSheet.flatten(scroll.props.style).position).toBeUndefined();
  expect(StyleSheet.flatten(scroll.props.contentContainerStyle).position).toBeUndefined();
});

test('the scroller lifts fields above the keyboard on screens that hold inputs', async () => {
  await render(<SupportShell title="Hồ sơ" onBack={jest.fn()}><Text>Nội dung</Text></SupportShell>);
  expect(screen.getByTestId('support-shell-scroll').props.automaticallyAdjustKeyboardInsets).toBe(true);
});
