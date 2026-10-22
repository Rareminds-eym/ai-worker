import { AiService } from "./entrypoint.js";
import type { Env } from "./env.js";
export { ExecutionLedger } from "./state/ExecutionLedger.js";
export { BudgetLedger } from "./state/BudgetLedger.js";
export { RateLimiter } from "./state/RateLimiter.js";
import { getCorsHeaders, handleError, jsonError, jsonOk } from "./gateway/response.js";
import { handleUsageBatch } from "./observability/usageConsumer.js";
import { reconcile } from "./services/reconciliation.js";
import { doExecutionStore } from "./services/stores.js";
import { timeboxedSso } from "./credit/ssoCreditClient.js";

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
      {
        execStore: store,
        nowMs: () => Date.now(),
        // Credit settlement wiring: present only when both the Gateway
        // reader and the SSO wallet are bound. Absent → credit outbox
        // events fail loudly (misconfiguration pages, spend never leaks).
        // Timeboxed generously: the queue has no user waiting on it.
        credit:
          env.AI && env.SSO_SERVICE
            ? { ai: env.AI, gatewayId: env.AI_GATEWAY_ID, sso: timeboxedSso(env.SSO_SERVICE, 30_000) }
            : undefined,
      },
      batch.messages.map((m) => ({
        body: m.body,
        ack: () => m.ack(),
        retry: () => m.retry({ delaySeconds: 10 }),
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
    ctx.waitUntil((async () => {
      await store.expireAcceptedPlans(Date.now(), 25);
      await store.expireVideoReplayResults?.(Date.now(), 25);
      const expired = await store.listExpiredContextSnapshots(Date.now(), 25);
      await Promise.all(expired.map(row => store.deleteContextSnapshot(row.root_id, row.turn_id, row.task_id)));
    })().catch(() => { console.error(JSON.stringify({ level: 'error', kind: 'context-retention-failed' })); }));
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
