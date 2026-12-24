import { kaelMarkdown } from './kael-streaming-text';
import { plainText, readableTree } from './reply-structure';

const layout = (text: string) => readableTree(kaelMarkdown(text)).map(node =>
  node.token.type === 'bullet_list_open' ? node.children.map(item => `• ${plainText(item.children)}`) : plainText(node.children));
const headings = (text: string) => readableTree(kaelMarkdown(text)).filter(node => node.children[0]?.children[0]?.token.type === 'strong_open' && node.children[0].children.length === 1).map(node => plainText(node.children));

test('a receipt opens with its result, then gives one step per paragraph, and keeps every word', () => {
  const receipt = 'Chưa xác định được yêu cầu đã được ghi nhận hay chưa, nên Kael chưa báo là đã gửi. Bạn có thể bấm "Kiểm tra lại": Kael dùng lại đúng lần gửi bạn đã xác nhận với cùng mã gửi. Nếu yêu cầu đã được ghi nhận, Kael chỉ báo lại kết quả; nếu chưa, lần gửi đó được hoàn tất. Không có yêu cầu thứ hai và không cần xác nhận lại.';
  expect(layout(receipt)).toEqual([
    'Chưa xác định được yêu cầu đã được ghi nhận hay chưa, nên Kael chưa báo là đã gửi.',
    'Bạn có thể bấm "Kiểm tra lại": Kael dùng lại đúng lần gửi bạn đã xác nhận với cùng mã gửi.',
    'Nếu yêu cầu đã được ghi nhận, Kael chỉ báo lại kết quả; nếu chưa, lần gửi đó được hoàn tất.',
    'Không có yêu cầu thứ hai và không cần xác nhận lại.',
  ]);
  expect(layout(receipt).join(' ')).toBe(receipt);
});

test('short replies and a one-word opening are not broken up', () => {
  const short = 'Không tìm thấy xác nhận hợp lệ cho tài khoản này. Chưa có thao tác nào được thực hiện.';
  expect(layout(short)).toEqual([short]);
  expect(layout('Được. Mình tạm dừng ở bước báo giá cho đến khi bạn tìm được nguồn thứ hai. Yêu cầu vẫn được giữ nguyên.')).toEqual([
    'Được. Mình tạm dừng ở bước báo giá cho đến khi bạn tìm được nguồn thứ hai.', 'Yêu cầu vẫn được giữ nguyên.',
  ]);
});

test('sentences end after short Vietnamese words, never after a shortened place name, a step number or inside bold text', () => {
  expect(layout(`Kết quả tra cứu.\n\nMình vẫn chưa đưa ra được con số. Thợ ở TP. Hồ Chí Minh, Q. Bình Thạnh cần đến xem tại chỗ thì mới xác định được chính xác chi phí và các hư hỏng ẩn. Bước 1. Tắt máy rồi chờ **mười phút. Không mở nắp** máy khi quạt còn quay, vì phần này liên quan đến điện.`)).toEqual([
    'Kết quả tra cứu.',
    'Mình vẫn chưa đưa ra được con số.',
    'Thợ ở TP. Hồ Chí Minh, Q. Bình Thạnh cần đến xem tại chỗ thì mới xác định được chính xác chi phí và các hư hỏng ẩn.',
    'Bước 1. Tắt máy rồi chờ mười phút. Không mở nắp máy khi quạt còn quay, vì phần này liên quan đến điện.',
  ]);
});

test('a written label becomes a heading, but a sentence that merely holds a colon stays a sentence', () => {
  const reason = 'yêu cầu này đã gửi đi và hiện không còn bản nháp dịch vụ nào đang mở.';
  const sentence = 'Thợ báo hai việc, việc đầu tiên: thông ống thoát nước ngưng rồi mới vệ sinh dàn lạnh và dàn nóng.';
  const reply = `Chưa có đề xuất giá.\n\nLý do: ${reason}\n\n${sentence}\n\nThời gian: 9 giờ sáng mai.`;
  expect(layout(reply)).toEqual(['Chưa có đề xuất giá.', 'Lý do', `Y${reason.slice(1)}`, sentence, 'Thời gian: 9 giờ sáng mai.']);
  expect(headings(reply)).toEqual(['Lý do']);
});

test('the text under a label starts with a capital unless it starts with a web address', () => {
  const price = 'ghi 250.000 đồng cho gói vệ sinh máy lạnh treo tường, gồm cả dàn lạnh và dàn nóng.';
  expect(layout(`Đã tra giá.\n\nNguồn giá: thotop.com ${price}\n\nBảng giá: trang này ${price}`)).toEqual(['Đã tra giá.', 'Nguồn giá', `thotop.com ${price}`, 'Bảng giá', `Trang này ${price}`]);
});

test('a reply filled with one unbroken string is laid out without stalling the app', () => {
  const unbroken = 'a'.repeat(32000);
  const started = performance.now();
  expect(layout(unbroken)).toEqual([unbroken]);
  expect(performance.now() - started).toBeLessThan(400);
});

test('a bold line heads the text below it, while lines that each open in bold stay together', () => {
  const lines = '**Dịch vụ:** vệ sinh máy lạnh treo tường\n**Địa chỉ:** phường Bến Thành, Quận 1\n**Giờ:** 9 giờ sáng mai';
  expect(layout(`Tóm tắt.\n\n**An toàn**\nBạn đã tắt máy, cứ giữ như vậy.\n\n${lines}`)).toEqual(['Tóm tắt.', 'An toàn', 'Bạn đã tắt máy, cứ giữ như vậy.', lines.replaceAll('**', '')]);
});

test('details joined by semicolons after a label become a list, and ordinary semicolons do not', () => {
  expect(layout('Đã mở thẻ xác nhận.\n\nNội dung chờ bạn xác nhận: vệ sinh 1 máy lạnh treo tường; tại phường Bến Thành, Quận 1, TP.HCM; 10 giờ sáng mai.')).toEqual([
    'Đã mở thẻ xác nhận.', 'Nội dung chờ bạn xác nhận', ['• Vệ sinh 1 máy lạnh treo tường', '• Tại phường Bến Thành, Quận 1, TP.HCM', '• 10 giờ sáng mai'],
  ]);
  const two = 'thợ sẽ khảo sát tại điểm hẹn rồi gửi báo giá thực tế; bạn xem và quyết định.';
  expect(layout(`Đã gửi.\n\nHướng đi tiếp: ${two}`)).toEqual(['Đã gửi.', 'Hướng đi tiếp', `T${two.slice(1)}`]);
  const nested = 'vệ sinh 1 máy lạnh (dàn lạnh; dàn nóng; ống thoát nước) ở phường Bến Thành.';
  expect(layout(`Đã gửi.\n\nNội dung: ${nested}`)).toEqual(['Đã gửi.', 'Nội dung', `V${nested.slice(1)}`]);
});
