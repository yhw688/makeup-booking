require("dotenv").config({ quiet: true });
const { postgres } = require("../dist/postgres");
const Database = require("better-sqlite3");
const tables = [
  "settings",
  "availability",
  "appointments",
  "booking_requests",
  "sessions",
  "worker_state",
  "email_jobs",
];
async function transfer(db, file, apply = false) {
  const source = new Database(file, { readonly: true, fileMustExist: true });
  const dry = Error("dry run");
  const counts = {};
  try {
    source.exec("BEGIN");
    if (
      source.pragma("integrity_check", { simple: true }) !== "ok" ||
      source.pragma("foreign_key_check").length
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
        const stmt = source.prepare("SELECT * FROM " + table);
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
          await c.query(
            "INSERT INTO " +
              table +
              " (" +
              keys.join() +
              ") VALUES (" +
              keys.map((_, i) => "$" + (i + 1)).join() +
              ")",
            keys.map((k) => row[k]),
          );
          n++;
        }
        if (
          (await c.query("SELECT count(*) n FROM " + table)).rows[0].n !== n ||
          (table === "settings" && n !== 1)
        )
          throw Error("count mismatch");
        counts[table] = n;
        if (["appointments", "email_jobs"].includes(table)) {
          const next = (
            await c.query("SELECT coalesce(max(id),0)+1 n FROM " + table)
          ).rows[0].n;
          if (!Number.isSafeInteger(next) || next < 1)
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
  const url = new URL(process.env.DATABASE_URL);
  if (
    process.env.NODE_ENV === "production" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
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
module.exports = { transfer };
