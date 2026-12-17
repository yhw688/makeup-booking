import { connect, sql } from "./store";
async function probe() {
  const db = connect();
  try {
    const row = await sql<{ last_run: number }>(
      db,
      "SELECT last_run FROM worker_state WHERE id=1",
    ).get();
    if (!row || Date.now() - row.last_run > 90000) process.exitCode = 1;
  } finally {
    await db.close();
  }
}
probe().catch(() => {
  process.exitCode = 1;
});
