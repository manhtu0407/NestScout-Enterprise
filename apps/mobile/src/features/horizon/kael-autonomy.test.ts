import { act, renderHook, waitFor } from '@testing-library/react-native';

import { authenticatedRequest } from '@/lib/authenticated-rest';

import { readKaelAutonomy, saveKaelAutonomy, useKaelAutonomy } from './kael-autonomy';

jest.mock('@/lib/authenticated-rest', () => ({ authenticatedRequest: jest.fn() }));

const request = jest.mocked(authenticatedRequest);
const user = '11111111-1111-4111-8111-111111111111';
const reply = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;
const signal = new AbortController().signal;

beforeEach(() => request.mockReset());

test('the stored mode is read per role and anything unknown is Ask', async () => {
  request.mockResolvedValueOnce(reply([{ mode: 'auto' }])).mockResolvedValueOnce(reply([])).mockResolvedValueOnce(reply([{ mode: 'odd' }]));
  expect(await readKaelAutonomy(user, 'client', signal)).toBe('auto');
  expect(await readKaelAutonomy(user, 'worker', signal)).toBe('ask');
  expect(await readKaelAutonomy(user, 'client', signal)).toBe('ask');
  expect(request.mock.calls[0]?.[1]).toBe('kael_autonomy?select=mode&role=eq.customer');
  expect(request.mock.calls[1]?.[1]).toBe('kael_autonomy?select=mode&role=eq.worker');
});

test('an unreadable mode is reported, not hidden as Ask', async () => {
  request.mockResolvedValueOnce(reply([], false));
  await expect(readKaelAutonomy(user, 'client', signal)).rejects.toThrow('Autonomy is unavailable');
});

test('saving sends the role and mode and rejects a mismatched answer', async () => {
  request.mockResolvedValueOnce(reply('auto')).mockResolvedValueOnce(reply('ask'));
  await saveKaelAutonomy(user, 'worker', 'auto', signal);
  expect(JSON.parse(String(request.mock.calls[0]?.[2]?.body))).toEqual({ p_role: 'worker', p_mode: 'auto' });
  await expect(saveKaelAutonomy(user, 'worker', 'auto', signal)).rejects.toThrow('Autonomy was not saved');
});

test('the hook loads the stored mode, saves a choice and reverts when saving fails', async () => {
  request.mockResolvedValueOnce(reply([{ mode: 'ask' }])).mockResolvedValueOnce(reply('auto')).mockResolvedValueOnce(reply(null, false));
  const { result } = await renderHook(() => useKaelAutonomy(user, 'client'));
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(result.current.value).toBe('ask');
  await act(async () => result.current.choose('auto'));
  await waitFor(() => expect(result.current.saving).toBe(false));
  expect(result.current.value).toBe('auto');
  expect(result.current.failed).toBe(false);
  await act(async () => result.current.choose('ask'));
  await waitFor(() => expect(result.current.failed).toBe(true));
  expect(result.current.value).toBe('auto');
});

test('without a signed-in user the hook stays on Ask and makes no request', async () => {
  const { result } = await renderHook(() => useKaelAutonomy(null, 'client'));
  await act(async () => result.current.choose('auto'));
  expect(result.current.value).toBe('ask');
  expect(request).not.toHaveBeenCalled();
});

function heldSaves() {
  const sent: string[] = [];
  const answers: ((ok: boolean) => void)[] = [];
  request.mockImplementation((_user, path, init) => {
    if (path !== 'rpc/set_kael_autonomy') return Promise.resolve(reply([{ mode: 'ask' }]));
    const mode = (JSON.parse(String(init?.body)) as { p_mode: string }).p_mode;
    sent.push(mode);
    return new Promise<Response>(resolve => { answers.push(ok => resolve(reply(ok ? mode : null, ok))); });
  });
  const answer = (ok = true) => act(async () => { answers.shift()?.(ok); });
  return { sent, answer };
}

async function loadedHook(initialMode: 'client' | 'worker' = 'client') {
  const hook = await renderHook((mode: 'client' | 'worker') => useKaelAutonomy(user, mode), { initialProps: initialMode });
  await waitFor(() => expect(hook.result.current.ready).toBe(true));
  return hook;
}

test('a second tap while saving shows at once and is saved after the first, never beside it', async () => {
  const { sent, answer } = heldSaves();
  const { result } = await loadedHook();
  await act(async () => result.current.choose('auto'));
  await act(async () => result.current.choose('ask'));
  expect(result.current.value).toBe('ask');
  expect(result.current.saving).toBe(true);
  expect(sent).toEqual(['auto']);
  await answer();
  expect(sent).toEqual(['auto', 'ask']);
  expect(result.current.value).toBe('ask');
  expect(result.current.saving).toBe(true);
  await answer();
  expect(result.current).toMatchObject({ value: 'ask', saving: false, failed: false });
  expect(sent).toEqual(['auto', 'ask']);
});

test('tapping back to the choice already being saved sends nothing more', async () => {
  const { sent, answer } = heldSaves();
  const { result } = await loadedHook();
  await act(async () => result.current.choose('auto'));
  await act(async () => result.current.choose('ask'));
  await act(async () => result.current.choose('auto'));
  await answer();
  expect(sent).toEqual(['auto']);
  expect(result.current).toMatchObject({ value: 'auto', saving: false, failed: false });
});

test('the latest choice is still sent when the save before it fails', async () => {
  const { sent, answer } = heldSaves();
  const { result } = await loadedHook();
  await act(async () => result.current.choose('auto'));
  await act(async () => result.current.choose('ask'));
  await answer(false);
  expect(sent).toEqual(['auto', 'ask']);
  await answer();
  expect(result.current).toMatchObject({ value: 'ask', saving: false, failed: false });
});

test('when the latest choice cannot be saved the last saved one comes back', async () => {
  const { sent, answer } = heldSaves();
  const { result } = await loadedHook();
  await act(async () => result.current.choose('auto'));
  await act(async () => result.current.choose('ask'));
  await answer();
  await answer(false);
  expect(sent).toEqual(['auto', 'ask']);
  expect(result.current).toMatchObject({ value: 'auto', saving: false, failed: true });
});

test('a waiting choice is still sent for its own role after the screen switches role', async () => {
  const { sent, answer } = heldSaves();
  const { result, rerender } = await loadedHook('worker');
  await act(async () => result.current.choose('auto'));
  await act(async () => result.current.choose('ask'));
  await act(async () => { await rerender('client'); });
  await waitFor(() => expect(result.current.ready).toBe(true));
  await answer();
  await answer();
  expect(sent).toEqual(['auto', 'ask']);
  const roles = request.mock.calls.filter(call => call[1] === 'rpc/set_kael_autonomy').map(call => (JSON.parse(String(call[2]?.body)) as { p_role: string }).p_role);
  expect(roles).toEqual(['worker', 'worker']);
  expect(result.current).toMatchObject({ value: 'ask', saving: false, failed: false });
});
