import { WorkerError } from "@/gateway/errors.js";
import type { IExecutionStore } from "@/services/stores.js";
import type { SsoCreditBinding } from "@/credit/ssoCreditClient.js";
import { resolveInvocationCost, statusForOutcome } from "@/credit/costResolver.js";
import type { WorkersAiBinding } from "@/integrations/llm/cloudflareAdapter.js";

/** Durable credit operation identity, from admission's credit context. */
export interface CreditOperationRef {
  accountId: string;
  operationRecordId: string;
  policyId: string;
  sessionId: string;
  operationId: string;
  executionId: string;
}

export interface CreditInvocationOutcome {
  embedding?: boolean;
  mediaKind?: 'transcribe' | 'speak';
  /** Observed response measurements, not independently reconciled billing evidence. */
  providerUsage?: { source: 'openrouter-response'; totalTokens: number | null;
    audioSeconds: number | null; reportedCostUsd: number | null };
  provider?: 'openrouter';
  providerRequestId?: string;
  invocationId: string;
  model: string;
  /** True once the provider call was actually issued. */
  dispatched: boolean;
  ok: boolean;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number | null;
  /** Most-recent-run Gateway log id, captured before correlation. */
  logCandidate: string | null;
  errorKind: string | null;
}

/** Per-attempt lifecycle hooks consumed by the LLM adapter. */
export interface CreditAttemptRecorder {
  authorizeRetry?(): Promise<void>;
  registerInvocation(invocationId: string, model: string): Promise<void>;
  recordDispatch(invocationId: string, model: string): Promise<void>;
  recordOutcome(outcome: CreditInvocationOutcome): Promise<void>;
}

export interface CreditRecorderDeps {
  store: IExecutionStore;
  sso: SsoCreditBinding;
  nowMs: () => number;
  newInvocationId: () => string;
  sendUsage?: (message: { outboxId: number; executionId: string }) => Promise<void>;
  /** Gateway reader for cost resolution. Required for fallback gating. */
  ai?: WorkersAiBinding;
  gatewayId?: string;
  /** Bounded wait for prior-cost resolution inside request scope. Default 10s. */
  resolveTimeoutMs?: number;
}

/**
 * Runner fallback gate: settle the prior attempt before authorizing another
 * model call. Throws AI_CREDITS_EXHAUSTED / AI_CREDITS_PENDING to stop —
 * neither is runner-advanceable, so billing never silently doubles.
 */
export interface CreditFallbackGate {
  authorizeFallback(prior: { model: string }): Promise<void>;
}

/** Queue-consumer envelope for one settled-or-pending invocation. */
export function creditOutboxEvent(
  ref: CreditOperationRef,
  outcome: CreditInvocationOutcome,
  recordedAt: number,
): string {
  return JSON.stringify({
    kind: "credit-invocation",
    executionId: ref.executionId,
    accountId: ref.accountId,
    operationId: ref.operationId,
    sessionId: ref.sessionId,
    operationRecordId: ref.operationRecordId,
    invocationId: outcome.invocationId,
    model: outcome.model,
    ok: outcome.ok,
    dispatched: outcome.dispatched,
    inputTokens: outcome.inputTokens,
    outputTokens: outcome.outputTokens,
    latencyMs: outcome.latencyMs,
    logCandidate: outcome.logCandidate,
    errorKind: outcome.errorKind,
    recordedAt,
  });
}

function ssoFailure(err: unknown): WorkerError {
  if (err instanceof WorkerError) return err;
  return new WorkerError(
    "DEPENDENCY_UNAVAILABLE",
    `Credit service unreachable: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200),
  );
}

/**
 * Binds one admitted credit operation to every model attempt it causes.
 * Ordering per attempt: remote register (ack gates inference) → local
 * prepare → local dispatch mark → provider call → outcome + outbox.
 * A local failure after remote registration settles the remote row as
 * proven-unsent (the run provably never happened in-request) so finish
 * can never wedge on our own bookkeeping.
 */
export function createCreditRecorder(ref: CreditOperationRef, deps: CreditRecorderDeps): CreditAttemptRecorder & CreditFallbackGate {
  // Most recent locally-registered invocation. Runner fallback and request
  // settlement always act on this — never on a guessed mapping.
  let lastInvocation: { id: string; model: string } | null = null;

  async function markUnresolved(invocationId: string, row: {
    ok: number | null; error_kind: string | null; input_tokens: number | null;
    output_tokens: number | null; latency_ms: number | null;
  }): Promise<void> {
    try {
      await deps.sso.settleCareerInvocation({
        invocationId,
        logId: null,
        costUsd: null,
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
        invocationStatus: statusForOutcome(row.ok === 1, row.error_kind),
        durationMs: row.latency_ms,
        costState: "unresolved",
      });
    } catch {
      // Best-effort: the usage stays pending and the reconciler owns it.
    }
  }

  async function settleUnsent(invocationId: string): Promise<void> {
    try {
      await deps.sso.settleCareerInvocation({
        invocationId,
        logId: null,
        costUsd: null,
        inputTokens: null,
        outputTokens: null,
        invocationStatus: "not_dispatched",
        durationMs: null,
        costState: "not_applicable",
      });
    } catch {
      // Best-effort cleanup: the remote row stays pending and the
      // reconciler/waiver path owns it. Never mask the original failure.
    }
  }

  return {
    async authorizeRetry(): Promise<void> {
      await this.authorizeFallback({ model: lastInvocation?.model ?? "" });
    },
    async registerInvocation(invocationId: string, model: string): Promise<void> {
      let res;
      try {
        res = await deps.sso.registerCareerInvocation({
          operationRecordId: ref.operationRecordId,
          invocationId,
          model,
        });
      } catch (err) {
        throw ssoFailure(err);
      }
      if (!res.ok) {
        throw new WorkerError("INTERNAL_ERROR", `Credit invocation rejected (${res.error ?? "unknown"}).`);
      }
      lastInvocation = { id: invocationId, model };
    },

    async recordDispatch(invocationId: string, model: string): Promise<void> {
      const now = deps.nowMs();
      try {
        await deps.store.prepareCreditInvocation({
          invocationId,
          executionId: ref.executionId,
          operationRecordId: ref.operationRecordId,
          model,
          now,
        });
        const marked = await deps.store.markCreditDispatch(invocationId, now);
        if (!marked) throw new Error("dispatch mark rejected");
      } catch (err) {
        await settleUnsent(invocationId);
        throw err instanceof WorkerError
          ? err
          : new WorkerError("INTERNAL_ERROR", `Credit dispatch not durable: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200));
      }
    },

    async recordOutcome(outcome: CreditInvocationOutcome): Promise<void> {
      const now = deps.nowMs();
      try {
        await deps.store.recordCreditOutcome(outcome.invocationId, {
          logCandidate: outcome.logCandidate,
          inputTokens: outcome.inputTokens,
          outputTokens: outcome.outputTokens,
          latencyMs: outcome.latencyMs,
          ok: outcome.ok,
          errorKind: outcome.errorKind,
          now,
        });
      } catch {
        // Local outcome loss must not mask provider results or trigger a
        // provider retry; the outbox event below still carries settlement
        // evidence and the stale sweep covers the missing row state.
      }
      const outboxId = await deps.store.outboxAppend(ref.executionId, creditOutboxEvent(ref, outcome, now));
      if (deps.sendUsage) {
        try {
          await deps.sendUsage({ outboxId, executionId: ref.executionId });
        } catch {
          // Durable outbox survives a queue failure; reconciliation retries.
          // Accounting delivery must not cause the provider call to repeat.
        }
      }
    },

    /**
     * Settle the prior attempt before the runner spends on another model.
     * No prior invocation → no-op. Unknown outcome → PENDING (never
     * auto-resolved). Resolved → debit, then EXHAUSTED when allowance is
     * gone. Unresolvable-in-budget → mark unresolved + PENDING. Rejected
     * evidence → alert + PENDING for ops. Transport failures → PENDING
     * without marking (the row stays honestly pending).
     */
    async authorizeFallback(_prior: { model: string }): Promise<void> {
      const last = lastInvocation;
      if (!last) return;
      if (!deps.ai) {
        throw new WorkerError("INTERNAL_ERROR", "Gateway reader not wired for credit settlement");
      }
      const row = await deps.store.getCreditInvocation(last.id);
      if (!row || row.state !== "outcome-recorded") {
        throw new WorkerError("AI_CREDITS_PENDING", "Prior invocation cost is unknown; settlement pending.");
      }
      let resolution;
      try {
        resolution = await resolveInvocationCost(
          deps.ai,
          deps.gatewayId,
          { invocationId: last.id, model: last.model },
          row.log_candidate,
          { timeoutMs: deps.resolveTimeoutMs ?? 10_000 },
        );
      } catch {
        throw new WorkerError("AI_CREDITS_PENDING", "Prior invocation cost is unknown; settlement pending.");
      }
      if (resolution.state === "resolved") {
        let settled;
        try {
          settled = await deps.sso.settleCareerInvocation({
            invocationId: last.id,
            logId: resolution.logId,
            costUsd: resolution.cost,
            inputTokens: row.input_tokens,
            outputTokens: row.output_tokens,
            invocationStatus: statusForOutcome(row.ok === 1, row.error_kind),
            durationMs: row.latency_ms,
            costState: "resolved",
          });
        } catch {
          throw new WorkerError("AI_CREDITS_PENDING", "Prior invocation cost is unknown; settlement pending.");
        }
        if (!settled.ok) {
          if (settled.error === "EVIDENCE_CONFLICT") {
            throw new WorkerError("INTERNAL_ERROR", "Credit evidence conflict; needs operator review.");
          }
          throw new WorkerError("INTERNAL_ERROR", `Credit settlement denied (${settled.error ?? "unknown"}).`);
        }
        if (settled.remaining_credits !== undefined && Number(settled.remaining_credits) <= 0) {
          throw new WorkerError("AI_CREDITS_EXHAUSTED", "You've reached your free Career AI credit limit.");
        }
        if (settled.remaining_credits === undefined) {
          throw new WorkerError("INTERNAL_ERROR", "Credit settlement returned no balance.");
        }
        return;
      }
      if (resolution.state === "not-found") {
        await markUnresolved(last.id, row);
        throw new WorkerError("AI_CREDITS_PENDING", "Prior invocation cost is unknown; settlement pending.");
      }
      console.error(JSON.stringify({
        level: "error", kind: "credit-cost-rejected", invocationId: last.id, detail: resolution.detail,
      }));
      throw new WorkerError("AI_CREDITS_PENDING", "Prior invocation cost needs review; settlement pending.");
    },
  };
}
