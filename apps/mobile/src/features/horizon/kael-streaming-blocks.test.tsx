import { render } from '@testing-library/react-native';
import { KaelStreamingText } from './kael-streaming-text';

const document = [
  '# Tiêu đề',
  '',
  'Đoạn mở đầu với **chữ đậm**, *nghiêng* và `mã`.',
  '',
  '## Mục hai',
  '',
  '- Thợ điện',
  '- Thợ nước',
  '',
  '3. Bước ba',
  '4. Bước bốn',
  '',
  '> Trích dẫn',
  '',
  '```',
  'mã nguồn',
  '```',
  '',
  '| Tên | Giá |',
  '| --- | --- |',
  '| Sửa vòi | 350.000đ |',
  '',
  '---',
  '',
  'Đoạn cuối có [liên kết](https://nestscout.example/trogiup).',
].join('\n');

const fresh = async (text: string, incomplete = false) => {
  const reference = await render(<KaelStreamingText key={`${incomplete}:${text}`} text={text} incomplete={incomplete}/>);
  return JSON.stringify(reference.toJSON());
};

test('growing a reply block by block renders exactly what a fresh render of the same text renders', async () => {
  const view = await render(<KaelStreamingText text=""/>);
  for (let end = 1; end <= document.length; end += 7) {
    const text = document.slice(0, end);
    await view.rerender(<KaelStreamingText text={text}/>);
    expect(JSON.stringify(view.toJSON())).toBe(await fresh(text));
  }
  await view.rerender(<KaelStreamingText text={document}/>);
  expect(JSON.stringify(view.toJSON())).toBe(await fresh(document));
});

test('an edit to an early block is reflected even though later blocks are unchanged', async () => {
  const view = await render(<KaelStreamingText text={document}/>);
  const edited = document.replace('Đoạn mở đầu', 'Đoạn mở đầu đã sửa');
  await view.rerender(<KaelStreamingText text={edited}/>);
  expect(JSON.stringify(view.toJSON())).toBe(await fresh(edited));
});

test('a heading that moves from first to later position keeps its top gap', async () => {
  const view = await render(<KaelStreamingText text={'## Mục\n\nNội dung'}/>);
  const shifted = 'Lời dẫn\n\n## Mục\n\nNội dung';
  await view.rerender(<KaelStreamingText text={shifted}/>);
  expect(JSON.stringify(view.toJSON())).toBe(await fresh(shifted));
});

test('marking a reply complete untrims its last block without touching the others', async () => {
  const text = 'Đoạn một.\n\nĐoạn hai có **chữ đậm';
  const view = await render(<KaelStreamingText text={text} incomplete/>);
  expect(JSON.stringify(view.toJSON())).toBe(await fresh(text, true));
  await view.rerender(<KaelStreamingText text={text}/>);
  expect(JSON.stringify(view.toJSON())).toBe(await fresh(text));
});
