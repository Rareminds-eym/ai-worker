import type { IBudgetStore, IExecutionStore, IRateStore } from "@/services/stores.js";
import type { ModelTransport, StreamChunk } from "@/integrations/llm/client.js";
import type { SsoCreditBinding } from "@/credit/ssoCreditClient.js";

/** In-memory fakes for store interfaces. SQLite/DO behaviour is covered in dev. */
export function fakeStores(): { exec: IExecutionStore; budget: IBudgetStore; rate: IRateStore } {
  const executions = new Map<string, { id: string; state: string; result: string | null; updatedAt: number | null; createdAt: number; userId: string; product: string; action: string }>();
  const idem = new Map<string, { executionId: string; outcome: string; actor: string; action: string; payloadHash: string }>();
  const plans = new Map<string, { execution_id: string; manifest_version: string; feature: string; input_revision: string }>();
  const outbox = new Map<number, { executionId: string; event: string; delivered: boolean }>();
  const usage = new Map<string, string>();
  const creditInv = new Map<string, {
    invocation_id: string; execution_id: string; operation_record_id: string; model: string;
    state: string; log_candidate: string | null; input_tokens: number | null; output_tokens: number | null;
    latency_ms: number | null; ok: number | null; error_kind: string | null;
  }>();
  let outboxSeq = 0;
  const budgets = new Map<string, { cap: number; reserved: number; spent: number }>();
  const graphLeases = new Map<string, { runner: string; until: number }>();
  const exec: IExecutionStore = {
    claimGraphLease: async (id, runner, now, until) => {
      if (executions.get(id)?.state !== 'running' || ((graphLeases.get(id)?.until ?? 0) > now && graphLeases.get(id)?.runner !== runner)) return false;
      graphLeases.set(id, { runner, until }); return true;
    },
    releaseGraphLease: async (id, runner) => { if (graphLeases.get(id)?.runner === runner) graphLeases.delete(id); },
    getExecution: async (id) => executions.get(id) ?? null,
    createExecution: async (id, now, owner) => {
      if (!executions.has(id)) {
        executions.set(id, {
          id,
          state: "running",
          result: null,
          updatedAt: 1,
          createdAt: now,
          userId: owner?.userId ?? "",
          product: owner?.product ?? "",
          action: owner?.action ?? "",
        });
      }
    },
    setTerminal: async (id, state, result) => {
      const prev = executions.get(id);
      executions.set(id, {
        id,
        state,
        result,
        updatedAt: 2,
        createdAt: 1,
        userId: prev?.userId ?? "",
        product: prev?.product ?? "",
        action: prev?.action ?? "",
      });
    },
    transitionTerminal: async (id, state, result) => {
      const prev = executions.get(id);
      if (!prev || prev.state !== "running") return false;
      executions.set(id, { ...prev, state, result, updatedAt: 2 });
      return true;
    },
    getIdempotentOp: async (operationId) => {
      const r = idem.get(operationId);
      return r
        ? { executionId: r.executionId, outcome: r.outcome, actor: r.actor, action: r.action, payloadHash: r.payloadHash }
        : null;
    },
    putIdempotentOp: async (operationId, executionId, outcome, identity) => {
      if (idem.has(operationId)) return false;
      idem.set(operationId, {
        executionId,
        outcome,
        actor: identity?.actor ?? "",
        action: identity?.action ?? "",
        payloadHash: identity?.payloadHash ?? "",
      });
      return true;
    },
    outboxAppend: async (executionId, event) => {
      outboxSeq += 1;
      outbox.set(outboxSeq, { executionId, event, delivered: false });
      return outboxSeq;
    },
    markDelivered: async (outboxId) => {
      const row = outbox.get(outboxId);
      if (row) outbox.set(outboxId, { ...row, delivered: true });
    },
    getOutbox: async (outboxId) => {
      const row = outbox.get(outboxId);
      return row ? { execution_id: row.executionId, event: row.event, delivered: row.delivered ? 1 : 0 } : null;
    },
    listUndelivered: async (limit) => {
      return [...outbox.entries()]
        .filter(([, row]) => !row.delivered)
        .sort((a, b) => a[0] - b[0])
        .slice(0, limit)
        .map(([id, row]) => ({ id, execution_id: row.executionId }));
    },
    listRunningBefore: async (cutoffMs, limit) => {
      return [...executions.values()]
        .filter((r) => r.state === "running" && r.createdAt < cutoffMs)
        .slice(0, limit)
        .map((r) => ({ id: r.id, created_at: r.createdAt }));
    },
    recordUsage: async (executionId, event) => {
      if (usage.has(executionId)) return false;
      usage.set(executionId, event);
      return true;
    },
    prepareCreditInvocation: async (inv) => {
      if (creditInv.has(inv.invocationId)) return false;
      creditInv.set(inv.invocationId, {
        invocation_id: inv.invocationId,
        execution_id: inv.executionId,
        operation_record_id: inv.operationRecordId,
        model: inv.model,
        state: "prepared",
        log_candidate: null,
        input_tokens: null,
        output_tokens: null,
        latency_ms: null,
        ok: null,
        error_kind: null,
      });
      return true;
    },
    markCreditDispatch: async (invocationId) => {
      const row = creditInv.get(invocationId);
      if (!row || row.state !== "prepared") return false;
      creditInv.set(invocationId, { ...row, state: "dispatched" });
      return true;
    },
    recordCreditOutcome: async (invocationId, outcome) => {
      const row = creditInv.get(invocationId);
      if (!row || row.state !== "dispatched") return false;
      creditInv.set(invocationId, {
        ...row,
        state: "outcome-recorded",
        log_candidate: outcome.logCandidate,
        input_tokens: outcome.inputTokens,
        output_tokens: outcome.outputTokens,
        latency_ms: outcome.latencyMs,
        ok: outcome.ok ? 1 : 0,
        error_kind: outcome.errorKind,
      });
      return true;
    },
    getCreditInvocation: async (invocationId) => creditInv.get(invocationId) ?? null,
    listStaleCreditInvocations: async (beforeMs, limit) => {
      void beforeMs;
      return [...creditInv.values()]
        .filter((r) => r.state === "dispatched" && r.error_kind !== "stale-reported")
        .slice(0, limit)
        .map((r) => ({
          invocation_id: r.invocation_id,
          execution_id: r.execution_id,
          operation_record_id: r.operation_record_id,
          model: r.model,
        }));
    },
    markCreditStaleReported: async (invocationId) => {
      const row = creditInv.get(invocationId);
      if (row && row.state === "dispatched") creditInv.set(invocationId, { ...row, error_kind: "stale-reported" });
    },
    putPlan: async (operationId, executionId, manifestVersion, feature, inputRevision) => {
      if (plans.has(operationId)) return false;
      plans.set(operationId, {
        execution_id: executionId,
        manifest_version: manifestVersion,
        feature,
        input_revision: inputRevision,
      });
      return true;
    },
    getPlan: async (operationId) => plans.get(operationId) ?? null,
  };
  const budget: IBudgetStore = {    reserve: async (executionId, cap, amount) => {
      const b = budgets.get(executionId) ?? { cap, reserved: 0, spent: 0 };
      if (b.reserved + amount > b.cap) {
        budgets.set(executionId, b);
        return false;
      }
      b.reserved += amount;
      budgets.set(executionId, b);
      return true;
    },
    settle: async (executionId, actual) => {
      const b = budgets.get(executionId);
      if (!b) return null;
      b.spent = actual;
      b.reserved = 0;
      return { spent: b.spent, remaining: Math.max(0, b.cap - b.spent), overBudget: b.spent > b.cap };
    },
  };
  const hits = new Map<string, number[]>();
  const rate: IRateStore = {
    checkAndHit: async (bucket, limit, windowMs, now) => {
      const list = (hits.get(bucket) ?? []).filter((ts) => ts > now - windowMs);
      if (list.length >= limit) {
        hits.set(bucket, list);
        return false;
      }
      list.push(now);
      hits.set(bucket, list);
      return true;
    },
  };
  return { exec, budget, rate };
}

export function fakeTransport(chunks: StreamChunk[] | Error): ModelTransport {
  return {
    complete: async () => {
      if (chunks instanceof Error) throw chunks;
      const text = chunks
        .map((c) => c.text ?? "")
        .join("");
      return { text, usage: { inputTokens: 10, outputTokens: 5 } };
    },
    stream: async function* () {
      if (chunks instanceof Error) throw chunks;
      for (const c of chunks) yield c;
    },
  };
}

/**
 * Controllable SSO credit wallet fake. Default allows every turn; override
 * `begin` per test to deny (EXHAUSTED/IN_PROGRESS) or throw (SSO down).
 * Call counts are exposed for zero-spend assertions.
 */
export function fakeCredit(overrides: Partial<SsoCreditBinding> = {}): SsoCreditBinding & { calls: Record<string, number> } {
  const calls: Record<string, number> = { begin: 0, register: 0, settle: 0, finish: 0, get: 0, waive: 0 };
  return {
    calls,
    getCareerCredits: async () => {
      calls.get += 1;
      return { ok: true, granted_credits: "30", spent_credits: "0", remaining_credits: "30", revision: 1 };
    },
    beginCareerOperation: async () => {
      calls.begin += 1;
      return { ok: true, duplicate: false, account_id: "acct-1", operation_record_id: "oprec-1", policy_id: "pol-1" };
    },
    registerCareerInvocation: async () => {
      calls.register += 1;
      return { ok: true, usage_id: "inv-1", revision: 1, duplicate: false };
    },
    settleCareerInvocation: async () => {
      calls.settle += 1;
      return { ok: true, duplicate: false, credits_used: "1.2", spent_credits: "1.2", remaining_credits: "28.8", revision: 2 };
    },
    finishCareerOperation: async () => {
      calls.finish += 1;
      return { ok: true, state: "completed" };
    },
    waiveCareerInvocation: async () => {
      calls.waive += 1;
      return { ok: true, cost_state: "waived" };
    },
    ...overrides,
  };
}

export function sseTextToEvents(text: string): unknown[] {  return text
    .split("\n\n")
    .map((b) => b.trim())
    .filter((b) => b.startsWith("data:"))
    .map((b) => JSON.parse(b.slice(5).trim()) as unknown);
}
