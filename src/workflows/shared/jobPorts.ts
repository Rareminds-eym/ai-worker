import { POLICY } from "../../config/policy.js";
import { OPENROUTER_API_URL, OPENROUTER_SITE_NAME, OPENROUTER_SITE_URL } from "../../config/policy.js";
import { WorkerError } from "../../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../../integrations/llm/client.js";
import { openRouterTransport } from "../../integrations/llm/openRouterAdapter.js";
import type { EmbeddingBinding } from "../../services/embeddingClient.js";
import { doBudgetStore, doExecutionStore } from "../../services/stores.js";
import type { IBudgetStore, IExecutionStore } from "../../services/stores.js";

/** Minimal structural env surface Workflow steps need (never secrets in params). */
export interface JobEnv {
  EXECUTION_LEDGER?: DurableObjectNamespace;
  BUDGET_LEDGER?: DurableObjectNamespace;
  OPENROUTER_API_KEY?: string;
  AI_INTERNAL_SECRET?: string;
  SKILLPASSPORT_INTERNAL_URL?: string;
  EMBEDDING_SERVICE?: {
    embedText(text: string, taskType?: string): Promise<unknown>;
  };
  USAGE_QUEUE?: { send(message: { outboxId: number; executionId: string }): Promise<unknown> };
}

export interface JobPorts {
  execStore: IExecutionStore;
  budgetStore: IBudgetStore;
  transport: ModelTransport;
  internalSecret: string;
  internalBaseUrl: string;
  embedding?: EmbeddingBinding;
  sendUsage?: (message: { outboxId: number; executionId: string }) => Promise<void>;
  nowMs: () => number;
}

export function portsFromEnv(env: JobEnv): JobPorts {
  const openRouterKey = env.OPENROUTER_API_KEY ?? "";
  const internalSecret = env.AI_INTERNAL_SECRET ?? "";
  const internalBaseUrl = env.SKILLPASSPORT_INTERNAL_URL ?? "";
  if (!openRouterKey || !internalSecret || !internalBaseUrl || !env.EXECUTION_LEDGER || !env.BUDGET_LEDGER) {
    throw new WorkerError("INTERNAL_ERROR", "Service misconfigured");
  }
  return {
    execStore: doExecutionStore(env.EXECUTION_LEDGER.get(env.EXECUTION_LEDGER.idFromName("v1"))),
    budgetStore: doBudgetStore(env.BUDGET_LEDGER.get(env.BUDGET_LEDGER.idFromName("v1"))),
    transport: openRouterTransport(
      { apiKey: openRouterKey, siteUrl: OPENROUTER_SITE_URL, siteName: OPENROUTER_SITE_NAME },
      OPENROUTER_API_URL,
    ),
    internalSecret,
    internalBaseUrl,
    embedding: env.EMBEDDING_SERVICE as EmbeddingBinding | undefined,
    sendUsage: env.USAGE_QUEUE
      ? async (message: { outboxId: number; executionId: string }): Promise<void> => {
          await env.USAGE_QUEUE?.send(message);
        }
      : undefined,
    nowMs: () => Date.now(),
  };
}

export function policyForAction(action: string): ModelPolicy {
  const policy = POLICY[action];
  if (!policy) throw new WorkerError("INTERNAL_ERROR", `Missing policy for ${action}`);
  return {
    models: policy.models,
    maxTokens: policy.maxOutputTokens,
    temperature: policy.temperature,
    timeoutMs: policy.timeoutMs,
  };
}

/** Cancellation gate: only `running` executions proceed past admission. */
export async function checkExecutionOpen(
  execStore: IExecutionStore,
  executionId: string,
): Promise<boolean> {
  const rec = await execStore.getExecution(executionId);
  return rec?.state === "running";
}

export function wrapMeter(meter: { record(a: { inputTokens: number | null; outputTokens: number | null }): void }): Meter {
  return {
    record: (a) => meter.record({ inputTokens: a.inputTokens, outputTokens: a.outputTokens }),
  };
}
