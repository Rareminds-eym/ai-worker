import { DurableObject } from "cloudflare:workers";
import type { Env } from "@/env.js";

/**
 * Durable execution record + idempotency + usage outbox.
 * SQLite-backed; every mutation is a single statement so concurrent
 * admissions serialize on the row instead of double-admitting.
 * Table creation is awaited once via blockConcurrencyWhile.
 */
export class ExecutionLedger extends DurableObject<Env> {
  private ready: Promise<SqlStorage> | null = null;

  private storage(): Promise<SqlStorage> {
    if (!this.ready) {
      this.ready = this.ctx.blockConcurrencyWhile(async () => {
        const sql = this.ctx.storage.sql;
        sql.exec(`CREATE TABLE IF NOT EXISTS executions (
          id TEXT PRIMARY KEY, state TEXT NOT NULL, result TEXT,
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
        )`);
        sql.exec(`CREATE TABLE IF NOT EXISTS idempotency (
          operation_id TEXT PRIMARY KEY, execution_id TEXT NOT NULL, outcome TEXT NOT NULL
        )`);
        sql.exec(`CREATE TABLE IF NOT EXISTS outbox (
          id INTEGER PRIMARY KEY AUTOINCREMENT, execution_id TEXT NOT NULL,
          event TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0
        )`);
        sql.exec(`CREATE TABLE IF NOT EXISTS usage_events (
          execution_id TEXT PRIMARY KEY, event TEXT NOT NULL, recorded_at INTEGER NOT NULL
        )`);
        sql.exec(`CREATE TABLE IF NOT EXISTS plans (
          operation_id TEXT PRIMARY KEY, execution_id TEXT NOT NULL,
          manifest_version TEXT NOT NULL, feature TEXT NOT NULL,
          input_revision TEXT NOT NULL, created_at INTEGER NOT NULL
        )`);
        sql.exec(`CREATE TABLE IF NOT EXISTS core_graph_leases (
          execution_id TEXT PRIMARY KEY, runner_id TEXT NOT NULL, expires_at INTEGER NOT NULL
        )`);
        // Credit invocation ledger (30-credit plan): one row per actual
        // AI.run dispatched under a credit operation. prepared →
        // dispatched → outcome-recorded. Rows never delete: the queue
        // consumer settles them remotely exactly once via the outbox.
        sql.exec(`CREATE TABLE IF NOT EXISTS credit_invocations (
          invocation_id TEXT PRIMARY KEY, execution_id TEXT NOT NULL,
          operation_record_id TEXT NOT NULL, model TEXT NOT NULL,
          state TEXT NOT NULL DEFAULT 'prepared',
          log_candidate TEXT, input_tokens INTEGER, output_tokens INTEGER,
          latency_ms INTEGER, ok INTEGER, error_kind TEXT,
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
        )`);
        // Ownership + idempotency-identity migration (v2): ALTER is not
        // idempotent, so columns are added only when missing. Owner binds
        // every execution to its actor/product/action; identity binds every
        // idempotency record to the request it deduplicates.
        const execCols = new Set(
          sql.exec<{ name: string }>(`PRAGMA table_info(executions)`).toArray().map((c) => c.name),
        );
        if (!execCols.has("user_id")) sql.exec(`ALTER TABLE executions ADD COLUMN user_id TEXT NOT NULL DEFAULT ''`);
        if (!execCols.has("product")) sql.exec(`ALTER TABLE executions ADD COLUMN product TEXT NOT NULL DEFAULT ''`);
        if (!execCols.has("action")) sql.exec(`ALTER TABLE executions ADD COLUMN action TEXT NOT NULL DEFAULT ''`);
        if (!execCols.has("tenant_id")) sql.exec(`ALTER TABLE executions ADD COLUMN tenant_id TEXT NOT NULL DEFAULT ''`);
        const idemCols = new Set(
          sql.exec<{ name: string }>(`PRAGMA table_info(idempotency)`).toArray().map((c) => c.name),
        );
        if (!idemCols.has("actor")) sql.exec(`ALTER TABLE idempotency ADD COLUMN actor TEXT NOT NULL DEFAULT ''`);
        if (!idemCols.has("action")) sql.exec(`ALTER TABLE idempotency ADD COLUMN action TEXT NOT NULL DEFAULT ''`);
        if (!idemCols.has("payload_hash")) {
          sql.exec(`ALTER TABLE idempotency ADD COLUMN payload_hash TEXT NOT NULL DEFAULT ''`);
        }
        return sql;
      });
    }
    return this.ready;
  }

  async claimGraphLease(executionId: string, runnerId: string, now: number, until: number): Promise<boolean> {
    if (until <= now || until - now > 600000) return false;
    const sql = await this.storage();
    return sql.exec(`INSERT INTO core_graph_leases (execution_id, runner_id, expires_at)
      SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM executions WHERE id = ? AND state = 'running')
      ON CONFLICT(execution_id) DO UPDATE SET runner_id = excluded.runner_id, expires_at = excluded.expires_at
      WHERE core_graph_leases.expires_at <= ? OR core_graph_leases.runner_id = ?`, executionId, runnerId, until, executionId, now, runnerId).rowsWritten > 0;
  }

  async releaseGraphLease(executionId: string, runnerId: string): Promise<void> {
    (await this.storage()).exec('DELETE FROM core_graph_leases WHERE execution_id = ? AND runner_id = ?', executionId, runnerId);
  }

  async getExecution(
    id: string,
  ): Promise<{
    tenantId?: string;
    id: string;
    state: string;
    result: string | null;
    updatedAt: number | null;
    userId: string;
    product: string;
    action: string;
  } | null> {
    const row = (await this.storage())
      .exec<{
        id: string;
        state: string;
        result: string | null;
        updated_at: number | null;
        user_id: string;
        product: string;
        action: string;
        tenant_id: string;
      }>(
        "SELECT id, state, result, updated_at, user_id, product, action, tenant_id FROM executions WHERE id = ?",
        id,
      )
      .toArray()[0];
    if (!row) return null;
    return {
      id: row.id,
      state: row.state,
      result: row.result,
      updatedAt: row.updated_at,
      userId: row.user_id,
      product: row.product,
      action: row.action,
      ...(row.tenant_id ? { tenantId: row.tenant_id } : {}),
    };
  }

  async createExecution(
    id: string,
    now: number,
    owner: { userId: string; product: string; action: string; tenantId?: string } = { userId: "", product: "", action: "" },
  ): Promise<void> {
    (await this.storage()).exec(
      "INSERT OR IGNORE INTO executions (id, state, result, created_at, updated_at, user_id, product, action, tenant_id) VALUES (?, 'running', NULL, ?, ?, ?, ?, ?, ?)",
      id,
      now,
      now,
      owner.userId,
      owner.product,
      owner.action,
      owner.tenantId ?? "",
    );
  }

  async setTerminal(id: string, state: string, result: string | null, now: number): Promise<void> {
    (await this.storage()).exec(
      "UPDATE executions SET state = ?, result = ?, updated_at = ? WHERE id = ?",
      state,
      result,
      now,
      id,
    );
  }

  /**
   * Terminal transition guarded on `running`: exactly one finalizer wins.
   * A late completion after cancellation (or a repeated finalization) moves
   * zero rows, so terminal states are never overwritten and no duplicate
   * outbox row follows. Returns true only for the winner.
   */
  async transitionTerminal(id: string, state: string, result: string | null, now: number): Promise<boolean> {
    const cursor = (await this.storage()).exec(
      "UPDATE executions SET state = ?, result = ?, updated_at = ? WHERE id = ? AND state = 'running'",
      state,
      result,
      now,
      id,
    );
    return cursor.rowsWritten > 0;
  }

  async getIdempotentOp(operationId: string): Promise<{
    execution_id: string;
    outcome: string;
    actor: string;
    action: string;
    payload_hash: string;
  } | null> {
    const row = (await this.storage())
      .exec<{ execution_id: string; outcome: string; actor: string; action: string; payload_hash: string }>(
        "SELECT execution_id, outcome, actor, action, payload_hash FROM idempotency WHERE operation_id = ?",
        operationId,
      )
      .toArray()[0];
    return row ?? null;
  }

  async putIdempotentOp(
    operationId: string,
    executionId: string,
    outcome: string,
    identity: { actor: string; action: string; payloadHash: string } = { actor: "", action: "", payloadHash: "" },
  ): Promise<boolean> {
    const cursor = (await this.storage()).exec(
      "INSERT OR IGNORE INTO idempotency (operation_id, execution_id, outcome, actor, action, payload_hash) VALUES (?, ?, ?, ?, ?, ?)",
      operationId,
      executionId,
      outcome,
      identity.actor,
      identity.action,
      identity.payloadHash,
    );
    return cursor.rowsWritten > 0;
  }

  async outboxAppend(executionId: string, event: string): Promise<number> {    const sql = await this.storage();
    sql.exec("INSERT INTO outbox (execution_id, event, delivered) VALUES (?, ?, 0)", executionId, event);
    const row = sql.exec<{ id: number }>("SELECT last_insert_rowid() AS id").toArray()[0];
    if (!row) throw new Error("Outbox insert failed");
    return row.id;
  }

  async markDelivered(outboxId: number): Promise<void> {
    (await this.storage()).exec("UPDATE outbox SET delivered = 1 WHERE id = ?", outboxId);
  }

  async getOutbox(outboxId: number): Promise<{ execution_id: string; event: string; delivered: number } | null> {
    const row = (await this.storage())
      .exec<{ execution_id: string; event: string; delivered: number }>(
        "SELECT execution_id, event, delivered FROM outbox WHERE id = ?",
        outboxId,
      )
      .toArray()[0];
    return row ?? null;
  }

  /** Bounded scan for redelivery: oldest undelivered rows first. */
  async listUndelivered(limit: number): Promise<Array<{ id: number; execution_id: string }>> {
    return (await this.storage())
      .exec<{ id: number; execution_id: string }>(
        "SELECT id, execution_id FROM outbox WHERE delivered = 0 ORDER BY id ASC LIMIT ?",
        Math.max(1, Math.min(100, limit)),
      )
      .toArray();
  }

  /** Bounded scan for stuck review: executions still running before a cutoff. */
  async listRunningBefore(cutoffMs: number, limit: number): Promise<Array<{ id: string; created_at: number }>> {
    return (await this.storage())
      .exec<{ id: string; created_at: number }>(
        "SELECT id, created_at FROM executions WHERE state = 'running' AND created_at < ? ORDER BY created_at ASC LIMIT ?",
        cutoffMs,
        Math.max(1, Math.min(100, limit)),
      )
      .toArray();
  }

  /** Idempotent usage persistence: first write wins per execution. */
  async recordUsage(executionId: string, event: string, now: number): Promise<boolean> {
    const cursor = (await this.storage()).exec(
      "INSERT OR IGNORE INTO usage_events (execution_id, event, recorded_at) VALUES (?, ?, ?)",
      executionId,
      event,
      now,
    );
    return cursor.rowsWritten > 0;
  }

  /**
   * Accepted-plan checkpoint: first write wins per operation. A scheduling
   * retry reuses the recorded plan versions instead of minting new ones.
   */
  async putPlan(
    operationId: string,
    executionId: string,
    manifestVersion: string,
    feature: string,
    inputRevision: string,
    now: number,
  ): Promise<boolean> {
    const cursor = (await this.storage()).exec(
      "INSERT OR IGNORE INTO plans (operation_id, execution_id, manifest_version, feature, input_revision, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      operationId,
      executionId,
      manifestVersion,
      feature,
      inputRevision,
      now,
    );
    return cursor.rowsWritten > 0;
  }

  async getPlan(operationId: string): Promise<{
    execution_id: string;
    manifest_version: string;
    feature: string;
    input_revision: string;
  } | null> {
    const row = (await this.storage())
      .exec<{ execution_id: string; manifest_version: string; feature: string; input_revision: string }>(
        "SELECT execution_id, manifest_version, feature, input_revision FROM plans WHERE operation_id = ?",
        operationId,
      )
      .toArray()[0];
    return row ?? null;
  }

  /**
   * Credit invocation lifecycle (30-credit plan). prepare is INSERT OR
   * IGNORE (registration replay safe); dispatch requires prepared state;
   * outcome requires dispatched state. State regressions never overwrite.
   */
  async prepareCreditInvocation(inv: {
    invocationId: string; executionId: string; operationRecordId: string; model: string; now: number;
  }): Promise<boolean> {
    const cursor = (await this.storage()).exec(
      "INSERT OR IGNORE INTO credit_invocations (invocation_id, execution_id, operation_record_id, model, state, created_at, updated_at) VALUES (?, ?, ?, ?, 'prepared', ?, ?)",
      inv.invocationId, inv.executionId, inv.operationRecordId, inv.model, inv.now, inv.now,
    );
    return cursor.rowsWritten > 0;
  }

  async markCreditDispatch(invocationId: string, now: number): Promise<boolean> {
    const cursor = (await this.storage()).exec(
      "UPDATE credit_invocations SET state = 'dispatched', updated_at = ? WHERE invocation_id = ? AND state = 'prepared'",
      now, invocationId,
    );
    return cursor.rowsWritten > 0;
  }

  async recordCreditOutcome(invocationId: string, outcome: {
    logCandidate: string | null; inputTokens: number | null; outputTokens: number | null;
    latencyMs: number | null; ok: boolean; errorKind: string | null; now: number;
  }): Promise<boolean> {
    const cursor = (await this.storage()).exec(
      `UPDATE credit_invocations SET state = 'outcome-recorded', log_candidate = ?,
       input_tokens = ?, output_tokens = ?, latency_ms = ?, ok = ?, error_kind = ?, updated_at = ?
       WHERE invocation_id = ? AND state = 'dispatched'`,
      outcome.logCandidate, outcome.inputTokens, outcome.outputTokens, outcome.latencyMs,
      outcome.ok ? 1 : 0, outcome.errorKind, outcome.now, invocationId,
    );
    return cursor.rowsWritten > 0;
  }

  async getCreditInvocation(invocationId: string): Promise<{
    invocation_id: string; execution_id: string; operation_record_id: string; model: string;
    state: string; log_candidate: string | null; input_tokens: number | null; output_tokens: number | null;
    latency_ms: number | null; ok: number | null; error_kind: string | null;
  } | null> {
    const row = (await this.storage())
      .exec<{
        invocation_id: string; execution_id: string; operation_record_id: string; model: string;
        state: string; log_candidate: string | null; input_tokens: number | null; output_tokens: number | null;
        latency_ms: number | null; ok: number | null; error_kind: string | null;
      }>("SELECT invocation_id, execution_id, operation_record_id, model, state, log_candidate, input_tokens, output_tokens, latency_ms, ok, error_kind FROM credit_invocations WHERE invocation_id = ?", invocationId)
      .toArray()[0];
    return row ?? null;
  }

  /** Crash-boundary sweep: dispatched but never outcome-recorded before a cutoff. */
  async listStaleCreditInvocations(beforeMs: number, limit: number): Promise<Array<{ invocation_id: string; execution_id: string; operation_record_id: string; model: string }>> {
    return (await this.storage())
      .exec<{ invocation_id: string; execution_id: string; operation_record_id: string; model: string }>(
        "SELECT invocation_id, execution_id, operation_record_id, model FROM credit_invocations WHERE state = 'dispatched' AND (error_kind IS NULL OR error_kind <> 'stale-reported') AND updated_at < ? ORDER BY updated_at ASC LIMIT ?",
        beforeMs,
        Math.max(1, Math.min(100, limit)),
      )
      .toArray();
  }

  /**
   * One-shot stale flag: the reconciler appends a single unknown-outcome
   * outbox event per invocation; afterwards the row is silent locally while
   * the SSO pending usage keeps the durable signal for waiver/ops.
   */
  async markCreditStaleReported(invocationId: string, now: number): Promise<void> {
    (await this.storage()).exec(
      "UPDATE credit_invocations SET error_kind = 'stale-reported', updated_at = ? WHERE invocation_id = ? AND state = 'dispatched'",
      now,
      invocationId,
    );
  }
}
