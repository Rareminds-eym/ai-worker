import { AiService } from "./entrypoint.js";
import type { Env } from "./env.js";
export { ExecutionLedger } from "./state/ExecutionLedger.js";
export { BudgetLedger } from "./state/BudgetLedger.js";
export { RateLimiter } from "./state/RateLimiter.js";
export { AnalysisWorkflow } from "./workflows/analysis/AnalysisWorkflow.js";
export { ArtifactEvaluationWorkflow } from "./workflows/artifact-evaluation/ArtifactEvaluationWorkflow.js";
import { WorkerError } from "./gateway/errors.js";
import { getCorsHeaders, handleError, jsonError, jsonOk } from "./gateway/response.js";
import { readJsonBody } from "./gateway/validate.js";
import { dispatchCareerChat } from "./gateway/dispatch.js";
import type { DispatchDeps } from "./gateway/dispatch.js";
import { handleUsageBatch } from "./observability/usageConsumer.js";
import { reconcile } from "./services/reconciliation.js";
import { openRouterTransport } from "./integrations/llm/openRouterAdapter.js";
import { OPENROUTER_API_URL, OPENROUTER_SITE_NAME, OPENROUTER_SITE_URL } from "./config/policy.js";
import { doBudgetStore, doExecutionStore, doRateStore } from "./services/stores.js";

function unauthorized(request: Request, env: Env): Response | null {
  if (request.method === "OPTIONS" || new URL(request.url).pathname === "/health") return null;
  const expected = env.AI_API_KEY ?? "";
  if (!expected) {
    return jsonError(request, env, "INTERNAL_ERROR", "Service misconfigured");
  }
  const got =
    request.headers.get("X-Internal-Api-Key") ??
    request.headers.get("X-API-Key") ??
    request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ??
    "";
  if (got.length !== expected.length) {
    return jsonError(request, env, "UNAUTHORIZED", "Missing or invalid credentials");
  }
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) {
    return jsonError(request, env, "UNAUTHORIZED", "Missing or invalid credentials");
  }
  return null;
}

async function handleRun(request: Request, env: Env): Promise<Response> {
  // Same dispatch as the RPC method: HTTP ingress is a second door into the
  // same gateway, used for local verification and debugging only.
  const body = await readJsonBody(request);
  const assertSecret = env.AI_ASSERT_SECRET ?? "";
  const openRouterKey = env.OPENROUTER_API_KEY ?? "";
  const executionLedger = env.EXECUTION_LEDGER;
  const budgetLedger = env.BUDGET_LEDGER;
  const rateLimiter = env.RATE_LIMITER;
  if (!assertSecret || !openRouterKey || !executionLedger || !budgetLedger || !rateLimiter) {
    throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
  }
  const sendUsage = env.USAGE_QUEUE
    ? async (message: { outboxId: number; executionId: string }): Promise<void> => {
        await env.USAGE_QUEUE?.send(message);
      }
    : undefined;
  return (async () => {
    const out = await dispatchCareerChat(
      {
        execStore: doExecutionStore(executionLedger.get(executionLedger.idFromName("v1"))),
        budgetStore: doBudgetStore(budgetLedger.get(budgetLedger.idFromName("v1"))),
        rateStore: doRateStore(rateLimiter.get(rateLimiter.idFromName("v1"))),
        assertSecret,
        newExecutionId: () => crypto.randomUUID(),
        nowMs: () => Date.now(),
        transport: openRouterTransport(
          { apiKey: openRouterKey, siteUrl: OPENROUTER_SITE_URL, siteName: OPENROUTER_SITE_NAME },
          OPENROUTER_API_URL,
        ),
        sendUsage,
        traceId: () => crypto.randomUUID(),
      } satisfies DispatchDeps,
      body,
    );
    if (out instanceof Response) return out;
    return Response.json(out, { headers: { "Cache-Control": "no-store" } });
  })();
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: getCorsHeaders(request, env) });
      }
      const url = new URL(request.url);
      if (request.method === "GET" && (url.pathname === "/health" || url.pathname === "/")) {
        return jsonOk(request, env, { service: "ai-api", status: "ok" });
      }
      const denied = unauthorized(request, env);
      if (denied) return denied;
      if (request.method === "POST" && url.pathname === "/run") {
        return await handleRun(request, env);
      }
      return jsonError(request, env, "INVALID_INPUT", "Unknown route");
    } catch (err) {
      return handleError(request, env, err);
    }
  },

  async queue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
    if (!env.EXECUTION_LEDGER) {
      console.error(JSON.stringify({ level: "error", kind: "usage-consumer", error: "missing ledger binding" }));
      throw new Error("Service misconfigured");
    }
    const store = doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("v1")));
    await handleUsageBatch(
      { execStore: store, nowMs: () => Date.now() },
      batch.messages.map((m) => ({
        body: m.body,
        ack: () => m.ack(),
      })),
    );
  },

  /**
   * Scheduled reconciliation sweep (cron). Redelivers pending usage and
   * alerts stuck executions. Never settles spend by guess; never replays
   * model work. Inert until a cron trigger is deployed (gated).
   */
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    void _event;
    if (!env.EXECUTION_LEDGER || !env.USAGE_QUEUE) {
      console.error(JSON.stringify({ level: "error", kind: "reconciler", error: "missing bindings" }));
      return;
    }
    const store = doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("v1")));
    const queue = env.USAGE_QUEUE;
    ctx.waitUntil(
      reconcile(
        {
          execStore: store,
          sendUsage: async (message) => {
            await queue.send(message);
          },
          nowMs: () => Date.now(),
          onAlert: (alert) => {
            console.error(JSON.stringify({ level: "error", kind: "reconciler-alert", alert }));
          },
        },
        { batchLimit: 25 },
      ).then(
        (report) => {
          console.log(JSON.stringify({ level: "info", kind: "reconciler", ...report }));
        },
        (err: unknown) => {
          console.error(
            JSON.stringify({ level: "error", kind: "reconciler", error: err instanceof Error ? err.message : "unknown" }),
          );
        },
      ),
    );
  },
};

export { AiService };
