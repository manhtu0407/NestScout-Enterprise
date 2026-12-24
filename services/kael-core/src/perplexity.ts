import type { Fetcher } from './model.ts';

export const perplexitySearchEndpoint = 'https://api.perplexity.ai/search';

export type PerplexityConfig = { apiKey: string; maxResults: number; timeoutMs: number };

export type SearchResult = { title: string; url: string; snippet: string; date: string | null; lastUpdated: string | null; snippetTruncated?: boolean };

export type SearchOutcome =
  | { status: 'ok'; results: SearchResult[]; requestId?: string }
  | { status: 'failed'; reason: 'auth' | 'rate_limit' | 'server' | 'network' | 'invalid_response' | 'sensitive_query' };

const snippetLimit = 600;
const marketSnippetLimit = 10_000;
const sensitiveQueryPatterns = [
  /(?:^|\D)(?:\+?84|0)(?:[\s().-]*\d){9,10}(?:$|\D)/u,
  /(?:password|passcode|one[- ]time code|otp|api[_ -]?key|access[_ -]?token|secret)\s*[:=]\s*\S+/iu,
  /(?:eyj[a-z0-9_-]{5,}\.[a-z0-9_-]{10,}\.[a-z0-9_-]{5,}|(?:sk-(?:ant|proj)-|pplx-|sb_secret_)[a-z0-9_-]{8,}|sk-[a-z0-9]{32,}|(?:gh[pousr]_|github_pat_)[a-z0-9_]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Z0-9_-]{35}|xox[baprs]-[a-z0-9-]{10,}|npm_[a-z0-9]{20,})/iu,
  /PII_CANARY_NEVER_EXPORT_[A-Z0-9_-]+/iu,
  /\b\d{1,4}\s+(?:[\p{L}\p{N}.-]+\s+){1,4}(?:đường|duong|phố|pho|street|st\.?|road|rd\.?)\b/iu,
  /\b\d{1,4}\s+[\p{L}][\p{L}'’ -]{1,40},\s*(?:quận|phường|district|ward)\b/iu,
];
const sensitiveEmailPattern = /[A-Z0-9._%+-]+@([A-Z0-9.-]+\.[A-Z]{2,})/giu;

function normalizeSensitiveQuery(query: string): string {
  let normalized = query.normalize('NFKC');
  for (let pass = 0; pass < 5; pass += 1) {
    normalized = normalized.replace(/(?:%[0-9a-f]{2})+/giu, encoded => {
      try {
        return decodeURIComponent(encoded).normalize('NFKC');
      } catch {
        const bytes = Uint8Array.from(encoded.match(/[0-9a-f]{2}/giu) ?? [], value => Number.parseInt(value, 16));
        return new TextDecoder('utf-8').decode(bytes).normalize('NFKC');
      }
    });
  }
  normalized = normalized
    .replace(/&#(?:x([0-9a-f]{1,6})|([0-9]{1,7}));/giu, (entity, hex: string | undefined, decimal: string | undefined) => {
      const codePoint = Number.parseInt(hex ?? decimal ?? '', hex ? 16 : 10);
      return Number.isSafeInteger(codePoint) && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint).normalize('NFKC')
        : entity;
    })
    .replace(/\s*(?:\[|\()\s*at\s*(?:\]|\))\s*/giu, '@')
    .replace(/\s*(?:\[|\()\s*dot\s*(?:\]|\))\s*/giu, '.');
  return normalized;
}

function hasSensitiveQueryPattern(query: string): boolean {
  if (sensitiveQueryPatterns.some(pattern => pattern.test(query))) return true;
  if ([...query.matchAll(sensitiveEmailPattern)].some(([, domain]) => {
    const normalizedDomain = (domain ?? '').toLowerCase();
    return normalizedDomain !== 'example.test' && !normalizedDomain.endsWith('.example.test');
  })) return true;
  return false;
}

export function hasSensitiveQueryContent(query: string, depth = 0): boolean {
  const normalized = normalizeSensitiveQuery(query);
  const variants = new Set([query, normalized, normalized.replace(/[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufffd]/gu, '')]);
  return [...variants].some(variant => {
    if ((variant !== query && /%[0-9a-f]{2}/iu.test(variant)) || (variant === normalized && /%[0-9a-f]{2}/iu.test(variant)) || hasSensitiveQueryPattern(variant)) return true;
    const base64Tokens = variant.match(/[A-Za-z0-9+/_-]{16,}={0,2}/gu) ?? [];
    return base64Tokens.some(token => {
      const unpadded = token.replace(/=+$/u, '');
      if (unpadded.length % 4 === 1 || (token.includes('=') && token.length % 4 !== 0)) return false;
      try {
        const binary = atob(token.replace(/-/gu, '+').replace(/_/gu, '/').padEnd(Math.ceil(token.length / 4) * 4, '='));
        const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
        const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        return depth >= 4 || hasSensitiveQueryContent(decoded, depth + 1);
      } catch {
        return false;
      }
    });
  });
}

function text(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.slice(0, limit) : '';
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value.slice(0, 40) : null;
}

type SearchMode = 'general' | 'market' | 'technical' | 'official';
const searchPlaces: Record<SearchMode, Record<string, unknown>> = {
  general: { max_tokens_per_page: 512 },
  market: { max_tokens_per_page: 1024, country: 'VN', search_language_filter: ['vi'] },
  technical: { max_tokens_per_page: 768, country: 'VN', search_language_filter: ['vi'] },
  official: { max_tokens_per_page: 768, search_language_filter: ['en'] },
};

export async function searchWeb(config: PerplexityConfig, query: string | readonly string[], signal: AbortSignal, fetcher: Fetcher = fetch,
  mode: SearchMode = 'general', domains: readonly string[] = []): Promise<SearchOutcome> {
  const queries = typeof query === 'string' ? [query] : query;
  const long = mode !== 'general';
  const limit = queries.length > 1 ? Math.min(20, queries.length * 4) : config.maxResults;
  if (queries.length === 0 || queries.length > 5 || queries.some(item => hasSensitiveQueryContent(item))) return { status: 'failed', reason: 'sensitive_query' };
  let response: Response;
  try {
    response = await fetcher(perplexitySearchEndpoint, {
      method: 'POST', redirect: 'error',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({ query: queries.length === 1 ? queries[0] : queries, max_results: limit, ...searchPlaces[mode],
        ...(domains.length ? { search_domain_filter: domains } : {}) }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs)]),
    });
  } catch {
    return { status: 'failed', reason: 'network' };
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401 || response.status === 403) return { status: 'failed', reason: 'auth' };
    if (response.status === 429) return { status: 'failed', reason: 'rate_limit' };
    return { status: 'failed', reason: 'server' };
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { status: 'failed', reason: 'invalid_response' };
  }
  const parsed = payload as { results?: unknown; id?: unknown } | null;
  const results = parsed?.results;
  const requestId = typeof parsed?.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(parsed.id) ? parsed.id : undefined;
  if (!Array.isArray(results)) return { status: 'failed', reason: 'invalid_response' };
  return {
    status: 'ok',
    ...(requestId ? { requestId } : {}),
    results: results.slice(0, limit).flatMap((row: unknown) => {
      const item = (row ?? {}) as Record<string, unknown>;
      const url = text(item.url, 500);
      if (!/^https?:\/\//.test(url)) return [];
      const raw = text(item.snippet, long ? marketSnippetLimit + 1 : snippetLimit);
      const clean = long ? raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/gu, '') : raw;
      const rows = long ? new TextEncoder().encode(clean) : null;
      const snippetTruncated = Boolean(rows && (rows.length > marketSnippetLimit || raw.length > marketSnippetLimit));
      const prefix = rows && snippetTruncated ? new TextDecoder().decode(rows.subarray(0, marketSnippetLimit)) : clean;
      const snippet = snippetTruncated ? prefix.slice(0, Math.max(0, prefix.lastIndexOf('\n'))) : prefix;
      return [{ title: text(item.title, 200), url, snippet, date: optionalText(item.date),
        lastUpdated: optionalText(item.last_updated), ...(snippetTruncated ? { snippetTruncated } : {}) }];
    }),
  };
}

export const perplexityEmbeddingEndpoint = 'https://api.perplexity.ai/v1/embeddings';
export const embeddingModels = ['pplx-embed-v2-context-0.6b', 'pplx-embed-v2-context-9b'] as const;
const embeddingSize = 1024;
const queryEmbeddingTimeoutMs = 1500;

function signedBytes(value: unknown): number[] | null {
  if (typeof value !== 'string' || value.length > embeddingSize * 2) return null;
  try {
    const vector = Array.from(atob(value), character => (character.charCodeAt(0) << 24) >> 24);
    return vector.length === embeddingSize && vector.some(Boolean) ? vector : null;
  } catch {
    return null;
  }
}

async function requestEmbeddings(apiKey: string, body: Record<string, unknown>, signal: AbortSignal, fetcher: Fetcher): Promise<unknown[] | null> {
  try {
    const response = await fetcher(perplexityEmbeddingEndpoint, {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ ...body, encoding_format: 'base64_int8', dimensions: embeddingSize }), signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const payload = await response.json() as { model?: unknown; data?: unknown } | null;
    return payload && payload.model === body.model && Array.isArray(payload.data) ? payload.data : null;
  } catch {
    return null;
  }
}

export async function embedQuery(config: Pick<PerplexityConfig, 'apiKey'>, model: string, query: string, signal: AbortSignal, fetcher: Fetcher = fetch,
  timeoutMs = queryEmbeddingTimeoutMs): Promise<number[] | null> {
  if (!(embeddingModels as readonly string[]).includes(model) || hasSensitiveQueryContent(query)) return null;
  const rows = await requestEmbeddings(config.apiKey, { model, input_type: 'query', input: query },
    AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]), fetcher);
  return rows?.length === 1 ? signedBytes((rows[0] as { embedding?: unknown } | null)?.embedding) : null;
}

export async function embedDocuments(config: Pick<PerplexityConfig, 'apiKey'>, model: string, documents: readonly (readonly string[])[], fetcher: Fetcher = fetch): Promise<number[][][] | null> {
  const rows = await requestEmbeddings(config.apiKey, { model, input_type: 'document', input: documents }, AbortSignal.timeout(60_000), fetcher);
  if (rows?.length !== documents.length) return null;
  const vectors = rows.map(row => (row as { data?: unknown } | null)?.data).map(parts => Array.isArray(parts)
    ? parts.map(part => signedBytes((part as { embedding?: unknown } | null)?.embedding)) : []);
  return vectors.every((parts, index) => parts.length === documents[index]?.length && parts.every(Boolean)) ? vectors as number[][][] : null;
}
