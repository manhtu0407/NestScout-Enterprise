export const hostedTargets = Object.freeze({
  production: Object.freeze({ ref: 'axpdymbusiwxfzurfclg', origin: 'https://axpdymbusiwxfzurfclg.supabase.co' }),
  canary: Object.freeze({ ref: 'enrnsldktcgccgsqewqv', origin: 'https://enrnsldktcgccgsqewqv.supabase.co', organization: 'bmpiuchmqpcopzlvvuum', region: 'ap-northeast-2' }),
});

export function resolveFunctionName(config: { target: string; supabaseUrl: string }, name: string, syncCandidate = process.env.EXPO_PUBLIC_KAEL_SYNC_CANDIDATE): string {
  return config.target === 'hosted-canary' && config.supabaseUrl === hostedTargets.canary.origin && name === 'kael' && syncCandidate === '1'
    ? 'kael-sync-candidate' : name;
}
