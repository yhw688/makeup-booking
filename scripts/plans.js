const { fixture } = require("../test/fixture");
const { sql } = require("../dist/store");
const { rangeQuery } = require("../dist/scheduling");
async function main() {
  const { db, cleanup } = await fixture();
  try {
    await db.transaction(async (pool) => {
      await pool.query(
        "CREATE TEMP TABLE sample AS SELECT i id,'confirmed'::text status, i::bigint*86400000 starts_at,i::bigint*86400000+5400000 ends_at,15 buffer_minutes FROM generate_series(1,20000) i; ANALYZE sample",
      );
      for (const indexed of [false, true]) {
        if (indexed)
          await pool.query(
            "ALTER TABLE sample ADD EXCLUDE USING gist (int8range(starts_at,ends_at+buffer_minutes*60000,'[)') WITH &&) WHERE(status='confirmed' AND starts_at IS NOT NULL)",
          );
        for (let i = 0; i < 4; i++) {
          const result = await sql(
            { pool },
            "EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) " +
              rangeQuery.replace("appointments", "sample"),
          ).get(0, 864000000000, 864115200000);
          const plan = result["QUERY PLAN"][0];
          console.log(
            indexed,
            i,
            plan.Plan["Node Type"],
            plan.Plan["Actual Rows"],
            plan["Execution Time"],
          );
        }
      }
    });
  } finally {
    await cleanup();
  }
}
main().catch(() => {
  process.exitCode = 1;
});
