import { anthropicRequestBody, createAnthropicProvider } from './anthropic.ts';
import type { AnthropicConfig } from './anthropic.ts';
import type { KaelConfig } from './config.ts';
import { deepseekFlashModel } from './config.ts';
import { createDeepSeekProvider, deepseekEndpoint, deepseekRequestBody } from './deepseek.ts';
import { ProviderError } from './model.ts';
import type { Fetcher, ModelProvider } from './model.ts';
import type { ServerRpc } from './store.ts';

export const pilotServedModels = [deepseekFlashModel, 'DeepSeek-V4.1-Flash-1214'] as const;

export type ModelMeter = {
  reserve(attempt: string, model: string, purpose: 'review' | 'generation' | 'fallback', maxOutput: number, inputBound: number): Promise<boolean>;
  settle(attempt: string, servedModel: string, input: number, output: number): Promise<void>;
};

export function pilotModelMeter(rpc: ServerRpc, identity: { actor: string; pilot: string; run: string }): ModelMeter {
  const base = (attempt: string) => ({ p_actor: identity.actor, p_pilot: identity.pilot, p_run_id: identity.run, p_attempt: attempt });
  return {
    async reserve(attempt, model, purpose, maxOutput) {
      const reserve = await rpc('kael_native_model_attempt', { ...base(attempt), p_action: 'reserve', p_model: model,
        p_purpose: purpose, p_max_output: maxOutput }, AbortSignal.timeout(5000));
      if (!reserve.ok) { await reserve.body?.cancel(); return false; }
      return await reserve.json() === true;
    },
    async settle(attempt, servedModel, input, output) {
      const settle = await rpc('kael_native_model_attempt', { ...base(attempt), p_action: 'settle', p_served_model: servedModel,
        p_input: input, p_output: output }, AbortSignal.timeout(5000));
      await settle.body?.cancel();
    },
  };
}

export function accountModelMeter(rpc: ServerRpc, identity: { actor: string; run: string }, onQuotaExhausted: () => void): ModelMeter {
  const base = (attempt: string) => ({ p_actor: identity.actor, p_run_id: identity.run, p_attempt: attempt });
  return {
    async reserve(attempt, model, purpose, maxOutput, inputBound) {
      const reserve = await rpc('kael_account_model_attempt', { ...base(attempt), p_action: 'reserve', p_model: model,
        p_purpose: purpose, p_input_bound: inputBound, p_max_output: maxOutput }, AbortSignal.timeout(5000));
      if (!reserve.ok) { await reserve.body?.cancel(); return false; }
      const status = await reserve.json();
      if (status === 'quota_exhausted') onQuotaExhausted();
      return status === 'reserved';
    },
    async settle(attempt, servedModel, input, output) {
      const settle = await rpc('kael_account_model_attempt', { ...base(attempt), p_action: 'settle', p_served_model: servedModel,
        p_input: input, p_output: output }, AbortSignal.timeout(5000));
      await settle.body?.cancel();
    },
  };
}

export function campaignDeepSeek(config: NonNullable<KaelConfig['deepseek']>, meter: ModelMeter, fetcher: Fetcher,
  purpose: 'review' | 'generation'): ModelProvider {
  const options = { ...config, verifiedModels: pilotServedModels, thinking: purpose === 'generation' && config.thinking };
  const model = createDeepSeekProvider(options, fetcher);
  return { id: model.id, model: model.model, async complete(request, onText) {
    if (request.signal.aborted) throw new ProviderError('deepseek', 'cancelled', 'The turn was cancelled.');
    const inputBound = new TextEncoder().encode(JSON.stringify(deepseekRequestBody(options, request))).length;
    if (request.maxOutputTokens > 4096 || inputBound > 60_000) {
      throw new ProviderError('deepseek', 'budget', 'The campaign request exceeded its input or output limit.');
    }
    const attempt = crypto.randomUUID();
    if (!await meter.reserve(attempt, model.model, purpose, request.maxOutputTokens, inputBound)) {
      throw new ProviderError('deepseek', 'budget', 'The campaign reservation was refused.');
    }
    const result = await model.complete(request, onText);
    await meter.settle(attempt, result.model, result.usage.inputTokens, result.usage.outputTokens);
    return result;
  } };
}

export function haikuRescue(config: AnthropicConfig, meter: ModelMeter, fetcher: Fetcher): ModelProvider {
  const options: AnthropicConfig = { ...config, model: 'claude-haiku-5-5', effort: 'low', serverFallback: false, thinking: 'disabled' };
  const model = createAnthropicProvider(options, fetcher);
  return { id: model.id, model: model.model, async complete(request, onText) {
    if (request.signal.aborted) throw new ProviderError('anthropic', 'cancelled', 'The turn was cancelled.');
    const inputBound = new TextEncoder().encode(JSON.stringify(anthropicRequestBody(options, request))).length;
    const attempt = crypto.randomUUID();
    if (request.maxOutputTokens > 4096 || inputBound > 60_000 || !await meter.reserve(attempt, model.model, 'fallback', request.maxOutputTokens, inputBound)) {
      throw new ProviderError('anthropic', 'budget', 'The rescue reservation was refused.');
    }
    const result = await model.complete(request, onText);
    await meter.settle(attempt, result.model, result.usage.inputTokens, result.usage.outputTokens);
    return result;
  } };
}

export function pilotRoute(text: string): { thinking: boolean; reason: string } {
  const thinking = /suy nghĩ kỹ|phân tích kỹ|so sánh.*(?:rủi ro|phương án)|think carefully|reason carefully/iu.test(text);
  return { thinking, reason: thinking ? 'explicit_precision_request' : 'default_low_cost_flash' };
}

export function developerPilotProviders(config: KaelConfig, actorId: string, runId: string, text: string, fetcher: Fetcher,
  onProviderFailure: (kind: string, httpStatus?: number) => void = () => {}, generation?: string): ModelProvider[] {
  if (!config.developerPilotId || !config.deepseek) return [];
  const route = pilotRoute(text);
  const providerConfig = { ...config.deepseek, thinking: route.thinking, verifiedModels: pilotServedModels };
  const provider = createDeepSeekProvider(providerConfig, async (url, init) => {
    if (url !== deepseekEndpoint || init.method !== 'POST' || init.redirect !== 'error') {
      throw new ProviderError('deepseek', 'unavailable', 'The pilot transport was denied.');
    }
    return fetcher(url, init);
  });
  const charge = async (callId: string, action: string, model: string, input = 0, cached = 0, output = 0) => {
    try {
      const response = await fetcher(`${config.supabaseUrl}/rest/v1/rpc/kael_pilot_charge`, {
        method: 'POST', redirect: 'error',
        headers: { 'content-type': 'application/json', apikey: config.supabaseServiceKey,
          ...(!config.supabaseServiceKey.startsWith('sb_secret_') ? { authorization: `Bearer ${config.supabaseServiceKey}` } : {}),
          ...(generation ? { 'x-kael-pilot-generation': generation } : {}) },
        body: JSON.stringify({ p_pilot: config.developerPilotId, p_actor: actorId, p_run: runId, p_call: callId, p_action: action,
          p_thinking: route.thinking, p_model: model, p_input: input, p_cached: cached, p_output: output }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new ProviderError('deepseek', 'budget', 'The durable budget could not be verified.');
      }
      const result = await response.json() as { ok?: unknown } | null;
      if (result === null || typeof result.ok !== 'boolean') throw new ProviderError('deepseek', 'budget', 'The budget response was invalid.');
      return { ok: result.ok };
    } catch {
      throw new ProviderError('deepseek', 'budget', 'The durable budget could not be verified.');
    }
  };
  return [{
    id: 'deepseek', model: providerConfig.model,
    async complete(request, onText) {
      if (request.signal.aborted) throw new ProviderError('deepseek', 'cancelled', 'The run was cancelled.');
      if (request.maxOutputTokens > 4096 || new TextEncoder().encode(JSON.stringify(deepseekRequestBody(providerConfig, request))).length > 60_000) {
        throw new ProviderError('deepseek', 'budget', 'The pilot request exceeded its input or output limit.');
      }
      const callId = crypto.randomUUID();
      try {
        const reserved = await charge(callId, 'reserve', providerConfig.model);
        if (!reserved.ok) throw new ProviderError('deepseek', 'budget', 'The pilot budget or authorization did not permit this call.');
      } catch (error) {
        onProviderFailure('budget');
        throw error;
      }
      let outputStarted = false;
      try {
        const result = await provider.complete(request, delta => { outputStarted = true; onText(delta); }).catch(error => {
          if (error instanceof ProviderError) onProviderFailure(error.kind, error.httpStatus);
          else onProviderFailure('unknown');
          throw error;
        });
        const settled = await charge(callId, 'settle', result.model, result.usage.inputTokens, result.usage.cachedInputTokens, result.usage.outputTokens);
        if (settled.ok !== true) throw new ProviderError('deepseek', 'budget', 'The provider usage could not be reconciled.', outputStarted);
        return result;
      } catch (error) {
        try { await charge(callId, 'uncertain', providerConfig.model); } catch {
          throw new ProviderError('deepseek', 'budget', 'The reservation remains held; further paid calls are blocked.', outputStarted);
        }
        throw error;
      }
    },
  }];
}
