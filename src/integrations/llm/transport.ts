import type { ModelTransport } from '@/integrations/llm/client.js';
import { cloudflareTransport, type CreditAttemptTracking, type WorkersAiBinding } from '@/integrations/llm/cloudflareAdapter.js';
import { openRouterTransport, type OpenRouterConfig } from '@/integrations/llm/openrouterAdapter.js';

/** Registered server model IDs select the transport; browsers cannot set URLs. */
export function modelTransport(ai: WorkersAiBinding, gatewayId?: string,
  openRouter?: OpenRouterConfig, credit?: CreditAttemptTracking): ModelTransport {
  const native = cloudflareTransport({ ai, gatewayId, credit });
  const external = openRouterTransport({ ...openRouter, gatewayId }, credit);
  return {
    complete: (model, messages, policy) => (model.startsWith('@cf/') ? native : external).complete(model, messages, policy),
    stream: (model, messages, policy) => (model.startsWith('@cf/') ? native : external).stream(model, messages, policy),
  };
}
