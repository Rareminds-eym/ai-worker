import { WorkerError } from "../gateway/errors.js";
import type { GatewayLogEntry, WorkersAiBinding } from "../integrations/llm/cloudflareAdapter.js";

export type CostResolution =
  | { state: "resolved"; logId: string; cost: string }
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
 * Verify Gateway cost evidence for one invocation. Returns resolved with a
 * decimal cost string, not-found (retry silently later), or rejected
 * (alert + hold for ops — never auto-zeroed). Transport failures and
 * timeouts THROW so callers retry; they never resolve to zero.
 */
export async function resolveGatewayCost(
  ai: WorkersAiBinding,
  gatewayId: string | undefined,
  expected: { invocationId: string; model: string },
  logCandidate: string | null,
  opts: { timeoutMs: number },
): Promise<CostResolution> {
  if (!logCandidate) return { state: "not-found" };
  if (!gatewayId || typeof ai.gateway !== "function") return { state: "not-found" };
  let log: GatewayLogEntry;
  try {
    log = await timeoutRace(ai.gateway(gatewayId).getLog(logCandidate), opts.timeoutMs, "Gateway log lookup timed out");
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
  const cost = toDecimalCost(log.cost);
  if (cost === null) return { state: "not-found" };
  return { state: "resolved", logId: log.id, cost };
}
