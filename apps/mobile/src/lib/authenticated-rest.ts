import { loadConfig } from './config';
import { resolveFunctionName } from './environment-targets';
import { getSupabaseClient } from './supabase-client';

export type StorageSource = { uri: string; headers: Record<string, string> };

export class AuthSessionError extends Error {
  constructor() {
    super('Session changed or unavailable');
    this.name = 'AuthSessionError';
  }
}

async function sessionFor(userId: string, signal: AbortSignal | null | undefined) {
  const client = getSupabaseClient();
  const { data, error } = await client.auth.getSession();
  const session = data.session;
  if (signal?.aborted || error || !session || session.user.id !== userId) throw new AuthSessionError();
  return { session, config: loadConfig() };
}

export type SignInMethods = { email: string; providers: readonly string[] };

export async function readSignInMethods(userId: string, signal: AbortSignal): Promise<SignInMethods> {
  const { session } = await sessionFor(userId, signal);
  const providers: unknown = session.user.app_metadata?.providers;
  return { email: session.user.email ?? '', providers: Array.isArray(providers) ? providers.filter((item): item is string => typeof item === 'string') : [] };
}

export async function authenticatedRequest(userId: string, path: string, init: RequestInit = {}): Promise<Response> {
  const { session, config } = await sessionFor(userId, init.signal);
  const send = (accessToken: string) => fetch(`${config.supabaseUrl}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: config.supabasePublishableKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
  });
  const first = await send(session.access_token);
  if (first.status !== 401) return first;
  await first.body?.cancel();
  const { data, error } = await getSupabaseClient().auth.refreshSession();
  if (init.signal?.aborted || error || !data.session || data.session.user.id !== userId) throw new AuthSessionError();
  return send(data.session.access_token);
}

export type FunctionFetch = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<Response>;

export async function authenticatedFunctionRequest(userId: string, name: string, body: unknown, signal: AbortSignal, fetcher: FunctionFetch): Promise<Response> {
  const { session, config } = await sessionFor(userId, signal);
  const functionName = resolveFunctionName(config, name);
  const send = (accessToken: string, supabaseUrl: string, publishableKey: string) => fetcher(`${supabaseUrl}/functions/v1/${functionName}`, {
    method: 'POST',
    signal,
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/x-ndjson',
    },
    body: JSON.stringify(body),
  });
  const first = await send(session.access_token, config.supabaseUrl, config.supabasePublishableKey);
  if (first.status !== 401) return first;
  await first.body?.cancel();
  const { data, error } = await getSupabaseClient().auth.refreshSession();
  if (signal.aborted || error || !data.session || data.session.user.id !== userId) throw new AuthSessionError();
  return send(data.session.access_token, config.supabaseUrl, config.supabasePublishableKey);
}

export async function authenticatedImageFunctionRequest(
  userId: string, name: string, body: Blob, requestId: string, conversationId: string | null, signal: AbortSignal,
  operation: 'media-upload' | 'photo-upload' = 'media-upload',
): Promise<Response> {
  const { session, config } = await sessionFor(userId, signal);
  const functionName = resolveFunctionName(config, name);
  const send = (accessToken: string, supabaseUrl: string, publishableKey: string) => fetch(`${supabaseUrl}/functions/v1/${functionName}`, {
    method: 'POST', signal, body,
    headers: {
      apikey: publishableKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': body.type,
      'x-kael-operation': operation, 'x-kael-request-id': requestId, 'x-kael-mode': 'client',
      ...(conversationId === null ? {} : { 'x-kael-conversation-id': conversationId }),
    },
  });
  const first = await send(session.access_token, config.supabaseUrl, config.supabasePublishableKey);
  if (first.status !== 401) return first;
  await first.body?.cancel();
  const { data, error } = await getSupabaseClient().auth.refreshSession();
  if (signal.aborted || error || !data.session || data.session.user.id !== userId) throw new AuthSessionError();
  return send(data.session.access_token, config.supabaseUrl, config.supabasePublishableKey);
}

export async function authenticatedStorageRequest(
  userId: string,
  path: string,
  init: Omit<RequestInit, 'headers'> & { contentType?: string; upsert?: boolean } = {},
): Promise<Response> {
  const { contentType, upsert, ...request } = init;
  const { session, config } = await sessionFor(userId, request.signal);
  const separator = path.indexOf('/');
  const bucket = path.slice(0, separator);
  const objectPath = path.slice(separator + 1);
  const removeObject = request.method?.toUpperCase() === 'DELETE' && request.body === undefined && separator > 0 && objectPath.length > 0;
  return fetch(`${config.supabaseUrl}/storage/v1/object/${removeObject ? bucket : path}`, {
    ...request,
    ...(removeObject ? { body: JSON.stringify({ prefixes: [objectPath] }) } : {}),
    headers: {
      apikey: config.supabasePublishableKey,
      Authorization: `Bearer ${session.access_token}`,
      ...(removeObject ? { 'Content-Type': 'application/json' } : contentType ? { 'Content-Type': contentType } : {}),
      ...(upsert ? { 'x-upsert': 'true' } : {}),
    },
  });
}

export async function storageSource(userId: string, bucket: string, objectPath: string, version: string, signal: AbortSignal): Promise<StorageSource> {
  const { session, config } = await sessionFor(userId, signal);
  return {
    uri: `${config.supabaseUrl}/storage/v1/object/authenticated/${bucket}/${objectPath}?v=${encodeURIComponent(version)}`,
    headers: { apikey: config.supabasePublishableKey, Authorization: `Bearer ${session.access_token}` },
  };
}
