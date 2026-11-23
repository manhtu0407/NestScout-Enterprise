import { readKaelEdgeEnvironment } from '../../../services/kael-core/src/config.ts';
import { createEdgeVisionNormalizer, createEdgeVisionRequestBuilder, createKaelHandler } from '../../../services/kael-core/src/gateway.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  readFile(path: URL): Promise<Uint8Array<ArrayBuffer>>;
  serve(handler: (request: Request) => Promise<Response>): unknown;
};

const deployment = Deno.env.get('DENO_DEPLOYMENT_ID');
const canaryDeployment = Deno.env.get('KAEL_EDGE_VISION_CANARY_DEPLOYMENT');
const canaryUser = Deno.env.get('KAEL_EDGE_VISION_CANARY_USER');
const session = Deno.env.get('KAEL_EDGE_VISION_CANARY_SESSION');
const signingKey = Deno.env.get('KAEL_EDGE_VISION_CANARY_SIGNING_KEY');
const priceCheckedAt = Deno.env.get('KAEL_EDGE_VISION_PRICE_CHECKED_AT');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const checkedAt = priceCheckedAt && /^\d{1,12}$/.test(priceCheckedAt) ? Number(priceCheckedAt) : 0;
const loadWasm = () => Deno.readFile(new URL('./edge_vision.wasm', import.meta.url));
const edgeVision = deployment && deployment === canaryDeployment && canaryUser && uuid.test(canaryUser)
  && session && uuid.test(session) && signingKey && /^[0-9a-f]{64}$/.test(signingKey) && checkedAt > 0
  ? { userId: canaryUser.toLowerCase(), normalize: createEdgeVisionNormalizer(loadWasm),
    inference: { sessionId: session.toLowerCase(), signingKey: Uint8Array.from(signingKey.match(/../g) ?? [], part => parseInt(part, 16)),
      checkedAt, build: createEdgeVisionRequestBuilder(loadWasm) } } : undefined;

const env = readKaelEdgeEnvironment(name => Deno.env.get(name));
const standard = createKaelHandler({ env });
const canary = createKaelHandler({ env, edgeVision, canaryOnly: true });

Deno.serve(request => {
  const path = new URL(request.url).pathname;
  if (/^\/(?:functions\/v1\/)?kael-vision-canary(?:\/|$)/.test(path)) return canary(request);
  if (/^\/(?:functions\/v1\/)?kael(?:\/|$)/.test(path)) return standard(request);
  return Promise.resolve(new Response(null, { status: 404 }));
});
