import type { Env as WorkerEnv } from '@/env.js';
import { embeddingEnvironment } from '@/embedding/environment.js';
import { authenticate } from '@/embedding/auth.js';
import { handleTextEmbed } from '@/embedding/handlers/text.js';
import { handleImageEmbed } from '@/embedding/handlers/image.js';
import { handleDocEmbed } from '@/embedding/handlers/doc.js';
import { handleBatchTextEmbed } from '@/embedding/handlers/batch-http.js';
import { handleError, jsonError } from '@/embedding/utils/response.js';

/** Compatibility HTTP surface; closed unless its internal API secret is set. */
export async function handleEmbeddingHttp(request: Request, bindings: WorkerEnv): Promise<Response> {
  const requestId = crypto.randomUUID();
  try {
    const env = embeddingEnvironment(bindings);
    if (!env.EMBEDDING_API_KEY) return jsonError('Embedding HTTP access is not configured',503,'INTERNAL_ERROR',requestId,request,undefined,env);
    const context = await authenticate(request,env,requestId);
    const path = new URL(request.url).pathname;
    const handler = ({'/embeddings/text':handleTextEmbed,'/embeddings/batch-text':handleBatchTextEmbed,'/embeddings/image':handleImageEmbed,'/embeddings/doc':handleDocEmbed} as Record<string,typeof handleTextEmbed>)[path];
    if (!handler) return jsonError('Route not found',404,'NOT_FOUND',requestId,request,undefined,env);
    if (request.method !== 'POST') return jsonError('Method not allowed',405,'METHOD_NOT_ALLOWED',requestId,request,undefined,env);
    if (request.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
      return jsonError('Content-Type must be application/json',415,'INVALID_INPUT',requestId,request,undefined,env);
    }
    return await handler(request,context,env);
  } catch(error) { return handleError(error,requestId,request); }
}
