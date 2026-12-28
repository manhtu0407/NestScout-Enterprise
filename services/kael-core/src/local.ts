import { readFileSync } from 'node:fs';
import { createKaelHost } from './gateway.ts';
import type { Json } from './gateway.ts';

export const kaelModule = new WebAssembly.Module(readFileSync(process.env.KAEL_EDGE_VISION_MODULE ?? new URL('../../../supabase/functions/kael/edge_vision.wasm', import.meta.url)));
export const kael = createKaelHost(kaelModule, { log: () => {} });

type Row = { [key: string]: Json };
type Tool = Row & { id: string; description: string; inputSchema: Json; sideEffect: string; resource: string };
type Source = Row & { source_id: string; revision: number; publication: string; title: string; content: string; aliases: string[]; case_data: Json };
type Contract = Row & {
  anthropic: { endpoint: string; version: string }; deepseek: { endpoint: string; servedModels: string[] };
  perplexity: { search: string; embeddings: string; embeddingModels: string[] }; effects: string[]; limits: Record<string, number>;
  sovereignModelCalls: number; serverOperations: string[]; quotaReply: string; transitions: Record<string, string[]>;
};
export type ModelRequest = { system: string; transcript: Json; tools: Json; maxOutputTokens: number; signal?: AbortSignal; steady?: boolean };
export type ModelProvider = { kind: string; config: Json; review?: boolean; meter?: Json };

const settled = (name: string, input: Json) => {
  const answer = kael.evaluate(name, input);
  if (answer && typeof answer === 'object' && !Array.isArray(answer) && typeof answer.error === 'string') throw new Error(answer.error);
  return answer;
};

export const contract = kael.evaluate('contract') as Contract;
export const canonicalJson = (value: Json) => kael.evaluate('canonical_json', { value }) as string;
export const fingerprint = (value: Json) => kael.evaluate('fingerprint', { value }) as string;
export const toolRegistry = kael.evaluate('tools.registry') as Tool[];
export const validateArguments = (tool: Tool, input: Json) => kael.evaluate('tools.valid', { name: tool.id, input }) as boolean;
export const serviceCases = kael.evaluate('knowledge.cases') as Row[];
export const knowledgeSources = kael.evaluate('knowledge.sources') as Source[];
export const knowledgeSnapshot = (sources: Json = null) => settled('knowledge.snapshot', { sources }) as Source[];
export const knowledgeSeedSnapshot = () => settled('knowledge.seed', null) as Source[];
export const sourceRegistry = () => settled('knowledge.registry', null) as Row;
export const normalizeKnowledge = (text: string) => kael.evaluate('knowledge.normalize', { text }) as string;

export class ProviderError extends Error {
  readonly provider: string;
  readonly kind: string;
  readonly outputStarted: boolean;
  readonly httpStatus: number | null;

  constructor(failure: Row) {
    super(String(failure.message));
    this.provider = String(failure.provider);
    this.kind = String(failure.kind);
    this.outputStarted = failure.outputStarted === true;
    this.httpStatus = typeof failure.httpStatus === 'number' ? failure.httpStatus : null;
  }
}

export async function completeModel(providers: ModelProvider[], { signal, ...request }: ModelRequest, onText: (delta: string) => void, fetcher: typeof fetch, options: Row = {}): Promise<Row> {
  const answer = await kael.call('model.complete', { providers, request, ...options } as unknown as Json, { fetcher, onText, signal }) as Row;
  if (answer.error) throw Object.assign(new ProviderError(answer.error as Row), { notices: answer.notices, quotaExhausted: answer.quotaExhausted });
  return { ...answer.turn as Row, notices: answer.notices ?? [] };
}

export function createModelProvider(id: 'anthropic' | 'deepseek', config: Row, fetcher: typeof fetch) {
  return { id, model: String(config.model), complete: (request: ModelRequest, onText: (delta: string) => void) => completeModel([{ kind: id, config }], request, onText, fetcher) };
}

export const createAnthropicProvider = (config: Row, fetcher: typeof fetch = fetch) => createModelProvider('anthropic', config, fetcher);
export const createDeepSeekProvider = (config: Row, fetcher: typeof fetch = fetch) => createModelProvider('deepseek', config, fetcher);
export const agent = (input: Json) => kael.evaluate('agent', input);

export async function readEvents(body: ReadableStream<Uint8Array>): Promise<string[]> {
  const read = await kael.call('sse.read', { url: 'https://stream.kael.invalid/' }, { fetcher: async () => new Response(body) }) as { events: string[]; error?: string };
  if (read.error) throw new Error(`The event stream ended with ${read.error}`);
  return read.events;
}

export const embedQuery = (apiKey: string, model: string, query: string, fetcher: typeof fetch = fetch, timeoutMs: number | null = null) =>
  kael.call('embed.query', { apiKey, model, query, timeoutMs }, { fetcher }) as Promise<number[] | null>;
export const embedDocuments = (apiKey: string, model: string, documents: string[][], fetcher: typeof fetch = fetch) =>
  kael.call('embed.documents', { apiKey, model, documents }, { fetcher }) as Promise<number[][][] | null>;
