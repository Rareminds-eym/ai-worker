import { MODELS, EMBEDDING_DIMENSIONS } from '@/config/models.js';
import { EMBEDDING_TASK_TYPES } from '@/embedding/providers.js';

/** Read-only configured contract. Does not dispatch inference or inspect a wallet. */
export function embeddingCapabilities() {
  return {model:MODELS.embedding_primary,dimensions:EMBEDDING_DIMENSIONS,task_types:[...EMBEDDING_TASK_TYPES]};
}
