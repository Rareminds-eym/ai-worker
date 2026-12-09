import { WorkerError } from '@/gateway/errors.js';

export interface OpenRouterConfig {
  accountId?: string;
  gatewayId?: string;
  apiKey?: string;
  gatewayToken?: string;
  fetcher?: typeof fetch;
}

/** Fixed provider-native paths only; credentials never follow redirects. */
export function openRouterGateway(config: OpenRouterConfig,
  path: 'chat/completions' | 'audio/transcriptions' | 'audio/speech', metadata: Record<string, string> = {}) {
  if (!config.accountId || !/^[a-f0-9]{32}$/i.test(config.accountId) || !config.gatewayId
    || !/^[a-zA-Z0-9_-]{1,128}$/.test(config.gatewayId) || !config.apiKey) {
    throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'OpenRouter Gateway configuration is incomplete');
  }
  return {
    url: `https://gateway.ai.cloudflare.com/v1/${config.accountId}/${config.gatewayId}/openrouter/${path}`,
    headers: { Authorization: `Bearer ${config.apiKey}`,
      ...(config.gatewayToken ? { 'cf-aig-authorization': `Bearer ${config.gatewayToken}` } : {}),
      'cf-aig-metadata': JSON.stringify(metadata), 'cf-aig-collect-log': 'true',
      'cf-aig-collect-log-payload': 'false', 'cf-aig-skip-cache': 'true', 'cf-aig-max-attempts': '1',
    } satisfies Record<string, string>,
  };
}
