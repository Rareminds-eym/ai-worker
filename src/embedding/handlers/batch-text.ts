import { callDocProvider, EMBEDDING_MODEL_ID, EMBEDDING_VECTOR_DIMENSIONS } from '@/embedding/providers.js';
import { ValidationError } from '@/embedding/types.js';
import type { Env } from '@/embedding/types.js';
import { checkRateLimit } from '@/embedding/utils/ratelimit.js';

export function validateTextBatch(input: unknown): string[] {
  if (!Array.isArray(input) || input.length<1 || input.length>20 || input.some(value=>typeof value!=='string' || !value.trim() || value.length>6000)) throw new ValidationError('Provide 1–20 nonempty text chunks, each at most 6000 characters.','INVALID_INPUT');
  return input as string[];
}
/** Separate RPC contract: unlike embedText(array), returns one document vector per string. */
export async function embedTextsCore(input: unknown, env: Env, callerId = 'rpc') {
  const chunks=validateTextBatch(input);
  if (!env.OPENROUTER_API_KEY) throw new Error('Embedding provider is not configured');
  await checkRateLimit(callerId,'doc',env);
  const result=await callDocProvider(chunks,env.OPENROUTER_API_KEY,callerId,env.ALLOWED_ORIGINS);
  if (result.embeddings.length!==chunks.length || result.embeddings.some((item,index)=>item.index!==index || item.embedding.length!==EMBEDDING_VECTOR_DIMENSIONS || !item.embedding.every(Number.isFinite))) throw new Error('Invalid embedding batch response');
  return {embeddings:result.embeddings.map(item=>({...item,dimensions:item.embedding.length})),model:EMBEDDING_MODEL_ID,dimensions:EMBEDDING_VECTOR_DIMENSIONS};
}
