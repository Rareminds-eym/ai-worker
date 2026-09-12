import type { OrchestratorEvent } from "@rareminds-eym/ai-protocol";
import { buildFrontDoorCatalogue } from "../orchestrator/catalogue.js";
import { planTurn } from "../orchestrator/index.js";
import { invokeTask } from "../orchestrator/invokeAgent.js";
import { validatePlan } from "../orchestrator/planValidator.js";
import type { Plan } from "../orchestrator/planSchema.js";
import { POLICY } from "../config/policy.js";
import type { Meter, ModelPolicy } from "../integrations/llm/client.js";
import { admitOrchestrator } from "./admission.js";
import type { AdmissionDeps } from "./admission.js";
import { createMeter, finalizeExecution } from "./finalizeExecution.js";
import type { FinalizeDeps } from "./finalizeExecution.js";
import { toSseResponse } from "./streamSession.js";
import { WorkerError } from "./errors.js";

export interface OrchestratorDispatchDeps extends AdmissionDeps, FinalizeDeps {
  transport: import("../integrations/llm/client.js").ModelTransport;
  traceId: () => string;
  /** Reserved for future task executors needing Pages/internal services. Unused in v1. */
  internalSecret?: string;
  internalBaseUrl?: string;
  /** Reserved for future task executors needing RAG retrieval. Unused in v1. */
  embedding?: import("../services/embeddingClient.js").EmbeddingBinding;
}

function planningPolicy(): ModelPolicy {
  const policy = POLICY["orchestrator.assist"];
  if (!policy) throw new WorkerError("INTERNAL_ERROR", "Missing policy for orchestrator.assist");
  return {
    models: policy.models,
    maxTokens: policy.maxOutputTokens,
    temperature: policy.temperature,
    timeoutMs: policy.timeoutMs,
  };
}

function failedEvent(
  err: unknown,
  requestId: string,
): Extract<OrchestratorEvent, { type: "failed" }> {
  const code = err instanceof WorkerError ? err.code : "INTERNAL_ERROR";
  return {
    type: "failed",
    error: {
      code,
      message: err instanceof Error ? err.message.slice(0, 500) : "Orchestration failed",
      requestId,
      retryable: false,
    },
  };
}

/**
 * Open-ended front door: admit -> plan over the door catalogue -> validate
 * every task -> execute a single task -> stream the versioned door contract.
 * Clarify/unsupported plans map to their events; plan validation denials
 * (dormant/wrong-persona tasks) become terminal `failed` with the denial
 * code — never a fabricated answer. Multi-task plans complete as
 * `unsupported`: multi-specialist synthesis needs its own prompt, goldens
 * and activation evidence before it executes. Dormant until the manifest
 * enables it — admission denies first.
 */
export async function dispatchOrchestrator(
  deps: OrchestratorDispatchDeps,
  body: unknown,
): Promise<Response> {
  const admission = await admitOrchestrator(deps, body);
  const traceId = deps.traceId();
  const meter = createMeter();
  const modelMeter: Meter = {
    record: (a) => meter.record({ inputTokens: a.inputTokens, outputTokens: a.outputTokens }),
  };

  if (admission.duplicate) {
    return Response.json(
      { success: true, data: { duplicate: true, executionId: admission.executionId }, error: null, requestId: admission.requestId },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const request = body as { input: { message: string; conversationId: string } };
  const done = (events: OrchestratorEvent[], state: "completed" | "failed"): Response =>
    toSseResponse(
      (async function* () {
        for (const event of events) yield event;
      })(),
      async () => {
        await finalizeExecution(deps, admission.executionId, {
          state,
          usage: meter,
          requestId: admission.requestId,
          traceId,
        });
      },
    );

  const catalogue = buildFrontDoorCatalogue(admission.claims.product);
  if (catalogue.length === 0) {
    // No executable tasks for this product: answer unsupported with zero
    // model spend (no planning call). The reservation settles to actuals.
    return done(
      [
        { type: "started", requestId: admission.requestId, executionId: admission.executionId },
        { type: "unsupported", reason: "No assisted tasks are available right now." },
        { type: "completed", executionId: admission.executionId, outcome: "unsupported" },
      ],
      "completed",
    );
  }

  let plan: Plan;
  try {
    plan = await planTurn(
      deps.transport,
      planningPolicy(),
      modelMeter,
      {
        message: request.input.message,
        conversationId: request.input.conversationId,
        remainingTokens: admission.budgetCapTokens,
      },
      catalogue,
    );
    validatePlan(plan, { maxHops: 1, eligible: catalogue });
  } catch (err) {
    return done(
      [
        { type: "started", requestId: admission.requestId, executionId: admission.executionId },
        failedEvent(err, admission.requestId),
      ],
      "failed",
    );
  }

  if (plan.kind === "clarify") {
    return done(
      [
        { type: "started", requestId: admission.requestId, executionId: admission.executionId },
        { type: "clarification", question: plan.question },
        { type: "completed", executionId: admission.executionId, outcome: "clarify" },
      ],
      "completed",
    );
  }
  if (plan.kind === "unsupported") {
    return done(
      [
        { type: "started", requestId: admission.requestId, executionId: admission.executionId },
        { type: "unsupported", reason: plan.reason },
        { type: "completed", executionId: admission.executionId, outcome: "unsupported" },
      ],
      "completed",
    );
  }
  // maxHops 1 above rejects multi-task plans with BUDGET_EXCEEDED (failed
  // event, never a partial composite). Multi-specialist synthesis needs its
  // own prompt, goldens and activation evidence before it executes.
  const task = plan.tasks[0];
  if (!task) {
    return done(
      [
        { type: "started", requestId: admission.requestId, executionId: admission.executionId },
        failedEvent(new WorkerError("INTERNAL_ERROR", "Empty plan"), admission.requestId),
      ],
      "failed",
    );
  }

  async function* execute(): AsyncIterable<OrchestratorEvent> {
    yield { type: "started", requestId: admission.requestId, executionId: admission.executionId };
    let invoked;
    try {
      invoked = await invokeTask(task.agentId, task.feature, task.input, {
        transport: deps.transport,
        meter: modelMeter,
        requestId: admission.requestId,
        executionId: admission.executionId,
      });
    } catch (err) {
      yield failedEvent(err, admission.requestId);
      return;
    }
    if (invoked.kind === "bounded") {
      yield { type: "delta", sequence: 0, text: JSON.stringify(invoked.data) };
      yield { type: "completed", executionId: admission.executionId, outcome: "answered" };
      return;
    }
    let sequence = 0;
    try {
      for await (const event of invoked.events) {
        if (event.type === "delta") {
          yield { type: "delta", sequence: sequence++, text: event.text };
        } else if (event.type === "completed") {
          yield { type: "completed", executionId: admission.executionId, outcome: "answered" };
        } else if (event.type === "failed") {
          yield {
            type: "failed",
            error: {
              code: event.error.code,
              message: event.error.message,
              requestId: admission.requestId,
              retryable: event.error.retryable,
            },
          };
        }
      }
    } catch (err) {
      yield failedEvent(err, admission.requestId);
    }
  }

  return toSseResponse(execute(), async (terminal) => {    await finalizeExecution(deps, admission.executionId, {
      state: terminal.outcome === "completed" ? "completed" : "failed",
      usage: meter,
      requestId: admission.requestId,
      traceId,
    });
  });
}
