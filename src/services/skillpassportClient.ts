import {
  ApplyAnalysisPayloadSchema,
  GetAttemptPayloadSchema,
  GetQuestionsPayloadSchema,
  INTERNAL_ACTIONS,
  InternalResultSchema,
  SearchRolesPayloadSchema,
} from "@rareminds-eym/ai-protocol";
import type { InternalAction } from "@rareminds-eym/ai-protocol";
import { WorkerError } from "../gateway/errors.js";

export interface ServiceCredentials {
  /** Shared HMAC secret (AI_INTERNAL_SECRET). Never logged, never modelled. */
  secret: string;
  /** Base URL of the SkillPassport Pages app, e.g. https://skillpassport.rareminds.in */
  baseUrl: string;
  /** Per-request user binding (from the admitted execution assertion). */
  userId: string;
  timeoutMs?: number;
}

const enc = new TextEncoder();

function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
}

async function signServiceToken(secret: string, actions: string[], ttlSec = 300): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = b64urlEncode(enc.encode(JSON.stringify({ alg: "HS256", typ: "svc" })));
  const payload = b64urlEncode(
    enc.encode(JSON.stringify({ app: "ai-worker", actions, iat: nowSec, exp: nowSec + ttlSec })),
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(`${header}.${payload}`)));
  return `${header}.${payload}.${b64urlEncode(sig)}`;
}

async function signUserClaim(secret: string, sub: string): Promise<{ claim: string; sig: string }> {
  const claim = b64urlEncode(enc.encode(JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + 60 })));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(claim)));
  return { claim, sig: b64urlEncode(sig) };
}

/**
 * Authenticated client for SkillPassport's internal AI gateway. One fixed
 * action per call; responses validated against the shared envelope.
 * Payload schemas are validated by each tool before calling.
 */
export async function callInternalAi<T = unknown>(
  creds: ServiceCredentials,
  action: InternalAction,
  payload: Record<string, unknown>,
  fetchFn: typeof fetch = fetch,
): Promise<T> {
  if (!INTERNAL_ACTIONS.includes(action)) {
    throw new WorkerError("INVALID_INPUT", `Unknown internal action '${action}'`);
  }
  if (!creds.secret || !creds.baseUrl || !creds.userId) {
    throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
  }
  const timeoutMs = creds.timeoutMs ?? 15000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const token = await signServiceToken(creds.secret, [action]);
    const user = await signUserClaim(creds.secret, creds.userId);
    const res = await fetchFn(`${creds.baseUrl.replace(/\/$/, "")}/api/internal/ai/v1`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "X-Ai-Claim": user.claim,
        "X-Ai-Sig": user.sig,
      },
      body: JSON.stringify({ action, requestId: crypto.randomUUID(), payload }),
      signal: controller.signal,
    });
    if (!res.ok) {
      if (res.status === 401) throw new WorkerError("UNAUTHORIZED", "Internal gateway denied credentials");
      if (res.status === 403) throw new WorkerError("UNAUTHORIZED", "Internal gateway denied scope");
      if (res.status === 404) throw new WorkerError("INVALID_INPUT", "Internal gateway has no such action");
      if (res.status === 409) throw new WorkerError("IDEMPOTENCY_CONFLICT", "Internal gateway revision conflict");
      throw new WorkerError("DEPENDENCY_UNAVAILABLE", `Internal gateway error (status ${res.status})`);
    }
    const json = (await res.json()) as unknown;
    const parsed = InternalResultSchema.safeParse(json);
    if (!parsed.success || !parsed.data.ok) {
      const code = !parsed.success ? "unknown" : (parsed.data as { error: { code: string } }).error.code;
      if (code === "VALIDATION_ERROR" || code === "BAD_REQUEST") {
        throw new WorkerError("INVALID_INPUT", "Internal gateway rejected payload");
      }
      if (code === "NOT_FOUND") throw new WorkerError("INVALID_INPUT", "Internal gateway found nothing");
      throw new WorkerError("DEPENDENCY_UNAVAILABLE", "Internal gateway failed");
    }
    return (parsed.data as { data: T }).data;
  } catch (err) {
    if (err instanceof WorkerError) throw err;
    if (err instanceof Error && err.name === "AbortError") {
      throw new WorkerError("DOWNSTREAM_TIMEOUT", "Internal gateway timed out");
    }
    throw new WorkerError("DEPENDENCY_UNAVAILABLE", "Internal gateway unreachable");
  } finally {
    clearTimeout(timer);
  }
}

export {
  ApplyAnalysisPayloadSchema,
  GetAttemptPayloadSchema,
  GetQuestionsPayloadSchema,
  SearchRolesPayloadSchema,
};
