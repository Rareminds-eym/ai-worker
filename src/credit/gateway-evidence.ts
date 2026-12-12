import type { GatewayLogEntry, WorkersAiBinding } from '@/integrations/llm/cloudflareAdapter.js';
import { WorkerError } from '@/gateway/errors.js';

/** Fixed-origin, bounded metadata reads only. Never fetches log payloads. */
export function gatewayEvidenceReader(ai: WorkersAiBinding, options: {
  accountId?: string; token?: string; fetcher?: typeof fetch; timeoutMs?: number;
}): WorkersAiBinding {
  if (!options.accountId || !options.token) return ai;
  const accountId = options.accountId;
  const fetcher = options.fetcher ?? fetch;
  async function read(gateway: string, suffix: string): Promise<unknown> {
    const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai-gateway/gateways/${encodeURIComponent(gateway)}/logs${suffix}`, {
      headers: { Authorization: `Bearer ${options.token}` }, redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs ?? 10000),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Gateway evidence lookup unavailable');
    }
    const reader = response.body.getReader(); const decoder = new TextDecoder();
    let bytes = 0; let body = '';
    try {
      for (;;) {
        const part = await reader.read(); if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > 1024 * 1024) throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Gateway evidence response exceeds limit');
        body += decoder.decode(part.value, { stream: true });
      }
      body += decoder.decode();
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
    const result = JSON.parse(body) as { success?: boolean; result?: unknown };
    if (result.success !== true) throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Gateway evidence lookup unavailable');
    return result.result;
  }
  function log(value: unknown): GatewayLogEntry {
    if (!value || typeof value !== 'object' || typeof (value as GatewayLogEntry).id !== 'string') {
      throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Gateway evidence is malformed');
    }
    const row = value as GatewayLogEntry & { custom_cost?: unknown };
    const metadata = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
    // Whitelist evidence, excluding request/response bodies and arbitrary fields.
    return { id: row.id, model: row.model, provider: row.provider, cost: row.cost,
      metadata, ...({ custom_cost: row.custom_cost }) };
  }
  return {
    run: (model, input, config) => ai.run(model, input, config),
    gateway: gateway => ({
      getLog: async id => log(await read(gateway, `/${encodeURIComponent(id)}`)),
      findLog: async invocationId => {
        const query = new URLSearchParams({ search: invocationId, per_page: '50' });
        const result = await read(gateway, `?${query}`);
        if (!Array.isArray(result) || result.length > 50) throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Gateway search evidence is malformed');
        const matches = result.map(log).filter(row => row.metadata?.invocation_id === invocationId);
        if (matches.length > 1) throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Gateway invocation evidence is ambiguous');
        return matches[0] ?? null;
      },
    }),
  };
}
