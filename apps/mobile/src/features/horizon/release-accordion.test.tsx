import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { ReleaseAccordion } from './release-accordion';
import type { Release } from './release-notes';
import { settingsStrings } from './settings-strings';

const releases: Release[] = [
  { version: '0.3.0', date: '2026-12-02', notes: [{ kind: 'feature', text: 'Danh sách gọn' }] },
  { version: '0.2.0', date: '2026-12-01', notes: [{ kind: 'fix', text: 'Vuốt mượt hơn' }, { kind: 'feature', text: 'Nguồn web' }] },
  { version: '0.1.0', date: '2026-11-30', notes: [] },
];

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

async function press(label: RegExp) {
  await fireEvent.press(screen.getByLabelText(label));
  await act(() => { jest.runAllTimers(); });
}

function renderList() {
  return render(<ReleaseAccordion releases={releases} language="vi" strings={settingsStrings('vi')} formatDate={iso => iso}/>);
}

test('only the newest release starts open and each header summarizes its changes', async () => {
  await renderList();
  expect(screen.getByLabelText('Phiên bản 0.3.0, 2026-12-02 · 1 thay đổi').props.accessibilityState).toEqual(expect.objectContaining({ expanded: true }));
  expect(screen.getByLabelText('Phiên bản 0.2.0, 2026-12-01 · 2 thay đổi').props.accessibilityState).toEqual(expect.objectContaining({ expanded: false }));
  expect(screen.getByLabelText('Phiên bản 0.1.0, 2026-11-30')).toBeTruthy();
  expect(screen.getByText('Danh sách gọn')).toBeTruthy();
  expect(screen.queryByText('Vuốt mượt hơn')).toBeNull();
});

test('opening another release closes the open one, and pressing it again closes everything', async () => {
  await renderList();
  await press(/^Phiên bản 0\.2\.0/);
  expect(screen.getByText('Vuốt mượt hơn')).toBeTruthy();
  expect(screen.queryByText('Danh sách gọn')).toBeNull();
  await press(/^Phiên bản 0\.2\.0/);
  expect(screen.queryByTestId('release-body')).toBeNull();
});

test('a release without notes says so when opened', async () => {
  await renderList();
  await press(/^Phiên bản 0\.1\.0/);
  expect(screen.getByText('Phiên bản này chưa có ghi chú thay đổi.')).toBeTruthy();
});

test('every note line starts with the same plain bullet, for features and fixes alike', async () => {
  await renderList();
  await press(/^Phiên bản 0\.2\.0/);
  expect(screen.getAllByText('•')).toHaveLength(2);
  expect(screen.getByLabelText('Sửa lỗi: Vuốt mượt hơn')).toBeTruthy();
  expect(screen.getByLabelText('Tính năng mới: Nguồn web')).toBeTruthy();
});
