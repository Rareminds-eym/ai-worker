import { MODELS, MODEL_ALIASES, EMBEDDING_DIMENSIONS } from '@/config/models.js';
import { ProviderError } from '@/embedding/types.js';

/** Equal dimensions alone do not establish a compatible vector space. */
export function validateEmbeddingResponse(json: unknown, count: number): {index:number;embedding:number[]}[] {
  if (!json || typeof json !== 'object') throw new ProviderError('Invalid embedding response',502);
  const value = json as {object?:unknown; model?:unknown; data?:unknown};
  if (value.model !== MODELS.embedding_primary && !(typeof value.model === 'string' && MODEL_ALIASES[MODELS.embedding_primary]?.includes(value.model))) {
    throw new ProviderError('Incompatible embedding model',502);
  }
  if (value.object !== 'list' || !Array.isArray(value.data) || value.data.length !== count) throw new ProviderError('Invalid embedding result count',502);
  const data = [...value.data] as {index:number;embedding:number[]}[];
  data.sort((a,b)=>a?.index-b?.index);
  if (data.some((item,index)=>!item || item.index!==index || !Array.isArray(item.embedding) || item.embedding.length!==EMBEDDING_DIMENSIONS ||
    !item.embedding.every(n=>typeof n==='number' && Number.isFinite(n)) || !item.embedding.some(n=>n!==0))) {
    throw new ProviderError('Invalid embedding vectors',502);
  }
  return data;
}
