import { fireEvent, render, screen } from '@testing-library/react-native';

import { workerKaelPrompts } from './worker-kael';
import { WorkerKaelScreen } from './worker-kael-screen';

test('each suggestion hands its prefilled question to the host and the chat button opens an empty conversation', async () => {
  const onAsk = jest.fn();
  await render(<WorkerKaelScreen onBack={jest.fn()} onAsk={onAsk} />);
  for (const item of workerKaelPrompts) {
    await fireEvent.press(screen.getByLabelText(`${item.title}, ${item.detail}`));
    expect(onAsk).toHaveBeenLastCalledWith(item.prompt);
  }
  await fireEvent.press(screen.getByLabelText('Trò chuyện với Kael'));
  expect(onAsk).toHaveBeenLastCalledWith('');
});
