import { WorkerError } from "../gateway/errors.js";

export interface EmbeddingBinding {
  embedText(text: string, taskType?: string): Promise<{ embedding: number[] } | number[]>;
}

export const EXPECTED_DIMENSIONS = 1536;
export const EXPECTED_MODEL = "google/gemini-embedding-2-preview";
export const EXPECTED_MODEL_VERSION = "1";
/** Stage F: BGE-M3 text space served by embedding-worker after cutover. */
export const CLOUDFLARE_DIMENSIONS = 1024;
export const CLOUDFLARE_MODEL = "@cf/baai/bge-m3";
export const MAX_EMBED_CHARS = 10000;

/**
 * Thin adapter over the existing embedding worker binding. Validates shape
 * (1536 finite dims) and model/version compatibility because dimension alone
 * cannot prove query/index model parity (Fix 8).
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
  // Fix 8: verify model/version parity when binding exposes it (dimension alone insufficient)
  const meta = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const modelMeta = meta ? (meta.model as string | undefined) ?? (meta.model_name as string | undefined) ?? (meta.embedding_model as string | undefined) : undefined;
  const versionMeta = meta ? (meta.version as string | undefined) ?? (meta.model_version as string | undefined) : undefined;
  if (modelMeta && modelMeta !== EXPECTED_MODEL && modelMeta !== CLOUDFLARE_MODEL) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", `Embedding model mismatch: expected ${EXPECTED_MODEL} or ${CLOUDFLARE_MODEL}, got ${modelMeta}`);
  }
  if (versionMeta && versionMeta !== EXPECTED_MODEL_VERSION) {
    console.warn(JSON.stringify({ level: "warn", kind: "embedding-version-mismatch", expected: EXPECTED_MODEL_VERSION, got: versionMeta }));
  }
  // Fix 8: taskType must stay RETRIEVAL_QUERY for query vs DOCUMENT parity
  if (taskType !== "RETRIEVAL_QUERY" && taskType !== "RETRIEVAL_DOCUMENT") {
    console.warn(JSON.stringify({ level: "warn", kind: "embedding-task-type", taskType }));
  }
  const vector = Array.isArray(raw) ? raw : (raw as { embedding: number[] }).embedding;
  if (!Array.isArray(vector) || (vector.length !== EXPECTED_DIMENSIONS && vector.length !== CLOUDFLARE_DIMENSIONS)) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", `Embedding has unexpected dimensions: expected ${EXPECTED_DIMENSIONS} or ${CLOUDFLARE_DIMENSIONS}, got ${Array.isArray(vector) ? vector.length : "non-array"}`);
  }
  if (!vector.every((v) => typeof v === "number" && Number.isFinite(v))) {
    throw new WorkerError("INVALID_MODEL_OUTPUT", "Embedding contains non-finite values");
  }
  return vector;
}
