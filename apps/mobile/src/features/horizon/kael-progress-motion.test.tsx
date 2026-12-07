import { render, screen } from '@testing-library/react-native';
import { progressForPhase } from './kael-progress';
import { KaelProgressSheet } from './kael-progress-sheet';

test('the progress sheet shows a spinner while a request is in progress and none without one', async () => {
  const view = await render(<KaelProgressSheet open progress={progressForPhase('matching')} bottomOffset={0} onClose={jest.fn()}/>);
  expect(screen.getByLabelText('Đang tiến hành')).toBeTruthy();
  await view.rerender(<KaelProgressSheet open progress={progressForPhase('completed')} bottomOffset={0} onClose={jest.fn()}/>);
  expect(screen.getByLabelText('Công việc đã hoàn tất, chưa xác nhận thanh toán')).toBeTruthy();
  expect(screen.getByText('Bước 8 / 8 · Chưa xác nhận thanh toán')).toBeTruthy();
  await view.rerender(<KaelProgressSheet open progress={null} bottomOffset={0} onClose={jest.fn()}/>);
  expect(screen.queryByLabelText('Đang tiến hành')).toBeNull();
});
