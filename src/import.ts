import { localMode } from "./local";
import "dotenv/config";
import { postgres } from "./postgres";
import Database from "better-sqlite3";
import { DateTime } from "luxon";
import { validDate, ZONE, localInstant } from "./domain";
type RecordRow = Record<string, unknown>;
function verify(table: string, row: RecordRow) {
  if (table === "availability" || table === "appointments") {
    if (!validDate(row.date)) throw Error("Invalid calendar date");
    if (table === "availability") {
      if (
        typeof row.start_time !== "string" ||
        typeof row.end_time !== "string" ||
        localInstant(row.date, row.start_time) >=
          localInstant(row.date, row.end_time)
      )
        throw Error("Invalid window");
    } else if (row.starts_at !== null) {
      if (
        typeof row.starts_at !== "number" ||
        typeof row.ends_at !== "number" ||
        !Number.isSafeInteger(row.starts_at) ||
        !Number.isSafeInteger(row.ends_at) ||
        DateTime.fromMillis(row.starts_at, { zone: ZONE }).toISODate() !==
          row.date
      )
        throw Error("Invalid appointment time");
    }
  }
  if (table === "sessions") {
    const session = JSON.parse(String(row.data)) as unknown;
    if (!session || typeof session !== "object" || !("cookie" in session))
      throw Error("Invalid session");
  }
  if (
    table === "booking_requests" &&
    ![row.key_hash, row.payload_hash].every(
      (hash) => typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash),
    )
  )
    throw Error("Invalid receipt");
  if (
    table === "email_jobs" &&
    row.state === "processing" &&
    (!row.token || !Number.isSafeInteger(row.lease_until))
  )
    throw Error("Invalid lease");
}
const tables = [
  "settings",
  "availability",
  "appointments",
  "booking_requests",
  "sessions",
  "worker_state",
  "email_jobs",
];
export async function transfer(
  db: ReturnType<typeof postgres>,
  file: string,
  apply = false,
) {
  const source = new Database(file, { readonly: true, fileMustExist: true });
  const dry = Error("dry run");
  const counts: Record<string, number> = {};
  try {
    source.exec("BEGIN");
    if (
      source.pragma("integrity_check", { simple: true }) !== "ok" ||
      (source.pragma("foreign_key_check") as unknown[]).length
    )
      throw Error("invalid source");
    await db.transaction(async (c) => {
      await c.query(
        "LOCK TABLE " + tables.join(",") + " IN ACCESS EXCLUSIVE MODE",
      );
      for (const table of tables) {
        const rows = (await c.query("SELECT * FROM " + table + " LIMIT 1"))
          .rows;
        if (table === "settings") {
          if (
            rows[0]?.duration_minutes !== 90 ||
            rows[0]?.buffer_minutes !== 15
          )
            throw Error("nonempty settings");
          await c.query("DELETE FROM settings");
        } else if (rows.length) throw Error("nonempty target");
        const exists = source
          .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
          .get(table);
        if (!exists && table === "booking_requests") {
          counts[table] = 0;
          continue;
        }
        const keys = (
          await c.query("SELECT * FROM " + table + " LIMIT 0")
        ).fields.map((f) => f.name);
        const stmt = source.prepare<[], RecordRow>("SELECT * FROM " + table);
        if (
          stmt
            .columns()
            .map((f) => f.name)
            .sort()
            .join() !== [...keys].sort().join()
        )
          throw Error("incompatible schema");
        let n = 0;
        for (const row of stmt.iterate()) {
          verify(table, row);
          const inserted = await c.query<RecordRow>(
            "INSERT INTO " +
              table +
              " (" +
              keys.join() +
              ") VALUES (" +
              keys.map((_, i) => "$" + (i + 1)).join() +
              ") RETURNING *",
            keys.map((k) => row[k]),
          );
          if (
            inserted.rowCount !== 1 ||
            keys.some((k) => inserted.rows[0][k] !== row[k])
          )
            throw Error("Field mismatch");
          n++;
        }
        if (
          (await c.query("SELECT count(*) n FROM " + table)).rows[0].n !== n ||
          (table === "settings" && n !== 1)
        )
          throw Error("count mismatch");
        counts[table] = n;
        if (["appointments", "email_jobs"].includes(table)) {
          let next = (
            await c.query("SELECT coalesce(max(id),0)+1 n FROM " + table)
          ).rows[0].n;
          if (
            table === "appointments" &&
            source
              .prepare(
                "SELECT 1 FROM sqlite_master WHERE name='sqlite_sequence'",
              )
              .get()
          ) {
            const last =
              source
                .prepare<[], { seq: number }>(
                  "SELECT seq FROM sqlite_sequence WHERE name='appointments'",
                )
                .get()?.seq ?? 0;
            next = Math.max(next, last + 1);
          }
          if (!Number.isSafeInteger(next) || next < 1 || next > 2147483647)
            throw Error("invalid sequence");
          await c.query(
            "ALTER SEQUENCE " + table + "_id_seq RESTART WITH " + next,
          );
        }
      }
      if (!apply) throw dry;
    });
  } catch (e) {
    if (e !== dry) throw e;
  } finally {
    source.close();
  }
  return counts;
}
async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (
    process.env.NODE_ENV === "production" ||
    (!["localhost", "127.0.0.1"].includes(url.hostname) &&
      !localMode(process.env)) ||
    url.pathname != "/booking_dev" ||
    url.search
  )
    throw Error("local only");
  const db = postgres(url.href);
  try {
    const [action, file, flag] = process.argv.slice(2);
    if (action === "migrate") await db.migrate();
    else if (action === "seed")
      await db.pool.query(
        "INSERT INTO availability SELECT to_char(current_date+i,'YYYY-MM-DD'),'09:00','17:00',0 FROM generate_series(1,14) i ON CONFLICT DO NOTHING",
      );
    else if (action === "import") {
      if (
        localMode(process.env) ||
        !file ||
        process.argv.length > 5 ||
        (flag && flag !== "--apply" && flag !== "--dry-run")
      )
        throw Error("Invalid import arguments");
      const apply = flag === "--apply";
      console.log({ apply, counts: await transfer(db, file, apply) });
    } else throw Error("unknown command");
  } finally {
    await db.close();
  }
}
if (require.main === module)
  main().catch(() => {
    console.error(
      "Database operation failed. Check local URL, schema, source integrity and empty target.",
    );
    process.exitCode = 1;
  });
