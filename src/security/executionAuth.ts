import { WorkerError } from "../gateway/errors.js";
import { serializePlatformPromptPayload } from '@rareminds-eym/ai-protocol';

export interface AssertionClaims {
  issuer: string;
  audience: string;
  action: string;
  userId: string;
  tenantId?: string;
  product: string;
  entitlements: string[];
  /** Product-server projection of authenticated SSO roles; never browser input. */
  roles?: string[];
  promptHash?: string;
  issuedAt: number;
  expiresAt: number;
  /**
   * Credit-system turn binding mirror (see Pages assertion.ts). Optional
   * until Phase 4 issuance; Phase 3 admission cross-checks sessionId /
   * operationId / workerInputHash against the envelope and frozen input.
   */
  sessionId?: string;
  operationId?: string;
  workerInputHash?: string;
}

const enc = new TextEncoder();

function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): Uint8Array {
  const padded = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

/**
 * Server-side issuance helper (Pages + tests). Never runs in the browser;
 * never logs or returns the secret.
 */
export async function signAssertion(secret: string, claims: AssertionClaims): Promise<string> {
  const payload = b64urlEncode(enc.encode(JSON.stringify(claims)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(payload)));
  return `v1.${payload}.${b64urlEncode(sig)}`;
}

export interface VerifyOptions {
  audience: string;
  nowMs?: number;
  maxSkewMs?: number;
}

/** Verifies signature, issuer allowlist is caller-enforced, expiry and audience. */
export async function verifyAssertion(
  secret: string,
  token: string,
  opts: VerifyOptions,
): Promise<AssertionClaims> {
  const deny = (message: string): never => {
    throw new WorkerError("UNAUTHORIZED", message);
  };
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") deny("Malformed assertion");
  const [payloadB64, sigB64] = [parts[1], parts[2]];
  let ok = false;
  try {
    ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), b64urlDecode(sigB64), enc.encode(payloadB64));
  } catch {
    ok = false;
  }
  if (!ok) deny("Invalid assertion signature");
  let claims: AssertionClaims;
  try {
    claims = JSON.parse(new TextDecoder().decode(b64urlDecode(payloadB64))) as AssertionClaims;
  } catch {
    deny("Malformed assertion payload");
    throw new Error("unreachable");
  }
  if (claims.audience !== opts.audience) deny("Wrong assertion audience");
  const now = opts.nowMs ?? Date.now();
  const skew = opts.maxSkewMs ?? 30_000;
  if (typeof claims.expiresAt !== "number" || claims.expiresAt <= now - skew) {
    deny("Expired assertion");
  }
  if (typeof claims.issuedAt !== "number" || claims.issuedAt > now + skew) {
    deny("Assertion issued in the future");
  }
  if (!claims.action || !claims.userId || !claims.product) deny("Assertion missing required claims");
  if (claims.promptHash !== undefined && (typeof claims.promptHash !== 'string' || !/^[a-f0-9]{64}$/.test(claims.promptHash))) deny('Assertion has malformed prompt binding');
  if (claims.roles !== undefined && (!Array.isArray(claims.roles) || claims.roles.length > 16 ||
    claims.roles.some(role => typeof role !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(role)))) {
    deny('Assertion has malformed role claims');
  }
  if (
    (claims.sessionId !== undefined && (typeof claims.sessionId !== "string" || claims.sessionId.length === 0)) ||
    (claims.operationId !== undefined &&
      (typeof claims.operationId !== "string" ||
        claims.operationId.length === 0 ||
        claims.operationId.length > 128)) ||
    (claims.workerInputHash !== undefined &&
      (typeof claims.workerInputHash !== "string" || !/^[0-9a-f]{64}$/.test(claims.workerInputHash)))
  ) {
    deny("Assertion has malformed credit binding claims");
  }
  return claims;
}

export async function hashPlatformPrompt(input: unknown): Promise<string | undefined> {
  const payload = serializePlatformPromptPayload(input);
  if (payload === null) return undefined;
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(payload));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function verifyPlatformPromptBinding(claims: AssertionClaims, input: unknown, requireLegacySystem = false): Promise<void> {
  const actual = await hashPlatformPrompt(input);
  const object = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  if (claims.promptHash !== undefined ? claims.promptHash !== actual : actual !== undefined && (object.prompt !== undefined || object.prompts !== undefined || requireLegacySystem)) {
    throw new WorkerError('UNAUTHORIZED', 'Platform instructions do not match the signed execution');
  }
}
