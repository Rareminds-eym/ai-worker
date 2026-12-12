import { WorkerError } from "@/gateway/errors.js";
import type { GatewayLogEntry, WorkersAiBinding } from "@/integrations/llm/cloudflareAdapter.js";
import { MODEL_ALIASES } from '@/config/models.js';

export type CostResolution =
  | { state: "resolved"; logId: string; cost: string; source?: 'openrouter'; gatewayMetadata?: Record<string, unknown>; usage?: {
      source: 'openrouter-generation'; inputTokens: number | null; outputTokens: number | null;
      nativeInputTokens: number | null; nativeOutputTokens: number | null;
    } }
  | { state: "not-found" }
  | { state: "rejected"; detail: string };

/** Map a recorded attempt outcome to an SSO invocation status. */
export function statusForOutcome(ok: boolean, errorKind: string | null): string {
  if (ok) return "succeeded";
  if (errorKind === "timeout") return "timed_out";
  if (errorKind === "cancelled") return "cancelled";
  return "failed";
}

function timeoutRace<T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new WorkerError("DOWNSTREAM_TIMEOUT", label)), timeoutMs);
  });
  return Promise.race([work, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/**
 * Normalize a Gateway cost number to a plain decimal string (≤12 places)
 * for the SQL precision guard. `String()` on tiny floats yields exponent
 * form ("4.0596e-7") which the ledger regex — correctly — rejects, so real
 * micro-costs must be expanded here. Returns null when the value genuinely
 * exceeds supported precision (nonzero rounding to zero): callers hold for
 * ops waiver, never substitute zero.
 */
export function toDecimalCost(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  const plain = value.toFixed(12);
  if (value !== 0 && Number(plain) === 0) return null;
  return plain;
}

/**
 * Verify native Gateway or direct OpenRouter evidence for one invocation. Returns resolved with a
 * decimal cost string, not-found (retry silently later), or rejected
 * (alert + hold for ops — never auto-zeroed). Transport failures and
 * timeouts THROW so callers retry; they never resolve to zero.
 */
export async function resolveInvocationCost(
  ai: WorkersAiBinding,
  gatewayId: string | undefined,
  expected: { invocationId: string; model: string; provider?: 'openrouter'; providerRequestId?: string;
    completedEmbedding?: boolean;
    /** Only set after this audio response was fully read and validated. */
    completedMedia?: 'transcribe' | 'speak' },
  logCandidate: string | null,
  opts: { timeoutMs: number; openRouterApiKey?: string; fetcher?: typeof fetch },
): Promise<CostResolution> {
  if (expected.provider === 'openrouter') return resolveOpenRouterCost(expected,opts);
  if (!gatewayId || typeof ai.gateway !== "function") return { state: "not-found" };
  const reader = ai.gateway(gatewayId);
  if (!logCandidate && !reader.findLog) return { state: 'not-found' };
  let log: GatewayLogEntry;
  try {
    const candidate = logCandidate ? await timeoutRace(reader.getLog(logCandidate), opts.timeoutMs, 'Gateway log lookup timed out')
      : await timeoutRace(reader.findLog!(expected.invocationId), opts.timeoutMs, 'Gateway log search timed out');
    if (!candidate) return { state: 'not-found' };
    if (logCandidate && candidate.id !== logCandidate) return { state: 'rejected', detail: 'GATEWAY_LOG_ID_MISMATCH' };
    log = candidate;
    if (log.metadata?.invocation_id !== expected.invocationId && reader.findLog) {
      const recovered = await timeoutRace(reader.findLog(expected.invocationId), opts.timeoutMs, 'Gateway log search timed out');
      if (!recovered) return { state: 'not-found' };
      log = recovered;
    }
  } catch (err) {
    if (err instanceof WorkerError && err.code === "DOWNSTREAM_TIMEOUT") throw err;
    throw new WorkerError(
      "DEPENDENCY_UNAVAILABLE",
      `Gateway log lookup failed: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200),
    );
  }
  const meta = log.metadata ?? {};
  if (meta["invocation_id"] !== expected.invocationId) {
    return { state: "rejected", detail: "GATEWAY_CORRELATION_MISMATCH" };
  }
  if (log.model !== undefined && log.model !== expected.model) {
    return { state: "rejected", detail: "GATEWAY_IDENTITY_MISMATCH" };
  }
  const customCost = (log as { custom_cost?: unknown }).custom_cost;
  // Cloudflare returns false for standard pricing; only overrides or
  // malformed flags must be rejected.
  if (customCost !== undefined && customCost !== false) {
    return { state: "rejected", detail: "UNAPPROVED_CUSTOM_COST" };
  }
  if (log.provider === 'openrouter') return { state: 'rejected', detail: 'PROVIDER_IDENTITY_REQUIRED' };

  const cost = toDecimalCost(log.cost);
  if (cost === null) return { state: "not-found" };
  return { state: "resolved", logId: log.id, cost, ...(log.metadata ? { gatewayMetadata: log.metadata } : {}) };
}

/** Verified direct provider generation evidence; no Cloudflare log is required. */
async function resolveOpenRouterCost(
  expected: { invocationId: string; model: string; providerRequestId?: string; completedMedia?: 'transcribe' | 'speak'; completedEmbedding?: boolean },
  opts: { timeoutMs: number; openRouterApiKey?: string; fetcher?: typeof fetch },
): Promise<CostResolution> {
    if (!opts.openRouterApiKey || !expected.providerRequestId) return { state: 'not-found' };
    if (!/^[a-zA-Z0-9_-]{1,200}$/.test(expected.providerRequestId)) return { state: 'rejected', detail: 'PROVIDER_REQUEST_ID_INVALID' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    try {
      const response = await (opts.fetcher ?? fetch)(`https://openrouter.ai/api/v1/generation?id=${encodeURIComponent(expected.providerRequestId)}`, {
        headers: { Authorization: `Bearer ${opts.openRouterApiKey}` }, signal: controller.signal, redirect: 'manual',
      });
      if (response.status === 404) { await response.body?.cancel(); return { state: 'not-found' }; }
      if (!response.ok) { await response.body?.cancel(); throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'OpenRouter cost lookup unavailable'); }
      if (!response.body) return { state: 'not-found' };
      const reader = response.body.getReader(); let bytes = 0; let body = ''; const decoder = new TextDecoder();
      try {
        for (;;) {
          const chunk = await reader.read(); if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > 1024 * 1024) throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Provider cost response exceeds limit');
          body += decoder.decode(chunk.value, { stream: true });
        }
        body += decoder.decode();
      } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
      const data = (JSON.parse(body) as { data?: Record<string, unknown> }).data;
      if (!data || data.id !== expected.providerRequestId ||
        !(data.model === expected.model || typeof data.model==='string' && MODEL_ALIASES[expected.model]?.includes(data.model)) || data.is_byok === true) {
        return { state: 'rejected', detail: 'PROVIDER_COST_IDENTITY_MISMATCH' };
      }
      // Audio generation records may legitimately have no chat finish reason.
      // Require our validated successful response AND matching, non-streamed,
      // non-cancelled provider audio evidence before accepting this exception.
      const completedAudio = expected.completedMedia !== undefined && data.finish_reason === null
        && data.api_type === (expected.completedMedia === 'transcribe' ? 'stt' : 'tts')
        && data.streamed === false && data.cancelled === false && data.is_byok === false;
      const completedEmbedding=expected.completedEmbedding===true && data.finish_reason===null
        && ['embedding','embeddings'].includes(String(data.api_type)) && data.streamed===false && data.cancelled===false && data.is_byok===false;
      if ((typeof data.finish_reason !== 'string' || !data.finish_reason) && !completedAudio && !completedEmbedding) return { state: 'not-found' };
      const providerCost = toDecimalCost(data.total_cost);
      if (providerCost === null) return { state: 'not-found' };
      const tokenCount = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
      const usage = { source: 'openrouter-generation' as const,
        inputTokens: tokenCount(data.tokens_prompt), outputTokens: tokenCount(data.tokens_completion),
        nativeInputTokens: tokenCount(data.native_tokens_prompt), nativeOutputTokens: tokenCount(data.native_tokens_completion) };
      return { state: 'resolved', logId: `openrouter:${expected.providerRequestId}`, cost: providerCost, source: 'openrouter',
        ...(Object.values(usage).some(value => typeof value === 'number') ? { usage } : {}) };
    } finally { clearTimeout(timer); }
}
