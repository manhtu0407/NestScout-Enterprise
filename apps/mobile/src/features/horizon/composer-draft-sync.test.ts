import { createDraftSync } from './composer-draft-sync';

type Draft = { text: string };

function harness() {
  jest.useFakeTimers();
  const commit = jest.fn<void, [string | null, Draft]>();
  const sync = createDraftSync<Draft>(300);
  sync.bind(commit);
  return { commit, sync };
}

afterEach(() => jest.useRealTimers());

test('a burst of edits commits once, with the latest text, after the delay', () => {
  const { commit, sync } = harness();
  for (const text of ['a', 'ab', 'abc']) sync.schedule('user-1', { text });
  jest.advanceTimersByTime(299);
  expect(commit).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1);
  expect(commit).toHaveBeenCalledTimes(1);
  expect(commit).toHaveBeenCalledWith('user-1', { text: 'abc' });
});

test('a continuous typist is still saved within one delay of the first edit', () => {
  const { commit, sync } = harness();
  for (let step = 0; step < 10; step += 1) {
    sync.schedule('user-1', { text: 'x'.repeat(step + 1) });
    jest.advanceTimersByTime(100);
  }
  expect(commit.mock.calls.length).toBeGreaterThanOrEqual(3);
  expect(commit.mock.calls.at(-1)?.[1].text.length).toBeGreaterThanOrEqual(8);
});

test('flush saves a pending edit immediately and only once', () => {
  const { commit, sync } = harness();
  sync.schedule(null, { text: 'nháp' });
  sync.flush();
  sync.flush();
  jest.advanceTimersByTime(1000);
  expect(commit).toHaveBeenCalledTimes(1);
  expect(commit).toHaveBeenCalledWith(null, { text: 'nháp' });
});

test('cancel drops a pending edit so a cleared draft is never resurrected', () => {
  const { commit, sync } = harness();
  sync.schedule('user-1', { text: 'đã gửi' });
  sync.cancel();
  sync.flush();
  jest.advanceTimersByTime(1000);
  expect(commit).not.toHaveBeenCalled();
});

test('write commits immediately and supersedes an older pending edit', () => {
  const { commit, sync } = harness();
  sync.schedule('user-1', { text: 'cũ' });
  sync.write('user-1', { text: 'mới' });
  jest.advanceTimersByTime(1000);
  expect(commit).toHaveBeenCalledTimes(1);
  expect(commit).toHaveBeenCalledWith('user-1', { text: 'mới' });
});

test('the owner captured when the edit was made is the owner that is committed', () => {
  const { commit, sync } = harness();
  sync.schedule('user-1', { text: 'của user 1' });
  sync.flush();
  expect(commit).toHaveBeenCalledWith('user-1', { text: 'của user 1' });
});

test('commits go to the most recently bound writer', () => {
  const { commit, sync } = harness();
  const replacement = jest.fn<void, [string | null, Draft]>();
  sync.bind(replacement);
  sync.schedule('user-1', { text: 'a' });
  sync.flush();
  expect(replacement).toHaveBeenCalledTimes(1);
  expect(commit).not.toHaveBeenCalled();
});
