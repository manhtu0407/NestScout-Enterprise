import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, render, screen } from '@testing-library/react-native';

import { CitedReply } from './cited-reply';

const source = readFileSync(path.resolve(__dirname, '../../../../../services/kael-core/durable/src/market_evidence.rs'), 'utf8');

function written(opening: string, named: Readonly<Record<string, string>>, ordered: readonly string[] = []): string {
  const at = source.indexOf(`"${opening}`);
  const literal = source.slice(at).match(/^"(?:[^"\\]|\\.)*"/)?.[0] ?? '""';
  const values = [...ordered];
  return (JSON.parse(literal) as string).replace(/\{(\w*)\}/g, (_, name: string) => (name === '' ? values.shift() : named[name]) ?? '');
}

const scope = 'Vệ sinh máy lạnh treo tường (1.5 HP)';
const offered = { units: '1', unit: 'máy', next: 'Thợ và bạn cần đồng ý cùng phạm vi và mức giá trước khi gửi lời mời.' };
const estimate = (price: string, excluded: string, gap = '') => written('**Ước tính tiền công tại TP.HCM:**', {
  ...offered, price, scope, excluded, gap, uncertainty: 'Giá công công khai tại thời điểm tra cứu. Giá cụ thể là báo giá bạn nhận sau khi gửi yêu cầu.',
}, ['https://www.mot.vn/gia · https://hai.vn/bang-gia.html']);
const offer = (units = '1', backing = 'cả 2 nguồn độc lập', rest = '') => written('**Mức Kael đề xuất:**', { ...offered, units, backing, rest, covered: `, chỉ tính việc: ${scope}` }, ['200.000', 'mot.vn, hai.vn']);
const reply = (text: string) => render(<CitedReply text={text} style={undefined} streaming={false}/>);

test('the price wording the backend writes becomes a price, a suggestion, a scope list and source badges', async () => {
  await reply(`${estimate('100.000–250.000 VND', 'Không gồm nạp gas, thay linh kiện.')}\n\n${offer()}`);
  expect(screen.getByRole('header').props.children).toBe('Ước tính tiền công tại TP.HCM');
  for (const shown of [
    '100.000–250.000', 'VND cho 1 máy', 'Kael đề xuất', '200.000 VND', scope, 'Không gồm', 'Nạp gas, thay linh kiện', offered.next,
    'Mức này nằm trong giá công bố của cả 2 nguồn độc lập cho cùng phạm vi và số lượng. Đây là đề xuất tham khảo, chưa ràng buộc.',
    'Giá công công khai tại thời điểm tra cứu. Giá cụ thể là báo giá bạn nhận sau khi gửi yêu cầu. Đây là mức tham khảo.',
  ]) expect(screen.getByText(shown)).toBeTruthy();
  expect(screen.getByText('250.000', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.getAllByRole('link').map(link => link.props.accessibilityLabel)).toEqual(['Nguồn: mot.vn', 'Nguồn: hai.vn']);
  expect(screen.queryByText(/https:|\*\*/)).toBeNull();
});

test('separate price bands keep their warning and a safety sentence, and draw no scale between them', async () => {
  const gap = /let gap = if bands\.is_some\(\) \{ "([^"]+)"/.exec(source)?.[1] ?? '';
  const danger = 'Nếu chỗ đó nóng, khét, tóe lửa, hãy ngừng dùng và để thợ kiểm tra trước.';
  await reply(`${estimate('100.000 VND và 250.000 VND', `Không gồm vật tư. ${danger}`, gap)}\n\n${offer()}`);
  expect(screen.getByText('100.000 và 250.000')).toBeTruthy();
  expect(screen.getByText(gap.trim())).toBeTruthy();
  expect(screen.getByText(danger)).toBeTruthy();
  expect(screen.queryByText('250.000', { includeHiddenElements: true })).toBeNull();
});

test('a suggestion that only some of the sources support names those sources and says what the rest charge', async () => {
  await reply(`${estimate('100.000 VND và 250.000 VND', 'Không gồm vật tư.')}\n\n${offer('1', '2 trên 3 nguồn', 'Nguồn còn lại báo cao hơn. ')}`);
  expect(screen.getByText('200.000 VND')).toBeTruthy();
  expect(screen.getByText('Mức này nằm trong giá công bố của 2 trên 3 nguồn (mot.vn, hai.vn) cho cùng phạm vi và số lượng. Nguồn còn lại báo cao hơn. Đây là đề xuất tham khảo, chưa ràng buộc.')).toBeTruthy();
});

test('a single published price names its page and date, and the next paragraph stays as written', async () => {
  const single = written('**Giá công bố từ một nguồn:**', {
    host: 'mot.vn', date: '2026-05-01', price: '150000–1200000', unit: 'cái', scope, exclusions: 'Không gồm vật tư.', url: 'https://mot.vn/gia',
  });
  await reply(`${single}\n\nKael chưa có đủ nguồn giá công phù hợp.`);
  for (const shown of ['150.000–1.200.000', 'VND/cái', 'mot.vn, 01/05/2026', 'Kael chưa có đủ nguồn giá công phù hợp.']) expect(screen.getByText(shown)).toBeTruthy();
  expect(screen.getByLabelText('Nguồn: mot.vn')).toBeTruthy();
});

test('a suggestion for another quantity is not merged into the estimate and stays readable', async () => {
  await reply(`${estimate('100.000–250.000 VND', 'Không gồm nạp gas.')}\n\n${offer('3')}`);
  expect(screen.queryByText('Kael đề xuất')).toBeNull();
  expect(screen.getByText(/200\.000 VND cho 3 máy/)).toBeTruthy();
});

test('a new price answer arrives part by part and then reports that it is done', async () => {
  jest.useFakeTimers();
  const onDone = jest.fn();
  await render(<CitedReply text={`${estimate('100.000–250.000 VND', 'Không gồm nạp gas.')}\n\n${offer()}`} style={undefined} streaming={false} pace={{ startsAt: Date.now(), onDone }}/>);
  await act(async () => { jest.advanceTimersByTime(1); });
  expect(screen.getByText('100.000–250.000')).toBeTruthy();
  expect(screen.queryByText('Kael đề xuất')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  await act(async () => { jest.advanceTimersByTime(4000); });
  expect(screen.getByText('Kael đề xuất')).toBeTruthy();
  expect(screen.getByText(offered.next)).toBeTruthy();
  expect(onDone).toHaveBeenCalled();
  jest.useRealTimers();
});
