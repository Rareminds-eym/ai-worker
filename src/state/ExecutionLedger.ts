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
        return sql;
      });
    }
    return this.ready;
  }

  async getExecution(
    id: string,
  ): Promise<{ id: string; state: string; result: string | null; updatedAt: number | null } | null> {
    const row = (await this.storage())
      .exec<{ id: string; state: string; result: string | null; updated_at: number | null }>(
        "SELECT id, state, result, updated_at FROM executions WHERE id = ?",
        id,
      )
      .toArray()[0];
    if (!row) return null;
    return { id: row.id, state: row.state, result: row.result, updatedAt: row.updated_at };
  }

  async createExecution(id: string, now: number): Promise<void> {
    (await this.storage()).exec(
      "INSERT OR IGNORE INTO executions (id, state, result, created_at, updated_at) VALUES (?, 'running', NULL, ?, ?)",
      id,
      now,
      now,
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

  async getIdempotentOp(operationId: string): Promise<{ execution_id: string; outcome: string } | null> {
    const row = (await this.storage())
      .exec<{ execution_id: string; outcome: string }>(
        "SELECT execution_id, outcome FROM idempotency WHERE operation_id = ?",
        operationId,
      )
      .toArray()[0];
    return row ?? null;
  }

  async putIdempotentOp(operationId: string, executionId: string, outcome: string): Promise<boolean> {
    const cursor = (await this.storage()).exec(
      "INSERT OR IGNORE INTO idempotency (operation_id, execution_id, outcome) VALUES (?, ?, ?)",
      operationId,
      executionId,
      outcome,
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
}
