import { cloneElement } from 'react';
import type { ReactElement } from 'react';
import { act, render } from '@testing-library/react-native';
import { horizonLayout } from '@/theme/layout';
import { CitedReply } from './cited-reply';
import { KaelStreamingText } from './kael-streaming-text';

const refreshMs = horizonLayout.kaelRichReply.refreshMs;

jest.setTimeout(60000);

const snapshot = async (element: ReactElement, key: string) => {
  const reference = await render(cloneElement(element, { key }));
  return JSON.stringify(reference.toJSON());
};

const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, refreshMs + 25)); }); };

const streamAndCompare = async (chunks: readonly string[]) => {
  const view = await render(<KaelStreamingText text="" streaming/>);
  let text = '';
  for (const chunk of chunks) {
    text += chunk;
    await view.rerender(<KaelStreamingText text={text} streaming/>);
    await settle();
    expect(JSON.stringify(view.toJSON())).toBe(await snapshot(<KaelStreamingText text={text} incomplete/>, `s:${text}`));
  }
  await view.rerender(<KaelStreamingText text={text}/>);
  expect(JSON.stringify(view.toJSON())).toBe(await snapshot(<KaelStreamingText text={text}/>, `f:${text}`));
  view.unmount();
};

test('streaming an unfinished link before a rule keeps matching a fresh render when later text arrives', async () => {
  await streamAndCompare(['Xem [tài liệu', '\n\n---', '\n\n', 'Đoạn kế tiếp', '\n']);
});

test('a trailing newline after an unfinished emphasis marker matches a fresh render', async () => {
  await streamAndCompare(['Giá **rất', ' tốt', '\n', 'Dòng hai']);
});

test('trimming of an unfinished tail follows the last block through lists, code and tables', async () => {
  await streamAndCompare([
    '- mục một [liên',
    ' kết](https://nestscout.example/a)\n- mục hai **đậm',
    '**\n\n',
    '```ts\nconst a = 1',
    '\n```\n\n',
    '| Tên | Giá |\n| --- | --- |\n| Sửa vòi | 350',
    '.000đ |\n\nKết thúc `mã',
    '`\n',
  ]);
});

test('a reference-style link resolves when its definition arrives after the block that uses it', async () => {
  await streamAndCompare(['Xem [tài liệu][1] để rõ hơn.', '\n\nĐoạn giữa.', '\n\n[1]: https://nestscout.example/tai-lieu', '\n']);
});

test('a split opening, a label line and a folded price stream to the same tree as a fresh render', async () => {
  await streamAndCompare([
    'Máy lạnh chảy nước thường do ống thoát nước bị nghẹt. Bụi và rong rêu bám lâu ngày làm nước không thoát kịp',
    ' rồi tràn ngược về máng.',
    '\n\n**Bạn có thể',
    ' thử:** Tắt máy, rút lưới lọc ra rửa sạch, để khô rồi lắp lại và chạy thử vài phút.',
    '\n\n**Giá công bố từ một nguồn:** mot.vn (2026-05-01) niêm yết 150000–200000 VND/cái',
    ' cho hạng mục Lắp ổ cắm nổi. Không gồm vật tư. Giá có thể thay đổi sau khi thợ kiểm tra.',
    '\n\nBạn có thể xác nhận phạm vi với thợ.',
  ]);
});

test('a paragraph that splits while later ones are already split keeps every piece in its place', async () => {
  const long = 'Yêu cầu của bạn đã được gửi và đang chờ thợ xem xét phạm vi công việc cùng khung giờ mong muốn.';
  const settled = `${long} Kael sẽ báo khi có báo giá để bạn xem và quyết định trong mục Báo giá của ứng dụng. ${long}`;
  const view = await render(<KaelStreamingText text={`Đã xong việc bạn nhờ.\n\nNgắn thôi.\n\n${settled}`}/>);
  const grown = `Đã xong việc bạn nhờ.\n\n${settled}\n\n${settled}`;
  await view.rerender(<KaelStreamingText text={grown}/>);
  expect(JSON.stringify(view.toJSON())).toBe(await snapshot(<KaelStreamingText text={grown}/>, 'grown'));
});

test('windows line endings do not shift block identity', async () => {
  await streamAndCompare(['# Tiêu đề\r\n\r\n', 'Đoạn một\r\n\r\n', 'Đoạn hai\r\n\r\n', '- a\r\n- b\r\n']);
});

test('a lone carriage return does not shift block identity', async () => {
  await streamAndCompare(['Dòng một\rDòng hai\r\r', 'Đoạn mới\r\r', 'Đoạn nữa']);
});

test('an unterminated fence that has just opened is withheld and then rendered in place', async () => {
  await streamAndCompare(['Lời dẫn\n\n', '```', 'js\nlet a', ' = 1;\n', '```\n', 'Hết']);
});

test('a lone high surrogate at the end of a chunk is withheld without disturbing finished blocks', async () => {
  const emoji = '😀';
  await streamAndCompare(['Đoạn một\n\n', `Đoạn hai ${emoji[0]}`, `${emoji[1]} xong\n\n`, 'Đoạn ba']);
});

test('finishing a reply that ended mid-markup re-renders the tail without trimming', async () => {
  const text = 'Mở đầu\n\nCòn dang dở **đậm';
  const view = await render(<KaelStreamingText text={text} incomplete/>);
  expect(JSON.stringify(view.toJSON())).toBe(await snapshot(<KaelStreamingText text={text} incomplete/>, 'i'));
  await view.rerender(<KaelStreamingText text={text}/>);
  expect(JSON.stringify(view.toJSON())).toBe(await snapshot(<KaelStreamingText text={text}/>, 'c'));
  expect(JSON.stringify(view.toJSON())).toContain('Còn dang dở **đậm');
});

test('the throttled preview coalesces many chunks into the latest text and ends on the final text', async () => {
  const view = await render(<KaelStreamingText text="" streaming/>);
  for (const text of ['a', 'ab', 'abc', 'abcd']) await view.rerender(<KaelStreamingText text={text} streaming/>);
  await settle();
  expect(JSON.stringify(view.toJSON())).toBe(await snapshot(<KaelStreamingText text="abcd" incomplete/>, 'x'));
  await view.rerender(<KaelStreamingText text="abcde"/>);
  expect(JSON.stringify(view.toJSON())).toBe(await snapshot(<KaelStreamingText text="abcde"/>, 'y'));
  view.unmount();
});

test('citation markers split across chunks never leak into blocks and the streamed result matches a fresh render', async () => {
  const marker = `[kael:price.plumbing@3#${'a'.repeat(64)}]`;
  const chunks = ['Giá sửa vòi **khoảng 350', '.000đ** ', marker.slice(0, 9), marker.slice(9, 40), marker.slice(40), '\n\nLưu ý thêm [kael:pri', 'ce.electric@1#', 'b'.repeat(64), ']', '\n'];
  const view = await render(<CitedReply text="" style={undefined} streaming/>);
  let text = '';
  for (const chunk of chunks) {
    text += chunk;
    await view.rerender(<CitedReply text={text} style={undefined} streaming/>);
    await settle();
    const streamed = JSON.stringify(view.toJSON());
    expect(streamed).not.toContain('kael:');
    expect(streamed).toBe(await snapshot(<CitedReply text={text} style={undefined} streaming={false} incomplete/>, `c:${text}`));
  }
  view.unmount();
});
