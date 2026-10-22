import type { ContextBundle, OrchestratorEvent } from "@rareminds-eym/ai-protocol";
import { OrchestratorRequestSchema, parseOrchestratorRequestInput, OrchestratorBoundedResultSchema } from '@rareminds-eym/ai-protocol';
import { buildFrontDoorCatalogue, buildExplicitTaskCatalogue } from "../orchestrator/catalogue.js";
import { planTurn } from "../orchestrator/index.js";
import { invokeTask } from "../orchestrator/invokeAgent.js";
import { validatePlan } from "../orchestrator/planValidator.js";
import type { Plan, PlannedTask } from "../orchestrator/planSchema.js";
import { POLICY } from "../config/policy.js";
import type { PilotFlag } from "../config/pilot.js";
import { gatherContext } from "../context/gather.js";
import { hashContextTask } from "../context/task-identity.js";
import { knowledgeAudience } from '../knowledge/audience.js';
import { requirementsFor } from '../context/requirements.js';
import { bindPlanInputs, explicitTaskRoute } from '../orchestrator/bind-inputs.js';
import { checkpointPlan } from '../orchestrator/checkpoint.js';
import { rootTransport } from '../orchestrator/root-transport.js';
import { creditRuntime } from '../credit/runtime.js';
import type { DispatchDeps } from './dispatch.js';
import type { Meter, ModelPolicy } from "../integrations/llm/client.js";
import { admitOrchestrator } from "./admission.js";
import type { AdmissionDeps } from "./admission.js";
import { createMeter, finalizeExecution } from "./finalizeExecution.js";
import type { FinalizeDeps } from "./finalizeExecution.js";
import { toSseResponse } from "./streamSession.js";
import { WorkerError } from "./errors.js";
import { decodeVideoReplay, encodeVideoReplay } from '../orchestrator/video-replay.js';
import { serializeCanonicalInput } from '@rareminds-eym/ai-protocol';
import { sha256Hex } from '../adapters/signing.js';

export interface OrchestratorDispatchDeps extends AdmissionDeps, FinalizeDeps, DispatchDeps {
  transport: import("../integrations/llm/client.js").ModelTransport;
  traceId: () => string;
  /** Reserved for future task executors needing RAG retrieval. Unused in v1. */
  embedding?: import("../services/embeddingClient.js").EmbeddingBinding;
  /**
   * Product API configuration. Personal tasks fail closed when absent.
   */
  evidenceEnv?: {
    SKILLPASSPORT_URL?: string;
    EVIDENCE_SHARED_SECRET?: string;
  };
  /**
   * Legacy rollout metadata; never permission to skip task evidence.
   */
  pilot?: PilotFlag;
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
 * code â€” never a fabricated answer. Multi-task plans complete as
 * `unsupported`: multi-specialist synthesis needs its own prompt, goldens
 * and activation evidence before it executes. Dormant until the manifest
 * enables it â€” admission denies first.
 */
export async function dispatchOrchestrator(
  deps: OrchestratorDispatchDeps,
  body: unknown,
): Promise<Response> {
  const startedAt = deps.nowMs();
  const admission = await admitOrchestrator(deps, body);
  const traceId = deps.traceId();
  const meter = createMeter();
  const modelMeter: Meter = {
    record: (a) => meter.record({ inputTokens: a.inputTokens, outputTokens: a.outputTokens }),
  };

  if (admission.duplicate) {
    const previousInput = parseOrchestratorRequestInput(OrchestratorRequestSchema.parse(body).input)!;
    if (previousInput.kind === 'task' && previousInput.task.action === 'seniorEducator.summarize-video') {
      const record = await deps.execStore.getExecution(admission.executionId);
      const replay = record?.state === 'completed' ? decodeVideoReplay(record.result, deps.nowMs()) : null;
      if (replay) {
        // A pinned old context is insufficient authority to replay private output.
        const evidence = await prepareEvidence({ id: 'video-replay', ...explicitTaskRoute(previousInput.task.action), input: previousInput.task.input, dependsOn: [] },
          admission, deps, deps.nowMs() + 5000, false);
        const revision = await sha256Hex(serializeCanonicalInput(previousInput.task.input));
        const reference = `video-job:${previousInput.task.input.jobId}`;
        if (!evidence.evidence.some(item => item.kind === 'video.source' && item.reference === reference && item.revision === revision)) {
          throw new WorkerError('FEATURE_ACCESS_DENIED', 'The frozen video source is no longer authorized');
        }
        return toSseResponse((async function* () {
          yield { type: 'result' as const, result: replay };
          yield { type: 'completed' as const, executionId: admission.executionId, outcome: 'answered' as const };
        })(), () => undefined);
      }
    }
    return Response.json(
      { success: true, data: { duplicate: true, executionId: admission.executionId }, error: null, requestId: admission.requestId },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const request = OrchestratorRequestSchema.parse(body);
  const { transport: trackedTransport, creditGate } = await (async () => {
    try { return creditRuntime(deps, admission); }
    catch (error) {
      await finalizeExecution(deps, admission.executionId, {
        state: 'failed', usage: meter, requestId: admission.requestId, traceId,
        creditOperationRecordId: admission.credit?.operationRecordId,
      });
      throw error;
    }
  })();
  const canonicalInput = parseOrchestratorRequestInput(request.input)!;
  const executionTimeoutMs = canonicalInput.kind === 'task' ? POLICY[canonicalInput.task.action]?.timeoutMs ?? planningPolicy().timeoutMs : planningPolicy().timeoutMs;
  const transport = rootTransport(trackedTransport, {
    budget: admission.budgetCapTokens,
    maxAttempts: 4,
    deadline: startedAt + executionTimeoutMs,
    now: deps.nowMs,
  });
  const input = parseOrchestratorRequestInput(request.input)!;
  let replayResult: import('@rareminds-eym/ai-protocol').OrchestratorBoundedResult | undefined;
  const tagged = 'kind' in request.input;
  const platformInstructions = input.kind === 'task' && input.task.action === 'careerTalentStrategist.chat'
    ? input.task.input.system : input.kind === 'assist' ? input.prompt?.system : undefined;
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
          creditOperationRecordId: admission.credit?.operationRecordId,
        });
      },
    );

  const catalogue = input.kind === 'task' ? buildExplicitTaskCatalogue(admission.claims.product) : buildFrontDoorCatalogue(admission.claims.product);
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
    if (input.kind === 'task') {
      // Closed protocol union + fixed mapping: callers cannot name arbitrary personas.
      const route = explicitTaskRoute(input.task.action);
      plan = { kind: 'delegate', synthesis: 'single', tasks: [{
        id: 't1', ...route,
        input: input.task.input, dependsOn: [],
      }] };
    } else {
      plan = await planTurn(
      transport,
      planningPolicy(),
      modelMeter,
      {
        message: input.message,
        conversationId: input.conversationId,
        remainingTokens: admission.budgetCapTokens,
        routing: {
          product: admission.claims.product,
          roles: admission.claims.roles ?? [],
          ...(input.prompt?.system ? { instructions: input.prompt.system } : {}),
          ...(input.history ? { history: input.history } : {}),
        },
      },
      catalogue,
      creditGate,
    );
    }
    validatePlan(plan, { maxHops: 1, eligible: catalogue });
    plan = bindPlanInputs(plan, input);
    plan = await checkpointPlan(deps.execStore, admission.operationId, admission.executionId,
      await hashContextTask(admission.operationId, { input: request.input, userId: admission.claims.userId, product: admission.claims.product, tenantId: admission.claims.tenantId ?? null, roles: admission.claims.roles ?? [] }),
      plan, deps.nowMs());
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
      // The evidence gate runs for the selected task before the persona
      // executes. On the orchestrator-only path a gate failure is terminal:
      // it never falls back to the old generator.
      const evidence = await prepareEvidence(task, admission, deps, startedAt + executionTimeoutMs);
      if (evidence && evidence.missing.length > 0) {
        yield { type: "clarification", question: task.agentId === 'senior-educator' ? 'The required lesson context is unavailable. Please check course access and try again.' : "Please add or update your learner profile and skills so I can provide personalized career guidance." };
        yield { type: "completed", executionId: admission.executionId, outcome: "clarify" };
        return;
      }
      invoked = await invokeTask(task.agentId, task.feature, task.input, {
        transport,
        meter: modelMeter,
        requestId: admission.requestId,
        executionId: admission.executionId,
        creditGate,
        ...(platformInstructions ? { platformInstructions } : {}),
        ...(evidence ? { evidence } : {}),
      });
    } catch (err) {
      yield failedEvent(err, admission.requestId);
      return;
    }
    if (invoked.kind === "bounded") {
      if (tagged) {
        const result = OrchestratorBoundedResultSchema.safeParse({ kind: invoked.resultKind, data: invoked.data });
        if (!result.success) {
          yield failedEvent(new WorkerError('INTERNAL_ERROR', 'Task returned an invalid bounded result'), admission.requestId);
          return;
        }
        if (input.kind === 'task' && input.task.action === 'seniorEducator.summarize-video') replayResult = result.data;
        yield { type: 'result', result: result.data };
      } else {
        yield { type: "delta", sequence: 0, text: JSON.stringify(invoked.data) };
      }
      yield { type: "completed", executionId: admission.executionId, outcome: "answered" };
      return;
    }
    let sequence = 0;
    let partialText = '';
    const terminalFailure = (failure: Extract<OrchestratorEvent, { type: 'failed' }>): OrchestratorEvent =>
      partialText ? { type: 'partial', executionId: admission.executionId, text: partialText, error: { ...failure.error, retryable: false } } : failure;
    try {
      for await (const event of invoked.events) {
        if (event.type === "delta") {
          partialText = (partialText + event.text).slice(0, 8000);
          yield { type: "delta", sequence: sequence++, text: event.text };
        } else if (event.type === "completed") {
          yield { type: "completed", executionId: admission.executionId, outcome: "answered" };
        } else if (event.type === "failed") {
          yield terminalFailure({
            type: "failed",
            error: {
              code: event.error.code,
              message: event.error.message,
              requestId: admission.requestId,
              retryable: event.error.retryable,
            },
          });
        }
      }
    } catch (err) {
      yield terminalFailure(failedEvent(err, admission.requestId));
    }
  }

  return toSseResponse(execute(), async (terminal) => {    await finalizeExecution(deps, admission.executionId, {
      state: terminal.outcome === "completed" ? "completed" : "failed",
      usage: meter,
      requestId: admission.requestId,
      traceId,
      creditOperationRecordId: admission.credit?.operationRecordId,
      ...(terminal.outcome === 'completed' && replayResult ? { result: encodeVideoReplay(replayResult, deps.nowMs()) } : {}),
    });
  });
}

/**
 * Prepare the evidence for the selected task.
 *
 * Every selected task passes this gate, including compatibility inputs and
 * reviewed no-evidence tasks. Rollout metadata cannot bypass authorization.
 */
async function prepareEvidence(
  task: PlannedTask,
  admission: Awaited<ReturnType<typeof admitOrchestrator>>,
  deps: OrchestratorDispatchDeps,
  deadline: number,
  pin = true,
): Promise<ContextBundle> {
  const action = `${task.agentId}.${task.feature}`;
  const requirements = requirementsFor(action);
  if (!deps.evidenceEnv && requirements && (requirements.required.length || requirements.optional.length)) {
    throw new WorkerError("INTERNAL_ERROR", "The orchestrator-only path is not configured");
  }
  // The evidence belongs to the SELECTED task, not to the door's own route.
  const input = task.input as { conversationId?: string; message?: string } | undefined;
  const turnId = input?.conversationId ?? admission.operationId;
  const audience = knowledgeAudience(admission.claims);
  const result = await gatherContext(
    { ...deps.evidenceEnv } as never,
    {
      action,
      product: admission.claims.product,
      actorId: admission.claims.userId,
      ...(task.agentId === 'senior-educator' && (task.feature === 'suggest' || task.feature === 'tutor-chat' || task.feature === 'generate-material') ? {
        resources: [
          { kind: 'course', id: (task.input as { courseId: string }).courseId },
          ...((task.input as { lessonId?: string }).lessonId ? [{ kind: 'lesson', id: (task.input as { lessonId: string }).lessonId }] : []),
        ],
      } : {}),
      ...(task.agentId === 'senior-educator' && task.feature === 'summarize-video' ? { resources: [{ kind: 'video-job', id: (task.input as { jobId: string }).jobId }] } : {}),
      ...(audience ? { knowledgeAudience: audience } : {}),
      query: input?.message ?? '',
      remainingMs: Math.max(0, deadline - deps.nowMs()),
      ...(admission.claims.tenantId ? { tenantId: admission.claims.tenantId } : {}),
      requestId: admission.requestId,
      rootId: admission.operationId,
      turnId,
      inputHash: await hashContextTask(turnId, { task, knowledgeAudience: audience, promptHash: admission.claims.promptHash ?? null }),
      ...(pin ? { snapshotStore: deps.execStore } : {}),
      // The request's clock, not the wall clock: freshness and the pin TTL
      // must be judged against the same time the admission used.
      nowMs: deps.nowMs(),
    },
  );
  switch (result.kind) {
    case "ready":
    case "missing_context":
      return result.bundle;
    case "no_evidence_required":
      return result.bundle;
    case "forbidden":
      throw new WorkerError("FEATURE_ACCESS_DENIED", "The evidence service refused this request");
    case "unavailable":
      throw new WorkerError("DEPENDENCY_UNAVAILABLE", "The evidence service is unavailable");
    case "malformed":
      throw new WorkerError("INTERNAL_ERROR", "The evidence service returned an unusable response");
    case "conflict":
      throw new WorkerError("IDEMPOTENCY_CONFLICT", "This turn was already prepared with a different input");
    case "in_progress":
      throw new WorkerError("AI_REQUEST_IN_PROGRESS", "This turn is already being prepared");
    case "snapshot_failed":
      throw new WorkerError("INTERNAL_ERROR", "The prepared context could not be stored");
    case "unsupported":
      // Every selected task needs a reviewed evidence policy. A task without
      // one cannot run on this path.
      throw new WorkerError("FEATURE_ACCESS_DENIED", "This task has no evidence policy");
    default:
      throw new WorkerError("INTERNAL_ERROR", "The evidence step produced an unknown outcome");
  }
}
