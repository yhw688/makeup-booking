import type { Database } from "better-sqlite3";
import type { PoolClient, Pool } from "pg";
import { postgres } from "./postgres";
import { openDatabase } from "./database";

export type Store = Database | ReturnType<typeof postgres>;
export type Connection = Database | { pool: Pool | PoolClient };
type Value = number | string | null;
type Result<T> = T | Promise<T>;
type Steps<T> = Generator<unknown, T, unknown>;

// Bind values only. SQL text and the positions of all placeholders are static.
export function sql<Row extends object = Record<string, unknown>>(
  db: Connection,
  text: string,
): {
  get(...args: Value[]): Result<Row | undefined>;
  all(...args: Value[]): Result<Row[]>;
  run(...args: Value[]): unknown;
} {
  if (!("pool" in db)) return db.prepare<Value[], Row>(text);
  let n = 0;
  const statement = text.replace(/\?/g, () => "$" + ++n);
  const query = (...params: Value[]) => db.pool.query<Row>(statement, params);
  return {
    get: (...args) => query(...args).then((r) => r.rows[0]),
    all: (...args) => query(...args).then((r) => r.rows),
    run: query,
  };
}
// The driver resumes the generator with the resolved value of its own query.
export function* resolve<T>(result: Result<T>): Steps<T> {
  return (yield result) as T;
}
export function read<T>(db: Connection, it: Steps<T>): Result<T> {
  if (!("pool" in db)) {
    let step = it.next();
    while (!step.done) {
      if (step.value instanceof Promise)
        throw Error("Async step in SQLite transaction");
      step = it.next(step.value);
    }
    return step.value;
  }
  return (async () => {
    let step = it.next();
    while (!step.done) step = it.next(await step.value);
    return step.value;
  })();
}
export function atomic<T>(
  db: Store,
  steps: (tx: Connection) => Steps<T>,
): Result<T> {
  if (!("pool" in db))
    return db.transaction(() => read(db, steps(db))).immediate();
  return db.transaction(async (pool) => read({ pool }, steps({ pool })));
}
export function connect(config = process.env): Store {
  if (config.NODE_ENV !== "production" && config.DATABASE_URL)
    return postgres(config.DATABASE_URL);
  return openDatabase(config.DB_PATH || "./db/bookings.db");
}
