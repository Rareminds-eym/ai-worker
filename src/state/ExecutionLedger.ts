import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env.js";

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
        const outboxCols = new Set(sql.exec<{ name: string }>('PRAGMA table_info(outbox)').toArray().map(c => c.name));
        if (!outboxCols.has('event_key')) sql.exec('ALTER TABLE outbox ADD COLUMN event_key TEXT');
        sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS outbox_event_key_idx ON outbox(event_key)');
        sql.exec(`CREATE TABLE IF NOT EXISTS plans (
          operation_id TEXT PRIMARY KEY, execution_id TEXT NOT NULL,
          manifest_version TEXT NOT NULL, feature TEXT NOT NULL,
          input_revision TEXT NOT NULL, created_at INTEGER NOT NULL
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
        const idemCols = new Set(
          sql.exec<{ name: string }>(`PRAGMA table_info(idempotency)`).toArray().map((c) => c.name),
        );
        if (!idemCols.has("actor")) sql.exec(`ALTER TABLE idempotency ADD COLUMN actor TEXT NOT NULL DEFAULT ''`);
        if (!idemCols.has("action")) sql.exec(`ALTER TABLE idempotency ADD COLUMN action TEXT NOT NULL DEFAULT ''`);
        if (!idemCols.has("payload_hash")) {
          sql.exec(`ALTER TABLE idempotency ADD COLUMN payload_hash TEXT NOT NULL DEFAULT ''`);
        }
        // Pinned context snapshot: the evidence selected for one stable
        // root/turn/task. The unique scope index is the atomic claim — the
        // first writer wins and a concurrent retry reads the winner's row
        // instead of re-reading the product.
        sql.exec(`CREATE TABLE IF NOT EXISTS context_snapshots (
          snapshot_id TEXT PRIMARY KEY, root_id TEXT NOT NULL, turn_id TEXT NOT NULL,
          task_id TEXT NOT NULL, input_hash TEXT NOT NULL, product_id TEXT NOT NULL,
          actor_id TEXT NOT NULL, tenant_id TEXT NOT NULL DEFAULT '', resources TEXT NOT NULL, bundle TEXT,
          knowledge_version TEXT, state TEXT NOT NULL DEFAULT 'claimed',
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
        )`);
        sql.exec(`CREATE UNIQUE INDEX IF NOT EXISTS context_snapshots_scope_idx
          ON context_snapshots (root_id, turn_id, task_id)`);
        // Snapshot schema upgrade: ALTER is not idempotent, so columns are
        // added only when missing. An older stored row keeps working and
        // gains the newer columns.
        const snapCols = new Set(
          sql.exec<{ name: string }>(`PRAGMA table_info(context_snapshots)`).toArray().map((c) => c.name),
        );
        if (!snapCols.has("knowledge_version")) {
          sql.exec(`ALTER TABLE context_snapshots ADD COLUMN knowledge_version TEXT`);
        }
        if (!snapCols.has("state")) {
          sql.exec(`ALTER TABLE context_snapshots ADD COLUMN state TEXT NOT NULL DEFAULT 'claimed'`);
        }
        if (!snapCols.has("tenant_id")) {
          sql.exec(`ALTER TABLE context_snapshots ADD COLUMN tenant_id TEXT NOT NULL DEFAULT ''`);
        }
        return sql;
      });
    }
    return this.ready;
  }

  async getExecution(
    id: string,
  ): Promise<{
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
      }>(
        "SELECT id, state, result, updated_at, user_id, product, action FROM executions WHERE id = ?",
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
    };
  }

  async createExecution(
    id: string,
    now: number,
    owner: { userId: string; product: string; action: string } = { userId: "", product: "", action: "" },
  ): Promise<void> {
    (await this.storage()).exec(
      "INSERT OR IGNORE INTO executions (id, state, result, created_at, updated_at, user_id, product, action) VALUES (?, 'running', NULL, ?, ?, ?, ?, ?)",
      id,
      now,
      now,
      owner.userId,
      owner.product,
      owner.action,
    );
  }

  async expireVideoReplayResults(now: number, limit: number): Promise<void> {
    const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
    (await this.storage()).exec(`UPDATE executions SET result = NULL WHERE id IN (
      SELECT id FROM executions WHERE state = 'completed'
      AND CASE WHEN json_valid(result) THEN json_extract(result, '$.kind') END = 'video-replay-v1'
      AND CASE WHEN json_valid(result) THEN json_extract(result, '$.expiresAt') END <= ? LIMIT ?
    )`, now, bounded);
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

  /** Stable event identity survives queue acknowledgement loss and racing sweeps. */
  async outboxAppendOnce(executionId: string, eventKey: string, event: string): Promise<number> {
    const sql = await this.storage();
    return this.ctx.storage.transactionSync(() => this.appendOnce(sql, executionId, eventKey, event));
  }

  private appendOnce(sql: SqlStorage, executionId: string, eventKey: string, event: string): number {
    sql.exec('INSERT INTO outbox(execution_id,event,event_key) VALUES(?,?,?) ON CONFLICT(event_key) DO NOTHING', executionId, event, eventKey);
    const row = sql.exec<{ id: number; execution_id: string }>('SELECT id,execution_id FROM outbox WHERE event_key=?',eventKey).toArray()[0];
    if (!row || row.execution_id !== executionId) throw new Error('Outbox event identity conflict');
    return row.id;
  }

  /** Outcome and settlement event commit together or both roll back. */
  async recordCreditOutcomeAndEvent(invocationId: string, outcome: import('../services/stores.js').CreditInvocationOutcome, event: string): Promise<number> {
    const sql = await this.storage();
    const parsed = JSON.parse(event) as { invocationId?: string; executionId?: string; kind?: string };
    return this.ctx.storage.transactionSync(() => {
      const row = sql.exec<{ execution_id: string; state: string }>('SELECT execution_id,state FROM credit_invocations WHERE invocation_id=?',invocationId).toArray()[0];
      if (!row || !['dispatched','outcome-recorded'].includes(row.state) || parsed.kind !== 'credit-invocation' || parsed.invocationId !== invocationId || parsed.executionId !== row.execution_id) throw new Error('Credit outcome identity conflict');
      if (row.state === 'dispatched') sql.exec(`UPDATE credit_invocations SET state='outcome-recorded',log_candidate=?,input_tokens=?,output_tokens=?,latency_ms=?,ok=?,error_kind=?,updated_at=? WHERE invocation_id=?`,outcome.logCandidate,outcome.inputTokens,outcome.outputTokens,outcome.latencyMs,outcome.ok?1:0,outcome.errorKind,outcome.now,invocationId);
      return this.appendOnce(sql,row.execution_id,`invocation:${invocationId}`,event);
    });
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

  /** Erase expired private prompt/task payloads while retaining the input hash tombstone. */
  async expireAcceptedPlans(now: number, limit: number): Promise<number> {
    const sql = await this.storage();
    const rows = sql.exec<{ operation_id: string; input_revision: string }>(
      `SELECT operation_id, input_revision FROM plans WHERE feature = 'orchestrator.v2'
       AND input_revision LIKE '{"kind":"accepted",%' ORDER BY created_at ASC LIMIT ?`, Math.max(1, Math.min(100, limit)),
    ).toArray();
    let removed = 0;
    for (const row of rows) {
      const value = JSON.parse(row.input_revision) as { expiresAt: number; inputHash: string };
      if (value.expiresAt > now) continue;
      removed += sql.exec('UPDATE plans SET input_revision = ? WHERE operation_id = ? AND input_revision = ?', JSON.stringify({ kind: 'expired', inputHash: value.inputHash }), row.operation_id, row.input_revision).rowsWritten;
    }
    return removed;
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

  // ── Pinned context snapshots ────────────────────────────────────────────

  /**
   * Atomic claim of the snapshot scope (root + turn + task).
   *
   * The unique scope index makes this the single winner: the first writer
   * inserts, every concurrent or later caller writes zero rows and reads
   * the winner's row instead. Returns true only for the winner.
   */
  async claimContextSnapshot(snapshot: {
    snapshotId: string;
    rootId: string;
    turnId: string;
    taskId: string;
    inputHash: string;
    productId: string;
    actorId: string;
    tenantId: string;
    resources: string;
    now: number;
    expiresAt: number;
  }): Promise<boolean> {
    const cursor = (await this.storage()).exec(
      `INSERT OR IGNORE INTO context_snapshots
       (snapshot_id, root_id, turn_id, task_id, input_hash, product_id, actor_id, tenant_id,
        resources, bundle, knowledge_version, state, created_at, updated_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'claimed', ?, ?, ?)`,
      snapshot.snapshotId,
      snapshot.rootId,
      snapshot.turnId,
      snapshot.taskId,
      snapshot.inputHash,
      snapshot.productId,
      snapshot.actorId,
      snapshot.tenantId,
      snapshot.resources,
      snapshot.now,
      snapshot.now,
      snapshot.expiresAt,
    );
    return cursor.rowsWritten > 0;
  }

  async getContextSnapshot(rootId: string, turnId: string, taskId: string): Promise<{
    snapshot_id: string;
    root_id: string;
    turn_id: string;
    task_id: string;
    input_hash: string;
    product_id: string;
    actor_id: string;
    tenant_id: string;
    resources: string;
    bundle: string | null;
    knowledge_version: string | null;
    state: string;
    created_at: number;
    updated_at: number;
    expires_at: number;
  } | null> {
    const row = (await this.storage())
      .exec<{
        snapshot_id: string;
        root_id: string;
        turn_id: string;
        task_id: string;
        input_hash: string;
        product_id: string;
        actor_id: string;
        tenant_id: string;
        resources: string;
        bundle: string | null;
        knowledge_version: string | null;
        state: string;
        created_at: number;
        updated_at: number;
        expires_at: number;
      }>(
        `SELECT snapshot_id, root_id, turn_id, task_id, input_hash, product_id, actor_id,
                tenant_id, resources, bundle, knowledge_version, state, created_at, updated_at,
                expires_at
         FROM context_snapshots WHERE root_id = ? AND turn_id = ? AND task_id = ?`,
        rootId,
        turnId,
        taskId,
      )
      .toArray()[0];
    return row ?? null;
  }

  /**
   * Store the prepared evidence. Only the claim owner may complete a
   * snapshot, and only while it is still 'claimed' — a completed snapshot is
   * never overwritten.
   */
  async completeContextSnapshot(
    rootId: string,
    turnId: string,
    taskId: string,
    bundle: string,
    knowledgeVersion: string | null,
    now: number,
    expiresAt: number,
  ): Promise<boolean> {
    const cursor = (await this.storage()).exec(
      `UPDATE context_snapshots SET bundle = ?, knowledge_version = ?, state = 'ready',
              updated_at = ?, expires_at = ?
       WHERE root_id = ? AND turn_id = ? AND task_id = ? AND state = 'claimed'`,
      bundle,
      knowledgeVersion,
      now,
      expiresAt,
      rootId,
      turnId,
      taskId,
    );
    return cursor.rowsWritten > 0;
  }

  /** Retention: drop an expired snapshot so the scope can be claimed again. */
  async deleteContextSnapshot(rootId: string, turnId: string, taskId: string): Promise<boolean> {
    const cursor = (await this.storage()).exec(
      "DELETE FROM context_snapshots WHERE root_id = ? AND turn_id = ? AND task_id = ?",
      rootId,
      turnId,
      taskId,
    );
    return cursor.rowsWritten > 0;
  }

  /** Bounded retention sweep: oldest expired snapshots first. */
  async listExpiredContextSnapshots(now: number, limit: number): Promise<
    Array<{ snapshot_id: string; root_id: string; turn_id: string; task_id: string }>
  > {
    return (await this.storage())
      .exec<{ snapshot_id: string; root_id: string; turn_id: string; task_id: string }>(
        `SELECT snapshot_id, root_id, turn_id, task_id FROM context_snapshots
         WHERE expires_at <= ? ORDER BY expires_at ASC LIMIT ?`,
        now,
        Math.max(1, Math.min(100, limit)),
      )
      .toArray();
  }
}
