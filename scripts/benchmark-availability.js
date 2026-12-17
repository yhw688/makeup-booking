// Local only. No production config, disk database, or external HTTP targets.
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const assert = require("node:assert/strict");
const { openDatabase } = require("../dist/database");
const { createApp } = require("../dist/app");

async function run() {
  const db = openDatabase(":memory:");
  const date = "2030-01-10";
  db.prepare("INSERT INTO availability VALUES(?,?,?,0)").run(
    date,
    "09:00",
    "17:00",
  );
  const app = createApp({
    db,
    now: () => Date.parse("2030-01-01T12:00:00Z"),
    config: {
      SESSION_SECRET: randomUUID(),
      ADMIN_USERNAME: "fixture",
      ADMIN_PASSWORD_HASH: require("bcrypt").hashSync(randomUUID(), 4),
    },
  });
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const url =
      "http://127.0.0.1:" +
      server.address().port +
      "/api/availability?date=" +
      date +
      "&service=event";
    const times = [];
    async function query() {
      const start = performance.now();
      const response = await fetch(url);
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.ok(result.data.length > 0);
      return performance.now() - start;
    }
    for (let i = 0; i < 5; i++) await query();
    const start = performance.now();
    const concurrency = 10;
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        for (let i = 0; i < 10; i++) times.push(await query());
      }),
    );
    const elapsed = performance.now() - start;
    times.sort((a, b) => a - b);
    const percentile = (p) =>
      Number(times[Math.ceil(times.length * p) - 1].toFixed(2));
    console.log(
      JSON.stringify({
        requests: times.length,
        concurrency,
        p50_ms: percentile(0.5),
        p95_ms: percentile(0.95),
        requests_per_second: Math.round((times.length * 1000) / elapsed),
      }),
    );
  } finally {
    server.close();
    db.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
