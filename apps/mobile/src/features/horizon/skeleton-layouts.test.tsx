import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Sidebar } from './sidebar';
import { Skeleton, SkeletonBlock } from './skeleton';
import { KaelHomeLoading } from './skeleton-layouts';

const initialMetrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } };

function sidebar(recentLoading?: boolean) {
  return <SafeAreaProvider initialMetrics={initialMetrics}><Sidebar visible onClose={jest.fn()} onNavigate={jest.fn()} mode="client" modePending={false} modeNotice={null} onModeSelect={jest.fn()} onModeCancel={jest.fn()} onDismissModeNotice={jest.fn()} profileName="Nguyễn Minh" recentLoading={recentLoading}/></SafeAreaProvider>;
}

test('a skeleton announces itself as a busy progress indicator with its label', async () => {
  await render(<Skeleton label="Đang tải"><SkeletonBlock width="100%" height={12} radius={6}/></Skeleton>);
  const root = screen.getByLabelText('Đang tải');
  expect(root.props.accessibilityRole).toBe('progressbar');
  expect(root.props['aria-busy']).toBe(true);
});

test('the first-open placeholder keeps the busy label and shows no interactive controls', async () => {
  await render(<SafeAreaProvider initialMetrics={initialMetrics}><KaelHomeLoading label="Starting NestScout"/></SafeAreaProvider>);
  expect(screen.getByLabelText('Starting NestScout')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByPlaceholderText("What's on your home today...?")).toBeNull();
});

test('the sidebar shows the labelled recent placeholder instead of the empty message while loading, and the empty message once loading has finished', async () => {
  const view = await render(sidebar(true));
  expect(screen.getByLabelText('Đang tải cuộc trò chuyện gần đây')).toBeTruthy();
  expect(screen.queryByText(/Chưa có cuộc trò chuyện nào/)).toBeNull();
  await view.unmount();
  await render(sidebar());
  expect(screen.queryByLabelText('Đang tải cuộc trò chuyện gần đây')).toBeNull();
  expect(screen.getByText(/Chưa có cuộc trò chuyện nào/)).toBeTruthy();
});
