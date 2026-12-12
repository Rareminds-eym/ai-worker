import { AiService, dispatchIntelligentCore } from "@/entrypoint.js";
import { handleCoreHttp } from "@/core/http.js";
import { handleEmbeddingHttp } from '@/embedding/http.js';
export { EmbeddingService } from '@/embedding/entrypoint.js';
import type { Env } from "@/env.js";
export { ExecutionLedger } from "@/state/ExecutionLedger.js";
export { BudgetLedger } from "@/state/BudgetLedger.js";
export { RateLimiter } from "@/state/RateLimiter.js";
import { getCorsHeaders, handleError, jsonError, jsonOk } from "@/gateway/response.js";
import { handleUsageBatch } from "@/observability/usageConsumer.js";
import { reconcile } from "@/services/reconciliation.js";
import { doExecutionStore } from "@/services/stores.js";
import { timeboxedSso } from "@/credit/ssoCreditClient.js";
import { walletClient } from '@/credit/wallet-client.js';
import { gatewayEvidenceReader } from '@/credit/gateway-evidence.js';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: getCorsHeaders(request, env) });
      }
      const url = new URL(request.url);
      if (url.pathname.startsWith('/embeddings/')) return handleEmbeddingHttp(request,env);
      if (request.method === "POST" && url.pathname === "/v1/ai/execute") {
        return handleCoreHttp(request, input => dispatchIntelligentCore(env, input));
      }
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
    const evidence = env.AI ? gatewayEvidenceReader(env.AI, { accountId: env.CF_ACCOUNT_ID, token: env.CF_AIG_TOKEN }) : undefined;
    for (const message of batch.messages) {
      try {
        await handleUsageBatch(
          {
            execStore: store,
            nowMs: () => Date.now(),
            wallet: walletClient(env.SSO_SERVICE,30000),
            gateway: evidence ? { ai: evidence, gatewayId: env.AI_GATEWAY_ID, openRouterApiKey: env.OPENROUTER_API_KEY } : undefined,
            // Credit settlement wiring: present only when both the Gateway
            // reader and the SSO wallet are bound. Absent → credit outbox
            // events fail loudly (misconfiguration pages, spend never leaks).
            // Timeboxed generously: the queue has no user waiting on it.
            credit:
              evidence && env.SSO_SERVICE
                ? { ai: evidence, gatewayId: env.AI_GATEWAY_ID, sso: timeboxedSso(env.SSO_SERVICE, 30_000) }
                : undefined,
          },
          [{ body: message.body, ack: () => message.ack(), retry: () => message.retry({ delaySeconds: 10 }) }],
        );
      } catch {
        // A transient evidence/RPC failure must retain this outbox row and
        // retry only its message, without crashing unrelated settlements.
        console.warn(JSON.stringify({ kind: 'credit-settlement-retry', reason: 'evidence-or-accounting-unavailable' }));
        message.retry({ delaySeconds: 30 });
      }
    }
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
