import { WorkerError } from "../gateway/errors.js";

export interface EmbeddingBinding {
  embedText(text: string, taskType?: string): Promise<{ embedding: number[] } | number[]>;
}

export const EXPECTED_DIMENSIONS = 1536;
export const MAX_EMBED_CHARS = 10000;

/**
 * Thin adapter over the existing embedding worker binding. Validates shape
 * (1536 finite dims) because downstream cosine math silently corrupts on
 * dimension mismatch (the legacy 768-vs-1536 incident).
 */
export async function embedText(
  binding: EmbeddingBinding | undefined,
  text: string,
  taskType = "RETRIEVAL_QUERY",
): Promise<number[]> {
  if (!binding) throw new WorkerError("INTERNAL_ERROR", "Embedding service not configured");
  const truncated = text.slice(0, MAX_EMBED_CHARS);
  if (truncated.trim().length < 10) {
    throw new WorkerError("INVALID_INPUT", "Embedding text too short");
  }
  const raw = await binding.embedText(truncated, taskType);
  const vector = Array.isArray(raw) ? raw : raw.embedding;
  if (!Array.isArray(vector) || vector.length !== EXPECTED_DIMENSIONS) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Embedding has unexpected dimensions");
  }
  if (!vector.every((v) => typeof v === "number" && Number.isFinite(v))) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Embedding contains non-finite values");
  }
  return vector;
}
