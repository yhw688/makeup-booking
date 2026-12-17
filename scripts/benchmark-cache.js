// Only seeded fixtures and loopback HTTP. Each trial has an independent rate limiter.
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const assert = require("node:assert/strict");
const { createApp } = require("../dist/app");
const { calendar, now, date } = require("../test/cache-fixture");
const config = {
  SESSION_SECRET: randomUUID(),
  ADMIN_USERNAME: "fixture",
  ADMIN_PASSWORD_HASH: require("bcrypt").hashSync(randomUUID(), 4),
};
async function trial(cached, concurrency) {
  const { db, cache, close } = await calendar();
  const app = createApp({
    db,
    config,
    now: () => now,
    cache: cached ? cache : undefined,
    send: async () => {
      throw Error("Disabled");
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
    const query = async () => {
      const start = performance.now();
      const response = await fetch(url);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.data.length, 4);
      assert.equal(body.data[0].starts_at, "2030-06-10T13:00:00.000Z");
      return performance.now() - start;
    };
    for (let i = 0; i < 10; i++) await query();
    const warm = { ...cache.stats };
    const times = [],
      start = performance.now();
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        for (let i = 0; i < 100 / concurrency; i++) times.push(await query());
      }),
    );
    const elapsed = performance.now() - start;
    times.sort((a, b) => a - b);
    const ms = (x) => Number(x.toFixed(3));
    console.log(
      JSON.stringify({
        cached,
        concurrency,
        rps: Math.round(100000 / elapsed),
        avg: ms(times.reduce((a, b) => a + b, 0) / 100),
        p50: ms(times[49]),
        p95: ms(times[94]),
        p99: ms(times[98]),
        hits: cache.stats.hits - warm.hits,
        totalHits: cache.stats.hits,
        misses: cache.stats.misses,
        bypasses: cache.stats.bypasses,
        errors: cache.stats.errors,
      }),
    );
  } finally {
    await new Promise((r) => server.close(r));
    await close();
  }
}
async function main() {
  for (const concurrency of [1, 10])
    for (let round = 0; round < 3; round++)
      for (const cached of round % 2 ? [true, false] : [false, true])
        await trial(cached, concurrency);
}
main().catch((e) => {
  console.error(e.name, e.code);
  process.exitCode = 1;
});
