import {
  CareerChatInputSchema,
  KeywordsInputSchema,
} from "@rareminds-eym/ai-protocol";
import type {
  ChatEvent,
  KeywordsOutput,
} from "@rareminds-eym/ai-protocol";
import { runChatTurn } from "../agents/career-talent-strategist/index.js";
import { runKeywords } from "../agents/career-talent-strategist/keywords.js";
import { POLICY } from "../config/policy.js";
import { WorkerError } from "../gateway/errors.js";
import type { Meter, ModelPolicy, ModelTransport } from "../integrations/llm/client.js";

export interface InvokeTaskCtx {
  transport: ModelTransport;
  meter: Meter;
  requestId: string;
  executionId: string;
}

export type InvokedTask =
  | { kind: "stream"; events: AsyncIterable<ChatEvent> }
  | { kind: "bounded"; data: KeywordsOutput };

function taskPolicy(action: "careerTalentStrategist.chat" | "careerTalentStrategist.keywords"): ModelPolicy {
  const policy = POLICY[action];
  if (!policy) throw new WorkerError("INTERNAL_ERROR", `Missing policy for ${action}`);
  return {
    models: policy.models,
    maxTokens: policy.maxOutputTokens,
    temperature: policy.temperature,
    timeoutMs: policy.timeoutMs,
  };
}

/**
 * Validated single-task invocation for the front door (blueprint
 * `invokeAgent`): planner-proposed task input is re-validated against the
 * feature's protocol schema before anything runs — model-invented shapes
 * never reach a runner. Only door-catalogue tasks are executable; anything
 * else is an explicit boundary error the door maps to `unsupported`.
 */
export async function invokeTask(
  agentId: string,
  feature: string,
  taskInput: unknown,
  ctx: InvokeTaskCtx,
): Promise<InvokedTask> {
  if (agentId === "career-talent-strategist" && feature === "chat") {
    const parsed = CareerChatInputSchema.safeParse(taskInput);
    if (!parsed.success) {
      throw new WorkerError("INVALID_INPUT", "Chat task input failed validation");
    }
    const events = runChatTurn(ctx.transport, taskPolicy("careerTalentStrategist.chat"), ctx.meter, {
      conversationId: parsed.data.conversationId,
      message: parsed.data.message,
      requestId: ctx.requestId,
      executionId: ctx.executionId,
    });
    return { kind: "stream", events };
  }
  if (agentId === "career-talent-strategist" && feature === "keywords") {
    const parsed = KeywordsInputSchema.safeParse(taskInput);
    if (!parsed.success) {
      throw new WorkerError("INVALID_INPUT", "Keywords task input failed validation");
    }
    const data = await runKeywords(
      ctx.transport,
      taskPolicy("careerTalentStrategist.keywords"),
      ctx.meter,
      { field: parsed.data.field },
    );
    return { kind: "bounded", data };
  }
  throw new WorkerError(
    "INVALID_INPUT",
    `Task '${agentId}.${feature}' is not executable on this entry path`,
  );
}
