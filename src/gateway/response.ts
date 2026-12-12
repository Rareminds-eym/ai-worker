import { toHttpStatus, WorkerError } from "@/gateway/errors.js";
import type { Env } from "@/env.js";

export function getRequestId(request: Request): string {
  const raw = request.headers.get("X-Request-ID");
  if (raw && /^[A-Za-z0-9_-]{1,128}$/.test(raw)) return raw;
  return crypto.randomUUID();
}

function parseAllowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter((s) => s.length > 0);
}

export function getCorsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = (request.headers.get("Origin") ?? "").replace(/\/$/, "");
  const headers: Record<string, string> = {
    Vary: "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Internal-Api-Key, X-API-Key, X-Request-ID",
    "Access-Control-Max-Age": "86400",
  };
  if (origin && parseAllowedOrigins(env).includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

export function jsonOk(
  request: Request,
  env: Env,
  data: unknown,
  init?: { status?: number },
): Response {
  const requestId = getRequestId(request);
  return Response.json(
    { success: true, data, error: null, requestId },
    {
      status: init?.status ?? 200,
      headers: {
        ...getCorsHeaders(request, env),
        "X-Request-ID": requestId,
        "Cache-Control": "no-store",
      },
    },
  );
}

export function jsonError(
  request: Request,
  env: Env,
  code: Parameters<typeof toHttpStatus>[0],
  message: string,
  details?: unknown,
): Response {
  const requestId = getRequestId(request);
  return Response.json(
    { success: false, data: null, error: { code, message, details: details ?? null }, requestId },
    {
      status: toHttpStatus(code),
      headers: {
        ...getCorsHeaders(request, env),
        "X-Request-ID": requestId,
        "Cache-Control": "no-store",
      },
    },
  );
}

export function handleError(request: Request, env: Env, err: unknown): Response {
  if (err instanceof WorkerError) {
    console.error(JSON.stringify({ requestId: getRequestId(request), level: "error", code: err.code }));
    return jsonError(request, env, err.code, err.message);
  }
  console.error(JSON.stringify({ requestId: getRequestId(request), level: "error", kind: "unhandled", message: String(err).slice(0, 300) }));
  return jsonError(request, env, "INTERNAL_ERROR", "Internal failure");
}
