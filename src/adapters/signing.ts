/**
 * Request signing for product evidence APIs.
 *
 * The body is signed end-to-end with a shared HMAC secret, so every field
 * inside it is bound: substituting the actor, the product, the task or the
 * requested kinds invalidates the signature. The receiver verifies the
 * signature over the exact bytes and separately checks the audit hash.
 */

/** Signature header carrying the HMAC over the body. */
export const SIGNATURE_HEADER = "x-evidence-signature";
/** Header carrying the sha-256 audit hash of the same bytes. */
export const REQUEST_HASH_HEADER = "x-evidence-request-hash";

const encoder = new TextEncoder();

export function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** sha-256 hex of the exact bytes that are signed. */
export async function sha256Hex(value: string): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

/** `v1=<hex hmac>` over the body bytes. */
export async function signBody(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return `v1=${toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(body)))}`;
}
