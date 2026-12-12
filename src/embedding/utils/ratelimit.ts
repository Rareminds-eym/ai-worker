import type { Env } from '@/embedding/types.js';
import { RateLimitError } from '@/embedding/types.js';
import { RATE_LIMITS, RATE_LIMIT_WINDOW_SECONDS } from '@/embedding/constants.js';

export async function checkRateLimit(callerId: string, endpoint: keyof typeof RATE_LIMITS, env: Env): Promise<void> {
  const {success} = await env.RATE_LIMITER.limit({key: `${callerId}:${endpoint}`});
  if (!success) throw new RateLimitError(`Rate limit exceeded on /${endpoint}. Retry later.`, RATE_LIMIT_WINDOW_SECONDS);
}
