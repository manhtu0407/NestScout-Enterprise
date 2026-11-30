import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';

import { CitedReply } from './cited-reply';
import { splitWebSources, withoutWebSourceMarkers } from './web-sources';

const block = '\n\nNguồn web đã tra cứu:\n- [Biểu giá điện](https://www.example.test/gia "kael-web 2026-11-01")\n- [Hướng dẫn](https://other.example.test/b "kael-web")';
const text = `Đây là thông tin mình tìm được.${block}`;

test('turns the trailing source block into chips that open the searched page', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await render(<CitedReply text={text} style={undefined} streaming={false}/>);
  expect(screen.queryByText(/kael-web|Nguồn web đã tra cứu/)).toBeNull();
  await fireEvent.press(screen.getByLabelText('Nguồn: example.test'));
  expect(screen.getByText('Nguồn trên web, chưa kiểm chứng')).toBeTruthy();
  expect(screen.getByText('Biểu giá điện')).toBeTruthy();
  expect(screen.getByText('example.test · 2026-11-01')).toBeTruthy();
  await fireEvent.press(screen.getByText('Mở trang nguồn'));
  expect(open).toHaveBeenCalledWith('https://www.example.test/gia');
  await fireEvent.press(screen.getByLabelText('Nguồn: other.example.test'));
  expect(screen.getByText('other.example.test · Không rõ ngày')).toBeTruthy();
  open.mockRestore();
});

test('keeps chips back while the reply is still streaming', async () => {
  await render(<CitedReply text={text} style={undefined} streaming/>);
  expect(screen.queryByLabelText('Nguồn: example.test')).toBeNull();
});

test('leaves ordinary links, unsafe addresses and blocks inside the answer as written', () => {
  for (const untouched of [
    'Xem [trang này](https://example.test/a).',
    'Trả lời\n\nNguồn web đã tra cứu:\n- [Không dấu](https://example.test/a)',
    'Trả lời\n\nNguồn web đã tra cứu:\n- [Không an toàn](http://example.test/a "kael-web")',
    'Trả lời\n\nNguồn web đã tra cứu:\n- [Mật khẩu](https://user:secret@example.test/a "kael-web")',
    `${text}\n\nĐoạn trả lời tiếp theo.`,
  ]) expect(splitWebSources(untouched)).toEqual({ body: untouched, sources: [] });
});

test('copied text keeps the links without the internal marker', () => {
  expect(withoutWebSourceMarkers(text)).toBe('Đây là thông tin mình tìm được.\n\nNguồn web đã tra cứu:\n- [Biểu giá điện](https://www.example.test/gia)\n- [Hướng dẫn](https://other.example.test/b)');
});
