import { cloudflareTransport, type CreditAttemptTracking, type WorkersAiBinding } from '@/integrations/llm/cloudflareAdapter.js';
import type { ModelTransport, ChatMessage, ModelPolicy } from '@/integrations/llm/client.js';
import { WorkerError } from '@/gateway/errors.js';
import { openRouterGateway, type OpenRouterConfig } from '@/integrations/llm/openrouterGateway.js';
export type { OpenRouterConfig } from '@/integrations/llm/openrouterGateway.js';

const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

/** REST endpoint is fixed to Cloudflare. Never bypass Gateway on failure. */
export function openRouterTransport(config: OpenRouterConfig, tracking?: CreditAttemptTracking): ModelTransport {
  function transport(timeoutMs: number) {
    openRouterGateway(config, 'chat/completions');
    const ids = new Map<string, string>();
    let logId: string | null = null;
    const wrapped = tracking ? { ...tracking, recorder: { ...tracking.recorder,
      recordOutcome: (outcome: Parameters<typeof tracking.recorder.recordOutcome>[0]) => tracking.recorder.recordOutcome({
        ...outcome, provider: 'openrouter', ...(ids.has(outcome.invocationId) ? { providerRequestId: ids.get(outcome.invocationId)! } : {}),
      }),
    } } : undefined;
    const binding: WorkersAiBinding = {
      get aiGatewayLogId() { return logId; },
      async run(model, inputs, options) {
        logId = null;
        const invocationId = options?.gateway?.metadata?.invocation_id;
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), timeoutMs);
        const capture = (json: Record<string, unknown>) => {
          if (invocationId && typeof json.id === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(json.id)) ids.set(invocationId, json.id);
          if (json.error) throw new WorkerError('INVALID_MODEL_OUTPUT', 'OpenRouter reported a generation failure');
        };
        try {
          const endpoint = openRouterGateway(config, 'chat/completions', options?.gateway?.metadata);
          const response = await (config.fetcher ?? fetch)(endpoint.url, {
              method: 'POST', redirect: 'error', signal: abort.signal,
              headers: { ...endpoint.headers, 'Content-Type': 'application/json' },
              body: JSON.stringify({ model, messages: inputs.messages, temperature: inputs.temperature,
                max_tokens: inputs.max_completion_tokens, stream: inputs.stream,
                ...(inputs.stream ? { stream_options: { include_usage: true } } : {}),
                provider: { allow_fallbacks: false },
              }),
            });
          logId = response.headers.get('cf-aig-log-id');
          if (!response.ok) {
            await response.body?.cancel();
            // One dispatch only, including unknown timeout/5xx outcomes. A new
            // user operation must not silently repeat already paid inference.
            throw new WorkerError('INVALID_MODEL_OUTPUT', `OpenRouter Gateway rejected the request (${response.status})`);
          }
          if (!response.body) throw new WorkerError('INVALID_MODEL_OUTPUT', 'OpenRouter returned an empty response');
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let bytes = 0, buffer = '';
          const consume = (chunk: Uint8Array) => {
            bytes += chunk.byteLength;
            if (bytes > MAX_OUTPUT_BYTES) throw new WorkerError('INVALID_MODEL_OUTPUT', 'Provider response exceeds policy limit');
            return decoder.decode(chunk, { stream: true });
          };
          if (inputs.stream) {
            return new ReadableStream<Uint8Array>({
              async pull(controller) {
                try {
                  const result = await reader.read();
                  if (result.done) { clearTimeout(timer); reader.releaseLock(); controller.close(); return; }
                  buffer += consume(result.value);
                  let index: number;
                  while ((index = buffer.indexOf('\n')) >= 0) {
                    const line = buffer.slice(0, index).trim(); buffer = buffer.slice(index + 1);
                    if (!line.startsWith('data:') || line.slice(5).trim() === '[DONE]') continue;
                    let json: Record<string, unknown>;
                    try { json = JSON.parse(line.slice(5)) as Record<string, unknown>; } catch { continue; }
                    capture(json);
                  }
                  if (buffer.length > MAX_OUTPUT_BYTES) throw new WorkerError('INVALID_MODEL_OUTPUT', 'Invalid provider framing');
                  controller.enqueue(result.value);
                } catch (error) {
                  clearTimeout(timer); abort.abort(); await reader.cancel().catch(() => undefined); controller.error(error);
                }
              },
              async cancel(reason) { clearTimeout(timer); abort.abort(); await reader.cancel(reason).catch(() => undefined); },
            });
          }
          try {
            for (;;) {
              const result = await reader.read(); if (result.done) break;
              buffer += consume(result.value);
            }
            buffer += decoder.decode();
            const json = JSON.parse(buffer) as Record<string, unknown>; capture(json);
            return json;
          } finally { clearTimeout(timer); await reader.cancel().catch(() => undefined); reader.releaseLock(); }
        } catch (error) {
          clearTimeout(timer); abort.abort();
          if (error instanceof WorkerError) throw error;
          // Network failure may follow dispatch; do not classify as advanceable.
          throw new WorkerError('INVALID_MODEL_OUTPUT', 'OpenRouter request failed; reconcile execution before retrying');
        }
      },
    };
    return cloudflareTransport({ ai: binding, gatewayId: config.gatewayId, credit: wrapped });
  }
  return {
    complete: (model: string, messages: ChatMessage[], policy: ModelPolicy) => transport(policy.timeoutMs).complete(model, messages, { ...policy, transportAttempts: 1 }),
    stream: (model: string, messages: ChatMessage[], policy: ModelPolicy) => transport(policy.timeoutMs).stream(model, messages, { ...policy, transportAttempts: 1 }),
  };
}
