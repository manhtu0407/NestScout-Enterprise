import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';

import { parseReleaseHistory, releaseHistory, releaseToAnnounce, seenReleaseKey, useWhatsNew, type Release } from './release-notes';
import { WhatsNewSheet } from './whats-new-sheet';

const releases: Release[] = [
  { version: '0.2.0', date: '2026-12-01', notes: [{ kind: 'feature', text: 'Chip nguồn web' }, { kind: 'fix', text: 'Vuốt xác nhận mượt hơn' }] },
  { version: '0.1.0', date: '2026-11-30', notes: [] },
];

function memoryStore(seen: string | null) {
  const values = new Map<string, string>(seen === null ? [] : [[seenReleaseKey, seen]]);
  return { values, getItem: jest.fn(async (key: string) => values.get(key) ?? null), setItem: jest.fn(async (key: string, value: string) => { values.set(key, value); }) };
}

test('the shipped history parses and starts from the current baseline', () => {
  expect(releaseHistory[0]).toEqual(expect.objectContaining({ version: expect.stringMatching(/^\d+\.\d+\.\d+$/) }));
  expect(parseReleaseHistory({ releases: [{ version: '1.0.0', date: 'x', notes: [{ kind: 'feature', text: 'A' }, { kind: 'other', text: 'B' }, { kind: 'fix', text: '' }] }, { version: 2 }] }))
    .toEqual([{ version: '1.0.0', date: 'x', notes: [{ kind: 'feature', text: 'A' }] }]);
  expect(parseReleaseHistory(null)).toEqual([]);
});

test('a release is announced only after an update to a version that has notes', () => {
  expect(releaseToAnnounce(null, '0.2.0', releases)).toBeNull();
  expect(releaseToAnnounce('0.2.0', '0.2.0', releases)).toBeNull();
  expect(releaseToAnnounce('0.1.0', '0.1.0', releases)).toBeNull();
  expect(releaseToAnnounce('0.1.0', '0.2.0', releases)).toBe(releases[0]);
  expect(releaseToAnnounce('0.2.0', '0.1.0', releases)).toBeNull();
});

test('a fresh install records the version silently instead of announcing it', async () => {
  const store = memoryStore(null);
  const { result } = await renderHook(() => useWhatsNew('0.1.0', store));
  await waitFor(() => expect(store.setItem).toHaveBeenCalledWith(seenReleaseKey, '0.1.0'));
  expect(result.current.release).toBeNull();
});

test('dismissing the card records the version so it is not shown again', async () => {
  const store = memoryStore('0.0.9');
  const { result } = await renderHook(() => useWhatsNew('0.1.0', store));
  await waitFor(() => expect(store.getItem).toHaveBeenCalled());
  expect(result.current.release).toBeNull();
  await act(() => { result.current.dismiss(); });
  expect(store.values.get(seenReleaseKey)).toBe('0.1.0');
});

test('the card lists what changed and closes with one tap', async () => {
  const onDismiss = jest.fn();
  await render(<WhatsNewSheet release={releases[0]!} language="vi" onDismiss={onDismiss}/>);
  expect(screen.getByText('NestScout 0.2.0 có gì mới')).toBeTruthy();
  expect(screen.getByLabelText('Tính năng mới: Chip nguồn web')).toBeTruthy();
  expect(screen.getByLabelText('Sửa lỗi: Vuốt xác nhận mượt hơn')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Đã hiểu'));
  expect(onDismiss).toHaveBeenCalledTimes(1);
});
