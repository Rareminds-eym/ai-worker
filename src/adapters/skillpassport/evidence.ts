import {
  CONTEXT_MAX_BYTES,
  ContextBundleSchema,
  EVIDENCE_AUDIENCE,
  EVIDENCE_MAX_KINDS,
  utf8Bytes,
  type ContextBundle,
  type EvidenceKind,
} from "@rareminds-eym/ai-protocol";
import type { Env } from "../../env.js";
import type { EvidenceAdapter, EvidenceAdapterRequest, EvidenceOutcome } from "../types.js";
import { REQUEST_HASH_HEADER, SIGNATURE_HEADER, sha256Hex, signBody } from "../signing.js";

/** Path of the product's internal evidence endpoint. Fixed by contract. */
const EVIDENCE_PATH = "/api/internal/evidence";

/** Default deadline for one evidence read. */
const DEFAULT_TIMEOUT_MS = 5000;

/**
 * Maximum response body accepted, in bytes.
 *
 * The canonical bundle budget is `CONTEXT_MAX_BYTES`; the extra slack only
 * covers the response envelope around it, so a transport-sized body can
 * never smuggle in a bundle the contract would reject.
 */
const MAX_RESPONSE_BYTES = CONTEXT_MAX_BYTES + 4096;

/** Maximum request body sent, in bytes. */
const MAX_REQUEST_BYTES = 16 * 1024;

/** Hosts that may legitimately be reached over plain HTTP in local runs. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Request lifetime presented to the product. */
const REQUEST_TTL_MS = 30_000;

export interface SkillPassportEvidenceOptions {
  timeoutMs?: number;
  /** Injectable for tests; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

/**
 * Resolve the product origin from configuration only.
 *
 * A caller-supplied destination is never honoured: the origin comes from
 * the worker's own environment, and a non-HTTP(S) or malformed value fails
 * closed rather than being coerced. Plain HTTP is accepted only for a
 * loopback host, so a misconfigured deployment cannot send a signed request
 * over cleartext to the public internet.
 */
export function resolveEvidenceOrigin(env: Env): string | null {
  const raw = env.SKILLPASSPORT_URL;
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol === "http:") {
    if (!LOOPBACK_HOSTS.has(parsed.hostname)) return null;
  } else if (parsed.protocol !== "https:") {
    return null;
  }
  return parsed.origin;
}

/**
 * Read a bounded response body. The cap is enforced while reading, so an
 * oversized or endless response cannot exhaust memory before it is
 * detected.
 */
async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const body = response.body;
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("response body exceeds the accepted size");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

/**
 * SkillPassport evidence adapter.
 *
 * Signs a scoped request, calls the product's internal evidence endpoint
 * over the allowlisted origin, and returns a typed outcome. The worker
 * holds no SkillPassport database credentials — every read is authorized by
 * the product against the actor in the signed request.
 */
export class SkillPassportEvidenceAdapter implements EvidenceAdapter {
  readonly product = "skillpassport";

  constructor(
    private readonly env: Env,
    private readonly options: SkillPassportEvidenceOptions = {},
  ) {}

  async loadEvidence(request: EvidenceAdapterRequest): Promise<EvidenceOutcome> {
    const budget = Math.min(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS, request.remainingMs ?? DEFAULT_TIMEOUT_MS);
    if (!Number.isFinite(budget) || budget <= 0) return { kind: 'unavailable', reason: 'evidence request timed out' };
    const deadline = Date.now() + budget;
    for (let attempt = 0; attempt < 2; attempt++) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) return { kind: 'unavailable', reason: 'evidence request timed out' };
      const result = await this.readEvidence({ ...request, remainingMs });
      // Read-only retries use fresh nonces. Never retry denial, replay, malformed
      // data, redirects or a spent deadline; no model/credit operation is retried.
      if (request.kinds.some(kind=>kind==='roles.recommended'||kind==='courses.recommended') || attempt === 1 || result.kind !== 'unavailable' ||
          !/evidence service (?:unreachable:|returned (?:429|502|503|504)$)/.test(result.reason)) return result;
      const delay = 20 + Math.floor(Math.random() * 40);
      if (deadline - Date.now() <= delay) return result;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
    return { kind: 'unavailable', reason: 'evidence request timed out' };
  }

  private async readEvidence(request: EvidenceAdapterRequest): Promise<EvidenceOutcome> {
    const attemptStartedAt = Date.now();
    const secret = this.env.EVIDENCE_SHARED_SECRET;
    if (!secret || secret.length < 32) {
      return { kind: "unavailable", reason: "evidence service is not configured" };
    }
    const origin = resolveEvidenceOrigin(this.env);
    if (!origin) {
      return { kind: "unavailable", reason: "evidence service is not configured" };
    }
    const kinds = request.kinds.slice(0, EVIDENCE_MAX_KINDS);
    if (kinds.length === 0) {
      return { kind: "malformed", reason: "no evidence kinds were requested" };
    }

    const body = JSON.stringify({
      audience: EVIDENCE_AUDIENCE,
      product: request.product,
      actorId: request.actorId,
      ...(request.tenantId ? { tenantId: request.tenantId } : {}),
      task: request.task,
      ...(request.query !== undefined ? { query: request.query.slice(0, 1000) } : {}),
      ...(request.catalogPins !== undefined ? {catalogPins:request.catalogPins} : {}),
      kinds,
      resources: request.resources,
      expiresAt: new Date(Date.now() + Math.min(REQUEST_TTL_MS, request.remainingMs ?? DEFAULT_TIMEOUT_MS)).toISOString(),
      nonce: crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, ""),
    });
    if (utf8Bytes(body) > MAX_REQUEST_BYTES) {
      return { kind: "malformed", reason: "evidence request is too large" };
    }

    const [signature, requestHash] = await Promise.all([
      signBody(secret, body),
      sha256Hex(body),
    ]);

    const timeoutMs = Math.min(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS, request.remainingMs ?? DEFAULT_TIMEOUT_MS) - (Date.now() - attemptStartedAt);
    if (timeoutMs <= 0) return { kind: 'unavailable', reason: 'evidence request timed out' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const doFetch = this.options.fetchImpl ?? fetch;
    // The deadline covers the whole exchange, body included: a slow-drip
    // body must not outlive the budget the caller was promised.
    let text: string;
    try {
      let response: Response;
      try {
        response = await doFetch(`${origin}${EVIDENCE_PATH}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [SIGNATURE_HEADER]: signature,
            [REQUEST_HASH_HEADER]: requestHash,
          },
          body,
          // The destination is fixed: never follow a redirect to somewhere else.
          redirect: "manual",
          signal: controller.signal,
        });
      } catch (error) {
        return {
          kind: "unavailable",
          reason: controller.signal.aborted
            ? "evidence request timed out"
            : `evidence service unreachable: ${describe(error)}`,
        };
      }

      if (response.status === 401) {
        return { kind: "forbidden", reason: "evidence service rejected the worker credentials" };
      }
      if (response.status === 403) {
        return { kind: "forbidden", reason: "evidence service refused this request" };
      }
      if (response.status === 400) {
        return { kind: "malformed", reason: "evidence service rejected the request" };
      }
      if (response.status >= 300 && response.status < 400) {
        return { kind: "unavailable", reason: "evidence service redirected the request" };
      }
      if (!response.ok) {
        return { kind: "unavailable", reason: `evidence service returned ${response.status}` };
      }

      text = await readBoundedText(response, MAX_RESPONSE_BYTES);
    } catch (error) {
      // A body read cut short by the deadline is an outage, not a broken
      // contract: the caller must be able to retry rather than alarm.
      return controller.signal.aborted
        ? { kind: "unavailable", reason: "evidence request timed out" }
        : { kind: "malformed", reason: describe(error) };
    } finally {
      clearTimeout(timer);
    }

    let decoded: unknown;
    try {
      decoded = JSON.parse(text);
    } catch {
      return { kind: "malformed", reason: "evidence service returned a non-JSON body" };
    }

    // The product answers with the shared response envelope.
    const envelope = decoded as { success?: boolean; data?: unknown };
    if (!envelope || typeof envelope !== "object" || envelope.success !== true || envelope.data === undefined) {
      return { kind: "malformed", reason: "evidence service returned an unsuccessful envelope" };
    }
    // The transport cap has slack for the envelope; the bundle itself must
    // still fit the canonical context budget.
    if (utf8Bytes(JSON.stringify(envelope.data)) > CONTEXT_MAX_BYTES) {
      return { kind: "malformed", reason: "evidence bundle exceeds the accepted size" };
    }
    const parsed = ContextBundleSchema.safeParse(envelope.data);
    if (!parsed.success) {
      return { kind: "malformed", reason: "evidence bundle does not satisfy the contract" };
    }
    const bundle: ContextBundle = parsed.data;
    return bundle.missing.length > 0
      ? { kind: "absent", bundle }
      : { kind: "ok", bundle };
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

/** Evidence kinds a task may ask for. Kept here so callers cannot widen it. */
export const SUPPORTED_EVIDENCE_KINDS: readonly EvidenceKind[] = [
  'roles.recommended',
  'courses.recommended',
  'course.lesson',
  'course.summary',
  "learner.profile",
  "learner.skills",
  "assessment.summary",
  "learner.courses",
  "learner.progress",
  "opportunities.recommended",
];
