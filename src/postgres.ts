import { Pool, PoolClient, types } from "pg";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fail } from "./domain";
types.setTypeParser(20, (s: string) => {
  const value = Number(s);
  if (!Number.isSafeInteger(value))
    throw new RangeError("Unsafe database integer");
  return value;
});
export function postgres(url: string) {
  const pool = new Pool({
    connectionString: url,
    max: 10,
    connectionTimeoutMillis: 3000,
    statement_timeout: 10000,
  });
  pool.on("error", () =>
    console.error(JSON.stringify({ event: "pool_error" })),
  );
  async function transaction<T>(fn: (client: PoolClient) => Promise<T>) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      // One studio calendar. Serialize short mutations, never network delivery.
      await c.query("SELECT pg_advisory_xact_lock(68801)");
      const result = await fn(c);
      await c.query("COMMIT");
      return result;
    } catch (e) {
      await c.query("ROLLBACK");
      if (e instanceof Error && "code" in e && e.code === "23P01")
        fail("This slot is no longer available.", 409);
      throw e;
    } finally {
      c.release();
    }
  }
  const migrate = () =>
    transaction(async (c) => {
      const dir = join(__dirname, "../db/migrations");
      await c.query(
        "CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY,applied_at timestamptz DEFAULT now())",
      );
      for (const version of readdirSync(dir)
        .filter((v) => /^\d+\.sql$/.test(v))
        .sort()) {
        if (
          (
            await c.query("SELECT 1 FROM schema_migrations WHERE version=$1", [
              version,
            ])
          ).rowCount
        )
          continue;
        await c.query(readFileSync(join(dir, version), "utf8"));
        await c.query("INSERT INTO schema_migrations(version) VALUES($1)", [
          version,
        ]);
      }
    });
  return { pool, transaction, migrate, close: () => pool.end() };
}
