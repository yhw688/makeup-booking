require("dotenv").config();
import { connect } from "./store";
import { processJobs } from "./jobs";
import { deliver } from "./mailer";
const db = connect();
let stopped = false;
process.on("SIGTERM", () => {
  stopped = true;
});
process.on("SIGINT", () => {
  stopped = true;
});
(async () => {
  do {
    await processJobs(db, deliver);
    if (process.argv.includes("--once") || stopped) break;
    await new Promise((r) => setTimeout(r, 15000));
  } while (!stopped);
  db.close();
})().catch(() => {
  console.error(JSON.stringify({ event: "worker_failed" }));
  db.close();
  process.exitCode = 1;
});
