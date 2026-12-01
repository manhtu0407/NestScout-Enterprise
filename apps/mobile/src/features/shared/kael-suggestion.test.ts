import { parseKaelEvent } from './kael-events';

const line = (suggestion?: unknown) => JSON.stringify({ v: 1, run_id: '11111111-1111-4111-8111-111111111111', seq: 3, type: 'run_completed', text: 'Xong.', ...(suggestion === undefined ? {} : { suggestion }) });

test('a completed reply may carry one next-message hint', () => {
  expect(parseKaelEvent(line('Tìm thợ sửa giúp tôi'))).toMatchObject({ type: 'run_completed', text: 'Xong.', suggestion: 'Tìm thợ sửa giúp tôi' });
});

test('a reply without a hint reads exactly as before', () => {
  expect(parseKaelEvent(line())).toEqual({ v: 1, run_id: '11111111-1111-4111-8111-111111111111', seq: 3, type: 'run_completed', text: 'Xong.' });
});

test.each([
  ['not text', 42],
  ['empty', ''],
  ['only spaces', '   '],
  ['two lines', 'Dòng một\nDòng hai'],
  ['a hidden line break', `Dòng một${String.fromCharCode(0x2028)}Dòng hai`],
  ['too long', 'a'.repeat(101)],
])('a hint that is %s is ignored and the reply still arrives', (_label, suggestion) => {
  const event = parseKaelEvent(line(suggestion));
  expect(event).toMatchObject({ type: 'run_completed', text: 'Xong.' });
  expect(event).not.toHaveProperty('suggestion');
});
