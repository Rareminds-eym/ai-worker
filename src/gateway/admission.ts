import { parseCareerRequest } from "@rareminds-eym/ai-protocol";
import type { CareerRequest, EducatorRequest } from "@rareminds-eym/ai-protocol";
import { parseEducatorRequest } from "@rareminds-eym/ai-protocol";
import { OrchestratorRequestSchema, parseOrchestratorRequestInput } from "@rareminds-eym/ai-protocol";
import {
  CAREER_AGENT_ID,
  getFeaturePolicy as getCareerFeaturePolicy,
} from "../agents/career-talent-strategist/manifest.js";
import { getFeaturePolicy as getEducatorFeaturePolicy } from "../agents/senior-educator/manifest.js";
import { ORCHESTRATOR_AGENT_ID, ORCHESTRATOR_AGENT_VERSION, ORCHESTRATOR_ASSIST_ACTION, isFrontDoorEnabled } from "../orchestrator/manifest.js";
import { resolveAction } from "../coordinator/actionRegistry.js";
import { frontDoorFeatureKey } from "../config/features.js";
import { POLICY } from "../config/policy.js";
import { WorkerError } from "./errors.js";
import { verifyAssertion, verifyPlatformPromptBinding } from "../security/executionAuth.js";
import type { AssertionClaims } from "../security/executionAuth.js";
import type { IBudgetStore, IExecutionStore, IRateStore } from "../services/stores.js";
import { beginCreditOperation } from "../credit/ssoCreditClient.js";
import type { CreditOperationContext, SsoCreditBinding } from "../credit/ssoCreditClient.js";
import { requireAppInstructions, requireApprovedAppPromptVersion } from '../prompts/platform.js';

export interface Admission {
  executionId: string;
  requestId: string;
  operationId: string;
  claims: AssertionClaims;
  route: { agentId: string; agentVersion: string; feature: string; stream: boolean };
  budgetCapTokens: number;
  duplicate: boolean;
  /**
   * SSO credit operation context for billed features (chat only, null
   * otherwise). Threaded into invocation tracking; never re-derived.
   */
  credit: (CreditOperationContext & { sessionId: string }) | null;
}

export interface AdmissionDeps {
  execStore: IExecutionStore;
  budgetStore: IBudgetStore;
  rateStore: IRateStore;
  assertSecret: string;
  newExecutionId: () => string;
  nowMs: () => number;
  /**
   * SSO credit wallet binding. Absent in unit tests and non-chat paths;
   * chat admission fails closed without it.
   */
  credit?: SsoCreditBinding;
}

interface ParsedAction {
  actor: { product: string; actorId: string };
  requestId: string;
  operationId: string;
  executionAssertion: string;
  feature: string;
}

/** Deterministic JSON with sorted keys: same logical request, same string. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
  return `{${entries.join(",")}}`;
}

/**
 * Identity hash binding an idempotency record to the request it
 * deduplicates. Volatile envelope fields (requestId, assertion bytes) are
 * excluded so legitimate retries match; actor identity, action and input
 * are included so a changed request under a reused operation id is a
 * conflict, never a wrong duplicate. The actor is narrowed to its stable
 * identity fields: schema-applied default arrays are identical for equal
 * callers but would couple the hash to envelope defaults.
 */
export async function hashRequestIdentity(identity: {
  actor: { product: string; actorId: string };
  action: string;
  input: unknown;
}): Promise<string> {
  const bytes = new TextEncoder().encode(
    stableStringify({
      actor: { actorId: identity.actor.actorId, product: identity.actor.product },
      action: identity.action,
      input: identity.input ?? null,
    }),
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function checkIdentityMatch(
  stored: { actor: string; action: string; payloadHash: string },
  actorId: string,
  action: string,
  payloadHash: string,
  operationId: string,
): void {
  if (stored.actor !== actorId || stored.action !== action || stored.payloadHash !== payloadHash) {
    throw new WorkerError(
      "IDEMPOTENCY_CONFLICT",
      `Operation '${operationId}' was already admitted with a different request`,
    );
  }
}

/** Issuer allowlist: only first-party apps mint, and issuer always equals product. */
function checkIssuer(claims: AssertionClaims): void {
  if (claims.issuer !== claims.product || (claims.issuer !== "skillpassport" && claims.issuer !== "lte")) {
    throw new WorkerError("UNAUTHORIZED", "Assertion issuer is not authorized for this product");
  }
}

function parseBody(method: "careerTalentStrategist" | "seniorEducator", body: unknown): ParsedAction & { input: unknown } {
  try {
    const request: CareerRequest | EducatorRequest =
      method === "careerTalentStrategist" ? parseCareerRequest(body) : parseEducatorRequest(body);
    return {
      actor: request.actor,
      requestId: request.requestId,
      operationId: request.operationId,
      executionAssertion: request.executionAssertion,
      feature: request.feature,
      input: (request as { input: unknown }).input,
    };
  } catch (err) {
    if (err instanceof WorkerError) throw err;
    const detail =
      err instanceof Error && "flatten" in err && typeof (err as { flatten?: () => unknown }).flatten === "function"
        ? JSON.stringify((err as { flatten: () => unknown }).flatten()).slice(0, 2000)
        : err instanceof Error && "issues" in err
          ? JSON.stringify((err as { issues: unknown }).issues).slice(0, 2000)
          : String(err).slice(0, 2000);
    console.error(JSON.stringify({ level: "error", kind: "admission-parse", method, detail, bodyKeys: body && typeof body === "object" ? Object.keys(body as object) : null }));
    throw new WorkerError("INVALID_INPUT", `Invalid request envelope: ${detail.slice(0, 500)}`);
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
  checkIssuer(claims);
  const route = resolveAction(request.actor.product, method, request.feature);
  await verifyPlatformPromptBinding(claims, request.input);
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
  const payloadHash = await hashRequestIdentity({
    actor: request.actor,
    action: expectedAction,
    input: request.input,
  });
  const prior = await deps.execStore.getIdempotentOp(request.operationId);
  let executionId: string;
  let duplicate: boolean;
  if (prior) {
    checkIdentityMatch(prior, request.actor.actorId, expectedAction, payloadHash, request.operationId);
    executionId = prior.executionId;
    duplicate = true;
  } else {
    executionId = deps.newExecutionId();
    await deps.execStore.createExecution(executionId, now, {
      userId: claims.userId,
      product: claims.product,
      action: expectedAction,
    });
    const recorded = await deps.execStore.putIdempotentOp(request.operationId, executionId, "admitted", {
      actor: request.actor.actorId,
      action: expectedAction,
      payloadHash,
    });
    if (!recorded) {
      const race = await deps.execStore.getIdempotentOp(request.operationId);
      if (!race) throw new WorkerError("INTERNAL_ERROR", "Idempotency record lost");
      checkIdentityMatch(race, request.actor.actorId, expectedAction, payloadHash, request.operationId);
      executionId = race.executionId;
      duplicate = true;
    } else {
      duplicate = false;
    }
  }

  // Credit gate (chat only): after root idempotency, before any provider
  // spend. begin is idempotent server-side, so replaying a duplicate root
  // recovers a lost acknowledgement instead of forking accounting.
  let credit: Admission["credit"] = null;
  if (method === "careerTalentStrategist" && request.feature === "chat") {
    checkCreditBinding(claims, request.operationId, request.input);
    if (!deps.credit) {
      throw new WorkerError("DEPENDENCY_UNAVAILABLE", "Credit service not configured");
    }
    const sessionId = (request.input as { conversationId: string }).conversationId;
    try {
      const ctx = await beginCreditOperation(deps.credit, {
        userId: claims.userId,
        operationId: request.operationId,
        executionId,
        sessionId,
        action: expectedAction,
        payloadHash,
      });
      credit = { ...ctx, sessionId };
    } catch (err) {
      if (!duplicate) {
        // A denied admission must never look pending: denial is terminal.
        // Best-effort — a missed marking surfaces via listRunningBefore.
        try {
          await deps.execStore.transitionTerminal(
            executionId,
            "failed",
            err instanceof WorkerError ? err.code : "INTERNAL_ERROR",
            deps.nowMs(),
          );
        } catch {
          // Terminal marking must never mask the denial itself.
        }
      }
      throw err;
    }
  }

  const reserved = duplicate
    ? true
    : await deps.budgetStore.reserve(executionId, featurePolicy.budgetCapTokens, featurePolicy.budgetCapTokens);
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
    duplicate,
    credit,
  };
}

/**
 * Credit turn binding: optional assertion fields, when present, must match
 * the envelope and input exactly. Absent fields mean a pre-credit caller
 * (Phase 4 issuance always sends all three). Mismatches deny before spend.
 */
function checkCreditBinding(
  claims: AssertionClaims,
  operationId: string,
  input: unknown,
): void {
  if (claims.sessionId !== undefined) {
    const sessionId = (input as { conversationId?: unknown }).conversationId;
    if (claims.sessionId !== sessionId) {
      throw new WorkerError("UNAUTHORIZED", "Assertion session does not match conversation");
    }
  }
  if (claims.operationId !== undefined && claims.operationId !== operationId) {
    throw new WorkerError("UNAUTHORIZED", "Assertion operation does not match request");
  }
  if (claims.workerInputHash !== undefined) {
    const hash = (input as { workerInputHash?: unknown }).workerInputHash;
    if (hash !== claims.workerInputHash) {
      throw new WorkerError("INVALID_INPUT", "Assertion input binding does not match request");
    }
  }
}

export async function admitCareerChat(deps: AdmissionDeps, body: unknown): Promise<Admission> {
  return admitAction(deps, "careerTalentStrategist", body);
}

export async function admitEducator(deps: AdmissionDeps, body: unknown): Promise<Admission> {
  return admitAction(deps, "seniorEducator", body);
}

/**
 * Front-door admission, same blueprint step order as feature admission:
 * parse -> verify scoped `orchestration.assist` assertion -> product
 * mapping -> entitlement -> rate -> door switch -> idempotency -> budget.
 * The door switch denies while dormant, before any model token is spent.
 */
export async function admitOrchestrator(deps: AdmissionDeps, body: unknown): Promise<Admission> {
  const parsed = OrchestratorRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new WorkerError("INVALID_INPUT", "Invalid orchestrator request");
  }
  const request = parsed.data;
  const explicit = parseOrchestratorRequestInput(request.input);
  if (explicit?.kind === 'task' && explicit.task.action === 'seniorEducator.summarize-video' && explicit.task.input.jobId !== request.operationId) throw new WorkerError('INVALID_INPUT', 'Video operation must match its job identity');
  const claims = await verifyAssertion(deps.assertSecret, request.executionAssertion, {
    audience: "ai-api",
    nowMs: deps.nowMs(),
  });
  if (claims.action !== ORCHESTRATOR_ASSIST_ACTION) {
    throw new WorkerError("UNAUTHORIZED", "Assertion action does not match request");
  }
  if (claims.product !== request.actor.product || claims.userId !== request.actor.actorId) {
    throw new WorkerError("UNAUTHORIZED", "Assertion identity does not match request");
  }
  checkIssuer(claims);
  const featureKey = frontDoorFeatureKey(request.actor.product);
  const promptInput = 'kind' in request.input && request.input.kind === 'task' ? request.input.task.input : request.input;
  await verifyPlatformPromptBinding(claims, promptInput, 'kind' in request.input);
  if ('kind' in request.input && request.input.kind === 'assist' && request.input.prompt &&
    (request.input.prompt.id !== 'orchestration.assist' || request.input.prompt.user !== request.input.message)) throw new WorkerError('INVALID_INPUT', 'Platform assist prompt does not match this turn');
  if (!featureKey) {
    throw new WorkerError("INVALID_INPUT", `Unknown product '${request.actor.product}'`);
  }
  const policy = POLICY["orchestrator.assist"];
  if (!policy) throw new WorkerError("INTERNAL_ERROR", "Missing policy for orchestrator.assist");
  if (!claims.entitlements.includes(featureKey)) {
    throw new WorkerError("FEATURE_ACCESS_DENIED", `Missing entitlement '${featureKey}'`);
  }
  if (claims.product === 'skillpassport') requireAppInstructions(parseOrchestratorRequestInput(request.input)!);
  const now = deps.nowMs();
  const admitted = await deps.rateStore.checkAndHit(
    `user:${claims.userId}:orchestrator.assist`,
    policy.rateLimitPerMin,
    60000,
    now,
  );
  if (!admitted) {
    throw new WorkerError("RATE_LIMIT_EXCEEDED", "Too many requests");
  }
  if (!isFrontDoorEnabled()) {
    throw new WorkerError("FEATURE_ACCESS_DENIED", "The orchestrator front door is not enabled");
  }
  const route = {
    agentId: ORCHESTRATOR_AGENT_ID,
    agentVersion: ORCHESTRATOR_AGENT_VERSION,
    feature: "assist",
    stream: true,
  };
  const prior = await deps.execStore.getIdempotentOp(request.operationId);
  const payloadHash = await hashRequestIdentity({
    actor: request.actor,
    action: ORCHESTRATOR_ASSIST_ACTION,
    input: request.input,
  });
  // A lost begin acknowledgement can leave a failed local root with an active
  // remote operation. Repeating the same begin identity recovers that operation;
  // this path only closes accounting and never dispatches another inference.
  const recoverFailedRoot = async (id: string) => {
    const execution = await deps.execStore.getExecution(id);
    if (execution?.state !== 'failed') return;
    const canonical = parseOrchestratorRequestInput(request.input)!;
    if (claims.product !== 'skillpassport' || (canonical.kind === 'task' && canonical.task.action !== 'careerTalentStrategist.chat')) return;
    const chat = canonical.kind === 'assist' ? canonical : canonical.task.input;
    checkCreditBinding(claims, request.operationId, chat);
    if (!deps.credit) throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Credit service not configured');
    const recovered = await beginCreditOperation(deps.credit, {
      userId: claims.userId, operationId: request.operationId, executionId: id,
      sessionId: (chat as { conversationId: string }).conversationId,
      action: ORCHESTRATOR_ASSIST_ACTION, payloadHash,
    });
    const closed = await deps.credit.finishCareerOperation({ operationRecordId: recovered.operationRecordId, state: 'cancelled' });
    if (!closed.ok && closed.error !== 'PENDING_COST') throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Credit operation recovery could not be confirmed');
  };
  if (prior) {
    checkIdentityMatch(prior, request.actor.actorId, ORCHESTRATOR_ASSIST_ACTION, payloadHash, request.operationId);
    await recoverFailedRoot(prior.executionId);
    return {
      executionId: prior.executionId,
      requestId: request.requestId,
      operationId: request.operationId,
      claims,
      route,
      budgetCapTokens: policy.budgetCapTokens,
      duplicate: true,
      credit: null,
    };
  }
  if (claims.product === 'skillpassport') requireApprovedAppPromptVersion(parseOrchestratorRequestInput(request.input)!);
  if (request.replayOnly) throw new WorkerError('AI_REQUEST_IN_PROGRESS', 'No admitted execution is available to replay');
  const executionId = deps.newExecutionId();
  await deps.execStore.createExecution(executionId, now, {
    userId: claims.userId,
    product: claims.product,
    action: ORCHESTRATOR_ASSIST_ACTION,
  });
  const recorded = await deps.execStore.putIdempotentOp(request.operationId, executionId, "admitted", {
    actor: request.actor.actorId,
    action: ORCHESTRATOR_ASSIST_ACTION,
    payloadHash,
  });
  if (!recorded) {
    const race = await deps.execStore.getIdempotentOp(request.operationId);
    if (!race) throw new WorkerError("INTERNAL_ERROR", "Idempotency record lost");
    checkIdentityMatch(race, request.actor.actorId, ORCHESTRATOR_ASSIST_ACTION, payloadHash, request.operationId);
    await recoverFailedRoot(race.executionId);
    return {
      executionId: race.executionId,
      requestId: request.requestId,
      operationId: request.operationId,
      claims,
      route,
      budgetCapTokens: policy.budgetCapTokens,
      duplicate: true,
      credit: null,
    };
  }
  const canonical = parseOrchestratorRequestInput(request.input)!;
  const paidCareer = claims.product === 'skillpassport' &&
    (canonical.kind === 'assist' || canonical.task.action === 'careerTalentStrategist.chat');
  let credit: Admission['credit'] = null;
  if (paidCareer) {
    const chat = canonical.kind === 'assist' ? canonical : canonical.task.input;
    try {
      checkCreditBinding(claims, request.operationId, chat);
      if (!deps.credit) throw new WorkerError('DEPENDENCY_UNAVAILABLE', 'Credit service not configured');
      const sessionId = (chat as { conversationId: string }).conversationId;
      const context = await beginCreditOperation(deps.credit, {
        userId: claims.userId, operationId: request.operationId, executionId,
        sessionId, action: ORCHESTRATOR_ASSIST_ACTION, payloadHash,
      });
      credit = { ...context, sessionId };
    } catch (error) {
      try { await deps.execStore.transitionTerminal(executionId, 'failed', error instanceof WorkerError ? error.code : 'INTERNAL_ERROR', deps.nowMs()); } catch { /* existing stale-execution reconciler repairs terminal marking */ }
      throw error;
    }
  }
  const reserved = await deps.budgetStore.reserve(executionId, policy.budgetCapTokens, policy.budgetCapTokens);
  if (!reserved) {
    if (credit && deps.credit) {
      try { await deps.credit.finishCareerOperation({ operationRecordId: credit.operationRecordId, state: 'cancelled' }); } catch { /* canonical SSO recovery owns unresolved closure */ }
    }
    try { await deps.execStore.transitionTerminal(executionId, 'failed', 'BUDGET_EXCEEDED', deps.nowMs()); } catch { /* stale-execution reconciliation */ }
    throw new WorkerError("BUDGET_EXCEEDED", "Request budget cannot be reserved");
  }
  return {
    executionId,
    requestId: request.requestId,
    operationId: request.operationId,
    claims,
    route,
    budgetCapTokens: policy.budgetCapTokens,
    duplicate: false,
    credit,
  };
}
