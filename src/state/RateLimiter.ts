import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env.js";

/**
 * Durable sliding-window rate limiter. One row per hit; expired rows are
 * pruned on check. Per-isolate memory is never used for limits.
 */
export class RateLimiter extends DurableObject<Env> {
  private ready: Promise<SqlStorage> | null = null;

  private storage(): Promise<SqlStorage> {
    if (!this.ready) {
      this.ready = this.ctx.blockConcurrencyWhile(async () => {
        const sql = this.ctx.storage.sql;
        sql.exec(`CREATE TABLE IF NOT EXISTS hits (
          id INTEGER PRIMARY KEY AUTOINCREMENT, bucket TEXT NOT NULL, ts INTEGER NOT NULL
        )`);
        sql.exec("CREATE INDEX IF NOT EXISTS idx_hits_bucket_ts ON hits (bucket, ts)");
        return sql;
      });
    }
    return this.ready;
  }

  /**
   * Record a hit when under limit. Returns false (without recording) when
   * the bucket already holds `limit` hits inside the trailing window.
   */
  async checkAndHit(bucket: string, limit: number, windowMs: number, now: number): Promise<boolean> {
    const sql = await this.storage();
    sql.exec("DELETE FROM hits WHERE bucket = ? AND ts <= ?", bucket, now - windowMs);
    const row = sql
      .exec<{ n: number }>("SELECT COUNT(*) AS n FROM hits WHERE bucket = ?", bucket)
      .toArray()[0];
    if ((row?.n ?? 0) >= limit) return false;
    sql.exec("INSERT INTO hits (bucket, ts) VALUES (?, ?)", bucket, now);
    return true;
  }
}
