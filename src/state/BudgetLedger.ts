import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env.js";

/**
 * Authoritative budget reservations. Totals are token counts (input +
 * output normalized 1:1 for ceiling purposes); cost is tracked separately
 * in usage events. Every reservation path is a single guarded statement.
 */
export class BudgetLedger extends DurableObject<Env> {
  private ready: Promise<SqlStorage> | null = null;

  private storage(): Promise<SqlStorage> {
    if (!this.ready) {
      this.ready = this.ctx.blockConcurrencyWhile(async () => {
        const sql = this.ctx.storage.sql;
        sql.exec(`CREATE TABLE IF NOT EXISTS budgets (
          execution_id TEXT PRIMARY KEY, cap INTEGER NOT NULL,
          reserved INTEGER NOT NULL DEFAULT 0, spent INTEGER NOT NULL DEFAULT 0
        )`);
        return sql;
      });
    }
    return this.ready;
  }

  /**
   * Reserve `amount` against `cap` for an execution. Returns false when the
   * cap would be exceeded — the caller must deny, never overspend.
   */
  async reserve(executionId: string, cap: number, amount: number): Promise<boolean> {
    const sql = await this.storage();
    sql.exec("INSERT OR IGNORE INTO budgets (execution_id, cap, reserved, spent) VALUES (?, ?, 0, 0)", executionId, cap);
    const cursor = sql.exec(
      "UPDATE budgets SET reserved = reserved + ? WHERE execution_id = ? AND reserved + ? <= cap",
      amount,
      executionId,
      amount,
    );
    return cursor.rowsWritten > 0;
  }

  /** Settle actual spend; releases the unused reservation. */
  async settle(executionId: string, actual: number): Promise<{ spent: number; remaining: number; overBudget: boolean } | null> {
    const sql = await this.storage();
    sql.exec("UPDATE budgets SET spent = ?, reserved = 0 WHERE execution_id = ?", actual, executionId);
    const row = sql
      .exec<{ cap: number; spent: number }>("SELECT cap, spent FROM budgets WHERE execution_id = ?", executionId)
      .toArray()[0];
    if (!row) return null;
    // Post-hoc accounting never rewrites history: overspend is recorded as
    // spent with zero remaining plus an explicit over-budget flag for
    // dashboards/alerts, never clamped to the cap.
    return { spent: row.spent, remaining: Math.max(0, row.cap - row.spent), overBudget: row.spent > row.cap };
  }

  async get(executionId: string): Promise<{ cap: number; reserved: number; spent: number } | null> {
    const row = (await this.storage())
      .exec<{ cap: number; reserved: number; spent: number }>(
        "SELECT cap, reserved, spent FROM budgets WHERE execution_id = ?",
        executionId,
      )
      .toArray()[0];
    return row ?? null;
  }
}
