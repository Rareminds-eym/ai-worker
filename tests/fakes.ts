import type { IBudgetStore, IExecutionStore, IRateStore } from "../src/services/stores.js";
import type { ModelTransport, StreamChunk } from "../src/integrations/llm/client.js";

/** In-memory fakes for store interfaces. SQLite/DO behaviour is covered in dev. */
export function fakeStores(): { exec: IExecutionStore; budget: IBudgetStore; rate: IRateStore } {
  const executions = new Map<string, { id: string; state: string; result: string | null; updatedAt: number | null; createdAt: number; userId: string; product: string; action: string }>();
  const idem = new Map<string, { executionId: string; outcome: string; actor: string; action: string; payloadHash: string }>();
  const plans = new Map<string, { execution_id: string; manifest_version: string; feature: string; input_revision: string }>();
  const outbox = new Map<number, { executionId: string; event: string; delivered: boolean }>();
  const usage = new Map<string, string>();
  let outboxSeq = 0;
  const budgets = new Map<string, { cap: number; reserved: number; spent: number }>();
  const exec: IExecutionStore = {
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
        .map((r) => ({ id: r.id, createdAt: r.createdAt }));
    },
    recordUsage: async (executionId, event) => {
      if (usage.has(executionId)) return false;
      usage.set(executionId, event);
      return true;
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
      return { spent: b.spent, remaining: Math.max(0, b.cap - b.spent) };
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

export function sseTextToEvents(text: string): unknown[] {
  return text
    .split("\n\n")
    .map((b) => b.trim())
    .filter((b) => b.startsWith("data:"))
    .map((b) => JSON.parse(b.slice(5).trim()) as unknown);
}
