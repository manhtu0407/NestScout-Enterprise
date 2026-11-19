import { createSupabaseOnboardingRemote, OnboardingUnavailableError } from './onboarding-remote';

type SupabaseClient = Parameters<typeof createSupabaseOnboardingRemote>[0];

const at = '2026-11-14T08:00:00.000Z';
const later = '2026-11-15T08:00:00.000Z';
const client = 'client.welcome@1';
const worker = 'worker.welcome@1';
const savedUser = (id: string) => ({ id, user_metadata: { onboarding_guides: { v: 2, marks: { [client]: { outcome: 'completed', at } } } } });
const legacyUser = (id: string) => ({ id, user_metadata: { onboarding: { v: 1, outcome: 'skipped', at } } });
const bareUser = (id: string) => ({ id, user_metadata: {} });

type AuthResult = { data: Record<string, unknown>; error: Error | null };

function fakeClient(overrides: { session?: AuthResult; user?: AuthResult; update?: AuthResult } = {}) {
  const auth = {
    getSession: jest.fn(async () => overrides.session ?? { data: { session: { user: bareUser('user-a') } }, error: null }),
    getUser: jest.fn(async () => overrides.user ?? { data: { user: bareUser('user-a') }, error: null }),
    updateUser: jest.fn(async () => overrides.update ?? { data: { user: bareUser('user-a') }, error: null }),
  };
  return { auth, client: { auth } as unknown as SupabaseClient };
}

type Reply = { ok: boolean; status?: number; body: unknown };

function fakeRequest(replies: Record<string, Reply>) {
  return jest.fn(async (_userId: string, path: string) => {
    const reply = replies[path] ?? { ok: true, body: [] };
    return { ok: reply.ok, status: reply.status ?? 200, json: async () => reply.body } as Response;
  });
}

const clientConversations = 'kael_conversations?select=id&mode=eq.client&limit=1';
const workerConversations = 'kael_conversations?select=id&mode=eq.worker&limit=1';
const requests = 'service_requests?select=id&limit=1';
const signal = new AbortController().signal;

describe('onboarding remote marks', () => {
  test('reads the cached marks from the local session', async () => {
    const { client: supabase } = fakeClient({ session: { data: { session: { user: savedUser('user-a') } }, error: null } });
    expect(await createSupabaseOnboardingRemote(supabase, fakeRequest({})).cachedMarks('user-a')).toEqual({ legacy: null, guides: { [client]: { outcome: 'completed', at } } });
  });

  test('reads the legacy mark of an account that finished the tour before roles existed', async () => {
    const { client: supabase } = fakeClient({ session: { data: { session: { user: legacyUser('user-a') } }, error: null } });
    expect(await createSupabaseOnboardingRemote(supabase, fakeRequest({})).cachedMarks('user-a')).toEqual({ legacy: { outcome: 'skipped', at }, guides: {} });
  });

  test('reads no cached marks from a session without any', async () => {
    const { client: supabase } = fakeClient();
    expect(await createSupabaseOnboardingRemote(supabase, fakeRequest({})).cachedMarks('user-a')).toEqual({ legacy: null, guides: {} });
  });

  test('refuses a cached read for a different signed-in account', async () => {
    const { client: supabase } = fakeClient({ session: { data: { session: { user: savedUser('user-b') } }, error: null } });
    await expect(createSupabaseOnboardingRemote(supabase, fakeRequest({})).cachedMarks('user-a')).rejects.toBeInstanceOf(OnboardingUnavailableError);
  });

  test('refuses a cached read without a session', async () => {
    const { client: supabase } = fakeClient({ session: { data: { session: null }, error: null } });
    await expect(createSupabaseOnboardingRemote(supabase, fakeRequest({})).cachedMarks('user-a')).rejects.toBeInstanceOf(OnboardingUnavailableError);
  });

  test('reads the fresh marks from the server user', async () => {
    const { client: supabase, auth } = fakeClient({ user: { data: { user: savedUser('user-a') }, error: null } });
    expect(await createSupabaseOnboardingRemote(supabase, fakeRequest({})).freshMarks('user-a')).toEqual({ legacy: null, guides: { [client]: { outcome: 'completed', at } } });
    expect(auth.getUser).toHaveBeenCalledTimes(1);
  });

  test('refuses a fresh read that fails or answers for another account', async () => {
    const failed = fakeClient({ user: { data: {}, error: new Error('network') } });
    await expect(createSupabaseOnboardingRemote(failed.client, fakeRequest({})).freshMarks('user-a')).rejects.toBeInstanceOf(OnboardingUnavailableError);
    const other = fakeClient({ user: { data: { user: savedUser('user-b') }, error: null } });
    await expect(createSupabaseOnboardingRemote(other.client, fakeRequest({})).freshMarks('user-a')).rejects.toBeInstanceOf(OnboardingUnavailableError);
  });

  test('writes the mark as versioned user metadata', async () => {
    const { client: supabase, auth } = fakeClient();
    await createSupabaseOnboardingRemote(supabase, fakeRequest({})).writeMark('user-a', worker, { outcome: 'skipped', at });
    expect(auth.updateUser).toHaveBeenCalledWith({ data: { onboarding_guides: { v: 2, marks: { [worker]: { outcome: 'skipped', at } } } } });
  });

  test('merges the new mark into the marks the account already holds and never sends the legacy key', async () => {
    const { client: supabase, auth } = fakeClient({ user: { data: { user: { ...savedUser('user-a'), user_metadata: { ...legacyUser('user-a').user_metadata, ...savedUser('user-a').user_metadata } } }, error: null } });
    await createSupabaseOnboardingRemote(supabase, fakeRequest({})).writeMark('user-a', worker, { outcome: 'completed', at: later });
    expect(auth.updateUser).toHaveBeenCalledWith({ data: { onboarding_guides: { v: 2, marks: { [client]: { outcome: 'completed', at }, [worker]: { outcome: 'completed', at: later } } } } });
  });

  test('writes issued together are applied one after another so none is lost', async () => {
    let stored: Record<string, unknown> = {};
    const auth = {
      getSession: jest.fn(async () => ({ data: { session: { user: bareUser('user-a') } }, error: null })),
      getUser: jest.fn(async () => {
        await new Promise(resolve => setTimeout(resolve, 5));
        return { data: { user: { id: 'user-a', user_metadata: stored } }, error: null };
      }),
      updateUser: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        stored = { ...stored, ...data };
        return { data: { user: bareUser('user-a') }, error: null };
      }),
    };
    const remote = createSupabaseOnboardingRemote({ auth } as unknown as SupabaseClient, fakeRequest({}));
    await Promise.all([
      remote.writeMark('user-a', client, { outcome: 'completed', at }),
      remote.writeMark('user-a', worker, { outcome: 'skipped', at: later }),
    ]);
    expect(stored).toEqual({ onboarding_guides: { v: 2, marks: { [client]: { outcome: 'completed', at }, [worker]: { outcome: 'skipped', at: later } } } });
  });

  test('a failed write does not block the next one', async () => {
    const { client: supabase, auth } = fakeClient();
    auth.updateUser.mockRejectedValueOnce(new Error('offline'));
    const remote = createSupabaseOnboardingRemote(supabase, fakeRequest({}));
    await expect(remote.writeMark('user-a', client, { outcome: 'completed', at })).rejects.toThrow('offline');
    await expect(remote.writeMark('user-a', worker, { outcome: 'completed', at })).resolves.toBeUndefined();
  });

  test('refuses to write when the signed-in account is not the intended one, before any update is sent', async () => {
    const other = fakeClient({ session: { data: { session: { user: bareUser('user-b') } }, error: null } });
    await expect(createSupabaseOnboardingRemote(other.client, fakeRequest({})).writeMark('user-a', client, { outcome: 'skipped', at })).rejects.toBeInstanceOf(OnboardingUnavailableError);
    expect(other.auth.updateUser).not.toHaveBeenCalled();
    const signedOut = fakeClient({ session: { data: { session: null }, error: null } });
    await expect(createSupabaseOnboardingRemote(signedOut.client, fakeRequest({})).writeMark('user-a', client, { outcome: 'skipped', at })).rejects.toBeInstanceOf(OnboardingUnavailableError);
    expect(signedOut.auth.updateUser).not.toHaveBeenCalled();
  });

  test('reports a write that fails or lands on another account', async () => {
    const failed = fakeClient({ update: { data: {}, error: new Error('network') } });
    await expect(createSupabaseOnboardingRemote(failed.client, fakeRequest({})).writeMark('user-a', client, { outcome: 'skipped', at })).rejects.toBeInstanceOf(OnboardingUnavailableError);
    const other = fakeClient({ update: { data: { user: bareUser('user-b') }, error: null } });
    await expect(createSupabaseOnboardingRemote(other.client, fakeRequest({})).writeMark('user-a', client, { outcome: 'skipped', at })).rejects.toBeInstanceOf(OnboardingUnavailableError);
  });
});

describe('onboarding remote history', () => {
  test('finds no customer history for an account with no customer conversations and no requests', async () => {
    const { client: supabase } = fakeClient();
    const request = fakeRequest({});
    expect(await createSupabaseOnboardingRemote(supabase, request).hasHistory('user-a', 'client', signal)).toBe(false);
    expect(request).toHaveBeenCalledWith('user-a', clientConversations, { method: 'GET', signal });
    expect(request).toHaveBeenCalledWith('user-a', requests, { method: 'GET', signal });
    expect(request).not.toHaveBeenCalledWith('user-a', workerConversations, expect.anything());
  });

  test('judges the worker role by worker evidence and never by customer records', async () => {
    const { client: supabase } = fakeClient();
    const request = fakeRequest({ [clientConversations]: { ok: true, body: [{ id: 'c1' }] }, [requests]: { ok: true, body: [{ id: 'r1' }] } });
    expect(await createSupabaseOnboardingRemote(supabase, request).hasHistory('user-a', 'worker', signal)).toBe(false);
    expect(request).toHaveBeenCalledTimes(4);
    expect(request).toHaveBeenCalledWith('user-a', workerConversations, { method: 'GET', signal });
    for (const name of ['worker_job_cards', 'worker_jobs', 'worker_offers']) {
      expect(request).toHaveBeenCalledWith('user-a', `rpc/${name}`, { method: 'POST', signal, body: '{}' });
    }
    expect(request).not.toHaveBeenCalledWith('user-a', clientConversations, expect.anything());
    expect(request).not.toHaveBeenCalledWith('user-a', requests, expect.anything());
  });

  test('finds worker history from a worker conversation', async () => {
    const { client: supabase } = fakeClient();
    const request = fakeRequest({ [workerConversations]: { ok: true, body: [{ id: 'c1' }] } });
    expect(await createSupabaseOnboardingRemote(supabase, request).hasHistory('user-a', 'worker', signal)).toBe(true);
  });

  test.each(['worker_job_cards', 'worker_jobs', 'worker_offers'])('finds worker history from %s alone, without any Kael conversation', async name => {
    const { client: supabase } = fakeClient();
    const request = fakeRequest({ [`rpc/${name}`]: { ok: true, body: [{ id: 'x1' }] } });
    expect(await createSupabaseOnboardingRemote(supabase, request).hasHistory('user-a', 'worker', signal)).toBe(true);
  });

  test('refuses to guess worker history when a worker lookup fails', async () => {
    const { client: supabase } = fakeClient();
    const request = fakeRequest({ 'rpc/worker_jobs': { ok: false, status: 403, body: {} } });
    await expect(createSupabaseOnboardingRemote(supabase, request).hasHistory('user-a', 'worker', signal)).rejects.toBeInstanceOf(OnboardingUnavailableError);
  });

  test('finds customer history from a conversation alone', async () => {
    const { client: supabase } = fakeClient();
    const request = fakeRequest({ [clientConversations]: { ok: true, body: [{ id: 'c1' }] } });
    expect(await createSupabaseOnboardingRemote(supabase, request).hasHistory('user-a', 'client', signal)).toBe(true);
  });

  test('finds customer history from a service request alone', async () => {
    const { client: supabase } = fakeClient();
    const request = fakeRequest({ [requests]: { ok: true, body: [{ id: 'r1' }] } });
    expect(await createSupabaseOnboardingRemote(supabase, request).hasHistory('user-a', 'client', signal)).toBe(true);
  });

  test('refuses to guess when a lookup answers with an error status', async () => {
    const { client: supabase } = fakeClient();
    const request = fakeRequest({ [requests]: { ok: false, status: 503, body: {} } });
    await expect(createSupabaseOnboardingRemote(supabase, request).hasHistory('user-a', 'client', signal)).rejects.toBeInstanceOf(OnboardingUnavailableError);
  });

  test('refuses to guess when a lookup answers with something other than a list', async () => {
    const { client: supabase } = fakeClient();
    const request = fakeRequest({ [clientConversations]: { ok: true, body: { message: 'no' } } });
    await expect(createSupabaseOnboardingRemote(supabase, request).hasHistory('user-a', 'client', signal)).rejects.toBeInstanceOf(OnboardingUnavailableError);
  });
});
