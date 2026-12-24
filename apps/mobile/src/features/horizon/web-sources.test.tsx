import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';

import { CitedReply } from './cited-reply';
import { replySources, withoutAddresses, withoutWebSourceMarkers } from './web-sources';

const block = '\n\nNguồn web đã tra cứu:\n- [Biểu giá điện](https://www.example.test/gia "kael-web 2026-11-01")\n- [Hướng dẫn](https://other.example.test/b "kael-web")';
const text = `Đây là thông tin mình tìm được.${block}`;

test('turns the trailing source block into badges that open the searched page at once', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await render(<CitedReply text={text} style={undefined} streaming={false}/>);
  expect(screen.queryByText(/kael-web|Nguồn web đã tra cứu/)).toBeNull();
  expect(screen.getByText('Nguồn trên web, chưa kiểm chứng')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Nguồn: example.test'));
  expect(open.mock.calls).toEqual([['https://www.example.test/gia']]);
  await fireEvent.press(screen.getByLabelText('Nguồn: other.example.test'));
  expect(open).toHaveBeenLastCalledWith('https://other.example.test/b');
  open.mockRestore();
});

test('two pages of one site are told apart by their titles', async () => {
  await render(<CitedReply text={text.replace('https://other.example.test/b', 'https://example.test/b')} style={undefined} streaming={false}/>);
  expect(screen.getByLabelText('Nguồn: example.test · Biểu giá điện')).toBeTruthy();
  expect(screen.getByLabelText('Nguồn: example.test · Hướng dẫn')).toBeTruthy();
});

test('keeps badges back while the reply is still streaming', async () => {
  await render(<CitedReply text={text} style={undefined} streaming/>);
  expect(screen.queryByLabelText('Nguồn: example.test')).toBeNull();
});

test('leaves titled links, code, unsafe addresses and blocks inside the answer as written', () => {
  for (const untouched of [
    'Xem [trang này](https://example.test/a).',
    'Trả lời\n\nNguồn web đã tra cứu:\n- [Không dấu](https://example.test/a)',
    'Trả lời\n\nNguồn web đã tra cứu:\n- [Không an toàn](http://example.test/a "kael-web")',
    'Trả lời\n\nNguồn web đã tra cứu:\n- [Mật khẩu](https://user:secret@example.test/a "kael-web")',
    `${text}\n\nĐoạn trả lời tiếp theo.`,
    '- [Hướng dẫn](https://mot.test/a)\n- [Bảng giá](https://hai.test/b)',
    'Gõ `https://mot.test`',
    '```\nhttps://mot.test\n```',
    'Nguồn: http://mot.test',
    '[1]: https://mot.test/a\n\nXem [bài][1]',
  ]) expect(replySources(untouched)).toEqual({ body: untouched, named: [], searched: [] });
});

test('copied text keeps the links without the internal marker', () => {
  expect(withoutWebSourceMarkers(text)).toBe('Đây là thông tin mình tìm được.\n\nNguồn web đã tra cứu:\n- [Biểu giá điện](https://www.example.test/gia)\n- [Hướng dẫn](https://other.example.test/b)');
});

test('pages the answer lists as sources leave the text and become badges', () => {
  for (const [written, body, domains] of [
    ['Giá tham khảo. Nguồn: https://www.mot.test/a · https://hai.test/b.html.\n\nCuối.', 'Giá tham khảo.\n\nCuối.', ['mot.test', 'hai.test']],
    ['Nên vệ sinh.\n\n**Nguồn:**\n- [Bài một](https://mot.test/a)\n- https://hai.test/b', 'Nên vệ sinh.', ['mot.test', 'hai.test']],
    ['Đọc thêm:\n- https://mot.test/a\n- https://mot.test/a', 'Đọc thêm:', ['mot.test']],
  ] as const) {
    const { body: left, named } = replySources(written);
    expect({ left, domains: named.map(source => source.domain) }).toEqual({ left: body, domains });
  }
});

test('read-aloud and passage selection get site names, never addresses', () => {
  expect(withoutAddresses(`Xem https://www.mot.test/a_(b) và [bảng giá](https://hai.test/x). Nguồn: https://ba.test/c${block}`)).toBe('Xem mot.test và bảng giá.');
});

test('an address inside a sentence is shortened to the site it really opens', () => {
  expect(replySources('Xem https://www.mot.test/a_(b), rồi gọi thợ.').body).toBe('Xem [mot.test](<https://www.mot.test/a_(b)>), rồi gọi thợ.');
  expect(replySources('Xem [https://mot.test](https://hai.test/x).').body).toBe('Xem [hai.test](https://hai.test/x).');
});
