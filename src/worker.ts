import "dotenv/config";
import { setTimeout as pause } from "node:timers/promises";
import { connect } from "./store";
import { processJobs } from "./jobs";
import { transport } from "./local";
const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => stop.abort());
async function run() {
  const send = transport(process.env);
  const db = connect();
  try {
    while (!stop.signal.aborted) {
      await processJobs(db, send, Date.now, () => stop.signal.aborted);
      if (process.argv.includes("--once") || stop.signal.aborted) break;
      try {
        await pause(15000, undefined, { signal: stop.signal });
      } catch (e) {
        if (!stop.signal.aborted) throw e;
      }
    }
  } finally {
    await db.close();
  }
}
run().catch(() => {
  console.error(JSON.stringify({ event: "worker_failed" }));
  process.exitCode = 1;
});
