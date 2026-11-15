import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { horizonLayout } from '@/theme/layout';
import { KaelStreamingText } from './kael-streaming-text';

const metrics = horizonLayout.kaelRichReply;
const body = { fontSize: 15.5, lineHeight: 24 };

function styleOf(text: string) {
  return StyleSheet.flatten(screen.getByText(text).props.style);
}

test('headings step down in size by level and are semibold rather than heavy', async () => {
  await render(<KaelStreamingText text={'# Một\n\nvăn bản\n\n## Hai\n\nvăn bản\n\n### Ba'} style={body}/>);
  expect(styleOf('Một').fontSize).toBe(metrics.titleSize);
  expect(styleOf('Hai').fontSize).toBe(metrics.headingSize);
  expect(styleOf('Ba').fontSize).toBe(metrics.subheadingSize);
  expect(metrics.titleSize).toBeGreaterThan(metrics.headingSize);
  expect(metrics.headingSize).toBeGreaterThan(metrics.subheadingSize);
  expect(metrics.subheadingSize).toBeGreaterThan(body.fontSize);
  expect(styleOf('Hai').fontWeight).toBe('600');
});

test('a heading after a paragraph gets separating space and the first block does not', async () => {
  await render(<KaelStreamingText text={'## Đầu\n\nđoạn\n\n## Sau'} style={body}/>);
  expect(styleOf('Đầu').marginTop).toBeUndefined();
  expect(styleOf('Sau').marginTop).toBe(metrics.headingTop);
});

test('inline bold uses the semibold weight so dense answers do not read as shouting', async () => {
  await render(<KaelStreamingText text="Hãy **tắt van nước** trước." style={body}/>);
  expect(styleOf('tắt van nước').fontWeight).toBe('600');
});

test('list markers share one column width so wrapped items align from one to ten', async () => {
  const items = Array.from({ length: 10 }, (_, index) => `${index + 1}. bước ${index + 1}`).join('\n');
  await render(<KaelStreamingText text={items} style={body}/>);
  expect(styleOf('1.').minWidth).toBe(metrics.markerWidth);
  expect(styleOf('10.').minWidth).toBe(metrics.markerWidth);
  expect(styleOf('10.').textAlign).toBe('right');
});

test('bullet markers reserve the same column as numbered markers', async () => {
  await render(<KaelStreamingText text={'- một dòng rất dài để kiểm tra việc xuống dòng'} style={body}/>);
  expect(styleOf('•').minWidth).toBe(metrics.markerWidth);
});
