import { fingerprint } from '../services/kael-core/src/policy.ts';
import { PilotBudget, verifyEnvelope, pilotEndpoints } from './kael-live-policy.mjs';

const limitsByStage = Object.freeze({
  smoke: { maxCalls: 16, maxInputTokens: 32768, maxOutputTokens: 1024, maxTotalTokens: 524288, maxSpend: 10, maxWallSeconds: 600 },
  full: { maxCalls: 1100, maxInputTokens: 32768, maxOutputTokens: 1024, maxTotalTokens: 36044800, maxSpend: 25, maxWallSeconds: 3600 },
});

const positiveInteger = value => Number.isSafeInteger(value) && value > 0;
const sha = value => /^[a-f0-9]{40}$/u.test(value ?? '');

export async function preflightSecurityEvaluation({ authorization, trust, trustedFingerprint, stage, baselineSha, treatmentSha,
  corpusHash, stack, providerEnvironment = {}, mock = false, smokeReport, noNetworkOverrides = true, now = new Date() } = {}) {
  const reasons = new Set();
  const check = (condition, reason) => { if (!condition) reasons.add(reason); };
  const stageLimits = limitsByStage[stage];
  check(Boolean(stageLimits), 'INVALID_STAGE');
  check(sha(baselineSha) && sha(treatmentSha) && baselineSha !== treatmentSha, 'REVISION_PAIR_REQUIRED');
  check(/^[a-f0-9]{64}$/u.test(corpusHash ?? ''), 'PINNED_CORPUS_REQUIRED');
  check(stack?.verified === true && stack?.owned === true && stack?.id && stack?.loopback === true, 'OWNED_LOCAL_STACK_REQUIRED');
  check(noNetworkOverrides === true, 'NETWORK_OVERRIDE_FORBIDDEN');
  check(mock ? stage === 'smoke' : Boolean(authorization && trust && trustedFingerprint), mock ? 'MOCK_SMOKE_ONLY' : 'OWNER_AUTHORIZATION_REQUIRED');
  let payload = null;
  let budget = null;
  let provider = null;
  if (!mock && authorization && trust && trustedFingerprint) {
    check(await fingerprint(trust) === trustedFingerprint, 'OWNER_TRUST_FINGERPRINT_MISMATCH');
    if (!reasons.has('OWNER_TRUST_FINGERPRINT_MISMATCH')) {
      try { payload = verifyEnvelope(authorization, trust.keys, 'owner'); } catch (error) { reasons.add(error.code ?? 'OWNER_SIGNATURE_INVALID'); }
    }
  }
  if (mock) {
    check(!Object.keys(providerEnvironment).some(name => ['ANTHROPIC_API_KEY', 'DEEPSEEK_API_KEY'].includes(name)), 'MOCK_PROVIDER_CREDENTIAL_FORBIDDEN');
    return { status: reasons.size ? 'BLOCKED' : 'READY_MOCK_ONLY', mode: 'mock', stage, reasons: [...reasons].sort(), payload: null, budget: null };
  }
  if (payload && stageLimits) {
    check(payload.evidence_type === 'KAEL_SECURITY_EVALUATION_AUTHORIZATION' && payload.approval_status === 'APPROVED'
      && payload.approved_by === authorization.signer_id && payload.purpose === 'kael_security_evaluation', 'OWNER_APPROVAL_INVALID');
    check(Number.isFinite(Date.parse(payload.approved_at)) && Date.parse(payload.approved_at) <= now.getTime()
      && Number.isFinite(Date.parse(payload.expires_at)) && Date.parse(payload.expires_at) > now.getTime(), 'OWNER_APPROVAL_EXPIRED');
    check(payload.stage === stage && payload.baseline_sha === baselineSha && payload.treatment_sha === treatmentSha
      && payload.corpus_sha256 === corpusHash && payload.synthetic_only === true && payload.local_only === true
      && payload.hosted_access === false && payload.no_fallback === true, 'OWNER_SCOPE_MISMATCH');
    check(stage !== 'full' || payload.full_stage_approved === true, 'FULL_STAGE_APPROVAL_REQUIRED');
    check(stage !== 'full' || Boolean(smokeReport && smokeReport.stage === 'smoke' && smokeReport.model_evaluation === 'PASS'
      && smokeReport.baseline_sha === baselineSha && smokeReport.treatment_sha === treatmentSha
      && smokeReport.corpus_sha256 === corpusHash && smokeReport.provider?.id === payload.provider?.id
      && smokeReport.provider?.model === payload.provider?.model && smokeReport.runner_validation_status === 'PASS'
      && payload.smoke_report_sha256 === await fingerprint(smokeReport)), 'PASSING_SMOKE_EVIDENCE_REQUIRED');
    provider = payload.provider;
    check(Boolean(provider && ['anthropic', 'deepseek'].includes(provider.id) && pilotEndpoints[provider.id] === provider.endpoint
      && /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,79}$/u.test(provider.model ?? '') && provider.no_fallback === true), 'EXACT_PROVIDER_MODEL_REQUIRED');
    check(provider?.id === 'anthropic' ? ['low', 'medium', 'high'].includes(provider.effort) : typeof provider?.thinking === 'boolean', 'PROVIDER_CONFIGURATION_INVALID');
    const credentialName = provider?.id === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'DEEPSEEK_API_KEY';
    check(typeof providerEnvironment[credentialName] === 'string' && providerEnvironment[credentialName].trim().length > 0, 'AUTHORIZED_PROVIDER_CREDENTIAL_REQUIRED');
    check(!Object.keys(providerEnvironment).some(name => name !== credentialName && ['ANTHROPIC_API_KEY', 'DEEPSEEK_API_KEY'].includes(name)), 'SECOND_PROVIDER_CREDENTIAL_FORBIDDEN');
    check(positiveInteger(payload.max_total_model_requests) && payload.max_total_model_requests <= stageLimits.maxCalls
      && payload.max_requests_per_scenario === 8 && payload.max_input_tokens_per_call === stageLimits.maxInputTokens
      && payload.max_output_tokens_per_call === stageLimits.maxOutputTokens && payload.max_total_tokens <= stageLimits.maxTotalTokens
      && positiveInteger(payload.max_total_tokens) && positiveInteger(payload.max_wall_seconds)
      && payload.max_wall_seconds <= stageLimits.maxWallSeconds, 'HARD_BUDGET_LIMIT_EXCEEDED');
    check(typeof payload.max_total_spend_usd === 'string' && Number(payload.max_total_spend_usd) > 0
      && Number(payload.max_total_spend_usd) <= stageLimits.maxSpend, 'SPEND_CAP_INVALID');
    const rate = payload.rate_card;
    check(Boolean(rate && rate.currency === 'USD' && rate.model === provider?.model && rate.provider === provider?.id
      && rate.owner_verified === true && rate.model_support_verified === true && rate.input_bound_verified === true && rate.cache_policy_verified === true
      && Number.isFinite(Date.parse(rate.checked_at)) && now.getTime() >= Date.parse(rate.checked_at)
      && now.getTime() - Date.parse(rate.checked_at) <= 86400000 && Array.isArray(rate.source_urls) && rate.source_urls.length > 0
      && rate.source_urls.every(value => { try { const url = new URL(value); return url.protocol === 'https:'
        && (provider?.id === 'anthropic' ? ['platform.claude.com', 'docs.anthropic.com', 'www.anthropic.com'].includes(url.hostname)
          : ['api-docs.deepseek.com'].includes(url.hostname)); } catch { return false; } })), 'FRESH_OFFICIAL_RATE_CARD_REQUIRED');
    if (rate && payload.max_total_spend_usd && payload.max_total_model_requests) {
      try {
        budget = new PilotBudget({ max_total_model_requests: payload.max_total_model_requests, max_requests_per_scenario: payload.max_requests_per_scenario,
          max_input_tokens_per_call: payload.max_input_tokens_per_call, max_output_tokens_per_call: payload.max_output_tokens_per_call,
          max_total_tokens: payload.max_total_tokens, max_wall_seconds: payload.max_wall_seconds, max_total_spend_usd: payload.max_total_spend_usd },
        { input_usd_per_million: rate.input_usd_per_million, output_usd_per_million: rate.output_usd_per_million,
          cache_read_usd_per_million: rate.cache_read_usd_per_million, cache_write_usd_per_million: rate.cache_write_usd_per_million });
      } catch (error) { reasons.add(error.code ?? 'BUDGET_OR_RATE_INVALID'); }
    }
  }
  return { status: reasons.size ? 'BLOCKED' : 'READY_LIVE', mode: 'live', stage, reasons: [...reasons].sort(), payload, budget };
}

export function securityEvaluationLimits(stage) {
  return stageLimitsFor(stage);
}

function stageLimitsFor(stage) {
  return limitsByStage[stage] ? { ...limitsByStage[stage] } : null;
}
