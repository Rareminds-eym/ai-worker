import type { Env as WorkerEnv } from '@/env.js';
import type { Env } from '@/embedding/types.js';
import { WorkerError } from '@/embedding/types.js';
import { RATE_LIMITS, RATE_LIMIT_WINDOW_SECONDS } from '@/embedding/constants.js';
import { doRateStore } from '@/services/stores.js';

/** Per-request adapter. Never retain request-scoped RPC bindings globally. */
export function embeddingEnvironment(env: WorkerEnv): Env {
  if (!env.OPENROUTER_API_KEY || !env.RATE_LIMITER) {
    throw new WorkerError('Embedding provider or rate limiter is not configured', 'INTERNAL_ERROR', 503);
  }
  const store = doRateStore(env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName('embedding-v1')));
  return {
    OPENROUTER_API_KEY: env.OPENROUTER_API_KEY,
    EMBEDDING_API_KEY: env.EMBEDDING_API_KEY,
    ALLOWED_ORIGINS: env.ALLOWED_ORIGINS ?? '',
    AI: env.AI,
    RATE_LIMITER: { limit: async ({key}) => {
      const endpoint = key.slice(key.lastIndexOf(':') + 1) as keyof typeof RATE_LIMITS;
      const limit = RATE_LIMITS[endpoint];
      if (!limit) return {success:false};
      return {success: await store.checkAndHit('embedding:'+key, limit, RATE_LIMIT_WINDOW_SECONDS*1000, Date.now())};
    } },
  };
}
