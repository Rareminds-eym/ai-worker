import { WorkerError } from '@/gateway/errors.js';

export interface OpenRouterConfig {
  apiKey?: string;
  fetcher?: typeof fetch;
}

/** Fixed direct provider origin. Credentials never follow redirects. */
export function openRouterEndpoint(config: OpenRouterConfig,
  path: 'chat/completions' | 'audio/transcriptions' | 'audio/speech' | 'embeddings', metadata: Record<string,string> = {}) {
  if (!config.apiKey) throw new WorkerError('DEPENDENCY_UNAVAILABLE','OpenRouter API key is not configured');
  const title = metadata.platform
    ? `AI Worker ${metadata.platform}${metadata.action ? ` ${metadata.action}` : ''}` : 'AI Worker';
  return {
    url: `https://openrouter.ai/api/v1/${path}`,
    headers: { Authorization: `Bearer ${config.apiKey}`, 'X-Title': title,
      ...(metadata.invocation_id ? { 'X-Request-ID': metadata.invocation_id } : {}),
    } satisfies Record<string,string>,
  };
}
