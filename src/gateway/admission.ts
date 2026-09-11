import { parseCareerRequest } from "@rareminds-eym/ai-protocol";
import type { CareerRequest, EducatorRequest } from "@rareminds-eym/ai-protocol";
import { parseEducatorRequest } from "@rareminds-eym/ai-protocol";
import {
  CAREER_AGENT_ID,
  getFeaturePolicy as getCareerFeaturePolicy,
} from "../agents/career-talent-strategist/manifest.js";
import { getFeaturePolicy as getEducatorFeaturePolicy } from "../agents/senior-educator/manifest.js";
import { resolveAction } from "../coordinator/actionRegistry.js";
import { POLICY } from "../config/policy.js";
import { WorkerError } from "./errors.js";
import { verifyAssertion } from "../security/executionAuth.js";
import type { AssertionClaims } from "../security/executionAuth.js";
import type { IBudgetStore, IExecutionStore, IRateStore } from "../services/stores.js";

export interface Admission {
  executionId: string;
  requestId: string;
  operationId: string;
  claims: AssertionClaims;
  route: { agentId: string; agentVersion: string; feature: string; stream: boolean };
  budgetCapTokens: number;
  duplicate: boolean;
}

export interface AdmissionDeps {
  execStore: IExecutionStore;
  budgetStore: IBudgetStore;
  rateStore: IRateStore;
  assertSecret: string;
  newExecutionId: () => string;
  nowMs: () => number;
}

interface ParsedAction {
  actor: { product: string; actorId: string };
  requestId: string;
  operationId: string;
  executionAssertion: string;
  feature: string;
}

function parseBody(method: "careerTalentStrategist" | "seniorEducator", body: unknown): ParsedAction {
  try {
    const request: CareerRequest | EducatorRequest =
      method === "careerTalentStrategist" ? parseCareerRequest(body) : parseEducatorRequest(body);
    return {
      actor: request.actor,
      requestId: request.requestId,
      operationId: request.operationId,
      executionAssertion: request.executionAssertion,
      feature: request.feature,
    };
  } catch (err) {
    if (err instanceof WorkerError) throw err;
    throw new WorkerError("INVALID_INPUT", "Invalid request envelope");
  }
}

/**
 * Common admission for all slices, in blueprint step order: parse ->
 * method route -> verify scoped assertion -> feature/manifest check ->
 * entitlement intersection -> rate limit -> idempotency -> budget reserve.
 * Any failure denies before a single model token is spent.
 */
async function admitAction(
  deps: AdmissionDeps,
  method: "careerTalentStrategist" | "seniorEducator",
  body: unknown,
): Promise<Admission> {
  const request = parseBody(method, body);
  const claims = await verifyAssertion(deps.assertSecret, request.executionAssertion, {
    audience: "ai-api",
    nowMs: deps.nowMs(),
  });
  const expectedAction = `${method}.${request.feature}`;
  if (claims.action !== expectedAction) {
    throw new WorkerError("UNAUTHORIZED", "Assertion action does not match request");
  }
  if (claims.product !== request.actor.product || claims.userId !== request.actor.actorId) {
    throw new WorkerError("UNAUTHORIZED", "Assertion identity does not match request");
  }
  const route = resolveAction(request.actor.product, method, request.feature);
  const policy = POLICY[`${method}.${request.feature}`];
  if (!policy) throw new WorkerError("INTERNAL_ERROR", `Missing policy for feature '${request.feature}'`);
  if (!claims.entitlements.includes(policy.featureKey)) {
    throw new WorkerError("FEATURE_ACCESS_DENIED", `Missing entitlement '${policy.featureKey}'`);
  }
  const now = deps.nowMs();
  const admitted = await deps.rateStore.checkAndHit(
    `user:${claims.userId}:${method}.${request.feature}`,
    policy.rateLimitPerMin,
    60000,
    now,
  );
  if (!admitted) {
    throw new WorkerError("RATE_LIMIT_EXCEEDED", "Too many requests");
  }

  const featurePolicy =
    route.agentId === CAREER_AGENT_ID
      ? getCareerFeaturePolicy(request.feature)
      : getEducatorFeaturePolicy(request.feature);
  const prior = await deps.execStore.getIdempotentOp(request.operationId);
  if (prior) {
    return {
      executionId: prior.executionId,
      requestId: request.requestId,
      operationId: request.operationId,
      claims,
      route: { agentId: route.agentId, agentVersion: route.agentVersion, feature: request.feature, stream: route.stream },
      budgetCapTokens: featurePolicy.budgetCapTokens,
      duplicate: true,
    };
  }

  const executionId = deps.newExecutionId();
  await deps.execStore.createExecution(executionId, now);
  const recorded = await deps.execStore.putIdempotentOp(request.operationId, executionId, "admitted");
  if (!recorded) {
    const race = await deps.execStore.getIdempotentOp(request.operationId);
    if (!race) throw new WorkerError("INTERNAL_ERROR", "Idempotency record lost");
    return {
      executionId: race.executionId,
      requestId: request.requestId,
      operationId: request.operationId,
      claims,
      route: { agentId: route.agentId, agentVersion: route.agentVersion, feature: request.feature, stream: route.stream },
      budgetCapTokens: featurePolicy.budgetCapTokens,
      duplicate: true,
    };
  }
  const reserved = await deps.budgetStore.reserve(executionId, featurePolicy.budgetCapTokens, featurePolicy.budgetCapTokens);
  if (!reserved) {
    throw new WorkerError("BUDGET_EXCEEDED", "Request budget cannot be reserved");
  }
  return {
    executionId,
    requestId: request.requestId,
    operationId: request.operationId,
    claims,
    route: { agentId: route.agentId, agentVersion: route.agentVersion, feature: request.feature, stream: route.stream },
    budgetCapTokens: featurePolicy.budgetCapTokens,
    duplicate: false,
  };
}

export async function admitCareerChat(deps: AdmissionDeps, body: unknown): Promise<Admission> {
  return admitAction(deps, "careerTalentStrategist", body);
}

export async function admitEducator(deps: AdmissionDeps, body: unknown): Promise<Admission> {
  return admitAction(deps, "seniorEducator", body);
}
